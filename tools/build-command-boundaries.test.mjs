import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { artifactPaths } from "./artifact-paths.mjs";
import "./stage-architect-resources.test.mjs";
import "./release-help-assets.test.mjs";

const repositoryRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const read = (relativePath) =>
	fs.readFileSync(path.join(repositoryRoot, relativePath), "utf8");

function shellFunction(source, name, nextName) {
	const start = source.indexOf(`${name}() {`);
	const end = source.indexOf(`\n${nextName}() {`, start);
	assert.notEqual(start, -1, `${name} should exist`);
	assert.notEqual(end, -1, `${nextName} should follow ${name}`);
	return source.slice(start, end);
}

test("open launches the existing main desktop build without rebuilding", () => {
	const buildScript = read("tools/build.sh");
	const openFunction = shellFunction(
		buildScript,
		"open_debug_app",
		"build_debug_and_open",
	);

	assert.match(openFunction, /require_built_app/u);
	assert.match(openFunction, /require_built_file/u);
	assert.match(openFunction, /npm run build:open/u);
	assert.match(openFunction, /already answering/u);
	assert.doesNotMatch(
		openFunction,
		/cargo build|ensure-control-frontend|build_debug_app_bundle|stop_running/u,
	);
});

test("build:open preserves the focused main desktop rebuild", () => {
	const buildScript = read("tools/build.sh");
	const openFunction = shellFunction(
		buildScript,
		"build_debug_and_open",
		"open_hardware_controls",
	);
	const appBuildFunction = shellFunction(
		buildScript,
		"build_debug_app_bundle",
		"archive_release_locked",
	);

	assert.match(openFunction, /ensure-workspace-dependencies\.mjs/u);
	assert.match(openFunction, /ensure-control-frontend\.mjs/u);
	assert.match(openFunction, /stop_running/u);
	assert.match(openFunction, /npm run build:open/u);
	assert.match(
		openFunction,
		/seal-macos-app\.sh[^\n]*debug\/bundle\/macos\/ToskLight\.app/u,
	);
	assert.doesNotMatch(openFunction, /npm ci|build_icon_contact_sheets/u);
	assert.match(appBuildFunction, /light-headless/u);
	assert.match(appBuildFunction, /CONTROL_TAURI_CONFIG/u);
	assert.doesNotMatch(appBuildFunction, /HARDWARE_DIR|HARDWARE_TAURI_CONFIG/u);
});

test("package scripts split launch-only and build-and-open commands", () => {
	const scripts = JSON.parse(read("package.json")).scripts;

	assert.equal(scripts.open, "bash tools/build.sh open");
	assert.equal(scripts["build:open"], "bash tools/build.sh build-open");
	for (const [app, directName] of [
		["hardware-controls", "hardware-controls"],
		["media", "media"],
		["viz", "viz"],
		["viz-editor", "viz-editor"],
	]) {
		assert.equal(
			scripts[`open:${app}`],
			`bash tools/build.sh open-${directName}`,
		);
		assert.equal(
			scripts[`build:${app}:open`],
			`bash tools/build.sh build-${directName}-open`,
		);
	}
});

test("secondary app open functions only consume existing artifacts", () => {
	const buildScript = read("tools/build.sh");
	for (const [openName, nextName, buildCommand] of [
		[
			"open_hardware_controls",
			"build_hardware_controls_and_open",
			"npm run build:hardware-controls:open",
		],
		[
			"open_viz_editor",
			"build_viz_editor_and_open",
			"npm run build:viz-editor:open",
		],
		["open_media", "build_media_and_open", "npm run build:media:open"],
	]) {
		const openFunction = shellFunction(buildScript, openName, nextName);
		assert.match(openFunction, /require_built_(?:file|app)/u);
		assert.ok(openFunction.includes(buildCommand));
		assert.doesNotMatch(openFunction, /cargo build|npm run tauri:build/u);
	}
});

test("local Viz builds stage the Desk's canonical demo instead of generating another rig", () => {
	const buildScript = read("tools/build.sh");
	const demoFunction = shellFunction(
		buildScript,
		"build_demo_show",
		"capture_demo",
	);
	assert.match(demoFunction, /assets\/demo\.show/u);
	assert.match(demoFunction, /LIGHT_DEMO_SHOW_DIR\/demo-show\.show/u);
	assert.doesNotMatch(demoFunction, /viz-demo|viz-demo-show|cargo build/u);
});

test("repository Tauri overlays disable a duplicate frontend build", () => {
	const configWriter = read("tools/write-tauri-artifact-config.mjs");
	assert.match(configWriter, /beforeBuildCommand: ""/u);
	assert.match(configWriter, /externalBin/u);
	assert.match(configWriter, /light-headless/u);
	assert.match(configWriter, /viz-renderer/u);
});

test("the control Tauri overlay resolves both target-specific sidecars", () => {
	const temporaryParent = path.join(repositoryRoot, ".artifacts", "tmp");
	fs.mkdirSync(temporaryParent, { recursive: true });
	const temporary = fs.mkdtempSync(
		path.join(temporaryParent, "tauri-sidecar-contract."),
	);
	try {
		const target = "aarch64-apple-darwin";
		for (const binary of ["light-headless", "viz-renderer"]) {
			fs.writeFileSync(path.join(temporary, `${binary}-${target}`), binary);
		}
		const output = path.join(temporary, "control.json");
		execFileSync(
			process.execPath,
			[
				path.join(repositoryRoot, "tools/write-tauri-artifact-config.mjs"),
				"control",
				output,
			],
			{
				env: {
					...process.env,
					LIGHT_DESKTOP_SIDECAR_DIR: temporary,
					LIGHT_DESKTOP_SIDECAR_TARGET: target,
				},
			},
		);
		const config = JSON.parse(fs.readFileSync(output, "utf8"));
		assert.deepEqual(config.bundle.externalBin, [
			path.join(temporary, "light-headless"),
			path.join(temporary, "viz-renderer"),
		]);
	} finally {
		fs.rmSync(temporary, { recursive: true, force: true });
	}
});

