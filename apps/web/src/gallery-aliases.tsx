/**
 * The Aliases page's states for `/gallery`: each is the pure `AliasesView` on made-up data (the Addams household's table and
 * recent lines, read through core's own view models, so the words are the real ones), with the form, the notices and the answers
 * of "Try a bank line" set by hand. Kept out of `Gallery.tsx` so that file stays a list.
 */

import {
	aliasCatches,
	aliasMergeCheck,
	aliasFormCheck,
	aliasesPage,
	parseIsoDate,
	tryLine,
	varyingSpend,
	type AliasFormInput,
	type AliasMergeInput,
	type AliasesSnapshot,
	type VaryEntry,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { AliasesView, type AliasesUi } from "./pages/aliases/AliasesPage.tsx";
import {
	BLANK_FORM,
	type Ask,
	type AliasFormValues,
	type MergeAsk,
	type MergeFormValues,
} from "./pages/aliases/aliases-controller.ts";
import { aliasesList } from "./pages/aliases/aliases-list.ts";
import { ALIASES_WORDS as W } from "./pages/aliases/aliases-words.ts";

/** Made-up bank words, choices and recent lines (not the demo household's: the real build must not carry it). */
const BASE: Omit<AliasesSnapshot, "aliases"> = {
	envelopes: [
		{ value: "groceries", label: "Groceries" },
		{ value: "shopping", label: "Shopping" },
		{ value: "eatingout", label: "Eating out" },
	],
	people: [
		{ value: "alex", label: "Alex" },
		{ value: "sam", label: "Sam" },
	],
	movements: [
		{ match: "to mortgage", moneyOut: "mortgage payback" },
		{ match: "from trust", moneyIn: "trust return" },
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
		{ text: "Purchase authorized on 12/02 MAPLE FUEL NJ", amountCents: -3_875 },
		{ text: "Purchase authorized on 12/02 PINE & CO NY", amountCents: -2_450 },
		{ text: "Purchase authorized on 12/03 LAKESIDE DINER NJ", amountCents: -4_206 },
		{ text: "Purchase authorized on 12/04 ACORN BAKERY NJ", amountCents: -1_800 },
		{ text: "ATM withdrawal Maple Plaza", amountCents: -4_000 },
		{ text: "Online transfer to mortgage escrow", amountCents: -72_500 },
		{ text: "Payroll Sample Holdings", amountCents: 250_000 },
	],
};
const ROWS: AliasesSnapshot["aliases"] = [
	{
		id: "a-1",
		match: "Maple",
		merchant: "Maple Market",
		envelopeId: "groceries",
		notes: "The corner market.",
	},
	{ id: "a-2", match: "Maple Fuel", merchant: "Maple Fuel", notes: "Fuel is not groceries." },
	{ id: "a-3", match: "Pine & Co", merchant: "Pine & Co.", envelopeId: "shopping", notes: "" },
	{ id: "a-4", match: "Lakeside Diner", merchant: "The Lakeside Diner", envelopeId: "eatingout", notes: "" },
	{ id: "a-5", match: "Hobby Depot", merchant: "Hobby Depot", owner: "alex", notes: "" },
	{
		id: "a-6",
		match: "Union Card",
		merchant: "Union Card",
		owner: "household",
		cardPayment: true,
		notes: "",
	},
	{ id: "a-7", match: "ATM", merchant: "Cash", notes: "" },
];
const LIST: AliasesSnapshot = { ...BASE, aliases: ROWS };

/** Posted money out at Maple Market, over the months before the gallery's Dec 3 (made up). */
const MAPLE_AMOUNTS = [
	["2026-07-18", 9_450],
	["2026-08-09", 10_200],
	["2026-09-20", 11_340],
	["2026-10-11", 9_975],
	["2026-10-25", 12_105],
	["2026-11-08", 8_030],
	["2026-11-22", 10_860],
	["2026-11-29", 9_120],
	["2026-12-01", 8_412],
] as const;
const varyEntries = (amounts: readonly (readonly [string, number])[], merchant: string): VaryEntry[] =>
	amounts.map(([day, cents], i) => ({
		id: `${merchant}-${String(i)}`,
		date: parseIsoDate(day),
		amountCents: -cents,
		status: "posted",
		merchant,
	}));
const GALLERY_NOW = new Date("2026-12-03T15:00:00Z");
/** Maple Market marked "The amount is different every time", with its numbers worked out by core; Pine & Co marked with two amounts only; Acorn Bakery marked with none. */
const varyingRows = (marked: readonly string[]): AliasesSnapshot["aliases"] =>
	[...ROWS, { id: "a-15", match: "Acorn", merchant: "Acorn Bakery", notes: "" }].map((row) =>
		marked.includes(row.id) ? { ...row, varies: true } : row,
	);
const variesSnapshot = (marked: readonly string[], entries: readonly VaryEntry[]): AliasesSnapshot => {
	const aliases = varyingRows(marked);
	return { ...BASE, aliases, varying: varyingSpend(entries, aliases, GALLERY_NOW, "America/New_York") };
};
const VARIES: AliasesSnapshot = variesSnapshot(
	["a-1", "a-3", "a-15"],
	[
		...varyEntries(MAPLE_AMOUNTS, "Maple Market"),
		...varyEntries(
			[
				["2026-11-12", 2_450],
				["2026-12-02", 3_100],
			],
			"Pine & Co.",
		),
	],
);
const EMPTY: AliasesSnapshot = { ...BASE, aliases: [] };
const PROBLEMS: AliasesSnapshot = {
	...BASE,
	aliases: [
		...ROWS,
		{ id: "a-8", match: "lakeside diner", merchant: "Lakeside Grill", notes: "" },
		{ id: "a-9", match: "Acorn", merchant: "Acorn Bakery", envelopeId: "gone", notes: "" },
		{ id: "a-10", match: "to mortgage", merchant: "Mortgage", notes: "" },
	],
};
/** Two aliases with one name (MR-200): the "Needs fixing" rows that offer to merge them. */
const SAME_NAME: AliasesSnapshot = {
	...BASE,
	aliases: [
		...ROWS,
		{
			id: "a-15",
			match: "Maple Market Online",
			merchant: "Maple Market",
			envelopeId: "groceries",
			notes: "",
		},
	],
};
/** One market under four spellings: the rows a merge folds into one (made-up names). */
const MERGEABLE: AliasesSnapshot = {
	...BASE,
	aliases: [
		{ id: "a-1", match: "Maple", merchant: "Maple Market", envelopeId: "groceries", notes: "" },
		{
			id: "a-13",
			match: "Maple Market Online",
			merchant: "Maple Market Online",
			envelopeId: "shopping",
			notes: "",
		},
		{ id: "a-14", match: "MPL*Market", merchant: "Mpl Market", notes: "How the bank cuts it." },
		{ id: "a-3", match: "Pine & Co", merchant: "Pine & Co.", envelopeId: "shopping", notes: "" },
		{ id: "a-7", match: "ATM", merchant: "Cash", notes: "" },
	],
};
const MERGE_IDS = ["a-1", "a-13", "a-14"] as const;
const MERGE_VALUES: MergeFormValues = {
	keepId: "a-1",
	merchant: "Maple Market",
	envelopeId: "groceries",
	owner: "",
	removeCovered: true,
};
/** Two aliases of the same length for different merchants: a line that fits both is a tie. */
const TIED: AliasesSnapshot = {
	...BASE,
	aliases: [
		{ id: "a-11", match: "Acorn", merchant: "Acorn Cafe", notes: "" },
		{ id: "a-12", match: "Birch", merchant: "Birch Hub", notes: "" },
	],
};

/** A new alias whose name another alias already has, in other letters: what core's own check refuses (MR-200). */
const TAKEN_NAME: Partial<AliasFormValues> = { match: "Maple Mkt", merchant: "maple market" };
const refusedBy = (snapshot: AliasesSnapshot, values: Partial<AliasFormValues>): AliasesUi["errors"] => {
	const checked = aliasFormCheck(snapshot, { ...BLANK_FORM, ...values });
	return checked.ok ? {} : checked.errors;
};

const UI: AliasesUi = {
	filter: "",
	show: "all",
	editing: undefined,
	editingRow: undefined,
	form: BLANK_FORM,
	errors: {},
	warnings: [],
	catches: undefined,
	saving: false,
	ask: undefined,
	restOffer: undefined,
	picking: false,
	picked: new Set<string>(),
	pickedRows: [],
	merging: undefined,
	mergeCheck: undefined,
	mergeErrors: {},
	mergeAsk: undefined,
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
	onStartPicking: () => {},
	onStopPicking: () => {},
	onPick: () => {},
	onPickShown: () => {},
	onClearPicks: () => {},
	onOpenMerge: () => {},
	onMergeSameName: () => {},
	onCancelMerge: () => {},
	onMergeField: () => {},
	onGoToMergeField: () => {},
	onSaveMerge: () => {},
	onEdit: () => {},
	onField: () => {},
	onSave: () => {},
	onCancel: () => {},
	onYes: () => {},
	onNo: () => {},
	onCancelAsk: () => {},
	onApplyRest: () => {},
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
	snapshot: AliasesSnapshot,
	ui: Partial<AliasesUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const merged = { ...UI, ...ui };
	const page = aliasesPage(snapshot, merged.filter);
	// The row the form is open on, worded from the whole table, as the page's controller does.
	const open = merged.editing;
	const editingRow =
		open?.kind === "edit" ? aliasesPage(snapshot, "").rows.find((row) => row.id === open.id) : undefined;
	return (
		<AliasesView
			state="ready"
			message=""
			view={page}
			list={aliasesList(page, merged.show, snapshot.aliases.length)}
			layout={layout}
			ui={{ ...merged, editingRow }}
			focus={FOCUS}
			onRetry={() => {}}
		/>
	);
}

/** The form open on `values` (for the row `id` when given), with what its words would catch. */
function editor(
	snapshot: AliasesSnapshot,
	values: Partial<AliasFormValues>,
	id?: string,
	ui: Partial<AliasesUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const form = { ...BLANK_FORM, ...values };
	const input: AliasFormInput = { ...(id === undefined ? {} : { id }), ...form };
	return view(
		snapshot,
		{
			editing: id === undefined ? { kind: "new" } : { kind: "edit", id },
			form,
			catches: aliasCatches(snapshot, input),
			...ui,
		},
		layout,
	);
}

/** The merge: `ids` picked, the panel open on `values` (none = still picking), read through core's own check. */
function merge(
	ids: readonly string[],
	values: Partial<MergeFormValues> | undefined,
	ui: Partial<AliasesUi> = {},
	layout: "list" | "table" = "list",
	snapshot: AliasesSnapshot = MERGEABLE,
): ComponentChildren {
	const merging = values === undefined ? undefined : { ...MERGE_VALUES, ...values };
	const input: AliasMergeInput | undefined = merging === undefined ? undefined : { ids, ...merging };
	return view(
		snapshot,
		{
			picking: true,
			picked: new Set(ids),
			pickedRows: snapshot.aliases
				.filter((a) => ids.includes(a.id))
				.map((a) => ({ id: a.id, match: a.match })),
			...(merging === undefined || input === undefined
				? {}
				: { merging, mergeCheck: aliasMergeCheck(snapshot, input) }),
			...ui,
		},
		layout,
	);
}

/** "Also apply to N earlier entries?" for the Maple merge. */
const MERGE_QUESTION: MergeAsk = {
	request: {
		ids: MERGE_IDS,
		keepId: "a-1",
		merchant: "Maple Market",
		envelopeId: "groceries",
		removeCovered: true,
	},
	preview: {
		kind: "preview",
		asOf: "2026-12-03T15:00:00.000Z",
		count: 4,
		total: 4,
		rest: 0,
		question: "Also apply to 4 earlier entries?",
		sample: [
			"Tue, Dec 1: Purchase authorized on 12/01 MAPLE MARKET ONLINE NJ, −$18.00. Merchant becomes Maple Market. Envelope becomes Groceries (was Shopping).",
			"Mon, Nov 30: Purchase authorized on 11/30 MPL*MARKET NJ, −$7.50. Merchant becomes Maple Market. Envelope becomes Groceries (was No envelope).",
		],
		sampleMore: "And 2 more.",
		heldWords: ["1 locked entry keeps what the bank confirmed."],
		capWords: "",
	},
};

const ACORN = { match: "Acorn", merchant: "Acorn Bakery" } as const;

/** The question "Also apply to N earlier entries?" for the Acorn alias, with a sample of what would change. */
const QUESTION: Ask = {
	request: { ...ACORN, cardPayment: false, notes: "" },
	warnings: [],
	rest: false,
	preview: {
		kind: "preview",
		asOf: "2026-12-03T15:00:00.000Z",
		count: 3,
		total: 3,
		rest: 0,
		question: "Also apply to 3 earlier entries?",
		sample: [
			"Tue, Dec 1: Purchase authorized on 12/01 ACORN BAKERY NJ, −$18.00. Merchant becomes Acorn Bakery.",
			"Mon, Nov 30: Purchase authorized on 11/30 ACORN BAKERY NJ, −$7.50. Merchant becomes Acorn Bakery. Envelope becomes Shopping (was No envelope).",
			"Fri, Nov 27: Purchase authorized on 11/27 ACORN BAKERY NJ, −$12.25. Merchant becomes Acorn Bakery.",
		],
		sampleMore: "",
		heldWords: ["1 entry is locked and stays as it is.", "1 was set by hand and stays as it is."],
		capWords: "",
	},
};
/** The same alias with more entries than one press applies. */
const QUESTION_CAPPED: Ask = {
	...QUESTION,
	preview: {
		...QUESTION.preview,
		count: 200,
		total: 260,
		rest: 60,
		question: "Also apply to 200 earlier entries?",
		sampleMore: "And 197 more.",
		capWords: 'This applies to the newest 200. The other 60 wait for "Apply the rest".',
	},
};

const tryWith = (snapshot: AliasesSnapshot, text: string, moneyIn = false): Partial<AliasesUi> => ({
	tryText: text,
	tryMoneyIn: moneyIn,
	tryResult: tryLine(snapshot, { text, moneyIn }),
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
export const aliasesStates = (): readonly (readonly [string, ComponentChildren])[] =>
	aliasesStatesRaw().map((state): readonly [string, ComponentChildren] => [
		state[0],
		/\btable\b|56rem/.test(state[0]) ? scrolled(state[0], state[1]) : state[1],
	]);

const aliasesStatesRaw = (): readonly (readonly [string, ComponentChildren])[] => [
	["The list, with Try a bank line shut under it", view(LIST)],
	["Merge aliases: the button that starts it", view(MERGEABLE)],
	["Merge aliases: pick the rows, none picked yet", merge([], undefined)],
	["Merge aliases: pick the rows, two picked", merge(["a-1", "a-13"], undefined)],
	["Merge aliases: pick the rows as a table (from 56rem)", merge(["a-1", "a-13"], undefined, {}, "table")],
	["Merge aliases: the panel, three picked", merge(MERGE_IDS, {})],
	["Merge aliases: the panel beside the list (from 56rem)", merge(MERGE_IDS, {}, {}, "table")],
	["Merge aliases: the panel, rows kept as they are", merge(MERGE_IDS, { removeCovered: false })],
	[
		"Merge aliases: the panel, name missing",
		merge(
			MERGE_IDS,
			{ merchant: "" },
			{
				mergeErrors: { merchant: "Enter the name to use for this merchant." },
			},
		),
	],
	[
		"Merge aliases: the panel, nothing to merge",
		merge(["a-3", "a-7"], { keepId: "a-3", merchant: "Cash", envelopeId: "", removeCovered: false }),
	],
	["Merge aliases: the question about earlier entries", merge(MERGE_IDS, {}, { mergeAsk: MERGE_QUESTION })],
	[
		"Merge aliases: merging",
		merge(
			MERGE_IDS,
			{},
			{
				saving: true,
				notice: { kind: "working", title: W.workingMerge, lines: [] },
			},
		),
	],
	[
		"Merge aliases: after merging",
		view(MERGEABLE, {
			notice: {
				kind: "saved",
				title: W.merged(3, "Maple Market"),
				lines: [W.mergedRemoved(1), "Applied to 4 entries."],
			},
		}),
	],
	["The list as a table (from 56rem)", view(LIST, {}, "table")],
	["Amount varies: the list, three stores marked", view(VARIES)],
	["Amount varies: the list as a table (from 56rem)", view(VARIES, {}, "table")],
	[
		"Amount varies: the edit form covering the list, a store with its amounts",
		editor(VARIES, { ...ROWS[0], envelopeId: "groceries", varies: true }, "a-1"),
	],
	[
		"Amount varies: the edit form beside the list (from 56rem), a store with its amounts",
		editor(VARIES, { ...ROWS[0], envelopeId: "groceries", varies: true }, "a-1", {}, "table"),
	],
	[
		"Amount varies: a store with too few amounts to say what is usual",
		editor(VARIES, { ...ROWS[2], envelopeId: "shopping", varies: true }, "a-3"),
	],
	[
		"Amount varies: a store with no posted amounts yet",
		editor(VARIES, { match: "Acorn", merchant: "Acorn Bakery", varies: true }, "a-15"),
	],
	[
		"Amount varies: the add form with the box ticked",
		editor(LIST, { match: "Birch Grocer", merchant: "Birch Grocer", varies: true }),
	],
	["No aliases yet", view(EMPTY)],
	["Rows that need fixing", view(PROBLEMS)],
	["Rows that need fixing, as a table", view(PROBLEMS, {}, "table")],
	["Show: Needs fixing", view(PROBLEMS, { show: "fixing" })],
	["Show: Needs fixing, and nothing does", view(LIST, { show: "fixing" })],
	[
		"Show: Needs fixing, with a search, and none of the matches does",
		view(LIST, { filter: "fuel", show: "fixing" }),
	],
	["No aliases yet, with the form open (no second Add button)", editor(EMPTY, {})],
	["A filter with some rows", view(LIST, { filter: "fuel" })],
	["A filter that finds nothing", view(LIST, { filter: "zzzz" })],
	["The add form covering the list, nothing typed yet", editor(LIST, {})],
	["The add form beside the list (from 56rem)", editor(LIST, {}, undefined, {}, "table")],
	[
		"The edit form beside the list (from 56rem), with what the row says now",
		editor(LIST, LIST.aliases.at(0) ?? {}, "a-1", {}, "table"),
	],
	[
		"The add form, every field wrong",
		editor(LIST, { match: "", merchant: "" }, undefined, {
			errors: {
				match: "Enter the words the bank shows for this merchant.",
				merchant: "Enter the name to use for this merchant.",
				envelope: "Pick one of the envelopes in the list.",
				owner: "Pick one of the people in the list.",
				notes: "Keep the notes to 200 characters or fewer.",
			},
		}),
	],
	["The add form, what its words would catch", editor(LIST, { ...ACORN, envelopeId: "shopping" })],
	[
		"The add form, a money movement uses the same words",
		editor(LIST, { match: "to mortgage", merchant: "Mortgage Payment" }, undefined, {
			warnings: ["A money movement uses these same words, so it wins for every line that fits both."],
		}),
	],
	[
		"The edit form covering the list, another alias wins some lines",
		editor(LIST, LIST.aliases.at(0) ?? {}, "a-1"),
	],
	["The add form, two aliases tie", editor(LIST, { match: "Maple", merchant: "Maple Anything" })],
	["The add form, a money movement wins", editor(LIST, { match: "escrow", merchant: "Escrow Company" })],
	[
		"The add form, a change on its way",
		editor(LIST, ACORN, undefined, {
			saving: true,
			notice: { kind: "working", title: W.workingSave, lines: [] },
		}),
	],
	["The question: also apply to earlier entries", editor(LIST, ACORN, undefined, { ask: QUESTION })],
	["The question beside the list (from 56rem)", editor(LIST, ACORN, undefined, { ask: QUESTION }, "table")],
	[
		"The question, more entries than one press applies",
		editor(LIST, ACORN, undefined, { ask: QUESTION_CAPPED }),
	],
	[
		"The question, applying",
		editor(LIST, ACORN, undefined, {
			ask: QUESTION,
			saving: true,
			notice: { kind: "working", title: W.workingApply, lines: [] },
		}),
	],
	[
		"After applying",
		view(LIST, {
			notice: {
				kind: "saved",
				title: W.saved(ACORN.merchant),
				lines: ["Applied to 3 entries."],
			},
		}),
	],
	[
		"After applying, some changed meanwhile",
		view(LIST, {
			notice: {
				kind: "partial",
				title: W.saved(ACORN.merchant),
				lines: ["2 applied, 1 changed meanwhile and was skipped."],
			},
		}),
	],
	[
		"After applying, the rest waits",
		view(LIST, {
			notice: {
				kind: "saved",
				title: W.saved(ACORN.merchant),
				lines: ["Applied to 200 entries. 60 more entries are still waiting."],
			},
			restOffer: { request: QUESTION.request, count: 60 },
		}),
	],
	[
		"The question for the rest",
		view(LIST, {
			ask: {
				...QUESTION_CAPPED,
				rest: true,
				preview: {
					...QUESTION_CAPPED.preview,
					count: 60,
					total: 60,
					rest: 0,
					question: "Also apply to 60 earlier entries?",
					sampleMore: "",
					capWords: "",
				},
			},
		}),
	],
	["After saving", view(LIST, { notice: { kind: "saved", title: W.saved(ACORN.merchant), lines: [] } })],
	[
		"After a refusal from the server",
		editor(LIST, ACORN, undefined, {
			errors: { match: "Server words for the Match." },
			notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
		}),
	],
	[
		"The edit form covering the list, Remove asking first",
		editor(LIST, LIST.aliases.at(6) ?? {}, "a-7", { confirmingRemove: "a-7" }),
	],
	[
		"The edit form beside the list (from 56rem), Remove asking first",
		editor(LIST, LIST.aliases.at(6) ?? {}, "a-7", { confirmingRemove: "a-7" }, "table"),
	],
	[
		"After removing",
		view(LIST, { notice: { kind: "removed", title: W.removed("ATM"), lines: [W.removedBody] } }),
	],
	[
		"A row that was already gone",
		view(LIST, {
			notice: {
				kind: "gone",
				title: W.goneTitle,
				lines: ["That alias is already gone. The list has been read again."],
			},
		}),
	],
	[
		"A call that failed",
		view(LIST, { notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] } }),
	],
	["The list may be out of date", view(LIST, { stale: true })],
	["Try a bank line, an alias", view(LIST, tryWith(LIST, "Purchase authorized on 12/03 LAKESIDE DINER NJ"))],
	["Try a bank line, a card payment", view(LIST, tryWith(LIST, "Union Card payment thank you"))],
	["Try a bank line, a money movement", view(LIST, tryWith(LIST, "Online transfer to mortgage escrow"))],
	["Try a bank line, two aliases tie", view(TIED, tryWith(TIED, "ACORN BIRCH NJ"))],
	["Try a bank line, no alias fits", view(LIST, tryWith(LIST, "Zzz Unknown Shop"))],
	["Try a bank line, nothing pasted", view(LIST, tryWith(LIST, ""))],
	["Rows that share a name: Needs fixing, with Merge them", view(SAME_NAME)],
	["Rows that share a name, as a table", view(SAME_NAME, {}, "table")],
	[
		"Rows that share a name: the merge panel, opened by Merge them",
		merge(["a-1", "a-15"], {}, {}, "list", SAME_NAME),
	],
	[
		"The edit form: one alias, two spellings of the Match",
		editor(LIST, { ...(LIST.aliases.at(2) ?? {}), match: "Pine & Co | PINE CO NY" }, "a-3"),
	],
	[
		"The add form: a name that another alias has (one alias per place)",
		editor(LIST, TAKEN_NAME, undefined, { errors: refusedBy(LIST, TAKEN_NAME) }),
	],
	[
		"Loading",
		<AliasesView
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
		"An error",
		<AliasesView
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
