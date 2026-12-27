import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ModalProvider } from "@tosklight/ui/modals";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../../app/ToastContext";
import { aNetwork, stubServer } from "../../testing/server";
import { OutputSettings } from "./OutputSettings";
import { SettingsPage } from "./SettingsPage";

afterEach(() => {
	vi.useRealTimers();
	window.history.replaceState(null, "", "/");
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("the settings page", () => {
	it("uses dedicated title tabs and opens the network form by default", async () => {
		stubSettingsServer();
		renderSettings();

		const tabs = screen.getByRole("tablist");
		expect(tabs).toHaveTextContent("LibrariesPictureSoundNetwork & DMXLogs");
		expect(tabs).not.toHaveTextContent("Audio");
		// Pixel Map has its own dock entry and is no longer a Settings section.
		expect(tabs).not.toHaveTextContent("Pixel Map");
		expect(await screen.findByLabelText("Art-Net")).toBeVisible();
		expect(
			screen.queryByRole("button", { name: "Change network settings" }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Save settings/ }),
		).not.toBeInTheDocument();
		const network = screen.getByRole("article", { name: "Network" });
		expect(within(network).getByRole("status")).toHaveTextContent(
			"Saved automatically",
		);
	});

	it("saves network settings automatically", async () => {
		const server = stubSettingsServer();
		renderSettings();
		expect(
			screen.queryByText(/used the next time this server starts/u),
		).not.toBeInTheDocument();
		const artNet = await screen.findByLabelText("Art-Net");
		await userEvent.clear(artNet);
		await userEvent.type(artNet, "192.168.1.40:6454");
		await waitFor(() =>
			expect(server.network.stored.artNetListen).toBe("192.168.1.40:6454"),
		);
		// Art-Net rebinds live, so nothing waits for a restart.
		const network = screen.getByRole("article", { name: "Network" });
		await waitFor(() =>
			expect(within(network).getByRole("status")).toHaveTextContent(
				/^Saved automatically$/u,
			),
		);
		expect(
			screen.queryByText(/used the next time this server starts/u),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Revert to current settings" }),
		).not.toBeInTheDocument();
	});

	it("sends nothing until a setting is actually changed", async () => {
		const server = stubSettingsServer();
		renderSettings();
		await screen.findByLabelText("Art-Net");
		await screen.findByRole("article", { name: "Main DMX input settings" });
		await new Promise((resolve) => setTimeout(resolve, 600));
		expect(server.writes).toEqual([]);
	});

	it("says a CITP address change waits for a restart", async () => {
		const server = stubSettingsServer();
		renderSettings();
		const citp = await screen.findByLabelText("CITP");
		await userEvent.clear(citp);
		await userEvent.type(citp, "192.168.1.40:4809");
		await waitFor(() =>
			expect(server.network.stored.citpListen).toBe("192.168.1.40:4809"),
		);
		expect(
			await screen.findByText(/used the next time this server starts/u),
		).toBeVisible();
		expect(
			within(screen.getByRole("article", { name: "Network" })).getByRole(
				"status",
			),
		).toHaveTextContent("Saved automatically · Applies on restart");
	});

	it("keeps the web settings available and warns when Art-Net could not bind", async () => {
		stubSettingsServer({
			network: aNetwork({
				warnings: [
					"Art-Net is unavailable at 0.0.0.0:6454. Pixel started without Art-Net input.",
				],
			}),
		});
		renderSettings();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Pixel started without Art-Net input.",
		);
		expect(screen.getByLabelText("Art-Net")).toBeVisible();
	});

	it("saves a custom media-library directory for the next restart", async () => {
		const server = stubSettingsServer();
		renderSettings();
		await openSettings("Libraries");
		const library = await screen.findByRole("article", {
			name: "Media library directory",
		});
		const directory = within(library).getByLabelText("Library directory");
		expect(directory).toHaveValue("/Users/Shared/ToskLight Pixel/Media");

		await userEvent.clear(directory);
		await userEvent.type(directory, "D:\\Shows\\Autumn Gala\\Media");
		await userEvent.click(
			within(library).getByRole("button", {
				name: "Save library directory",
			}),
		);

		await waitFor(() =>
			expect(server.librarySettings.storedDirectory).toBe(
				"D:\\Shows\\Autumn Gala\\Media",
			),
		);
		expect(server.writes).toContain("/library/settings/update");
		expect(server.writeBodies.at(-1)).toMatchObject({
			directory: "D:\\Shows\\Autumn Gala\\Media",
		});
		expect(library).toHaveTextContent(/still using.*Users\/Shared/u);
		const revert = within(library).getByRole("button", {
			name: "Revert to current directory",
		});
		expect(revert).toBeVisible();
		await userEvent.click(revert);
		await waitFor(() =>
			expect(server.librarySettings.pendingRestart).toBe(false),
		);
		expect(directory).toHaveValue("/Users/Shared/ToskLight Pixel/Media");
		expect(library).not.toHaveTextContent(/still using/u);
	});

	it("links to the one folder containing media and configuration", async () => {
		const server = stubSettingsServer();
		renderSettings();
		await openSettings("Libraries");

		const portable = await screen.findByRole("article", {
			name: "Portable data folder",
		});
		expect(portable).toHaveTextContent("/Users/Shared/ToskLight Pixel");
		expect(portable).toHaveTextContent(/configuration and all media/u);
		await userEvent.click(
			within(portable).getByRole("button", {
				name: "Show folder on Media Server",
			}),
		);
		expect(server.writes).toContain("/runtime/data-directory/open");
	});

	it("chooses another folder on the Media Server and restarts to load its configuration", async () => {
		const server = stubSettingsServer();
		renderSettings();
		await openSettings("Libraries");
		const portable = await screen.findByRole("article", {
			name: "Portable data folder",
		});
		const actions = within(portable).getByRole("button", {
			name: "Show folder on Media Server",
		}).parentElement;
		await userEvent.click(
			within(actions!).getByRole("button", { name: "Change folder…" }),
		);

		const picker = await screen.findByRole("dialog", {
			name: "Choose media and configuration folder",
		});
		await waitFor(() =>
			expect(within(picker).getByLabelText("Open folder")).toHaveTextContent(
				"/Users/Shared/ToskLight Pixel",
			),
		);
		await userEvent.click(
			within(picker).getByRole("button", { name: "↑ Up one folder" }),
		);
		await userEvent.click(
			await within(picker).findByRole("button", {
				name: "Autumn Gala Configuration",
			}),
		);
		await waitFor(() =>
			expect(picker).toHaveTextContent(
				/already holds a Media Server configuration/u,
			),
		);
		await userEvent.click(
			within(picker).getByRole("button", { name: "Use this folder" }),
		);

		expect(server.writeBodies.at(-1)).toMatchObject({
			directory: "/Users/Shared/Autumn Gala",
		});
		expect(
			await within(portable).findByText(/Loading the configuration found in/u),
		).toHaveTextContent(/Autumn Gala.*Pixel is restarting/u);
		expect(
			screen.queryByRole("dialog", {
				name: "Choose media and configuration folder",
			}),
		).not.toBeInTheDocument();
	});

	it("keeps the current folder when the chosen one is refused", async () => {
		const server = stubSettingsServer();
		renderSettings();
		await openSettings("Libraries");
		await userEvent.click(
			await screen.findByRole("button", { name: "Change folder…" }),
		);
		const picker = await screen.findByRole("dialog", {
			name: "Choose media and configuration folder",
		});
		await within(picker).findByRole("button", { name: "Use this folder" });
		server.refuseWrites = {
			code: "data-folder-configuration-invalid",
			message: "media-server.json is not a usable Media Server configuration.",
			status: 422,
		};
		await userEvent.click(
			within(picker).getByRole("button", { name: "Use this folder" }),
		);

		expect(await within(picker).findByRole("alert")).toHaveTextContent(
			"not a usable Media Server configuration. The current folder is still in use.",
		);
		expect(screen.queryByText(/Pixel is restarting/u)).not.toBeInTheDocument();
		await userEvent.click(
			within(picker).getByRole("button", { name: "Cancel" }),
		);
		expect(
			screen.queryByRole("dialog", {
				name: "Choose media and configuration folder",
			}),
		).not.toBeInTheDocument();
	});

	it("offers actual monitors on a direct picture-output form and saves only picture fields", async () => {
		const output = stubOutputConfiguration();
		renderSettings();
		await openSettings("Picture");
		await screen.findByRole("article", { name: "Main output settings" });
		expect(
			screen.queryByText(/Other saved output changes take effect/u),
		).not.toBeInTheDocument();
		await choose("Off-screen (no window)", "Monitor");
		await choose(
			"Display 1 · Built-in Display · 2560 × 1600",
			"Display 2 · Stage Projector · 3840 × 2160",
		);
		await choose("1080p · 1920 × 1080", "Take from monitor");

		await waitFor(() => expect(output.writes).toHaveLength(1));
		expect(output.writes[0]).toMatchObject({
			targetKind: "monitor",
			monitorBy: "index",
			monitorValue: "1",
			width: 3840,
			height: 2160,
		});
		expect(output.writes[0]).not.toHaveProperty("soundOutputKind");
		expect(output.writes[0]).not.toHaveProperty("personality");
		expect(
			await screen.findByText(/Display selection changes take effect/u),
		).toBeVisible();
	});

	it("offers manual dimensions and broadcast fixed frame rates", async () => {
		const output = stubOutputConfiguration();
		renderSettings();
		await openSettings("Picture");
		await screen.findByRole("article", { name: "Main output settings" });

		expect(screen.queryByLabelText("Width")).not.toBeInTheDocument();
		await choose("1080p · 1920 × 1080", "Manual");
		await replaceNumber("Width", "2048");
		await replaceNumber("Height", "858");
		await choose("Display synchronized", "Fixed frame rate");
		await choose("60 fps", "59.94 fps · NTSC");

		await waitFor(() => expect(output.writes).toHaveLength(1));
		expect(output.writes[0]).toMatchObject({
			width: 2048,
			height: 858,
			presentation: "fixed-fps",
			framesPerSecond: 59.94,
		});
	});

	it("keeps an unavailable configured monitor without offering its missing size", async () => {
		stubOutputConfiguration({
			targetKind: "monitor",
			monitorBy: "name",
			monitorValue: "Disconnected projector",
			availableMonitors: [],
		});
		renderSettings();
		await openSettings("Picture");

		expect(
			await screen.findByRole("button", {
				name: "Configured monitor · Disconnected projector",
			}),
		).toBeVisible();
		await userEvent.click(
			screen.getByRole("button", { name: "1080p · 1920 × 1080" }),
		);
		expect(
			screen.getByRole("option", { name: "Take from monitor" }),
		).toBeDisabled();
	});

	it("offers actual audio devices on a separate sound-output form", async () => {
		const output = stubOutputConfiguration();
		renderSettings();
		await openSettings("Sound");
		await screen.findByRole("article", { name: "Main output settings" });
		expect(
			screen.queryByText(/Saved output changes take effect/u),
		).not.toBeInTheDocument();
		await choose("Muted", "Named device");
		await choose("Display 2", "USB Audio CODEC");

		await waitFor(() => expect(output.writes).toHaveLength(1));
		expect(output.writes[0]).toMatchObject({
			soundOutputKind: "device",
			soundOutputName: "USB Audio CODEC",
		});
		expect(output.writes[0]).not.toHaveProperty("width");
		expect(output.writes[0]).not.toHaveProperty("personality");
		expect(
			await screen.findByText(/Saved output changes take effect/u),
		).toBeVisible();
	});

	it("offers only the 2-layer and 8-layer mapping personalities", async () => {
		const output = stubOutputConfiguration();
		renderSettings();
		await openSettings("Network & DMX");
		await screen.findByRole("article", { name: "Main DMX input settings" });
		expect(
			screen.queryByRole("button", {
				name: /Channel layout|Effect banks|Legacy/u,
			}),
		).not.toBeInTheDocument();
		expect(
			screen.getByText(
				"1 to 1; the complete 512-slot personality must fit in one universe. Applies immediately.",
			),
		).toBeInTheDocument();
		await userEvent.click(
			screen.getByRole("button", { name: "8 layers (512 slots)" }),
		);
		expect(
			screen.getAllByRole("option").map((option) => option.textContent),
		).toEqual(["2 layers (158 slots)", "8 layers (512 slots)"]);
		await userEvent.click(
			screen.getByRole("option", { name: "2 layers (158 slots)" }),
		);
		expect(
			await screen.findByText(
				"1 to 355; the complete 158-slot personality must fit in one universe. Applies immediately.",
			),
		).toBeInTheDocument();
		await waitFor(() => expect(output.writes).toHaveLength(1));
		expect(output.writes[0]).toMatchObject({ personality: "two-layers" });
		expect(output.writes[0]).not.toHaveProperty("personalityLayout");
	});

	it("opens DMX directly and saves only the DMX intent", async () => {
		const output = stubOutputConfiguration();
		renderSettings();
		await openSettings("Network & DMX");
		await screen.findByRole("article", { name: "Main DMX input settings" });
		expect(
			screen.queryByText(/Saved output changes take effect/u),
		).not.toBeInTheDocument();
		await choose("8 layers (512 slots)", "2 layers (158 slots)");
		await choose("Art-Net", "sACN");
		await replaceNumber("Universe", "12");
		await replaceNumber("Start address", "101");

		await waitFor(() => expect(output.writes).toHaveLength(1));
		expect(output.writes[0]).toMatchObject({
			personality: "two-layers",
			protocol: "sacn",
			universe: 12,
			startAddress: 101,
		});
		expect(output.writes[0]).not.toHaveProperty("targetKind");
		expect(
			await screen.findByText(/A saved personality takes effect/u),
		).toBeVisible();
	});

	it("shows Network and DMX input as one surface, also from the diagnostics link", async () => {
		for (const address of [
			"/settings?section=network#dmx-input",
			"/settings?section=dmx",
		]) {
			window.history.replaceState(null, "", address);
			stubOutputConfiguration();
			const view = renderSettings();

			expect(
				screen.getByRole("tab", { name: "Network & DMX" }),
			).toHaveAttribute("aria-selected", "true");
			expect(screen.queryByRole("tab", { name: "DMX" })).toBeNull();
			const network = await screen.findByRole("article", { name: "Network" });
			const dmx = await screen.findByRole("heading", { name: "DMX input" });
			expect(dmx.closest("#dmx-input")).not.toBeNull();
			expect(
				network.compareDocumentPosition(dmx) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
			// Listen addresses live once, under Network; each output only picks a protocol.
			expect(screen.getAllByRole("textbox", { name: "Art-Net" })).toHaveLength(
				1,
			);
			expect(
				within(dmx.closest("#dmx-input") as HTMLElement).queryByRole(
					"textbox",
					{
						name: /Art-Net|sACN/u,
					},
				),
			).toBeNull();
			expect(
				screen.getByText(
					"Received on the Art-Net address under Where this server listens. Applies immediately.",
				),
			).toBeVisible();
			view.unmount();
		}
	});

	it("keeps Logs as its own settings tab without DMX diagnostics", async () => {
		stubSettingsServer();
		renderSettings();
		await openSettings("Logs");

		expect(await screen.findByText("Server log level")).toBeVisible();
		expect(
			screen.queryByRole("tab", { name: "DMX Diagnostics" }),
		).not.toBeInTheDocument();
	});

	it("hides the network restart notice until an address changes", async () => {
		stubSettingsServer();
		renderSettings();

		expect(
			screen.queryByText(/used the next time this server starts/u),
		).not.toBeInTheDocument();
	});

	it("saves the server UTC offset for every clock the server draws", async () => {
		const server = stubSettingsServer();
		renderSettings();

		await openSettings("Libraries");
		const article = await screen.findByRole("article", {
			name: "Server time",
		});
		expect(article).toHaveTextContent("+00:00");
		const offset = within(article).getByLabelText("UTC offset in minutes");
		expect(offset).toHaveAttribute("inputmode", "numeric");
		expect(
			within(article).getByRole("button", { name: "Increase value" }),
		).toBeVisible();
		expect(
			within(article).queryByRole("button", { name: /Save server time/u }),
		).not.toBeInTheDocument();

		await userEvent.clear(offset);
		await userEvent.type(offset, "900");
		expect(article).toHaveTextContent("Enter whole minutes from -840 to 840.");
		await userEvent.clear(offset);
		await userEvent.type(offset, "345");

		await waitFor(() => expect(server.time.utcOffsetMinutes).toBe(345));
		expect(server.writeBodies).not.toContainEqual(
			expect.objectContaining({ utcOffsetMinutes: 900 }),
		);
		await waitFor(() =>
			expect(within(article).getByRole("status")).toHaveTextContent(
				"Saved automatically",
			),
		);
		expect(article).toHaveTextContent("+05:45");
	});

	it("says when an automatically saved server time was refused", async () => {
		const server = stubSettingsServer();
		renderSettings();
		await openSettings("Libraries");
		const article = await screen.findByRole("article", {
			name: "Server time",
		});
		server.refuseWrites = {
			code: "configuration-not-written",
			message: "the change could not be saved; it has not been applied",
			status: 500,
		};
		await replaceNumber("UTC offset in minutes", "60");

		await waitFor(() =>
			expect(within(article).getByRole("status")).toHaveTextContent(
				"Not saved · Check the error",
			),
		);
		expect(server.time.utcOffsetMinutes).toBe(0);
	});

	it("edits how long a layer holds its previous clip while a new one loads", async () => {
		const server = stubSettingsServer();
		renderSettings();

		await openSettings("Libraries");
		const article = await screen.findByRole("article", {
			name: "Clip switch",
		});
		const hold = within(article).getByLabelText("Hold previous clip for (ms)");
		expect(hold).toHaveValue("500");
		expect(hold).toHaveAttribute("inputmode", "numeric");
		expect(
			within(article).queryByRole("button", { name: /Save clip switch/u }),
		).not.toBeInTheDocument();

		await userEvent.clear(hold);
		await userEvent.type(hold, "20000");
		expect(article).toHaveTextContent(
			"Enter whole milliseconds from 0 to 10000.",
		);

		await userEvent.clear(hold);
		await userEvent.type(hold, "800");

		await waitFor(() => expect(server.playback.switchHoldMillis).toBe(800));
		expect(server.writes).toContain("/playback/update");
		expect(server.writeBodies).not.toContainEqual(
			expect.objectContaining({ switchHoldMillis: 20000 }),
		);
		await waitFor(() =>
			expect(within(article).getByRole("status")).toHaveTextContent(
				"Saved automatically",
			),
		);
	});

	it("stores the In and Out point frame rate and applies it without a restart", async () => {
		const server = stubSettingsServer();
		renderSettings();

		await openSettings("Libraries");
		const article = await screen.findByRole("article", {
			name: "In and Out points",
		});
		expect(article).toHaveTextContent("Applies immediately");
		expect(article).toHaveTextContent("mm:ss.ff");
		const rate = within(article).getByLabelText("Frame rate (fps)");
		expect(rate).toHaveValue("25");

		await userEvent.clear(rate);
		await userEvent.type(rate, "0");
		expect(article).toHaveTextContent(
			"Enter whole frames per second from 1 to 120.",
		);
		await userEvent.clear(rate);
		await userEvent.type(rate, "30");

		await waitFor(() => expect(server.playback.frameRate).toBe(30));
		expect(server.outputs[0].frameRate).toBe(30);
		expect(server.writeBodies).not.toContainEqual(
			expect.objectContaining({ frameRate: 0 }),
		);
		await waitFor(() =>
			expect(within(article).getByRole("status")).toHaveTextContent(
				"Saved automatically",
			),
		);
		expect(within(article).getByRole("status")).not.toHaveTextContent(
			"Applies on restart",
		);
	});

	it("places restart-aware status beside the content heading", async () => {
		stubSettingsServer();
		renderSettings();

		const network = await screen.findByRole("article", { name: "Network" });
		const heading = network.querySelector(".media-settings-section-heading");
		expect(heading).toContainElement(
			screen.getByRole("heading", { name: "Network" }),
		);
		const status = within(network).getByRole("status");
		expect(heading).toContainElement(status);
		expect(status).toHaveTextContent(/^Saved automatically$/u);
		expect(status.closest(".ui-window-header")).toBeNull();

		await openSettings("Picture");
		const picture = await screen.findByRole("article", {
			name: "Main output settings",
		});
		expect(within(picture).getByRole("status")).toHaveTextContent(
			"Saved automatically · Display moves now; other changes need a restart",
		);

		await openSettings("Libraries");
		const libraries = await screen.findByRole("article", {
			name: "Media library directory",
		});
		expect(within(libraries).getByRole("status")).toHaveTextContent(
			"Saved automatically · Applies on restart",
		);
	});

	it("reverts restart-bound network settings to the running values", async () => {
		const server = stubSettingsServer();
		renderSettings();
		const artNet = await screen.findByLabelText("Art-Net");
		await userEvent.clear(artNet);
		await userEvent.type(artNet, "192.168.1.40:6454");
		await waitFor(() =>
			expect(server.network.stored.artNetListen).toBe("192.168.1.40:6454"),
		);
		const http = screen.getByLabelText("This interface");
		await userEvent.clear(http);
		await userEvent.type(http, "0.0.0.0:9090");

		await userEvent.click(
			await screen.findByRole("button", { name: "Revert to current settings" }),
		);
		await waitFor(() => expect(server.network.pendingRestart).toBe(false));
		await waitFor(() =>
			expect(screen.getByLabelText("This interface")).toHaveValue(
				"127.0.0.1:8080",
			),
		);
		expect(
			screen.getByLabelText("Art-Net"),
			"a live listener is already current and stays as saved",
		).toHaveValue("192.168.1.40:6454");
		expect(
			screen.queryByRole("button", { name: "Revert to current settings" }),
		).not.toBeInTheDocument();
	});

	it("reverts a changed picture section without touching sound or DMX", async () => {
		const output = stubOutputConfiguration();
		renderSettings();
		await openSettings("Picture");
		await choose("1080p · 1920 × 1080", "Manual");
		await replaceNumber("Width", "3840");

		await userEvent.click(
			await screen.findByRole("button", { name: "Revert to current settings" }),
		);
		await waitFor(() => expect(output.writes).toHaveLength(2));
		expect(output.writes[1]).toMatchObject({
			width: 1920,
			height: 1080,
			targetKind: "off-screen",
		});
		expect(output.writes[1]).not.toHaveProperty("soundOutputKind");
		expect(output.writes[1]).not.toHaveProperty("personality");
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "1080p · 1920 × 1080" }),
			).toBeVisible(),
		);
		// The draft resets immediately. The restart notice clears on server acknowledgement.
		await waitFor(() =>
			expect(
				screen.queryByRole("button", { name: "Revert to current settings" }),
			).not.toBeInTheDocument(),
		);
	});

	it("listens for Speed Groups among the other listen addresses", async () => {
		const server = stubSettingsServer();
		renderSettings();
		const field = await screen.findByLabelText("Speed Groups");
		// Media only receives Speed Groups, so the address is a listener, not a destination.
		const listens = screen.getByRole("group", {
			name: "Where this server listens",
		});
		expect(within(listens).getByLabelText("Speed Groups")).toBe(field);
		expect(
			screen.queryByRole("group", { name: "Where this server sends" }),
		).not.toBeInTheDocument();
		await userEvent.type(field, "0.0.0.0:4810");

		await waitFor(() =>
			expect(server.network.stored.speedGroupEndpoint).toBe("0.0.0.0:4810"),
		);
		expect(server.network.stored.artNetListen).toBe("0.0.0.0:6454");
	});

	it("lets synchronized playback follow a Light desk Speed Group live", async () => {
		const output = stubOutputConfiguration();
		renderSettings();
		await openSettings("Network & DMX");
		await screen.findByRole("article", { name: "Main DMX input settings" });
		await choose(
			"Each layer's Playback BPM (Media pane)",
			"Light desk Speed Group B",
		);

		await waitFor(() => expect(output.writes).toHaveLength(1));
		expect(output.writes[0]).toEqual({
			requestId: expect.any(String),
			tempoSource: "speed-group",
			speedGroup: 2,
		});
		expect(
			await screen.findByRole("button", { name: "Light desk Speed Group B" }),
		).toBeInTheDocument();
		expect(
			screen.queryByText(/Saved output changes take effect/u),
		).not.toBeInTheDocument();

		await choose(
			"Light desk Speed Group B",
			"Each layer's Playback BPM (Media pane)",
		);
		await waitFor(() => expect(output.writes).toHaveLength(2));
		expect(output.writes[1]).toEqual({
			requestId: expect.any(String),
			tempoSource: "playback-bpm-channel",
		});
	});

	it("applies a DMX address live and keeps restart status for the personality", async () => {
		const output = stubOutputConfiguration();
		renderSettings();
		await openSettings("Network & DMX");
		const article = await screen.findByRole("article", {
			name: "Main DMX input settings",
		});
		expect(within(article).getByRole("status")).toHaveTextContent(
			/^Saved automatically$/u,
		);
		await replaceNumber("Universe", "7");
		await waitFor(() =>
			expect(output.writes.at(-1)).toMatchObject({ universe: 7 }),
		);
		expect(output.configuration.dmxPendingRestart).toBe(false);
		// Let the reloaded editor settle before opening a menu in it.
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(
			screen.queryByRole("button", { name: "Revert to current settings" }),
		).not.toBeInTheDocument();

		await choose("8 layers (512 slots)", "2 layers (158 slots)");
		await waitFor(() =>
			expect(output.configuration.personality).toBe("two-layers"),
		);
		const pending = await screen.findByRole("article", {
			name: "Main DMX input settings",
		});
		await waitFor(() =>
			expect(within(pending).getByRole("status")).toHaveTextContent(
				"Saved automatically · Applies on restart",
			),
		);
		expect(pending).toHaveTextContent(
			"A saved personality takes effect the next time this server starts.",
		);
		await userEvent.click(
			within(pending).getByRole("button", {
				name: "Revert to current settings",
			}),
		);
		await waitFor(() =>
			expect(output.writes.at(-1)).toEqual({
				requestId: expect.any(String),
				personality: "eight-layers",
			}),
		);
		expect(output.configuration.universe, "the live address stays").toBe(7);
	});

	it("turns Speed Group reception off when the field is emptied", async () => {
		const server = stubSettingsServer({
			network: aNetwork({
				stored: {
					artNetListen: "0.0.0.0:6454",
					sacnListen: "0.0.0.0:5568",
					citpListen: "0.0.0.0:4809",
					httpListen: "127.0.0.1:8080",
					speedGroupEndpoint: "192.168.1.9:9000",
				},
			}),
		});
		renderSettings();
		await userEvent.clear(await screen.findByLabelText("Speed Groups"));

		await waitFor(() =>
			expect(server.network.stored.speedGroupEndpoint).toBeNull(),
		);
	});

	it("stores the final protocol when leaving its tab30ms after editing", async () => {
		const output = stubOutputConfiguration({ protocol: "sacn" });
		renderSettings();
		await screen.findByRole("article", { name: "Main DMX input settings" });
		vi.useFakeTimers();
		fireEvent.click(screen.getByRole("button", { name: "sACN" }));
		fireEvent.click(screen.getByRole("option", { name: "Art-Net" }));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(30);
		});
		expect(output.writes).toEqual([]);
		fireEvent.click(screen.getByRole("tab", { name: "Picture" }));
		await act(async () => {});
		expect(output.writes).toHaveLength(1);
		expect(output.writes[0]).toMatchObject({ protocol: "art-net" });
		expect(output.writes[0]).not.toHaveProperty("width");
		await act(async () => {
			fireEvent.click(screen.getByRole("tab", { name: "Network & DMX" }));
		});
		expect(screen.getByRole("button", { name: "Art-Net" })).toBeVisible();
	});

	it("coalesces pending output drafts including reverting to the stored value", async () => {
		const output = stubOutputConfiguration();
		const storedUniverse = output.configuration.universe;
		renderSettings();
		const article = await screen.findByRole("article", {
			name: "Main DMX input settings",
		});
		vi.useFakeTimers();
		const universe = within(article).getByLabelText("Universe");
		fireEvent.change(universe, { target: { value: "7" } });
		expect(within(article).getByRole("status")).toHaveTextContent("Saving");
		fireEvent.change(universe, { target: { value: "8" } });
		fireEvent.change(universe, { target: { value: String(storedUniverse) } });
		fireEvent.click(screen.getByRole("tab", { name: "Sound" }));
		await act(async () => {});
		expect(output.writes).toHaveLength(1);
		expect(output.writes[0]).toMatchObject({ universe: storedUniverse });
		expect(output.writes[0]).not.toHaveProperty("soundOutputKind");
		expect(output.writes[0]).not.toHaveProperty("targetKind");
	});

	it("keeps rapid output edits isolated by actual output identity", async () => {
		const first = stubOutputConfiguration();
		const second = installOutputConfiguration({
			...first.configuration,
			id: "22222222-2222-4222-8222-222222222222",
			name: "Second",
		});
		const view = render(
			<ModalProvider>
				<ToastProvider>
					<OutputSettings
						outputId={first.configuration.id}
						outputName="Main"
						mode="dmx"
						direct
					/>
					<OutputSettings
						outputId={second.configuration.id}
						outputName="Second"
						mode="dmx"
						direct
					/>
				</ToastProvider>
			</ModalProvider>,
		);
		const main = await screen.findByRole("article", {
			name: "Main DMX input settings",
		});
		const other = await screen.findByRole("article", {
			name: "Second DMX input settings",
		});
		expect(first.writes).toEqual([]);
		expect(second.writes).toEqual([]);
		vi.useFakeTimers();
		fireEvent.change(within(main).getByLabelText("Universe"), {
			target: { value: "7" },
		});
		fireEvent.change(within(main).getByLabelText("Universe"), {
			target: { value: "8" },
		});
		fireEvent.change(within(other).getByLabelText("Universe"), {
			target: { value: "9" },
		});
		await act(async () => view.unmount());
		expect(first.writes).toHaveLength(1);
		expect(second.writes).toHaveLength(1);
		expect(first.writes[0]).toMatchObject({ universe: 8 });
		expect(second.writes[0]).toMatchObject({ universe: 9 });
	});

	it("reports a flushed output refusal after navigation without claiming persistence", async () => {
		const output = stubOutputConfiguration();
		const storedUniverse = output.configuration.universe;
		const base = globalThis.fetch;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				if (String(input).endsWith("/configuration/update"))
					return new Response(
						JSON.stringify({
							code: "output-invalid",
							message: "Output protocol could not be saved",
						}),
						{ status: 400, headers: { "content-type": "application/json" } },
					);
				return base(input, init);
			}),
		);
		renderSettings();
		const article = await screen.findByRole("article", {
			name: "Main DMX input settings",
		});
		vi.useFakeTimers();
		fireEvent.change(within(article).getByLabelText("Universe"), {
			target: { value: "7" },
		});
		fireEvent.click(screen.getByRole("tab", { name: "Picture" }));
		await act(async () => {});
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Output protocol could not be saved",
		);
		expect(output.configuration.universe).toBe(storedUniverse);
	});

	it("says why a refused change was not applied", async () => {
		stubSettingsServer({
			refuseWrites: {
				code: "network-invalid",
				message: "citpListen is not an address and port, such as 0.0.0.0:4809",
				status: 400,
			},
		});
		renderSettings();
		const artNet = await screen.findByLabelText("Art-Net");
		await userEvent.clear(artNet);
		await userEvent.type(artNet, "invalid");

		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("citpListen is not an address");
		expect(alert).toHaveClass("media-toast");
		expect(alert.closest(".ui-window-header")).toBeNull();
		expect(
			within(screen.getByRole("article", { name: "Network" })).getByRole(
				"status",
			),
		).toHaveTextContent("Not saved");
	});
});

