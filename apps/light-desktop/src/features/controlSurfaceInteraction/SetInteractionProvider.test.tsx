import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	clearProgrammingCommandError,
	reportProgrammingCommandError,
} from "../programmingInteraction/commandError";
import { registerControlSurfaceTarget } from "./registry";
import {
	type SetInteractionController,
	SetInteractionProvider,
	useSetInteraction,
} from "./SetInteractionProvider";

const mocks = vi.hoisted(() => ({
	replace: vi.fn(),
	reset: vi.fn(),
	execute: vi.fn(),
	assignGroupMaster: vi.fn(),
	command: { text: "" },
	groups: [
		{
			id: "4",
			revision: 12,
			kind: "group",
			updated_at: "",
			body: { name: "Front", fixtures: [] },
		},
	],
}));

vi.mock("../programmingInteraction/ProgrammingInteractionView", () => ({
	useProgrammingCommandLineActions: () => ({
		replace: mocks.replace,
		reset: mocks.reset,
		execute: mocks.execute,
	}),
	useProgrammingCommandLineView: () => mocks.command,
}));
vi.mock("../playbackTopology/PlaybackTopologyProvider", () => ({
	usePlaybackTopologyActions: () => ({
		assignGroupMaster: mocks.assignGroupMaster,
	}),
}));
vi.mock("../showObjects/ShowObjectsState", () => ({
	usePortableGroups: () => mocks.groups,
	useShowObjectCollectionsReady: () => true,
}));
vi.mock("../showObjects/ShowObjectsView", () => ({
	useShowObjectView: vi.fn(),
}));

let controller: SetInteractionController | null = null;

function Probe() {
	controller = useSetInteraction();
	return null;
}

function View({ children }: PropsWithChildren) {
	return (
		<SetInteractionProvider deskId="desk-a" showId="show-a">
			<Probe />
			{children}
		</SetInteractionProvider>
	);
}

function ScopedView({ deskId, showId }: { deskId: string; showId: string }) {
	return (
		<SetInteractionProvider deskId={deskId} showId={showId}>
			<Probe />
		</SetInteractionProvider>
	);
}

const playback = {
	addressing: "current_page" as const,
	pageNumber: 2,
	slot: 3,
	pageObjectId: "page-two",
	pageObjectRevision: 7,
	playbackObjectId: "playback-nine",
	playbackObjectRevision: 8,
};

