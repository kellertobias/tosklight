import { usePlacementSubmit } from "@tosklight/patch";
import { Button, ModalRegistration, ModalTitleBar } from "@tosklight/ui";
import { Fragment } from "react";
import {
	ConsoleNumberField,
	ConsoleTextField,
	parsePatchAddress,
} from "../../input/ConsoleFields";
import { fixtureDefinitionKey } from "../fixtureProfileModel";
import { incrementFixtureName, isDmxPatchable, isInternal, isVisualOnly } from "../patchUtils";
import { type PatchController, usePatchController } from "./controller";
import { FixtureModeSelect } from "./fixtureDisplay";
import {
	batchPatchError,
	parseFixtureNumber,
	parseVirtualFixtureNumber,
	placementBatchCount,
} from "./fixtureIds";
import { definitionSplits } from "./patchModel";
import { addPlacementBatch } from "./placementBatch";
import {
	changePlacementUniverse,
	requestPlacementClose,
	setPlacementEmpty,
	updateBatchPatch,
	updatePlacementCount,
	updatePlacementPatch,
	updateSplitPlacementPatch,
} from "./placementDraft";
import { UniverseMap } from "./UniverseMap";

export function FixturePlacement() {
	const controller = usePatchController();
	const definition = controller.data.definition;
	const placement = usePlacementSubmit(
		!controller.ui.placementOpen || placementIsDisabled(controller),
		() => addPlacementBatch(controller),
	);
	if (!controller.ui.placementOpen || !definition) return null;
	const close = () => requestPlacementClose(controller);
	return (
		<ModalRegistration onClose={close}>
			<div className="stacked-modal-layer">
				<section className="nested-modal fixture-placement-modal">
					<PlacementHeader controller={controller} placement={placement} />
					<div className="placement-grid" onKeyDown={placement.onKeyDown}>
						<PlacementFields controller={controller} />
						{isDmxPatchable(definition) && !controller.ui.placementEmpty && (
							<PlacementUniverseMap controller={controller} />
						)}
					</div>
				</section>
			</div>
		</ModalRegistration>
	);
}

function PlacementHeader({
	controller,
	placement,
}: {
	controller: PatchController;
	placement: ReturnType<typeof usePlacementSubmit>;
}) {
	const { definition, family } = controller.data;
	if (!definition) return null;
	return (
		<ModalTitleBar
			title={`${isDmxPatchable(definition) ? "Patch" : "Add"} ${family?.name ?? "fixture"}`}
			groups={[{
				id: "placement-actions",
				actions: [
					{ id: "cancel", label: "Cancel", onPress: () => requestPlacementClose(controller) },
					{
						id: "add",
						label: controller.ui.busy ? "Adding…" : `Add ${controller.ui.draft.count || 1} fixtures`,
						variant: "primary",
						disabled: placement.disabled,
						onPress: placement.submit,
					},
				],
			}]}
			closeLabel="Close Add Fixture"
			onClose={() => requestPlacementClose(controller)}
		/>
	);
}

function PlacementFields({ controller }: { controller: PatchController }) {
	const { definition, family } = controller.data;
	const { ui } = controller;
	if (!definition) return null;
	return (
		<div className="placement-fields">
			<FixtureModeSelect
				modes={family?.modes ?? []}
				value={fixtureDefinitionKey(definition)}
				onChange={ui.setDefinitionKey}
			/>
			{/* biome-ignore lint/a11y/noLabelWithoutControl: ConsoleTextField renders its native control inside this label. */}
			<label>
				Fixture name
				<ConsoleTextField
					label="Fixture name"
					autoFocus
					value={ui.draft.name}
					onChange={(name) => ui.setDraft({ ...ui.draft, name })}
				/>
			</label>
			<small>Trailing numbers increment automatically.</small>
			{/* biome-ignore lint/a11y/noLabelWithoutControl: ConsoleNumberField renders its native control inside this label. */}
			<label>
				Start fixture ID
				<ConsoleNumberField
					label="Start fixture ID"
					allowDecimal={isVisualOnly(definition)}
					value={ui.draft.fixtureNumber}
					onChange={(fixtureNumber) =>
						ui.setDraft({ ...ui.draft, fixtureNumber })
					}
				/>
			</label>
			<small>Taken fixture IDs are skipped automatically.</small>
			{/* biome-ignore lint/a11y/noLabelWithoutControl: ConsoleNumberField renders its native control inside this label. */}
			<label>
				Count
				<ConsoleNumberField
					label="Count"
					value={ui.draft.count}
					onChange={(count) => updatePlacementCount(controller, count)}
				/>
			</label>
			<PlacementPatchFields controller={controller} />
			{ui.status && <p className="patch-status">{ui.status}</p>}
		</div>
	);
}

