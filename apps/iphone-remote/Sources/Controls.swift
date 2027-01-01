import SwiftUI

struct SelectionLine: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote

    var body: some View {
        let groups = state.selected_groups?.count ?? 0
        let fixtures = state.selected_fixture_count ?? state.selected.count
        HStack(spacing: 8) {
            Text("\(groups) \(groups == 1 ? "group" : "groups") · \(fixtures) \(fixtures == 1 ? "fixture" : "fixtures") selected")
                .font(.subheadline.monospacedDigit()).foregroundStyle(Color.soft)
                .lineLimit(1).minimumScaleFactor(0.75)
            Spacer(minLength: 0)
            Button("Clear") { remote.key("clear") }
                .font(.callout.weight(.medium)).frame(minWidth: 44, minHeight: 44)
        }
    }
}

struct StepFixtures: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote

    var body: some View {
        let canRestore = state.can_restore_selection == true
        HStack(spacing: 8) {
            ForEach(["Prev", "Highlight", "Next", "All"], id: \.self) { key in
                let restore = key == "All"
                let highlighted = key == "Highlight" && state.address_highlight?.isActive == true
                Button { remote.key(key.lowercased()) } label: {
                    Text(key).frame(minWidth: 0, maxWidth: .infinity, minHeight: 48)
                }
                    .buttonStyle(DeskButton(fill: highlighted ? .signal : .raised,
                                           ink: highlighted ? .black : .white))
                    .lineLimit(1).minimumScaleFactor(0.7)
                    .disabled(restore ? !canRestore : state.selected.isEmpty && !highlighted)
            }
        }
    }
}

struct CommandView: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote
    @State private var draft = ""
    @FocusState private var editing: Bool
    private let keys = [
        ["Group", "Thru", "+", "−"],
        ["7", "8", "9", "At"],
        ["4", "5", "6", "Full"],
        ["1", "2", "3", "⌫"],
        [".", "0", "Clear", "Enter"]
    ]
    private let wire = ["+": "plus", "−": "minus", "⌫": "backspace", ".": "dot"]

    var body: some View {
        let availability = CommandState(editing ? draft : state.command, selected: !state.selected.isEmpty)
        VStack(spacing: 6) {
            SelectionLine(state: state)
            HStack(spacing: 6) {
                Text("›").foregroundStyle(Color.signal)
                VStack(alignment: .leading, spacing: 2) {
                    Caption("Desk command")
                    TextField("FIXTURE", text: $draft)
                    .accessibilityLabel("Desk command")
                    .textInputAutocapitalization(.never).autocorrectionDisabled().focused($editing)
                    .onAppear { draft = state.displayedCommand }
                    .onChange(of: state.displayedCommand) { if !editing { draft = state.displayedCommand } }
                    .onChange(of: editing) {
                        draft = editing ? (state.command == "FIXTURE" ? "" : state.command) : state.displayedCommand
                    }
                    .submitLabel(.send).onSubmit(execute)
                }.padding(.vertical, 8)
                if editing {
                    Button { editing = false } label: { Image(systemName: "keyboard.chevron.compact.down").frame(width: 44, height: 44) }
                        .accessibilityLabel("Close keyboard")
                    Button(action: execute) { Image(systemName: "arrow.up.circle.fill").font(.title2).frame(width: 44, height: 44) }
                        .accessibilityLabel("Execute command")
                        .disabled(!availability.enabled("Enter"))
                }
            }
            .font(.system(size: 17, weight: .semibold, design: .monospaced))
            .padding(.leading, 12).padding(.trailing, 6).frame(minHeight: 48)
            .background(Color.panel, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(editing ? Color.signal : Color.line))
            if editing {
                Spacer(minLength: 0)
            } else {
                ForEach(keys, id: \.self) { row in
                    HStack(spacing: 6) {
                        ForEach(row, id: \.self) { label in
                            let numeric = Int(label) != nil || label == "."
                            Button { remote.key(wire[label] ?? label.lowercased()) } label: {
                                Text(label).font(.system(size: numeric ? 25 : 16, weight: .semibold, design: .rounded))
                                    .lineLimit(1).minimumScaleFactor(0.75)
                                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                                    .foregroundStyle(label == "Enter" ? Color.black : label == "Clear" ? .amber : numeric ? .white : .signal)
                                    .background(label == "Enter" ? Color.signal : numeric ? .raised : .panel,
                                                in: RoundedRectangle(cornerRadius: 8))
                                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.line))
                                    .contentShape(Rectangle())
                            }
                            .disabled(!availability.enabled(label))
                            .opacity(availability.enabled(label) ? 1 : 0.35)
                            .accessibilityLabel(label == "⌫" ? "Backspace" : label)
                        }
                    }
                }
            }
            StepFixtures(state: state)
        }.padding(.bottom, 12)
    }

    private func execute() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard CommandState(text, selected: !state.selected.isEmpty).enabled("Enter") else { return }
        remote.send(Action(type: "command", show_id: state.show_id, text: text))
        editing = false
    }
}

