import { Button, ErrorAlert, formatErrorDetails, ModalFrame } from "@tosklight/ui";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import type { IPhoneRemotes, RemoteStatus } from "../../api/client/iphoneRemotes";
import "./iphone-remote.css";

type Invitation = { id: string; opening: Promise<RemoteStatus> };

/** A slow response must not leave a QR active after dismissal, or cancel another screen's code. */
function cancelAfterOpen(remote: IPhoneRemotes, invitation: Invitation) {
	const cancel = () => remote.update({ type: "cancel", id: invitation.id });
	// If we lose the desk entirely the server's short expiry remains in force.
	void invitation.opening.then(cancel, cancel).catch(() => undefined);
}

function preserveCode(next: RemoteStatus, old?: RemoteStatus): RemoteStatus {
	return next.invitationId && next.invitationId === old?.invitationId && !next.qr
		? { ...next, qr: old.qr } : next;
}

function usePairing(remote: IPhoneRemotes) {
	const owned = useRef<Invitation | null>(null);
	const [status, setStatus] = useState<RemoteStatus>();
	const [busy, setBusy] = useState(true);
	const [problem, setProblem] = useState("");
	const [notice, setNotice] = useState("");
	const [refresh, setRefresh] = useState(0);

	useEffect(() => {
		const controller = new AbortController();
		const { signal } = controller;
		setBusy(true);
		setProblem("");
		void remote.snapshot(signal).then((snapshot) => {
			if (signal.aborted) return;
			if (owned.current?.id !== snapshot.invitationId) owned.current = null;
			setStatus((old) => preserveCode(snapshot, old));
		}, (error) => {
			if (!signal.aborted) setProblem(formatErrorDetails(error));
		}).finally(() => {
			if (!signal.aborted) setBusy(false);
		});
		return () => controller.abort();
	}, [remote, refresh]);

	useEffect(() => () => {
		if (owned.current) cancelAfterOpen(remote, owned.current);
		owned.current = null;
	}, [remote]);

	// The long-poll reply never returns a secret. The single opening reply is its only source.
	const invitationId = status?.invitationId;
	useEffect(() => {
		if (!invitationId || busy) return;
		const controller = new AbortController();
		const { signal } = controller;
		async function wait(id: string) {
			while (!signal.aborted) {
				const next = await remote.snapshot(signal, id);
				if (signal.aborted) return;
				if (next.invitationId === id) continue;
				owned.current = null;
				setStatus(next);
				const device = next.devices.find(({ id }) => !status?.devices.some((old) => old.id === id));
				setNotice(device ? device.name + " paired." : "Code expired or cancelled.");
				return;
			}
		}
		void wait(invitationId).catch((error) => {
			if (!signal.aborted) setProblem(formatErrorDetails(error));
		});
		return () => controller.abort();
	}, [invitationId, remote, busy, status]);

	async function update(action: Parameters<IPhoneRemotes["update"]>[0]) {
		if (busy) return;
		setBusy(true);
		setNotice("");
		setProblem("");
		try {
			const id = crypto.randomUUID();
			const request = remote.update(action, id);
			if (action.type === "open") owned.current = { id, opening: request };
			const next = await request;
			if (action.type === "open") {
				if (owned.current?.id !== id) return;
				if (!next.qr || !next.expiresAt || next.invitationId !== id)
					throw new Error("No valid pairing code was returned. Request a new code.");
			} else if (owned.current?.id !== next.invitationId) {
				owned.current = null;
			}
			setStatus((old) => preserveCode(next, old));
			if (action.type === "revoke") setNotice("Access revoked.");
		} catch (error) {
			if (action.type === "open" && owned.current) {
				cancelAfterOpen(remote, owned.current);
				owned.current = null;
			}
			setProblem(formatErrorDetails(error));
		} finally {
			setBusy(false);
		}
	}

	return { status, update, busy, problem, notice, retry: () => setRefresh((n) => n + 1) };
}

function PairingCode({ qr, expiresAt }: { qr: string; expiresAt: number }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, []);
	const seconds = Math.ceil((expiresAt - now) / 1000);
	if (seconds <= 0) return <p role="status">Code expired. Cancel and request a new code.</p>;
	return (
		<div className="iphone-pair-code">
			<QRCodeSVG value={qr} size={292} marginSize={4} level="M" role="img" aria-label="Remote pairing code" />
			<div>
				<strong>Scan in ToskLight Remote</strong>
				<p>Join the desk’s Wi-Fi and choose “Scan pairing code”. Allow camera and local network access when prompted.</p>
				<small>Single use · Expires in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</small>
			</div>
		</div>
	);
}

function IPhoneRemoteDialog({ remote, onClose }: { remote: IPhoneRemotes; onClose: () => void }) {
	const { status, busy, problem, notice, update, retry } = usePairing(remote);
	const [confirm, setConfirm] = useState<string>();
	const invitation = status?.invitationId;
	return (
		<ModalFrame title="Connect Remote" ariaLabel="Connect Remote" closeLabel="Close remote pairing"
			dialogClassName="iphone-remote-dialog" bodyClassName="iphone-remote-body" onClose={onClose}>
			{problem && (
				<ErrorAlert role="alert" copyText={problem}>
					{problem.split("\n")[0]} Check the desk connection.
					<Button disabled={busy} onClick={retry}>Retry</Button>
				</ErrorAlert>
			)}
			{busy && <p role="status">{status ? "Updating access…" : "Loading paired remotes…"}</p>}
			{notice && <p role="status">{notice}</p>}
			{status && <>
				{status.qr && status.expiresAt ? (
					<PairingCode qr={status.qr} expiresAt={status.expiresAt} />
				) : (
					<p>A paired remote can change the live show and trigger playbacks. Only pair trusted phones on the lighting network.</p>
				)}
				{invitation ? (
					<>
						{!status.qr && <p>A pairing code is already active. Cancel it before creating another.</p>}
						<Button disabled={busy} onClick={() => void update({ type: "cancel", id: invitation })}>Cancel pairing</Button>
					</>
				) : (
					<Button variant="primary" disabled={busy} onClick={() => void update({ type: "open" })}>Pair Remote</Button>
				)}
				<h3>Paired remotes</h3>
				{!status.devices.length && <small>No remotes paired.</small>}
				{status.devices.map(({ name, id }) => (
					<div key={id} className="iphone-remote-device">
						<div><strong>{name}</strong><small>{id.slice(0, 8)}</small></div>
						{confirm === id ? (
							<>
								<Button disabled={busy} onClick={() => setConfirm(undefined)}>Keep</Button>
								<Button variant="danger" disabled={busy} onClick={() => {
									setConfirm(undefined);
									void update({ type: "revoke", id });
								}}>Revoke access</Button>
							</>
						) : (
							<Button aria-label={"Revoke " + name} disabled={busy} onClick={() => setConfirm(id)}>Revoke</Button>
						)}
					</div>
				))}
			</>}
		</ModalFrame>
	);
}

export function IPhoneRemoteEntry({ remote }: { remote: IPhoneRemotes }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button className="iphone-remote-entry" aria-haspopup="dialog" onClick={() => setOpen(true)}>
				<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
					<rect x="6" y="2" width="12" height="20" rx="3" />
					<path d="M10 5h4M10 19h4" strokeLinecap="round" />
				</svg>
				Connect Remote
			</Button>
			{open && <IPhoneRemoteDialog remote={remote} onClose={() => setOpen(false)} />}
		</>
	);
}
