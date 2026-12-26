const expectationWords = new Set([
	"absent",
	"active",
	"button",
	"cells",
	"configuration",
	"dirty",
	"empty",
	"fixtures",
	"metadata",
	"named",
	"present",
	"ready",
	"revision",
	"runtime",
	"selected",
	"state",
	"unpatched",
	"zones",
]);

const worldFamilies = {
	app: ["Browser UI"],
	attachedEncoder: ["Browser UI", "Attached hardware", "OSC"],
	builtIn: ["Browser UI"],
	clock: ["Test clock"],
	command: ["Command line"],
	crossSurface: ["Browser UI", "OSC", "Cross-surface state"],
	cue: ["Cue runtime"],
	demo: ["Browser UI", "Generated artifacts"],
	desktop: ["Browser UI", "Desktop layout"],
	deskLock: ["Browser UI", "Desk Lock", "Screens"],
	dmx: ["DMX output"],
	dynamic: ["Dynamics"],
	encoder: ["Programmer", "Encoder controls"],
	expect: ["Semantic oracle"],
	expectFixtureDMX: ["DMX output"],
	expectFixtureDMXAbsent: ["DMX output"],
	expectFixtureValue: ["Resolved output"],
	group: ["Groups"],
	hardware: ["Attached hardware", "OSC"],
	hardwareSimulator: ["Hardware simulator", "OSC"],
	highlight: ["Highlight"],
	keypad: ["Command keypad"],
	moveInBlack: ["Move in Black", "Show Patch", "Cue runtime"],
	files: ["Browser UI", "File Manager", "Text Editor"],
	operatorShell: ["Browser UI", "Operator shell"],
	output: ["Output runtime"],
	page: ["Playback pages"],
	patch: ["Show Patch"],
	playback: ["Playbacks"],
	playbackConfiguration: ["Browser UI", "Playback Configuration", "Playbacks"],
	preload: ["Preload"],
	preset: ["Presets"],
	programmer: ["Programmer"],
	record: ["Recording"],
	recipe: ["Test recipe"],
	screen: ["Secondary screen"],
	screenshot: ["Generated artifacts"],
	selection: ["Selection"],
	show: ["Show files"],
	special: ["Programmer"],
	speedGroup: ["Speed Groups"],
	stage: ["Browser UI", "Stage", "Visualization runtime"],
	timing: ["Programmer timing", "Cue timing"],
	systemIntegration: ["Browser UI", "Desk integrations"],
	virtualPlayback: ["Browser UI", "Virtual Playbacks"],
};

const returnedFamilies = {
	cueEditor: ["Browser UI", "Cues"],
	cueListSettings: ["Browser UI", "Cuelist Settings"],
	desktopBuilder: ["Browser UI", "Desktop layout"],
	preloadSettings: ["Browser UI", "Preload Settings"],
	screenHandle: ["Secondary screen"],
};

