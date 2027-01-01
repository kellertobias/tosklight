import Foundation

/// Control's rate joystick. Bound the stick to a circle before applying each axis's dead zone.
struct AimVector: Equatable {
    let x: Double
    let y: Double
    static let neutral = AimVector(x: 0, y: 0)
    private static let deadZone = 0.08

    init(x: Double, y: Double) {
        let horizontal = min(1, max(-1, x))
        let vertical = min(1, max(-1, y))
        let length = max(1, hypot(horizontal, vertical))
        self.x = horizontal / length
        self.y = vertical / length
    }

    var moving: Bool { max(abs(x), abs(y)) > Self.deadZone }

    /// One delayed frame is never allowed to make a large jump.
    func delta(seconds: Double, fine: Bool) -> (pan: Double, tilt: Double) {
        let duration = min(0.05, max(0, seconds)) * (fine ? 0.1 : 1)
        func response(_ axis: Double) -> Double {
            let ratio = max(0, abs(axis) - Self.deadZone) / (1 - Self.deadZone)
            return ratio * ratio * duration * (axis < 0 ? -1 : 1)
        }
        return (response(x) * 120, response(-y) * 90)
    }
}

/// The Focus dialog displays a full opening angle. Its orange plane is a normalized lens position.
struct BeamGeometry {
    let size: CGSize
    let maxTangent: Double
    let angle: Double
    let position: Double
    var center: CGFloat { size.height / 2 }
    var maximum: CGFloat { max(8, center - 28) }
    var half: CGFloat { maximum * Self.tangent(angle) / maxTangent }
    var reach: CGFloat { min(max(10, center - 12), max(44, half)) }
    var left: CGFloat { 26 }
    var right: CGFloat { max(left + 1, size.width - 26) }
    var length: CGFloat { right - left }
    var plane: CGFloat { left + position * length }

    private static func tangent(_ degrees: Double) -> Double { tan(min(170, max(0, degrees)) * .pi / 360) }

    init(size: CGSize, angle: Double, maximumAngle: Double, position: Double) {
        self.size = size
        self.angle = min(angle, maximumAngle)
        self.position = min(1, max(0, position))
        maxTangent = max(1e-6, Self.tangent(maximumAngle))
    }

    func zoomDelta(_ distance: CGFloat, fraction: CGFloat, fine: Bool, limits: ClosedRange<Double>) -> Double {
        let opening = max(0, half + distance / max(0.2, fraction) * (fine ? 0.1 : 1))
        let degrees = atan(opening / maximum * maxTangent) * 360 / Double.pi
        return min(limits.upperBound, max(limits.lowerBound, degrees))
    }

    func focusDelta(_ distance: CGFloat, initial: Double, fine: Bool, limits: ClosedRange<Double>) -> Double {
        let change = distance / length * (limits.upperBound - limits.lowerBound)
        return min(limits.upperBound, max(limits.lowerBound, initial + change * (fine ? 0.1 : 1)))
    }
}

func faderValue(_ point: CGPoint, _ size: CGSize, vertical: Bool) -> Double {
    let raw = vertical ? 1 - point.y / max(1, size.height) : point.x / max(1, size.width)
    return Double(min(1, max(0, raw)))
}
