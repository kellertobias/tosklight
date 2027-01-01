import SwiftUI

struct PatchAddressControl<Content: View>: View {
    let row: PatchRow
    let liveShowID: UUID?
    var openDetails: (() -> Void)? = nil
    @ViewBuilder let content: () -> Content
    @EnvironmentObject private var remote: Remote
    @State private var editor: AddressEdit?

    var body: some View {
        if remote.enabled, let edit = AddressEdit(row: row, liveShowID: liveShowID, desk: remote.snapshot) {
            HStack(spacing: 4) {
                Button { editor = edit } label: {
                    HStack(spacing: 5) {
                        content()
                        Image(systemName: "pencil").font(.caption.bold()).foregroundStyle(Color.signal)
                    }.frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Edit \(row.label) address, \(row.location)")
                if remote.edits.pending?.row?.key == row.key {
                    ProgressView().frame(width: 44, height: 44).accessibilityLabel("Updating address")
                } else if let revert = remote.edits.revert(edit) {
                    Button { remote.send(revert, reverting: true) } label: {
                        VStack(spacing: 2) {
                            Image(systemName: "arrow.uturn.backward")
                            Text("Revert").font(.caption2.bold())
                        }.frame(minWidth: 48, minHeight: 44).contentShape(Rectangle())
                    }.foregroundStyle(Color.amber).accessibilityLabel("Revert address for \(row.label)")
                }
            }
            .disabled(remote.edits.pending != nil)
            .sheet(item: $editor) { edit in
                AddressEditor(edit: edit)
            }
        } else if let openDetails {
            Button(action: openDetails) { content().frame(minHeight: 44).contentShape(Rectangle()) }
        } else {
            content()
        }
    }
}

private struct AddressEditor: View {
    let edit: AddressEdit
    @EnvironmentObject private var remote: Remote
    @Environment(\.dismiss) private var dismiss
    @State private var universe: String
    @State private var address: String
    private enum Field { case universe, address }
    @FocusState private var focused: Field?

    init(edit: AddressEdit) {
        self.edit = edit
        _universe = State(initialValue: String(edit.row.universe ?? 1))
        _address = State(initialValue: edit.row.address.map { String($0) } ?? "")
    }

    private var current: Bool {
        remote.enabled && remote.snapshot?.show_id == edit.showID &&
            remote.snapshot?.patch_revision == edit.revision && remote.snapshot?.patch?.contains(edit.row) == true
    }

    private var action: Action? {
        guard current, let u = Int(universe), let a = Int(address) else { return nil }
        return edit.action(universe: u, address: a)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Caption(edit.row.label)
                    Text(edit.row.name.isEmpty ? edit.row.fixture_type : edit.row.name).font(.title2.bold())
                    Text("Live desk · \(edit.row.location)").foregroundStyle(Color.running)
                    HStack(spacing: 12) {
                        numberField("Universe", entry: $universe, field: .universe)
                        numberField("Start address", entry: $address, field: .address)
                    }
                    if !current {
                        Label("Patch changed. Close this editor and check the live address.", systemImage: "exclamationmark.triangle")
                            .foregroundStyle(Color.amber)
                    } else if edit.lastStart < 1 {
                        Text("This footprint exceeds one universe. Check the patch at the desk.").foregroundStyle(Color.amber)
                    } else {
                        Text("Universe 1–65535 · Start address 1–\(edit.lastStart)")
                            .font(.subheadline.monospacedDigit()).foregroundStyle(Color.soft)
                        if let start = Int(address), start >= 1, start <= edit.lastStart {
                            Text("DMX \(start)–\(start + max(1, edit.row.footprint) - 1)").font(.headline.monospacedDigit())
                        }
                    }
                }.padding(18).frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Color.base.ignoresSafeArea())
            .navigationTitle("Edit address").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Apply") {
                        guard let action else { return }
                        remote.send(action)
                        dismiss()
                    }.disabled(action == nil || remote.edits.pending != nil)
                }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { focused = nil }
                }
            }
            .onAppear { focused = .address }
        }
    }

    private func numberField(_ title: String, entry: Binding<String>, field: Field) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Caption(title)
            TextField(title, text: entry).keyboardType(.numberPad).focused($focused, equals: field)
                .font(.title2.monospacedDigit().bold()).padding(.horizontal, 12).frame(minHeight: 50)
                .background(Color.panel, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(focused == field ? Color.signal : Color.line))
                .accessibilityLabel(title)
        }
    }
}
