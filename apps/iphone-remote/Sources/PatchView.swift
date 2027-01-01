import SwiftUI
import UniformTypeIdentifiers

enum AddressTool: String, CaseIterable, Identifiable {
    var id: String { rawValue }
    case patch = "Patch"
    case calculator = "DIP calculator"
}

struct AddressTools: View {
    @EnvironmentObject private var remote: Remote
    @Environment(\.dismiss) private var dismiss
    @State private var tool: AddressTool
    @State private var convention = DIPConvention.direct
    @State private var saved: OfflinePatch?
    @State private var source = Source.desk
    @State private var query = ""
    @State private var busy: String?
    @State private var error: String?
    @State private var importing = false
    @State private var confirm: Change?
    @State private var loaded = false

    enum Source { case desk, phone }
    enum Change: String, Identifiable {
        case save = "Replace saved patch"
        case open = "Choose another show"
        case remove = "Remove saved patch"
        var id: String { rawValue }
    }

    init(start: AddressTool) { _tool = State(initialValue: start) }

    private var current: Snapshot? { remote.enabled && remote.snapshot?.patch != nil ? remote.snapshot : nil }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                Picker("Tool", selection: $tool) {
                    ForEach(AddressTool.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }.pickerStyle(.segmented)
                if tool == .calculator {
                    AddressCalculator(convention: $convention)
                } else {
                    patchContent
                }
            }
            .padding(.horizontal, 15).background(Color.base.ignoresSafeArea())
            .navigationTitle("DMX addressing").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task {
                guard !loaded else { return }
                loaded = true
                source = current == nil ? .phone : .desk
                await modify("Loading saved patch…") { try PatchStore.local.load() }
            }
            .onChange(of: current?.show_id) { _, show in
                if show == nil { source = .phone }
                else if saved == nil { source = .desk }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
                switch result {
                case .success(let url):
                    Task {
                        await modify("Reading show…", selectSaved: true) {
                            let scoped = url.startAccessingSecurityScopedResource()
                            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                            let copy = try PatchImport.read(from: url)
                            try PatchStore.local.save(copy)
                            return copy
                        }
                    }
                case .failure(let failure): error = failure.localizedDescription
                }
            }
            .confirmationDialog("Change the offline copy on this iPhone?", isPresented: Binding(
                get: { confirm != nil }, set: { if !$0 { confirm = nil } }
            ), presenting: confirm) { change in
                Button(change.rawValue, role: change == .remove ? .destructive : nil) { perform(change) }
                Button("Cancel", role: .cancel) {}
            } message: { change in
                Text(change == .remove ? "This only removes the patch from this phone." :
                     "Saving a new patch replaces the offline copy of \(saved?.showName ?? "this show").")
            }
        }
        .interactiveDismissDisabled(busy != nil)
    }

    @ViewBuilder private var patchContent: some View {
        if let busy {
            ProgressView(busy).frame(maxHeight: .infinity)
        } else {
            if let error {
                Label(error, systemImage: "exclamationmark.triangle")
                    .font(.footnote).foregroundStyle(Color.amber)
            }
            if current != nil && saved != nil {
                Picker("Patch source", selection: $source) {
                    Text("Live desk").tag(Source.desk)
                    Text("Saved on phone").tag(Source.phone)
                }.pickerStyle(.segmented)
            }
            if source == .desk, let current, let rows = current.patch?.filter(\.showInAddressList) {
                patchHeader(current.show_name, subtitle: "Live desk · \(rows.count) entries", live: true)
                PatchList(rows: rows, showID: current.show_id, live: true, query: $query, convention: $convention)
                    .id(current.show_id)
            } else if let saved {
                patchHeader(saved.showName, subtitle: "Offline copy · " + saved.savedAt.formatted(date: .abbreviated, time: .shortened), live: false)
                PatchList(rows: saved.rows.filter(\.showInAddressList), showID: saved.showID, live: false, query: $query, convention: $convention)
                    .id(saved.savedAt)
            } else {
                ContentUnavailableView {
                    Label("No saved patch", systemImage: "tray")
                } description: {
                    Text("Open a ToskLight .show file from Files or save a copy from a connected desk. The DIP calculator works without a show.")
                } actions: {
                    Button { importing = true } label: { Label("Open .show file", systemImage: "folder") }
                        .buttonStyle(DeskButton(fill: .signal, ink: .black))
                }
            }
        }
    }

    private func patchHeader(_ title: String, subtitle: String, live: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.title3.bold()).lineLimit(1)
                    Text(subtitle).font(.caption).foregroundStyle(live ? Color.running : Color.soft)
                }
                Spacer()
                if !live {
                    Button { confirm = .remove } label: {
                        Image(systemName: "trash").frame(width: 44, height: 44)
                    }.accessibilityLabel("Remove saved patch")
                }
            }
            HStack {
                Button { request(.open) } label: { Label("Open .show", systemImage: "folder") }
                    .buttonStyle(DeskButton())
                if live {
                    Button { request(.save) } label: { Label("Save offline", systemImage: "arrow.down.to.line") }
                        .buttonStyle(DeskButton(fill: .signal, ink: .black))
                }
            }.lineLimit(1).minimumScaleFactor(0.75)
        }
    }

    private func request(_ change: Change) {
        if saved == nil { perform(change) } else { confirm = change }
    }

    private func perform(_ change: Change) {
        switch change {
        case .open: importing = true
        case .save:
            guard let current, let rows = current.patch else { return }
            let copy = OfflinePatch(showName: current.show_name, savedAt: Date(), rows: rows, showID: current.show_id)
            Task {
                await modify("Saving patch…", selectSaved: true) {
                    try PatchStore.local.save(copy)
                    return copy
                }
            }
        case .remove:
            Task {
                await modify("Removing patch…") {
                    try PatchStore.local.remove()
                    return nil
                }
                if current != nil { source = .desk }
            }
        }
    }

    @MainActor private func modify(_ title: String, selectSaved: Bool = false,
                                   work: @escaping @Sendable () throws -> OfflinePatch?) async {
        guard busy == nil else { return }
        busy = title
        defer { busy = nil }
        error = nil
        do {
            saved = try await Task.detached(priority: .userInitiated, operation: work).value
            if selectSaved { source = .phone; query = "" }
        } catch { self.error = error.localizedDescription }
    }
}

