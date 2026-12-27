import { ChoiceField } from "./ChoiceField.tsx";
import { Button } from "./Button.tsx";
import type { FocusAttrs } from "./list-kit.ts";
import { TextField } from "./TextField.tsx";

/** One choice of a list's "Show" filter. */
export interface ShowOption<V extends string> {
	readonly value: V;
	readonly label: string;
}

/** The "Show" radio group. `V` is the page's own set of choices ("all" | "fixing" ...), so no page has to narrow a string. */
export interface ShowFilter<V extends string> {
	/** The group's visible name: "Show". */
	readonly legend: string;
	/** "All" first; then "Needs fixing", "Ended" where the page has them. */
	readonly options: readonly ShowOption<V>[];
	readonly value: V;
	readonly onChange: (value: V) => void;
}

/** The find box, filter and Add button above an editor's list. */
export interface ListToolbarProps<V extends string> {
	/** The field's visible name. It says what is searched ("Find an alias (Match, merchant or notes)"), so no hint sits under the field. */
	readonly findLabel: string;
	readonly find: string;
	readonly onFind: (value: string) => void;
	readonly show: ShowFilter<V>;
	/** The page's one primary button: "Add an alias". Leave both out when the page draws its Add button above, beside a view choice. */
	readonly addLabel?: string;
	readonly onAdd?: () => void;
	/** Attributes for the wrappers of the Find field, the Show group and the Add button, so a page can move focus back to them. */
	readonly attrs?: {
		readonly find?: FocusAttrs;
		readonly show?: FocusAttrs;
		readonly add?: FocusAttrs;
	};
}

/**
 * The toolbar above a list, in reading order: a labelled "Find ..." field, the "Show" radio group, then the one Add button. On a
 * phone they stack; from 56rem they sit in one row, the Add button level with the bottom of the others. Nothing is reordered by
 * CSS, so Tab goes the way the eye does.
 */
export function ListToolbar<V extends string>({
	findLabel,
	find,
	onFind,
	show,
	addLabel,
	onAdd,
	attrs = {},
}: ListToolbarProps<V>) {
	return (
		<div class="hb-toolbar">
			<div class="hb-toolbar-find" {...attrs.find}>
				<TextField label={findLabel} value={find} onInput={onFind} inputMode="search" autoComplete="off" />
			</div>
			<div class="hb-toolbar-show" {...attrs.show}>
				<ChoiceField
					legend={show.legend}
					value={show.value}
					options={show.options}
					onChange={(value) => {
						const picked = show.options.find((option) => option.value === value);
						if (picked !== undefined) show.onChange(picked.value);
					}}
				/>
			</div>
			{addLabel !== undefined && onAdd !== undefined && (
				<div class="hb-toolbar-add" {...attrs.add}>
					<Button onPress={onAdd}>{addLabel}</Button>
				</div>
			)}
		</div>
	);
}
