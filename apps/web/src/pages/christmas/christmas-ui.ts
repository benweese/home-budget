import type {
	ChristmasEntryErrors,
	ChristmasEntryForm,
	ChristmasList,
	ChristmasTick,
} from "@home-budget/core";
import type {
	BudgetForm,
	BuyerForm,
	ChristmasController,
	ChristmasForm,
	ChristmasTab,
	Notice,
	PersonForm,
} from "./christmas-controller.ts";

/** The open form of a card or a plan. `id` and `basis` are set when it changes one. */
export interface EntryFormState {
	readonly id?: string;
	readonly basis?: string;
	readonly input: ChristmasEntryForm;
	readonly errors: ChristmasEntryErrors;
}

/** What the view shows besides the season, and what a press does. */
export interface ChristmasUi {
	readonly tab: ChristmasTab;
	/** The person the wishlist shows: "" for everyone. */
	readonly person: string;
	readonly personForm: PersonForm;
	readonly form: ChristmasForm | undefined;
	readonly entryForm: EntryFormState | undefined;
	readonly budget: BudgetForm;
	readonly buyerForm: BuyerForm | undefined;
	readonly saving: boolean;
	readonly notice: Notice | undefined;
	readonly confirmingRemove: string | undefined;
	readonly removing: string | undefined;
	readonly toggling: string | undefined;
	readonly confirmingClose: boolean;
	readonly closing: boolean;
	readonly stale: boolean;
	readonly onTab: (tab: ChristmasTab) => void;
	readonly onPerson: (name: string) => void;
	readonly onPersonName: (name: string) => void;
	readonly onAddPerson: () => void;
	readonly onAddEntry: (list: ChristmasList) => void;
	readonly onEditEntry: (list: ChristmasList, id: string) => void;
	readonly onEntryInput: (input: ChristmasEntryForm) => void;
	readonly onSaveEntry: () => void;
	readonly onCancelEntry: () => void;
	readonly onTickEntry: (list: "card" | "plan", id: string, on: boolean) => void;
	readonly onRemoveEntry: (list: ChristmasList, id: string) => void;
	readonly onAddBuyer: () => void;
	readonly onEditBuyer: (id: string) => void;
	readonly onBuyerInput: (field: "name" | "tag", value: string) => void;
	readonly onSaveBuyer: () => void;
	readonly onCancelBuyer: () => void;
	readonly onBuyerRemoved: (id: string, removed: boolean) => void;
	readonly onYear: (year: number) => void;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: ChristmasController["setField"];
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onTick: (id: string, tick: ChristmasTick, on: boolean) => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
	readonly onBudgetBuyer: (value: string) => void;
	readonly onBudgetAmount: (value: string) => void;
	readonly onSaveBudget: () => void;
	readonly onAskClose: () => void;
	readonly onCancelClose: () => void;
	readonly onClose: () => void;
	readonly onRefresh: () => void;
}
