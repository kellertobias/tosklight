import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { ModalLayer, ModalProvider } from "@tosklight/ui/modals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupSettingsDialog } from "./GroupSettingsDialog";
import type { Group } from "./model";
import {
	defaultSpatialMapping,
	type SpatialSelectionShape,
} from "./spatialMapping";

const manage = vi.fn();
const settings = vi.fn();
const managementActions = { manage, settings };
let managementAvailable = true;
vi.mock("../../features/groupManagement/GroupManagementProvider", () => ({
	useGroupManagement: () => (managementAvailable ? managementActions : null),
}));

function group(overrides: Record<string, unknown> = {}): Group {
	return {
		kind: "group",
		id: "4",
		revision: 7,
		updated_at: "",
		body: {
			name: "Front Truss",
			color: "#718596",
			icon: "◇",
			fixtures: ["fixture-1", "fixture-2"],
			programming: {},
			...overrides,
		},
	} as Group;
}

function renderDialog(target = group(), onClose = vi.fn()) {
	return render(
		<ModalProvider>
			<GroupSettingsDialog group={target} groups={[target]} onClose={onClose} />
		</ModalProvider>,
	);
}

function settingsSnapshot(target = group()) {
	const mapping = target.body.mapping ?? null;
	return {
		showId: "11111111-1111-4111-8111-111111111111",
		showRevision: 12,
		group: { id: target.id, revision: target.revision, object: target },
		resolvedSpatial: {
			source_order: target.body.fixtures,
			effective_mapping: mapping,
			mapping_provenance: mapping ? { type: "local" } : { type: "none" },
			ordered_fixture_ids: target.body.fixtures,
			projected_positions: [],
			ranks: [],
			rank_count: target.body.fixtures.length,
			warnings: [],
		},
	};
}

function phaseShape(
	type: SpatialSelectionShape["type"],
): SpatialSelectionShape {
	switch (type) {
		case "grid":
			return { type, angle_degrees: 45, direction: "ascending" };
		case "radial":
			return { type, center_u: -1, center_v: 2, direction: "inward" };
		case "radar":
			return {
				type,
				center_u: 3,
				center_v: 4,
				start_angle_degrees: 90,
				sweep: "counter_clockwise",
			};
	}
}

function phaseLabel(type: SpatialSelectionShape["type"]) {
	return { grid: "Grid", radial: "Radial", radar: "Radar" }[type];
}