describe("desk ASSIGN interaction owner", () => {
	afterEach(() => cleanup());
	beforeEach(() => {
		controller = null;
		mocks.replace.mockReset().mockResolvedValue(true);
		mocks.reset.mockReset().mockResolvedValue(undefined);
		mocks.execute
			.mockReset()
			.mockResolvedValue({ executed: true, report: "none" });
		mocks.assignGroupMaster
			.mockReset()
			.mockResolvedValue({ status: "changed" });
		mocks.command.text = "";
	});

	it("routes plain SET to Group settings without choosing a master source", async () => {
		const opened = vi.fn();
		const release = registerControlSurfaceTarget({
			id: "plain-set-group",
			priority: 1,
			accepts: ({ type }) => type === "open_group_settings",
			handle: opened,
		});
		try {
			render(<View />);
			await act(async () => { await controller?.arm("osc", "SET"); });
			expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("SET");
			await act(async () => {
				await controller?.chooseGroup({ objectId: "4", objectRevision: 12 }, "touch");
			});
			expect(opened).toHaveBeenCalledOnce();
			expect(controller?.state?.phase).toBe("idle");
			expect(mocks.assignGroupMaster).not.toHaveBeenCalled();
			expect(mocks.reset).toHaveBeenCalledOnce();
		} finally {
			release();
		}
	});

	it.each(["SET", "ASSIGN"])("adopts remote %s without echo and targets Playback settings", async (command) => {
		const opened = vi.fn();
		const release = registerControlSurfaceTarget({
			id: "remote-set-playback",
			priority: 1,
			accepts: ({ type }) => type === "open_playback_settings",
			handle: opened,
		});
		try {
			mocks.command.text = command;
			render(<View />);
			expect(controller?.state).toMatchObject({ phase: "set_armed", command });
			expect(mocks.replace).not.toHaveBeenCalled();
			await act(async () => { await controller?.choosePlayback(playback, "touch"); });
			expect(opened).toHaveBeenCalledOnce();
			expect(mocks.reset).toHaveBeenCalledOnce();
		} finally {
			release();
		}
	});

	it("assigns the explicit Group to one revision-guarded explicit-page Playback", async () => {
		render(<View />);
		await act(async () => {
			await controller?.arm("touch");
			await controller?.chooseGroup(
				{ objectId: "4", objectRevision: 12 },
				"touch",
			);
			await controller?.choosePlayback(
				{
					addressing: "explicit_page",
					pageNumber: 2,
					slot: 301,
					pageObjectId: "page-two",
					pageObjectRevision: 7,
				},
				"touch",
			);
		});
		expect(mocks.assignGroupMaster).toHaveBeenCalledWith(
			"4",
			12,
			{ page: 2, position: 301 },
			{
				expectedPageRevision: 7,
				expectedPageObjectId: "page-two",
			},
		);
		expect(controller?.state?.phase).toBe("idle");
	});

	it("assigns one explicit Group to one revision-guarded current-page Playback", async () => {
		render(<View />);
		await act(async () => {
			await controller?.arm("hardware");
		});
		expect(mocks.replace).toHaveBeenLastCalledWith("ASSIGN");

		await act(async () => {
			await controller?.chooseGroup(
				{ objectId: "4", objectRevision: 12 },
				"touch",
			);
		});
		expect(mocks.replace).toHaveBeenLastCalledWith("ASSIGN GROUP 4");

		await act(async () => {
			await controller?.choosePlayback(playback, "hardware");
		});
		expect(mocks.assignGroupMaster).toHaveBeenCalledWith(
			"4",
			12,
			{ page: 2, position: 3 },
			{
				expectedPageRevision: 7,
				expectedPageObjectId: "page-two",
			},
		);
		expect(controller?.state?.phase).toBe("idle");
	});

	it("routes bare ASSIGN plus Playback as explicit settings without consulting selection", async () => {
		const opened = vi.fn();
		const release = registerControlSurfaceTarget({
			id: "playback-settings-test",
			priority: 1,
			accepts: ({ type }) => type === "open_playback_settings",
			handle: opened,
		});
		render(<View />);
		await act(async () => {
			await controller?.arm("keyboard");
			await controller?.choosePlayback(
				{ ...playback, addressing: "explicit_page" },
				"keyboard",
			);
		});
		expect(opened).toHaveBeenCalledWith({
			type: "open_playback_settings",
			source: "keyboard",
			scope: {
				deskId: "desk-a",
				showId: "show-a",
				surfaceId: "desk-control-surface",
			},
			playback: { ...playback, addressing: "explicit_page" },
		});
		release();
	});

	it("executes an object source against the exact touched Playback address", async () => {
		const view = render(<View />);
		await act(async () => {
			await controller?.arm("touch");
		});
		mocks.command.text = "ASSIGN TIMECODE 7";
		view.rerender(<View />);
		await waitFor(() =>
			expect(controller?.state?.phase).toBe("object_source_pending"),
		);
		await act(async () => {
			await controller?.choosePlayback(
				{ ...playback, addressing: "explicit_page" },
				"hardware",
			);
		});
		expect(mocks.execute).toHaveBeenCalledWith(
			"ASSIGN TIMECODE 7 AT PBK 2 . 3",
		);
		expect(mocks.replace).toHaveBeenLastCalledWith(
			"ASSIGN TIMECODE 7 AT PBK 2 . 3",
		);
		expect(mocks.reset).toHaveBeenCalledOnce();
	});
	it.each([
		[
			"targetless Dynamics cannot be assigned directly to a Playback",
			"operator",
		],
		["Dynamic assignment task failed: database unavailable", "unexpected"],
	])("retains rejected touch assignment text and feedback: %s", async (message, kind) => {
		const view = render(<View />);
		await act(async () => {
			await controller?.arm("touch");
		});
		mocks.command.text = "ASSIGN DYNAMIC 31";
		view.rerender(<View />);
		await waitFor(() =>
			expect(controller?.state?.phase).toBe("object_source_pending"),
		);
		mocks.replace.mockImplementation(async (value: string) => {
			mocks.command.text = value;
			clearProgrammingCommandError();
			return true;
		});
		mocks.reset.mockImplementation(async () => {
			mocks.command.text = "FIXTURE";
			clearProgrammingCommandError();
			return true;
		});
		mocks.execute.mockImplementation(async () => {
			reportProgrammingCommandError(new Error(message));
			return { executed: false, report: "none" };
		});
		const dispatch = vi.spyOn(window, "dispatchEvent");
		await act(async () => {
			await controller?.choosePlayback(playback, "touch");
		});
		expect(mocks.command.text).toBe("ASSIGN DYNAMIC 31 AT PBK 2 . 3");
		expect(mocks.reset).not.toHaveBeenCalled();
		expect(
			(dispatch.mock.lastCall?.[0] as CustomEvent | undefined)?.detail,
		).toMatchObject({ kind });
		expect(
			(dispatch.mock.lastCall?.[0] as CustomEvent | undefined)?.detail.message,
		).toContain(message);
		dispatch.mockRestore();
	});

	it("does not reset a newer Set gesture after an earlier assignment succeeds", async () => {
		mocks.replace.mockImplementation(async (value: string) => {
			mocks.command.text = value;
			return true;
		});
		const view = render(<View />);
		await act(async () => {
			await controller?.arm("touch");
		});
		mocks.command.text = "ASSIGN DYNAMIC 32";
		view.rerender(<View />);
		await waitFor(() =>
			expect(controller?.state?.phase).toBe("object_source_pending"),
		);
		let finish: (() => void) | undefined;
		mocks.execute.mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = () => resolve({ executed: true, report: "none" });
				}),
		);
		let assignment: Promise<unknown> | undefined;
		await act(async () => {
			assignment = controller?.choosePlayback(playback, "touch");
		});
		expect(mocks.execute).toHaveBeenCalledOnce();
		await act(async () => {
			await controller?.arm("touch");
		});
		await act(async () => {
			finish?.();
			await assignment;
		});
		expect(controller?.state?.phase).toBe("set_armed");
		expect(mocks.reset).not.toHaveBeenCalled();
	});
	it("promotes explicit command text to a pending Group and Clear cancels it", async () => {
		const view = render(<View />);
		await act(async () => {
			await controller?.arm("keyboard");
		});
		mocks.command.text = "ASSIGN GROUP 4";
		view.rerender(<View />);
		await waitFor(() =>
			expect(controller?.state).toMatchObject({
				phase: "group_source_pending",
				group: { objectId: "4", objectRevision: 12 },
			}),
		);
		await act(async () => {
			await controller?.clear();
		});
		expect(controller?.state?.phase).toBe("idle");
		expect(mocks.reset).toHaveBeenCalledOnce();
	});

	it("clears the visible pending Group source when desk or Show authority is replaced", async () => {
		const view = render(<ScopedView deskId="desk-a" showId="show-a" />);
		await act(async () => {
			await controller?.arm("touch");
			await controller?.chooseGroup(
				{ objectId: "4", objectRevision: 12 },
				"touch",
			);
		});
		expect(controller?.state?.phase).toBe("group_source_pending");
		mocks.reset.mockClear();

		view.rerender(<ScopedView deskId="desk-b" showId="show-a" />);

		await waitFor(() => expect(controller?.state?.phase).toBe("idle"));
		expect(mocks.reset).toHaveBeenCalledOnce();

		await act(async () => {
			await controller?.arm("touch");
			await controller?.chooseGroup(
				{ objectId: "4", objectRevision: 12 },
				"touch",
			);
		});
		expect(controller?.state?.phase).toBe("group_source_pending");
		mocks.reset.mockClear();

		view.rerender(<ScopedView deskId="desk-b" showId="show-b" />);

		await waitFor(() => expect(controller?.state?.phase).toBe("idle"));
		expect(mocks.reset).toHaveBeenCalledOnce();
	});

	it("requires Enter after a Group source and routes that exact Group to settings", async () => {
		const opened = vi.fn();
		const release = registerControlSurfaceTarget({
			id: "group-settings-test",
			priority: 1,
			accepts: ({ type }) => type === "open_group_settings",
			handle: opened,
		});
		render(<View />);
		await act(async () => {
			await controller?.arm("touch");
			await controller?.chooseGroup(
				{ objectId: "4", objectRevision: 12 },
				"touch",
			);
		});
		expect(opened).not.toHaveBeenCalled();
		await act(async () => {
			await controller?.enter("touch");
		});
		expect(opened).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "open_group_settings",
				group: { objectId: "4", objectRevision: 12 },
			}),
		);
		release();
	});

	it("leaves an extended ASSIGN Group command for normal command execution", async () => {
		mocks.command.text = "ASSIGN GROUP 4 AT PBK 1 . 2";
		render(<View />);
		let consumed = true;
		await act(async () => {
			await controller?.arm("touch");
			await controller?.chooseGroup(
				{ objectId: "4", objectRevision: 12 },
				"touch",
			);
			consumed = (await controller?.enter("touch")) ?? true;
		});
		expect(consumed).toBe(false);
	});
});
