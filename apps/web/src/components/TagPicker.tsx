import { pickTag, tagChoices, unpickTag, type PickerTag } from "@home-budget/core";
import { useId, useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";

/** The tag checkboxes on the Ledger's add and edit forms. */
export interface TagPickerProps {
	/** The tags on the list that can be picked (not archived), in the order they are shown. None: nothing is drawn. */
	tags: readonly PickerTag[];
	/** The note as it is now. The picker holds no copy: what is ticked is read from it. */
	note: string;
	/** The note's longest length (a pick that wouldn't fit is refused in words). */
	maxLength: number;
	/** The new note after a pick or an unpick. */
	onNote: (note: string) => void;
	/** The note can't be changed now (a form that is closing): the boxes are off. */
	disabled?: boolean;
}

/** The tag picker's fixed words, kept here so its tests read the same ones. */
export const TAG_PICKER_WORDS = {
	legend: "Tags",
	hint: "Optional. Ticking a tag writes it into the note as #tag, and unticking takes it out. A #tag typed in the note shows ticked.",
} as const;

/**
 * "Tags": the household's defined tags as native checkboxes in a fieldset, each a 44px pill with a drawn box and tick (the state is a
 * tick and the box's own checked state, never colour alone). The note is the one place a tag is kept, so the boxes are read from it every
 * time (core's `tagChoices`): picking adds `#name` to the end of the note, unpicking removes it, and a tag typed by hand shows ticked.
 * A pick that would make the note too long is refused in a status line that is on the page before it has words.
 */
export function TagPicker({ tags, note, maxLength, onNote, disabled = false }: TagPickerProps) {
	const hintId = useId();
	// What the last refused pick said, and the note it was about: it goes as soon as the note is something else.
	const [refused, setRefused] = useState({ note: "", message: "" });
	const problem = refused.message !== "" && refused.note === note ? refused.message : "";
	if (tags.length === 0) return null;
	const choices = tagChoices(note, tags);
	return (
		<fieldset class="hb-choice-group hb-tagpick" aria-describedby={hintId} disabled={disabled}>
			<legend class="hb-label">{TAG_PICKER_WORDS.legend}</legend>
			<p id={hintId} class="hb-hint hb-tagpick-hint">
				{TAG_PICKER_WORDS.hint}
			</p>
			<div class="hb-choice-row">
				{choices.map(({ tag, picked }) => (
					<label key={tag.id} class="hb-choice hb-tagpick-choice">
						<input
							type="checkbox"
							checked={picked}
							onChange={(event) => {
								if (!event.currentTarget.checked) {
									setRefused({ note: "", message: "" });
									onNote(unpickTag(note, tag, tags));
									return;
								}
								const result = pickTag(note, tag, tags, maxLength);
								if (result.ok) {
									setRefused({ note: "", message: "" });
									onNote(result.note);
								} else {
									// The box goes back to what the note says: the note didn't change.
									event.currentTarget.checked = false;
									setRefused({ note, message: result.message });
								}
							}}
						/>
						<span class="hb-check-mark" aria-hidden="true">
							{picked && <Icon name="check" />}
						</span>
						<span class="hb-choice-text">{tag.label}</span>
					</label>
				))}
			</div>
			<p aria-live="polite" class="hb-hint hb-tagpick-problem">
				{problem}
			</p>
		</fieldset>
	);
}