// Public calls used by marked scenarios are opt-in. A new helper path must be
// reviewed here so generic prose never silently invents its meaning.
const supportedCallPaths = new Set([
	"app.expect.ready",
	"app.open",
	"builtIn.open",
	"clock.advanceBy",
	"clock.advanceStep",
	"clock.at",
	"command.execute",
	"command.clear",
	"command.expect",
	"command.history.expectAcceptedAndRejected",
	"command.type",
	"command.via.api.execute",
	"command.via.api.type",
	"command.via.ui.execute",
	"crossSurface.completeOneSharedValueFromSeveralSurfaces",
	"crossSurface.executeOscGroupCommandAndVerifyOutput",
	"crossSurface.expectCompleteFeedbackForPage",
	"crossSurface.expectSubscribersShareTheDeskCommandLine",
	"crossSurface.applyGroupOneAtFiftyViaApi",
	"crossSurface.applyGroupOneAtFiftyViaOsc",
	"crossSurface.reconcileExternalGroupMutation",
	"crossSurface.rejectInvalidGroupCommand",
	"crossSurface.verifyExplicitPageOscAddressingAndPickup",
	"cue.expect.metadata",
	"cue.expect.absent",
	"cue.expect.groupValue",
	"cue.expect.present",
	"cue.expect.trigger",
	"cue.expect.groupValueTiming",
	"cue.expectList.configuration",
	"cue.configure",
	"cue.cue",
	"cue.delete",
	"cue.deleteViaApi",
	"cue.goto",
	"cue.openEditor",
	"cue.reopenEditor",
	"cue.transferChoice.cancel",
	"cueEditor.edit",
	"cueEditor.expect.selected",
	"cueEditor.expect.structure",
	"cueEditor.inspectSettings",
	"cueEditor.openSettings",
	"cueEditor.reject",
	"cueEditor.select",
	"cueListSettings.configure",
	"cueListSettings.expectDefaults",
	"cueListSettings.save",
	"demo.run",
	"desktop.closeSettings",
	"desktop.configure",
	"desktop.create",
	"desktop.openSettingsFor",
	"desktopBuilder.addPane",
	"desktopBuilder.apply",
	"desktopBuilder.expectStagePane",
	"deskLock.expectButtonFallback",
	"deskLock.expectPinProtectionAcrossScreens",
	"deskLock.expectScreenSettingsOwnership",
	"encoder.beam.gobo1.via.api.set",
	"encoder.clear",
	"encoder.color.amber.via.api.set",
	"encoder.color.blue.via.api.set",
	"encoder.color.green.via.api.set",
	"encoder.color.red.via.api.set",
	"encoder.color.white.via.api.set",
	"encoder.discrete.set",
	"encoder.intensity.dimmer.release",
	"encoder.intensity.dimmer.via.api.add",
	"encoder.intensity.dimmer.via.api.set",
	"encoder.intensity.dimmer.via.api.subtract",
	"encoder.intensity.dimmer.via.osc.add",
	"encoder.intensity.dimmer.via.osc.subtract",
	"encoder.intensity.dimmer.via.ui.add",
	"encoder.intensity.dimmer.via.ui.drag",
	"encoder.intensity.dimmer.via.ui.set",
	"encoder.intensity.dimmer.via.ui.subtract",
	"encoder.position.pan.via.api.set",
	"encoder.position.pan.via.ui.set",
	"encoder.position.tilt.via.api.set",
	"expect.rejects.toThrow",
	"expect.toThrow",
	"expect.not.toBe",
	"expect.not.toBeNull",
	"expect.not.toHaveClass",
	"expect.outputPacket",
	"expect.selection",
	"expect.toBe",
	"expect.toBeLessThan",
	"expect.toContainText",
	"expect.toEqual",
	"expect.toHaveAttribute",
	"expect.toHaveClass",
	"expect.toHaveCount",
	"expect.toHaveLength",
	"expect.toMatchObject",
	"expect.poll.toBe",
	"expectFixtureDMX",
	"expectFixtureDMXAbsent",
	"expectFixtureValue",
	"files.expectEditorDirtySave",
	"files.expectEditorModes",
	"files.expectHostedPicker",
	"files.expectManagerEditsText",
	"files.expectManagerOperations",
	"files.expectSetupLaunchers",
	"files.expectSystemPickerFallback",
	"files.expectTwoEditorLifecycle",
	"group.expect.absent",
	"group.expectApiAuthenticationRejected",
	"dynamic.apply",
	"dynamic.create",
	"dynamic.expect.targetless",
	"dynamic.editor.addLane",
	"dynamic.editor.chooseCurve",
	"dynamic.editor.create",
	"dynamic.editor.expect.encoder",
	"dynamic.editor.expect.laneConfiguration",
	"dynamic.editor.expect.lanes",
	"dynamic.editor.expect.positionCenters",
	"dynamic.editor.expect.noError",
	"dynamic.editor.preview",
	"dynamic.editor.stopPreview",
	"dynamic.editor.selectLane",
	"dynamic.editor.setEncoder",
	"dynamic.editor.takeSelectionAndClose",
	"dynamic.editor.toggle",
	"group.expectStaleApiRecordRejected",
	"group.expect.empty",
	"group.expect.fixtures",
	"group.expect.metadata",
	"group.expect.present",
	"group.recordViaApi",
	"group.snapshot",
	"group.via.api.delete",
	"group.via.api.select",
	"group.via.api.store",
	"group.via.keypad.store",
	"group.via.keypad.delete",
	"group.via.pool.edit",
	"group.via.pool.select",
	"group.via.pool.store",
	"hardware.connect",
	"hardware.disconnect",
	"hardwareSimulator.expectEncoderAndNavigationTokens",
	"hardwareSimulator.expectGeometryAndIndependentFaders",
	"hardwareSimulator.expectShiftRecordPointerSequences",
	"highlight.via.api.off",
	"highlight.via.api.on",
	"highlight.via.osc.toggle",
	"highlight.off",
	"highlight.on",
	"highlight.expectSelection",
	"highlight.waitForControlDebounce",
	"keypad.press",
	"moveInBlack.expectConfiguration",
	"moveInBlack.expectSafetyDelay",
	"moveInBlack.expectState",
	"moveInBlack.install",
	"moveInBlack.reopenPatch",
	"moveInBlack.reset",
	"moveInBlack.via.ui.selectFixture",
	"moveInBlack.via.ui.setDelay",
	"moveInBlack.via.ui.setEnabled",
	"operatorShell.expectDesktopAndDeskTerminology",
	"operatorShell.expectFixtureBrowserAlignment",
	"operatorShell.expectOperatorFilePickerContracts",
	"page.create",
	"page.expect.named",
	"page.expect.selected",
	"page.map",
	"page.rename",
	"page.via.api.select",
	"page.via.ui.select",
	"output.network.add",
	"output.network.expectDiagnostic",
	"output.network.expectNoPacket",
	"output.network.expectPacket",
	"output.network.expectSamePayload",
	"output.network.expectStored",
	"output.network.failure",
	"output.network.installSixteenBitFixture",
	"output.network.mark",
	"patch.expect.address",
	"patch.expect.unpatched",
	"patch.keepOldAddressAfterConflict",
	"patch.prepareAddressConflict",
	"patch.via.api.add",
	"patch.via.api.remove",
	"patch.via.ui.address",
	"patch.via.ui.unpatch",
	"playback.configure",
	"playback.expect.configuration",
	"playback.expect.present",
	"playback.expect.runtime",
	"playback.expect.selected",
	"playback.expectActivatedTogether",
	"playback.fader",
	"playback.go",
	"playback.goBack",
	"playback.nameTargetCuelist",
	"playback.off",
	"playback.on",
	"playback.open",
	"playback.pause",
	"playback.release",
	"playback.select",
	"playback.selectFromHardwareCard",
	"playback.toggle",
	"playback.via.api.go",
	"playback.via.api.off",
	"playback.via.api.on",
	"playback.via.api.select",
	"playback.via.ui.flash.hold",
	"playback.via.ui.go",
	"playback.via.ui.swap.hold",
	"playback.via.ui.temp",
	"playbackConfiguration.assignCueList",
	"playbackConfiguration.assignGrandMaster",
	"playbackConfiguration.assignGroupMaster",
	"playbackConfiguration.clear",
	"playbackConfiguration.clearPage",
	"playbackConfiguration.expectAssignment",
	"playbackConfiguration.expectCueListPresent",
	"playbackConfiguration.expectInspectionWithoutMutation",
	"playbackConfiguration.expectMasters",
	"playbackConfiguration.expectSwap",
	"playbackConfiguration.expectTemporary",
	"playbackConfiguration.expectUnassigned",
	"playbackConfiguration.prepareActionMatrix",
	"playbackConfiguration.prepareAssignment",
	"playbackConfiguration.prepareCrossfade",
	"playbackConfiguration.prepareInspection",
	"playbackConfiguration.prepareMasters",
	"playbackConfiguration.prepareTempAndSwap",
	"playbackConfiguration.press",
	"playbackConfiguration.selectContentsWithoutPlaybackMutation",
	"playbackConfiguration.setButton",
	"playbackConfiguration.setSlotFader",
	"preload.release",
	"preload.setFixtureValue",
	"preload.start",
	"preload.commit",
	"preload.configure",
	"preload.expect.active",
	"preload.expect.atomicCommit",
	"preload.expect.inactive",
	"preload.expect.pending",
	"preload.expect.pendingMatching",
	"preload.expect.pendingPlaybackActions",
	"preload.openSettings",
	"preload.via.api.commit",
	"preload.via.ui.release",
	"preloadSettings.configure",
	"preloadSettings.expect.mask",
	"preset.expect.absent",
	"preset.expect.button",
	"preset.expect.metadata",
	"preset.expect.present",
	"preset.expectVisibleSelection",
	"preset.expectVisibleSelectionCount",
	"preset.recall",
	"preset.requiredObject",
	"preset.tapEmptyPoolSlot",
	"preset.via.api.recall",
	"preset.via.api.store",
	"preset.via.api.update",
	"preset.via.keypad.delete",
	"preset.via.keypad.recall",
	"preset.via.keypad.store",
	"preset.via.osc.recall",
	"preset.via.pool.edit",
	"preset.via.pool.recall",
	"preset.via.pool.store",
	"programmer.priority.via.api.set",
	"record.append",
	"record.cue",
	"record.cueOnly",
	"record.playback",
	"record.recordViaApi",
	"record.via.api.cue",
	"record.via.ui.playback",
	"screen.create",
	"screenHandle.close",
	"screenHandle.expectBridgeAction",
	"screenHandle.expectFixedPane",
	"screenHandle.page.expectSelected",
	"screenHandle.page.select",
	"screenHandle.remove",
	"screenshot.application",
	"screenshot.builtIn",
	"screenshot.dialog",
	"selection.clear",
	"selection.fixtures.via.click.item",
	"selection.fixtures.via.ui.item",
	"selection.fixtures.via.ui.items",
	"selection.groups.via.api.range",
	"selection.groups.via.pool.item",
	"selection.fixtures.via.api.item",
	"selection.fixtures.via.api.items",
	"selection.fixtures.via.fixtureSheet.item",
	"selection.fixtures.via.fixtureSheet.items",
	"selection.fixtures.via.fixtureSheet.range",
	"selection.fixtures.via.keypad.range",
	"selection.fixtures.via.osc.item",
	"selection.fixtures.via.stage.range",
	"selection.groups.range",
	"selection.groups.via.pool.range",
	"selection.observe",
	"selection.targets",
	"show.create",
	"show.contractIdentity",
	"show.expect.active",
	"show.expect.dirty",
	"show.expect.recovered",
	"show.expect.recoveryRequired",
	"show.expect.revision",
	"show.loadCleanDefault",
	"show.load",
	"show.loadRevision",
	"show.recovery.prepareMalformedActive",
	"show.restart",
	"show.resetWorkingCopy",
	"show.save",
	"show.saveAs",
	"show.saveRevision",
	"show.use",
	"show.colorModel",
	"show.via.ui.loadRevision",
	"show.via.ui.saveAs",
	"show.via.ui.saveRevision",
	"speedGroup.A.expect.bpm",
	"speedGroup.A.expect.bpmWithin",
	"speedGroup.A.expect.synchronizedFrom",
	"speedGroup.A.via.click.tapTempo",
	"speedGroup.B.expect.bpm",
	"speedGroup.C.expect.bpm",
	"speedGroup.C.expect.synchronizedFrom",
	"speedGroup.D.expect.bpm",
	"speedGroup.E.expect.bpm",
	"stage.assertChangingFrameBudget",
	"stage.beginChangingFrameMeasurement",
	"stage.captureRetainedSceneState",
	"stage.expectCanvasCapture",
	"stage.expectContextRecovery",
	"stage.expectLane",
	"stage.expectNoStructuralRebuildSince",
	"stage.expectQuality",
	"stage.expectRecovered",
	"stage.expectRendererCreatedSince",
	"stage.expectRendererReleasedSince",
	"stage.expectSettledRendererIdle",
	"stage.expectStale",
	"stage.interruptVisualization",
	"stage.prepareSocketRecoveryProof",
	"stage.resumeVisualization",
	"stage.selectFixture",
	"stage.waitForChangingFrame",
	"special.color.applyRangeWithHardwareShift",
	"special.color.applyRangeWithShift",
	"special.color.cancelRangeWithShift",
	"special.color.expectPrior",
	"special.color.expectRange",
	"special.color.expectSelectionPreserved",
	"special.color.prepareRangeContract",
	"special.color.setUniform",
	"special.position.expectAtHome",
	"special.position.expectBeforeReturnHome",
	"special.position.expectUnavailable",
	"special.position.prepareReturnHomeContract",
	"special.position.returnHome",
	"timing.cueFade.set",
	"timing.programmerFade.setCommandLineAtEnabled",
	"timing.programmerFade.via.api.set",
	"systemIntegration.expectFixtureProfileCreation",
	"systemIntegration.expectHighlightErrorOverlay",
	"systemIntegration.expectMatterBridgeToggle",
	"systemIntegration.expectSoundToLightConfiguration",
	"attachedEncoder.expectMultiPointIntensitySpread",
	"attachedEncoder.expectMultiPointPanSpread",
	"attachedEncoder.expectNavigationAndSecondaryEncoder",
	"attachedEncoder.expectTypedIntensitySpread",
	"virtualPlayback.activate",
	"virtualPlayback.assignSource",
	"virtualPlayback.configureTopButton",
	"virtualPlayback.createExclusionZone",
	"virtualPlayback.createExclusionZoneWithAttachedShift",
	"virtualPlayback.createSoloRegionWithAttachedShift",
	"virtualPlayback.deleteExclusionZone",
	"virtualPlayback.deleteSoloRegion",
	"virtualPlayback.expect.assignment",
	"virtualPlayback.expect.button",
	"virtualPlayback.expect.cells",
	"virtualPlayback.expect.effectivePage",
	"virtualPlayback.expect.fence",
	"virtualPlayback.expect.logicalCells",
	"virtualPlayback.expect.mountedCellsBelow",
	"virtualPlayback.expect.physicalRuntimeAbsent",
	"virtualPlayback.expect.runtime",
	"virtualPlayback.expect.zones",
	"virtualPlayback.reload",
	"virtualPlayback.setMainPage",
]);

