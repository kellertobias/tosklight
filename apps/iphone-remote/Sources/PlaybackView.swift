import SwiftUI

struct PlaybackView: View {
    let state: Snapshot
    @State private var page: Int?

    var body: some View {
        let pages = Set(state.playbacks.map(\.page)).sorted()
        let current = page.flatMap { pages.contains($0) ? $0 : nil } ?? pages.first
        VStack(spacing: 8) {
            HStack {
                Text("Playbacks").font(.title3.bold())
                Spacer()
                if let current {
                    Menu {
                        ForEach(pages, id: \.self) { id in Button("Page \(id)") { page = id } }
                    } label: {
                        Label("Page \(current)", systemImage: "chevron.down").frame(minHeight: 44)
                    }
                }
            }
            if pages.isEmpty {
                ContentUnavailableView("No playbacks", systemImage: "play.circle")
            } else {
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(state.playbacks.filter { $0.page == current }, id: \.slot) { item in
                            PlaybackStrip(item: item, show: state.show_id)
                        }
                    }.padding(.bottom, 8)
                }.id(current)
            }
        }
    }
}

private struct PlaybackStrip: View {
    let item: Playback
    let show: UUID
    @EnvironmentObject private var remote: Remote
    @State private var faderMode = false

    var body: some View {
        let faders = item.faders ?? []
        let buttons = item.buttons?.isEmpty == false || item.buttons == nil && !item.legacyButtons.isEmpty
        let showFaders = !faders.isEmpty && (faderMode || !buttons)
        VStack(spacing: 8) {
            HStack(spacing: 6) {
                Circle().fill(item.active ? Color.running : Color.line).frame(width: 8, height: 8)
                Text("PB \(item.page).\(item.slot)").font(.caption.monospacedDigit().bold()).foregroundStyle(Color.soft)
                Spacer(minLength: 4)
                Text(item.name.isEmpty ? "Untitled" : item.name)
                    .font(.subheadline.bold()).lineLimit(2).multilineTextAlignment(.trailing)
                if !faders.isEmpty && buttons {
                    Button(showFaders ? "Buttons" : "Faders") { faderMode.toggle() }
                        .font(.subheadline.bold()).frame(minWidth: 60, minHeight: 44)
                        .accessibilityLabel("Show \(showFaders ? "buttons" : "faders") for playback \(item.page).\(item.slot)")
                }
            }
            HStack(spacing: 6) {
                if showFaders {
                    VStack(spacing: 6) {
                        ForEach(faders, id: \.number) { fader in
                            TouchFader(label: fader.label, level: fader.value, vertical: false) { value in
                                remote.send(Action(type: "playback_fader", show_id: show, value: value,
                                                   page: item.page, slot: item.slot, number: fader.number))
                            }.frame(height: 54)
                        }
                    }
                } else if let controls = item.buttons {
                    VStack(spacing: 6) {
                        ForEach(Array(stride(from: 0, to: controls.count, by: 3)), id: \.self) { start in
                            HStack(spacing: 6) {
                                ForEach(controls.dropFirst(start).prefix(3), id: \.number) { button in
                                    PlaybackKey(button: button, show: show, page: item.page, slot: item.slot)
                                        .id(button.label)
                                }
                            }
                        }
                    }
                } else {
                    ForEach(item.legacyButtons, id: \.self) { action in
                        Button(action.uppercased()) {
                            remote.send(Action(type: "playback", show_id: show, page: item.page, slot: item.slot, action: action))
                        }.buttonStyle(DeskButton(fill: action == "off" ? .raised : .signal, ink: action == "off" ? .white : .black))
                    }
                }
            }
        }.padding(10).background(Color.panel, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(item.active ? Color.running : Color.line))
    }
}

private struct PlaybackKey: View {
    let button: RemoteButton
    let show: UUID
    let page: Int
    let slot: Int
    @EnvironmentObject private var remote: Remote
    @Environment(\.scenePhase) private var phase
    @GestureState private var touching = false
    @State private var held = false