test("every Tauri overlay names a frontend Tauri can embed", () => {
	const temporaryParent = path.join(repositoryRoot, ".artifacts", "tmp");
	fs.mkdirSync(temporaryParent, { recursive: true });
	const temporary = fs.mkdtempSync(
		path.join(temporaryParent, "tauri-frontend-contract."),
	);
	try {
		for (const application of ["control", "hardware", "viz-editor"]) {
			const output = path.join(temporary, `${application}.json`);
			execFileSync(process.execPath, [
				path.join(repositoryRoot, "tools/write-tauri-artifact-config.mjs"),
				application,
				output,
			]);
			const { frontendDist } = JSON.parse(
				fs.readFileSync(output, "utf8"),
			).build;
			// An absolute Windows path is a URL — `D:\...` parses as the `d:` scheme — so Tauri
			// embeds nothing and the packaged window opens white on Windows alone.
			assert.doesNotMatch(
				frontendDist,
				/^(?:[A-Za-z]:|\/|[A-Za-z][A-Za-z\d+.-]*:)/u,
				`${application} must name its frontend relative to its crate`,
			);
			assert.doesNotMatch(frontendDist, /\\/u);
		}
	} finally {
		fs.rmSync(temporary, { recursive: true, force: true });
	}
});

test("the Architect Tauri overlay follows a custom artifact root for its MCP bridge", () => {
	const temporaryParent = path.join(repositoryRoot, ".artifacts", "tmp");
	fs.mkdirSync(temporaryParent, { recursive: true });
	const temporary = fs.mkdtempSync(
		path.join(temporaryParent, "tauri-architect-mcp-contract."),
	);
	try {
		const artifactRoot = path.join(temporary, "artifacts");
		const output = path.join(temporary, "viz-editor.json");
		execFileSync(
			process.execPath,
			[
				path.join(repositoryRoot, "tools/write-tauri-artifact-config.mjs"),
				"viz-editor",
				output,
			],
			{ env: { ...process.env, LIGHT_ARTIFACTS_DIR: artifactRoot } },
		);
		const resources = JSON.parse(fs.readFileSync(output, "utf8")).bundle
			.resources;
		assert.equal(
			resources[
				path.join(artifactRoot, "build", "patch-mcp", "tosklight-patch-mcp.mjs")
			],
			"tosklight-patch-mcp.mjs",
		);
	} finally {
		fs.rmSync(temporary, { recursive: true, force: true });
	}
});

test("release Desk bundles both supervised helpers before packaging", () => {
	const workflow = read(".github/workflows/release.yml");
	const sidecarBuild = workflow.indexOf(
		"- name: Build the Desk server, Stage renderer, and Media Server",
	);
	const sidecars = workflow.indexOf(
		"- name: Stage the Desk server and Stage renderer sidecars",
	);
	const desktop = workflow.indexOf(
		"- name: Build the ToskLight desktop application",
	);
	assert.ok(sidecarBuild >= 0 && sidecarBuild < sidecars);
	assert.match(
		workflow.slice(sidecarBuild, sidecars),
		/-p light-headless --bin light-headless[\s\S]*-p viz-renderer --bin viz-renderer/u,
	);
	assert.ok(sidecars < desktop);
	assert.match(workflow.slice(sidecars, desktop), /light-headless/u);
	assert.match(workflow.slice(sidecars, desktop), /viz-renderer/u);
	const smoke = read("tools/ci-smoke-built-desktop.mjs");
	assert.match(smoke, /light-headless/u);
	assert.match(smoke, /viz-renderer/u);
	assert.match(smoke, /api\/v2\/readiness/u);
	assert.match(smoke, /bundle\/appimage/u);
	assert.match(smoke, /APPIMAGE_EXTRACT_AND_RUN/u);
	assert.match(smoke, /Bundled Light server log/u);
});

test("release launch-smokes the Viz Editor and Media Server", () => {
	const workflow = read(".github/workflows/release.yml");
	const mediaSmoke = read("tools/ci-smoke-media-server.mjs");
	assert.match(workflow, /Smoke-test the built Media Server startup/u);
	assert.match(workflow, /node tools\/ci-smoke-media-server\.mjs/u);
	assert.match(mediaSmoke, /api\/v2\/health/u);
	assert.match(mediaSmoke, /health\.outputs > 0/u);
	assert.match(mediaSmoke, /interfaceResponse\.ok/u);
	assert.match(workflow, /Smoke-test the ToskLight Viz Editor application/u);
	assert.match(workflow, /viz-editor\$suffix/u);
	assert.match(workflow, /xvfb-run -a "\$binary" --verify/u);
});

test("native Timecode audio stays out of the ARM headless build", () => {
	const workflow = read(".github/workflows/release.yml");
	const appManifest = read("apps/light-headless/Cargo.toml");
	const runtimeManifest = read("crates/light/adapters/headless/Cargo.toml");
	const armStart = workflow.indexOf("label: Linux (ARM64 / Raspberry Pi)");
	const windowsStart = workflow.indexOf("label: Windows (x86_64)", armStart);

	assert.ok(armStart >= 0 && windowsStart > armStart);
	assert.match(
		workflow.slice(armStart, windowsStart),
		/--no-default-features/u,
	);
	assert.match(
		workflow,
		/Install Linux desktop and server dependencies[\s\S]*?libwebkit2gtk-4\.1-dev[\s\S]*?libudev-dev/u,
	);
	assert.match(appManifest, /default = \["native-audio-output"\]/u);
	assert.match(
		appManifest,
		/native-audio-output = \["light-headless-runtime\/native-audio-output"\]/u,
	);
	assert.match(
		runtimeManifest,
		/native-audio-output = \["dep:cpal", "dep:crossbeam-queue"\]/u,
	);
	assert.match(runtimeManifest, /cpal = \{[^\n]*optional = true[^\n]*\}/u);
	assert.match(
		runtimeManifest,
		/crossbeam-queue = \{[^\n]*optional = true[^\n]*\}/u,
	);
});

