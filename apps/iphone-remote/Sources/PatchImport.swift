import Foundation
import SQLite3

/// Read an exported .show directly. No desk, migrations, WAL files or fixture library required.
enum PatchImport {
    private enum Failure: LocalizedError {
        case unreadable, unsupported, invalid, empty, tooLarge

        var errorDescription: String? {
            switch self {
            case .unreadable: "Cannot open this file. Choose a saved ToskLight .show in Files."
            case .unsupported: "Unsupported show format. Save a copy in the current Control and try again."
            case .invalid: "Incomplete patch or invalid address. Check the patch in Control and save a new copy."
            case .empty: "This show contains no DMX fixtures."
            case .tooLarge: "This patch is too large to load on this iPhone."
            }
        }
    }

    static func read(from url: URL) throws -> OfflinePatch {
        guard url.isFileURL, url.pathExtension.lowercased() == "show",
              var source = URLComponents(url: url.standardizedFileURL, resolvingAgainstBaseURL: true)
        else { throw Failure.unreadable }
        // Keep a read-only, standalone export immutable even if it uses SQLite WAL mode.
        source.query = "mode=ro&immutable=1"
        guard let uri = source.string else { throw Failure.unreadable }
        var database: OpaquePointer?
        let status = sqlite3_open_v2(uri, &database, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nil)
        defer { sqlite3_close(database) }
        guard status == SQLITE_OK, let database else { throw Failure.unreadable }
        sqlite3_limit(database, SQLITE_LIMIT_LENGTH, 16 * 1024 * 1024)
        guard sqlite3_exec(database, "PRAGMA trusted_schema=OFF", nil, nil, nil) == SQLITE_OK
        else { throw Failure.unreadable }
        do {
            let showID = try validate(database)
            let rows = try rows(in: database)
            guard !rows.isEmpty else { throw Failure.empty }
            return OfflinePatch(showName: url.deletingPathExtension().lastPathComponent,
                                savedAt: Date(), rows: rows, showID: showID)
        } catch is DecodingError {
            throw Failure.invalid
        }
    }

    private static func validate(_ db: OpaquePointer) throws -> UUID {
        let version = try Query(db, "SELECT version FROM schema_info")
        guard try version.next() else { throw Failure.unreadable }
        let format = sqlite3_column_int(version.statement, 0)
        guard (1...14).contains(format), try !version.next() else { throw Failure.unsupported }
        let identity = try Query(db, "SELECT value FROM metadata WHERE key='show_id' AND EXISTS (SELECT 1 FROM metadata WHERE key='name')")
        guard try identity.next(), let id = UUID(uuidString: String(decoding: try identity.data(), as: UTF8.self))
        else { throw Failure.unreadable }
        return id
    }

    private static func rows(in db: OpaquePointer) throws -> [PatchRow] {
        let fixtures = try Query(db, "SELECT body_json FROM objects WHERE kind='patched_fixture' ORDER BY id")
        var profiles = [Reference: Profile]()
        var numbers = Set<Int>()
        var output = [PatchRow]()
        var index = 0
        var unnumbered = [PatchRow]()
        while try fixtures.next() {
            try Task.checkCancellation()
            index += 1
            guard index <= 50_000 else { throw Failure.tooLarge }
            let data = try fixtures.data()
            let record = try JSONDecoder().decode(Record.self, from: data)
            if let number = record.fixture_number {
                guard number > 0, number <= UInt32.max, numbers.insert(number).inserted,
                      record.virtual_fixture_number == nil else { throw Failure.invalid }
            }
            if record.virtual_fixture_number != nil { continue }
            let definition: Definition
            if let reference = record.profile_id, let revision = record.profile_revision,
               let modeID = record.mode_id, record.patch_record_schema == 1, record.definition == nil {
                let key = Reference(id: reference, revision: revision)
                if profiles[key] == nil { profiles[key] = try key.load(from: db) }
                guard let profile = profiles[key] else { throw Failure.invalid }
                guard profile.patch_policy ?? .dmx == .dmx else { continue }
                definition = try profile.definition(for: modeID)
            } else if let inline = record.definition, record.patch_record_schema == nil,
                      record.profile_id == nil, record.profile_revision == nil, record.mode_id == nil {
                guard inline.profile_snapshot?.patch_policy ?? .dmx == .dmx else { continue }
                definition = try inline.resolve()
            } else { throw Failure.unsupported }

            let primary = try JSONDecoder().decode(Placement.self, from: data)
            for (instance, placement) in ([primary] + (record.multipatch ?? [])).enumerated() {
                let name = placement.name?.trimmed.isEmpty == false ? placement.name : primary.name
                let patches = try placement.bindings(for: definition.splits)
                for split in definition.splits {
                    guard output.count + unnumbered.count < 50_000 else { throw Failure.tooLarge }
                    guard let binding = patches[split.number] else { throw Failure.invalid }
                    let row = PatchRow(id: record.fixture_number ?? index, name: name ?? "",
                                       fixture_type: definition.type, mode: definition.mode, instance: instance,
                                       split: split.number, universe: binding.universe, address: binding.address,
                                       footprint: split.footprint)
                    if record.fixture_number == nil { unnumbered.append(row) } else { output.append(row) }
                }
            }
        }
        // Only shows predating fixture numbers use positional IDs. Match the live desk catalog.
        return (numbers.isEmpty ? unnumbered : output).sorted {
            ($0.id, $0.instance, $0.split) < ($1.id, $1.instance, $1.split)
        }
    }

