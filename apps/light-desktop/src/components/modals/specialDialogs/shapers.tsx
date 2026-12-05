import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { useId, useRef, useState } from "react";
import { VerticalTouchFader } from "../../control/VerticalTouchFader";

export interface ShaperAttributeValue {
	value: number;
	mixed: boolean;
}

interface ShapersDialogProps {
	attributes: readonly string[];
	values: Readonly<Record<string, ShaperAttributeValue>>;
	disabled: boolean;
	apply: (attribute: string, value: number) => Promise<void>;
}

interface BladeControl {
	index: number;
	position: string | null;
	angle: string | null;
}

interface BladeGesture {
	pointerId: number;
	control: BladeControl;
	startX: number;
	startY: number;
	startPosition: number;
	startAngle: number;
	axisRadians: number;
}

interface RotationGesture {
	pointerId: number;
	startPointerAngle: number;
	startRotation: number;
}

const VIEWBOX_SIZE = 320;
const CENTER = VIEWBOX_SIZE / 2;
const APERTURE_RADIUS = 108;
const HANDLE_RADIUS = 24;
const BLADE_WIDTH = 360;
/** A closed iris still passes a pinpoint, matching the Visualizer's iris falloff. */
const IRIS_MINIMUM_OPENING = 0.08;

function clamp(value: number) {
	return Math.max(0, Math.min(1, value));
}

function wrap(value: number) {
	return ((value % 1) + 1) % 1;
}

function bladeControls(attributes: readonly string[]): BladeControl[] {
	const available = new Set(attributes);
	const controls: BladeControl[] = [];
	for (let index = 1; index <= 4; index += 1) {
		const position = `shaper.blade.${index}.position`;
		const angle = `shaper.blade.${index}.angle`;
		if (!available.has(position) && !available.has(angle)) continue;
		controls.push({
			index,
			position: available.has(position) ? position : null,
			angle: available.has(angle) ? angle : null,
		});
	}
	return controls;
}

function pointerInViewbox(event: ReactPointerEvent<SVGElement>) {
	const bounds = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
	if (!bounds?.width || !bounds.height) return { x: CENTER, y: CENTER };
	return {
		x: ((event.clientX - bounds.left) / bounds.width) * VIEWBOX_SIZE,
		y: ((event.clientY - bounds.top) / bounds.height) * VIEWBOX_SIZE,
	};
}

function bladeBaseAngle(index: number) {
	return (index - 1) * 90 - 90;
}

export function shaperBladeGeometry(
	index: number,
	position: number,
	angle: number,
) {
	const localAngle = (angle - 0.5) * 90;
	const rotation = bladeBaseAngle(index) + 90 + localAngle;
	const radians = ((bladeBaseAngle(index) + localAngle) * Math.PI) / 180;
	const radius = APERTURE_RADIUS * (1 - position * 2);
	return {
		innerEdge: CENTER - radius,
		rotation,
		handle: {
			x: CENTER + Math.cos(radians) * radius,
			y: CENTER + Math.sin(radians) * radius,
		},
	};
}

function shortestAngleDelta(current: number, start: number) {
	let delta = current - start;
	while (delta > Math.PI) delta -= Math.PI * 2;
	while (delta < -Math.PI) delta += Math.PI * 2;
	return delta;
}

function valueFor(
	values: Readonly<Record<string, ShaperAttributeValue>>,
	attribute: string | null,
	fallback: number,
) {
	return attribute ? (values[attribute]?.value ?? fallback) : fallback;
}

