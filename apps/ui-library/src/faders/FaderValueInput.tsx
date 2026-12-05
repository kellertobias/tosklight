import {
	type ComponentProps,
	type KeyboardEvent,
	type MouseEvent,
	type ReactNode,
	useEffect,
	useState,
} from "react";
import { Input } from "../common/controls";
import { ModalNumberEditor } from "../input/ModalNumberEditor";

interface FaderValueInputProps extends Omit<
	ComponentProps<typeof Input>,
	"type" | "min" | "max" | "step"
> {
	min: number;
	max: number;
	step: number;
	exactInput?: {
		label: string;
		unit?: ReactNode;
		onCommit(value: number): void;
	};
}

export function FaderValueInput({ exactInput, ...input }: FaderValueInputProps) {
	const [initial, setInitial] = useState<number | null>(null);
	useEffect(() => {
		if (input.disabled) setInitial(null);
	}, [input.disabled]);

	const open = (event: MouseEvent<HTMLInputElement> | KeyboardEvent<HTMLInputElement>) => {
		if (!exactInput || input.disabled) return;
		event.preventDefault();
		event.currentTarget.focus();
		setInitial(event.currentTarget.valueAsNumber);
	};

	return (
		<>
			<Input
				{...input}
				type="range"
				aria-haspopup={exactInput ? "dialog" : undefined}
				title={exactInput && !input.disabled
					? "Right-click or press Enter to enter a value"
					: input.title}
				onContextMenu={exactInput ? open : input.onContextMenu}
				onKeyDown={(event) => {
					input.onKeyDown?.(event);
					if (event.key === "Enter" && !event.defaultPrevented) open(event);
				}}
			/>
			{exactInput && initial !== null && !input.disabled && (
				<FaderValueDialog
					{...exactInput}
					initial={initial}
					min={input.min}
					max={input.max}
					step={input.step}
					onClose={() => setInitial(null)}
				/>
			)}
		</>
	);
}

function FaderValueDialog({
	label,
	unit,
	onCommit,
	initial,
	min,
	max,
	step,
	onClose,
}: {
	label: string;
	unit?: ReactNode;
	onCommit(value: number): void;
	initial: number;
	min: number;
	max: number;
	step: number;
	onClose(): void;
}) {
	const [draft, setDraft] = useState(String(initial));
	const [error, setError] = useState<string>();
	return (
		<ModalNumberEditor
			ariaLabel={`Set ${label}`}
			title={`Set ${label}`}
			unit={unit}
			value={draft}
			allowDecimal={!Number.isInteger(step) || !Number.isInteger(min)}
			error={error}
			onChange={(value) => {
				setDraft(value);
				setError(undefined);
			}}
			onClose={onClose}
			onSubmit={(text = draft) => {
				const value = Number(text);
				if (!text.trim() || !Number.isFinite(value) || value < min || value > max) {
					setError(`Enter a value from ${min} to ${max}.`);
					return;
				}
				const increments = (value - min) / step;
				if (Math.abs(increments - Math.round(increments)) > 1e-8) {
					setError(`Use increments of ${step}.`);
					return;
				}
				onCommit(value);
				onClose();
			}}
		/>
	);
}
