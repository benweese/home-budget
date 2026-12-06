import type { SettingConfirm, SettingFormField } from "@home-budget/core";
import type {
	ValuesEditing,
	ValuesErrors,
	ValuesForm,
	ValuesNotice,
	ValuesRemoving,
} from "./values-controller.ts";

/** What the editor needs besides the rows: what is typed, what is on its way, what to say, and what a press does. */
export interface ValuesUi {
	/** A change is open for this key, or none. */
	readonly editing: ValuesEditing | undefined;
	readonly form: ValuesForm;
	readonly errors: ValuesErrors;
	/** What saving would do, in words, once the form is good; none otherwise. */
	readonly preview: { readonly summary: string; readonly warnings: readonly string[] } | undefined;
	readonly saving: boolean;
	/** The question before going live, while it is showing. */
	readonly confirming: SettingConfirm | undefined;
	readonly notice: ValuesNotice | undefined;
	/** The rows couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	/** The question before removing a waiting change, while it is showing. */
	readonly removing: ValuesRemoving | undefined;
	/** What "Find a setting" holds: it only narrows what is drawn. */
	readonly find: string;
	readonly onFind: (value: string) => void;
	/** "Clear the search": every setting again; focus goes to the Find field. */
	readonly onClearFind: () => void;
	/** A link in the error summary: focus goes to that field. */
	readonly onGoToField: (field: SettingFormField) => void;
	readonly onChange: (key: string) => void;
	readonly onTurnOff: (key: string) => void;
	readonly onEdit: (key: string, day: string) => void;
	readonly onRemove: (key: string, day: string) => void;
	readonly onRemoveYes: () => void;
	readonly onRemoveNo: () => void;
	readonly onField: (field: SettingFormField, value: string) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onConfirmYes: () => void;
	readonly onConfirmNo: () => void;
	readonly onRefresh: () => void;
}
