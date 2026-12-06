import { useId } from "preact/hooks";
import { Icon } from "./Icon.tsx";

export interface CheckboxFieldProps {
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
	label,
	checked,
	onChange,
	hint,
	labelHidden = false,
	labelUnseen,
}: CheckboxFieldProps) {
	const hintId = useId();
	const labelId = useId();
	const unseenId = useId();
	return (
		<div class="hb-field">
			<label class="hb-check">
				<input
					type="checkbox"
					checked={checked}
					aria-describedby={hint === undefined ? undefined : hintId}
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
		</div>
	);
}