test("macOS release apps are sealed only after their final helpers and resources", () => {
	const buildScript = read("tools/build.sh");
	const workflow = read(".github/workflows/release.yml");
	const assembler = read("tools/assemble-release-bundle.sh");
	const sealer = read("tools/seal-macos-app.sh");
	const desktopBuild = workflow.indexOf(
		"- name: Build the ToskLight desktop application",
	);
	const desktopSeal = workflow.indexOf(
		"- name: Seal the completed macOS Desk bundle",
	);
	const desktopSmoke = workflow.indexOf(
		"- name: Smoke-test the built desktop application",
	);

	assert.ok(desktopBuild >= 0 && desktopBuild < desktopSeal);
	assert.ok(desktopSeal < desktopSmoke);
	assert.match(sealer, /codesign --verify --deep --strict/u);
	assert.match(workflow, /ToskLight Architect\.app[\s\S]*seal-macos-app\.sh/u);
	// The editor's own executable is kept aside and handed back to the bundler, so the assembled
	// product opens the Rig Editor rather than the renderer. Tauri names that executable after the
	// Cargo package, so it is viz-editor inside a bundle called "ToskLight Architect.app" - the
	// product name renames the bundle, never the binary.
	assert.match(
		workflow,
		/editor_app="\$bundle\/macos\/ToskLight Architect\.app"[\s\S]*MacOS\/viz-editor" "\$accessory\/viz-editor"[\s\S]*bundle-visualizer-macos\.sh[\s\S]*seal-macos-app\.sh/u,
	);
	assert.match(workflow, /bundle-media-macos\.sh[\s\S]*seal-macos-app\.sh/u);
	const localMediaBuild = shellFunction(
		buildScript,
		"build_media",
		"media_data_dir",
	);
	assert.match(
		localMediaBuild,
		/bundle-media-macos\.sh[\s\S]*seal-macos-app\.sh[\s\S]*ToskLight Pixel\.app/u,
	);
	assert.doesNotMatch(localMediaBuild, /ToskLight Media\.app/u);
	// The local Architect bundle is sealed like the release one, so a development build opens
	// instead of being reported as damaged.
	assert.match(
		shellFunction(buildScript, "build_visualizer", "visualizer_executable"),
		/bundle-visualizer-macos\.sh[\s\S]*seal-macos-app\.sh[\s\S]*ToskLight Architect\.app/u,
	);
	assert.match(
		read("tools/bundle-media-macos.sh"),
		/PRODUCT_NAME="ToskLight Pixel"[\s\S]*LEGACY_APP="\$OUTPUT_DIR\/ToskLight Media\.app"[\s\S]*rm -rf -- "\$APP" "\$LEGACY_APP"/u,
	);
	assert.match(assembler, /codesign --verify --deep --strict/u);
	assert.match(assembler, /macos-first-start\.txt/u);
	assert.match(assembler, /sign-macos-apps-locally\.sh/u);
});

test("the Viz release builds only the bundle format its staging step consumes", () => {
	const workflow = read(".github/workflows/release.yml");
	const frontends =
		/^ {2}frontends:\n([\s\S]*?)(?=^ {2}[\w-]+:\n)/mu.exec(workflow)?.[1] ?? "";
	const buildStart = workflow.indexOf(
		"- name: Build the ToskLight Viz Editor application",
	);
	const stageStart = workflow.indexOf(
		"- name: Stage the Viz release artifacts",
		buildStart,
	);
	assert.notEqual(buildStart, -1, "the Viz release build should exist");
	assert.match(frontends, /npm run --prefix apps\/viz-editor build/u);
	assert.match(frontends, /name: shared-frontends-\$\{\{ github\.sha \}\}/u);
	assert.doesNotMatch(
		workflow.slice(buildStart, stageStart),
		/npm run --prefix apps\/viz-editor build/u,
	);
	assert.notEqual(
		stageStart,
		-1,
		"Viz artifact staging should follow its build",
	);
	const buildStep = workflow.slice(buildStart, stageStart);

	assert.match(buildStep, /bundle_args=\(--no-bundle\)/u);
	assert.match(buildStep, /macOS\) bundle_args=\(--bundles app\)/u);
	assert.doesNotMatch(buildStep, /Windows\) bundle_args=\(--bundles nsis\)/u);
	assert.doesNotMatch(buildStep, /--bundles all/u);
});

test("the Architect release keeps one product identity and literal accessory names", () => {
	const workflow = read(".github/workflows/release.yml");
	const assembler = read("tools/assemble-release-bundle.sh");
	const config = read("apps/viz-editor/src-tauri/tauri.conf.json");
	const bundler = read("tools/bundle-visualizer-macos.sh");

	assert.match(config, /"productName": "ToskLight Architect"/u);
	assert.match(config, /"title": "ToskLight Architect"/u);
	assert.match(config, /"identifier": "de\.tokenet\.tosklight\.visualizer"/u);
	assert.match(config, /"icons\/icon\.icns"/u);
	assert.match(bundler, /PRODUCT_NAME="ToskLight Architect"/u);
	assert.match(bundler, /IDENTIFIER="de\.tokenet\.tosklight\.visualizer"/u);
	assert.match(bundler, /apps\/viz-editor\/src-tauri\/icons\/icon\.icns/u);
	assert.doesNotMatch(workflow, /tosklight-viz-\$version-windows-amd64-setup/u);
	assert.match(assembler, /ToskLight Architect\.exe/u);
	assert.match(
		assembler,
		/mv "\$previz\/viz-editor\.exe" "\$previz\/ToskLight Architect\.exe"/u,
	);
	assert.doesNotMatch(
		assembler,
		/mv "\$previz\/viz-renderer\.exe"/u,
		"the renderer remains the Architect's helper executable",
	);
	assert.match(assembler, /tosklight-architect-\$asset_slug\.app/u);
	assert.match(workflow, /tosklight-architect-\$version-macos-arm64\.zip/u);
});

