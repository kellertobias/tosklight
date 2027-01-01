import XCTest
@testable import ToskLightRemote

final class PatchTests: XCTestCase {
    func testSwitchPositionsForEveryAddressAndBothConventions() throws {
        for method in DIPConvention.allCases {
            for address in 1...512 {
                if address == 512 && method == .direct {
                    XCTAssertNil(method.switches(for: address))
                    continue
                }
                let active = try XCTUnwrap(method.switches(for: address))
                XCTAssertTrue(active.allSatisfy { (1...9).contains($0) })
                XCTAssertEqual(active.reduce(0) { $0 + (1 << ($1 - 1)) }, address - (method == .offset ? 1 : 0))
            }
            XCTAssertNil(method.switches(for: 0))
            XCTAssertNil(method.switches(for: 513))
        }
        XCTAssertEqual(DIPConvention.direct.switches(for: 13), [1, 3, 4])
        XCTAssertEqual(DIPConvention.offset.switches(for: 1), [])
        XCTAssertEqual(DIPConvention.offset.switches(for: 512), Array(1...9))
    }

    func testOfflineCopySurvivesRelaunchAndRetainsUnpatchedSplits() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appending(path: "patch.json")
        let store = PatchStore(file: file)
        XCTAssertNil(try store.load())
        let fixture = PatchRow(id: 101, name: "Spot", fixture_type: "Mover", mode: "Standard",
                               instance: 0, split: 1, universe: 2, address: 13, footprint: 16)
        let copy = PatchRow(id: 101, name: "Balcony", fixture_type: "Mover", mode: "Standard",
                            instance: 1, split: 2, universe: nil, address: nil, footprint: 12)
        let patch = OfflinePatch(showName: "Rig", savedAt: Date(timeIntervalSince1970: 100), rows: [fixture, copy])
        try store.save(patch)
        XCTAssertEqual(try PatchStore(file: file).load(), patch)
        XCTAssertEqual(patch.rows.filter(\.showInAddressList), [fixture])
        XCTAssertNotEqual(fixture.key, copy.key)
        XCTAssertTrue(fixture.matches("2.13"))
        XCTAssertTrue(fixture.matches("2.013"))
        XCTAssertTrue(copy.matches("BALCONY"))
        XCTAssertEqual(copy.location, "Unpatched")
        try store.remove()
        XCTAssertNil(try store.load())
    }
}
