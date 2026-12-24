import type { ChristmasTick } from "@home-budget/core";
import type {
	BudgetForm,
	ChristmasController,
	ChristmasForm,
	ChristmasTab,
	Notice,
	PersonForm,
} from "./christmas-controller.ts";

/** What the view shows besides the season, and what a press does. */
export interface ChristmasUi {
	readonly tab: ChristmasTab;
	/** The person the wishlist shows: "" for everyone. */
	readonly person: string;
	readonly personForm: PersonForm;
	readonly form: ChristmasForm | undefined;
	readonly budget: BudgetForm;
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
	readonly onRemovePerson: (id: string) => void;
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