    var body: some View {
        let primary = ["GO", "GO +", "ON"].contains(button.label.uppercased())
        let fill: Color = held ? .amber : primary ? .signal : .raised
        let title = Text(button.label).font(.system(size: 15, weight: .semibold)).lineLimit(2)
            .minimumScaleFactor(0.7).multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: 46).foregroundStyle(held || primary ? Color.black : .white)
            .background(fill, in: RoundedRectangle(cornerRadius: 7)).contentShape(Rectangle())
            .accessibilityLabel("\(button.label), playback \(page).\(slot)")
        if button.momentary {
            title
                .gesture(DragGesture(minimumDistance: 0)
                    .updating($touching) { _, flag, _ in flag = true }
                    .onChanged { _ in
                        if !held && phase == .active { held = true; send(true) }
                    }
                    .onEnded { _ in release() })
                .onChange(of: touching) { if !touching { release() } }
                .onChange(of: phase) { if phase != .active { release() } }
                .onDisappear { release() }
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { send(true); send(false) }
        } else {
            Button { send(true) } label: { title }
        }
    }

    private func send(_ pressed: Bool) {
        remote.send(Action(type: "playback_button", show_id: show, page: page, slot: slot,
                           number: button.number, pressed: pressed))
    }

    private func release() {
        guard held else { return }
        held = false
        if remote.enabled && remote.snapshot?.show_id == show { send(false) }
    }
}

// One normalized fader for playback controls and the vertical Dimmer channel.
struct TouchFader: View {
    let label: String
    let level: Double?
    let vertical: Bool
    var format: (Double) -> String = { String(format: "%.0f%%", $0 * 100) }
    let send: (Double) -> Void
    @GestureState private var editing: Double?
    @State private var last = Date.distantPast
    @State private var submitted: Double?

    var body: some View {
        let value = editing ?? level
        let fraction = CGFloat(min(1, max(0, value ?? 0)))
        let display = value.map(format) ?? "Mixed"
        GeometryReader { geo in
            let width = max(1, geo.size.width - 12)
            let height = max(1, geo.size.height - 12)
            ZStack(alignment: .bottomLeading) {
                RoundedRectangle(cornerRadius: 8).fill(Color.raised)
                RoundedRectangle(cornerRadius: 5)
                    .fill(LinearGradient(colors: [Color(rgb: 0x103039), Color(rgb: 0x176777)],
                                         startPoint: vertical ? .top : .leading, endPoint: vertical ? .bottom : .trailing))
                    .frame(width: vertical ? width : width * fraction, height: vertical ? height * fraction : height)
                    .padding(6)
                let layout = vertical ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
                layout {
                    Text(label).font(.caption.bold()).foregroundStyle(Color(rgb: 0xa5afb6))
                    Spacer(minLength: 0)
                    Text(display).font(.system(size: vertical ? 21 : 16, weight: .semibold).monospacedDigit())
                        .shadow(color: .black, radius: 2)
                }
                .lineLimit(1).minimumScaleFactor(0.65)
                .padding(10).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line))
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0)
                .updating($editing) { drag, value, _ in value = faderValue(drag.location, geo.size, vertical: vertical) }
                .onChanged { drag in
                    if Date().timeIntervalSince(last) >= 1.0 / 30 {
                        let amount = faderValue(drag.location, geo.size, vertical: vertical)
                        last = Date()
                        submitted = amount
                        send(amount)
                    }
                }
                .onEnded { drag in
                    let amount = faderValue(drag.location, geo.size, vertical: vertical)
                    if submitted != amount { send(amount) }
                    submitted = nil
                    last = .distantPast
                })
            .onChange(of: editing == nil) { if editing == nil { submitted = nil; last = .distantPast } }
            .accessibilityElement(children: .ignore).accessibilityLabel(label).accessibilityValue(display)
            .accessibilityAdjustableAction { direction in
                send(min(1, max(0, (value ?? 0) + (direction == .increment ? 0.01 : -0.01))))
            }
        }
    }
}
