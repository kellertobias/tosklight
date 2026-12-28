import { Button, ModalRegistration, ModalTitleBar } from "@tosklight/ui";
import { createPortal } from "react-dom";
import type { TouchCueRecordChoice } from "../../../features/recordUpdateOptions/options";
import type { PlaybackBankController } from "./controller";

export function CueRecordChoiceModal({
	controller,
}: {
	controller: PlaybackBankController;
}) {
	const choice = controller.cueRecordChoice;
	if (!choice) return null;
	return (
		<CueRecordChoiceDialog
			title={`Record Cue ${choice.cueNumber}`}
			message="This Cuelist contains one Cue. Choose how to record it."
			resolve={controller.resolveCueRecordChoice}
			singleCue
		/>
	);
}

export function CueRecordChoiceDialog({
	title, message, resolve, singleCue, primary = "Add Cue", busy = false,
}: {
	title: string;
	message: string;
	resolve(choice: TouchCueRecordChoice | null): void;
	singleCue?: boolean;
	primary?: string | null;
	busy?: boolean;
}) {
	const close = () => { if (!busy) resolve(null); };
	return createPortal(
		<ModalRegistration onClose={close}>
			<div className="stacked-modal-layer cue-record-choice-layer">
				<section
					className="nested-modal cue-record-choice-modal"
					role="dialog"
					aria-modal="true"
					aria-label="Record Cue choice"
				>
					<ModalTitleBar title={title} />
					<p>{message}</p>
					<div className="command-choice-actions">
						{primary && (
							<Button variant="primary" disabled={busy} onClick={() => resolve("add")}>
								{primary}
							</Button>
						)}
						{singleCue && (
							<>
								<Button disabled={busy} onClick={() => resolve("merge")}>Merge Cue</Button>
								<Button disabled={busy} onClick={() => resolve("overwrite")}>Overwrite Cue</Button>
							</>
						)}
						<Button disabled={busy} onClick={close}>Cancel</Button>
					</div>
				</section>
			</div>
		</ModalRegistration>,
		document.body,
	);
}
