import { formatErrorDetails } from "@tosklight/ui";
import { ErrorAlert } from "@tosklight/ui";
import {
	Button,
	FormLayout,
	NumberField,
	SelectField,
	SwitchField,
	TextField,
} from "@tosklight/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PsnConfiguration, PsnEdit } from "../../api/client/psn";
import { usePsn } from "../../features/psn/PsnContext";
import { PsnCalibrationForm } from "./PsnCalibrationForm";

type SourceDraft = { group: string; port: string; staleAfter: string };
type SourceErrors = Partial<Record<keyof SourceDraft, string>>;

/** The same limits the desk enforces, said before the request so the operator can fix them. */
export function validateTrackingSource(draft: SourceDraft): SourceErrors {
	const errors: SourceErrors = {};
	const octets = draft.group.trim().split(".");
	const valid =
		octets.length === 4 &&
		octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255);
	if (!valid)
		errors.group = "Enter an IPv4 multicast group, for example 236.10.10.10.";
	else if (Number(octets[0]) < 224 || Number(octets[0]) > 239)
		errors.group =
			"PosiStageNet transmits to a multicast group: use 224.0.0.0 to 239.255.255.255.";
	const port = Number(draft.port);
	if (!Number.isInteger(port) || port < 1 || port > 65_535)
		errors.port = "Enter a port from 1 to 65535.";
	const stale = Number(draft.staleAfter);
	if (!Number.isInteger(stale) || stale < 50 || stale > 60_000)
		errors.staleAfter = "Enter a whole number from 50 to 60000 milliseconds.";
	return errors;
}

function draftOf(configuration: PsnConfiguration): SourceDraft {
	return {
		group: configuration.group,
		port: String(configuration.port),
		staleAfter: String(configuration.staleAfterMillis),
	};
}

function sourceEdit(stored: PsnConfiguration, draft: SourceDraft): PsnEdit {
	const group = draft.group.trim();
	const port = Number(draft.port);
	const staleAfterMillis = Number(draft.staleAfter);
	return {
		...(group !== stored.group ? { group } : {}),
		...(port !== stored.port ? { port } : {}),
		...(staleAfterMillis !== stored.staleAfterMillis ? { staleAfterMillis } : {}),
	};
}

function TrackingAddressFields({ draft, errors, busy, onChange }: {
	draft: SourceDraft;
	errors: SourceErrors;
	busy: boolean;
	onChange: (field: keyof SourceDraft, value: string) => void;
}) {
	return (
		<>
			<TextField
				label="Multicast group"
				value={draft.group}
				error={errors.group}
				disabled={busy}
				onChange={(event) => onChange("group", event.target.value)}
			/>
			<NumberField
				label="Port"
				min="1"
				max="65535"
				value={draft.port}
				error={errors.port}
				disabled={busy}
				onChange={(event) => onChange("port", event.target.value)}
			/>
			<NumberField
				label="Stale after (ms)"
				description="How long without a packet before a tracker is called stale. A stale tracker still holds its last position."
				min="50"
				max="60000"
				value={draft.staleAfter}
				error={errors.staleAfter}
				disabled={busy}
				onChange={(event) => onChange("staleAfter", event.target.value)}
			/>
		</>
	);
}

/**
 * Tracking Settings: where the desk listens and when a silent tracker counts as stale.
 *
 * Values are applied together with one explicit action, so a half-typed multicast address is never
 * sent and every refusal — the surface's or the desk's — is shown beside the field it concerns.
 */
export function TrackingSettingsForm() {
	const psn = usePsn();
	const [stored, setStored] = useState<PsnConfiguration | null>(null);
	const [draft, setDraft] = useState<SourceDraft | null>(null);
	const [errors, setErrors] = useState<SourceErrors>({});
	const [failure, setFailure] = useState<string | null>(null);
	const [saved, setSaved] = useState(false);
	const [pending, setPending] = useState<"source" | "settings" | null>(null);
	const saving = useRef(false);
	const busy = pending !== null;

	const load = useCallback(async () => {
		if (!psn) return;
		try {
			const snapshot = await psn.snapshot();
			setStored(snapshot.configuration);
			setDraft(draftOf(snapshot.configuration));
			setFailure(null);
		} catch (cause) {
			setFailure(
				`The tracking settings could not be read: ${formatErrorDetails(cause)}. Check the desk connection and reopen Settings.`,
			);
		}
	}, [psn]);

	useEffect(() => {
		void load();
	}, [load]);

	if (!psn)
		return <ErrorAlert as="p" role="alert">Tracking is not available on this surface.</ErrorAlert>;
	if (!stored || !draft)
		return (
			<section className="tracking-settings">
				<ErrorAlert as="p" role={failure ? "alert" : undefined}>
					{failure ?? "Reading the tracking settings…"}
				</ErrorAlert>
			</section>
		);

	const change = (field: keyof SourceDraft, value: string) => {
		setDraft({ ...draft, [field]: value });
		setErrors((current) => ({ ...current, [field]: undefined }));
		setSaved(false);
	};
	const edit = sourceEdit(stored, draft);
	const dirty = Object.keys(edit).length > 0;

	const save = async (change: PsnEdit, kind: "source" | "settings") => {
		if (saving.current) return;
		saving.current = true;
		setPending(kind);
		setFailure(null);
		try {
			const configuration = await psn.update(change);
			setStored(configuration);
			if (kind === "source") {
				setDraft(draftOf(configuration));
				setSaved(true);
			}
		} catch (cause) {
			setFailure(
				`The desk refused the tracking settings: ${formatErrorDetails(cause)}. ${
					kind === "source" ? "Correct the value and apply again." : "Check the value and try again."
				}`,
			);
		} finally {
			saving.current = false;
			setPending(null);
		}
	};
	const apply = () => {
		const found = validateTrackingSource(draft);
		setErrors(found);
		setSaved(false);
		if (!Object.keys(found).length) void save(edit, "source");
	};

	return (
		<section className="tracking-settings">
			<h3>PosiStageNet source</h3>
			<FormLayout columns={1} labelPlacement="top">
				<SwitchField
					label="Receive PosiStageNet"
					offLabel="Off"
					onLabel="Listening"
					checked={stored.enabled}
					disabled={busy}
					onChange={(event) => void save({ enabled: event.target.checked }, "settings")}
				/>
				<TrackingAddressFields draft={draft} errors={errors} busy={busy} onChange={change} />
				<SelectField
					label="Interface"
					value={stored.interface ?? ""}
					disabled={busy}
					options={[
						{ value: "", label: "Any network card" },
						...(stored.interface ? [{ value: stored.interface, label: stored.interface }] : []),
					]}
					onChange={(value) => void save({ interface: value || null }, "settings")}
				/>
			</FormLayout>
			<div className="tracking-settings-actions">
				{saved && !dirty && <span role="status">Tracking settings saved.</span>}
				<Button disabled={busy || !dirty} onClick={apply}>
					{pending === "source" ? "Applying…" : "Apply tracking settings"}
				</Button>
				<Button
					disabled={busy || !dirty}
					onClick={() => {
						setDraft(draftOf(stored));
						setErrors({});
					}}
				>
					Revert
				</Button>
			</div>
			<PsnCalibrationForm
				configuration={stored}
				disabled={busy}
				onEdit={(change) => void save(change, "settings")}
			/>
			{failure && <ErrorAlert as="p" role="alert">{failure}</ErrorAlert>}
		</section>
	);
}
