import Foundation
import Combine

@MainActor
final class Remote: ObservableObject {
    @Published private(set) var desk: Desk?
    @Published private(set) var nearby: [NearbyDesk] = []
    @Published private(set) var snapshot: Snapshot?
    @Published private(set) var edits = PatchEdits()
    @Published private(set) var connecting = false
    @Published private(set) var pairing = false
    @Published private(set) var revoked = false
    @Published var problem: String?
    @Published var name = "iPhone"
    var live: Bool { snapshot != nil && socket != nil }
    var enabled: Bool { live && snapshot?.locked == false }
    var label: String { snapshot?.desk_name ?? nearby.first { $0.id == desk?.id }?.name ?? desk?.name ?? "No desk" }

    private let discovery = Discovery()
    private var foreground = false
    private var connection: Task<Void, Never>?
    private var socket: URLSessionWebSocketTask?
    private var writer: Task<Void, Never>?
    private var pending: [String: Date] = [:]
    private var attempted: Endpoint?
    private var connectionNotice: String?

    init() {
        desk = Vault.read()
        discovery.changed = { [weak self] list in
            guard let self, self.foreground else { return }
            self.nearby = list
            guard !self.live, !self.revoked, let desk = self.desk,
                  let match = list.first(where: { $0.id == desk.id }),
                  let fresh = match.addresses.first else { return }
            let target = Endpoint(address: fresh, port: match.port)
            if self.attempted != target { self.connect(prefer: target) }
        }
    }

    func wake() {
        guard !foreground else { return }
        foreground = true
        discovery.start()
        if !revoked { connect() }
    }

    func sleep() {
        foreground = false
        discovery.stop()
        nearby = []
        disconnect()
    }

    func pair(_ text: String) {
        guard !pairing, desk == nil else { return }
        problem = nil
        pairing = true
        Task {
            defer { pairing = false }
            do {
                let code = try Invitation.parse(text)
                let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
                let paired = try await code.redeem(name: trimmed.isEmpty ? "iPhone" : String(trimmed.prefix(32)),
                                                   nearby: nearby.first { $0.id == code.desk_id })
                try Task.checkCancellation()
                try Vault.save(paired)
                desk = paired
                revoked = false
                if foreground { connect() }
            } catch { problem = error.localizedDescription }
        }
    }

    func forget() {
        do { try Vault.erase() } catch { problem = error.localizedDescription; return }
        disconnect()
        desk = nil
        revoked = false
        problem = nil
    }

    func retry() {
        problem = nil
        if !revoked { connect() }
    }

    private func disconnect() {
        connection?.cancel()
        connection = nil
        clearTransport()
        connecting = false
        attempted = nil
    }

    private func clearTransport() {
        if !pending.isEmpty { problem = ConnectionError.interrupted.localizedDescription }
        pending.removeAll()
        edits = PatchEdits()
        writer?.cancel()
        writer = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        snapshot = nil
    }

    private func connect(prefer: Endpoint? = nil) {
        guard foreground, let desk else { return }
        disconnect()
        connecting = true
        connection = Task {
            var failures = 0
            while !Task.isCancelled {
                let last = self.desk ?? desk
                let saved = Endpoint(address: last.address, port: last.port)
                let found = nearby.first { $0.id == desk.id }
                let candidates = found.map { peer in
                    peer.addresses.map { Endpoint(address: $0, port: peer.port) }.filter { $0 != saved }
                } ?? []
                let choices = [saved] + candidates
                let target = failures == 0 ? (prefer ?? saved) : choices[failures % choices.count]
                attempted = target
                do { try await serve(target, desk: last) }
                catch {
                    guard !Task.isCancelled else { return }
                    let wasLive = live
                    let denied = [401, 403].contains((socket?.response as? HTTPURLResponse)?.statusCode ?? 0)
                    clearTransport()
                    if denied {
                        revoked = true
                        connecting = false
                        problem = ConnectionError.denied.localizedDescription
                        return
                    }
                    connecting = true
                    if wasLive { failures = 0 }
                    failures += 1
                    if failures >= 2 && problem == nil {
                        connectionNotice = ConnectionError.unavailable.localizedDescription
                        problem = connectionNotice
                    }
                    let wait = [160, 350, 750, 1500, 3000][min(failures - 1, 4)]
                    try? await Task.sleep(for: .milliseconds(wait))
                }
            }
        }
    }