function PlacementPatchFields({ controller }: { controller: PatchController }) {
	const definition = controller.data.definition;
	const { ui } = controller;
	if (!definition) return null;
	if (isVisualOnly(definition))
		return <p>This Venue element is visual only and has no DMX patch.</p>;
	if (isInternal(definition))
		return <p>This Internal fixture uses a local application service and has no DMX patch.</p>;
	const addressChoice = (
		<fieldset
			className="placement-address-choice"
			aria-label="Fixture placement address"
		>
			<Button
				active={!ui.placementEmpty}
				onClick={() => setPlacementEmpty(controller, false)}
			>
				Address
			</Button>
			<Button
				active={ui.placementEmpty}
				onClick={() => setPlacementEmpty(controller, true)}
			>
				Empty
			</Button>
		</fieldset>
	);
	if (ui.placementEmpty)
		return (
			<>
				{addressChoice}
				<p className="placement-empty-summary">
					<strong>Placement: Empty</strong>
					<br />
					<small>
						Fixtures remain selectable and programmable but send no DMX until
						patched.
					</small>
				</p>
			</>
		);
	if (definitionSplits(definition).length === 1)
		return (
			<>
				{addressChoice}
				{/* biome-ignore lint/a11y/noLabelWithoutControl: ConsoleTextField renders its native control inside this label. */}
				<label>
					Address (universe.address)
					<ConsoleTextField
						label="Address (universe.address)"
						value={ui.draft.patch}
						onChange={(patch) => updatePlacementPatch(controller, patch)}
					/>
				</label>
			</>
		);
	return (
		<>
			{addressChoice}
			<fieldset className="split-patch-fields">
				<legend>Independent split patches</legend>
				{definitionSplits(definition).map((split) => (
					<Fragment key={split.number}>
						{/* biome-ignore lint/a11y/noLabelWithoutControl: ConsoleTextField renders its native control inside this label. */}
						<label>
							Split {split.number} · {split.footprint} slots
							<ConsoleTextField
								label={`Split ${split.number} address`}
								value={ui.splitDrafts[split.number] ?? ""}
								onChange={(value) =>
									updateSplitPlacementPatch(controller, split.number, value)
								}
							/>
							<small>Clear to leave this split unpatched.</small>
						</label>
					</Fragment>
				))}
			</fieldset>
		</>
	);
}

function PlacementUniverseMap({ controller }: { controller: PatchController }) {
	const { definition, all, shownUniverse, shownAddress } = controller.data;
	const { ui } = controller;
	if (!definition) return null;
	const footprint =
		definitionSplits(definition)[0]?.footprint ?? definition.footprint;
	return (
		<UniverseMap
			fixtures={all}
			universe={shownUniverse}
			proposed={shownAddress}
			footprint={footprint}
			proposedLabel={`Fixture ${ui.draft.fixtureNumber || "—"} · ${ui.draft.name || definition.name}`}
			proposals={placementProposals(controller, footprint)}
			onAddress={(address) =>
				updateBatchPatch(controller, 0, shownUniverse, address)
			}
			onProposalAddress={(key, address) =>
				updateBatchPatch(controller, Number(key), shownUniverse, address)
			}
			onUniverse={(universe) => changePlacementUniverse(controller, universe)}
		/>
	);
}

function placementProposals(controller: PatchController, footprint: number) {
	const { definition, shownUniverse } = controller.data;
	const { ui } = controller;
	if (!definition) return [];
	return ui.batchPatches
		.map((patch) => parsePatchAddress(patch))
		.filter((patch): patch is { universe: number; address: number } =>
			Boolean(patch && patch.universe === shownUniverse),
		)
		.map((patch, index) => ({
			key: String(index),
			start: patch.address,
			footprint,
			label: `Fixture ${(parseFixtureNumber(ui.draft.fixtureNumber) ?? 1) + index} · ${incrementFixtureName(ui.draft.name || definition.name, index)}`,
		}));
}

function placementIsDisabled(controller: PatchController) {
	const { definition, all } = controller.data;
	const { ui } = controller;
	if (!definition || ui.busy || !placementBatchCount(ui.draft.count)) return true;
	if (isDmxPatchable(definition)) {
		if (parseFixtureNumber(ui.draft.fixtureNumber) == null) return true;
		if (ui.placementEmpty) return false;
		if (definitionSplits(definition).length === 1)
			return (
				!parsePatchAddress(ui.draft.patch) ||
				batchPatchError(
					ui.batchPatches
						.slice(0, placementBatchCount(ui.draft.count))
						.map(parsePatchAddress),
					definition.footprint,
					all,
				) != null
			);
		return definitionSplits(definition).some(
			(split) =>
				Boolean(ui.splitDrafts[split.number]?.trim()) &&
				!parsePatchAddress(ui.splitDrafts[split.number]),
		);
	}
	return isVisualOnly(definition)
		? parseVirtualFixtureNumber(ui.draft.fixtureNumber) == null
		: parseFixtureNumber(ui.draft.fixtureNumber) == null;
}
