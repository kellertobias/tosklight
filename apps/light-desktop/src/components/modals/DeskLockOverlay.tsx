import { Button, ModalRegistration } from "@tosklight/ui";
import { useRef, useState } from "react";
import { useDeskLockActions } from "../../features/deskLock/DeskLockActionsProvider";
import { useDeskLock } from "../../features/deskLock/DeskLockState";
import "./DeskLockOverlay.css";

export function DeskLockOverlay() {
	const deskLock = useDeskLock();
	const actions = useDeskLockActions();
	if (!deskLock?.locked) return null;
	return (
		<ModalRegistration
			policy={{ escape: false, backdrop: false, explicit: false }}
			onClose={() => undefined}
		>
			<div
				className="desk-lock-overlay"
				role="dialog"
				aria-modal="true"
				aria-label="Desk locked"
				style={
					deskLock.wallpaper
						? {
								backgroundImage: `linear-gradient(#0008,#0008),url(${JSON.stringify(deskLock.wallpaper)})`,
							}
						: undefined
				}
			>
				<section>
					<h1>Desk locked</h1>
					<p>{deskLock.message || "This desk is locked."}</p>
					{deskLock.unlock_mode === "pin" ? (
						<UnlockPin key={deskLock.pin_length} length={deskLock.pin_length} />
					) : (
						<Button onClick={() => void actions?.unlockDesk()}>Unlock Desk</Button>
					)}
				</section>
			</div>
		</ModalRegistration>
	);
}

// Mount only while locked so a remote unlock also clears any partial entry.
function UnlockPin({ length }: { length?: number }) {
	const actions = useDeskLockActions();
	const field = useRef<HTMLInputElement>(null);
	const pending = useRef(false);
	const [pin, setPin] = useState("");
	const [checking, setChecking] = useState(false);
	const [incorrect, setIncorrect] = useState(false);
	const digits = length && length >= 4 && length <= 12 ? length : undefined;

	async function check(candidate: string) {
		if (!actions || pending.current || candidate.length < 4) return;
		pending.current = true;
		setChecking(true);
		try {
			const ok = await actions.unlockDesk(candidate);
			setPin("");
			setIncorrect(!ok);
			if (!ok) field.current?.focus();
		} finally {
			pending.current = false;
			setChecking(false);
		}
	}

	function edit(value: string) {
		if (pending.current) return;
		const next = value.replace(/\D/g, "");
		if (next.length > (digits ?? 12)) return;
		setIncorrect(false);
		setPin(next);
		field.current?.focus();
		if (next.length === digits) void check(next);
	}

	return (
		<div className="desk-lock-pin">
			<input
				ref={field}
				className="ui-input"
				type="password"
				aria-label="PIN"
				aria-invalid={incorrect}
				autoFocus
				autoComplete="off"
				inputMode="numeric"
				placeholder="PIN"
				value={pin}
				readOnly={checking}
				onChange={(event) => edit(event.target.value)}
				onKeyDown={(event) => {
					event.stopPropagation();
					if (event.key === "Enter" && !digits) void check(pin);
				}}
			/>
			<div className="desk-lock-pin-status" role="status">
				{incorrect ? "Incorrect PIN" : checking ? "Checking…" : ""}
			</div>
			<div className="desk-lock-keypad">
				{["1", "2", "3", "4", "5", "6", "7", "8", "9", "Clear", "0", "⌫"].map((key) => (
					<Button
						key={key}
						aria-label={key === "⌫" ? "Backspace" : key}
						disabled={checking}
						onClick={() => edit(key === "Clear" ? "" : key === "⌫" ? pin.slice(0, -1) : pin + key)}
					>
						{key}
					</Button>
				))}
			</div>
			{!digits && (
				<Button disabled={pin.length < 4 || checking} onClick={() => void check(pin)}>
					Unlock Desk
				</Button>
			)}
		</div>
	);
}
