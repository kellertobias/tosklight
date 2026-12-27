import AppKit

struct ApplicationCatalog {
    let products: [Product]
    let directories: [URL]

    init(bundle: Bundle = .main, environment: [String: String] = ProcessInfo.processInfo.environment) throws {
        guard let manifest = bundle.url(forResource: "products", withExtension: "json") else {
            throw NSError(domain: "ToskLightLauncher", code: 1, userInfo: [NSLocalizedDescriptionKey: "The launcher is missing its application catalog. Reinstall ToskLight Launcher."])
        }
        products = try JSONDecoder().decode([Product].self, from: Data(contentsOf: manifest))
        if let directory = environment["TOSKLIGHT_LAUNCHER_APPLICATIONS_DIR"] {
            directories = [URL(fileURLWithPath: directory, isDirectory: true)]
        } else {
            directories = [bundle.bundleURL.deletingLastPathComponent(),
                           FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications"),
                           URL(fileURLWithPath: "/Applications", isDirectory: true)]
        }
    }

    func application(for product: Product) -> URL? {
        for directory in directories {
            let candidates = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []
            for candidate in candidates.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                guard candidate.pathExtension == "app",
                      Bundle(url: candidate)?.bundleIdentifier == product.bundleIdentifier else { continue }
                return candidate
            }
        }
        return nil
    }

    func installedVersion(for product: Product) -> String? {
        guard let url = application(for: product),
              let data = try? Data(contentsOf: url.appendingPathComponent("Contents/Info.plist")),
              let plist = (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any] else { return nil }
        return plist["CFBundleShortVersionString"] as? String
    }
}

