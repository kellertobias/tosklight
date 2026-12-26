#!/usr/bin/env node
// Run from outside the suite, as with a Dock, Start menu or desktop shortcut.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function suiteLayout(slug) {
	if (!["macos-arm64", "windows-amd64", "linux-amd64", "linux-arm64"].includes(slug))
		throw new Error("Unsupported platform " + slug);
	const asset = slug.replace("-", "_");
	const windows = slug === "windows-amd64";
	const mac = slug === "macos-arm64";
	const suffix = windows ? ".exe" : "";
	const component = (name) => "tosklight-" + name + "-" + asset + (mac ? ".app" : "");
	const desk = component("desk"), architect = component("architect"), media = component("media");
	const launcher = mac ? "ToskLight Launcher.app/Contents/MacOS/ToskLight Launcher" : "ToskLight Launcher" + suffix;
	const targets = mac
		? { control: desk, architect, pixel: media }
		: {
			control: desk + (windows ? "/ToskLight.exe" : "/light-desktop"),
			architect: architect + (windows ? "/ToskLight Architect.exe" : "/viz-editor"),
			pixel: media + "/" + (windows ? "ToskLight Pixel.exe" : media),
		};
	const executables = mac ? [
		desk + "/Contents/MacOS/light-desktop", architect + "/Contents/MacOS/ToskLight Architect",
		media + "/Contents/MacOS/ToskLight Pixel", "ToskLight Launcher.app/Contents/MacOS/tosklight-suite-update",
	] : [...Object.values(targets), ...(windows ? [media + "/media-server.exe"] : [])];
	for (const product of [desk, architect]) {
		for (const helper of ["light-headless", "viz-renderer"])
			executables.push(product + (mac ? "/Contents/MacOS/" : "/") + helper + suffix);
	}
	const resources = mac
		? ["products.json", "mark.png", "control.png", "architect.png", "pixel.png"]
			.map((name) => "ToskLight Launcher.app/Contents/Resources/" + name)
		: ["suite-version.txt", desk + "/portable.txt", architect + "/portable.txt", architect + "/demo-show/demo-show.show",
			architect + "/tosklight-patch-mcp.mjs"];
	return { launcher, targets, executables, resources, libraries: mac ? [] : [desk, architect] };
}

export function verifySuite(slug, directory, version, run = execFileSync) {
	const root = fs.realpathSync(directory);
	const { launcher, targets, executables, resources, libraries } = suiteLayout(slug);
	for (const relative of [launcher, ...executables, ...resources]) {
		const file = path.join(root, relative);
		const stat = fs.lstatSync(file);
		if (!stat.isFile() || !stat.size) throw new Error("Missing or empty suite component " + relative);
		if (!resources.includes(relative)) fs.accessSync(file, fs.constants.X_OK);
	}
	for (const product of libraries) {
		if (!fs.readdirSync(path.join(root, product, "fixture-library")).length)
			throw new Error("Empty fixture library for " + product);
	}
	const env = { ...process.env };
	delete env.TOSKLIGHT_LAUNCHER_APPLICATIONS_DIR;
	const records = JSON.parse(run(path.join(root, launcher), ["--verify"], { encoding: "utf8", timeout: 30000, env }));
	if (!Array.isArray(records) || records.length !== 3) throw new Error("Expected exactly three launcher entries");
	for (const [id, relative] of Object.entries(targets)) {
		const actual = records.find((row) => row.id === id)?.application;
		if (!actual || fs.realpathSync(actual) !== fs.realpathSync(path.join(root, relative)))
			throw new Error("Launcher did not resolve the downloaded " + id + " application");
	}
	if (slug === "macos-arm64") {
		for (const app of ["ToskLight Launcher.app", ...Object.values(targets)]) {
			const plist = path.join(root, app, "Contents/Info.plist");
			const installed = run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", plist], { encoding: "utf8" }).trim();
			if (installed !== version) throw new Error(app + " version " + installed + " does not match " + version);
		}
	} else {
		const installed = run(path.join(root, launcher), ["--launcher-version"], { encoding: "utf8", timeout: 30000 }).trim();
		if (installed !== version || fs.readFileSync(path.join(root, "suite-version.txt"), "utf8").trim() !== version)
			throw new Error("Launcher and suite must match release " + version);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [, , slug, directory, version] = process.argv;
	verifySuite(slug, directory, version);
	console.log("Verified bundled Launcher, Control, Architect and Pixel for", slug, version);
}