const exactNarrations = new Map([
	[
		"dynamic.editor.create",
		([pool, lane]) =>
			`Tap empty Dynamics tile ${pool} and choose the lane ${lane} in the lane chooser.`,
	],
	[
		"dynamic.editor.addLane",
		([, lane]) => `Tap + Add Lane and choose the lane ${lane}.`,
	],
	[
		"dynamic.editor.selectLane",
		([index, label]) => `Select lane ${index}, ${label}, in the Dynamics editor.`,
	],
	[
		"dynamic.editor.chooseCurve",
		([curve]) => `Choose the ${curve} curve function for the selected lane.`,
	],
	[
		"dynamic.editor.setEncoder",
		([label, value]) => `Enter ${value} on the ${label} lane encoder's value modal.`,
	],
	[
		"dynamic.editor.expect.encoder",
		([label, display]) => `The ${label} lane encoder reads ${display}.`,
	],
	[
		"dynamic.editor.expect.lanes",
		([dynamic, lanes]) => `${dynamic} stores the lanes ${lanes}.`,
	],
	[
		"dynamic.editor.expect.positionCenters",
		() => "Both Fixture Sheet rows retain their home angles and the Pan encoder shows a single center.",
	],
	[
		"dynamic.editor.expect.noError",
		() => "The Dynamics editor shows no error.",
	],
	[
		"dynamic.editor.preview",
		([live]) => live === "true"
			? "Tap Preview live in the Dynamics editor."
			: "Tap Preview in Preload to animate the editor only.",
	],
	[
		"dynamic.editor.stopPreview",
		() => "Stop the preview in the Dynamics editor.",
	],
	[
		"dynamic.editor.takeSelectionAndClose",
		() =>
			"In Dynamic Settings › Targets tap Take Selection, then go back to the pool.",
	],
	[
		"dynamic.editor.toggle",
		([dynamic]) => `Tap the pool tile of ${dynamic} to toggle it.`,
	],
	[
		"app.open",
		([target]) =>
			`Open the ToskLight browser application${target ? ` at ${target}` : ""}.`,
	],
	["app.expect.ready", () => "The ToskLight browser application is ready."],
	["show.use", ([show]) => `Use the isolated ${show} show.`],
	[
		"show.colorModel",
		([model]) => `Set the active show's color programming model to ${model}.`,
	],
	[
		"cue.cue",
		([playback, cue]) =>
			`Read stored Cue ${cue} from the Cuelist assigned to Playback ${playback}.`,
	],
	[
		"preset.requiredObject",
		([family, number]) =>
			`Read the stored ${family} Preset ${number}, requiring that it exists.`,
	],
	["show.create", ([name]) => `Create the show ${name}.`],
	["show.load", ([show]) => `Load the show ${show}.`],
	["show.save", () => "Save the active show."],
	["show.saveAs", ([name]) => `Save the active show as ${name}.`],
	["show.saveRevision", ([name]) => `Save a named show revision ${name}.`],
	[
		"show.loadRevision",
		([show, revision]) => `Load revision ${revision} of ${show}.`,
	],
	["show.resetWorkingCopy", () => "Reset the isolated working copy."],
	[
		"show.expect.active",
		([show]) => `Show → active is ${describeActiveShowReference(show)}.`,
	],
	["show.expect.dirty", ([dirty]) => `Show → dirty is ${dirty}.`],
	[
		"show.expect.revision",
		([revision]) => `Show → revision matches ${revision}.`,
	],
	["command.execute", ([command]) => `Execute the desk command ${command}.`],
	[
		"command.via.ui.execute",
		([command]) => `Execute the desk command ${command} through the visible command line.`,
	],
	[
		"command.via.api.execute",
		([command]) => `Execute the desk command ${command} through the API.`,
	],
	["command.expect", ([value]) => `Command line shows ${value}.`],
	["expect.toBe", ([actual, expected]) => `${actual} is ${expected}.`],
	["expect.toEqual", ([actual, expected]) => `${actual} equals ${expected}.`],
	[
		"expect.toMatchObject",
		([actual, expected]) => `${actual} matches ${expected}.`,
	],
	[
		"expect.rejects.toThrow",
		([operation, error]) => `Calling ${operation} rejects with ${error}.`,
	],
	["keypad.press", ([keys]) => `Press keypad keys ${keys}.`],
	["clock.advanceBy", ([duration]) => `Advance the test clock by ${duration}.`],
	[
		"timing.programmerFade.setCommandLineAtEnabled",
		([enabled]) => `Programmer Fade → command-line AT fade is ${enabled}.`,
	],
	[
		"clock.advanceStep",
		() => "Advance the test clock by one deterministic step.",
	],
	[
		"expectFixtureDMX",
		([target, expected]) => `${target} DMX equals ${expected}.`,
	],
	["expectFixtureDMXAbsent", ([target]) => `${target} has no DMX output.`],
	[
		"expectFixtureValue",
		([target, expected]) => `${target} resolved values equal ${expected}.`,
	],
	[
		"demo.run",
		() =>
			"Run the complete narrated Full HD product-demo workflow and its internal semantic assertions.",
	],
	[
		"hardware.connect",
		() => "Connect the simulated attached hardware surface.",
	],
	[
		"hardware.disconnect",
		() => "Disconnect the simulated attached hardware surface.",
	],
	["selection.clear", () => "Clear the current selection."],
	[
		"encoder.clear",
		() => "Clear Programmer values through the encoder intent.",
	],
	["preload.start", () => "Start blind Preload programming."],
	["preload.release", () => "Release blind Preload programming."],
	[
		"desktopBuilder.addPane",
		([type, geometry]) => `Add the ${type} pane with layout ${geometry}.`,
	],
	["desktopBuilder.apply", () => "Apply the configured Desktop layout."],
	["screenHandle.open", () => "Open the configured secondary screen."],
	["screenHandle.close", () => "Close the configured secondary screen."],
	["screenHandle.remove", () => "Remove the configured secondary screen."],
	[
		"screenHandle.expectBridgeAction",
		([action]) => `Secondary-screen bridge action is ${action}.`,
	],
	[
		"screenHandle.expectFixedPane",
		([pane]) => `Secondary screen → fixed pane is ${pane}.`,
	],
	[
		"screenHandle.page.expectSelected",
		([page]) => `Secondary screen → selected page is ${page}.`,
	],
	[
		"screenshot.application",
		([name]) => `Capture application screenshot ${name}.`,
	],
	[
		"screenshot.builtIn",
		([pane, name]) => `Capture ${pane} pane screenshot ${name}.`,
	],
	[
		"screenshot.dialog",
		([dialog, name]) => `Capture ${dialog} dialog screenshot ${name}.`,
	],
]);