export function ShapersDialog({
	attributes,
	values,
	disabled,
	apply,
}: ShapersDialogProps) {
	const controls = bladeControls(attributes);
	const rotationAttribute = attributes.includes("shaper.rotation")
		? "shaper.rotation"
		: null;
	const irisAttribute = attributes.includes("iris") ? "iris" : null;
	const [preview, setPreview] = useState<Record<string, number>>({});
	const bladeGesture = useRef<BladeGesture | null>(null);
	const rotationGesture = useRef<RotationGesture | null>(null);
	const clipId = `shapers-aperture-${useId().replaceAll(":", "")}`;
	const resolved = (attribute: string | null, fallback: number) =>
		attribute && preview[attribute] !== undefined
			? preview[attribute]
			: valueFor(values, attribute, fallback);
	const moduleRotation = resolved(rotationAttribute, 0.5);
	const iris = resolved(irisAttribute, 0);
	const irisRadius =
		APERTURE_RADIUS * (1 - iris * (1 - IRIS_MINIMUM_OPENING));

	const write = (attribute: string | null, value: number, cyclic = false) => {
		if (!attribute || disabled) return;
		const next = cyclic ? wrap(value) : clamp(value);
		setPreview((current) => ({ ...current, [attribute]: next }));
		void apply(attribute, next);
	};

	const moveBlade = (event: ReactPointerEvent<SVGCircleElement>) => {
		const gesture = bladeGesture.current;
		if (!gesture || gesture.pointerId !== event.pointerId || disabled) return;
		const point = pointerInViewbox(event);
		const deltaX = point.x - gesture.startX;
		const deltaY = point.y - gesture.startY;
		const radial =
			deltaX * Math.cos(gesture.axisRadians) +
			deltaY * Math.sin(gesture.axisRadians);
		const tangent =
			-deltaX * Math.sin(gesture.axisRadians) +
			deltaY * Math.cos(gesture.axisRadians);
		write(
			gesture.control.position,
			gesture.startPosition - radial / (APERTURE_RADIUS * 2),
		);
		write(gesture.control.angle, gesture.startAngle + tangent / 120);
	};

	const moveRotation = (event: ReactPointerEvent<SVGCircleElement>) => {
		const gesture = rotationGesture.current;
		if (!gesture || gesture.pointerId !== event.pointerId || !rotationAttribute)
			return;
		const point = pointerInViewbox(event);
		const angle = Math.atan2(point.y - CENTER, point.x - CENTER);
		write(
			rotationAttribute,
			gesture.startRotation +
				shortestAngleDelta(angle, gesture.startPointerAngle) / (Math.PI * 2),
			true,
		);
	};

	if (!controls.length && !rotationAttribute && !irisAttribute)
		return <p className="shapers-empty-state">No shaper attributes exist on the selected fixtures.</p>;

	return (
		<div className="shapers-special-dialog">
			<svg
				className="shapers-aperture"
				viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
				role="img"
				aria-label="Shaper aperture"
			>
				<title>Shaper aperture</title>
				<defs>
					<clipPath id={clipId}>
						<circle cx={CENTER} cy={CENTER} r={APERTURE_RADIUS} />
					</clipPath>
				</defs>
				<circle
					className="shapers-aperture-field"
					cx={CENTER}
					cy={CENTER}
					r={APERTURE_RADIUS}
				/>
				<g
					className="shapers-module"
					style={{ transform: `rotate(${(moduleRotation - 0.5) * 360}deg)` }}
				>
					<g clipPath={`url(#${clipId})`} data-testid="shaper-result-shape">
						{controls.map((control) => {
							const position = resolved(control.position, 0);
							const angle = resolved(control.angle, 0.5);
							const geometry = shaperBladeGeometry(
								control.index,
								position,
								angle,
							);
							return (
								<rect
									key={`plate-${control.index}`}
									className="shaper-blade-plate"
									data-testid={`shaper-blade-plate-${control.index}`}
									data-inner-edge={geometry.innerEdge}
									x={CENTER - BLADE_WIDTH / 2}
									y={-VIEWBOX_SIZE}
									width={BLADE_WIDTH}
									height={geometry.innerEdge + VIEWBOX_SIZE}
									transform={`rotate(${geometry.rotation} ${CENTER} ${CENTER})`}
								/>
							);
						})}
					</g>
					{controls.map((control) => {
						const position = resolved(control.position, 0);
						const angle = resolved(control.angle, 0.5);
						const geometry = shaperBladeGeometry(
							control.index,
							position,
							angle,
						);
						const point = geometry.handle;
						const mixed = Boolean(
							(control.position && values[control.position]?.mixed) ||
								(control.angle && values[control.angle]?.mixed),
						);
						return (
							<ShaperBladeHandle
								key={control.index}
								control={control}
								position={position}
								angle={angle}
								handle={point}
								moduleRotation={moduleRotation}
								mixed={mixed}
								disabled={disabled}
								gesture={bladeGesture}
								onMove={moveBlade}
							/>
						);
					})}
				</g>
				{irisAttribute && (
					<circle
						className="shapers-iris-mask"
						data-testid="shaper-iris-mask"
						cx={CENTER}
						cy={CENTER}
						r={(APERTURE_RADIUS + irisRadius) / 2}
						strokeWidth={APERTURE_RADIUS - irisRadius}
					/>
				)}
				{rotationAttribute && (
					<ShaperRotationRing
						moduleRotation={moduleRotation}
						mixed={Boolean(values[rotationAttribute]?.mixed)}
						disabled={disabled}
						gesture={rotationGesture}
						onMove={moveRotation}
					/>
				)}
			</svg>
			<ShapersSidePanel
				blades={controls.length > 0}
				rotation={Boolean(rotationAttribute)}
				iris={irisAttribute ? iris : null}
				irisMixed={Boolean(irisAttribute && values[irisAttribute]?.mixed)}
				disabled={disabled}
				onIris={(value) => write(irisAttribute, value)}
			/>
		</div>
	);
}

