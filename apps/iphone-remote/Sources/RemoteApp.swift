import SwiftUI

@main
struct RemoteApp: App {
    @StateObject private var remote = Remote()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            DeskView()
                .environmentObject(remote)
                .preferredColorScheme(.dark)
                .tint(.signal)
                .onChange(of: phase, initial: true) { _, value in
                    if value == .active { remote.wake() }
                    if value == .background { remote.sleep() }
                }
        }
    }
}

extension Color {
    init(rgb: Int) {
        self.init(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255,
                  blue: Double(rgb & 255) / 255)
    }
    static let base = Color(rgb: 0x07090c)
    static let panel = Color(rgb: 0x10161c)
    static let raised = Color(rgb: 0x18212a)
    static let line = Color(rgb: 0x303d48)
    static let signal = Color(rgb: 0x1bd6ec)
    static let soft = Color(rgb: 0xa2b2be)
    static let running = Color(rgb: 0x51dd89)
    static let amber = Color(rgb: 0xffb30f)
}

struct DeskButton: ButtonStyle {
    var fill: Color = .raised
    var ink: Color = .white
    @Environment(\.isEnabled) var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(.body, design: .rounded, weight: .semibold))
            .foregroundStyle(ink)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(fill, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(.white.opacity(0.08)))
            .opacity(enabled ? (configuration.isPressed ? 0.6 : 1) : 0.36)
            .contentShape(Rectangle())
    }
}

struct Caption: View {
    let title: String
    init(_ title: String) { self.title = title }
    var body: some View {
        Text(title.uppercased()).font(.caption2.weight(.bold)).tracking(1.3).foregroundStyle(Color.soft)
    }
}

enum Surface: String, CaseIterable {
    case command = "Command", fixtures = "Select", presets = "Presets", focus = "Focus", playbacks = "Playback"
    var icon: String {
        switch self {
        case .command: "terminal"
        case .fixtures: "lightbulb.max"
        case .presets: "square.grid.2x2"
        case .focus: "scope"
        case .playbacks: "play.circle"
        }
    }
}