private struct PatchList: View {
    let rows: [PatchRow]
    let showID: UUID?
    let live: Bool
    @EnvironmentObject private var remote: Remote
    @Binding var query: String
    @Binding var convention: DIPConvention
    @State private var universe: Int?
    @State private var detail: PatchRow?

    var body: some View {
        let universes = Set(rows.compactMap(\.universe)).sorted()
        let visible = rows.filter { (universe == nil || $0.universe == universe) && $0.matches(query) }
        if live, let issue = remote.problem {
            Text(issue).font(.footnote).foregroundStyle(Color.amber)
        }
        HStack {
            SearchBar(query: $query)
            Menu {
                Button("All universes") { universe = nil }
                ForEach(universes, id: \.self) { number in Button("Universe \(number)") { universe = number } }
            } label: {
                Label(universe.map { "U \($0)" } ?? "All", systemImage: "line.3.horizontal.decrease")
                    .frame(minWidth: 68, minHeight: 44)
            }.accessibilityLabel("Filter by universe")
        }
        ScrollView {
            if visible.isEmpty { ContentUnavailableView("No matching fixtures", systemImage: "lightbulb") }
            LazyVStack(spacing: 8) {
                ForEach(visible, id: \.key) { row in
                    HStack(spacing: 6) {
                        Button { detail = row } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(row.label).font(.caption.weight(.medium)).foregroundStyle(Color.soft)
                                Text(row.name.isEmpty ? row.fixture_type : row.name)
                                    .font(.headline).foregroundStyle(.white).lineLimit(2)
                            }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                        }
                        PatchAddressControl(row: row, liveShowID: live ? showID : nil, openDetails: { detail = row }) {
                            Text(row.location).font(.body.monospacedDigit().bold())
                                .foregroundStyle(row.address == nil ? Color.soft : Color.signal)
                        }
                        Button { detail = row } label: {
                            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.soft)
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }.accessibilityLabel("Details for \(row.label)")
                    }.multilineTextAlignment(.leading).padding(.leading, 13).padding(.vertical, 9)
                        .background(Color.panel, in: RoundedRectangle(cornerRadius: 12))
                }
            }
        }
        .scrollDismissesKeyboard(.immediately)
        .navigationDestination(isPresented: Binding(get: { detail != nil }, set: { if !$0 { detail = nil } })) {
            if let detail {
                PatchDetail(rows: rows, visible: visible, showID: showID, live: live, initial: detail, convention: $convention)
            }
        }
    }
}

