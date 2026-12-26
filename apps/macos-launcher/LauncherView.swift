import AppKit

struct Product: Decodable {
    let id: String
    let name: String
    let role: String
    let bundleIdentifier: String
    let icon: String
}

/// Keep native button tracking, keyboard activation and VoiceOver. Only paint the
/// surface ourselves so a system bezel cannot obscure the desk colors or artwork.
final class DeskButton: NSButton {
    enum Style { case product, action, primary, update, link }
    private let style: Style
    private var role: String?
    private var titleFont: NSFont { font ?? .systemFont(ofSize: 13) }
    private var tracking: NSTrackingArea?
    private var hovered = false { didSet { needsDisplay = true } }

    init(_ title: String, style: Style = .action, symbol: String? = nil) {
        self.style = style
        super.init(frame: .zero)
        self.title = title
        setAccessibilityLabel(title)
        isBordered = false
        setButtonType(.momentaryChange)
        font = .systemFont(ofSize: style == .product ? 17 : 12, weight: .bold)
        if let symbol = symbol { image = Desk.symbol(symbol, size: 13) }
        imagePosition = .imageLeading
        focusRingType = .exterior
    }

    required init?(coder: NSCoder) { nil }

    func setProduct(role: String, icon: NSImage?) {
        self.role = role
        toolTip = role
        setAccessibilityHelp(role)
        image = icon
    }

    override var intrinsicContentSize: NSSize {
        if style == .product { return NSSize(width: NSView.noIntrinsicMetric, height: 184) }
        let width = (title as NSString).size(withAttributes: [.font: titleFont]).width
        return NSSize(width: ceil(width) + (image == nil ? 24 : 48), height: style == .update ? 28 : 38)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking = tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .mouseEnteredAndExited, .activeInKeyWindow],
                                  owner: self, userInfo: nil)
        addTrackingArea(area)
        tracking = area
    }

    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }

    override func drawFocusRingMask() {
        NSBezierPath(roundedRect: bounds, xRadius: 7, yRadius: 7).fill()
    }

    override func draw(_ dirtyRect: NSRect) {
        let over = isEnabled && (hovered || isHighlighted)
        let primary = style == .primary && isEnabled
        let warning = style == .update && isEnabled && !over
        let accent = over || primary
        let foreground = warning ? Desk.amber : (accent ? Desk.cyan : Desk.text)
        let fill = warning ? Desk.warning : (accent ? Desk.active : Desk.panel2)
        let stroke = warning ? Desk.amber : (accent ? Desk.cyan : Desk.line2)
        let radius: CGFloat = style == .product ? 10 : 6
        let shape = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: radius, yRadius: radius)
        if style != .link || over {
            (isHighlighted ? Desk.line2 : fill).setFill()
            shape.fill()
            stroke.setStroke()
            shape.stroke()
        }

        let center = bounds.midX
        if let role = role {
            image?.draw(in: NSRect(x: center - 52, y: 8, width: 104, height: 104),
                        from: .zero, operation: .sourceOver, fraction: isEnabled ? 1 : 0.42, respectFlipped: true, hints: nil)
            drawText(title, at: NSPoint(x: center, y: 129), font: titleFont, color: foreground)
            drawText(role, at: NSPoint(x: center, y: 152), font: .systemFont(ofSize: 13), color: Desk.muted)
            drawSymbol(Desk.symbol("arrow.up.right"), x: bounds.width - 30, y: 14, color: isEnabled ? Desk.cyan : Desk.muted)
        } else {
            let width = (title as NSString).size(withAttributes: [.font: titleFont]).width
            let ink = style == .link && !over ? Desk.muted : foreground
            drawSymbol(image, x: center - width / 2 - 12, y: bounds.midY - 8, color: ink)
            drawText(title, at: NSPoint(x: center + (image == nil ? 0 : 12), y: bounds.midY), font: titleFont, color: ink)
        }
    }

    private func drawText(_ text: String, at center: NSPoint, font: NSFont, color: NSColor) {
        let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: isEnabled ? color : Desk.muted]
        let size = (text as NSString).size(withAttributes: attributes)
        (text as NSString).draw(at: NSPoint(x: round(center.x - size.width / 2), y: round(center.y - size.height / 2)),
                                withAttributes: attributes)
    }

    private func drawSymbol(_ symbol: NSImage?, x: CGFloat, y: CGFloat, color: NSColor) {
        guard let symbol = symbol else { return }
        let tinted = NSImage(size: symbol.size, flipped: false) { rect in
            symbol.draw(in: rect)
            color.setFill()
            rect.fill(using: .sourceIn)
            return true
        }
        tinted.draw(in: NSRect(x: round(x), y: round(y), width: 16, height: 16), from: .zero,
                    operation: .sourceOver, fraction: isEnabled ? 1 : 0.42, respectFlipped: true, hints: nil)
    }
}

