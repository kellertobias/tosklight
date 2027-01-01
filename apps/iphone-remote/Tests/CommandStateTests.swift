import XCTest
@testable import ToskLightRemote

final class CommandStateTests: XCTestCase {
    func testEnterRequiresAnActionableLine() {
        for line in ["", "FIXTURE", "GROUP", "F1 +", "F1 AT", "F1 AT 40 THRU", "0"] {
            XCTAssertFalse(CommandState(line, selected: true).enabled("Enter"), line)
        }
        for line in ["1 THRU 8", "F1 THRU F8", "F1 THRU", "THRU", "GROUP 1", "AT 0"] {
            XCTAssertTrue(CommandState(line, selected: true).enabled("Enter"), line)
        }
        XCTAssertFalse(CommandState("FIXTURE", selected: false).enabled("Full"))
        XCTAssertTrue(CommandState("FIXTURE", selected: true).enabled("Full"))
    }

    func testCommittedRangeAndNumberedGroupSlots() throws {
        let state = Snapshot(show_id: UUID(), show_name: "Test", fixtures: [], patch: nil,
                             groups: [], presets: [], playbacks: [], selected: Array(1...8),
                             command: "FIXTURE", values: [:], ranges: [:], locked: false, preload: false)
        XCTAssertEqual(state.displayedCommand, "F1 THRU F8")
        let entries = try JSONDecoder().decode([NumberedItem].self, from: Data(
            ##"[{"id":4,"name":"Front","members":[1,2],"color":"#12ffff","icon":"icon:misc/guitar"},{"id":301,"name":"Balcony"}]"##.utf8))
        let pool = GroupSlot.pool(entries, filtering: false)
        XCTAssertEqual(pool.count, 201)
        XCTAssertNil(pool[0].item)
        XCTAssertEqual(pool[3].item?.members, [1,2])
        XCTAssertEqual(pool.last?.id, 301)
        XCTAssertEqual(GroupSlot.pool(entries, filtering: true).count, 2)
    }
}
