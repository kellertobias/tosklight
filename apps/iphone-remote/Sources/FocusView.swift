import SwiftUI

struct FocusView: View {
    let state: Snapshot
    @State private var fine = false
    private var aim: Bool { state.values.keys.contains("pan") || state.values.keys.contains("tilt") }
    private var lens: Bool { state.values.keys.contains("zoom") || state.values.keys.contains("focus") }
    private var color: Bool { state.hasColor && !(aim || lens) }

    var body: some View {
        VStack(spacing: 6) {
            StepFixtures(state: state)
            SelectionLine(state: state)
            if state.selected.isEmpty {
                ContentUnavailableView("Select fixtures first", systemImage: "scope",
                                       description: Text("Use Select to choose fixtures or a group."))
            } else if state.values.isEmpty {
                Text("No adjustable attributes for this selection.").foregroundStyle(Color.soft)
                Spacer()
            } else {
                if aim || lens {
                    HStack(spacing: 6) {
                        ForEach(["pan", "tilt"], id: \.self) { attribute in
                            if state.values.keys.contains(attribute) {
                                Text("\(attribute.capitalized) \(readout(state.values[attribute] ?? nil, "°"))")
                                    .font(.subheadline.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
                            }
                        }
                        Spacer(minLength: 0)
                        Button("Fine ×0.1") { fine.toggle() }
                            .font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(0.75)
                            .frame(width: 76, height: 44)
                            .foregroundStyle(fine ? Color.black : Color.soft)
                            .background(fine ? Color.signal : Color.panel, in: RoundedRectangle(cornerRadius: 8))
                            .accessibilityValue(fine ? "On" : "Off")
                        if state.hasColor {
                            ColorSpecialButton(state: state, compact: true)
                                .frame(width: 80)
                                .id(state.selected).id(state.preload)
                        }
                    }
                }
                VStack(spacing: 8) {
                    HStack(spacing: 8) {
                        if aim {
                            RatePad(state: state, fine: fine)
                        } else if lens {
                            BeamEditor(state: state, fine: fine)
                        } else if color {
                            VStack(spacing: 8) {
                                ColorSpecialButton(state: state)
                                FocusColorPicker(state: state)
                            }
                        }
                        if state.values.keys.contains("dimmer") {
                            FocusFader(state: state, channel: "dimmer", vertical: true)
                                .frame(width: aim || lens || color ? 80 : 100)
                        }
                        if !(aim || lens || color) {
                            ForEach(state.effectChannels, id: \.self) { channel in
                                FocusFader(state: state, channel: channel, vertical: true).frame(maxWidth: 100)
                            }
                        }
                    }
                    if aim && lens { BeamEditor(state: state, fine: fine) }
                    if (aim || lens || color) && !state.effectChannels.isEmpty {
                        HStack(spacing: 8) {
                            ForEach(state.effectChannels, id: \.self) { channel in
                                FocusFader(state: state, channel: channel, vertical: false)
                            }
                        }.frame(height: 52)
                    }
                }
                .id(state.selected).id(state.preload)
            }
        }.padding(.vertical, 8)
    }
}

private struct ColorSpecialButton: View {
    let state: Snapshot
    var compact = false
    @EnvironmentObject private var remote: Remote
    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: compact ? 4 : 8) {
                if let r = state.values["red"] ?? nil, let g = state.values["green"] ?? nil,
                   let b = state.values["blue"] ?? nil {
                    RoundedRectangle(cornerRadius: 5).fill(Color(red: r, green: g, blue: b))
                        .frame(width: compact ? 18 : 36, height: compact ? 18 : 26)
                        .overlay(RoundedRectangle(cornerRadius: 5).stroke(Color.soft))
                } else {
                    Image(systemName: "circle.lefthalf.filled")
                }
                Text("Color")
                if !compact { Image(systemName: "arrow.up.left.and.arrow.down.right").font(.caption) }
            }.lineLimit(1).minimumScaleFactor(0.75)
                .font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 44)
                .background(Color.raised, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.line))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Color special dialog")
        .fullScreenCover(isPresented: $open) {
            NavigationStack {
                VStack(spacing: 8) {
                    SelectionLine(state: state)
                    if let issue = remote.problem { Text(issue).font(.footnote).foregroundStyle(Color.amber).lineLimit(2) }
                    FocusColorPicker(state: state, expanded: true)
                    HStack(spacing: 4) {
                        ForEach(0..<7, id: \.self) { index in
                            let point = PickerPoint(hue: Double(index) / 6, saturation: index == 6 ? 0 : 1)
                            Button {
                                if remote.snapshot?.selected == state.selected, remote.snapshot?.preload == state.preload,
                                   let action = point.action(state) { remote.send(action) }
                            } label: {
                                RoundedRectangle(cornerRadius: 7)
                                    .fill(Color(hue: point.hue, saturation: point.saturation, brightness: 1))
                                    .frame(height: 46)
                            }
                            .accessibilityLabel(["Red", "Yellow", "Green", "Cyan", "Blue", "Magenta", "Open"][index])
                        }
                    }
                }
                .padding().background(Color.base.ignoresSafeArea())
                .navigationTitle("Color").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { open = false } } }
            }
        }
    }
}