const implicitOutcomes = new Map([
	[
		"crossSurface.completeOneSharedValueFromSeveralSurfaces",
		"One command line is built from several surfaces of the desk and completed once, writing one value into the desk's one Programmer.",
	],
	[
		"crossSurface.reconcileExternalGroupMutation",
		"The browser reconciles external Group membership and Programmer value mutations before and after reload.",
	],
	[
		"crossSurface.rejectInvalidGroupCommand",
		"Invalid visible input leaves Programmer and rendered output state unchanged.",
	],
	[
		"demo.run",
		"Complete product-demo workflow and its internal semantic assertions pass.",
	],
]);

const preconditionCallPaths = new Set([
	"app.expect.ready",
	"app.open",
	"show.create",
	"show.load",
	"show.loadRevision",
	"show.resetWorkingCopy",
	"show.save",
	"show.saveAs",
	"show.saveRevision",
	"show.use",
	"show.via.ui.loadRevision",
	"show.via.ui.saveAs",
	"show.via.ui.saveRevision",
]);

const toolCallPaths = new Set([
	"screenshot.application",
	"screenshot.builtIn",
	"screenshot.dialog",
]);

const routeSurfaces = new Map([
	["api", "Typed API"],
	["click", "Browser UI"],
	["fixtureSheet", "Fixture Sheet"],
	["keypad", "Command keypad"],
	["osc", "OSC"],
	["pool", "Pool UI"],
	["shiftClick", "Browser UI"],
	["stage", "Stage"],
	["touch", "Touch UI"],
	["ui", "Browser UI"],
]);

