import XCTest
@testable import ToskLightRemote

final class RemoteTests: XCTestCase {
    let identity = UUID()
    private func code(_ addresses: [String], version: Int = 1, port: Int = 25000) throws -> String {
        let invite = Invitation(version: version, desk_id: identity, port: port, addresses: addresses,
                                fingerprint: String(repeating: "ab", count: 32), invitation: "one-use")
        return String(decoding: try JSONEncoder().encode(invite), as: UTF8.self)
    }

    func testScanRequiresLocalAddressAndSupportedVersion() throws {
        XCTAssertEqual(try Invitation.parse(code(["192.168.10.2"])).desk_id, identity)
        XCTAssertThrowsError(try Invitation.parse(code(["198.51.100.1"])))
        XCTAssertThrowsError(try Invitation.parse(code(["10.0.0.2@other"])))
        XCTAssertThrowsError(try Invitation.parse(code(["10.0.0.2"], version: 2)))
        XCTAssertThrowsError(try Invitation.parse(code(["10.0.0.2"], port: 0)))
        XCTAssertThrowsError(try Invitation.parse("not a QR invitation"))
    }

    func testDiscoveryOnlyAcceptsDesksWithAnInstallationID() {
        var record = ["role": Data("editor".utf8), "desk_id": Data(identity.uuidString.utf8)]
        let addresses = ["fe80::1", "10.0.0.5"]
        XCTAssertNil(NearbyDesk(txt: record, addresses: addresses, port: 5000))
        record["role"] = Data("desk".utf8)
        let desk = NearbyDesk(txt: record, addresses: addresses, port: 5000)
        XCTAssertEqual(desk?.port, 25000)
        XCTAssertEqual(desk?.addresses, ["10.0.0.5"])
        XCTAssertEqual(desk?.id, identity)
        record["desk_id"] = nil
        XCTAssertNil(NearbyDesk(txt: record, addresses: addresses, port: 5000))
    }

    func testPlaybackButtonsRespectTheAssignment() {
        func buttons(_ actions: [String]) -> [String] {
            Playback(page: 1, slot: 2, name: "Test", active: false, actions: actions).legacyButtons
        }
        XCTAssertEqual(buttons(["go", "off"]), ["off", "go"])
        XCTAssertEqual(buttons(["on", "off"]), ["off", "on"])
        XCTAssertEqual(buttons(["go"]), ["go"])
        XCTAssertEqual(buttons(["unsupported"]), [])
    }

    func testPlaybackIsExplicitlyPagedAndGestureIDsAreUnique() throws {
        let command = Action(type: "playback", show_id: identity, page: 2, slot: 1, action: "go")
        let data = try JSONEncoder().encode(command)
        let frame = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(frame["page"] as? Int, 2)
        XCTAssertEqual(frame["slot"] as? Int, 1)
        XCTAssertEqual(frame["show_id"] as? String, identity.uuidString)
        XCTAssertNotEqual(command.request_id, Action(type: "playback", page: 2, slot: 1, action: "go").request_id)
    }

    func testControlUpdatesRequireMatchingSnapshotAndRetainLists() throws {
        let state = ControlState(show_id: identity, selected: [4], command: "4", values: ["pan": -22],
                                 ranges: ["pan": [-270, 270]], locked: false, preload: true,
                                 address_highlight: AddressHighlight(fixture: 7, suppressed: true), can_restore_selection: true)
        XCTAssertThrowsError(try state.applying(to: nil))
        func snapshot(_ id: UUID) -> Snapshot {
            Snapshot(show_id: id, show_name: "Test", fixtures: [NumberedItem(id: 4, name: "Spot")], patch: [],
                     groups: [], presets: [], playbacks: [], selected: [], command: "", values: [:],
                     ranges: [:], locked: false, preload: false, patch_revision: 23)
        }
        XCTAssertThrowsError(try state.applying(to: snapshot(UUID())))
        let updated = try state.applying(to: snapshot(identity))
        XCTAssertEqual(updated.selected, [4])
        XCTAssertEqual(updated.can_restore_selection, true)
        XCTAssertEqual(updated.patch, [])
        XCTAssertEqual(updated.patch_revision, 23)
        XCTAssertEqual(updated.fixtures.first?.name, "Spot")
        XCTAssertEqual(updated.limits("pan"), -270...270)
        XCTAssertTrue(updated.preload)
        XCTAssertEqual(updated.address_highlight?.fixture, 7)
        XCTAssertEqual(updated.address_highlight?.suppressed, true)
    }

    func testAddressHighlightUsesLiveTargetAndExactShowAndPatch() throws {
        func row(_ address: Int?) -> PatchRow {
            PatchRow(id: 7, name: "Spot", fixture_type: "Mover", mode: "Standard",
                     instance: 1, split: 2, universe: 3, address: address, footprint: 16)
        }
        let spot = row(13)
        func desk(_ fixture: Int? = nil, locked: Bool = false, suppressed: Bool = false,
                  address: Int? = 13) -> Snapshot {
            Snapshot(show_id: identity, show_name: "Test", fixtures: [], patch: [row(address)],
                     groups: [], presets: [], playbacks: [], selected: [7], command: "", values: [:],
                     ranges: [:], locked: locked, preload: suppressed,
                     address_highlight: AddressHighlight(fixture: fixture, suppressed: suppressed))
        }
        func request(_ state: Snapshot?, _ entry: PatchRow, _ id: UUID?) -> Action? {
            guard case let .ready(action) = HighlightButton(row: entry, showID: id, desk: state) else { return nil }
            return action
        }
        let action = try XCTUnwrap(request(desk(3), spot, identity))
        let frame = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(action)) as? [String: Any])
        XCTAssertEqual(frame["type"] as? String, "address_highlight")
        XCTAssertEqual(frame["show_id"] as? String, identity.uuidString)
        XCTAssertEqual(frame["active"] as? Bool, true)
        XCTAssertEqual((frame["row"] as? [String: Any])?["instance"] as? Int, 1)
        XCTAssertEqual(action.row, spot)
        XCTAssertEqual(request(desk(7), spot, identity)?.active, false)
        XCTAssertEqual(request(desk(7, suppressed: true), spot, identity)?.active, false)
        XCTAssertNil(request(nil, spot, identity))
        XCTAssertNil(request(desk(), spot, nil))
        XCTAssertNil(request(desk(), spot, UUID()))
        XCTAssertNil(request(desk(), row(23), identity))
        XCTAssertNil(request(desk(address: nil), row(nil), identity))
        XCTAssertNil(request(desk(locked: true), spot, identity))
        XCTAssertNil(request(desk(suppressed: true), spot, identity))
        var older = desk()
        older.address_highlight = nil
        XCTAssertNil(request(older, spot, identity))
    }
}