final class LauncherDelegate: NSObject, NSApplicationDelegate {
    let catalog: ApplicationCatalog
    private var window: NSWindow!
    private let view: LauncherView
    private var progress: NSProgressIndicator { view.progress }
    private var cancelButton: NSButton { view.cancel }
    private let updateClient = SuiteUpdateClient()
    private var release: SuiteRelease?
    private var busy = false
    private var checking = false
    private var canceling = false
    private var installing = false

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        installing ? .terminateCancel : .terminateNow
    }

    init(catalog: ApplicationCatalog) {
        self.catalog = catalog
        view = LauncherView(products: catalog.products)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About ToskLight Launcher", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        let chooseItem = appMenu.addItem(withTitle: "Show launcher", action: #selector(showChooser), keyEquivalent: "1")
        chooseItem.target = self
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit ToskLight Launcher", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let menu = NSMenu()
        let item = NSMenuItem()
        item.submenu = appMenu
        menu.addItem(item)
        NSApp.mainMenu = menu

        window = NSWindow(contentRect: view.bounds, styleMask: [.titled, .closable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.title = "ToskLight Launcher"
        Desk.style(window)
        window.contentView = view
        window.center()
        func bind(_ button: NSButton, _ action: Selector) {
            button.target = self
            button.action = action
        }
        for tile in view.tiles {
            bind(tile.open, #selector(openProduct(_:)))
            bind(tile.update, #selector(updateAll))
        }
        bind(view.check, #selector(checkForUpdates))
        bind(view.update, #selector(updateAll))
        bind(view.cancel, #selector(cancelUpdate))
        bind(view.log, #selector(openChangeLog))
        bind(view.downloads, #selector(openDownloads))
        showLauncher()
        if !showUpdateResult() { checkForUpdates() }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showLauncher()
        return true
    }

    private func showLauncher() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        refreshVersions()
    }

    @objc private func showChooser() { showLauncher() }

    private func refreshVersions() {
        var differing = release.map {
            (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) != $0.version
        } ?? false
        for (index, product) in catalog.products.enumerated() {
            let installed = catalog.installedVersion(for: product)
            view.tiles[index].show(installed: installed,
                                   present: installed != nil || catalog.application(for: product) != nil,
                                   latest: release?.version, checking: checking, busy: busy)
            differing = differing || (release.map { installed != $0.version } ?? false)
        }
        view.update.isEnabled = differing && !busy && !checking
        view.check.isEnabled = !busy && !checking
    }

    @objc private func checkForUpdates() {
        guard !busy && !checking else { return }
        checking = true
        refreshVersions()
        view.setStatus("Checking GitHub Releases…", symbol: "arrow.clockwise")
        updateClient.check { [weak self] result in
            guard let self = self else { return }
            self.checking = false
            switch result {
            case .success(let found):
                self.release = found
                self.refreshVersions()
                if self.view.update.isEnabled {
                    self.view.setStatus("ToskLight \(found.version) is available. Quit Control, Architect and Pixel before updating the suite.",
                                        symbol: "arrow.down.circle", color: Desk.amber)
                } else {
                    self.view.setStatus("All ToskLight applications are up to date.", symbol: "checkmark.circle", color: Desk.green)
                }
            case .failure(let error):
                self.release = nil
                self.refreshVersions()
                self.view.setStatus("Update check failed. \(error.localizedDescription)",
                                    symbol: "exclamationmark.triangle", color: Desk.amber)
            }
        }
    }

    @objc private func openChangeLog() {
        let url = release?.notesURL ?? URL(string: "https://github.com/kellertobias/tosklight/releases/latest")!
        if !NSWorkspace.shared.open(url) { showError("Could not open the change log.", detail: url.absoluteString) }
    }

    private func runningProducts() -> [Product] {
        catalog.products.filter { product in
            NSWorkspace.shared.runningApplications.contains { $0.bundleIdentifier == product.bundleIdentifier }
        }
    }

    @objc private func updateAll() {
        guard let latest = release, !busy else { return }
        let running = runningProducts()
        guard running.isEmpty else {
            showError("Close the applications before updating.", detail: "Save your work and quit \(running.map(\.name).joined(separator: ", ")), then click Update again.")
            return
        }
        view.setStatus("Preparing the suite update…", symbol: "arrow.down.circle")
        busy = true
        canceling = false
        cancelButton.isHidden = false
        cancelButton.isEnabled = true
        view.tiles.forEach { $0.open.isEnabled = false }
        refreshVersions()
        progress.isHidden = false
        progress.isIndeterminate = true
        progress.startAnimation(nil)
        updateClient.prepare(release: latest, progress: { [weak self] message, fraction in
            guard let self = self, !self.canceling else { return }
            self.view.setStatus(message, symbol: "arrow.down.circle")
            self.progress.isIndeterminate = fraction == nil
            if let fraction = fraction { self.progress.doubleValue = fraction }
        }, completion: { [weak self] result in
            guard let self = self else { return }
            if self.canceling {
                if case .success(let prepared) = result { try? prepared.cleanup() }
                self.busy = false
                self.canceling = false
                self.view.tiles.forEach { $0.open.isEnabled = true }
                self.progress.stopAnimation(nil)
                self.progress.isHidden = true
                self.cancelButton.isHidden = true
                self.refreshVersions()
                self.view.setStatus("Update canceled. Installed applications were not changed.")
                return
            }
            switch result {
            case .success(let prepared):
                do { try self.install(prepared) }
                catch { try? prepared.cleanup(); self.updateFailed(error) }
            case .failure(let error): self.updateFailed(error)
            }
        })
    }

    private func updateFailed(_ error: Error) {
        busy = false
        view.tiles.forEach { $0.open.isEnabled = true }
        progress.stopAnimation(nil)
        progress.isHidden = true
        cancelButton.isHidden = true
        refreshVersions()
        showError("Could not update ToskLight.", detail: error.localizedDescription)
    }

    private func install(_ prepared: PreparedSuiteUpdate) throws {
        guard runningProducts().isEmpty else {
            throw NSError(domain: "ToskLightLauncher", code: 2, userInfo: [NSLocalizedDescriptionKey: "A product application started during the download. Quit it and try Update again."])
        }
        let current = Bundle.main.bundleURL.resolvingSymlinksInPath()
        let parent = current.deletingLastPathComponent()
        var items: [SuiteInstall.Item] = []
        for product in catalog.products {
            guard let source = prepared.applications[product.id] else { throw updateError("The release is missing \(product.name).") }
            let destination = catalog.application(for: product) ?? parent.appendingPathComponent("\(product.name).app")
            items.append(.init(source: source.path, destination: destination.path, bundleIdentifier: product.bundleIdentifier))
        }
        guard let newLauncher = prepared.applications["launcher"] else {
            throw updateError("The update is missing ToskLight Launcher. Download a fresh macOS suite.")
        }
        items.append(.init(source: newLauncher.path, destination: current.path, bundleIdentifier: "de.tokenet.tosklight.launcher"))
        let resultURL = prepared.directory.resolvingSymlinksInPath().appendingPathComponent("update-result.json")
        let plan = SuiteInstall(launcherURL: current.path, resultURL: resultURL.path, items: items)
        installing = true
        window.standardWindowButton(.closeButton)?.isEnabled = false
        cancelButton.isHidden = true
        progress.isIndeterminate = true
        progress.startAnimation(nil)
        DispatchQueue.global(qos: .userInitiated).async {
            let outcome = Result {
                try plan.install { message in
                    DispatchQueue.main.async { self.view.setStatus(message) }
                }
            }
            DispatchQueue.main.async {
                switch outcome {
                case .failure(let error):
                    self.installFailed(error, prepared: prepared)
                case .success(let result) where !result.success:
                    let detail = result.message + self.backupDetails(result.backups)
                    self.installFailed(self.updateError(detail), prepared: prepared)
                case .success(let result):
                    self.restartLauncher(plan, result: result, prepared: prepared)
                }
            }
        }
    }

    private func restartLauncher(_ plan: SuiteInstall, result: InstallResult, prepared: PreparedSuiteUpdate) {
        view.setStatus("Update installed. Opening the new launcher…")
        plan.reopen(after: result, open: NSWorkspace.shared.openApplication(at:configuration:completionHandler:)) { warning in
            DispatchQueue.main.async {
                if let warning = warning {
                    try? prepared.cleanup()
                    self.progress.stopAnimation(nil)
                    self.window.makeKeyAndOrderFront(nil)
                    let alert = NSAlert()
                    alert.messageText = "ToskLight was updated."
                    alert.informativeText = warning + self.backupDetails(result.backups)
                    alert.addButton(withTitle: "Quit")
                    alert.runModal()
                }
                self.installing = false
                NSApp.terminate(nil)
            }
        }
    }

    private func installFailed(_ error: Error, prepared: PreparedSuiteUpdate) {
        installing = false
        window.standardWindowButton(.closeButton)?.isEnabled = true
        try? prepared.cleanup()
        updateFailed(error)
    }

    private func backupDetails(_ backups: [String]) -> String {
        backups.isEmpty ? "" : "\nPrevious copies: \(backups.joined(separator: "\n"))"
    }

    @objc private func cancelUpdate() {
        guard busy && !installing else { return }
        canceling = true
        cancelButton.isEnabled = false
        view.setStatus("Canceling the update…")
        updateClient.cancelPreparation()
    }

    private func updateError(_ message: String) -> Error {
        NSError(domain: "ToskLightLauncher", code: 3, userInfo: [NSLocalizedDescriptionKey: message])
    }

    private func showUpdateResult() -> Bool {
        guard let index = CommandLine.arguments.firstIndex(of: "--update-result"), CommandLine.arguments.count > index + 1 else { return false }
        let result = URL(fileURLWithPath: CommandLine.arguments[index + 1]).resolvingSymlinksInPath()
        let updates = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/ToskLight Launcher/Updates").resolvingSymlinksInPath()
        guard result.path.hasPrefix(updates.path + "/"),
              let data = try? Data(contentsOf: result),
              let report = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
        let message = report["message"] as? String ?? "The update finished."
        let success = report["success"] as? Bool == true
        let backups = report["backups"] as? [String] ?? []
        view.setStatus(message, symbol: success ? "checkmark.circle" : "exclamationmark.triangle",
                       color: success ? Desk.green : Desk.red)
        let alert = NSAlert()
        alert.messageText = success ? "ToskLight was updated." : "The update could not be completed."
        alert.informativeText = message + backupDetails(backups)
            + (success ? "" : "\nDetails: \(result.path)")
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window) { [weak self] _ in
            if success && backups.isEmpty { try? FileManager.default.removeItem(at: result.deletingLastPathComponent()) }
            self?.checkForUpdates()
        }
        return true
    }

    @objc private func openProduct(_ sender: NSButton) {
        let product = catalog.products[sender.tag]
        guard let application = catalog.application(for: product) else {
            showError("\(product.name) is not installed.", detail: "Keep the launcher beside the applications from the macOS suite, or install them in Applications.")
            return
        }
        view.tiles.forEach { $0.open.isEnabled = false }
        view.setStatus("Opening \(product.name)…")
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        configuration.createsNewApplicationInstance = false
        configuration.allowsRunningApplicationSubstitution = false
        NSWorkspace.shared.openApplication(at: application, configuration: configuration) { [weak self] _, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.view.tiles.forEach { $0.open.isEnabled = true }
                if let error = error {
                    self.showError("Could not open \(product.name).", detail: error.localizedDescription)
                } else {
                    NSApp.terminate(nil)
                }
            }
        }
    }

    private func showError(_ message: String, detail: String) {
        view.setStatus(message, symbol: "exclamationmark.triangle", color: Desk.red)
        let alert = NSAlert()
        alert.messageText = message
        alert.informativeText = detail
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window)
    }

    @objc private func openDownloads() {
        let url = URL(string: "https://tosklight.de/downloads/#homebrew")!
        if !NSWorkspace.shared.open(url) { showError("Could not open the downloads page.", detail: url.absoluteString) }
    }
}

do {
    let catalog = try ApplicationCatalog()
    if CommandLine.arguments.contains("--verify") {
        let records = catalog.products.map { product -> [String: String] in
            ["id": product.id, "name": product.name, "application": catalog.application(for: product)?.path ?? ""]
        }
        let data = try JSONSerialization.data(withJSONObject: records, options: [.prettyPrinted, .sortedKeys])
        FileHandle.standardOutput.write(data)
        exit(0)
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = LauncherDelegate(catalog: catalog)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
} catch {
    if CommandLine.arguments.contains("--verify") {
        FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
        exit(1)
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let alert = NSAlert()
    alert.messageText = "Could not start ToskLight Launcher."
    alert.informativeText = error.localizedDescription
    alert.runModal()
    exit(1)
}