test("the Windows Pixel release is a branded launcher installer", () => {
	const workflow = read(".github/workflows/release.yml");
	const assembler = read("tools/assemble-release-bundle.sh");
	const launcher = read("apps/pixel-launcher/src/main.rs");
	const launcherBuild = read("apps/pixel-launcher/build.rs");
	const installer = read("tools/windows/pixel-installer.nsi");

	assert.match(workflow, /-p pixel-launcher --bin pixel-launcher/u);
	assert.match(workflow, /ToskLight Pixel\.exe/u);
	assert.match(workflow, /pixel-installer\.nsi/u);
	assert.match(
		workflow,
		/MSYS2_ARG_CONV_EXCL='\*' "\$makensis"/u,
		"Git Bash must not rewrite NSIS /D preprocessor arguments as POSIX paths",
	);
	assert.equal(
		(workflow.match(/cygpath -aw/g) ?? []).length,
		3,
		"NSIS input, output, and icon paths must be absolute Windows paths",
	);
	assert.doesNotMatch(
		workflow,
		/7z a -tzip[\s\\]*\n[\s\S]{0,120}tosklight-media-\$version-\$SLUG\.zip/u,
	);
	assert.match(
		assembler,
		/tosklight-media-\$VERSION-windows-amd64-setup\.exe/u,
	);
	assert.doesNotMatch(assembler, /mv "\$media\/media-server\.exe"/u);
	assert.match(launcher, /windows_subsystem = "windows"/u);
	assert.match(launcher, /CREATE_NO_WINDOW/u);
	assert.match(launcher, /\/api\/v2\/health/u);
	assert.match(launcher, /wait_for_health\(port, launched\.as_mut\(\)\)\?/u);
	assert.doesNotMatch(
		launcher,
		/FileProtocolHandler|Command::new\("(?:rundll32|cmd|explorer)(?:\.exe)?"\)/u,
		"Pixel starts its server without opening a browser; the standby picture supplies the administration address",
	);
	assert.match(launcherBuild, /ToskLight Pixel\.png/u);
	assert.match(launcherBuild, /FileVersion/u);
	assert.match(installer, /Icon "\$\{ICON_FILE\}"/u);
	assert.match(
		installer,
		/File "\/oname=ToskLight Pixel\.exe" "\$\{SOURCE_DIR\}\\ToskLight Pixel\.exe"/u,
		"NSIS requires the entire /oname parameter to be quoted when it contains spaces",
	);
	assert.match(installer, /CreateShortcut "\$DESKTOP\\ToskLight Pixel\.lnk"/u);
});

test("Windows ships a portable desk folder built against the static C runtime", () => {
	const workflow = read(".github/workflows/release.yml");
	const assembler = read("tools/assemble-release-bundle.sh");

	assert.match(
		workflow,
		/CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS: -C target-feature=\+crt-static/u,
	);
	assert.match(
		workflow,
		/cp "\$release\/light-desktop\.exe" "\$portable\/ToskLight\.exe"[\s\S]*?light-headless\.exe[\s\S]*?viz-renderer\.exe[\s\S]*?fixture-library[\s\S]*?portable\.txt[\s\S]*?tosklight-desk-portable-\$version-windows-amd64\.zip/u,
	);
	assert.match(
		assembler,
		/tosklight-desk-portable-\$VERSION-windows-amd64\.zip[\s\S]*?tosklight-desk-\$asset_slug"/u,
	);
	assert.match(
		assembler,
		/tosklight-desk-\$asset_slug-setup\.exe/u,
		"the portable folder is an addition; the installer stays",
	);
	assert.match(assembler, /windows-first-start\.txt/u);
	assert.match(assembler, /linux-first-start\.txt/u);
	assert.match(
		read("docs/release/linux-first-start.txt"),
		/APPIMAGE_EXTRACT_AND_RUN=1/u,
	);
	assert.match(
		assembler,
		/tosklight-desk-\$asset_slug\.deb/u,
		"the .deb stays beside the AppImage",
	);
	// The documented libfuse2-free invocation is the one CI starts the release AppImage with.
	assert.match(
		read("tools/ci-smoke-built-desktop.mjs"),
		/APPIMAGE_EXTRACT_AND_RUN: "1"/u,
	);
	// The unpacked portable folder is started from elsewhere with no data-directory override.
	assert.match(
		workflow,
		/tosklight-desk-portable-\$version-windows-amd64\.zip[\s\S]*?LIGHT_DESKTOP_SMOKE_PORTABLE_DIR=[\s\S]*?ci-smoke-built-desktop\.mjs/u,
	);
	assert.match(
		read("apps/light-desktop/src-tauri/src/portable.rs"),
		/data_directory[\s\S]*TOSKLIGHT_VIZ_PREFERENCES|TOSKLIGHT_VIZ_PREFERENCES[\s\S]*data_directory/u,
		"a portable desk keeps its browser profile and renderer settings in its folder",
	);
	for (const app of ["light-desktop", "viz-editor"])
		assert.match(
			read(`apps/${app}/src-tauri/src/portable.rs`),
			/"portable\.txt"[\s\S]*webview_version\(\)/u,
		);
});

