import { FormLayout, NumberField } from "@tosklight/ui";
import type { PsnConfiguration, PsnEdit } from "../../api/client/psn";

/**
 * Where the tracking system's stage is, in the show's stage.
 *
 * Usually nothing: both agree on metres and on which way is up. What differs is where the
 * tracking system was told its origin is, and which way round it was set up.
 */
export function PsnCalibrationForm({
	configuration,
	disabled,
	onEdit,
}: {
	configuration: PsnConfiguration;
	disabled: boolean;
	onEdit: (edit: PsnEdit) => void;
}) {
	const { calibration } = configuration;
	return (
		<>
			<h3>Calibration</h3>
			<FormLayout columns={3} labelPlacement="top">
				{(["x", "y", "z"] as const).map((axis, index) => (
					<NumberField
						key={`offset-${axis}-${calibration.offsetMetres[index]}`}
						label={`Origin ${axis} (m)`}
						allowDecimal
						disabled={disabled}
						defaultValue={calibration.offsetMetres[index]}
						onBlur={(event) => {
							const value = Number(event.currentTarget.value);
							if (value === calibration.offsetMetres[index]) return;
							const offsetMetres = [...calibration.offsetMetres] as typeof calibration.offsetMetres;
							offsetMetres[index] = value;
							onEdit({ calibration: { ...calibration, offsetMetres } });
						}}
					/>
				))}
				<NumberField
					label="Rotation (°)"
					description="About the show's up axis, for a tracking system set up facing another way."
					key={`rotation-${calibration.rotationDegrees}`}
					allowDecimal
					disabled={disabled}
					defaultValue={calibration.rotationDegrees}
					onBlur={(event) => {
						const rotationDegrees = Number(event.currentTarget.value);
						if (rotationDegrees !== calibration.rotationDegrees)
							onEdit({ calibration: { ...calibration, rotationDegrees } });
					}}
				/>
				<NumberField
					label="Scale"
					key={`scale-${calibration.scale}`}
					allowDecimal
					disabled={disabled}
					defaultValue={calibration.scale}
					onBlur={(event) => {
						const scale = Number(event.currentTarget.value);
						if (scale !== calibration.scale)
							onEdit({ calibration: { ...calibration, scale } });
					}}
				/>
			</FormLayout>
		</>
	);
}