function renderSettings() {
	return render(
		<ModalProvider>
			<ToastProvider>
				<SettingsPage />
			</ToastProvider>
		</ModalProvider>,
	);
}

type OutputConfigurationValues = {
	targetKind: "monitor" | "off-screen";
	monitorBy: "index" | "name" | null;
	monitorValue: string | null;
	fullscreen: boolean;
	width: number;
	height: number;
	presentation: "display-synchronized" | "fixed-fps" | "unlocked";
	framesPerSecond: number | null;
	soundOutputKind: "disabled" | "system-default" | "device";
	soundOutputName: string | null;
	personality: "two-layers" | "eight-layers";
	protocol: "art-net" | "sacn";
	universe: number;
	startAddress: number;
};

type OutputConfiguration = OutputConfigurationValues & {
	id: string;
	name: string;
	tempoSource?: "playback-bpm-channel" | "speed-group";
	speedGroup?: number | null;
	availableMonitors: Array<{
		index: number;
		name: string;
		width: number;
		height: number;
		refreshMillihertz: number | null;
	}>;
	availableSoundOutputs: string[];
	takesEffectOnRestart: boolean;
	active: OutputConfigurationValues;
	picturePendingRestart: boolean;
	soundPendingRestart: boolean;
	dmxPendingRestart: boolean;
};