struct PatchDetail: View {
    let all: [PatchRow]
    let visible: [PatchRow]
    let showID: UUID?
    let live: Bool
    @EnvironmentObject private var remote: Remote
    @State private var key: String
    @Binding var convention: DIPConvention

    init(rows: [PatchRow], visible: [PatchRow], showID: UUID?, live: Bool, initial: PatchRow, convention: Binding<DIPConvention>) {
        self.all = rows
        self.visible = visible
        self.showID = showID
        self.live = live
        _key = State(initialValue: initial.key)
        _convention = convention
    }

    var body: some View {
        // Moving the fixture out of the selected universe must keep its address and Revert visible.
        let rows = visible.contains(where: { $0.key == key }) ? visible : all.filter { $0.key == key } + visible
        VStack {
            if let index = rows.firstIndex(where: { $0.key == key }) {
                let row = rows[index]
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Caption(row.label)
                        Text(row.name.isEmpty ? "Fixture \(row.id)" : row.name).font(.title.bold())
                        Text([row.fixture_type, row.mode].filter { !$0.isEmpty }.joined(separator: " · "))
                            .foregroundStyle(Color.soft).font(.subheadline)
                        PatchAddressControl(row: row, liveShowID: live ? showID : nil) {
                            if let universe = row.universe, let address = row.address {
                                HStack {
                                    VStack(alignment: .leading) {
                                        Caption("Universe")
                                        Text(String(universe)).font(.title.bold())
                                    }
                                    Spacer()
                                    VStack(alignment: .trailing) {
                                        Caption("Start address")
                                        Text(String(address)).font(.system(size: 44, weight: .bold, design: .monospaced))
                                            .foregroundStyle(Color.signal)
                                    }
                                }.lineLimit(1).minimumScaleFactor(0.65)
                            } else {
                                Label("Unpatched", systemImage: "cable.connector.slash").foregroundStyle(Color.amber)
                            }
                        }.padding(12).background(Color.panel, in: RoundedRectangle(cornerRadius: 15))
                        if let address = row.address, row.universe != nil {
                            if row.footprint > 0 {
                                Text("\(row.footprint) channels · DMX \(address)–\(address + row.footprint - 1)")
                                    .font(.subheadline.monospacedDigit()).foregroundStyle(Color.soft)
                            }
                            SwitchBank(address: address, convention: $convention)
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }
                if let issue = remote.problem {
                    Text(issue).font(.footnote).foregroundStyle(Color.amber)
                }
                AddressHighlightButton(row: row, showID: showID)
                HStack {
                    Button("Previous") { if index > 0 { key = rows[index-1].key } }.buttonStyle(DeskButton()).disabled(index == 0)
                    Text("\(index+1) / \(rows.count)").font(.caption.monospacedDigit()).fixedSize()
                    Button("Next") { if index + 1 < rows.count { key = rows[index+1].key } }
                        .buttonStyle(DeskButton(fill: .signal, ink: .black)).disabled(index + 1 == rows.count)
                }
            } else { ContentUnavailableView("Fixture no longer in patch", systemImage: "lightbulb") }
        }
        .navigationTitle("Fixture address").navigationBarTitleDisplayMode(.inline)
        .padding(15).background(Color.base.ignoresSafeArea())
    }
}

private struct AddressHighlightButton: View {
    @EnvironmentObject private var remote: Remote
    let row: PatchRow
    let showID: UUID?

    var body: some View {
        switch HighlightButton(row: row, showID: showID, desk: remote.snapshot) {
        case .unavailable(let reason):
            Label(reason, systemImage: "lightbulb.slash")
                .font(.footnote).foregroundStyle(Color.soft)
        case .ready(let action):
            let on = action.active == false
            Button { remote.send(action) } label: {
                Label(on ? "Highlight off" : "Highlight", systemImage: on ? "lightbulb.fill" : "lightbulb")
            }
            .buttonStyle(DeskButton(fill: on ? .signal : .raised, ink: on ? .black : .white))
            .disabled(!remote.enabled)
            .accessibilityHint(on ? "Turn off desk Highlight" : "Select and highlight fixture \(row.id) on the desk")
        }
    }
}
