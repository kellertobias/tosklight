import { useRef, useState } from "react";
import { useApp } from "../../state/AppContext";
import { useProgrammerActions } from "../programmerActions/ProgrammerActionsContext";
import { useProgrammingCommandLineActions } from "../programmingInteraction/ProgrammingInteractionView";
import type { FixtureDefaultsPreview } from "./contracts";

export function useFixtureDefaults() {
	const { dispatch } = useApp();
	const actions = useProgrammerActions();
	const command = useProgrammingCommandLineActions();
	const [family, setFamily] = useState<string | null>(null);
	const [capture, setCapture] = useState<FixtureDefaultsPreview | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const generation = useRef(0);
	const cancel = () => {
		if (busy) return;
		generation.current += 1;
		setFamily(null);
		setCapture(null);
		setError(null);
		void command?.reset();
	};
	const open = async (next: string) => {
		if (!actions?.previewFixtureDefaults) return;
		const request = ++generation.current;
		dispatch({ type: "SET_STORE_ARMED", value: false });
		setFamily(next);
		setCapture(null);
		setError(null);
		setBusy(true);
		try {
			await command?.replace(`RECORD DEFAULT ${next.toUpperCase()}`);
			const preview = await actions.previewFixtureDefaults(next);
			if (generation.current === request) setCapture(preview);
		} catch (reason) {
			if (generation.current === request)
				setError(reason instanceof Error ? reason.message : String(reason));
		} finally {
			if (generation.current === request) setBusy(false);
		}
	};
	const apply = async (operation: "overwrite" | "reset") => {
		if (!capture || busy || !actions?.updateFixtureDefaults) return;
		setBusy(true);
		setError(null);
		try {
			await actions.updateFixtureDefaults(capture, operation);
			setFamily(null);
			setCapture(null);
			void command?.reset();
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : String(reason));
		} finally {
			setBusy(false);
		}
	};
	return { family, capture, busy, error, open, apply, cancel };
}
export type FixtureDefaultsController = ReturnType<typeof useFixtureDefaults>;