test("every Architect package includes the generated MCP bridge", () => {
	const workflow = read(".github/workflows/release.yml");
	const config = read("apps/viz-editor/src-tauri/tauri.conf.json");
	const configWriter = read("tools/write-tauri-artifact-config.mjs");
	const buildScript = read("tools/build.sh");
	const bridgeBuilder = read("tools/build-patch-mcp.mjs");
	const bundler = read("tools/bundle-visualizer-macos.sh");

	assert.match(
		config,
		/beforeBuildCommand[^\n]*build:patch-mcp/u,
		"a direct Tauri build must generate the bridge before packaging",
	);
	assert.match(config, /tosklight-patch-mcp\.mjs/u);
	assert.match(configWriter, /tosklight-patch-mcp\.mjs/u);
	assert.match(bridgeBuilder, /artifactRoot/u);
	assert.match(
		buildScript,
		/build_viz_editor\(\)[\s\S]*?npm run build:patch-mcp/u,
	);
	assert.match(
		bundler,
		/install -m 0644 "\$MCP_SERVER" "\$APP\/Contents\/Resources\/tosklight-patch-mcp\.mjs"/u,
	);
	assert.match(
		workflow,
		/windows-amd64\)[\s\S]*?cp "\.artifacts\/build\/patch-mcp\/tosklight-patch-mcp\.mjs" "\$stage\/"/u,
	);
	assert.match(
		workflow,
		/linux-amd64\)[\s\S]*?cp "\.artifacts\/build\/patch-mcp\/tosklight-patch-mcp\.mjs" "\$stage\/"/u,
	);
});

test("fresh Rust CI jobs build the Architect MCP bridge before Cargo", () => {
	const workflow = read(".github/workflows/release.yml");
	const qualityJob = workflow.slice(
		workflow.indexOf("  quality:"),
		workflow.indexOf("  unit:"),
	);
	const workspaceJob = workflow.slice(
		workflow.indexOf("  workspace:"),
		workflow.indexOf("  native-extension-draft:"),
	);

	assert.match(
		qualityJob,
		/Build the Architect MCP bridge[\s\S]*?npm run build:patch-mcp[\s\S]*?cargo clippy/u,
	);
	assert.match(
		workspaceJob,
		/Build the Architect MCP bridge[\s\S]*?npm run build:patch-mcp[\s\S]*?tools\/test\.sh rust-workspace/u,
	);
});

test("the editor-owned renderer is an accessory of the same Architect application", () => {
	const launcher = read("apps/viz-editor/src-tauri/src/visualizer.rs");
	const renderer = read("apps/viz-renderer/src/main.rs");
	const editor = read("apps/viz-editor/src-tauri/src/main.rs");

	assert.match(launcher, /\.env\("TOSKLIGHT_VIZ_LAUNCHED_BY", "editor"\)/u);
	assert.match(renderer, /Some\("desk" \| "editor"\)/u);
	assert.match(renderer, /ActivationPolicy::Accessory/u);
	assert.match(
		editor,
		/opened_by_the_visualizer\(\)[\s\S]*ActivationPolicy::Accessory/u,
	);
});

test("open:viz requires every helper path it exports without rebuilding", () => {
	const buildScript = read("tools/build.sh");
	const helperBuild = shellFunction(
		buildScript,
		"build_visualizer_headless",
		"open_visualizer",
	);
	const openStart = buildScript.indexOf("open_visualizer() {");
	const openEnd = buildScript.indexOf(
		"\nbuild_visualizer_and_open() {",
		openStart,
	);
	assert.notEqual(openStart, -1, "open_visualizer should exist");
	assert.notEqual(
		openEnd,
		-1,
		"build_visualizer_and_open should follow open_visualizer",
	);
	const openVisualizer = buildScript.slice(openStart, openEnd);

	assert.match(helperBuild, /-p light-headless --bin light-headless/u);
	assert.match(openVisualizer, /require_built_file/u);
	assert.match(openVisualizer, /npm run build:viz:open/u);
	assert.doesNotMatch(
		openVisualizer,
		/build_visualizer\n|build_viz_editor\n|build_visualizer_headless\n/u,
	);
	assert.match(
		openVisualizer,
		/TOSKLIGHT_VIZ_HEADLESS="\$TARGET_DIR\/release\/light-headless"/u,
	);
	assert.match(
		openVisualizer,
		/TOSKLIGHT_VIZ_RENDERER="\$\(visualizer_executable\)"[\s\S]*"\$TARGET_DIR\/release\/viz-editor"[\s\S]*return/u,
	);
});

test("build:viz:open builds every helper before using launch-only open", () => {
	const buildScript = read("tools/build.sh");
	const start = buildScript.indexOf("build_visualizer_and_open() {");
	const end = buildScript.indexOf("\ncase ", start);
	assert.notEqual(start, -1);
	assert.notEqual(end, -1);
	const buildAndOpen = buildScript.slice(start, end);

	assert.match(buildAndOpen, /build_visualizer/u);
	assert.match(buildAndOpen, /build_viz_editor/u);
	const buildVisualizer = buildScript.slice(
		buildScript.indexOf("build_visualizer() {"),
		buildScript.indexOf("\nvisualizer_executable() {"),
	);
	assert.match(
		buildVisualizer,
		/build_visualizer_headless[\s\S]*bundle-visualizer-macos\.sh/u,
	);
	assert.match(buildVisualizer, /release\/light-headless/u);
	assert.match(buildAndOpen, /open_visualizer/u);
});

