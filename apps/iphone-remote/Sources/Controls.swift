import SwiftUI

struct SelectionLine: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote
    var body: some View {
        HStack {
            Image(systemName: "lightbulb.max").foregroundStyle(Color.signal)
            Text(state.selected.isEmpty ? "No fixtures selected" :
                    state.selected.prefix(6).map(String.init).joined(separator: " + ") +
                    (state.selected.count > 6 ? "  +\(state.selected.count - 6) more" : ""))
                .font(.subheadline.monospacedDigit()).foregroundStyle(Color.soft).lineLimit(1)
            Spacer()
            Button("Clear") { remote.key("clear") }.font(.callout.weight(.medium)).frame(minHeight: 44)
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
        GeometryReader { geo in
            ScrollView {
                VStack(spacing: 10) {
                    SelectionLine(state: state)
                    VStack(alignment: .leading, spacing: 12) {
                        Caption("Desk command")
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("›").foregroundStyle(Color.signal)
                            Text(state.command.isEmpty ? "Ready" : state.command)
                                .foregroundStyle(state.command.isEmpty ? Color.soft : .white)
                                .lineLimit(3).minimumScaleFactor(0.7)
                            Spacer()
                        }.font(.system(.title2, design: .monospaced, weight: .semibold))
                    }.padding(16).background(Color.panel, in: RoundedRectangle(cornerRadius: 12))
                    HStack {
                        TextField("Type a command", text: $draft)
                            .textInputAutocapitalization(.never).autocorrectionDisabled().focused($editing)
                            .submitLabel(.send).onSubmit(execute)
                        Button(action: execute) {
                            Image(systemName: "arrow.up.circle.fill").font(.title2).frame(width: 44, height: 44)
                        }.accessibilityLabel("Execute command").disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
                    }.padding(.leading, 14).background(Color.panel, in: RoundedRectangle(cornerRadius: 10))
                    Spacer(minLength: 0)
                    ForEach(keys, id: \.self) { row in
                        HStack(spacing: 9) {
                            ForEach(row, id: \.self) { label in
                                let numeric = Int(label) != nil || label == "."
                                Button {
                                    editing = false
                                    if label == "Enter" && !draft.isEmpty { execute() }
                                    else { remote.key(wire[label] ?? label.lowercased()) }
                                } label: {
                                    Text(label).font(.system(size: numeric ? 25 : 16, weight: .semibold, design: .rounded))
                                        .frame(height: min(78, max(46, (geo.size.height - 310) / 5)))
                                }
                                .accessibilityLabel(label == "⌫" ? "Backspace" : label)
                                .buttonStyle(DeskButton(fill: label == "Enter" ? .signal : (numeric ? .raised : .panel),
                                                        ink: label == "Clear" ? .amber : (label == "Enter" ? .black : (numeric ? .white : .signal))))
                            }
                        }
                    }
                    HStack {
                        ForEach(["Prev", "Highlight", "Next"], id: \.self) { key in
                            Button(key) { remote.key(key.lowercased()) }.buttonStyle(DeskButton(fill: .panel, ink: .soft))
                        }
                    }
                }.padding(.bottom, 12).frame(minHeight: geo.size.height)
            }.scrollDismissesKeyboard(.immediately)
        }
    }
    private func execute() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        remote.send(Action(type: "command", text: text))
        draft = ""
        editing = false
    }
}

struct SearchBar: View {
    @Binding var query: String
    var body: some View {
        HStack {
            Image(systemName: "magnifyingglass").foregroundStyle(Color.soft)
            TextField("Find by number or name", text: $query).autocorrectionDisabled()
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44) }
                    .accessibilityLabel("Clear search")
            }
        }.padding(.horizontal, 12).frame(minHeight: 44).background(Color.panel, in: RoundedRectangle(cornerRadius: 10))
    }
}