export function narrateCall(call) {
	if (!supportedCallPaths.has(call.path)) return undefined;
	const family = call.path.split(".")[0];
	const familySurfaces = worldFamilies[family] ?? returnedFamilies[family];
	if (!familySurfaces) return undefined;

	const explicit = exactNarrations.get(call.path);
	const kind = preconditionCallPaths.has(call.path)
		? "precondition"
		: toolCallPaths.has(call.path)
			? "tool"
			: expectationKind(call.path, call.root);
	const description = explicit
		? explicit(call.arguments)
		: genericNarration(call.path, call.arguments, kind);
	const surfaces = new Set(familySurfaces);
	for (const segment of call.path.split(".")) {
		const route = routeSurfaces.get(segment);
		if (route) surfaces.add(route);
	}
	return {
		kind,
		description,
		surfaces: [...surfaces].sort(),
		resultType: resultTypeFor(call.path),
		expectedOutcome: implicitOutcomes.get(call.path),
		contextLabel: contextLabelFor(call),
		presentation: presentationFor(call),
	};
}

function expectationKind(callPath, root) {
	if (root === "expect") return "expected-outcome";
	if (
		callPath.startsWith("expect.") ||
		callPath.startsWith("expectFixture") ||
		callPath.includes(".expect.") ||
		callPath.split(".").at(-1).startsWith("expect")
	)
		return "expected-outcome";
	const terminal = callPath.split(".").at(-1);
	return expectationWords.has(terminal) && callPath.includes("expect")
		? "expected-outcome"
		: "step";
}