test("fast unit tests and comprehensive verification remain distinct", () => {
	const packageManifest = JSON.parse(read("package.json"));
	const testScript = read("tools/test.sh");
	const workflow = read(".github/workflows/release.yml");
	const workspaceJob =
		/^ {2}workspace:\n([\s\S]*?)(?=^ {2}[\w-]+:\n)/mu.exec(workflow)?.[1] ?? "";

	assert.equal(packageManifest.scripts["test:unit"], "bash tools/test.sh unit");
	assert.equal(
		packageManifest.scripts["test:typescript-unit"],
		"bash tools/test.sh typescript-unit",
	);
	assert.equal(
		packageManifest.scripts["test:verify"],
		"bash tools/test.sh verify",
	);
	assert.match(testScript, /unit\(\)\{ typescript_unit; rust_unit; \}/u);
	assert.match(
		testScript,
		/rust_workspace\(\)\{[\s\S]*LIGHT_REUSE_FRONTEND_BUILD[\s\S]*\(cd "\$UI" && npm run build\)[\s\S]*cargo test/u,
	);
	assert.match(workspaceJob, /actions\/setup-node/u);
	assert.match(workspaceJob, /run: npm ci/u);
	assert.match(
		testScript,
		/verify\(\)\{[\s\S]*architecture[\s\S]*rust_workspace/u,
	);
	assert.match(workflow, /bash tools\/test\.sh rust-workspace/u);
	assert.match(
		workflow,
		/workspace:[\s\S]*?needs: frontends[\s\S]*?LIGHT_REUSE_FRONTEND_BUILD: "1"[\s\S]*?name: shared-frontends-\$\{\{ github\.sha \}\}/u,
	);
	assert.match(
		workflow,
		/e2e-build:[\s\S]*?needs: \[metadata, frontends\][\s\S]*?LIGHT_REUSE_FRONTEND_BUILD: "1"[\s\S]*?name: shared-frontends-\$\{\{ github\.sha \}\}/u,
	);
});

test("CI keeps shared inputs out of release downloads and strips debug symbols", () => {
	const workflow = read(".github/workflows/release.yml");
	const documentation = read(".github/workflows/documentation.yml");

	for (const source of [workflow, documentation]) {
		assert.match(source, /CARGO_PROFILE_DEV_DEBUG: "0"/u);
		assert.match(source, /CARGO_PROFILE_TEST_DEBUG: "0"/u);
		assert.doesNotMatch(source, /name: release-frontends-/u);
	}
	assert.match(workflow, /name: shared-frontends-\$\{\{ github\.sha \}\}/u);
	assert.match(
		workflow,
		/find \. -maxdepth 1 -type f ! -name report-checksums\.txt -print0[\s\S]*xargs -0 sha256sum/u,
	);
	assert.doesNotMatch(workflow, /sha256sum \* > report-checksums\.txt/u);
	assert.match(workflow, /group: github-ci-release-\$\{\{ github\.ref \}\}/u);
});

test("release packaging and Pages cover the supported product matrix", () => {
	const workflow = read(".github/workflows/release.yml");
	const publicationWorkflow = read(".github/workflows/documentation.yml");
	const landingPage = read("tools/render-landing-page.mjs");

	for (const asset of [
		"tosklight-bundle-macos_arm64.zip",
		"tosklight-bundle-windows_amd64.zip",
		"tosklight-bundle-linux_amd64.zip",
		"tosklight-bundle-linux_arm64.zip",
		"tosklight-remote-iphone-xcode.zip",
		"tosklight-remote-android.apk",
		"assets-demo-show.show",
		"report-release-metadata.json",
		"report-checksums.txt",
	]) {
		assert.ok(
			workflow.includes(asset),
			`release workflow should require ${asset}`,
		);
	}
	for (const asset of [
		"assets-handbook.pdf",
		"report-performance-status.json",
		"report-performance.zip",
		"report-documentation.json",
	]) {
		assert.ok(
			publicationWorkflow.includes(asset),
			`scheduled publication should generate ${asset}`,
		);
	}
	assert.match(
		workflow,
		/slug: linux-amd64[\s\S]*?desktop: true[\s\S]*?viz: true/u,
	);
	assert.match(
		workflow,
		/binary="[^"]*viz-renderer\$suffix"[\s\S]*--demo --verify/u,
	);
	assert.match(workflow, /-p media-server --bin media-server/u);
	assert.doesNotMatch(workflow, /default-demo-show --dir assets/u);
	assert.match(
		workflow,
		/default-demo-show-\$attempt[\s\S]*?demo_show="\$attempt_dir\/demo\.show"/u,
	);
	assert.match(
		workflow,
		/Assemble the operator-facing platform bundle[\s\S]*assemble-release-bundle\.sh/u,
	);
	assert.equal(
		fs.existsSync(
			path.join(repositoryRoot, ".github/workflows/media-release.yml"),
		),
		false,
	);
	assert.equal(
		fs.existsSync(path.join(repositoryRoot, ".github/workflows/media.yml")),
		false,
	);

	for (const slug of [
		"macos_arm64",
		"windows_amd64",
		"linux_amd64",
		"linux_arm64",
	]) {
		assert.ok(
			landingPage.includes(`tosklight-bundle-${slug}.zip`),
			`Pages should link the platform bundle for ${slug}`,
		);
	}
	for (const slug of [
		"macos-arm64",
		"windows-amd64",
		"linux-amd64",
		"linux-arm64",
	]) {
		assert.ok(workflow.includes(`slug: ${slug}`), `Media should build ${slug}`);
	}
	assert.match(landingPage, /assets-demo-show\.show/u);
	assert.match(landingPage, /assets-handbook\.pdf/u);
	assert.match(workflow, /name: Release \/ Generate default demo show/u);
	assert.match(workflow, /npm run test:demo-show/u);
	assert.match(
		workflow,
		/Generate and validate the completed portable demo show through the API/u,
	);
	assert.doesNotMatch(workflow, /run: npm run demo-show(?:\s|$)/u);
	assert.match(
		workflow,
		/name: playwright-application-\$\{\{ github\.sha \}\}/u,
	);
	assert.doesNotMatch(
		workflow,
		/npm run test:demo(?!-show)|name: product-demo|Documentation \/ Product demo/u,
	);
});

test("non-main branch pushes run validation without release work", () => {
	const workflow = read(".github/workflows/release.yml");

	assert.match(workflow, /push:[\s\S]*?branches: \["\*\*"\]/u);
	for (const job of ["metadata", "native-extension-draft", "usb-dmx"]) {
		assert.match(
			workflow,
			new RegExp(
				`\\n  ${job}:\\n[\\s\\S]*?\\n    if: github\\.ref == 'refs/heads/main'`,
			),
			`${job} should be main-only`,
		);
	}
	assert.match(
		workflow,
		/\n {2}build:\n[\s\S]*?\n {4}if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.rebuild_version == '1\.0\.0'\)\)/u,
		"platform bundles require a main push or the explicit main 1.0.0 review rebuild",
	);
	assert.match(
		workflow,
		/unit:[\s\S]*?run: npm run test:architecture[\s\S]*?github\.ref == 'refs\/heads\/main'[\s\S]*?run: npm run test:typescript-unit[\s\S]*?github\.ref != 'refs\/heads\/main'[\s\S]*?run: npm run test:unit/u,
	);
	assert.match(
		read(".github/workflows/documentation.yml"),
		/schedule:[\s\S]*?cron:[\s\S]*?publish-marketing:/u,
	);
	assert.match(
		workflow,
		/build:[\s\S]*?needs: \[metadata, frontends, help-assets\][\s\S]*?fail-fast: true/u,
	);
	assert.match(
		workflow,
		/release:[\s\S]*?needs:[\s\S]*?- workspace[\s\S]*?- native-extension-draft[\s\S]*?- usb-dmx[\s\S]*?- e2e[\s\S]*?- build/u,
	);
});