    private func serve(_ endpoint: Endpoint, desk: Desk) async throws {
        var request = URLRequest(url: try endpoint.url(live: true))
        request.setValue("Bearer " + desk.token, forHTTPHeaderField: "Authorization")
        let session = PinnedDesk(desk.fingerprint).session()
        defer { session.invalidateAndCancel() }
        let ws = session.webSocketTask(with: request)
        ws.maximumMessageSize = 16 * 1024 * 1024
        socket = ws
        ws.resume()
        let watchdog = Task {
            try? await Task.sleep(for: .seconds(2))
            while !Task.isCancelled && ws === socket {
                if snapshot == nil || pending.values.contains(where: { Date().timeIntervalSince($0) > 4 }) {
                    ws.cancel(with: .goingAway, reason: nil)
                    return
                }
                let pingDeadline = Task {
                    try? await Task.sleep(for: .seconds(2))
                    if !Task.isCancelled { ws.cancel(with: .goingAway, reason: nil) }
                }
                ws.sendPing { error in
                    pingDeadline.cancel()
                    if error != nil { ws.cancel(with: .goingAway, reason: nil) }
                }
                try? await Task.sleep(for: .seconds(2))
            }
        }
        defer { watchdog.cancel() }
        while !Task.isCancelled {
            let frame = try await ws.receive()
            guard ws === socket, !Task.isCancelled else { return }
            let data: Data
            switch frame {
            case .data(let bytes): data = bytes
            case .string(let text): data = Data(text.utf8)
            @unknown default: throw ConnectionError.interrupted
            }
            let decoder = JSONDecoder()
            let message = try decoder.decode(Message.self, from: data)
            switch message.type {
            case "snapshot":
                let current = try decoder.decode(Snapshot.self, from: data)
                if snapshot?.show_id != current.show_id { edits = PatchEdits() }
                if snapshot == nil {
                    connecting = false
                    if problem == connectionNotice { problem = nil }
                    connectionNotice = nil
                    var latest = desk
                    latest.address = endpoint.address
                    latest.port = endpoint.port
                    latest.name = label
                    if latest != desk { try Vault.save(latest); self.desk = latest }
                }
                snapshot = current
            case "state":
                snapshot = try decoder.decode(ControlState.self, from: data).applying(to: snapshot)
            case "result":
                if let id = message.request_id {
                    pending[id] = nil
                    if edits.pending?.request_id == id { edits.resolve(id, ok: message.ok == true) }
                }
                if message.ok != true { problem = message.error ?? "The desk declined this action." }
            case "error":
                connectionNotice = message.error
                problem = connectionNotice
                throw ConnectionError.interrupted
            default: break
            }
        }
    }

    // Serialize gestures on this exact connection. Neither pending acknowledgements
    // nor writes can move to another show or survive a lost socket.
    func send(_ input: Action, reverting: Bool = false) {
        // A release must never be starved by fader traffic. The desk also clears
        // momentary actions on a dropped connection or a locked desk.
        let release = input.type == "playback_button" && input.pressed == false
        guard let socket, let state = snapshot, enabled, pending.count < 64 || release else {
            problem = "Desk unavailable or busy. Check the desk before continuing."
            return
        }
        guard input.show_id == nil || input.show_id == state.show_id else {
            problem = "The show changed. Check the live patch."
            return
        }
        var action = input
        action.show_id = state.show_id
        guard let payload = try? JSONEncoder().encode(action) else { return }
        if action.type == "patch_address" {
            guard edits.pending == nil, let row = action.row, state.patch?.contains(row) == true,
                  let revision = action.expected_patch_revision, state.patch_revision == revision else {
                problem = "Patch changed or busy. Check the live address and try again."
                return
            }
            edits.begin(action, reverting: reverting)
        }
        problem = nil
        pending[action.request_id] = Date()
        let previous = writer
        writer = Task {
            await previous?.value
            guard socket === self.socket, !Task.isCancelled else { return }
            guard self.snapshot?.show_id == state.show_id, enabled else {
                pending[action.request_id] = nil
                if edits.pending?.request_id == action.request_id { edits.resolve(action.request_id, ok: false) }
                return
            }
            do { try await socket.send(.string(String(decoding: payload, as: UTF8.self))) }
            catch { socket.cancel(with: .goingAway, reason: nil) }
        }
    }

    func key(_ key: String) { send(Action(type: "key", key: key)) }
}
