import {
	Button,
	ErrorAlert,
	ModalRegistration,
	ModalTitleBar,
} from "@tosklight/ui";
import type { FixtureDefaultsController } from "./useFixtureDefaults";

export function FixtureDefaultsDialog({
	controller,
}: {
	controller: FixtureDefaultsController;
}) {
	const { family, capture, busy, error, cancel, apply } = controller;
	if (!family) return null;
	return (
		<ModalRegistration onClose={cancel}>
			<div className="modal-backdrop">
				<section
					className="modal-card record-update-choice-modal"
					role="dialog"
					aria-modal="true"
					aria-label={`${family} defaults`}
				>
					<ModalTitleBar
						title={`${family} defaults`}
						closeLabel="Cancel defaults"
						onClose={cancel}
						closeDisabled={busy}
					/>
					<div className="modal-body">
						{capture ? (
							<>
								<p>
									Apply to {capture.head_count} selected{" "}
									{capture.head_count === 1 ? "head" : "heads"}.
								</p>
								<p>
									Overwrite stores the programmed {family} values. Reset
									restores built-in defaults for this family.
								</p>
								<p>
									The Programmer and selection stay available for recording
									another family. Clear them when you are ready.
								</p>
								{capture.value_count === 0 && (
									<p>No programmed {family} values to store.</p>
								)}
							</>
						) : (
							busy && (
								<p role="status">
									Reading selected heads and programmed values…
								</p>
							)
						)}
						{error && <ErrorAlert role="alert">{error}</ErrorAlert>}
						<div className="modal-actions">
							<Button
								disabled={busy || !capture || capture.value_count === 0}
								onClick={() => void apply("overwrite")}
							>
								Overwrite Default
							</Button>
							<Button
								disabled={busy || !capture || capture.head_count === 0}
								onClick={() => void apply("reset")}
							>
								Reset to Built-in Default
							</Button>
							<Button disabled={busy} onClick={cancel}>
								Cancel
							</Button>
						</div>
					</div>
				</section>
			</div>
		</ModalRegistration>
	);
}
