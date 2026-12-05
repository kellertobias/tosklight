import { Button, ErrorAlert, ModalRegistration, ModalTitleBar } from "@tosklight/ui";
import { useId, useState, type ReactNode } from "react";

export function ShowPatchDeleteDialog({
	title,
	children,
	confirmLabel = "Confirm delete",
	onConfirm,
	onClose,
}: {
	title: string;
	children?: ReactNode;
	confirmLabel?: string;
	onConfirm: () => void | boolean | Promise<void | boolean>;
	onClose: () => void;
}) {
	const titleId = useId();
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const close = () => {
		if (!busy) onClose();
	};
	const confirm = async () => {
		if (busy) return;
		setBusy(true);
		setFailed(false);
		try {
			if ((await onConfirm()) === false) setFailed(true);
			else onClose();
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	};
	return (
		<ModalRegistration onClose={close}>
			<div className="stacked-modal-layer">
				<section className="nested-modal patch-small-modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
					<ModalTitleBar title={title} titleId={titleId} onClose={close} />
					{children}
					{failed && <ErrorAlert as="p" role="alert">The change could not be saved. Check the Show Patch status and try again.</ErrorAlert>}
					<footer>
						<Button variant="danger" disabled={busy} onClick={() => void confirm()}>{confirmLabel}</Button>
						<Button autoFocus disabled={busy} onClick={close}>Cancel</Button>
					</footer>
				</section>
			</div>
		</ModalRegistration>
	);
}