describe("Group settings modal", () => {
	afterEach(() => cleanup());
	beforeEach(() => {
		managementAvailable = true;
		settings.mockReset().mockResolvedValue(settingsSnapshot());
		manage.mockReset().mockResolvedValue({
			status: "changed",
			group: { revision: 8 },
			showRevision: 13,
			persistenceWarning: null,
		});
	});

	it("waits for one successful Enter write even during a repeated press or blur", async () => {
		const close = vi.fn();
		let resolve: ((result: unknown) => void) | undefined;
		manage.mockReturnValueOnce(
			new Promise((done) => {
				resolve = done;
			}),
		);
		renderDialog(group(), close);
		const name = screen.getByLabelText("Group name");
		fireEvent.change(name, { target: { value: "  Front wash  " } });
		fireEvent.keyDown(name, { key: "Enter", isComposing: true });
		fireEvent.keyDown(name, { key: "Enter", ctrlKey: true });
		expect(manage).not.toHaveBeenCalled();
		fireEvent.keyDown(name, { key: "Enter" });
		fireEvent.keyDown(window, { key: "Enter", repeat: true });
		fireEvent.blur(name);
		await waitFor(() => expect(manage).toHaveBeenCalledOnce());
		expect(manage.mock.calls[0][0].operation.properties.name).toBe(
			"Front wash",
		);
		expect(close).not.toHaveBeenCalled();
		resolve?.({ group: { revision: 8 }, showRevision: 13 });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledOnce();
	});

	it("keeps an invalid, rejected, or unsaved name for correction and retry", async () => {
		const close = vi.fn();
		renderDialog(group(), close);
		const name = screen.getByLabelText("Group name");
		fireEvent.change(name, { target: { value: "  " } });
		fireEvent.keyDown(name, { key: "Enter" });
		expect(screen.getByText(/must not be empty/)).toBeInTheDocument();
		expect(manage).not.toHaveBeenCalled();
		manage.mockRejectedValueOnce(new Error("offline"));
		fireEvent.change(name, { target: { value: "Wash" } });
		fireEvent.keyDown(name, { key: "Enter" });
		expect(
			await screen.findByText(/Change was not accepted/),
		).toBeInTheDocument();
		expect(name).toHaveValue("Wash");
		manage.mockResolvedValueOnce({
			group: { revision: 8 },
			showRevision: 13,
			persistenceWarning: "Disk full",
		});
		fireEvent.keyDown(name, { key: "Enter" });
		expect(await screen.findByText("Disk full")).toBeInTheDocument();
		expect(close).not.toHaveBeenCalled();
		fireEvent.keyDown(name, { key: "Enter" });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
	});

	it("does not close behind a new modal when the Enter write completes", async () => {
		const close = vi.fn();
		let resolve: ((result: unknown) => void) | undefined;
		manage.mockReturnValueOnce(
			new Promise((done) => {
				resolve = done;
			}),
		);
		const target = group();
		const content = (nested: boolean) => (
			<ModalProvider>
				<GroupSettingsDialog group={target} groups={[target]} onClose={close} />
				{nested && (
					<ModalLayer ariaLabel="Nested editor" onClose={vi.fn()}>
						Editing
					</ModalLayer>
				)}
			</ModalProvider>
		);
		const dialog = render(content(false));
		const name = screen.getByLabelText("Group name");
		fireEvent.change(name, { target: { value: "Wash" } });
		fireEvent.keyDown(name, { key: "Enter" });
		await waitFor(() => expect(manage).toHaveBeenCalledOnce());
		dialog.rerender(content(true));
		resolve?.({ group: { revision: 8 }, showRevision: 13 });
		await waitFor(() => expect(name).toBeEnabled());
		expect(close).not.toHaveBeenCalled();
		dialog.rerender(content(false));
		expect(close).not.toHaveBeenCalled();
		fireEvent.keyDown(name, { key: "Enter" });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledOnce();
	});

	it("finishes a Master edit in flight instead of toggling the focused mode again", async () => {
		const close = vi.fn();
		const target = group();
		let resolve: ((result: unknown) => void) | undefined;
		manage.mockReturnValueOnce(
			new Promise((done) => {
				resolve = done;
			}),
		);
		renderDialog(target, close);
		fireEvent.click(screen.getByRole("tab", { name: "Master" }));
		const mode = screen.getByRole("radio", { name: "LoTP" });
		fireEvent.click(mode);
		await waitFor(() => expect(manage).toHaveBeenCalledOnce());
		fireEvent.keyDown(window, { key: "Enter" });
		expect(close).not.toHaveBeenCalled();
		resolve?.({
			group: { revision: 8, object: group({ group_master_mode: "lotp" }) },
			showRevision: 13,
		});
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledOnce();
	});

	it("validates the typed projection angle before closing", async () => {
		const close = vi.fn();
		renderDialog(group(), close);
		fireEvent.click(screen.getByRole("tab", { name: "Projection" }));
		const angle = screen.getByLabelText("Rotation");
		fireEvent.change(angle, { target: { value: "300" } });
		fireEvent.keyDown(angle, { key: "Enter" });
		expect(screen.getByText(/Enter an angle/)).toBeInTheDocument();
		expect(angle).toHaveValue("300");
		expect(close).not.toHaveBeenCalled();
		expect(manage).not.toHaveBeenCalled();
		fireEvent.change(angle, { target: { value: "30" } });
		fireEvent.keyDown(angle, { key: "Enter" });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledOnce();
		expect(
			manage.mock.calls[0][0].operation.mapping.projection.rotation_degrees,
		).toBe(30);
	});

	it("closes after an icon edit without re-opening the picker or writing twice", async () => {
		const close = vi.fn();
		renderDialog(group(), close);
		const choose = screen.getByRole("button", { name: "Choose icon" });
		fireEvent.click(choose);
		const icon = document.querySelector<HTMLButtonElement>(".ui-icon-grid button:not(.is-active)")!;
		fireEvent.click(icon);
		await waitFor(() => expect(choose).toBeEnabled());
		expect(manage).toHaveBeenCalledOnce();
		expect(fireEvent.keyDown(choose, { key: "Enter", repeat: true })).toBe(false);
		expect(close).not.toHaveBeenCalled();
		fireEvent.keyDown(choose, { key: "Enter" });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledOnce();
	});

	it("keeps the name when settings are unavailable", async () => {
		const close = vi.fn();
		managementAvailable = false;
		renderDialog(group(), close);
		const name = screen.getByLabelText("Group name");
		fireEvent.change(name, { target: { value: "Wash" } });
		fireEvent.keyDown(name, { key: "Enter" });
		expect(await screen.findByText(/unavailable/)).toBeInTheDocument();
		expect(name).toHaveValue("Wash");
		expect(close).not.toHaveBeenCalled();
		expect(manage).not.toHaveBeenCalled();
	});

	it("only closes after the nested keyboard has returned the edited name", async () => {
		const close = vi.fn();
		renderDialog(group(), close);
		fireEvent.click(screen.getByRole("button", { name: "Open keyboard" }));
		fireEvent.keyDown(window, { key: "X" });
		fireEvent.keyDown(window, { key: "Enter" });
		expect(screen.getAllByRole("dialog")).toHaveLength(1);
		expect(close).not.toHaveBeenCalled();
		expect(manage).not.toHaveBeenCalled();
		fireEvent.keyDown(window, { key: "Enter" });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledOnce();
		expect(manage.mock.calls[0][0].operation.properties.name).toContain("X");
	});

	it("leaves color and icon pickers in charge and closes after focus returns", async () => {
		const close = vi.fn();
		renderDialog(group(), close);
		const choose = screen.getByRole("button", { name: "Choose icon" });
		fireEvent.click(choose);
		fireEvent.keyDown(window, { key: "Enter" });
		expect(close).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Close Choose icon" }));
		const color = screen.getByText("#718596").closest("button")!;
		fireEvent.click(color);
		fireEvent.keyDown(screen.getByLabelText("Custom hex"), { key: "Enter" });
		expect(close).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("option", { name: "Use color #ef4444" }));
		await waitFor(() => expect(color).toBeEnabled());
		fireEvent.keyDown(color, { key: "Enter" });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledOnce();
	});

	it("honors the nested number pad and direction selector before closing Phase", async () => {
		const close = vi.fn();
		const target = group({ mapping: defaultSpatialMapping() });
		settings.mockResolvedValue(settingsSnapshot(target));
		renderDialog(target, close);
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		fireEvent.click(screen.getByRole("button", { name: "Open number pad" }));
		fireEvent.keyDown(window, { key: "9" });
		fireEvent.keyDown(window, { key: "Enter" });
		await waitFor(() => expect(manage).toHaveBeenCalledOnce());
		await waitFor(() =>
			expect(screen.getByLabelText("Grid angle")).toBeEnabled(),
		);
		const direction = screen.getByRole("button", { name: "Rank direction" });
		fireEvent.click(direction);
		fireEvent.keyDown(window, { key: "ArrowDown" });
		fireEvent.keyDown(window, { key: "Enter" });
		await waitFor(() => expect(manage).toHaveBeenCalledTimes(2));
		expect(close).not.toHaveBeenCalled();
		fireEvent.keyDown(window, { key: "Enter" });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledTimes(2);
	});

	it("retains a failed numeric Enter and retries the operator's draft", async () => {
		const close = vi.fn();
		const target = group({ mapping: defaultSpatialMapping() });
		settings.mockResolvedValue(settingsSnapshot(target));
		renderDialog(target, close);
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		const angle = screen.getByLabelText("Grid angle");
		fireEvent.change(angle, { target: { value: "-" } });
		fireEvent.keyDown(angle, { key: "Enter" });
		expect(await screen.findByText(/finite number/)).toBeInTheDocument();
		expect(manage).not.toHaveBeenCalled();
		manage.mockResolvedValueOnce(null);
		fireEvent.change(angle, { target: { value: "47" } });
		fireEvent.keyDown(angle, { key: "Enter" });
		expect(
			await screen.findByText(/Change was not accepted/),
		).toBeInTheDocument();
		expect(close).not.toHaveBeenCalled();
		const restored = screen.getByLabelText("Grid angle");
		expect(restored).toHaveValue("47");
		fireEvent.keyDown(restored, { key: "Enter" });
		await waitFor(() => expect(close).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledTimes(2);
		expect(manage.mock.calls[1][0].operation.mapping.shape.angle_degrees).toBe(
			47,
		);
	});

	it("reconciles mapping provenance and ranks from the authoritative settings snapshot", async () => {
		settings.mockResolvedValue({
			showId: "11111111-1111-4111-8111-111111111111",
			showRevision: 12,
			group: { id: "4", revision: 9, object: group() },
			resolvedSpatial: {
				source_order: ["11111111-1111-4111-8111-111111111111"],
				effective_mapping: defaultSpatialMapping(),
				mapping_provenance: {
					type: "inherited",
					source_group_ids: ["2"],
				},
				ordered_fixture_ids: ["11111111-1111-4111-8111-111111111111"],
				projected_positions: [
					{
						fixture_id: "11111111-1111-4111-8111-111111111111",
						u: 1.25,
						v: -2.5,
					},
				],
				ranks: [
					{
						fixture_id: "11111111-1111-4111-8111-111111111111",
						rank: 0,
					},
				],
				rank_count: 1,
				warnings: [],
			},
		});
		renderDialog();
		// The Phase preview plots the authoritative projected positions rather than listing
		// them, so the snapshot is read through the picture the operator actually looks at.
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		const preview = await screen.findByRole("img", {
			name: /Phase order across the projected plane/,
		});
		const plotted = preview.querySelectorAll("circle.phase-order-fixture");
		expect(plotted).toHaveLength(1);
		// One rank out of one, so the only fixture sits at the black end of the shading.
		expect(plotted[0]?.getAttribute("fill")).toBe("hsl(0 0% 0.0%)");
		expect(screen.getByText(/1 rank/)).toBeInTheDocument();
		expect(settings).toHaveBeenCalledWith("4");
	});

	it.each(["grid", "radial", "radar"] as const)(
		"reopens the saved %s Phase shape without writing",
		async (type) => {
			const shape = phaseShape(type);
			const target = group({ mapping: { ...defaultSpatialMapping(), shape } });
			settings.mockResolvedValue(settingsSnapshot(target));
			const mode = phaseLabel(type);
			const first = renderDialog(target);
			fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
			await waitFor(() =>
				expect(screen.getByRole("radio", { name: mode })).toHaveAttribute(
					"aria-checked",
					"true",
				),
			);
			expect(
				screen.getByLabelText(type === "grid" ? "Grid angle" : "Centre U"),
			).toHaveValue(type === "grid" ? "45" : type === "radial" ? "-1" : "3");
			first.unmount();
			renderDialog(target);
			fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
			await waitFor(() =>
				expect(screen.getByRole("radio", { name: mode })).toHaveAttribute(
					"aria-checked",
					"true",
				),
			);
			expect(manage).not.toHaveBeenCalled();
		},
	);

	it.each(["grid", "radial", "radar"] as const)(
		"shows an inherited %s Phase shape without taking ownership",
		async (type) => {
			const target = group();
			const snapshot = settingsSnapshot(target);
			const shape = phaseShape(type);
			settings.mockResolvedValue({
				...snapshot,
				resolvedSpatial: {
					...snapshot.resolvedSpatial,
					effective_mapping: { ...defaultSpatialMapping(), shape },
					mapping_provenance: { type: "inherited", source_group_ids: ["2"] },
				},
			});
			renderDialog(target);
			fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
			await waitFor(() =>
				expect(screen.getByRole("radio", { name: phaseLabel(type) })).toHaveAttribute(
					"aria-checked",
					"true",
				),
			);
			expect(manage).not.toHaveBeenCalled();
		},
	);

	it.each(["local", "inherited"] as const)(
		"keeps the current %s shape parameters when its selected mode is pressed again",
		async (origin) => {
			const shape = phaseShape(origin === "local" ? "grid" : "radial");
			const mapping = { ...defaultSpatialMapping(), shape };
			const target = group(origin === "local" ? { mapping } : {});
			const snapshot = settingsSnapshot(target);
			settings.mockResolvedValue({
				...snapshot,
				resolvedSpatial: {
					...snapshot.resolvedSpatial,
					effective_mapping: mapping,
					mapping_provenance: origin === "local"
						? { type: "local", group_id: target.id }
						: { type: "inherited", source_group_ids: ["2"] },
				},
			});
			renderDialog(target);
			fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
			const mode = screen.getByRole("radio", { name: phaseLabel(shape.type) });
			await waitFor(() => expect(mode).toHaveAttribute("aria-checked", "true"));
			const field = screen.getByLabelText(
				origin === "local" ? "Grid angle" : "Centre U",
			);
			expect(field).toHaveValue(origin === "local" ? "45" : "-1");
			fireEvent.click(mode);
			await waitFor(() => expect(manage).not.toHaveBeenCalled());
			expect(field).toHaveValue(origin === "local" ? "45" : "-1");
		},
	);

	it("adopts a delayed authoritative Phase shape without an unintended mapping write", async () => {
		const target = group();
		let resolveSettings:
			| ((value: ReturnType<typeof settingsSnapshot>) => void)
			| undefined;
		settings.mockReturnValue(
			new Promise<ReturnType<typeof settingsSnapshot>>((resolve) => {
				resolveSettings = resolve;
			}),
		);
		renderDialog(target);
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		expect(screen.getByText(/Group.s source order/)).toBeInTheDocument();
		const mapped = group({
			mapping: {
				...defaultSpatialMapping(),
				shape: { type: "radial", center_u: -3, center_v: 4, direction: "inward" },
			},
		});
		resolveSettings?.(settingsSnapshot(mapped));
		await waitFor(() =>
			expect(screen.getByRole("radio", { name: "Radial" })).toHaveAttribute(
				"aria-checked",
				"true",
			),
		);
		expect(screen.getByLabelText("Centre U")).toHaveValue("-3");
		expect(manage).not.toHaveBeenCalled();
	});

	it("updates a visible field when delayed authority changes the current shape's parameters", async () => {
		const target = group({ mapping: defaultSpatialMapping() });
		let resolveSettings:
			| ((value: ReturnType<typeof settingsSnapshot>) => void)
			| undefined;
		settings.mockReturnValue(
			new Promise<ReturnType<typeof settingsSnapshot>>((resolve) => {
				resolveSettings = resolve;
			}),
		);
		renderDialog(target);
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		expect(screen.getByLabelText("Grid angle")).toHaveValue("0");
		const authoritative = group({
			mapping: {
				...defaultSpatialMapping(),
				shape: phaseShape("grid"),
			},
		});
		resolveSettings?.(settingsSnapshot(authoritative));
		await waitFor(() =>
			expect(screen.getByLabelText("Grid angle")).toHaveValue("45"),
		);
		expect(manage).not.toHaveBeenCalled();
	});

	it("repairs a visible same-shape numeric field from authoritative values after a rejected edit", async () => {
		const target = group({ mapping: defaultSpatialMapping() });
		const authoritative = group({
			mapping: {
				...defaultSpatialMapping(),
				shape: phaseShape("grid"),
			},
		});
		settings.mockResolvedValueOnce(settingsSnapshot(target))
			.mockResolvedValue(settingsSnapshot(authoritative));
		manage.mockResolvedValue(null);
		renderDialog(target);
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		await waitFor(() => expect(settings).toHaveBeenCalledOnce());
		const angle = screen.getByLabelText("Grid angle");
		fireEvent.change(angle, { target: { value: "90" } });
		fireEvent.blur(angle);
		await waitFor(() => expect(settings).toHaveBeenCalledTimes(2));
		await waitFor(() =>
			expect(screen.getByLabelText("Grid angle")).toHaveValue("45"),
		);
		expect(manage).toHaveBeenCalledOnce();
	});

	it("has General, Master, Projection, and Phase plus an X close control", () => {
		renderDialog();
		const dialog = screen.getByRole("dialog", { name: "Group 4 settings" });
		expect(
			within(dialog)
				.getAllByRole("tab")
				.map((tab) => tab.textContent),
		).toEqual(["General", "Master", "Projection", "Phase"]);
		expect(
			within(dialog).getByRole("button", { name: "Close settings" }),
		).toBeInTheDocument();
		for (const retired of [
			"Select live group",
			"Select frozen group",
			"Replace membership with selection",
			"Undo membership/programming change",
		])
			expect(within(dialog).queryByText(retired)).toBeNull();
		expect(
			within(dialog).queryByRole("button", { name: /Apply|Save|Cancel/ }),
		).toBeNull();
	});

	it("defaults legacy Groups to HTP and saves LoTP through a revisioned mode edit", async () => {
		const saved = { ...group({ group_master_mode: "lotp" }), revision: 8 };
		const savedSettings = settingsSnapshot(saved);
		manage.mockResolvedValue({
			status: "changed",
			group: savedSettings.group,
			showRevision: 13,
			persistenceWarning: null,
		});
		const dialog = renderDialog();
		fireEvent.click(screen.getByRole("tab", { name: "Master" }));
		const htp = screen.getByRole("radio", { name: "HTP" });
		const lotp = screen.getByRole("radio", { name: "LoTP" });
		expect(htp).toHaveAttribute("aria-checked", "true");
		fireEvent.click(htp);
		expect(manage).not.toHaveBeenCalled();
		fireEvent.click(lotp);
		await waitFor(() => expect(lotp).toHaveAttribute("aria-checked", "true"));
		expect(manage).toHaveBeenCalledExactlyOnceWith({
			objectId: "4",
			expectedObjectRevision: 7,
			expectedShowRevision: 12,
			operation: { type: "set_master_mode", mode: "lotp" },
		});

		dialog.unmount();
		settings.mockResolvedValue(savedSettings);
		renderDialog();
		fireEvent.click(screen.getByRole("tab", { name: "Master" }));
		await waitFor(() =>
			expect(screen.getByRole("radio", { name: "LoTP" })).toHaveAttribute(
				"aria-checked",
				"true",
			),
		);
		expect(manage).toHaveBeenCalledOnce();
	});

	it("saves a General field immediately with the observed revision", async () => {
		renderDialog();
		const status = document.querySelector(".group-settings-status");
		expect(status).toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("Group name"), {
			target: { value: "FOH Movers" },
		});
		fireEvent.blur(screen.getByLabelText("Group name"));

		await waitFor(() =>
			expect(manage).toHaveBeenCalledWith({
				objectId: "4",
				expectedObjectRevision: 7,
				expectedShowRevision: 12,
				operation: {
					type: "update_properties",
					properties: {
						name: "FOH Movers",
						color: "#718596",
						icon: "◇",
					},
				},
			}),
		);
		expect(document.querySelector(".group-settings-status")).toBe(status);
		expect(screen.queryByText("Saved.")).toBeNull();
	});

	it("shows the projection without enabling writes when the typed server action is absent", () => {
		managementAvailable = false;
		renderDialog(group({ mapping: defaultSpatialMapping() }));
		fireEvent.click(screen.getByRole("tab", { name: "Projection" }));
		expect(
			screen.getByText(/revisioned Group mapping action/),
		).toBeInTheDocument();
		// Everything that would write is unusable, but the values are still readable.
		expect(screen.getByRole("button", { name: "Top" })).toBeDisabled();
		expect(screen.getByRole("radio", { name: "Cylindrical" })).toBeDisabled();
		expect(screen.getByLabelText("Azimuth")).toBeDisabled();
	});

	it("gives Projection type a full row and separates position from direction", () => {
		const base = defaultSpatialMapping();
		const mapping = {
			...base,
			projection: {
				...base.projection,
				kind: "cylindrical" as const,
				preset: null,
			},
		};
		const target = group({ mapping });
		settings.mockResolvedValue(settingsSnapshot(target));
		renderDialog(target);
		fireEvent.click(screen.getByRole("tab", { name: "Projection" }));

		const projectionType = document.querySelector(".group-projection-kinds");
		expect(projectionType).toBeInTheDocument();
		expect(
			projectionType?.closest(".group-mapping-fields"),
		).toBeInTheDocument();

		const position = screen.getByRole("group", { name: "Position" });
		const direction = screen.getByRole("group", { name: "Direction" });
		expect(within(position).getByLabelText("Position X")).toBeInTheDocument();
		expect(within(position).getByLabelText("Position Y")).toBeInTheDocument();
		expect(within(position).getByLabelText("Position Z")).toBeInTheDocument();
		expect(
			within(position).queryByRole("button", { name: "Decrease value" }),
		).toBeNull();
		expect(within(position).queryByLabelText("Azimuth")).toBeNull();
		expect(within(direction).getByLabelText("Azimuth")).toBeInTheDocument();
		expect(within(direction).getByLabelText("Elevation")).toBeInTheDocument();
		expect(within(direction).getByLabelText("Rotation")).toBeInTheDocument();
		expect(within(direction).queryByLabelText("Position X")).toBeNull();
	});

	it("changes projection kind immediately while its revisioned save is in flight", async () => {
		const base = defaultSpatialMapping();
		const mapping = {
			...base,
			projection: { ...base.projection, kind: "cylindrical" as const },
		};
		const target = group({ mapping });
		settings.mockResolvedValue(settingsSnapshot(target));
		let settleSave: ((value: unknown) => void) | undefined;
		manage.mockReturnValueOnce(
			new Promise((resolve) => {
				settleSave = resolve;
			}),
		);
		renderDialog(target);
		fireEvent.click(screen.getByRole("tab", { name: "Projection" }));
		await waitFor(() => expect(settings).toHaveBeenCalled());

		fireEvent.click(screen.getByRole("radio", { name: "Planar" }));

		expect(screen.getByRole("radio", { name: "Planar" })).toHaveAttribute(
			"aria-checked",
			"true",
		);
		expect(screen.getByLabelText("Azimuth")).toBeInTheDocument();
		expect(screen.queryByLabelText("Position X")).toBeNull();
		expect(manage).toHaveBeenCalledWith(
			expect.objectContaining({
				operation: expect.objectContaining({
					type: "set_spatial_mapping",
					mapping: expect.objectContaining({
						projection: expect.objectContaining({ kind: "planar" }),
					}),
				}),
			}),
		);
		settleSave?.({
			status: "changed",
			group: { revision: 8 },
			showRevision: 13,
			persistenceWarning: null,
		});
	});

	it("keeps stable-height containers while Projection and Phase variants change", async () => {
		const base = defaultSpatialMapping();
		const mapping = {
			...base,
			projection: { ...base.projection, kind: "cylindrical" as const },
		};
		const target = group({ mapping });
		settings.mockResolvedValue(settingsSnapshot(target));
		renderDialog(target);

		fireEvent.click(screen.getByRole("tab", { name: "Projection" }));
		await waitFor(() => expect(settings).toHaveBeenCalled());
		const projection = document.querySelector(".group-projection-fields");
		expect(projection).toBeInTheDocument();
		for (const kind of ["Planar", "Spherical", "Cylindrical"]) {
			fireEvent.click(screen.getByRole("radio", { name: kind }));
			expect(document.querySelector(".group-projection-fields")).toBe(
				projection,
			);
		}

		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		const phase = document.querySelector(".group-phase-fields");
		expect(phase).toBeInTheDocument();
		for (const shape of ["Radial", "Radar", "Grid"]) {
			fireEvent.click(screen.getByRole("radio", { name: shape }));
			expect(document.querySelector(".group-phase-fields")).toBe(phase);
		}
	});

	it("keeps six Planar presets in three paired rows and compact stepped directions", async () => {
		const target = group({ mapping: defaultSpatialMapping() });
		settings.mockResolvedValue(settingsSnapshot(target));
		renderDialog(target);
		fireEvent.click(screen.getByRole("tab", { name: "Projection" }));
		const presets = screen.getByRole("group", { name: "Presets" });
		const direction = screen.getByRole("group", { name: "Direction" });
		expect(
			within(presets)
				.getAllByRole("button")
				.map((button) => button.textContent),
		).toEqual(["Top", "Bottom", "Front", "Back", "Left", "Right"]);
		expect(
			presets.querySelector(".group-projection-presets"),
		).toBeInTheDocument();
		const azimuth = screen
			.getByLabelText("Azimuth")
			.closest<HTMLElement>(".ui-form-field")!;
		fireEvent.click(
			within(azimuth).getByRole("button", { name: "Decrease value" }),
		);
		await waitFor(() => expect(manage).toHaveBeenCalled());

		manage.mockClear();
		fireEvent.click(
			within(azimuth).getByRole("button", { name: "Open number pad" }),
		);
		fireEvent.click(screen.getByRole("button", { name: "9" }));
		fireEvent.click(screen.getByRole("button", { name: "ENTER" }));
		await waitFor(() =>
			expect(manage).toHaveBeenCalledWith(
				expect.objectContaining({
					operation: expect.objectContaining({
						type: "set_spatial_mapping",
						mapping: expect.objectContaining({
							projection: expect.objectContaining({
								view_direction: expect.any(Object),
							}),
						}),
					}),
				}),
			),
		);
	});

	it("shows truthful source order without fake ordering actions, and aligns actual Phase rows", async () => {
		const target = group();
		settings.mockResolvedValue(settingsSnapshot(target));
		renderDialog(target);
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		expect(screen.getByText("Selection Order")).toBeInTheDocument();
		expect(screen.getByText(/Group.s source order/)).toBeInTheDocument();
		expect(
			screen.queryByRole("radio", { name: "Selection Order" }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("radio", { name: "Fixture ID" }),
		).not.toBeInTheDocument();
		for (const label of ["Grid", "Radial", "Radar"])
			expect(screen.getByRole("radio", { name: label })).toHaveAttribute(
				"aria-checked",
				"false",
			);
		expect(screen.queryByLabelText("Grid angle")).not.toBeInTheDocument();
		expect(manage).not.toHaveBeenCalled();
		await waitFor(() => expect(settings).toHaveBeenCalledOnce());
		const preview = screen.getByLabelText("Phase preview");
		expect(within(preview).getByText(/Source order is active/)).toBeInTheDocument();
		expect(
			screen.queryByText("No fixture in this Group has a Stage position to order."),
		).not.toBeInTheDocument();
		settings.mockResolvedValue(settingsSnapshot(group({
			mapping: {
				...defaultSpatialMapping(),
				shape: {
					type: "radar",
					center_u: 0,
					center_v: 0,
					start_angle_degrees: 0,
					sweep: "clockwise",
				},
			},
		})));
		fireEvent.click(screen.getByRole("radio", { name: "Radar" }));
		await waitFor(() =>
			expect(document.querySelectorAll(".group-phase-row")).toHaveLength(2),
		);
		expect(screen.getByLabelText("Centre U")).toBeInTheDocument();
		expect(screen.getByLabelText("Sweep")).toBeInTheDocument();
		expect(
			screen.getByLabelText("Sweep").closest(".ui-form-field"),
		).toHaveClass("labels-top");
	});

	it("sends one complete revisioned mapping when a Phase shape changes", async () => {
		const target = group({ mapping: defaultSpatialMapping() });
		settings.mockResolvedValue(settingsSnapshot(target));
		renderDialog(target);
		fireEvent.click(screen.getByRole("tab", { name: "Phase" }));
		fireEvent.click(screen.getByRole("radio", { name: "Radial" }));

		await waitFor(() => expect(manage).toHaveBeenCalledOnce());
		expect(manage).toHaveBeenCalledWith({
			objectId: "4",
			expectedObjectRevision: 7,
			expectedShowRevision: 12,
			operation: expect.objectContaining({
				type: "set_spatial_mapping",
				mapping: expect.objectContaining({
					shape: {
						type: "radial",
						center_u: 0,
						center_v: 0,
						direction: "outward",
					},
				}),
			}),
		});
	});
});
