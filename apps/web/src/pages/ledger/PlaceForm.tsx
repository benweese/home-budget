import { LEDGER_PLACE_WORDS, type LedgerPlaceForm } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { SelectField } from "../../components/SelectField.tsx";

/** What the "Move to a day" form does (the button way to move a line to a day and a place in it, with no drag: SC 2.5.7). */
export interface PlaceActions {
	readonly onDay: (value: string) => void;
	readonly onPosition: (value: string) => void;
	readonly onMove: () => void;
	readonly onCancel: () => void;
}

/** The "Move to a day" form of one line, used while reordering. */
export interface PlaceFormProps {
	form: LedgerPlaceForm;
	/** Why the last Move was refused, in words. Drawn, not announced: the page's live region says it (once). */
	error: string;
	actions: PlaceActions;
	/** The line's name, for the group's label and the button names. */
	name: string;
}

/**
 * Two native selects and a Move button, drawn under a line: Day (the days that take it), Place in the day ("3 of 5, after
 * Gloom Coffee"), Move and Cancel. Nothing is dragged and nothing moves until Move is pressed. The group is named for the
 * line, so two lines with one name are told apart by the place the button names say.
 */
export function PlaceFormView({ form, error, actions, name }: PlaceFormProps) {
	const titleId = useId();
	return (
		<div
			class="ledger-place"
			role="group"
			aria-labelledby={titleId}
			data-place-form={form.entryId}
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.preventDefault();
					actions.onCancel();
				}
			}}
		>
			<p id={titleId} class="ledger-place-title">
				Move {name}
			</p>
			<div class="ledger-place-fields">
				<SelectField
					label={LEDGER_PLACE_WORDS.day}
					value={form.dayKey}
					options={form.days.filter((d) => d.available).map((d) => ({ value: d.key, label: d.label }))}
					onChange={actions.onDay}
					{...(form.unlisted === "" ? {} : { hint: form.unlisted })}
				/>
				<SelectField
					label={LEDGER_PLACE_WORDS.position}
					value={String(form.position)}
					options={form.positions}
					onChange={actions.onPosition}
				/>
			</div>
			{error !== "" && (
				// Not role="alert": a refused move is already said once by the page's polite live region (`refusedMove`).
				<p class="ledger-place-error">
					<Icon name="alert" />
					{error}
				</p>
			)}
			<div class="ledger-place-buttons">
				<Button
					variant="primary"
					label={`${LEDGER_PLACE_WORDS.move} ${name}`}
					onPress={actions.onMove}
					{...(form.unchanged ? { unavailableReason: LEDGER_PLACE_WORDS.already } : {})}
				>
					{LEDGER_PLACE_WORDS.move}
				</Button>
				<Button
					variant="secondary"
					label={`${LEDGER_PLACE_WORDS.cancel}, ${name}`}
					onPress={actions.onCancel}
				>
					{LEDGER_PLACE_WORDS.cancel}
				</Button>
			</div>
			<p class="ledger-place-hint">{LEDGER_PLACE_WORDS.hint}</p>
		</div>
	);
}
