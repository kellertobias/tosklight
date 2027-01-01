import SwiftUI

struct FocusView: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote
    @State private var fine = false
    private var aim: Bool { state.values.keys.contains("pan") || state.values.keys.contains("tilt") }
    private var lens: Bool { state.values.keys.contains("zoom") || state.values.keys.contains("focus") }

    var body: some View {
        VStack(spacing: 6) {
            StepFixtures(canRestore: state.can_restore_selection == true)
            SelectionLine(state: state)
            if state.selected.isEmpty {
                ContentUnavailableView("Select fixtures first", systemImage: "scope",
                                       description: Text("Use Select to choose fixtures or a group."))
            } else if state.values.isEmpty {
                Text("No adjustable attributes for this selection.").foregroundStyle(Color.soft)
                Spacer()
            } else {
                if aim || lens {
                    HStack(spacing: 10) {
                        ForEach(["pan", "tilt"], id: \.self) { attribute in
                            if state.values.keys.contains(attribute) {
                                Text("\(attribute.capitalized) \(readout(state.values[attribute] ?? nil, "°"))")
                                    .font(.subheadline.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
                            }
                        }
                        Spacer(minLength: 0)
                        Button("Fine ×0.1") { fine.toggle() }
                            .font(.subheadline.bold()).padding(.horizontal, 12).frame(minHeight: 44)
                            .foregroundStyle(fine ? Color.black : Color.soft)
                            .background(fine ? Color.signal : Color.panel, in: RoundedRectangle(cornerRadius: 8))
                            .accessibilityValue(fine ? "On" : "Off")
                    }
                }
                VStack(spacing: 8) {
                    HStack(spacing: 8) {
                        if aim {
                            RatePad(state: state, fine: fine)
                        } else if lens {
                            BeamEditor(state: state, fine: fine)
                        }
                        if state.values.keys.contains("dimmer") {
                            TouchFader(label: "Dimmer", level: (state.values["dimmer"] ?? nil).map { $0 / 100 },
                                       vertical: true) { amount in
                                remote.send(Action(type: "value", show_id: state.show_id, attribute: "dimmer",
                                                   value: amount * 100, relative: false))
                            }.frame(width: aim || lens ? 80 : 112)
                        }
                    }
                    if aim && lens { BeamEditor(state: state, fine: fine) }
                }
                .id(state.selected).id(state.preload)
            }
        }.padding(.vertical, 8)
    }
}

private func readout(_ value: Double?, _ unit: String) -> String {
    value.map { String(format: "%.1f", $0) + unit } ?? "Mixed"
}

private struct RatePad: View {
    let state: Snapshot
    let fine: Bool
    @EnvironmentObject private var remote: Remote
    @Environment(\.scenePhase) private var phase
    @GestureState private var vector = AimVector.neutral
    private var moving: Bool { vector.moving }

    var body: some View {
        GeometryReader { geo in
            let side = min(geo.size.width, geo.size.height)
            let radius = max(1, side / 2 - 26)
            ZStack {
                RoundedRectangle(cornerRadius: 10).fill(Color(rgb: 0x0b1921))
                Rectangle().fill(Color(rgb: 0x29414f)).frame(width: 1)
                Rectangle().fill(Color(rgb: 0x29414f)).frame(height: 1)
                Circle().stroke(Color(rgb: 0x456170), style: StrokeStyle(lineWidth: 1, dash: [4, 5]))
                    .frame(width: side * 0.84, height: side * 0.84)
                Circle().stroke(Color.line, lineWidth: 2).frame(width: 44, height: 44)
                Circle().fill(Color.signal).frame(width: 22, height: 22)
                    .overlay(Circle().stroke(.white, lineWidth: 1.5))
                    .offset(x: moving ? vector.x * radius : 0, y: moving ? vector.y * radius : 0)
            }
            .frame(width: side, height: side).contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).updating($vector) { drag, value, _ in
                value = AimVector(x: (drag.location.x - side / 2) / radius,
                                  y: (drag.location.y - side / 2) / radius)
            })
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityElement(children: .ignore).accessibilityLabel("Drag to aim")
            .accessibilityHint("Hold farther from the center to move faster. Release to stop.")
        }
        // Holding the pad continues to move at a constant rate, even without touch events.
        // Never catch up after a missed tick. Releasing, changing selection or leaving cancels the loop.
        .task(id: moving && phase == .active) {
            guard moving && phase == .active else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
                guard !Task.isCancelled, moving, remote.enabled,
                      remote.snapshot?.selected == state.selected, remote.snapshot?.preload == state.preload else { return }
                let change = vector.delta(seconds: 0.05, fine: fine)
                step("pan", change.pan)
                step("tilt", change.tilt)
            }
        }
        .id(fine)
    }

    private func step(_ key: String, _ delta: Double) {
        guard state.values.keys.contains(key), abs(delta) >= 0.0001 else { return }
        remote.send(Action(type: "value", show_id: state.show_id, attribute: key, value: delta, relative: true))
    }
}