function ShaperBladeHandle({
	control,
	position,
	angle,
	handle,
	moduleRotation,
	mixed,
	disabled,
	gesture,
	onMove,
}: {
	control: BladeControl;
	position: number;
	angle: number;
	handle: { x: number; y: number };
	moduleRotation: number;
	mixed: boolean;
	disabled: boolean;
	gesture: RefObject<BladeGesture | null>;
	onMove(event: ReactPointerEvent<SVGCircleElement>): void;
}) {
	return (
		<g>
			<circle
				className={`shaper-blade-handle${mixed ? " mixed" : ""}`}
				cx={handle.x}
				cy={handle.y}
				r={HANDLE_RADIUS}
				role="slider"
				aria-label={`Blade ${control.index} insertion and rotation`}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(position * 100)}
				aria-valuetext={`${Math.round(position * 100)}% inserted, ${Math.round((angle - 0.5) * 90)}°${mixed ? ", mixed" : ""}`}
				aria-disabled={disabled}
				onPointerDown={(event) => {
					if (disabled) return;
					event.currentTarget.setPointerCapture?.(event.pointerId);
					const start = pointerInViewbox(event);
					gesture.current = {
						pointerId: event.pointerId,
						control,
						startX: start.x,
						startY: start.y,
						startPosition: position,
						startAngle: angle,
						axisRadians:
							((bladeBaseAngle(control.index) +
								(angle - 0.5) * 90 +
								(moduleRotation - 0.5) * 360) *
								Math.PI) /
							180,
					};
				}}
				onPointerMove={onMove}
				onPointerUp={() => {
					gesture.current = null;
				}}
				onPointerCancel={() => {
					gesture.current = null;
				}}
			/>
			<text className="shaper-blade-number" x={handle.x} y={handle.y}>
				{control.index}
			</text>
		</g>
	);
}

function ShaperRotationRing({
	moduleRotation,
	mixed,
	disabled,
	gesture,
	onMove,
}: {
	moduleRotation: number;
	mixed: boolean;
	disabled: boolean;
	gesture: RefObject<RotationGesture | null>;
	onMove(event: ReactPointerEvent<SVGCircleElement>): void;
}) {
	return (
		<>
			<circle className="shapers-rotation-track" cx={CENTER} cy={CENTER} r="142" />
			<circle
				className="shapers-rotation-hitarea"
				cx={CENTER}
				cy={CENTER}
				r="142"
				role="slider"
				aria-label="Shaper module rotation"
				aria-valuemin={-180}
				aria-valuemax={180}
				aria-valuenow={Math.round((moduleRotation - 0.5) * 360)}
				aria-valuetext={`${Math.round((moduleRotation - 0.5) * 360)}°${mixed ? ", mixed" : ""}`}
				aria-disabled={disabled}
				onPointerDown={(event) => {
					if (disabled) return;
					event.currentTarget.setPointerCapture?.(event.pointerId);
					const point = pointerInViewbox(event);
					gesture.current = {
						pointerId: event.pointerId,
						startPointerAngle: Math.atan2(point.y - CENTER, point.x - CENTER),
						startRotation: moduleRotation,
					};
				}}
				onPointerMove={onMove}
				onPointerUp={() => {
					gesture.current = null;
				}}
				onPointerCancel={() => {
					gesture.current = null;
				}}
			/>
			<circle
				className="shapers-rotation-handle"
				cx={CENTER}
				cy="18"
				r="10"
				style={{
					transformOrigin: `${CENTER}px ${CENTER}px`,
					transform: `rotate(${(moduleRotation - 0.5) * 360}deg)`,
				}}
			/>
		</>
	);
}

/** Operating help beside the aperture, plus the Iris fader when the selection has one. */
function ShapersSidePanel({
	blades,
	rotation,
	iris,
	irisMixed,
	disabled,
	onIris,
}: {
	blades: boolean;
	rotation: boolean;
	iris: number | null;
	irisMixed: boolean;
	disabled: boolean;
	onIris(value: number): void;
}) {
	return (
		<div className="shapers-special-side">
			<div className="shapers-special-help">
				<b>Shapers</b>
				{blades && (
					<>
						<span>Move a numbered blade inward to cut the beam.</span>
						<span>Move it sideways to rotate that blade.</span>
					</>
				)}
				{rotation && <span>Drag the outer ring to rotate the module.</span>}
			</div>
			{iris !== null && (
				<div className={`shapers-iris-fader${irisMixed ? " mixed" : ""}`}>
					<VerticalTouchFader
						label="Iris"
						value={iris * 100}
						display={`${Math.round(iris * 100)}%`}
						mode={irisMixed ? "Mixed" : undefined}
						disabled={disabled}
						onChange={(value) => onIris(value / 100)}
					/>
				</div>
			)}
		</div>
	);
}