function genericNarration(callPath, args, kind) {
	const words = callPath
		.split(".")
		.filter((part) => part !== "via" && part !== "expect")
		.map(humanize)
		.join(" → ");
	const subject = `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
	if (kind === "expected-outcome")
		return `${subject}${args.length ? `: ${args.join(", ")}` : ""}.`;
	return `${subject}${args.length ? ` with ${args.join(", ")}` : ""}.`;
}

function describeActiveShowReference(value) {
	const result = /^\$[A-Za-z_$][\w$]* \(result of ([^)]+)\)$/u.exec(
		value ?? "",
	);
	if (!result) return describeShowReference(value);
	const descriptions = {
		"show.create": "the created show",
		"show.loadRevision": "the loaded revision copy",
		"show.saveAs": "the saved show copy",
		"show.via.ui.loadRevision": "the loaded revision copy",
	};
	return descriptions[result[1]] ?? value;
}

function humanize(value) {
	if (/^[A-Z]$/u.test(value)) return value;
	return value
		.replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
		.replaceAll("_", " ")
		.toLowerCase();
}

function resultTypeFor(callPath) {
	if (callPath === "cue.openEditor" || callPath === "cue.reopenEditor")
		return "cueEditor";
	if (callPath === "cueEditor.openSettings") return "cueListSettings";
	if (callPath === "desktop.configure") return "desktopBuilder";
	if (callPath === "preload.openSettings") return "preloadSettings";
	if (callPath === "screen.create") return "screenHandle";
	return undefined;
}

function contextLabelFor(call) {
	if (call.path !== "show.use") return undefined;
	const show = call.arguments[0];
	if (!show || show.includes("<unresolved:")) return undefined;
	return { kind: "show", label: describeShowReference(show) };
}

function describeShowReference(show) {
	const enumMember = /^Show\.([A-Za-z0-9_]+)$/u.exec(show);
	return (enumMember?.[1] ?? show)
		.replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
		.replaceAll("_", " ");
}

function presentationFor(call) {
	if (call.path === "desktopBuilder.addPane")
		return { omitStructuredArguments: true };
	if (call.path === "desktop.configure") {
		const label = literalLabel(call.arguments[0]);
		return label
			? { badges: [{ kind: "desktop", label }], omitArguments: [0] }
			: undefined;
	}
	if (call.path === "screen.create") {
		const label = objectStringField(call.arguments[0], "name");
		return {
			badges: label ? [{ kind: "screen", label }] : [],
			omitConfigurationFields: ["name", "display", "bounds"],
		};
	}
	return undefined;
}

function literalLabel(value) {
	if (!value) return undefined;
	try {
		const parsed = JSON.parse(value);
		return typeof parsed === "string" ? parsed : undefined;
	} catch {
		return undefined;
	}
}

function objectStringField(value, field) {
	if (field !== "name") return undefined;
	const match = /(?:^|[{,]\s*)name:\s*("(?:\\.|[^"\\])*")/u.exec(value ?? "");
	return literalLabel(match?.[1]);
}

export function catalogFamilies() {
	return {
		world: Object.keys(worldFamilies).sort(),
		returned: Object.keys(returnedFamilies).sort(),
	};
}
