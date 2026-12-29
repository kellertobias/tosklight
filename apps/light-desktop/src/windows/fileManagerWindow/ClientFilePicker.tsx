import { Button, Input } from "@tosklight/ui";
import { useEffect, useRef, useState } from "react";
import { FileKindIcon } from "./FileKindIcon";
import {
	extension,
	formatSize,
	formatTime,
	imageExtensions,
	releaseObjectUrl,
	safeObjectUrl,
} from "./fileUtilities";

// Hosted pickers return the File to the calling form. In a standalone window
// keep the selection separate from server paths and file operations.
export function ClientFilePicker({
	disabled,
	openPicker,
}: {
	disabled: boolean;
	openPicker?: () => void;
}) {
	const input = useRef<HTMLInputElement>(null);
	const [file, setFile] = useState<File | null>(null);
	const [preview, setPreview] = useState("");
	useEffect(() => {
		const url = file && imageExtensions.has(extension(file.name)) ? safeObjectUrl(file) : "";
		setPreview(url);
		return () => releaseObjectUrl(url);
	}, [file]);

	return (
		<>
			<Button
				className="file-os-manager"
				disabled={disabled}
				title="Choose a file on this device"
				onClick={openPicker ?? (() => input.current?.click())}
			>
				<FileKindIcon kind="folder" />
				OS File Manager
			</Button>
			{!openPicker && (
				<Input
					ref={input}
					hidden
					type="file"
					onChange={(event) => {
						const selected = event.currentTarget.files?.[0];
						if (selected) setFile(selected);
						event.currentTarget.value = "";
					}}
				/>
			)}
			{!openPicker && file && (
				<section className="file-client-selection" aria-label="File on this device">
					<h3>On this device</h3>
					{preview && <img src={preview} alt={file.name} />}
					<strong>{file.name}</strong>
					<small>{formatSize(file.size)} · {formatTime(file.lastModified)}</small>
					<Button variant="ghost" onClick={() => setFile(null)}>Clear selection</Button>
				</section>
			)}
		</>
	);
}
