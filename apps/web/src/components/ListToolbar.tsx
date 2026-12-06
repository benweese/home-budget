import { ChoiceField, type ChoiceOption } from "./ChoiceField.tsx";
import { Button } from "./Button.tsx";
import { TextField } from "./TextField.tsx";

export interface ShowFilter {
	/** The group's visible name: "Show". */
	readonly legend: string;
	/** "All" first; then "Needs fixing", "Ended" where the page has them. */
	readonly options: readonly ChoiceOption[];
	readonly value: string;
	readonly onChange: (value: string) => void;
}

export interface ListToolbarProps {
	readonly findLabel: string;
	readonly findHint?: string;
	readonly find: string;
	readonly onFind: (value: string) => void;
	readonly show: ShowFilter;
	/** The page's one primary button: "Add an alias". */
	readonly addLabel: string;
	readonly onAdd: () => void;
	/** Extra attributes for the Add button's wrapper, so a page can move focus back to it. */
	readonly addAttrs?: Readonly<Record<string, string>>;
}

/**
 * The toolbar above a list, in reading order: a labelled "Find ..." field, the "Show" radio group, then the one Add button. On a
 * phone they stack; from 56rem they sit in one row. Nothing is reordered by CSS, so Tab goes the way the eye does.
 */
export function ListToolbar({
	findLabel,
	findHint,
	find,
	onFind,
	show,
	addLabel,
	onAdd,
	addAttrs = {},
}: ListToolbarProps) {
	return (
		<div class="hb-toolbar">
			<div class="hb-toolbar-find">
				<TextField
					label={findLabel}
					{...(findHint === undefined ? {} : { hint: findHint })}
					value={find}
					onInput={onFind}
					inputMode="search"
					autoComplete="off"
				/>
			</div>
			<div class="hb-toolbar-show">
				<ChoiceField
					legend={show.legend}
					value={show.value}
					options={show.options}
					onChange={show.onChange}
				/>
			</div>
			<div class="hb-toolbar-add" {...addAttrs}>
				<Button onPress={onAdd}>{addLabel}</Button>
			</div>
		</div>
	);
}