test("manual dispatch validates branches and only the main 1.0.0 override builds review bundles without publishing", () => {
	const workflow = read(".github/workflows/release.yml");
	const jobCondition = (job) => {
		const body = new RegExp(
			`\\n  ${job}:\\n([\\s\\S]*?)(?=\\n  [\\w-]+:|$)`,
			"u",
		).exec(workflow)?.[1];
		assert.ok(body, `${job} must exist`);
		return /^    if: (.+)$/mu.exec(body)?.[1];
	};
	// Evaluate the actual guarded expressions rather than assuming their string order.
	// This deliberately small parser accepts only the identifiers and operators used here.
	const enabled = (condition, ref, event, version = "") => {
		const tokenPattern =
			/github\.(?:ref|event_name)|inputs\.rebuild_version|==|!=|&&|\|\||[()]|'[^']*'/gu;
		const tokens = condition.match(tokenPattern) ?? [];
		assert.equal(
			tokens.join(""),
			condition.replace(/\s+/gu, ""),
			`Unexpected condition: ${condition}`,
		);
		const values = {
			"github.ref": ref,
			"github.event_name": event,
			"inputs.rebuild_version": version,
		};
		let cursor = 0;
		const atom = () => {
			if (tokens[cursor] === "(") {
				cursor++;
				const result = or();
				assert.equal(tokens[cursor++], ")");
				return result;
			}
			const identifier = tokens[cursor++];
			assert.ok(
				Object.hasOwn(values, identifier),
				`Unexpected identifier: ${identifier}`,
			);
			const operator = tokens[cursor++];
			assert.ok(operator === "==" || operator === "!=");
			const literal = tokens[cursor++];
			assert.match(literal, /^'[^']*'$/u);
			const equal = values[identifier] === literal.slice(1, -1);
			return operator === "==" ? equal : !equal;
		};
		const and = () => {
			let value = atom();
			while (tokens[cursor] === "&&") {
				cursor++;
				const right = atom();
				value = value && right;
			}
			return value;
		};
		const or = () => {
			let value = and();
			while (tokens[cursor] === "||") {
				cursor++;
				const right = and();
				value = value || right;
			}
			return value;
		};
		const result = or();
		assert.equal(cursor, tokens.length);
		return result;
	};
	// release-help-assets.test.mjs covers e2e-build together with its dependency results.
	for (const job of ["workspace", "e2e"]) {
		const condition = jobCondition(job);
		assert.ok(condition);
		for (const [ref, event, expected] of [
			["refs/heads/main", "push", true],
			["refs/heads/main", "workflow_dispatch", true],
			["refs/heads/codex/acceptance", "workflow_dispatch", true],
			["refs/heads/codex/acceptance", "push", false],
			["refs/pull/42/merge", "pull_request", false],
		])
			assert.equal(
				enabled(condition, ref, event),
				expected,
				`${job}: ${ref} ${event}`,
			);
	}
	const buildCases = [
		["refs/heads/main", "push", "", true],
		["refs/heads/main", "workflow_dispatch", "1.0.0", true],
		["refs/heads/main", "workflow_dispatch", "", false],
		["refs/heads/main", "workflow_dispatch", "1.0", false],
		["refs/heads/main", "workflow_dispatch", "1.0.1", false],
		["refs/heads/main", "workflow_dispatch", "2.6.1", false],
		["refs/heads/codex/acceptance", "workflow_dispatch", "1.0.0", false],
		["refs/heads/codex/acceptance", "push", "", false],
		["refs/tags/v1.0.0", "workflow_dispatch", "1.0.0", false],
		["refs/pull/42/merge", "pull_request", "1.0.0", false],
		["refs/heads/main", "pull_request", "1.0.0", false],
	];
	for (const job of ["build", "demo-show"]) {
		const condition = jobCondition(job);
		assert.ok(condition);
		for (const [ref, event, version, expected] of buildCases)
			assert.equal(
				enabled(condition, ref, event, version),
				expected,
				`${job}: ${ref} ${event} ${version}`,
			);
	}
	const releaseCondition = jobCondition("release");
	assert.ok(releaseCondition);
	for (const [ref, event, version] of buildCases)
		assert.equal(
			enabled(releaseCondition, ref, event, version),
			event === "push" && ref === "refs/heads/main",
			`release: ${ref} ${event} ${version}`,
		);
	assert.match(workflow, /workflow_dispatch:/u);
	assert.match(
		workflow,
		/label: UI \(1\/4\)[\s\S]*label: UI \(2\/4\)[\s\S]*label: UI \(3\/4\)[\s\S]*label: UI \(4\/4\)/u,
	);
});

