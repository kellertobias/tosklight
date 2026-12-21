import { useCommandPress } from "./useCommandPress";
import { Button } from "../controls";
import type { CommandLineMode } from "./CommandLine";

export function CommandModeToggle({ mode, onToggle, onSettings }: {
	mode: CommandLineMode;
	onToggle?(): void;
	onSettings?(): void;
}) {
	const press = useCommandPress(() => onToggle?.(), onSettings);
	return (
		<Button
			className={`mode-toggle ${mode === "playbacks" ? "playbacks-active" : ""}`}
			title={onSettings ? "Hold: Playback section settings" : undefined}
			{...press}
		>
			<span className="mode-icon">{mode === "playbacks" ? "▶" : "⌨"}</span>
			<span>
				<b>PROG.</b>
				<small>PLAYBK</small>
			</span>
		</Button>
	);
}
