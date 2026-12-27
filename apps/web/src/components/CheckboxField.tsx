import { useId } from "preact/hooks";
import { Icon } from "./Icon.tsx";

/** One labelled checkbox, used in forms and in table rows. */
export interface CheckboxFieldProps {
	/** The box's `id`, when a link has to point at it (the error summary's links); otherwise one is made. */
	id?: string | undefined;
	/** An error in words. Sets aria-invalid and draws the box with the error border; the message is read out with the hint. */
	error?: string | undefined;
	/** The words beside the box: a visible label, the control's name. */
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	/** Extra help under the box, read out with it. */
	hint?: string;
	/** The words are for a screen reader only (a box in a table cell, where the column's header says what it is for). */
	labelHidden?: boolean;
	/** More of the name that only a screen reader hears, after the label's words ("Pick" + "Maple Market"), kept outside the label so a narrow column holds only the short word. */
	labelUnseen?: string;
}

/**
 * One native checkbox with a visible label (and an optional hint under it). The real checkbox stretches over the whole
 * label, invisible, so the input itself is the 44px target; a drawn box with a tick shows the state (the tick is a shape,
 * not only a colour, and forced colours get system colours).
 */
export function CheckboxField({
	id: idProp,
	error,
	label,
	checked,
	onChange,
	hint,
	labelHidden = false,
	labelUnseen,
}: CheckboxFieldProps) {
	const made = useId();
	const id = idProp ?? made;
	const hintId = useId();
	const errorId = `${id}-error`;
	const describedBy = [hint === undefined ? "" : hintId, error ? errorId : ""].filter(Boolean).join(" ");
	const labelId = useId();
	const unseenId = useId();
	return (
		<div class="hb-field">
			<label class="hb-check">
				<input
					id={id}
					type="checkbox"
					checked={checked}
					aria-invalid={error ? "true" : undefined}
					aria-describedby={describedBy === "" ? undefined : describedBy}
					aria-labelledby={labelUnseen === undefined ? undefined : `${labelId} ${unseenId}`}
					onChange={(e) => {
						onChange(e.currentTarget.checked);
					}}
				/>
				<span class="hb-check-mark" aria-hidden="true">
					{checked && <Icon name="check" />}
				</span>
				<span id={labelId} class={labelHidden ? "hb-check-label visually-hidden" : "hb-check-label"}>
					{label}
				</span>
			</label>
			{labelUnseen !== undefined && (
				<span id={unseenId} class="visually-hidden">
					{labelUnseen}
				</span>
			)}
			{hint !== undefined && (
				<p id={hintId} class="hb-hint">
					{hint}
				</p>
			)}
			{error !== undefined && (
				<p class="hb-error" aria-live="polite">
					<span id={errorId} class="hb-error-text">
						<Icon name="alert" />
						{error}
					</span>
				</p>
			)}
		</div>
	);
}
