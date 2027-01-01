import XCTest
@testable import ToskLightRemote

final class LiveControlTests: XCTestCase {
    let show = UUID()
    func row(_ universe: Int?, _ address: Int?, instance: Int = 1) -> PatchRow {
        PatchRow(id: 5, name: "Spot", fixture_type: "Mover", mode: "Standard", instance: instance,
                 split: 2, universe: universe, address: address, footprint: 16)
    }

    func desk(_ row: PatchRow? = nil, revision: UInt64? = 7, locked: Bool = false,
              values: [String: Double?] = [:]) -> Snapshot {
        Snapshot(show_id: show, show_name: "Test", fixtures: [], patch: row.map { [$0] }, groups: [],
                 presets: [], playbacks: [], selected: [5], command: "", values: values,
                 ranges: [:], locked: locked, preload: false, patch_revision: revision)
    }

    func testIndependentFadersAndAtomicColorFrames() throws {
        let state = desk(values: ["dimmer": 75, "fog": nil, "fan": 53, "red": nil, "green": nil, "blue": nil])
        XCTAssertEqual(state.effectChannels, ["fog", "fan"])
        for channel in ["dimmer", "fog", "fan"] {
            let frame = try XCTUnwrap(state.faderAction(channel, fraction: 0.25))
            XCTAssertEqual(frame.attribute, channel)
            XCTAssertEqual(frame.value, 25)
            XCTAssertEqual(frame.relative, false)
        }
        XCTAssertTrue(state.hasColor)
        XCTAssertNil(PickerPoint(values: state.values))
        let unsupported = desk(values: ["fog": 20, "red": 0.5])
        XCTAssertEqual(unsupported.effectChannels, ["fog"])
        XCTAssertNil(unsupported.faderAction("fan", fraction: 0.2))
        XCTAssertNil(PickerPoint(hue: 0, saturation: 1).action(unsupported))
        for index in 0..<6 {
            let point = PickerPoint(hue: Double(index) / 6, saturation: 0.8)
            let frame = try XCTUnwrap(point.action(state))
            XCTAssertEqual(frame.type, "color")
            XCTAssertEqual(frame.show_id, show)
            let readback = try XCTUnwrap(PickerPoint(values: ["red": frame.red, "green": frame.green, "blue": frame.blue]))
            XCTAssertEqual(readback.hue, point.hue, accuracy: 1e-6)
            XCTAssertEqual(readback.saturation, point.saturation, accuracy: 1e-6)
        }
        let size = CGSize(width: 300, height: 100)
        let green = try XCTUnwrap(PickerPoint(CGPoint(x: 100, y: -4), in: size).action(state))
        XCTAssertEqual([green.red, green.green, green.blue], [0, 1, 0])
        let white = try XCTUnwrap(PickerPoint(CGPoint(x: 330, y: 120), in: size).action(state))
        XCTAssertEqual([white.red, white.green, white.blue], [1, 1, 1])
    }

    func testAddressChangesRequireLiveExactRowAndUnchangedRevision() throws {
        let old = row(2, 14)
        let state = desk(old)
        XCTAssertNil(AddressEdit(row: old, liveShowID: nil, desk: state))
        XCTAssertNil(AddressEdit(row: old, liveShowID: UUID(), desk: state))
        XCTAssertNil(AddressEdit(row: old, liveShowID: show, desk: desk(old, revision: nil)))
        XCTAssertNil(AddressEdit(row: old, liveShowID: show, desk: desk(old, locked: true)))
        XCTAssertNil(AddressEdit(row: row(2, 14, instance: 0), liveShowID: show, desk: state))
        let edit = try XCTUnwrap(AddressEdit(row: old, liveShowID: show, desk: state))
        XCTAssertNil(edit.action(universe: 2, address: 14))
        XCTAssertNil(edit.action(universe: 65536, address: 1))
        XCTAssertNil(edit.action(universe: 0, address: 1))
        XCTAssertNil(edit.action(universe: 1, address: 498))
        let change = try XCTUnwrap(edit.action(universe: 65535, address: 497))
        XCTAssertEqual(change.type, "patch_address")
        XCTAssertEqual(change.row, old)
        XCTAssertEqual(change.expected_patch_revision, 7)
        let next = row(65535, 497)
        let updated = try XCTUnwrap(AddressEdit(row: next, liveShowID: show, desk: desk(next, revision: 8)))
        var edits = PatchEdits()
        edits.begin(change, reverting: false)
        edits.resolve("wrong id", ok: true)
        XCTAssertNil(edits.revert(updated))
        edits.resolve(change.request_id, ok: false)
        XCTAssertNil(edits.revert(updated))
        edits.begin(change, reverting: false)
        edits.resolve(change.request_id, ok: true)
        XCTAssertNil(edits.revert(edit))
        let moved = row(1, 22)
        XCTAssertNil(edits.revert(try XCTUnwrap(AddressEdit(row: moved, liveShowID: show, desk: desk(moved, revision: 9)))))
        let revert = try XCTUnwrap(edits.revert(updated))
        XCTAssertEqual(revert.row, next)
        XCTAssertEqual(revert.expected_patch_revision, 8)
        XCTAssertEqual(revert.universe ?? nil, 2)
        XCTAssertEqual(revert.address ?? nil, 14)
        edits.begin(revert, reverting: true)
        edits.resolve(revert.request_id, ok: true)
        XCTAssertNil(edits.revert(updated))
    }

    func testRestorePreviouslyUnpatchedSendsExplicitNullPair() throws {
        let old = row(nil, nil, instance: 0)
        let next = row(1, 1, instance: 0)
        let edit = try XCTUnwrap(AddressEdit(row: old, liveShowID: show, desk: desk(old)))
        let change = try XCTUnwrap(edit.action(universe: 1, address: 1))
        var edits = PatchEdits()
        edits.begin(change, reverting: false)
        edits.resolve(change.request_id, ok: true)
        let updated = try XCTUnwrap(AddressEdit(row: next, liveShowID: show, desk: desk(next, revision: 8)))
        let revert = try XCTUnwrap(edits.revert(updated))
        let frame = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(revert)) as? [String: Any])
        XCTAssertTrue(frame["universe"] is NSNull)
        XCTAssertTrue(frame["address"] is NSNull)
    }
}
