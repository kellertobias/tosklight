import Foundation
import SQLite3
import XCTest
@testable import ToskLightRemote

final class PatchImportTests: XCTestCase {
    private let profile = "11111111-1111-4111-8111-111111111111"
    private let mode = "22222222-2222-4222-8222-222222222222"

    private func exportedShow(_ fixtures: [String], version: Int = 14) throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        addTeardownBlock { try FileManager.default.removeItem(at: folder) }
        let working = folder.appendingPathComponent("desk.sqlite")
        var handle: OpaquePointer?
        let status = sqlite3_open(working.path, &handle)
        defer { sqlite3_close(handle) }
        XCTAssertEqual(status, SQLITE_OK)
        func execute(_ sql: String) throws {
            if sqlite3_exec(handle, sql, nil, nil, nil) != SQLITE_OK {
                throw NSError(domain: "SQLite", code: Int(sqlite3_errcode(handle)))
            }
        }
        try execute("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE schema_info(version INTEGER);
            INSERT INTO schema_info VALUES(\(version));
            CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT);
            INSERT INTO metadata VALUES('name','Seed'),('show_id','\(UUID().uuidString)');
            CREATE TABLE objects(kind TEXT, id TEXT, body_json TEXT);
            CREATE TABLE fixture_profile_revisions(profile_id TEXT, revision INTEGER, profile_json TEXT);
            INSERT INTO fixture_profile_revisions VALUES('\(profile)', 7, '{
                "id":"\(profile)", "revision":7, "name":"Pixel", "manufacturer":"Rig",
                "modes":[{"id":"\(mode)","name":"Dual","splits":[{"number":2,"footprint":3},{"number":1,"footprint":2}]}]
            }');
            """)
        for (index, fixture) in fixtures.enumerated() {
            try execute("INSERT INTO objects VALUES('patched_fixture','\(index)','\(fixture)')")
        }
        try execute("PRAGMA wal_checkpoint(TRUNCATE)")
        let export = folder.appendingPathComponent("Export")
        try FileManager.default.createDirectory(at: export, withIntermediateDirectories: false)
        let url = export.appendingPathComponent("Tour #2 & guests.show")
        try FileManager.default.copyItem(at: working, to: url)
        return url
    }

    private var reference: String {
        """
        "patch_record_schema":1, "profile_id":"\(profile)", "profile_revision":7, "mode_id":"\(mode)",
        "fixture_number":10, "name":"Rail"
        """
    }

    func testReadsIndependentSplitsAndCopiesWithoutWritingToTheShow() throws {
        let fixture = """
        {\(reference), "universe":7, "address":45,
          "split_patches":[{"split":1},{"split":2,"universe":2,"address":510}],
          "multipatch":[{"name":"Balcony","split_patches":[
            {"split":2,"universe":6,"address":3},{"split":1,"universe":6,"address":1}]}]}
        """
        let url = try exportedShow([fixture, #"{"virtual_fixture_number":1}"#])
        let directory = url.deletingLastPathComponent().path
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: directory), [url.lastPathComponent])
        let data = try Data(contentsOf: url)
        let patch = try PatchImport.read(from: url)
        XCTAssertNotNil(patch.showID)
        XCTAssertEqual(patch.showName, "Tour #2 & guests")
        XCTAssertEqual(patch.rows.map(\.id), [10, 10, 10, 10])
        XCTAssertEqual(patch.rows.map(\.instance), [0, 0, 1, 1])
        XCTAssertEqual(patch.rows.map(\.name), ["Rail", "Rail", "Balcony", "Balcony"])
        XCTAssertEqual(patch.rows.map(\.split), [1, 2, 1, 2])
        XCTAssertEqual(patch.rows.map(\.address), [nil, 510, 1, 3])
        XCTAssertEqual(patch.rows.map(\.universe), [nil, 2, 6, 6])
        XCTAssertEqual(patch.rows.map(\.footprint), [2, 3, 2, 3])
        XCTAssertEqual(patch.rows.first?.fixture_type, "Rig Pixel")
        XCTAssertEqual(patch.rows.first?.mode, "Dual")
        XCTAssertEqual(try Data(contentsOf: url), data)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: directory), [url.lastPathComponent])
    }

    func testLegacyInlineShowUsesParentAddressAndCopyNameFallback() throws {
        let url = try exportedShow(["""
            {"name":"Wash","definition":{"manufacturer":"Rig","model":"Mini","mode":"8-bit","footprint":1},
             "address":512,"universe":1,"multipatch":[{"name":" ","universe":2,"address":4}]}
            """], version: 3)
        let rows = try PatchImport.read(from: url).rows
        XCTAssertEqual(rows.map(\.id), [1, 1])
        XCTAssertEqual(rows.map(\.name), ["Wash", "Wash"])
        XCTAssertEqual(rows.map(\.address), [512, 4])
        XCTAssertEqual(rows.first?.fixture_type, "Rig Mini")
    }

    func testRefusesUnusableOrAmbiguousPatchInsteadOfSavingPartialRows() throws {
        for binding in [
            #"{"split":1,"universe":1,"address":512},{"split":2}"#,
            #"{"split":1,"universe":1},{"split":2}"#,
            #"{"split":1,"universe":1,"address":0},{"split":2}"#,
            #"{"split":1},{"split":1}"#,
            #"{"split":1}"#
        ] {
            let url = try exportedShow(["{\(reference),\"split_patches\":[\(binding)]}"])
            XCTAssertThrowsError(try PatchImport.read(from: url))
        }
        let empty = try exportedShow([])
        XCTAssertThrowsError(try PatchImport.read(from: empty))
        let newer = try exportedShow([], version: 15)
        XCTAssertThrowsError(try PatchImport.read(from: newer))
        try Data("corrupt".utf8).write(to: newer)
        XCTAssertThrowsError(try PatchImport.read(from: newer))
    }
}