test("the launcher and three desktop products ship on both Linux architectures and Windows", () => {
	const workflow = read(".github/workflows/release.yml");
	const assembler = read("tools/assemble-release-bundle.sh");
	assert.match(workflow, /slug: linux-arm64[\s\S]*?desktop: true\s+viz: true/u);
	assert.match(workflow, /for slug in macos_arm64 linux_amd64 linux_arm64 windows_amd64; do/u);
	assert.match(workflow, /-p suite-launcher --features custom-protocol/u);
	assert.match(workflow, /ToskLight Launcher\.exe" --smoke-test/u);
	assert.match(workflow, /xvfb-run -a "\$bundle\/ToskLight Launcher" --smoke-test/u);
	assert.match(assembler, /ToskLight Launcher\.exe/u);
	assert.match(assembler, /linux-amd64\|linux-arm64\)[\s\S]*?ToskLight Launcher"/u);
	assert.match(assembler, /light-desktop" "\$previz\/light-headless" "\$previz\/viz-renderer"/u);
	assert.doesNotMatch(assembler, /mv "\$previz\/viz-renderer"/u);
	assert.match(assembler, /demo-show\/demo-show\.show/u);
	assert.match(assembler, /tosklight-media-portable-/u);
	assert.match(assembler, /verify-suite-bundle\.mjs/u);
});

/// The release job proves each platform bundle carries every product by grepping the archive for
/// `tosklight-<product>-<slug>`, and `grep` says nothing when it finds nothing: a product renamed in
/// the assembler and not here fails the release with an empty log and no clue. Tying the two files
/// together is what makes that rename impossible to land silently.
test("the release verification greps for product names the assembler writes", () => {
	const workflow = read(".github/workflows/release.yml");
	const assembler = read("tools/assemble-release-bundle.sh");

	const loops = [...workflow.matchAll(/for product in ([a-z ]+); do/gu)];
	assert.ok(
		loops.length >= 1,
		"the release job verifies bundle contents by product",
	);
	const products = new Set(
		loops.flatMap((loop) => loop[1].trim().split(/\s+/)),
	);
	assert.ok(products.has("architect"), "the Rig Editor ships as architect");
	assert.ok(!products.has("previz"), "previz is the superseded product name");

	for (const product of products)
		assert.match(
			assembler,
			new RegExp(`tosklight-${product}-\\$asset_slug`, "u"),
			`the assembler writes no tosklight-${product}- asset, so the release check greps for something that cannot exist`,
		);
});
test("Architect bundle contains its exact private show helper and missing input preserves existing bundle", {
	skip: process.platform !== "darwin",
}, () => {
	fs.mkdirSync(artifactPaths.tmp, { recursive: true });
	const directory = fs.mkdtempSync(
		path.join(artifactPaths.tmp, "architect-helper-bundle-"),
	);
	try {
		const editor = path.join(directory, "editor");
		const renderer = path.join(directory, "renderer");
		const helper = path.join(directory, "headless");
		const mcp = path.join(directory, "mcp.mjs");
		for (const [file, contents] of [
			[editor, "exact editor"],
			[renderer, "exact renderer"],
			[helper, "exact matching private helper"],
			[mcp, "export {};"],
		])
			fs.writeFileSync(file, contents);
		const output = path.join(directory, "output");
		const app = path.join(output, "ToskLight Architect.app");
		const bundledHelper = path.join(app, "Contents/MacOS/light-headless");
		const argumentsFor = (namedHelper) => [
			path.join(repositoryRoot, "tools/bundle-visualizer-macos.sh"),
			editor,
			renderer,
			namedHelper,
			mcp,
			output,
			"1.2.3",
		];
		const assembled = spawnSync("bash", argumentsFor(helper), {
			encoding: "utf8",
		});
		assert.equal(assembled.status, 0, assembled.stderr);
		assert.equal(
			fs.readFileSync(bundledHelper, "utf8"),
			fs.readFileSync(helper, "utf8"),
		);
		assert.equal(fs.statSync(bundledHelper).mode & 0o111, 0o111);
		const marker = path.join(app, "keep-existing-bundle");
		fs.writeFileSync(marker, "keep");
		const failed = spawnSync(
			"bash",
			argumentsFor(path.join(directory, "missing-headless")),
			{ encoding: "utf8" },
		);
		assert.notEqual(failed.status, 0);
		assert.match(failed.stderr, /private show server/u);
		assert.equal(fs.readFileSync(marker, "utf8"), "keep");
		assert.equal(
			fs.readFileSync(bundledHelper, "utf8"),
			"exact matching private helper",
		);
	} finally {
		fs.rmSync(directory, { recursive: true, force: true });
	}
});