// Also used by the independent DMX address browser.
struct SearchBar: View {
    @Binding var query: String
    var close: (() -> Void)? = nil
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "magnifyingglass").foregroundStyle(Color.soft)
            TextField("Find by number or name", text: $query).autocorrectionDisabled()
                .textInputAutocapitalization(.never).focused($focused)
                .submitLabel(.done).onSubmit { focused = false }
                .onAppear { if close != nil { focused = true } }
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44) }
                    .accessibilityLabel("Clear search")
            }
            if focused {
                Button { focused = false } label: {
                    Image(systemName: "keyboard.chevron.compact.down").frame(width: 44, height: 44)
                }.accessibilityLabel("Close keyboard")
            }
            if let close {
                Button { focused = false; query = ""; close() } label: {
                    Image(systemName: "xmark").frame(width: 44, height: 44)
                }.accessibilityLabel("Close search")
            }
        }.padding(.leading, 10).frame(minHeight: 44).background(Color.panel, in: RoundedRectangle(cornerRadius: 8))
    }
}

private struct PoolTile: View {
    let number: Int
    let name: String
    var selected = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Color.clear.aspectRatio(1, contentMode: .fit)
                .background(selected ? Color(rgb: 0x104952) : Color.panel)
                .overlay(alignment: .topLeading) {
                    Text(name.isEmpty ? "Untitled" : name)
                        .font(.system(size: 14, weight: .bold)).foregroundStyle(.white)
                        .multilineTextAlignment(.leading).lineLimit(3)
                        .padding(.top, 16).padding(7)
                }
                .overlay(alignment: .topTrailing) {
                    Text(String(number)).font(.system(size: 12, weight: .medium).monospacedDigit())
                        .foregroundStyle(selected ? Color.signal : .soft).padding(7)
                }
                .overlay(alignment: .bottomLeading) {
                    if selected { Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.signal).padding(7) }
                }
                .clipShape(RoundedRectangle(cornerRadius: 7))
                .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(selected ? Color.signal : Color(rgb: 0x57636e),
                                                                       lineWidth: selected ? 2 : 1))
                .contentShape(Rectangle())
        }.accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private let poolColumns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 3)

struct SelectView: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote
    @State private var groups = false
    @State private var query = ""
    @State private var searching = false
    @State private var presets = false

    var body: some View {
        if presets {
            PresetsView(state: state) { presets = false }
        } else {
            VStack(spacing: 6) {
                SelectionLine(state: state)
                if searching {
                    SearchBar(query: $query) { searching = false }
                } else {
                    HStack(spacing: 6) {
                        ForEach([false, true], id: \.self) { showGroups in
                            let selected = showGroups == groups
                            Button(showGroups ? "Groups" : "Fixtures") { groups = showGroups }
                                .buttonStyle(DeskButton(fill: selected ? .signal : .panel, ink: selected ? .black : .white))
                                .accessibilityAddTraits(selected ? .isSelected : [])
                        }
                        searchButton { searching = true }
                    }
                }
                if groups {
                    let picked = Set(state.selected_groups ?? [])
                    let items = state.groups.filter { matches($0) }
                    let slots = GroupSlot.pool(items, filtering: !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    let selected = Set(state.selected)
                    ScrollView {
                        if slots.isEmpty { Text("No matching groups").foregroundStyle(Color.soft) }
                        LazyVGrid(columns: poolColumns, spacing: 6) {
                            ForEach(slots) { slot in
                                GroupTile(slot: slot, picked: picked.contains(slot.id), selected: selected) { item in
                                    remote.send(Action(type: "group", show_id: state.show_id, id: item.id, add: false))
                                }
                            }
                        }.padding(.bottom, 84)
                    }.scrollDismissesKeyboard(.immediately)
                } else {
                    FixtureTable(state: state, items: state.fixtures.filter { matches($0) })
                }
            }.overlay(alignment: .bottomTrailing) {
                Button { presets = true } label: {
                    Image(systemName: "square.grid.2x2.fill").font(.title2)
                        .frame(width: 56, height: 56).foregroundStyle(.black)
                        .background(Color.signal, in: Circle()).shadow(color: .black.opacity(0.6), radius: 5)
                }
                .accessibilityLabel("Presets").accessibilityHint(state.selected.isEmpty ? "Select a fixture first." : "")
                .disabled(state.selected.isEmpty).opacity(state.selected.isEmpty ? 0.45 : 1)
                .padding(12)
            }
        }
    }

    private func matches(_ item: NumberedItem) -> Bool {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return term.isEmpty || String(item.id).contains(term) || item.name.localizedCaseInsensitiveContains(term)
    }
}

