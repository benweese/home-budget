import type { Ref } from "preact";
import { envelopeDay, isIsoDate } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Icon } from "./Icon.tsx";

/** A labelled day picker for the app's forms. */
export interface DateFieldProps {
	label: string;
	/** The control's `id`, when a link has to point at it (the error summary's links); otherwise one is made. */
	id?: string;
	/** `YYYY-MM-DD`, or "" for no day yet. */
	value: string;
	onInput: (value: string) => void;
	/** The earliest and latest day the browser's picker allows (`YYYY-MM-DD`). */
	min?: string;
	max?: string;
	/**
	 * Shown but not changeable (an unlocked bank line keeps its day): the hint says why. iOS Safari ignores `readonly` on a date
	 * input, so a day that can't change is drawn as read-only text ("Dec 1, 2026"), never as a picker.
	 */
	readOnly?: boolean;
	/** "time" is the platform's own time picker instead; the value is then 24-hour `HH:MM`, or "". */
	kind?: "date" | "time";
	hint?: string;
	error?: string | undefined;
	inputRef?: Ref<HTMLInputElement> | undefined;
}

/** A native date field: the platform's own day picker (a wheel on iPhone), with a visible label. */
export function DateField({
	label,
	id: idProp,
	value,
	onInput,
	min,
	max,
	readOnly,
	kind = "date",
	hint,
	error,
	inputRef,
}: DateFieldProps) {
	const made = useId();
	const id = idProp ?? made;
	const hintId = `${id}-hint`;
	const errorId = `${id}-error`;
	const describedBy = [hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ") || undefined;
	return (
		<div class="hb-field">
			<label class="hb-label" for={id}>
				{label}
			</label>
			{readOnly === true ? (
				<input
					key="read-only"
					id={id}
					{...(inputRef === undefined ? {} : { ref: inputRef })}
					class="hb-input"
					type="text"
					value={isIsoDate(value) ? envelopeDay(value) : value}
					readOnly
					aria-readonly="true"
					aria-invalid={error ? "true" : undefined}
					aria-describedby={describedBy}
				/>
			) : (
				<input
					key="picker"
					id={id}
					{...(inputRef === undefined ? {} : { ref: inputRef })}
					class="hb-input hb-date"
					type={kind}
					value={value}
					min={min}
					max={max}
					onInput={(e) => {
						onInput(e.currentTarget.value);
					}}
					aria-invalid={error ? "true" : undefined}
					aria-describedby={describedBy}
				/>
			)}
			{hint && (
				<p id={hintId} class="hb-hint">
					{hint}
				</p>
			)}
			<p class="hb-error" aria-live="polite">
				{error && (
					<span id={errorId} class="hb-error-text">
						<Icon name="alert" />
						{error}
					</span>
				)}
			</p>
		</div>
	);
}
