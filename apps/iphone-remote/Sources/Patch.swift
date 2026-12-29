import Foundation

struct PatchRow: Codable, Equatable, Sendable {
    let id: Int
    let name: String
    let fixture_type: String
    let mode: String
    let instance: Int
    let split: Int
    let universe: Int?
    let address: Int?
    let footprint: Int

    var key: String { "\(id)-\(instance)-\(split)" }
    var location: String {
        guard let universe, let address, (1...512).contains(address) else { return "Unpatched" }
        return "\(universe)." + String(format: "%03d", address)
    }

    var label: String {
        var text = "Fixture \(id)"
        if instance > 0 { text += " · Copy \(instance)" }
        return text + " · Split \(split)"
    }

    func matches(_ query: String) -> Bool {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if term.isEmpty { return true }
        if let universe, let address, term == "\(universe).\(address)" { return true }
        return [label, name, fixture_type, mode, location].contains { $0.localizedCaseInsensitiveContains(term) }
    }
}

struct OfflinePatch: Codable, Equatable, Sendable {
    let showName: String
    let savedAt: Date
    let rows: [PatchRow]
}

// A single explicit, local copy. Never store desk credentials, commands or the original show.
struct PatchStore: Sendable {
    let file: URL
    static let local = PatchStore(file: URL.applicationSupportDirectory
        .appending(path: "ToskLightRemote/offline-patch.json"))

    func load() throws -> OfflinePatch? {
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        return try JSONDecoder().decode(OfflinePatch.self, from: Data(contentsOf: file))
    }

    func save(_ patch: OfflinePatch) throws {
        let folder = file.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(patch)
        #if os(iOS)
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        #else
        try data.write(to: file, options: .atomic)
        #endif
    }

    func remove() throws {
        if FileManager.default.fileExists(atPath: file.path) {
            try FileManager.default.removeItem(at: file)
        }
    }
}

enum DIPConvention: String, CaseIterable {
    case direct = "Address"
    case offset = "Address − 1"

    // Switch 1 is the least significant bit. A tenth switch often has
    // a fixture-specific function and is never assumed to be worth 512.
    func switches(for address: Int) -> [Int]? {
        guard (1...512).contains(address) else { return nil }
        let value = self == .direct ? address : address - 1
        guard value < 512 else { return nil }
        return (1...9).filter { value & (1 << ($0 - 1)) != 0 }
    }
}
