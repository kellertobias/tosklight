import Foundation

struct NearbyDesk: Identifiable, Equatable {
    let id: UUID
    let name: String
    let show: String?
    let addresses: [String]
    let port: Int

    init?(txt: [String: Data], addresses: [String], port: Int) {
        func field(_ key: String) -> String? {
            txt[key].flatMap { String(data: $0, encoding: .utf8) }
        }
        guard field("role") == "desk", let identity = field("desk_id"),
              let id = UUID(uuidString: identity), (1...65535).contains(port) else { return nil }
        self.id = id
        name = field("name") ?? "Control"
        show = field("show")
        self.addresses = addresses.filter(localAddress)
        self.port = port <= 45535 ? port + 20000 : port - 20000
        guard !self.addresses.isEmpty else { return nil }
    }
}

// NetService resolves the SRV port, TXT installation ID and A records together.
// A matching name on another network is never sufficient to authorize a connection.
final class Discovery: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
    private var browser: NetServiceBrowser?
    private var services = [NetService]()
    private var desks: [ObjectIdentifier: NearbyDesk] = [:]
    var changed: ([NearbyDesk]) -> Void = { _ in }

    func start() {
        guard browser == nil else { return }
        let browser = NetServiceBrowser()
        self.browser = browser
        browser.delegate = self
        browser.searchForServices(ofType: "_tosklight._tcp.", inDomain: "local.")
    }

    func stop() {
        browser?.stop()
        browser = nil
        services.forEach { $0.stopMonitoring(); $0.stop() }
        services.removeAll()
        desks.removeAll()
    }

    func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
        services.append(service)
        service.delegate = self
        service.resolve(withTimeout: 4)
    }

    func netServiceBrowser(_ browser: NetServiceBrowser, didRemove service: NetService, moreComing: Bool) {
        for old in services.filter({ $0 == service }) {
            old.stopMonitoring()
            old.stop()
            desks.removeValue(forKey: ObjectIdentifier(old))
        }
        services.removeAll { $0 == service }
        publish()
    }

    func netServiceDidResolveAddress(_ sender: NetService) {
        sender.startMonitoring()
        if let txt = sender.txtRecordData() { netService(sender, didUpdateTXTRecord: txt) }
    }

    func netService(_ sender: NetService, didUpdateTXTRecord data: Data) {
        guard services.contains(where: { $0 === sender }) else { return }
        let ips = (sender.addresses ?? []).compactMap { address -> String? in
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            let status = address.withUnsafeBytes { bytes in
                getnameinfo(bytes.baseAddress?.assumingMemoryBound(to: sockaddr.self),
                            socklen_t(bytes.count), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST)
            }
            return status == 0 ? String(cString: host) : nil
        }
        desks[ObjectIdentifier(sender)] = NearbyDesk(txt: NetService.dictionary(fromTXTRecord: data),
                                                      addresses: ips, port: sender.port)
        publish()
    }

    private func publish() {
        changed(Dictionary(grouping: desks.values, by: \.id).values.compactMap(\.first)
            .sorted { $0.name < $1.name })
    }
}