    private struct Record: Decodable {
        let fixture_number: Int?
        let virtual_fixture_number: Int?
        let patch_record_schema: Int?
        let profile_id: UUID?
        let profile_revision: Int64?
        let mode_id: UUID?
        let definition: Inline?
        let multipatch: [Placement]?
    }

    private struct Placement: Decodable {
        let name: String?
        let universe: Int?
        let address: Int?
        let split_patches: [Binding]?

        func bindings(for splits: [Split]) throws -> [Int: Binding] {
            var result = [Int: Binding]()
            for input in split_patches ?? [] {
                guard result.updateValue(input, forKey: input.split) == nil else { throw Failure.invalid }
            }
            if result.isEmpty, splits.count == 1, let split = splits.first {
                result[split.number] = Binding(split: split.number, universe: universe, address: address)
            }
            guard !splits.isEmpty, splits.count == result.count else { throw Failure.invalid }
            var seen = Set<Int>()
            for split in splits {
                guard (1...512).contains(split.footprint), (1...65535).contains(split.number),
                      seen.insert(split.number).inserted, let binding = result[split.number],
                      (binding.address == nil) == (binding.universe == nil) else { throw Failure.invalid }
                if let address = binding.address, let universe = binding.universe {
                    guard (0...65535).contains(universe), (1...(513 - split.footprint)).contains(address)
                    else { throw Failure.invalid }
                }
            }
            return result
        }
    }

    private struct Binding: Decodable {
        let split: Int
        let universe: Int?
        let address: Int?
    }

    private struct Split: Decodable {
        let number: Int
        let footprint: Int
    }

    private struct Definition {
        let type: String
        let mode: String
        let splits: [Split]
    }

    private struct Reference: Hashable {
        let id: UUID
        let revision: Int64

        func load(from db: OpaquePointer) throws -> Profile {
            let query = try Query(db, "SELECT profile_json FROM fixture_profile_revisions WHERE profile_id=?1 AND revision=?2")
            let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
            guard revision >= 0, sqlite3_bind_text(query.statement, 1, id.uuidString.lowercased(), -1, transient) == SQLITE_OK,
                  sqlite3_bind_int64(query.statement, 2, revision) == SQLITE_OK, try query.next()
            else { throw Failure.invalid }
            let profile = try JSONDecoder().decode(Profile.self, from: query.data())
            guard profile.id == id, profile.revision == revision else { throw Failure.invalid }
            return profile
        }
    }

    private enum Policy: String, Decodable { case dmx, visual_only, `internal` }
    private struct Profile: Decodable {
        struct Mode: Decodable {
            let id: UUID
            let name: String
            let splits: [Split]
        }
        let id: UUID
        let revision: Int64
        let name: String
        let short_name: String?
        let manufacturer: String
        let patch_policy: Policy?
        let modes: [Mode]

        func definition(for id: UUID) throws -> Definition {
            guard let mode = modes.first(where: { $0.id == id }) else { throw Failure.invalid }
            let model = name.trimmed.isEmpty ? (short_name ?? "") : name
            return Definition(type: "\(manufacturer.trimmed) \(model.trimmed)".trimmed,
                              mode: mode.name, splits: mode.splits)
        }
    }

    private struct Inline: Decodable {
        let name: String?
        let manufacturer: String
        let model: String
        let mode: String
        let footprint: Int
        let profile_snapshot: Profile?
        let mode_id: UUID?

        func resolve() throws -> Definition {
            if let profile_snapshot, let mode_id { return try profile_snapshot.definition(for: mode_id) }
            let label = name?.trimmed.isEmpty == false ? (name ?? model) : model
            return Definition(type: "\(manufacturer.trimmed) \(label.trimmed)".trimmed,
                              mode: mode, splits: [Split(number: 1, footprint: footprint)])
        }
    }

    private final class Query {
        let statement: OpaquePointer

        init(_ db: OpaquePointer, _ sql: String) throws {
            var prepared: OpaquePointer?
            guard sqlite3_prepare_v3(db, sql, -1, UInt32(SQLITE_PREPARE_NO_VTAB), &prepared, nil) == SQLITE_OK,
                  let prepared else { throw Failure.unreadable }
            statement = prepared
        }
        deinit { sqlite3_finalize(statement) }

        func next() throws -> Bool {
            switch sqlite3_step(statement) {
            case SQLITE_ROW: true
            case SQLITE_DONE: false
            case SQLITE_TOOBIG: throw Failure.tooLarge
            default: throw Failure.unreadable
            }
        }

        func data() throws -> Data {
            guard sqlite3_column_type(statement, 0) == SQLITE_TEXT,
                  let bytes = sqlite3_column_blob(statement, 0) else { throw Failure.invalid }
            return Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, 0)))
        }
    }
}

private extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
