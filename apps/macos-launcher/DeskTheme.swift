import AppKit

// The installer runs from a standalone executable, without the launcher's resources.
// Keep its palette compiled in. The launcher tests compare it with Control's CSS.
enum Desk {
    static let bg = color(0x07090c)
    static let panel = color(0x0e1217)
    static let panel2 = color(0x141920)
    static let line2 = color(0x3a4652)
    static let text = color(0xedf3f6)
    static let muted = color(0x84919b)
    static let cyan = color(0x1bd6ec)
    static let amber = color(0xffb30f)
    static let green = color(0x44d36b)
    static let red = color(0xff4e55)
    static let active = color(0x0a252b)
    static let warning = color(0x2b220c)

    private static func color(_ rgb: Int) -> NSColor {
        NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }

    static func style(_ window: NSWindow) {
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = bg
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isReleasedWhenClosed = false
    }

    static func label(_ text: String, size: CGFloat = 13, weight: NSFont.Weight = .regular,
                      color: NSColor = muted) -> NSTextField {
        let label = NSTextField(labelWithString: text)
        label.font = .systemFont(ofSize: size, weight: weight)
        label.textColor = color
        return label
    }

    static func symbol(_ name: String, size: CGFloat = 14) -> NSImage? {
        NSImage(systemSymbolName: name, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: size, weight: .semibold))
    }
}