function stubOutputConfiguration(overrides: Partial<OutputConfiguration> = {}) {
	stubServer();
	const active = activeOutputConfiguration();
	const configuration: OutputConfiguration = {
		id: "11111111-1111-4111-8111-111111111111",
		name: "Main",
		...active,
		availableMonitors: [
			{
				index: 0,
				name: "Built-in Display",
				width: 2560,
				height: 1600,
				refreshMillihertz: 60_000,
			},
			{
				index: 1,
				name: "Stage Projector",
				width: 3840,
				height: 2160,
				refreshMillihertz: 59_940,
			},
		],
		availableSoundOutputs: ["Display 2", "USB Audio CODEC"],
		takesEffectOnRestart: true,
		active,
		picturePendingRestart: false,
		soundPendingRestart: false,
		dmxPendingRestart: false,
		...overrides,
	};
	return installOutputConfiguration(configuration);
}

function stubSettingsServer(overrides: Parameters<typeof stubServer>[0] = {}) {
	const server = stubServer(overrides);
	const active = activeOutputConfiguration();
	installOutputConfiguration({
		id: "11111111-1111-4111-8111-111111111111",
		name: "Main",
		...active,
		availableMonitors: [
			{
				index: 0,
				name: "Built-in Display",
				width: 2560,
				height: 1600,
				refreshMillihertz: 60_000,
			},
			{
				index: 1,
				name: "Stage Projector",
				width: 3840,
				height: 2160,
				refreshMillihertz: 59_940,
			},
		],
		availableSoundOutputs: ["Display 2", "USB Audio CODEC"],
		takesEffectOnRestart: true,
		active,
		picturePendingRestart: false,
		soundPendingRestart: false,
		dmxPendingRestart: false,
	});
	return server;
}