private extension BeamGeometry {
    func diagram(focus: Bool, zoom: Bool) -> some View {
        Canvas { context, _ in
            let start = CGPoint(x: left, y: center)
            let upper = CGPoint(x: right, y: center - half)
            let lower = CGPoint(x: right, y: center + half)
            let edge = Color(rgb: 0x59d7fb)
            let amber = Color(rgb: 0xffbe61)
            context.fill(Path { path in
                path.move(to: start); path.addLine(to: upper); path.addLine(to: lower); path.closeSubpath()
            }, with: .color(Color(rgb: 0x48bded).opacity(0.15)))
            context.stroke(Path { path in path.move(to: start); path.addLine(to: CGPoint(x: right, y: center)) },
                           with: .color(Color(rgb: 0x456170)), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
            context.stroke(Path { path in path.move(to: upper); path.addLine(to: start); path.addLine(to: lower) },
                           with: .color(edge), lineWidth: 2)
            if focus {
                let height = half * position + 10
                let rect = CGRect(x: plane - 1.5, y: center - height, width: 3, height: height * 2)
                context.fill(Path(rect), with: .color(amber))
                let knob = Path(roundedRect: CGRect(x: plane - 13, y: center - 11, width: 26, height: 22), cornerRadius: 4)
                context.fill(knob, with: .color(amber))
                context.stroke(knob, with: .color(Color(rgb: 0xfff0d2)), lineWidth: 2)
            }
            if zoom {
                for sign: CGFloat in [-1, 1] {
                    let y = center + sign * reach
                    context.stroke(Path { path in
                        path.move(to: CGPoint(x: right, y: center + sign * half))
                        path.addLine(to: CGPoint(x: right, y: y))
                    }, with: .color(edge), style: StrokeStyle(lineWidth: 1, dash: [2, 3]))
                    let knob = Path(ellipseIn: CGRect(x: right - 9, y: y - 9, width: 18, height: 18))
                    context.fill(knob, with: .color(.signal))
                    context.stroke(knob, with: .color(Color(rgb: 0xcffaff)), lineWidth: 2)
                }
            }
        }
    }
}

private struct BeamEditor: View {
    let state: Snapshot
    let fine: Bool
    @EnvironmentObject private var remote: Remote
    @GestureState private var touching = false
    @State private var grab: Grab?
    @State private var editing: Double?
    @State private var last = Date.distantPast
    @State private var submitted: Double?

    private struct Grab {
        let control: String
        let initial: Double
        let diagram: BeamGeometry
        let fraction: CGFloat
        let sign: CGFloat
    }

    private var focus: ClosedRange<Double>? {
        state.values.keys.contains("focus") ? state.limits("focus") ?? 0...100 : nil
    }
    private var zoom: ClosedRange<Double>? {
        state.values.keys.contains("zoom") ? state.limits("zoom") ?? 0...180 : nil
    }

    private func current(_ control: String) -> Double? {
        if grab?.control == control, let editing { return editing }
        return state.values[control] ?? nil
    }

