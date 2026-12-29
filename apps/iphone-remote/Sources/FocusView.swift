import SwiftUI

struct FocusView: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote
    @State private var fine = false

    var body: some View {
        VStack(spacing: 0) {
            SelectionLine(state: state)
            if state.selected.isEmpty {
                ContentUnavailableView("Select fixtures first", systemImage: "scope",
                                       description: Text("Use Select to choose fixtures or a group."))
            } else {
                ScrollView {
                    HStack {
                        Text("Position & focus").font(.title3.bold())
                        Spacer()
                        Button("Fine ×0.1") { fine.toggle() }
                            .font(.subheadline.bold()).padding(.horizontal, 12).frame(minHeight: 44)
                            .foregroundStyle(fine ? Color.black : Color.soft)
                            .background(fine ? Color.signal : Color.panel, in: Capsule())
                    }
                    if state.values.keys.contains("pan") && state.values.keys.contains("tilt") {
                        AimPad(state: state, fine: fine).frame(height: 182)
                    }
                    ForEach(["pan", "tilt", "focus", "zoom", "dimmer"], id: \.self) { attribute in
                        if state.values.keys.contains(attribute) {
                            AttributeControl(attribute: attribute, range: state.limits(attribute),
                                             center: state.values[attribute] ?? nil, fine: fine)
                        }
                    }
                    if state.values.isEmpty {
                        Text("No adjustable attributes for this selection.").foregroundStyle(Color.soft).padding()
                    }
                    HStack {
                        ForEach(["Prev", "Highlight", "Next"], id: \.self) { key in
                            Button(key) { remote.key(key.lowercased()) }.buttonStyle(DeskButton())
                        }
                    }.padding(.bottom, 10)
                }.id(state.selected)
            }
        }
    }
}

private struct AimPad: View {
    let state: Snapshot
    let fine: Bool
    @EnvironmentObject private var remote: Remote
    @State private var sent = CGSize.zero
    @State private var point: CGPoint?
    @State private var last = Date.distantPast

    var body: some View {
        GeometryReader { geo in
            ZStack {
                RoundedRectangle(cornerRadius: 12).fill(Color.panel)
                Canvas { context, size in
                    for y in 1...8 {
                        for x in 1...16 {
                            let rect = CGRect(x: CGFloat(x) * size.width / 17 - 1,
                                              y: CGFloat(y) * size.height / 9 - 1, width: 2, height: 2)
                            context.fill(Path(ellipseIn: rect), with: .color(Color.line))
                        }
                    }
                }
                if let point {
                    Image(systemName: "scope").font(.title).foregroundStyle(Color.signal).position(point)
                } else {
                    VStack(spacing: 8) {
                        Image(systemName: "move.3d").font(.title2).foregroundStyle(Color.signal)
                        Text("Drag to aim").foregroundStyle(Color.soft).font(.subheadline)
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .contentShape(Rectangle())
            .highPriorityGesture(DragGesture(minimumDistance: 3)
                .onChanged { update($0, size: geo.size, final: false) }
                .onEnded { update($0, size: geo.size, final: true) })
        }
    }

    private func update(_ gesture: DragGesture.Value, size: CGSize, final: Bool) {
        guard size.width > 0, size.height > 0 else { return }
        point = final ? nil : gesture.location
        guard final || Date().timeIntervalSince(last) > 0.065 else { return }
        last = Date()
        let x = (gesture.translation.width - sent.width) / size.width
        let y = (sent.height - gesture.translation.height) / size.height
        sent = final ? .zero : gesture.translation
        // Gesture sensitivity is independent of fixture travel and mechanical limits.
        for (attr, delta) in [("pan", x), ("tilt", y)] {
            let change = Double(delta) * (fine ? 9 : 90)
            if abs(change) >= 0.001 {
                remote.send(Action(type: "value", attribute: attr, value: change, relative: true))
            }
        }
    }
}

private struct AttributeControl: View {
    let attribute: String
    let range: ClosedRange<Double>?
    let center: Double?
    let fine: Bool
    @EnvironmentObject private var remote: Remote
    @State private var editing: Double?
    @State private var last = Date.distantPast
    private var unit: String { ["focus", "dimmer"].contains(attribute) ? "%" : "°" }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(attribute.capitalized).font(.subheadline.weight(.semibold))
                Spacer()
                Text((editing ?? center).map { String(format: "%.1f", $0) + unit } ?? "Mixed")
                    .foregroundStyle(Color.signal).font(.subheadline.monospacedDigit().bold())
            }.padding(.horizontal, 12)
            HStack(spacing: 6) {
                stepButton(-1)
                if let range {
                    Slider(value: Binding(get: {
                        min(range.upperBound, max(range.lowerBound, editing ?? center ?? 0))
                    }, set: { value in
                        editing = value
                        if Date().timeIntervalSince(last) > 0.065 { submit(value) }
                    }), in: range, onEditingChanged: { active in
                        if !active, let editing { submit(editing); self.editing = nil }
                    }).accessibilityLabel(attribute.capitalized)
                } else {
                    Text("Relative adjustment").font(.caption).foregroundStyle(Color.soft)
                        .frame(maxWidth: .infinity)
                }
                stepButton(1)
            }
        }.padding(.top, 10).background(Color.panel, in: RoundedRectangle(cornerRadius: 10))
    }

    private func stepButton(_ sign: Double) -> some View {
        Button {
            remote.send(Action(type: "value", attribute: attribute, value: sign * (fine ? 0.1 : 1), relative: true))
        } label: {
            Image(systemName: sign < 0 ? "minus" : "plus").frame(width: 44, height: 44)
        }.accessibilityLabel((sign < 0 ? "Decrease " : "Increase ") + attribute)
    }

    private func submit(_ value: Double) {
        guard let range else { return }
        last = Date()
        remote.send(Action(type: "value", attribute: attribute, value: min(range.upperBound, max(range.lowerBound, value))))
    }
}