function installOutputConfiguration(configuration: OutputConfiguration) {
	const baseFetch = globalThis.fetch;
	const writes: Array<Record<string, unknown>> = [];

	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const path = String(input).replace("/api/v2", "");
			if (path === `/outputs/${configuration.id}/configuration`) {
				return new Response(JSON.stringify(configuration), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			if (path === `/outputs/${configuration.id}/configuration/update`) {
				const body = JSON.parse(String(init?.body ?? "{}"));
				writes.push(body);
				Object.assign(configuration, body);
				configuration.picturePendingRestart = pictureValuesDiffer(
					configuration,
					configuration.active,
				);
				configuration.soundPendingRestart =
					configuration.soundOutputKind !==
						configuration.active.soundOutputKind ||
					configuration.soundOutputName !==
						configuration.active.soundOutputName;
				// The DMX address is rerouted live; only the personality waits.
				configuration.dmxPendingRestart =
					configuration.personality !== configuration.active.personality;
				return new Response(JSON.stringify(configuration), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return baseFetch(input, init);
		}),
	);

	return { configuration, writes };
}

function activeOutputConfiguration(): OutputConfigurationValues {
	return {
		targetKind: "off-screen",
		monitorBy: null,
		monitorValue: null,
		fullscreen: false,
		width: 1920,
		height: 1080,
		presentation: "display-synchronized",
		framesPerSecond: null,
		soundOutputKind: "disabled",
		soundOutputName: null,
		personality: "eight-layers",
		protocol: "art-net",
		universe: 0,
		startAddress: 1,
	};
}

function pictureValuesDiffer(
	configuration: OutputConfigurationValues,
	active: OutputConfigurationValues,
) {
	return (
		configuration.targetKind !== active.targetKind ||
		configuration.monitorBy !== active.monitorBy ||
		configuration.monitorValue !== active.monitorValue ||
		configuration.fullscreen !== active.fullscreen ||
		configuration.width !== active.width ||
		configuration.height !== active.height ||
		configuration.presentation !== active.presentation ||
		configuration.framesPerSecond !== active.framesPerSecond
	);
}

async function choose(current: string, next: string) {
	await userEvent.click(screen.getByRole("button", { name: current }));
	await userEvent.click(screen.getByRole("option", { name: next }));
}

async function replaceNumber(label: string, value: string) {
	const field = screen.getByLabelText(label);
	await userEvent.clear(field);
	await userEvent.type(field, value);
}

async function openSettings(
	name: "Libraries" | "Picture" | "Sound" | "Network & DMX" | "Logs",
) {
	await userEvent.click(screen.getByRole("tab", { name }));
}
