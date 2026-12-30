import { ErrorAlert } from "@tosklight/ui";
import {
	type CSSProperties,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ServerRuntime } from "./api/ServerRuntime";
import type { ScreenConfiguration } from "./api/types";
import { LoadingSurface } from "./components/common/LoadingSurface";
import { DeskLockOverlay } from "./components/modals/DeskLockOverlay";
import { QuitConfirmOverlay } from "./components/modals/QuitConfirmOverlay";
import { ConnectionState } from "./components/shell/ConnectionState";
import { DeskModalHost } from "./components/shell/DeskModalHost";
import { DeskLoadingOverlay } from "./components/shell/DeskLoadingOverlay";
import { LeftDock } from "./components/shell/LeftDock";
import { NativeDragStrip } from "./components/shell/NativeDragStrip";
import { WorkspaceView } from "./components/shell/WorkspaceView";
import { PatchFeatureBoundary } from "./features/patch/PatchFeatureBoundary";
import { screenShowsPlaybacks } from "./features/screens/encoderPlacement";
import { FixedScreenPane } from "./features/screens/FixedScreenPane";
import { ScreenControlRegion } from "./features/screens/ScreenControlRegion";
import { useScreens } from "./features/screens/ScreensContext";
import { useScreenWindowPersistence } from "./platform/desktop";
import { AppProvider, useApp } from "./state/AppContext";

function DesktopScreenSurface({
	screen,
	saveScreen,
	closing,
}: {
	screen: ScreenConfiguration;
	saveScreen: (screen: ScreenConfiguration) => Promise<void>;
	closing: RefObject<boolean>;
}) {
	const { state, dispatch } = useApp();
	const programmerOwner =
		useScreens().screens?.programmer_control_surface?.owner_screen_id ===
		screen.id;
	const showScreenControls = screenShowsPlaybacks(screen);
	// Screen events also arrive for window placement, page and dock changes.
	// Only a changed assignment should replace an operator's local desktop.
	const assignment = useMemo(
		() => JSON.stringify([screen.id, screen.layout.activeDeskId, screen.layout.desks]),
		[screen.id, screen.layout],
	);
	const [loaded, setLoaded] = useState<string | null>(null);
	const baseline = useRef<string | null>(null);
	const localLayout = useMemo(
		() => JSON.stringify([screen.id, state.activeDeskId, state.desks]),
		[screen.id, state.activeDeskId, state.desks],
	);
	const screenRef = useRef(screen);
	screenRef.current = screen;
	useLayoutEffect(() => {
		if (loaded === assignment) return;
		const { desks, activeDeskId } = screen.layout;
		if (desks.length && (localLayout !== assignment || loaded === null)) {
			dispatch({ type: "HYDRATE_LAYOUT", desks, activeDeskId });
			dispatch({
				type: "OPEN_DESK",
				id: desks.find((desk) => desk.id === activeDeskId)?.id ?? desks[0].id,
			});
		}
		baseline.current = null;
		setLoaded(assignment);
	}, [assignment, loaded, localLayout, dispatch, screen.layout]);
	useEffect(() => {
		if (loaded !== assignment || closing.current) return;
		// Hydration can normalize legacy panes. Never echo those changes or
		// the previous desktop back to the main window on receipt.
		baseline.current ??= localLayout;
		if (baseline.current === localLayout) return;
		const timer = window.setTimeout(() => {
			const latest = screenRef.current;
			if (latest && !closing.current)
				void saveScreen({
					...latest,
					layout: { desks: state.desks, activeDeskId: state.activeDeskId },
				});
		}, 600);
		return () => window.clearTimeout(timer);
	}, [assignment, loaded, localLayout, state.desks, state.activeDeskId, closing]);
	if (loaded === null)
		return (
			<LoadingSurface
				className="connection-cover"
				showMark
				title="Loading screen…"
				detail="Hydrating the assigned desktop and Playback surface"
			/>
		);
	return (
		<div
			className={`screen-shell ${screen.show_dock ? "with-dock" : ""} ${showScreenControls ? "with-playbacks" : ""} ${programmerOwner ? "with-control" : ""}`}
		>
			<NativeDragStrip compactFullscreen={!screen.show_dock} />
			{screen.show_dock && <LeftDock />}
			<WorkspaceView />
			{(showScreenControls || programmerOwner) && (
				<ScreenControlRegion screen={screen} />
			)}
		</div>
	);
}

