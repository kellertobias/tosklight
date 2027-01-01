import Foundation

/// Control parses the command. Suppress only known incomplete keypad states.
struct CommandState {
    private let line: String
    private let selected: Bool
    private let last: String
    private let at: Bool
    private let idle: Bool
    private let complete: Bool

    init(_ input: String, selected: Bool) {
        self.selected = selected
        line = input.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let tokens = line.split(separator: " ")
        last = String(tokens.last ?? "")
        at = tokens.contains("AT")
        idle = line.isEmpty || line == "FIXTURE" || line == "GROUP"
        let incomplete = ["F", "G", "GROUP", "FIXTURE", "AT", "+", "-", "−"].contains(last)
        let zero = line.range(of: "^[FG]?0+$", options: .regularExpression) != nil
        complete = !idle && !incomplete && !zero && !(at && last == "THRU")
            && !(line.hasPrefix("AT ") && !selected) && ![".", "+", "-"].contains(String(line.suffix(1)))
    }

    func enabled(_ label: String) -> Bool {
        let target = idle ? selected : complete && !at
        let afterAt = last == "AT" && (selected || line != "AT")
        let number = last.last?.isNumber == true
        switch label {
        case "Enter": return complete
        case "⌫": return !idle
        case "At", "Full", "+", "−": return target || afterAt
        case ".": return target || number || line.hasSuffix(".") || afterAt
        case "Thru": return idle || number
        case "Group": return !at
        default: return true
        }
    }
}

extension Snapshot {
    // Committed selections are readouts, never commands waiting to be resubmitted.
    var displayedCommand: String {
        guard command.isEmpty || command == "FIXTURE" else { return command }
        if let groups = selected_groups, !groups.isEmpty, selected_fixture_count == 0 {
            return groups.map { "G\($0)" }.joined(separator: " + ")
        }
        guard !selected.isEmpty else { return command }
        var parts = [String]()
        var start = 0
        while start < selected.count {
            var end = start
            if start + 1 < selected.count {
                let step = selected[start + 1] - selected[start]
                if step == 1 || step == -1 {
                    while end + 1 < selected.count && selected[end + 1] - selected[end] == step { end += 1 }
                }
            }
            parts.append("F\(selected[start])" + (end == start ? "" : " THRU F\(selected[end])"))
            start = end + 1
        }
        return parts.joined(separator: " + ")
    }
}

struct GroupSlot: Identifiable {
    let id: Int
    let item: NumberedItem?

    static func pool(_ items: [NumberedItem], filtering: Bool) -> [Self] {
        let byID = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let ids = filtering ? byID.keys.sorted() : Array(1...200) + byID.keys.filter { $0 > 200 }.sorted()
        return ids.map { Self(id: $0, item: byID[$0]) }
    }
}