private struct FixtureTable: View {
    let state: Snapshot
    let items: [NumberedItem]
    @EnvironmentObject private var remote: Remote

    var body: some View {
        let selected = Set(state.selected)
        let patch = Dictionary(grouping: state.patch ?? [], by: \.id)
        VStack(spacing: 0) {
            columns("ID", "Name", "Type", "DMX")
                .font(.caption.bold()).foregroundStyle(Color.soft)
                .frame(height: 32).background(Color.raised)
            ScrollView {
                if items.isEmpty { Text("No matching fixtures").foregroundStyle(Color.soft).padding() }
                LazyVStack(spacing: 0) {
                    ForEach(items) { item in
                        let picked = selected.contains(item.id)
                        let row = patch[item.id]?.first
                        Button {
                            remote.send(Action(type: "fixture", show_id: state.show_id, id: item.id,
                                               add: !selected.isEmpty, remove: picked))
                        } label: {
                            columns(String(item.id), item.name, row?.fixture_type ?? "—", row?.location ?? "—")
                                .font(.system(size: 13, weight: .medium).monospacedDigit())
                                .frame(minHeight: 48)
                                .foregroundStyle(Color.white)
                                .background(picked ? Color(rgb: 0x104952) : Color.panel)
                                .overlay(alignment: .bottom) { Rectangle().fill(Color.line).frame(height: 1) }
                                .contentShape(Rectangle())
                        }.accessibilityAddTraits(picked ? .isSelected : [])
                    }
                }.padding(.bottom, 84)
            }.scrollDismissesKeyboard(.immediately)
        }.clipShape(RoundedRectangle(cornerRadius: 7))
    }

    private func columns(_ id: String, _ name: String, _ model: String, _ address: String) -> some View {
        HStack(spacing: 6) {
            Text(id).fontWeight(.bold).foregroundStyle(Color.signal).frame(width: 44, alignment: .leading)
            Text(name).frame(maxWidth: .infinity, alignment: .leading)
            Text(model).frame(maxWidth: .infinity, alignment: .leading)
            Text(address).frame(width: 68, alignment: .trailing)
        }.lineLimit(2).minimumScaleFactor(0.8).multilineTextAlignment(.leading).padding(.horizontal, 7)
    }
}

private func searchButton(_ action: @escaping () -> Void) -> some View {
    Button(action: action) { Image(systemName: "magnifyingglass").frame(width: 44, height: 44) }
        .background(Color.raised, in: RoundedRectangle(cornerRadius: 8))
        .accessibilityLabel("Search")
}

private struct PresetsView: View {
    let state: Snapshot
    let close: () -> Void
    @EnvironmentObject private var remote: Remote
    @State private var family = ""
    @State private var query = ""
    @State private var searching = false

    var body: some View {
        let families = Set(state.presets.map(\.family)).sorted()
        let visible = state.presets.filter {
            (family.isEmpty || $0.family == family) &&
                (query.isEmpty || String($0.id).contains(query) || $0.name.localizedCaseInsensitiveContains(query))
        }
        VStack(spacing: 6) {
            SelectionLine(state: state)
            if searching {
                SearchBar(query: $query) { searching = false }
            } else {
                HStack {
                    Button(action: close) { Label("Back", systemImage: "chevron.left").frame(minHeight: 44) }
                        .accessibilityLabel("Back to selection")
                    Text("Presets").font(.headline)
                    Spacer()
                    searchButton { searching = true }
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach([""] + families, id: \.self) { item in
                        Button(item.isEmpty ? "All" : item.capitalized) { family = item }
                            .font(.callout.bold()).padding(.horizontal, 13).frame(minHeight: 44)
                            .background(item == family ? Color.signal : Color.panel, in: RoundedRectangle(cornerRadius: 7))
                            .foregroundStyle(item == family ? Color.black : .white)
                    }
                }
            }.fixedSize(horizontal: false, vertical: true)
            ScrollView {
                if visible.isEmpty { Text("No matching presets").foregroundStyle(Color.soft) }
                ForEach(families, id: \.self) { category in
                    let matches = visible.filter { $0.family == category }
                    if !matches.isEmpty {
                        Caption(category).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6)
                        LazyVGrid(columns: poolColumns, spacing: 6) {
                            ForEach(matches, id: \.identity) { preset in
                                PoolTile(number: preset.id, name: preset.name) {
                                    remote.send(Action(type: "preset", show_id: state.show_id, id: preset.id, family: preset.family))
                                }.disabled(state.selected.isEmpty)
                            }
                        }
                    }
                }
            }.scrollDismissesKeyboard(.immediately)
        }.onChange(of: state.selected.isEmpty) { if state.selected.isEmpty { close() } }
    }
}