    private func geometry(_ size: CGSize) -> BeamGeometry {
        let zoomBounds = zoom ?? 0...60
        let angle = current("zoom") ?? (zoomBounds.lowerBound + zoomBounds.upperBound) / 2
        let low = focus?.lowerBound ?? 0
        let span = (focus?.upperBound ?? 100) - low
        let position = ((current("focus") ?? low + span / 2) - low) / span
        return BeamGeometry(size: size, angle: angle, maximumAngle: zoomBounds.upperBound, position: position)
    }

    var body: some View {
        VStack(spacing: 4) {
            GeometryReader { proxy in
                let diagram = geometry(proxy.size)
                diagram.diagram(focus: focus != nil, zoom: zoom != nil)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 0)
                        .updating($touching) { _, flag, _ in flag = true }
                        .onChanged { update($0, diagram, final: false) }
                        .onEnded { update($0, diagram, final: true); release() })
                    .onChange(of: touching) { if !touching { release() } }
            }
            HStack(spacing: 18) {
                if zoom != nil { readoutLabel("zoom", unit: "°", color: Color(rgb: 0x59d7fb)) }
                if focus != nil { readoutLabel("focus", unit: "%", color: Color(rgb: 0xffbe61)) }
            }
        }.padding(8).background(Color.panel, in: RoundedRectangle(cornerRadius: 8))
    }

    private func readoutLabel(_ name: String, unit: String, color: Color) -> some View {
        HStack(spacing: 5) {
            Text(name.capitalized)
            Text(readout(current(name), unit)).bold().monospacedDigit()
        }
        .foregroundStyle(color).font(.subheadline).lineLimit(1).minimumScaleFactor(0.7)
        .accessibilityElement(children: .combine)
        .accessibilityAdjustableAction { direction in
            let delta = (direction == .increment ? 1.0 : -1.0) * (fine ? 0.1 : 1)
            remote.send(Action(type: "value", show_id: state.show_id, attribute: name, value: delta, relative: true))
        }
    }

    private func start(_ p: CGPoint, _ d: BeamGeometry) -> Grab? {
        let distance = abs(p.y - d.center)
        let handle = zoom != nil && hypot(p.x - d.right, distance - d.reach) <= 22
        if !handle, let focus, abs(p.x - d.plane) <= 22, distance <= max(22, d.half * d.position + 10) {
            let initial = current("focus") ?? (focus.lowerBound + focus.upperBound) / 2
            return Grab(control: "focus", initial: initial, diagram: d, fraction: 1, sign: 1)
        }
        let fraction = min(1, max(0.2, (p.x - d.left) / d.length))
        guard zoom != nil, handle || abs(distance - d.half * fraction) <= 22 else { return nil }
        return Grab(control: "zoom", initial: d.angle, diagram: d, fraction: handle ? 1 : fraction,
                    sign: p.y < d.center ? -1 : 1)
    }

    private func update(_ drag: DragGesture.Value, _ diagram: BeamGeometry, final: Bool) {
        if grab == nil { grab = start(drag.startLocation, diagram) }
        guard let grab else { return }
        let d = grab.diagram
        let distance = grab.control == "focus" ? drag.translation.width : drag.translation.height
        guard abs(distance) > 2 || editing != nil else { return }
        let value: Double
        if grab.control == "focus", let focus {
            value = d.focusDelta(drag.translation.width, initial: grab.initial, fine: fine, limits: focus)
        } else if let zoom {
            value = d.zoomDelta(grab.sign * drag.translation.height, fraction: grab.fraction, fine: fine, limits: zoom)
        } else { return }
        let next = (value * 100).rounded() / 100
        guard abs(next - grab.initial) >= 0.005 || submitted != nil else { return }
        editing = next
        if next != submitted && (final || Date().timeIntervalSince(last) >= 1.0 / 30) {
            submitted = next
            last = Date()
            remote.send(Action(type: "value", show_id: state.show_id, attribute: grab.control, value: next, relative: false))
        }
    }

    private func release() {
        grab = nil
        editing = nil
        submitted = nil
        last = .distantPast
    }
}
