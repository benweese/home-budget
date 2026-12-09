/**
 * The Money movements page's states for `/gallery`: each is the pure `MovementsView` on made-up data (read through core's own view
 * models, so the words are the real ones), with the form, the notices and the answers of "Try a bank line" set by hand. Kept out of
 * `Gallery.tsx` so that file stays a list.
 */

import {
	movementCatches,
	movementTryLine,
	movementsPage,
	type MovementFormInput,
	type MovementsSnapshot,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { MovementsView, type MovementsUi } from "./pages/money-movements/MoneyMovementsPage.tsx";
import { BLANK_FORM, type MovementFormValues } from "./pages/money-movements/money-movements-controller.ts";
import { movementsList } from "./pages/money-movements/money-movements-list.ts";
import { MOVEMENTS_WORDS as W } from "./pages/money-movements/money-movements-words.ts";

/** Made-up bank words, people and recent lines (not the demo household's: the real build must not carry it). */
const BASE: Omit<MovementsSnapshot, "movements"> = {
	people: [
		{ value: "alex", label: "Alex" },
		{ value: "sam", label: "Sam" },
		{ value: "robin", label: "Robin" },
	],
	aliases: [
		{ match: "Maple", merchant: "Maple Market" },
		{ match: "Acorn", merchant: "Acorn Bakery" },
	],
	words: {
		virtualCard: { start: "VCX", marker: "VCARDCO" },
		debitLeads: ["Purchase authorized on"],
		cardWord: "Card",
		placeCodes: ["NJ", "NY"],
		transferWords: ["transfer"],
	},
	lines: [
		{ text: "Purchase authorized on 12/01 MAPLE MARKET #12 NJ", amountCents: -8_412 },
		{ text: "Purchase authorized on 12/04 ACORN BAKERY NJ", amountCents: -1_800 },
		{ text: "Online transfer to mortgage escrow", amountCents: -72_500 },
		{ text: "Online transfer from trust", amountCents: 15_000 },
		{ text: "Online transfer to trust for trains", amountCents: -6_000 },
		{ text: "Overdraft protection transfer", amountCents: 5_000 },
		{ text: "Pocket money weekly", amountCents: -1_000 },
	],
};
const ROWS: MovementsSnapshot["movements"] = [
	{ id: "m-1", match: "to mortgage", moneyOut: "mortgage payback" },
	{ id: "m-2", match: "borrow mortgage", moneyIn: "mortgage borrow" },
	{ id: "m-3", match: "to trust", moneyOut: "hobby transfer" },
	{ id: "m-4", match: "from trust", moneyIn: "trust return" },
	{ id: "m-5", match: "overdraft protection", moneyIn: "savings in", moneyOut: "savings out" },
	{ id: "m-6", match: "Pocket money", moneyOut: "allowance", personId: "sam" },
];
const LIST: MovementsSnapshot = { ...BASE, movements: ROWS };
const EMPTY: MovementsSnapshot = { ...BASE, movements: [] };
const PROBLEMS: MovementsSnapshot = {
	...BASE,
	movements: [
		...ROWS,
		{ id: "m-7", match: "To Trust", moneyOut: "savings out" },
		{ id: "m-8", match: "weekly treat", moneyOut: "allowance" },
		{ id: "m-9", match: "Acorn", moneyOut: "savings out" },
	],
};

const UI: MovementsUi = {
	filter: "",
	show: "all",
	editing: undefined,
	editingRow: undefined,
	form: BLANK_FORM,
	errors: {},
	warnings: [],
	catches: undefined,
	saving: false,
	confirmingRemove: undefined,
	removing: undefined,
	notice: undefined,
	stale: false,
	tryText: "",
	tryMoneyIn: false,
	tryResult: undefined,
	onFilter: () => {},
	onShow: () => {},
	onShowProblems: () => {},
	onClearSearch: () => {},
	onShowAll: () => {},
	onGoToField: () => {},
	onAdd: () => {},
	onEdit: () => {},
	onField: () => {},
	onSave: () => {},
	onCancel: () => {},
	onAskRemove: () => {},
	onCancelRemove: () => {},
	onRemove: () => {},
	onTryText: () => {},
	onTryMoneyIn: () => {},
	onTry: () => {},
	onRefresh: () => {},
};
const FOCUS = { id: "status", seq: 0 } as const;

/** The page in one state: `snapshot` is the table, `ui` what is typed and said, `layout` the compact list (a phone) or the table with the form beside it (from 56rem). */
function view(
	snapshot: MovementsSnapshot,
	ui: Partial<MovementsUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const merged = { ...UI, ...ui };
	const page = movementsPage(snapshot, merged.filter);
	// The row the form is open on, worded from the whole table, as the page's controller does.
	const open = merged.editing;
	const editingRow =
		open?.kind === "edit" ? movementsPage(snapshot).rows.find((row) => row.id === open.id) : undefined;
	return (
		<MovementsView
			state="ready"
			message=""
			view={page}
			list={movementsList(page, merged.show, snapshot.movements.length)}
			layout={layout}
			ui={{ ...merged, editingRow }}
			focus={FOCUS}
			onRetry={() => {}}
		/>
	);
}

/** The form open on `values` (for the row `id` when given), with what its words would catch. */
function editor(
	snapshot: MovementsSnapshot,
	values: Partial<MovementFormValues>,
	id?: string,
	ui: Partial<MovementsUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const form = { ...BLANK_FORM, ...values };
	const input: MovementFormInput = { ...(id === undefined ? {} : { id }), ...form };
	return view(
		snapshot,
		{
			editing: id === undefined ? { kind: "new" } : { kind: "edit", id },
			form,
			catches: movementCatches(snapshot, input),
			...ui,
		},
		layout,
	);
}

const tryWith = (snapshot: MovementsSnapshot, text: string, moneyIn = false): Partial<MovementsUi> => ({
	tryText: text,
	tryMoneyIn: moneyIn,
	tryResult: movementTryLine(snapshot, { text, moneyIn }),
});

/**
 * A state drawn in the wide layout (a table, a panel beside the list) is wider than a phone's screen, and the gallery shows it at
 * any width: it sits in a labelled region that scrolls sideways on its own, so the page itself never does. (The real page only
 * draws the wide layout from 56rem, so it never needs this.)
 */
const scrolled = (caption: string, shown: ComponentChildren): ComponentChildren => (
	<div class="gallery-scroll" role="region" tabIndex={0} aria-label={`${caption}, scrolls sideways`}>
		{shown}
	</div>
);

/** Every state, in the order the gallery shows them: a caption and the page in that state. */
export const movementsStates = (): readonly (readonly [string, ComponentChildren])[] =>
	movementsStatesRaw().map((state): readonly [string, ComponentChildren] => [
		state[0],
		/\btable\b|56rem/.test(state[0]) ? scrolled(state[0], state[1]) : state[1],
	]);

const movementsStatesRaw = (): readonly (readonly [string, ComponentChildren])[] => [
	["Money movements: the list", view(LIST)],
	["Money movements: the list as a table (from 56rem)", view(LIST, {}, "table")],
	["No money movements yet", view(EMPTY)],
	["Money movements: rows that need fixing", view(PROBLEMS)],
	["Money movements: rows that need fixing, as a table", view(PROBLEMS, {}, "table")],
	["Money movements: Show: Needs fixing", view(PROBLEMS, { show: "fixing" })],
	["Money movements: Show: Needs fixing, and nothing does", view(LIST, { show: "fixing" })],
	[
		"Money movements: Show: Needs fixing, with a search, and none of the matches does",
		view(LIST, { filter: "trust", show: "fixing" }),
	],
	["No money movements yet, with the form open (no second Add button)", editor(EMPTY, {})],
	["Money movements: a filter with some rows", view(LIST, { filter: "trust" })],
	["Money movements: a filter that finds nothing", view(LIST, { filter: "zzzz" })],
	["Money movements: the add form, nothing typed yet", editor(LIST, {})],
	["Money movements: the add form beside the list (from 56rem)", editor(LIST, {}, undefined, {}, "table")],
	[
		"Money movements: the edit form beside the list (from 56rem), with what the row says now",
		editor(LIST, { match: "Pocket money", moneyOut: "allowance", personId: "sam" }, "m-6", {}, "table"),
	],
	[
		"Money movements: the add form, every field wrong",
		editor(LIST, { personId: "alex" }, undefined, {
			errors: {
				match: "Enter the words the bank or the note shows for this movement.",
				moneyIn: "Pick a kind for money in, for money out, or for both.",
				moneyOut: "Pick one of the kinds in the list.",
				person: "Only an allowance is for a person. Clear this, or pick Allowance for money out.",
			},
		}),
	],
	["The add form, an allowance for a person", editor(LIST, { match: "Weekly treat", moneyOut: "allowance" })],
	[
		"Money movements: the add form, what its words would catch",
		editor(LIST, { match: "escrow", moneyOut: "savings out" }),
	],
	[
		"The add form, an alias uses the same words",
		editor(LIST, { match: "Acorn", moneyOut: "savings out" }, undefined, {
			warnings: [
				'An alias ("Acorn") already uses these words and gives Acorn Bakery. A money movement wins for every line that fits both, so the alias stops getting those lines.',
				"1 recent line is named by an alias today. Saving makes it a money movement.",
			],
		}),
	],
	[
		"The edit form, another money movement wins",
		editor(LIST, { match: "mortgage", moneyOut: "savings out" }, "m-3"),
	],
	[
		"The add form, the words fit the other way",
		editor(LIST, { match: "to mortgage", moneyIn: "savings in" }),
	],
	[
		"Money movements: the add form, a change on its way",
		editor(LIST, { match: "Weekly treat", moneyOut: "savings out" }, undefined, {
			saving: true,
			notice: { kind: "working", title: W.workingSave, lines: [] },
		}),
	],
	[
		"Money movements: after saving",
		view(LIST, { notice: { kind: "saved", title: W.saved("Weekly treat"), lines: [] } }),
	],
	[
		"Money movements: after a refusal from the server",
		editor(LIST, { match: "Weekly treat", moneyOut: "savings out" }, undefined, {
			errors: { match: "Server words for the Match." },
			notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
		}),
	],
	[
		"Money movements: the edit form, remove asking first",
		editor(LIST, { match: "from trust", moneyIn: "trust return" }, "m-4", { confirmingRemove: "m-4" }),
	],
	[
		"Money movements: after removing",
		view(LIST, { notice: { kind: "removed", title: W.removed("from trust"), lines: [W.removedBody] } }),
	],
	[
		"Money movements: a row that was already gone",
		view(LIST, {
			notice: {
				kind: "gone",
				title: W.goneTitle,
				lines: ["That money movement is already gone. The list has been read again."],
			},
		}),
	],
	[
		"Money movements: a call that failed",
		view(LIST, { notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] } }),
	],
	["Money movements: the list may be out of date", view(LIST, { stale: true })],
	[
		"Money movements: try a bank line, a money movement",
		view(LIST, tryWith(LIST, "Online transfer to mortgage escrow")),
	],
	[
		"Try a bank line, an alias fits too",
		view(PROBLEMS, tryWith(PROBLEMS, "Purchase authorized on 12/04 ACORN BAKERY NJ")),
	],
	[
		"Try a bank line, only an alias fits",
		view(LIST, tryWith(LIST, "Purchase authorized on 12/01 MAPLE MARKET #12 NJ")),
	],
	["Try a bank line, nothing fits", view(LIST, tryWith(LIST, "Zzz Unknown Shop", true))],
	["Money movements: try a bank line, nothing pasted", view(LIST, tryWith(LIST, ""))],
	[
		"Money movements: loading",
		<MovementsView
			state="loading"
			message=""
			view={undefined}
			list={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
	[
		"Money movements: an error",
		<MovementsView
			state="error"
			message={W.unreadable}
			view={undefined}
			list={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
];