struct DeskView: View {
    @EnvironmentObject private var remote: Remote
    @State private var surface = Surface.command
    @State private var manage = false
    @State private var addressing: AddressTool?

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "light.beacon.max.fill").font(.title2).foregroundStyle(Color.signal)
                VStack(alignment: .leading, spacing: 2) {
                    Text("ToskLight").font(.system(size: 20, weight: .bold, design: .rounded))
                    if let state = remote.snapshot {
                        Text(state.show_name).font(.caption).foregroundStyle(Color.soft).lineLimit(1)
                    } else { Caption("Remote") }
                }
                Spacer()
                Button { addressing = .patch } label: {
                    Label("DMX", systemImage: "switch.2")
                        .font(.footnote.bold()).padding(.horizontal, 10).frame(minHeight: 34)
                        .background(Color.signal.opacity(0.10), in: Capsule())
                        .frame(minHeight: 44)
                }.accessibilityLabel("DMX patch and DIP calculator").fixedSize()
                if remote.desk != nil {
                    Button { manage = true } label: {
                        HStack(spacing: 7) {
                            Circle().fill(remote.live ? Color.running : Color.amber).frame(width: 7, height: 7)
                            Text(remote.label).font(.footnote.weight(.medium)).lineLimit(1).minimumScaleFactor(0.75)
                            Image(systemName: "chevron.down").font(.caption2)
                        }.foregroundStyle(.white).padding(.horizontal, 12).padding(.vertical, 9)
                            .background(Color.raised, in: Capsule()).frame(minHeight: 44)
                    }.frame(maxWidth: 139, alignment: .trailing)
                }
            }.padding(.horizontal, 16).padding(.vertical, 8)
            Divider()
            if let message = remote.problem {
                Button { remote.problem = nil } label: {
                    HStack {
                        Image(systemName: "exclamationmark.triangle")
                        Text(message).multilineTextAlignment(.leading)
                        Spacer()
                        Image(systemName: "xmark")
                    }.font(.footnote.weight(.medium)).foregroundStyle(Color.amber).padding(14)
                        .background(Color.amber.opacity(0.09))
                }
            }
            if let state = remote.snapshot {
                if state.locked {
                    ContentUnavailableView("Desk locked", systemImage: "lock", description: Text("Unlock Control to resume."))
                } else {
                    if state.preload {
                        Text("PRELOAD").font(.caption.bold()).tracking(2).foregroundStyle(Color.black)
                            .frame(maxWidth: .infinity).padding(5).background(Color.amber)
                    }
                    Group {
                        switch surface {
                        case .command: CommandView(state: state)
                        case .fixtures: SelectView(state: state)
                        case .presets: PresetsView(state: state)
                        case .focus: FocusView(state: state)
                        case .playbacks: PlaybackView(state: state)
                        }
                    }
                    .id(state.show_id)
                    .padding(.horizontal, 15)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    Divider()
                    HStack(spacing: 0) {
                        ForEach(Surface.allCases, id: \.self) { item in
                            Button { surface = item } label: {
                                VStack(spacing: 6) {
                                    Image(systemName: item.icon).font(.system(size: 21, weight: .medium))
                                    Text(item.rawValue).font(.caption2.weight(.semibold))
                                        .lineLimit(1).minimumScaleFactor(0.75)
                                }
                                .frame(maxWidth: .infinity, minHeight: 60)
                                .foregroundStyle(surface == item ? Color.signal : Color.soft)
                                .contentShape(Rectangle())
                            }.accessibilityAddTraits(surface == item ? .isSelected : [])
                        }
                    }.background(Color.panel.ignoresSafeArea(edges: .bottom))
                }
            } else if remote.desk == nil {
                PairView { addressing = $0 }
            } else {
                VStack(spacing: 20) {
                    if remote.connecting { ProgressView().controlSize(.large) }
                    if remote.revoked {
                        Text("Disconnected from \(remote.label)").font(.title3.bold())
                        Button("Pair again") { remote.forget() }
                            .buttonStyle(DeskButton(fill: .signal, ink: .black))
                    } else {
                        Text("Connecting to \(remote.label)").font(.title3.bold())
                        Button("Retry now") { remote.retry() }.buttonStyle(DeskButton())
                    }
                    Button("Offline patch and DIP calculator") { addressing = .patch }.frame(minHeight: 44)
                    Button("Manage connection") { manage = true }.frame(minHeight: 44)
                }.padding(30).frame(maxHeight: .infinity)
            }
        }
        .background(Color.base.ignoresSafeArea())
        .sheet(item: $addressing) { AddressTools(start: $0).presentationDetents([.large]) }
        .sheet(isPresented: $manage) { ManageView().presentationDetents([.large]) }
    }
}

struct ManageView: View {
    @EnvironmentObject private var remote: Remote
    @Environment(\.dismiss) private var dismiss
    @State private var confirm = false
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Caption("Paired desk")
                Spacer()
                Button("Done") { dismiss() }.frame(minHeight: 44)
            }
            Text(remote.label).font(.title.bold())
            Text(remote.desk?.address ?? "").font(.body.monospaced()).foregroundStyle(Color.soft)
            Text("To remove this phone’s access on the desk, open Show → iPhone Remote in Control.")
                .foregroundStyle(Color.soft)
            ControlDownload()
            Spacer()
            Button("Forget this desk", role: .destructive) { confirm = true }
                .buttonStyle(DeskButton(ink: .red))
                .confirmationDialog("Forget the pairing on this iPhone?", isPresented: $confirm, titleVisibility: .visible) {
                    Button("Forget desk", role: .destructive) { remote.forget(); dismiss() }
                }
        }.padding(22).background(Color.panel.ignoresSafeArea())
    }
}