private func stack(_ views: [NSView], vertical: Bool = false, gap: CGFloat = 8) -> NSStackView {
    let stack = NSStackView(views: views)
    stack.orientation = vertical ? .vertical : .horizontal
    stack.alignment = vertical ? .leading : .centerY
    stack.spacing = gap
    stack.detachesHiddenViews = true
    return stack
}

private func spacer() -> NSView {
    let view = NSView()
    view.setContentHuggingPriority(.init(1), for: .horizontal)
    return view
}

final class ProductTile: NSStackView {
    let open: DeskButton
    let update = DeskButton("Update", style: .update)
    private let installed = Desk.label("…", weight: .semibold, color: Desk.text)
    private let latest = Desk.label("Checking…", weight: .semibold)

    init(_ product: Product, index: Int, bundle: Bundle) {
        open = DeskButton(product.name, style: .product)
        open.setProduct(role: product.role, icon: bundle.url(forResource: product.icon, withExtension: nil)
            .flatMap { NSImage(contentsOf: $0) })
        open.tag = index
        let first = stack([Desk.label("Installed"), spacer(), installed])
        let second = stack([Desk.label("Latest"), spacer(), latest])
        let versions = stack([first, second], vertical: true, gap: 5)
        super.init(frame: .zero)
        orientation = .vertical
        alignment = .centerX
        spacing = 12
        update.setAccessibilityLabel("Update \(product.name)")
        update.toolTip = "Install the latest complete ToskLight suite."
        update.tag = index
        update.isHidden = true
        let details = stack([versions, update], gap: 10)
        addArrangedSubview(open)
        addArrangedSubview(details)
        for label in [installed, latest] {
            label.font = .monospacedDigitSystemFont(ofSize: 13, weight: .semibold)
            label.lineBreakMode = .byTruncatingMiddle
            label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        }
        NSLayoutConstraint.activate([
            open.widthAnchor.constraint(equalTo: widthAnchor),
            details.widthAnchor.constraint(equalTo: widthAnchor, constant: -24),
            first.widthAnchor.constraint(equalTo: versions.widthAnchor),
            second.widthAnchor.constraint(equalTo: versions.widthAnchor),
        ])
    }

    required init?(coder: NSCoder) { nil }

    func show(installed version: String?, present: Bool, latest release: String?, checking: Bool, busy: Bool) {
        installed.stringValue = version ?? (present ? "Unknown" : "Missing")
        installed.textColor = present ? Desk.text : Desk.amber
        latest.stringValue = checking ? "Checking…" : (release ?? "Not checked")
        let mismatch = release != nil && version != release
        latest.textColor = checking || release == nil ? Desk.muted : (mismatch ? Desk.amber : Desk.green)
        for label in [installed, latest] { label.toolTip = label.stringValue }
        update.isHidden = !mismatch || checking
        update.isEnabled = !busy && !checking
    }
}

final class LauncherView: NSView {
    let tiles: [ProductTile]
    let check = DeskButton("Check for updates", symbol: "arrow.clockwise")
    let update = DeskButton("Update all ToskLight applications", style: .primary, symbol: "arrow.down.circle")
    let cancel = DeskButton("Cancel")
    let log = DeskButton("Change log", style: .link, symbol: "doc.text")
    let downloads = DeskButton("Download the suite…", style: .link, symbol: "arrow.down.to.line")
    let progress = NSProgressIndicator()
    private let status = NSTextField(wrappingLabelWithString: "")
    private let indicator = NSImageView()

