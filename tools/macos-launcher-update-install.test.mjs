import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { artifactPaths, repositoryRoot } from "./artifact-paths.mjs";

const products = [
	["Control", "de.tokenet.light"],
	["Architect", "de.tokenet.tosklight.visualizer"],
	["Pixel", "de.tokenet.tosklight.media"],
	["Launcher", "de.tokenet.tosklight.launcher"],
];

function checked(command, args) {
	const result = spawnSync(command, args, { encoding: "utf8", timeout: 120_000 });
	assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
	return result;
}

describe("the macOS launcher update installer", { skip: process.platform !== "darwin" }, () => {
	let root, installer, executable;
	before(() => {
		fs.mkdirSync(artifactPaths.tmp, { recursive: true });
		root = fs.realpathSync(fs.mkdtempSync(path.join(artifactPaths.tmp, "launcher-update-installer-")));
		installer = path.join(root, "InstallUpdate");
		const harness = path.join(root, "main.swift");
		fs.writeFileSync(harness, `import AppKit

let plan = try JSONDecoder().decode(SuiteInstall.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
let result: InstallResult
do {
    result = try plan.install { _ in }
} catch {
    result = InstallResult(success: false, message: error.localizedDescription, backups: [])
}
if CommandLine.arguments.contains("--deny-open") && result.success {
    plan.reopen(after: result, open: { url, configuration, completion in
        precondition(url.path == plan.launcherURL && configuration.createsNewApplicationInstance)
        precondition(configuration.promptsUserIfNeeded && !configuration.allowsRunningApplicationSubstitution)
        precondition(configuration.arguments == ["--update-result", plan.resultURL])
        for item in plan.items {
            let marker = item.destination + "/Contents/Resources/generation"
            let generation = try? String(contentsOfFile: marker, encoding: .utf8)
            precondition(generation == "new")
        }
        completion(nil, NSError(domain: NSCocoaErrorDomain, code: NSFileReadNoPermissionError))
    }, completion: { warning in
        precondition(warning?.contains(plan.launcherURL) == true)
        FileHandle.standardError.write(Data(warning!.utf8))
    })
}
FileHandle.standardOutput.write(try JSONEncoder().encode(result))
exit(result.success ? 0 : 1)
`);
		checked("xcrun", [
			"swiftc", "-swift-version", "5", "-framework", "AppKit",
			"-module-cache-path", path.join(root, "swift-modules"),
			harness,
			path.join(repositoryRoot, "apps/macos-launcher/InstallUpdate.swift"), "-o", installer,
		]);
		const source = path.join(root, "fixture.c");
		fs.writeFileSync(source, '#include <stdio.h>\nint main(void) { puts("new launcher"); return 0; }\n');
		executable = path.join(root, "fixture");
		checked("/usr/bin/clang", [source, "-o", executable]);
	});
	after(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });

	function app(directory, name, identifier, generation) {
		const bundle = path.join(directory, `${name}.app`);
		fs.mkdirSync(path.join(bundle, "Contents/MacOS"), { recursive: true });
		fs.mkdirSync(path.join(bundle, "Contents/Resources"), { recursive: true });
		fs.copyFileSync(executable, path.join(bundle, "Contents/MacOS/fixture"));
		fs.writeFileSync(path.join(bundle, "Contents/Resources/generation"), generation);
		fs.writeFileSync(path.join(bundle, "Contents/Info.plist"),
			`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${identifier}</string><key>CFBundleExecutable</key><string>fixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
		checked("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", bundle]);
		return bundle;
	}

	function fixture(t) {
		const directory = fs.mkdtempSync(path.join(root, "suite-"));
		t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
		const downloads = path.join(directory, "downloaded apps");
		const applications = path.join(directory, "Applications");
		const items = products.map(([name, bundleIdentifier]) => ({
			source: app(downloads, `${name} downloaded`, bundleIdentifier, "new"),
			destination: app(applications, `ToskLight ${name}`, bundleIdentifier, "old"),
			bundleIdentifier,
		}));
		const show = path.join(directory, "Show Data", "live.show");
		fs.mkdirSync(path.dirname(show));
		fs.writeFileSync(show, "operator show and settings remain untouched");
		return { directory, applications, items, show };
	}

	function install(suite, overrides = {}, selfUpdate = false) {
		const resultURL = path.join(suite.directory, "result.json");
		const manifest = {
			launcherURL: suite.items[3].destination, resultURL,
			items: suite.items, ...overrides,
		};
		const input = path.join(suite.directory, "manifest.json");
		fs.writeFileSync(input, JSON.stringify(manifest));
		const command = selfUpdate ? path.join(suite.items[3].destination, "Contents/MacOS/fixture") : installer;
		const process = spawnSync(command, selfUpdate ? [input, "--deny-open"] : [input], { encoding: "utf8", timeout: 45_000 });
		assert.equal(process.signal, null, process.error?.message || process.stderr);
		assert.ok(process.stdout, process.stderr);
		return { process, result: JSON.parse(process.stdout) };
	}

	function verifyGeneration(suite, expected) {
		for (const { destination } of suite.items) {
			assert.equal(fs.readFileSync(path.join(destination, "Contents/Resources/generation"), "utf8"), expected);
			checked("/usr/bin/codesign", ["--verify", "--deep", "--strict", destination]);
		}
		assert.equal(fs.readFileSync(suite.show, "utf8"), "operator show and settings remain untouched");
		assert.equal(fs.readdirSync(suite.applications).filter((name) => name.startsWith(".tosklight-")).length, 0);
	}

	test("replaces all four signed apps while preserving external shows and settings", (t) => {
		const suite = fixture(t);
		const { process, result } = install(suite);
		assert.equal(process.status, 0, result.message);
		assert.equal(result.success, true);
		assert.deepEqual(result.backups, []);
		verifyGeneration(suite, "new");
	});

	test("accepts local file URLs and installs an application missing from the destination", (t) => {
		const suite = fixture(t);
		fs.rmSync(suite.items[2].destination, { recursive: true });
		const items = suite.items.map((item) => ({
			...item, source: new URL(`file://${item.source}`).href,
			destination: new URL(`file://${item.destination}`).href,
		}));
		const { result } = install(suite, { items, launcherURL: items[3].destination });
		assert.equal(result.success, true, result.message);
		verifyGeneration(suite, "new");
	});

	test("rejects an incomplete four-product manifest before staging anything", (t) => {
		const suite = fixture(t);
		const { process, result } = install(suite, { items: suite.items.slice(0, 3) });
		assert.equal(process.status, 1);
		assert.equal(result.success, false);
		assert.match(result.message, /exactly one Control, Architect, Pixel, and Launcher/);
		verifyGeneration(suite, "old");
	});

	test("replaces the running launcher before a denied reopen and runs the new executable on manual launch", (t) => {
		const suite = fixture(t);
		const launcher = suite.items[3].destination;
		const binary = path.join(launcher, "Contents/MacOS/fixture");
		fs.unlinkSync(binary);
		fs.copyFileSync(installer, binary);
		checked("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", launcher]);
		const { process, result } = install(suite, {}, true);
		assert.equal(process.status, 0, result.message);
		assert.equal(result.success, true);
		assert.ok(process.stderr.includes("open " + launcher + " manually."), process.stderr);
		assert.deepEqual(JSON.parse(fs.readFileSync(path.join(suite.directory, "result.json"))), result);
		verifyGeneration(suite, "new");
		assert.equal(checked(binary, []).stdout.trim(), "new launcher");
	});

	test("rejects a source identity mismatch before changing installed applications", (t) => {
		const suite = fixture(t);
		checked("/usr/libexec/PlistBuddy", ["-c", "Set :CFBundleIdentifier com.example.unrelated", path.join(suite.items[2].source, "Contents/Info.plist")]);
		const { result } = install(suite);
		assert.equal(result.success, false);
		assert.match(result.message, /identity does not match/);
		verifyGeneration(suite, "old");
	});

	test("refuses to overwrite an installed app with another bundle identity", (t) => {
		const suite = fixture(t);
		const destination = suite.items[1].destination;
		fs.rmSync(destination, { recursive: true });
		app(suite.applications, "ToskLight Architect", "com.example.unrelated", "old");
		const { result } = install(suite);
		assert.equal(result.success, false);
		assert.match(result.message, /identity does not match/);
		verifyGeneration(suite, "old");
	});

	test("never writes an update result inside an application bundle", (t) => {
		const suite = fixture(t);
		const resultURL = path.join(suite.items[0].destination, "Contents/Resources/result.json");
		const { result } = install(suite, { resultURL });
		assert.equal(result.success, false);
		assert.match(result.message, /outside application bundles/);
		assert.equal(fs.existsSync(resultURL), false);
		verifyGeneration(suite, "old");
	});

	test("rejects a missing source and an invalid signature without changing installed apps", async (t) => {
		for (const failure of ["missing", "signature"]) {
			await t.test(failure, (t) => {
				const suite = fixture(t);
				if (failure === "missing") fs.rmSync(suite.items[2].source, { recursive: true });
				else fs.writeFileSync(path.join(suite.items[2].source, "Contents/Resources/generation"), "tampered");
				const { result } = install(suite);
				assert.equal(result.success, false);
				assert.match(result.message, failure === "missing" ? /missing an application/ : /codesign failed/);
				verifyGeneration(suite, "old");
			});
		}
	});

	test("refuses symlinks in a source bundle, destination, or destination parent", async (t) => {
		for (const position of ["source bundle", "destination", "destination parent"]) {
			await t.test(position, (t) => {
				const suite = fixture(t);
				let items = suite.items;
				if (position === "source bundle") {
					fs.symlinkSync("/usr/bin/true", path.join(items[1].source, "Contents/Resources/outside"));
				} else if (position === "destination") {
					const original = items[1].destination;
					const link = path.join(suite.directory, "Architect alias.app");
					fs.symlinkSync(original, link);
					items = items.map((item, index) => index === 1 ? { ...item, destination: link } : item);
				} else {
					const alias = path.join(suite.directory, "Applications alias");
					fs.symlinkSync(suite.applications, alias);
					items = items.map((item) => ({ ...item, destination: path.join(alias, path.basename(item.destination)) }));
				}
				const { result } = install(suite, { items, launcherURL: items[3].destination });
				assert.equal(result.success, false);
				assert.match(result.message, /Symbolic links/);
				verifyGeneration(suite, "old");
			});
		}
	});

	test("reports a nonwritable Applications folder before changing any applications", (t) => {
		const suite = fixture(t);
		fs.chmodSync(suite.applications, 0o555);
		try {
			const { result } = install(suite);
			assert.equal(result.success, false);
			assert.match(result.message, /writable Applications folder.*Homebrew/);
			verifyGeneration(suite, "old");
		} finally { fs.chmodSync(suite.applications, 0o755); }
	});

	test("rolls back earlier replacements when a later application cannot be moved", (t) => {
		const suite = fixture(t);
		const locked = suite.items[1].destination;
		checked("/usr/bin/chflags", ["uchg", locked]);
		try {
			const { process, result } = install(suite);
			assert.equal(process.status, 1);
			assert.equal(result.success, false);
			assert.match(result.message, /All replaced applications were restored/);
			assert.deepEqual(result.backups, []);
			verifyGeneration(suite, "old");
		} finally { checked("/usr/bin/chflags", ["nouchg", locked]); }
	});
});
