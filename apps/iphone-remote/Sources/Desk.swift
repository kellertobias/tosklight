import Foundation
import Security

struct Invitation: Codable {
    let version: Int
    let desk_id: UUID
    let port: Int
    let addresses: [String]
    let fingerprint: String
    let invitation: String

    static func parse(_ text: String) throws -> Self {
        guard text.utf8.count <= 4096,
              let invite = try? JSONDecoder().decode(Self.self, from: Data(text.utf8)),
              invite.version == 1, (1...65535).contains(invite.port),
              invite.fingerprint.utf8.count == 64, invite.fingerprint.allSatisfy(\.isHexDigit),
              !invite.invitation.isEmpty, (1...16).contains(invite.addresses.count),
              invite.addresses.allSatisfy(localAddress) else { throw ConnectionError.invalidCode }
        return invite
    }
}

// Matches the private IPv4 addresses offered by Control. Test desks use loopback.
func localAddress(_ address: String) -> Bool {
    var ip = in_addr()
    guard inet_pton(AF_INET, address, &ip) == 1 else { return false }
    let bits = UInt32(bigEndian: ip.s_addr)
    #if targetEnvironment(simulator) || os(macOS)
    if bits >> 24 == 127 { return true }
    #endif
    return bits >> 24 == 10 || bits >> 20 == 0xac1 || bits >> 16 == 0xc0a8 || bits >> 16 == 0xa9fe
}

struct Desk: Codable, Equatable {
    let id: UUID
    var name: String
    var address: String
    var port: Int
    let fingerprint: String
    let token: String
}

enum ConnectionError: LocalizedError {
    case invalidCode, expired, differentDesk, interrupted, storage, denied, unavailable
    var errorDescription: String? {
        switch self {
        case .invalidCode: "Scan the QR code in Show → Connect Remote."
        case .expired: "Pairing failed. Open a new code on the desk and scan again."
        case .differentDesk: "The desk identity changed. Check the desk before pairing again."
        case .interrupted: "Connection lost. Check the desk before repeating an action."
        case .storage: "Couldn’t save the connection in Keychain. Unlock the phone and pair again."
        case .denied: "Access was revoked. Pair again from the Show menu."
        case .unavailable: "Desk unreachable. Check Wi-Fi and Local Network access."
        }
    }
}

enum Vault {
    private static let key: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "de.tosklight.remote",
        kSecAttrAccount as String: "paired-desk"
    ]

    static func read() -> Desk? {
        var query = key
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(Desk.self, from: data)
    }

    static func save(_ desk: Desk) throws {
        let attributes: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(desk),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let result = SecItemUpdate(key as CFDictionary, attributes as CFDictionary)
        if result == errSecItemNotFound {
            guard SecItemAdd(key.merging(attributes) { _, value in value } as CFDictionary, nil) == errSecSuccess
                else { throw ConnectionError.storage }
        } else if result != errSecSuccess { throw ConnectionError.storage }
    }

    static func erase() throws {
        let result = SecItemDelete(key as CFDictionary)
        if result != errSecSuccess && result != errSecItemNotFound { throw ConnectionError.storage }
    }
}

struct NumberedItem: Decodable, Identifiable {
    var color: String?
    var icon: String?
    var members: [Int]?
    let id: Int
    let name: String
}

struct Preset: Decodable {
    let id: Int
    let name: String
    let family: String
    var identity: String { "\(family)-\(id)" }
}

struct RemoteButton: Decodable {
    let number: Int
    let label: String
    let momentary: Bool
}

struct RemoteFader: Decodable {
    let number: Int
    let label: String
    let value: Double
}

struct Playback: Decodable {
    let page: Int
    let slot: Int
    let name: String
    let active: Bool
    let actions: [String]
    var buttons: [RemoteButton]?
    var faders: [RemoteFader]?
    var legacyButtons: [String] { ["off", "go", "on"].filter(actions.contains) }
}

struct AddressHighlight: Decodable {
    let fixture: Int?
    let suppressed: Bool
    var active: Bool? = nil

    var isActive: Bool { active ?? (fixture != nil) }
}

struct Snapshot: Decodable {
    let show_id: UUID
    let show_name: String
    let fixtures: [NumberedItem]
    let patch: [PatchRow]?
    let groups: [NumberedItem]
    let presets: [Preset]
    let playbacks: [Playback]
    let selected: [Int]
    let command: String
    let values: [String: Double?]
    let ranges: [String: [Double]]
    let locked: Bool
    let preload: Bool
    var address_highlight: AddressHighlight?
    var selected_groups: [Int]?
    var selected_fixture_count: Int?
    var can_restore_selection: Bool?
    var desk_name: String?
    var patch_revision: UInt64?

    var hasColor: Bool { ["red", "green", "blue"].allSatisfy(values.keys.contains) }
    var effectChannels: [String] { ["fog", "fan"].filter(values.keys.contains) }

    func faderAction(_ channel: String, fraction: Double) -> Action? {
        guard !locked, !selected.isEmpty, values.keys.contains(channel),
              ["dimmer", "fog", "fan"].contains(channel), (0...1).contains(fraction) else { return nil }
        return Action(type: "value", show_id: show_id, attribute: channel, value: fraction * 100, relative: false)
    }

    func limits(_ attribute: String) -> ClosedRange<Double>? {
        guard let pair = ranges[attribute], pair.count == 2, pair[0] < pair[1] else { return nil }
        return pair[0]...pair[1]
    }
}

struct Message: Decodable {
    let type: String
    let request_id: String?
    let ok: Bool?
    let error: String?
}

struct Action: Encodable {
    var type: String
    var request_id = UUID().uuidString
    var show_id: UUID?
    var text: String?
    var key: String?
    var id: Int?
    var add: Bool?
    var remove: Bool?
    var family: String?
    var attribute: String?
    var value: Double?
    var relative: Bool?
    var page: Int?
    var slot: Int?
    var action: String?
    var row: PatchRow?
    var active: Bool?
    var number: Int?
    var pressed: Bool?
    var red: Double?
    var green: Double?
    var blue: Double?
    // Missing keys belong to unrelated commands. An explicit JSON null pair
    // restores an address that was originally unpatched.
    var universe: Int??
    var address: Int??
    var expected_patch_revision: UInt64?
}

struct ControlState: Decodable {
    let show_id: UUID
    let selected: [Int]
    let command: String
    let values: [String: Double?]
    let ranges: [String: [Double]]
    let locked: Bool
    let preload: Bool
    var address_highlight: AddressHighlight?
    var selected_groups: [Int]?
    var selected_fixture_count: Int?
    var can_restore_selection: Bool?

    var playbacks: [Playback]?

    func applying(to base: Snapshot?) throws -> Snapshot {
        guard let base, base.show_id == show_id else { throw ConnectionError.interrupted }
        return Snapshot(show_id: show_id, show_name: base.show_name, fixtures: base.fixtures, patch: base.patch, groups: base.groups,
                        presets: base.presets, playbacks: playbacks ?? base.playbacks, selected: selected, command: command,
                        values: values, ranges: ranges, locked: locked, preload: preload, address_highlight: address_highlight,
                        selected_groups: selected_groups, selected_fixture_count: selected_fixture_count,
                        can_restore_selection: can_restore_selection, desk_name: base.desk_name,
                        patch_revision: base.patch_revision)
    }
}
