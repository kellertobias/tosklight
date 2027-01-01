import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { JSDOM } from "jsdom";
import sharp from "sharp";
import { artifactPaths, repositoryRoot } from "./artifact-paths.mjs";

test("the published download picker offers a complete suite for every desktop platform", async (t) => {
	fs.mkdirSync(artifactPaths.tmp, { recursive: true });
	const root = fs.mkdtempSync(path.join(artifactPaths.tmp, "suite-downloads-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const captures = path.join(root, "captures");
	const template = path.join(root, "index.html");
	const sources = path.join(repositoryRoot, "docs");
	fs.copyFileSync(path.join(sources, "site/index.html"), template);
	const manifest = JSON.parse(fs.readFileSync(path.join(sources, "marketing/screenshot-manifest.json")));
	const png = await sharp({ create: { width: 16, height: 9, channels: 3, background: "#07090c" } }).png().toBuffer();
	for (const { file } of manifest.entries) {
		const destination = path.join(captures, file);
		fs.mkdirSync(path.dirname(destination), { recursive: true });
		fs.writeFileSync(destination, png);
	}
	execFileSync(process.execPath, [path.join(repositoryRoot, "tools/render-landing-page.mjs"), template], {
		env: { ...process.env, LIGHT_RELEASE_VERSION: "1.23.4", LIGHT_MARKETING_SCREENSHOTS_DIR: captures, LIGHT_REQUIRE_DEMO_VIDEO: "0" },
	});
	const page = fs.readFileSync(path.join(root, "downloads/index.html"), "utf8");
	const script = fs.readFileSync(path.join(sources, "site/site.js"), "utf8");
	const platforms = [
		["MacIntel", "macOS", "macos_arm64", "macos"],
		["Win32", "Windows", "windows_amd64", "windows"],
		["Linux x86_64", "Linux", "linux_amd64", "linux"],
		["Linux aarch64", "Linux", "linux_arm64", "raspberry-pi"],
	];
	for (const [platform, userAgent, id] of [
		["Linux aarch64", "Mozilla/5.0 (Linux; Android 15)", "android"],
		["iPhone", "Mozilla/5.0 (iPhone)", "iphone"],
	]) {
		const { window } = new JSDOM(page, { runScripts: "outside-only" });
		t.after(() => window.close());
		Object.defineProperties(window.navigator, { platform: { value: platform }, userAgent: { value: userAgent } });
		window.eval(script);
		assert.equal(window.document.querySelector("#downloads").firstElementChild.id, id);
	}
	for (const [platform, os, expected] of platforms) {
		const { window } = new JSDOM(page, { runScripts: "outside-only" });
		t.after(() => window.close());
		Object.defineProperties(window.navigator, {
			platform: { value: platform },
			userAgentData: { value: { platform: os } },
		});
		window.eval(script);
		const select = window.document.querySelector("#platform-select");
		const download = window.document.querySelector("#platform-download");
		const note = window.document.querySelector("#platform-note");
		const url = (slug) => "https://github.com/kellertobias/tosklight/releases/download/v1.23.4/tosklight-bundle-" + slug + ".zip";
		assert.equal(download.href, url(expected));
		assert.match(window.document.querySelector(".platform-suite").textContent, /Launcher.*Control.*Architect.*Pixel/u);
		assert.match(window.document.querySelector("#homebrew").textContent, /ToskLight Launcher/u);
		const android = window.document.querySelector("#android");
		assert.equal(android.querySelector("a[download]").href,
			"https://github.com/kellertobias/tosklight/releases/download/v1.23.4/tosklight-remote-android.apk");
		assert.match(android.textContent, /Android 10.*Connect Remote.*Pair Remote/su);
		const remote = window.document.querySelector("#iphone");
		assert.equal(remote.querySelector("a[download]").href,
			"https://github.com/kellertobias/tosklight/releases/download/v1.23.4/tosklight-remote-iphone-xcode.zip");
		assert.match(remote.textContent, /Xcode.*Apple development team.*Pair Remote/su);
		for (const [, , slug, id] of platforms) {
			select.value = id;
			select.dispatchEvent(new window.Event("change"));
			assert.equal(download.href, url(slug));
			assert.match(note.textContent, /ToskLight Launcher/u);
		}
	}
});