    init(products: [Product], bundle: Bundle = .main) {
        tiles = products.enumerated().map { ProductTile($0.element, index: $0.offset, bundle: bundle) }
        super.init(frame: NSRect(x: 0, y: 0, width: 776, height: 452))
        wantsLayer = true
        layer?.backgroundColor = Desk.bg.cgColor
        let mark = NSImageView()
        mark.image = bundle.url(forResource: "mark", withExtension: "png").flatMap { NSImage(contentsOf: $0) }
        mark.imageScaling = .scaleProportionallyUpOrDown
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "Unknown"
        let brand = stack([Desk.label("ToskLight", size: 22, weight: .bold, color: Desk.text),
                           Desk.label("Launcher  \(version)", size: 12, weight: .medium)], vertical: true, gap: 1)
        let header = stack([mark, brand, spacer(), log, downloads], gap: 6)
        let choices = stack(tiles, gap: 14)
        choices.distribution = .fillEqually

        status.font = .systemFont(ofSize: 13)
        status.textColor = Desk.text
        status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        status.maximumNumberOfLines = 2
        status.lineBreakMode = .byWordWrapping
        status.cell?.truncatesLastVisibleLine = true
        indicator.imageScaling = .scaleProportionallyUpOrDown
        let message = stack([indicator, status], gap: 10)
        let actions = stack([check, spacer(), cancel, update])
        update.isEnabled = false
        cancel.isHidden = true
        progress.style = .bar
        progress.minValue = 0
        progress.maxValue = 1
        progress.isHidden = true
        let separator = NSBox()
        separator.boxType = .separator
        let footer = NSView()
        footer.wantsLayer = true
        footer.layer?.backgroundColor = Desk.panel.cgColor
        for view in [header, choices, footer, separator, message, progress, actions] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        NSLayoutConstraint.activate([
            mark.widthAnchor.constraint(equalToConstant: 52), mark.heightAnchor.constraint(equalToConstant: 52),
            header.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            header.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18),
            header.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            choices.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 18),
            choices.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 24),
            choices.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -24),
            separator.centerYAnchor.constraint(equalTo: footer.topAnchor),
            separator.leadingAnchor.constraint(equalTo: footer.leadingAnchor),
            separator.trailingAnchor.constraint(equalTo: footer.trailingAnchor),
            footer.topAnchor.constraint(equalTo: choices.bottomAnchor, constant: 22),
            footer.leadingAnchor.constraint(equalTo: leadingAnchor),
            footer.trailingAnchor.constraint(equalTo: trailingAnchor),
            footer.bottomAnchor.constraint(equalTo: bottomAnchor),
            indicator.widthAnchor.constraint(equalToConstant: 18), indicator.heightAnchor.constraint(equalToConstant: 18),
            message.leadingAnchor.constraint(equalTo: choices.leadingAnchor),
            message.trailingAnchor.constraint(equalTo: choices.trailingAnchor),
            message.topAnchor.constraint(equalTo: footer.topAnchor, constant: 10),
            message.bottomAnchor.constraint(equalTo: progress.topAnchor, constant: 0),
            progress.leadingAnchor.constraint(equalTo: choices.leadingAnchor),
            progress.trailingAnchor.constraint(equalTo: choices.trailingAnchor),
            progress.bottomAnchor.constraint(equalTo: actions.topAnchor, constant: -7),
            actions.leadingAnchor.constraint(equalTo: choices.leadingAnchor),
            actions.trailingAnchor.constraint(equalTo: choices.trailingAnchor),
            actions.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -18),
        ])
        setStatus("Checking GitHub Releases…", symbol: "arrow.clockwise")
    }

    required init?(coder: NSCoder) { nil }

    func setStatus(_ message: String, symbol: String = "info.circle", color: NSColor = Desk.cyan) {
        indicator.image = Desk.symbol(symbol)
        indicator.contentTintColor = color
        status.stringValue = message
        status.toolTip = message
    }
}