private struct FocusFader: View {
    let state: Snapshot
    let channel: String
    let vertical: Bool
    @EnvironmentObject private var remote: Remote

    var body: some View {
        TouchFader(label: channel.capitalized, level: (state.values[channel] ?? nil).map { $0 / 100 },
                   vertical: vertical) { amount in
            if let action = state.faderAction(channel, fraction: amount) { remote.send(action) }
        }
    }
}

private struct FocusColorPicker: View {
    let state: Snapshot
    var expanded = false
    @EnvironmentObject private var remote: Remote
    @GestureState private var editing: PickerPoint?
    @State private var last = Date.distantPast
    @State private var submitted: PickerPoint?
    @State private var rememberedHue: Double = 0

    var body: some View {
        let color = PickerPoint(values: state.values, previousHue: rememberedHue)
        let current = editing ?? color
        VStack(spacing: 6) {
            GeometryReader { geo in
                let diameter = max(1, min(geo.size.width, geo.size.height) - 12)
                let size = CGSize(width: diameter, height: diameter)
                wheel(current, size)
                    .frame(width: diameter, height: diameter)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            HStack {
                Text(current.map { String(format: "Hue %.0f°", $0.hue * 360) } ?? "Mixed")
                    .accessibilityAdjustableAction { direction in
                        let hue = (current?.hue ?? rememberedHue) + (direction == .increment ? 1 : -1) / 360
                        send(PickerPoint(hue: hue - floor(hue), saturation: current?.saturation ?? 1))
                    }
                Spacer(minLength: 4)
                if let current {
                    RoundedRectangle(cornerRadius: 4)
                        .fill(Color(hue: current.hue, saturation: current.saturation, brightness: 1))
                        .frame(width: 56, height: 18)
                }
            }.font(.subheadline.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
            TouchFader(label: "Saturation", level: current?.saturation, vertical: false) { amount in
                send(PickerPoint(hue: current?.hue ?? rememberedHue, saturation: amount))
            }.frame(height: 44)
            if expanded {
                ForEach(ColorFader.available(state)) { fader in
                    TouchFader(label: fader.label, level: fader.fraction, vertical: false, format: fader.format) { amount in
                        if let action = fader.action(state, fraction: amount) { dispatch(action) }
                    }.frame(height: 44)
                }
            }
        }
        .onChange(of: color, initial: true) { _, point in
            if let point, point.saturation > 0 { rememberedHue = point.hue }
        }
    }

    private func wheel(_ current: PickerPoint?, _ size: CGSize) -> some View {
        func point(_ drag: DragGesture.Value) -> PickerPoint {
            PickerPoint(drag.location, in: size, previousHue: rememberedHue)
        }
        let spectrum = (0...6).map { Color(hue: Double($0) / 6, saturation: 1, brightness: 1) }
        return ZStack {
            Circle().fill(AngularGradient(colors: spectrum, center: .center, angle: .degrees(-90)))
            Circle().fill(RadialGradient(colors: [.white, .white.opacity(0)], center: .center,
                                         startRadius: 0, endRadius: size.width / 2))
            if let current {
                Circle().strokeBorder(.black, lineWidth: 4)
                    .overlay(Circle().strokeBorder(.white, lineWidth: 2))
                    .frame(width: 20, height: 20)
                    .position(current.position(in: size))
            }
        }
        .contentShape(Circle())
        .gesture(DragGesture(minimumDistance: 0)
            .updating($editing) { drag, value, _ in value = point(drag) }
            .onChanged { drag in
                if Date().timeIntervalSince(last) >= 1.0 / 30 {
                    let pick = point(drag)
                    last = Date()
                    submitted = pick
                    send(pick)
                }
            }
            .onEnded { drag in
                let final = point(drag)
                if submitted != final { send(final) }
                submitted = nil
                last = .distantPast
            })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Color picker")
        .accessibilityHint("Red at the top. Hue increases clockwise and saturation increases towards the edge.")
    }

    private func send(_ point: PickerPoint) {
        rememberedHue = point.hue
        if let action = point.action(state) { dispatch(action) }
    }

    private func dispatch(_ action: Action) {
        guard remote.snapshot?.selected == state.selected, remote.snapshot?.preload == state.preload else { return }
        remote.send(action)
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
