import XCTest
@testable import ToskLightRemote

final class GestureMathTests: XCTestCase {
    func testJoystickDeadZoneAndAcceleration() {
        let neutral = AimVector(x: 0.08, y: -0.07)
        XCTAssertFalse(neutral.moving)
        XCTAssertEqual(neutral.delta(seconds: 0.05, fine: false).pan, 0)
        XCTAssertEqual(neutral.delta(seconds: 0.05, fine: false).tilt, 0)
        // At one fifth of travel even Fine commands still reach the transport.
        for fine in [true, false] {
            let gentle = AimVector(x: 0.2, y: 0.2).delta(seconds: 0.05, fine: fine)
            XCTAssertGreaterThan(gentle.pan, 0.0001)
            XCTAssertLessThan(gentle.tilt, -0.0001)
        }
        // Quarter and half of usable travel, after the 8% dead zone.
        let quarter = AimVector(x: 0.31, y: 0)
        XCTAssertEqual(quarter.delta(seconds: 0.05, fine: false).pan, 6 / 256, accuracy: 1e-6)
        let half = AimVector(x: 0.54, y: 0)
        XCTAssertTrue(half.moving)
        XCTAssertEqual(half.delta(seconds: 0.05, fine: false).pan, 0.375, accuracy: 1e-6)
        XCTAssertEqual(half.delta(seconds: 0.05, fine: true).pan, 0.0375, accuracy: 1e-6)
        let edge = AimVector(x: 1, y: 0)
        XCTAssertEqual(edge.delta(seconds: 0.05, fine: false).pan, 6, accuracy: 1e-6)
        XCTAssertEqual(edge.delta(seconds: 0.05, fine: true).pan, 0.6, accuracy: 1e-6)
        XCTAssertEqual(edge.delta(seconds: 2, fine: false).pan, 6, accuracy: 1e-6)
        XCTAssertEqual(AimVector(x: 0, y: -1).delta(seconds: 0.05, fine: false).tilt, 4.5, accuracy: 1e-6)
        let diagonal = AimVector(x: -1, y: 1)
        XCTAssertEqual(hypot(diagonal.x, diagonal.y), 1, accuracy: 1e-6)
        let delta = diagonal.delta(seconds: 0.05, fine: false)
        let diagonalRatio = pow((1 / sqrt(2.0) - 0.08) / 0.92, 4)
        XCTAssertEqual(delta.pan, -6 * diagonalRatio, accuracy: 1e-6)
        XCTAssertEqual(delta.tilt, -4.5 * diagonalRatio, accuracy: 1e-6)
    }

    func testZoomAndFocusRespectInitialGrabAndBounds() {
        let beam = BeamGeometry(size: CGSize(width: 352, height: 200), angle: 30, maximumAngle: 60, position: 0.25)
        XCTAssertEqual(beam.plane, 101, accuracy: 1e-6)
        XCTAssertEqual(beam.zoomDelta(0, fraction: 1, fine: false, limits: 5...60), 30, accuracy: 1e-6)
        XCTAssertEqual(beam.zoomDelta(10, fraction: 1, fine: false, limits: 5...60),
                       beam.zoomDelta(5, fraction: 0.5, fine: false, limits: 5...60), accuracy: 1e-6)
        XCTAssertEqual(beam.zoomDelta(200, fraction: 1, fine: false, limits: 5...60), 60)
        XCTAssertEqual(beam.zoomDelta(-200, fraction: 1, fine: false, limits: 5...60), 5)
        XCTAssertEqual(beam.focusDelta(150, initial: 25, fine: false, limits: 0...100), 75)
        XCTAssertEqual(beam.focusDelta(150, initial: 25, fine: true, limits: 0...100), 30)
        XCTAssertEqual(beam.focusDelta(-150, initial: 25, fine: false, limits: 0...100), 0)
    }

    func testFadersAreBoundedAndReverseTheVerticalAxis() {
        let size = CGSize(width: 100, height: 200)
        let point = CGPoint(x: 10, y: 50)
        XCTAssertEqual(faderValue(point, size, vertical: false), 0.1)
        XCTAssertEqual(faderValue(point, size, vertical: true), 0.75)
        XCTAssertEqual(faderValue(CGPoint(x: -5, y: 0), size, vertical: false), 0)
        XCTAssertEqual(faderValue(CGPoint(x: 0, y: -5), size, vertical: true), 1)
    }
}