function FixedScreenSurface({ screen }: { screen: ScreenConfiguration }) {
	const programmerOwner =
		useScreens().screens?.programmer_control_surface?.owner_screen_id ===
		screen.id;
	if (screen.content.type !== "fixed_pane") return null;
	const showScreenControls = screenShowsPlaybacks(screen);
	return (
		<div
			className={`screen-shell fixed-content ${showScreenControls ? "with-playbacks" : ""} ${programmerOwner ? "with-control" : ""}`}
		>
			<NativeDragStrip compactFullscreen />
			<FixedScreenPane pane={screen.content.pane} />
			{(showScreenControls || programmerOwner) && (
				<ScreenControlRegion screen={screen} />
			)}
		</div>
	);
}

/**
 * A fixed side pane divides the whole screen: the widget keeps its configured width
 * over the full height and the control region takes every remaining pixel, so nothing
 * is reserved for an empty region above it.
 */
function SideScreenSurface({ screen }: { screen: ScreenConfiguration }) {
	if (screen.content.type !== "fixed_side_pane") return null;
	const { side, width_percent, pane } = screen.content;
	return (
		<div
			className={`screen-shell side-content fixed-${side}`}
			style={
				{ "--fixed-side-pane-width": `${width_percent}%` } as CSSProperties
			}
		>
			<NativeDragStrip compactFullscreen />
			<FixedScreenPane pane={pane} />
			<div className="screen-side-base">
				<ScreenControlRegion screen={screen} />
			</div>
		</div>
	);
}

/** Controls only: the control region owns the full screen height. */
function ControlScreenSurface({ screen }: { screen: ScreenConfiguration }) {
	return (
		<div className="screen-shell utility-content">
			<NativeDragStrip compactFullscreen />
			<ScreenControlRegion screen={screen} />
		</div>
	);
}

function ScreenSurface({ id }: { id: string }) {
	const server = useScreens();
	const screen = server.screens?.screens.find((item) => item.id === id);
	const closing = useScreenWindowPersistence(screen, server.saveScreen);
	if (server.screens && !screen)
		return (
			<ErrorAlert
				as="div"
				className="connection-cover parameter-empty"
				role="alert"
			>
				<b>Screen unavailable</b>
				<small>
					This screen was removed or this browser link is not authorized for the
					current desk.
				</small>
			</ErrorAlert>
		);
	if (!screen)
		return (
			<LoadingSurface
				className="connection-cover"
				showMark
				title="Loading screen…"
				detail="Waiting for the assigned screen configuration"
			/>
		);
	if (screen.content.type === "fixed_pane")
		return <FixedScreenSurface screen={screen} />;
	if (screen.content.type === "fixed_side_pane")
		return <SideScreenSurface screen={screen} />;
	if (screen.content.type === "control_surface")
		return <ControlScreenSurface screen={screen} />;
	return (
		<DesktopScreenSurface
			screen={screen}
			saveScreen={server.saveScreen}
			closing={closing}
		/>
	);
}

export function ScreenApp({ id }: { id: string }) {
	return (
		<>
			<QuitConfirmOverlay />
			<ServerRuntime sessionRole="secondary">
				<AppProvider>
					<PatchFeatureBoundary>
						<ScreenSurface id={id} />
						<DeskModalHost />
						<ConnectionState />
						<DeskLoadingOverlay />
					</PatchFeatureBoundary>
				</AppProvider>
				<DeskLockOverlay />
			</ServerRuntime>
		</>
	);
}
