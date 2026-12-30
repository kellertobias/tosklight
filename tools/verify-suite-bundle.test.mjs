import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { artifactPaths } from "./artifact-paths.mjs";
import { suiteLayout, verifySuite } from "./verify-suite-bundle.mjs";

for (const slug of ["windows-amd64", "linux-amd64", "linux-arm64", "macos-arm64"]) {
	test(slug + " rejects missing products, helpers and external installations", (t) => {
		fs.mkdirSync(artifactPaths.tmp, { recursive: true });
		const root = fs.realpathSync(fs.mkdtempSync(path.join(artifactPaths.tmp, "portable suite ")));
		t.after(() => fs.rmSync(root, { force: true, recursive: true }));
		const { launcher, targets, executables, resources, libraries } = suiteLayout(slug);
		function write(file) {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, file.endsWith("suite-version.txt") ? "1.15.0" : "fixture", { mode: 0o755 });
		}
		for (const relative of [launcher, ...executables, ...resources]) write(path.join(root, relative));
		const source = path.join(root, "reference");
		const asset = slug.replace("-", "_");
		const suffix = slug === "macos-arm64" ? ".app/Contents/Resources" : "";
		assert.deepEqual(libraries, [
			"tosklight-desk-" + asset + suffix,
			"tosklight-architect-" + asset + suffix,
			"tosklight-headless-" + asset,
		]);
		for (const name of ["lamp.toskfixture", "spot.toskfixture"]) {
			write(path.join(source, name));
			for (const product of libraries) write(path.join(root, product, "fixture-library", name));
		}
		const entries = Object.entries(targets).map(([id, relative]) => ({ id, application: path.join(root, relative) }));
		const verify = () => verifySuite(slug, root, "1.15.0", (file, args) => {
			if (file === "/usr/libexec/PlistBuddy") return "1.15.0";
			assert.equal(file, path.join(root, launcher));
			if (args[0] === "--launcher-version") return "1.15.0";
			assert.deepEqual(args, ["--verify"]);
			return JSON.stringify(entries);
		}, source);
		verify();
		for (const product of libraries) {
			const folder = path.join(root, product, "fixture-library");
			const file = path.join(folder, "lamp.toskfixture");
			fs.unlinkSync(file);
			assert.throws(verify, /Missing fixture package lamp\.toskfixture/u);
			fs.writeFileSync(file, "changed");
			assert.throws(verify, /Changed fixture package lamp\.toskfixture/u);
			write(file);
			const stale = path.join(folder, "stale.toskfixture");
			write(stale);
			assert.throws(verify, /Unexpected fixture package stale\.toskfixture/u);
			fs.unlinkSync(stale);
		}
		for (const relative of [launcher, ...executables, ...resources]) {
			const file = path.join(root, relative);
			fs.unlinkSync(file);
			assert.throws(verify, /ENOENT/u);
			write(file);
		}
		for (const row of entries) {
			const saved = row.application;
			row.application = root;
			assert.throws(verify, /did not resolve/u);
			row.application = saved;
		}
	});
}
