import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { artifactPaths, repositoryRoot } from "./artifact-paths.mjs";

describe("macOS suite launcher", { skip: process.platform !== "darwin" }, () => {
	let root;
	let app;
	let executable;
	before(() => {
		fs.mkdirSync(artifactPaths.tmp, { recursive: true });
		root = fs.mkdtempSync(path.join(artifactPaths.tmp, "launcher-tests-"));
		const built = spawnSync("bash", [path.join(repositoryRoot, "tools/bundle-launcher-macos.sh"), root, "1.8.0"], {
			encoding: "utf8", timeout: 120_000,
		});
		assert.equal(built.status, 0, built.stderr || built.stdout);
		app = path.join(root, "ToskLight Launcher.app");
		executable = path.join(app, "Contents/MacOS/ToskLight Launcher");
	});
	after(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });
	function fixture(folder, name, identifier) {
		const bundle = path.join(folder, name);
		fs.mkdirSync(path.join(bundle, "Contents"), { recursive: true });
		fs.writeFileSync(path.join(bundle, "Contents/Info.plist"),
			`<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${identifier}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
		return bundle;
	}
	function verify(directory, binary = executable) {
		const env = { ...process.env };
		delete env.TOSKLIGHT_LAUNCHER_APPLICATIONS_DIR;
		if (directory) env.TOSKLIGHT_LAUNCHER_APPLICATIONS_DIR = directory;
		const result = spawnSync(binary, ["--verify"], { encoding: "utf8", env, timeout: 10_000 });
		assert.equal(result.status, 0, result.stderr);
		return JSON.parse(result.stdout);
	}
	test("resolves renamed download, Homebrew and source apps by bundle identity", () => {
		const folder = path.join(root, "Renamed suite");
		const expected = {
			control: fixture(folder, "tosklight-desk-macos_arm64.app", "de.tokenet.light"),
			architect: fixture(folder, "Venue Planner.app", "de.tokenet.tosklight.visualizer"),
			pixel: fixture(folder, "ToskLight Pixel.app", "de.tokenet.tosklight.media"),
		};
		fixture(folder, "ToskLight Control.app", "com.example.unrelated");
		assert.deepEqual(Object.fromEntries(verify(folder).map(({ id, application }) => [id, application])), expected);
	});
	test("an explicit suite directory never substitutes applications from the user's installation", () => {
		const folder = path.join(root, "Missing apps");
		fs.mkdirSync(folder);
		fixture(folder, "ToskLight Architect.app", "com.example.unrelated");
		assert.ok(verify(folder).every((entry) => entry.application === ""));
	});
	test("prefers the launcher sibling over other installed copies", () => {
		const folder = path.join(root, "Sibling suite");
		fs.mkdirSync(folder);
		const copied = path.join(folder, "ToskLight Launcher.app");
		fs.cpSync(app, copied, { recursive: true });
		const expected = fixture(folder, "Matching Architect.app", "de.tokenet.tosklight.visualizer");
		assert.equal(verify(undefined, path.join(copied, "Contents/MacOS/ToskLight Launcher"))
			.find((entry) => entry.id === "architect").application, expected);
	});
	test("ignores retained update backups and staging bundles", () => {
		const folder = path.join(root, "Retained update backups");
		const expected = fixture(folder, "ToskLight Control.app", "de.tokenet.light");
		fixture(folder, ".tosklight-backup-old-Control.app", "de.tokenet.light");
		fixture(folder, ".tosklight-update-pending.app", "de.tokenet.light");
		assert.equal(verify(folder).find((entry) => entry.id === "control").application, expected);
	});
	test("matches Control's theme and includes the approved application mark", () => {
		const css = fs.readFileSync(path.join(repositoryRoot, "apps/light-desktop/src/styles/foundation.css"), "utf8");
		const theme = fs.readFileSync(path.join(repositoryRoot, "apps/macos-launcher/DeskTheme.swift"), "utf8");
		for (const name of ["bg", "panel", "panel2", "line2", "text", "muted", "cyan", "green", "amber", "red"]) {
			const hex = css.match(new RegExp("--" + name + ": #([a-f0-9]{6})"))?.[1];
			assert.ok(hex && theme.includes("let " + name + " = color(0x" + hex + ")"), name);
		}
		assert.deepEqual(fs.readFileSync(path.join(app, "Contents/Resources/mark.png")),
			fs.readFileSync(path.join(repositoryRoot, "assets/branding/tosklight-mark-shadow.png")));
	});
	test("keeps all three launch targets aligned and usable throughout update and error states", () => {
		const source = path.join(root, "main.swift");
		const harness = path.join(root, "launcher-layout");
		fs.writeFileSync(source, `
import AppKit

let application = NSApplication.shared
application.setActivationPolicy(.prohibited)
let bundle = Bundle(path: CommandLine.arguments[1])!
let manifest = try Data(contentsOf: bundle.url(forResource: "products", withExtension: "json")!)
let products = try JSONDecoder().decode([Product].self, from: manifest)
let view = LauncherView(products: products, bundle: bundle)
let window = NSWindow(contentRect: view.bounds, styleMask: [.titled, .closable], backing: .buffered, defer: false)
Desk.style(window)
window.contentView = view
precondition(window.appearance?.name == .darkAqua)
precondition(view.tiles.count == 3)
final class Clicks: NSObject {
    var tags = [Int]()
    @objc func open(_ sender: NSButton) { tags.append(sender.tag) }
}
let clicks = Clicks()
func checkButton(_ button: NSButton) -> NSRect {
    let frame = view.convert(button.bounds, from: button)
    precondition(view.bounds.contains(frame) && frame.height >= 28 && frame.width > 40)
    precondition(view.hitTest(NSPoint(x: frame.midX, y: frame.midY)) === button)
    return frame
}
func layout() -> [NSRect] {
    window.layoutIfNeeded()
    view.layoutSubtreeIfNeeded()
    let areas = view.tiles.map { checkButton($0.open) }
    for (a, b) in zip(areas, areas.dropFirst()) {
        precondition(a.maxX < b.minX && a.minY == b.minY && abs(a.width - b.width) <= 1)
    }
    for button in [view.check, view.update, view.log, view.downloads, view.cancel] where !button.isHidden {
        _ = checkButton(button)
    }
    let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
    view.cacheDisplay(in: view.bounds, to: bitmap)
    return areas
}
let initial = layout()
for (i, tile) in view.tiles.enumerated() {
    precondition(tile.open.image != nil && tile.open.accessibilityLabel() == products[i].name)
    tile.open.target = clicks
    tile.open.action = #selector(Clicks.open(_:))
    tile.open.performClick(nil)
    tile.show(installed: i == 0 ? nil : "1.8.0", present: i != 0, latest: "1.8.0", checking: false, busy: false)
    precondition(tile.update.isHidden == (i != 0))
}
precondition(clicks.tags == [0, 1, 2])
precondition(layout() == initial)
_ = checkButton(view.tiles[0].update)
view.progress.isHidden = false
view.cancel.isHidden = false
for tile in view.tiles {
    tile.show(installed: "1.8.0", present: true, latest: "1.10.0", checking: false, busy: true)
    precondition(!tile.update.isEnabled)
}
precondition(layout() == initial)
view.progress.isHidden = true
view.cancel.isHidden = true
view.setStatus(String(repeating: "Release information unavailable. ", count: 12))
for tile in view.tiles {
    tile.show(installed: "1.8.0", present: true, latest: nil, checking: false, busy: false)
    precondition(tile.update.isHidden)
}
precondition(layout() == initial)
`);
		const compiled = spawnSync("xcrun", ["swiftc", "-swift-version", "5", "-module-cache-path",
			path.join(artifactPaths.root, "cache/swift-modules"), "-framework", "AppKit",
			path.join(repositoryRoot, "apps/macos-launcher/DeskTheme.swift"),
			path.join(repositoryRoot, "apps/macos-launcher/LauncherView.swift"), source, "-o", harness],
		{ encoding: "utf8", timeout: 120_000 });
		assert.equal(compiled.status, 0, compiled.stderr);
		const result = spawnSync(harness, [app], { encoding: "utf8", timeout: 20_000 });
		assert.equal(result.status, 0, result.stderr);
		assert.doesNotMatch(result.stderr, /Unable to simultaneously satisfy constraints/iu);
	});
	test("has its own signed application identity and regular Dock behavior", () => {
		const plist = path.join(app, "Contents/Info.plist");
		const read = (key) => spawnSync("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, plist], { encoding: "utf8" });
		assert.equal(read("CFBundleIdentifier").stdout.trim(), "de.tokenet.tosklight.launcher");
		assert.equal(read("CFBundleShortVersionString").stdout.trim(), "1.8.0");
		assert.notEqual(read("LSUIElement").stdout.trim(), "true");
		const signed = spawnSync("codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf8" });
		assert.equal(signed.status, 0, signed.stderr);
	});
});