struct PoolTile: View {
    let number: Int
    let name: String
    var selected = false
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(String(number)).font(.subheadline.monospacedDigit().bold()).foregroundStyle(Color.signal)
                    Spacer()
                    if selected { Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.signal) }
                }
                Text(name.isEmpty ? "Untitled" : name).foregroundStyle(.white).font(.subheadline.weight(.medium))
                    .lineLimit(2).multilineTextAlignment(.leading).frame(minHeight: 34, alignment: .top)
            }
            .padding(11).background(selected ? Color.signal.opacity(0.15) : Color.panel, in: RoundedRectangle(cornerRadius: 11))
            .overlay(RoundedRectangle(cornerRadius: 11).stroke(selected ? Color.signal : Color.line))
        }.accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct SelectView: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote
    @State private var groups = false
    @State private var add = false
    @State private var query = ""
    var body: some View {
        let selected = Set(state.selected)
        let items = (groups ? state.groups : state.fixtures).filter {
            query.isEmpty || String($0.id).contains(query) || $0.name.localizedCaseInsensitiveContains(query)
        }
        VStack(spacing: 10) {
            SelectionLine(state: state)
            Picker("Select", selection: $groups) {
                Text("Fixtures · \(state.fixtures.count)").tag(false)
                Text("Groups · \(state.groups.count)").tag(true)
            }.pickerStyle(.segmented).onChange(of: groups) { query = "" }
            HStack {
                SearchBar(query: $query)
                Button { add.toggle() } label: {
                    Label("Add", systemImage: add ? "checkmark.circle.fill" : "plus.circle")
                        .font(.callout.bold()).foregroundStyle(add ? Color.signal : Color.soft)
                        .padding(.horizontal, 10).frame(minHeight: 44).background(Color.panel, in: RoundedRectangle(cornerRadius: 10))
                }.accessibilityValue(add ? "On" : "Off")
            }
            ScrollView {
                if items.isEmpty { ContentUnavailableView("No matches", systemImage: "magnifyingglass") }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 106), spacing: 8)], spacing: 8) {
                    ForEach(items) { item in
                        let picked = !groups && selected.contains(item.id)
                        PoolTile(number: item.id, name: item.name, selected: picked) {
                            remote.send(Action(type: groups ? "group" : "fixture", id: item.id,
                                               add: add, remove: picked && add ? true : nil))
                        }
                    }
                }.padding(.vertical, 2)
            }.scrollDismissesKeyboard(.immediately)
        }
    }
}

struct PresetsView: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote
    @State private var family = ""
    @State private var query = ""
    var body: some View {
        let families = Set(state.presets.map(\.family)).sorted()
        let visible = state.presets.filter {
            (family.isEmpty || $0.family == family) &&
                (query.isEmpty || String($0.id).contains(query) || $0.name.localizedCaseInsensitiveContains(query))
        }
        VStack(spacing: 12) {
            SelectionLine(state: state)
            SearchBar(query: $query)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                    ForEach([""] + families, id: \.self) { item in
                        Button(item.isEmpty ? "All" : item.capitalized) { family = item }
                            .font(.callout.bold()).padding(.horizontal, 13).frame(minHeight: 44)
                            .background(item == family ? Color.signal : Color.panel, in: Capsule())
                            .foregroundStyle(item == family ? .black : .white)
                    }
                }
            }.fixedSize(horizontal: false, vertical: true)
            ScrollView {
                if visible.isEmpty { ContentUnavailableView("No presets", systemImage: "square.grid.2x2") }
                ForEach(families, id: \.self) { category in
                    let matches = visible.filter { $0.family == category }
                    if !matches.isEmpty {
                        Caption(category).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 106))]) {
                            ForEach(matches, id: \.identity) { preset in
                                PoolTile(number: preset.id, name: preset.name) {
                                    remote.send(Action(type: "preset", id: preset.id, family: preset.family))
                                }
                            }
                        }
                    }
                }
            }.scrollDismissesKeyboard(.immediately)
        }
    }
}

struct PlaybackView: View {
    let state: Snapshot
    @EnvironmentObject private var remote: Remote
    @State private var page: Int?
    var body: some View {
        let pages = Set(state.playbacks.map(\.page)).sorted()
        let selected = page.flatMap { pages.contains($0) ? $0 : nil } ?? pages.first
        VStack(spacing: 12) {
            HStack {
                Text("Playbacks").font(.title2.bold())
                Spacer()
                if let selected {
                    Menu("Page \(selected)  ⌄") {
                        ForEach(pages, id: \.self) { id in Button("Page \(id)") { page = id } }
                    }.frame(minHeight: 44)
                }
            }.padding(.top, 6)
            ScrollView {
                if pages.isEmpty { ContentUnavailableView("No triggerable playbacks", systemImage: "play.circle") }
                LazyVStack(spacing: 10) {
                    ForEach(state.playbacks.filter { $0.page == selected }, id: \.slot) { item in
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(spacing: 6) {
                                    Circle().fill(item.active ? Color.running : Color.line).frame(width: 8, height: 8)
                                    Caption("PB \(item.page).\(item.slot)")
                                }
                                Text(item.name).fontWeight(.semibold).lineLimit(2)
                            }.frame(maxWidth: .infinity, alignment: .leading)
                            ForEach(item.buttons, id: \.self) { action in
                                Button(action.uppercased()) {
                                    remote.send(Action(type: "playback", page: item.page, slot: item.slot, action: action))
                                }.buttonStyle(DeskButton(fill: action != "off" ? .signal : .raised,
                                                         ink: action != "off" ? .black : .white))
                                    .frame(width: 64)
                                    .accessibilityLabel("\(action) \(item.name), playback \(item.page).\(item.slot)")
                            }
                        }.padding(14).background(Color.panel, in: RoundedRectangle(cornerRadius: 12))
                    }
                }
            }
        }
    }
}
