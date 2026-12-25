import {
	Button,
	formatErrorDetails,
	ModalPortal,
	ModalTitleBar,
} from "@tosklight/ui";
import { useEffect, useRef, useState } from "react";
import { useActiveShowId } from "../../features/deskSnapshot/DeskSnapshotState";
import { useProgrammerActions } from "../../features/programmerActions/ProgrammerActionsContext";
import { useProgrammingSelectionView } from "../../features/programmingInteraction/ProgrammingInteractionView";
import type { AutoPresetFamily, PresetFamily } from "../../presetFamilies";

const descriptions = {
	Color:
		"Create a universal palette of twelve hues, Warm White, Cold White and Open.",
	Position:
		"Create 15 positions including Home, Fan, Blind, Over Audience and three crosses. Stage bounds come from the moving heads in scope.",
	Beam: "Create one preset per distinct gobo slot. Open slots and motion controls are skipped.",
};

export function isAutoPresetFamily(
	family: PresetFamily,
): family is AutoPresetFamily {
	return family === "Color" || family === "Position" || family === "Beam";
}

export function AutoCreatePresetsButton({ family }: { family: PresetFamily }) {
	const [open, setOpen] = useState(false);
	if (!isAutoPresetFamily(family)) return null;
	return (
		<>
			<Button onClick={() => setOpen(true)}>Auto-create presets</Button>
			{open && (
				<AutoCreatePresetsDialog
					family={family}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	);
}

export function AutoCreatePresetsDialog({
	family,
	onClose,
}: {
	family: AutoPresetFamily;
	onClose(): void;
}) {
	const actions = useProgrammerActions();
	const selection = useProgrammingSelectionView(true);
	const showId = useActiveShowId();
	const initial = useRef({ showId, family });
	const [busy, setBusy] = useState(false);
	const [created, setCreated] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	const current =
		initial.current.showId === showId && initial.current.family === family;
	useEffect(() => {
		if (!current) onClose();
	}, [current, onClose]);
	const ready = Boolean(current && showId && actions && selection);
	const count = selection?.selected.length ?? 0;
	const generate = async () => {
		if (!ready || !selection || !actions || busy) return;
		setBusy(true);
		setError(null);
		try {
			const result = await actions.generateFixturePresets(
				[...selection.selected],
				family,
			);
			if (!result)
				throw new Error(
					"Could not create presets. Check the active show and try again.",
				);
			setCreated(result.created.length);
		} catch (reason) {
			setError(formatErrorDetails(reason));
		} finally {
			setBusy(false);
		}
	};
	const close = () => {
		if (!busy) onClose();
	};
	const title = `Auto-create ${family} presets`;
	return (
		<ModalPortal onClose={close}>
			<div className="stacked-modal-layer">
				<section
					className="nested-modal preset-button-settings"
					role="dialog"
					aria-modal="true"
					aria-label={title}
				>
					<ModalTitleBar title={title} onClose={close} />
					{created === null ? (
						<>
							<strong>
								{!ready
									? "Waiting for the show and selection…"
									: count
										? `${count} selected ${count === 1 ? "fixture" : "fixtures"}`
										: "All compatible fixtures in this show"}
							</strong>
							<div>{descriptions[family]}</div>
							<div>
								Only empty slots will be used. Existing presets stay unchanged.
							</div>
							{error && <div role="alert">{error}</div>}
						</>
					) : (
						<div role="status">
							{created
								? `Created ${created} ${family} ${created === 1 ? "preset" : "presets"}.`
								: "All matching presets already exist."}
						</div>
					)}
					<footer>
						<Button disabled={busy} onClick={close}>
							{created === null ? "Cancel" : "Close"}
						</Button>
						{created === null && (
							<Button
								className="primary"
								disabled={!ready || busy}
								onClick={generate}
							>
								{busy ? "Creating…" : "Create presets"}
							</Button>
						)}
					</footer>
				</section>
			</div>
		</ModalPortal>
	);
}
