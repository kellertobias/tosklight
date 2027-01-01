import SwiftUI

struct GroupTile: View {
    let slot: GroupSlot
    let picked: Bool
    let selected: Set<Int>
    let select: (NumberedItem) -> Void

    private var tint: Color {
        if let raw = slot.item?.color?.trimmingCharacters(in: CharacterSet(charactersIn: "#")),
           raw.count == 6, let rgb = Int(raw, radix: 16) { return Color(rgb: rgb) }
        return slot.item == nil ? .line : Color(rgb: 0xd8ad55)
    }

    var body: some View {
        let empty = slot.item == nil || slot.item?.members?.isEmpty == true
        let icon = slot.item?.icon ?? ""
        let shape = RoundedRectangle(cornerRadius: 7)
        Button { if let entry = slot.item { select(entry) } } label: {
            Color.panel.aspectRatio(1, contentMode: .fit)
                .overlay(tint.opacity(picked ? 0.32 : empty ? 0.03 : 0.12))
                .overlay(alignment: .topLeading) {
                    HStack(alignment: .top, spacing: 3) {
                        Text(slot.item.map { $0.name.isEmpty ? "Group \(slot.id)" : $0.name } ?? "Empty")
                            .font(.system(size: 14, weight: .heavy)).foregroundStyle(.white)
                            .multilineTextAlignment(.leading).lineLimit(icon.isEmpty ? 4 : 3).minimumScaleFactor(0.8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(String(slot.id)).font(.system(size: 11).monospacedDigit()).foregroundStyle(Color.soft)
                    }.padding(7)
                }
                .overlay(alignment: .bottomLeading) {
                    if let members = slot.item?.members {
                        let count = members.filter(selected.contains).count
                        Text(count > 0 && count < members.count ? "\(count)/\(members.count)" : String(members.count))
                            .font(.caption.monospacedDigit()).foregroundStyle(count > 0 ? Color.white : .soft).padding(7)
                    }
                }
                .overlay(alignment: .bottomTrailing) {
                    if !icon.isEmpty && !empty {
                        GeometryReader { bounds in
                            let width = bounds.size.width * 0.48
                            GroupArtwork(icon: icon, tint: tint).frame(width: width, height: width)
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                        }.padding(6)
                    }
                }
                .clipShape(shape)
                .overlay(shape.strokeBorder(tint.opacity(picked ? 1 : 0.65), style: StrokeStyle(lineWidth: picked ? 2 : 1, dash: empty ? [4, 3] : [])))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(slot.item == nil).opacity(empty && !picked ? 0.55 : 1)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}

private struct GroupArtwork: View {
    let icon: String
    let tint: Color
    var body: some View {
        if icon.hasPrefix("icon:") {
            let name = icon.dropFirst(5).replacingOccurrences(of: "/", with: "-")
            Image("group-" + name).resizable().scaledToFit().foregroundStyle(.white)
                .padding(6).background(tint.opacity(0.42), in: RoundedRectangle(cornerRadius: 6))
                .accessibilityHidden(true)
        } else {
            Text(icon).font(.title).foregroundStyle(tint).lineLimit(1)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(tint.opacity(0.1), in: RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Color.line))
        }
    }
}
