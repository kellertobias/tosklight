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
    static let panel = Color(rgb: 0x0e1217)
    static let raised = Color(rgb: 0x141920)
    static let line = Color(rgb: 0x29313a)
    static let signal = Color(rgb: 0x1bd6ec)
    static let soft = Color(rgb: 0x84919b)
    static let running = Color(rgb: 0x44d36b)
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
    case command = "Command", fixtures = "Select", focus = "Focus", playbacks = "Playback", settings = "Settings"
    var icon: String {
        switch self {
        case .command: "terminal"
        case .fixtures: "lightbulb.max"
        case .settings: "gearshape"
        case .focus: "scope"
        case .playbacks: "play.circle"
        }
    }
}

private struct ConnectionHeader: View {
    @EnvironmentObject private var remote: Remote
    @State private var details: String?

    var body: some View {
        HStack(spacing: 10) {
            Image("RemoteMark").resizable().frame(width: 38, height: 38)
                .clipShape(RoundedRectangle(cornerRadius: 9)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 8) {
                    Text("ToskLight").font(.system(size: 17, weight: .bold))
                    Text(remote.label).font(.system(size: 14, weight: .medium)).foregroundStyle(Color.soft)
                    Spacer(minLength: 0)
                    if remote.snapshot?.preload == true { Text("PRELOAD").font(.caption.bold()).foregroundStyle(Color.amber) }
                }
                if let message = remote.problem {
                    Text(message).foregroundStyle(Color.amber)
                } else {
                    Text(remote.live ? "Connected" : remote.connecting ? "Connecting…" : "Offline")
                        .foregroundStyle(remote.live ? Color.running : .soft)
                }
            }.font(.caption).lineLimit(1)
            if let message = remote.problem {
                Button { details = message } label: {
                    Image(systemName: "exclamationmark.triangle").frame(width: 44, height: 44)
                }.foregroundStyle(Color.amber).accessibilityLabel("Show error")
            }
        }
        .padding(.horizontal, 12).frame(height: 54).background(Color.panel)
        .alert("Remote", isPresented: Binding(get: { details != nil }, set: { _ in details = nil })) {
            Button("Dismiss") { if remote.problem == details { remote.problem = nil } }
        } message: { Text(details ?? "") }
    }
}

struct DeskView: View {
    @EnvironmentObject private var remote: Remote
    @State private var surface = Surface.command
    @State private var manage = false
    @State private var addressing: AddressTool?

    var body: some View {
        VStack(spacing: 0) {
            ConnectionHeader()
            if let state = remote.snapshot {
                Group {
                    if surface == .settings {
                        ManageView(embedded: true)
                    } else if state.locked {
                        ContentUnavailableView("Desk locked", systemImage: "lock", description: Text("Unlock Control to resume."))
                    } else {
                        switch surface {
                        case .command: CommandView(state: state)
                        case .fixtures: SelectView(state: state)
                        case .focus: FocusView(state: state)
                        case .playbacks: PlaybackView(state: state)
                        case .settings: EmptyView()
                        }
                    }
                }
                .id(state.show_id)
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                Divider()
                HStack(spacing: 0) {
                    ForEach(Surface.allCases, id: \.self) { item in
                        Button { surface = item } label: {
                            VStack(spacing: 4) {
                                Image(systemName: item.icon).font(.system(size: 20, weight: .medium))
                                Text(item.rawValue).font(.caption2.weight(.semibold))
                                    .lineLimit(1).minimumScaleFactor(0.75)
                            }
                            .frame(maxWidth: .infinity, minHeight: 54)
                            .foregroundStyle(surface == item ? Color.signal : Color.soft)
                            .contentShape(Rectangle())
                        }.accessibilityAddTraits(surface == item ? .isSelected : [])
                    }
                }.background(Color.panel.ignoresSafeArea(edges: .bottom))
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
        .onChange(of: remote.desk?.id) { _, _ in surface = .command }
        .sheet(item: $addressing) { AddressTools(start: $0).presentationDetents([.large]) }
        .sheet(isPresented: $manage) { ManageView().presentationDetents([.large]) }
    }
}

struct ManageView: View {
    @EnvironmentObject private var remote: Remote
    @Environment(\.dismiss) private var dismiss
    var embedded = false
    @State private var addressing: AddressTool?
    @State private var confirm = false
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Caption("Paired desk")
                    Spacer()
                    if !embedded { Button("Done") { dismiss() }.frame(minHeight: 44) }
                }
                Text(remote.label).font(.title.bold())
                if let show = remote.snapshot?.show_name {
                    Label(show, systemImage: "checkmark.circle.fill").foregroundStyle(Color.running)
                }
                Text(remote.desk?.address ?? "").font(.body.monospaced()).foregroundStyle(Color.soft)
                Caption("DMX addressing")
                Button("Patch") { addressing = .patch }.buttonStyle(DeskButton())
                Button("DIP calculator") { addressing = .calculator }.buttonStyle(DeskButton())
                Divider()
                Text("To remove this phone’s access on the desk, open Show → Connect Remote in Control.")
                    .foregroundStyle(Color.soft)
                ControlDownload()
                Spacer()
                Button("Forget this desk", role: .destructive) { confirm = true }
                    .buttonStyle(DeskButton(ink: .red))
                    .confirmationDialog("Forget the pairing on this iPhone?", isPresented: $confirm, titleVisibility: .visible) {
                        Button("Forget desk", role: .destructive) { remote.forget(); if !embedded { dismiss() } }
                    }
            }.padding(embedded ? 6 : 22).padding(.top, 12)
        }
        .sheet(item: $addressing) { AddressTools(start: $0).presentationDetents([.large]) }
    }
}
