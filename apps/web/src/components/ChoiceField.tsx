import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";

/** One radio button in a {@link ChoiceField}. */
export interface ChoiceOption {
	value: string;
	label: string;
	/**
	 * A picture that goes with the written label (an avatar badge). Decoration only: it must hide itself from assistive tech,
	 * because the label is what names the choice.
	 */
	adornment?: ComponentChildren;
}

/** A choice between a few short answers, all on show at once. */
export interface ChoiceFieldProps {
	/** The question, as the group's visible name (a native fieldset + legend). */
	legend: string;
	value: string;
	options: readonly ChoiceOption[];
	onChange: (value: string) => void;
}

/**
 * Two or three short choices side by side, as native radio buttons: arrow keys move between them, a screen
 * reader says "Today, radio button, 1 of 2, selected", and each choice is a 44px target (the real radio stretches
 * over the whole choice, invisible; a drawn circle shows the state). For a longer list use
 * a SelectField.
 */
export function ChoiceField({ legend, value, options, onChange }: ChoiceFieldProps) {
	const name = useId();
	return (
		<fieldset class="hb-choice-group">
			<legend class="hb-label">{legend}</legend>
			<div class="hb-choice-row">
				{options.map((o) => (
					<label key={o.value} class="hb-choice">
						<input
							type="radio"
							name={name}
							value={o.value}
							checked={o.value === value}
							onChange={() => {
								onChange(o.value);
							}}
						/>
						<span class="hb-choice-mark" aria-hidden="true" />
						{o.adornment}
						<span class="hb-choice-text">{o.label}</span>
					</label>
				))}
			</div>
		</fieldset>
	);
}
