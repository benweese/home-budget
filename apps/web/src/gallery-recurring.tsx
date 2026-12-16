/**
 * The Recurring items page's states for `/gallery`: each is the pure `RecurringView` on made-up data, read through core's own view
 * models (so the list, the plan and the preview are the real words), with the form, the End box and the notices set by hand.
 * Kept out of `Gallery.tsx` so that file stays a list.
 */

import {
	parseIsoDate,
	recurringBasis,
	recurringBlankForm,
	recurringEndCheck,
	recurringFormCheck,
	recurringFormFor,
	recurringPage,
	recurringPreview,
	recurringSummary,
	recurringUpcoming,
	subscriptionAudit,
	planWords,
	type RecurringFormInput,
	type RecurringRecord,
	type RecurringSnapshot,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { RecurringView, type RecurringUi } from "./pages/recurring/RecurringPage.tsx";
import { recurringList } from "./pages/recurring/recurring-list.ts";
import type { RecurringFormValues } from "./pages/recurring/recurring-controller.ts";
import { RECURRING_WORDS as W } from "./pages/recurring/recurring-words.ts";

const day = parseIsoDate;
const TODAY = day("2026-12-03");

/** Made-up items (not the demo household's: the real build must not carry it). */
const ITEMS: readonly RecurringRecord[] = [
	{
		id: "r-1",
		name: "Sample paycheck",
		amountCents: 250_000,
		kind: "income",
		paycheck: "paycheck",
		schedule: { unit: "week", every: 2, weekday: 5, start: day("2026-01-02"), shift: "before" },
		entriesAhead: 3,
	},
	{
		id: "r-2",
		name: "Sample rent",
		amountCents: -120_000,
		kind: "fixed",
		schedule: { unit: "month", every: 1, day: 1, start: day("2026-01-01"), shift: "after" },
		entriesAhead: 1,
	},
	{
		id: "r-3",
		name: "Sample power bill",
		amountCents: -9_000,
		kind: "variable bill",
		schedule: { unit: "month", every: 1, day: 15, start: day("2026-01-15"), shift: "after" },
		entriesAhead: 0,
	},
	{
		id: "r-4",
		name: "Sample mortgage set-aside",
		amountCents: -50_000,
		kind: "transfer",
		schedule: { unit: "month", every: 1, day: "last", start: day("2026-01-31"), shift: "before" },
		entriesAhead: 2,
		setAside: true,
	},
	{
		id: "r-5",
		name: "Sample streaming",
		amountCents: -1_500,
		kind: "fixed",
		schedule: {
			unit: "month",
			every: 1,
			day: 8,
			start: day("2025-01-08"),
			end: day("2026-10-31"),
			shift: "after",
		},
		entriesAhead: 0,
	},
	{
		id: "r-6",
		name: "Sample new gym",
		amountCents: -4_000,
		kind: "fixed",
		schedule: { unit: "month", every: 1, day: 3, start: day("2027-01-03"), shift: "after" },
		entriesAhead: 0,
	},
];
const LIST: RecurringSnapshot = { today: TODAY, items: ITEMS };

const SUBSCRIPTION = (
	id: string,
	name: string,
	cents: number,
	start: string,
	end?: string,
): RecurringRecord => ({
	id,
	name,
	amountCents: cents,
	kind: "subscription",
	schedule: {
		unit: "month",
		every: 1,
		day: 12,
		start: day(start),
		...(end === undefined ? {} : { end: day(end) }),
		shift: "after",
	},
	entriesAhead: 0,
});
/** Two running subscriptions, one of which went up on Oct 1 (its old row ended Sep 30), and one that ended. */
const SUBSCRIPTIONS_UP: RecurringSnapshot = {
	today: TODAY,
	items: [
		...ITEMS,
		SUBSCRIPTION("s-1", "Sample video", -1_299, "2026-01-01", "2026-09-30"),
		SUBSCRIPTION("s-2", "Sample video", -1_599, "2026-10-01"),
		SUBSCRIPTION("s-3", "Sample music", -1_100, "2026-01-01"),
		SUBSCRIPTION("s-4", "Sample news", -900, "2025-01-01", "2026-06-30"),
	],
};
/** Two running subscriptions and no price rise. */
const SUBSCRIPTIONS_STEADY: RecurringSnapshot = {
	today: TODAY,
	items: [
		...ITEMS,
		SUBSCRIPTION("s-3", "Sample music", -1_100, "2026-01-01"),
		SUBSCRIPTION("s-5", "Sample cloud", -299, "2026-02-01"),
	],
};
function sampleItem(id: string): RecurringRecord {
	const found = ITEMS.find((i) => i.id === id);
	if (found === undefined) throw new Error(`No sample item ${id}`);
	return found;
}
/** A rule that changed once: the old row ended the day before the new one began (so the old row can't lose its last day). */
const RULE_CHANGED: RecurringSnapshot = {
	today: TODAY,
	items: [
		{
			id: "r-7",
			name: "Sample water bill",
			amountCents: -4_000,
			kind: "variable bill",
			schedule: {
				unit: "month",
				every: 1,
				day: 10,
				start: day("2026-01-10"),
				end: day("2026-11-30"),
				shift: "after",
			},
			entriesAhead: 0,
		},
		{
			id: "r-8",
			name: "Sample water bill",
			amountCents: -4_500,
			kind: "variable bill",
			schedule: { unit: "month", every: 1, day: 10, start: day("2026-12-01"), shift: "after" },
			entriesAhead: 0,
		},
	],
};
/** Items that all fall later than the Upcoming view looks: it says nothing is due. */
const NOTHING_SOON: RecurringSnapshot = { today: TODAY, items: [sampleItem("r-6")] };
/** Items that are all still running: "Show: Ended" has nothing to show. */
const EMPTY_ENDED: RecurringSnapshot = { today: TODAY, items: ITEMS.slice(0, 3) };
const EMPTY: RecurringSnapshot = { today: TODAY, items: [] };
const PROBLEMS: RecurringSnapshot = {
	today: TODAY,
	items: [
		...ITEMS,
		{
			id: "r-7",
			name: "Sample refund",
			amountCents: 2_500,
			kind: "fixed",
			schedule: { unit: "month", every: 1, day: 10, start: day("2026-01-10"), shift: "after" },
			entriesAhead: 0,
		},
		{
			id: "r-8",
			name: "Sample feed",
			amountCents: 0,
			kind: "flex",
			schedule: { unit: "week", every: 1, weekday: 2, start: day("2026-01-06"), shift: "after" },
			entriesAhead: 0,
		},
	],
};

/** A transfers group that goes both ways: what goes out and what comes in are each said, never netted into one line. */
const TRANSFERS_BOTH_WAYS: RecurringSnapshot = {
	today: TODAY,
	items: [
		...ITEMS.slice(0, 4),
		{
			id: "r-10",
			name: "Sample savings back",
			amountCents: 25_000,
			kind: "transfer",
			schedule: { unit: "month", every: 1, day: 12, start: day("2026-01-12"), shift: "after" },
			entriesAhead: 0,
		},
	],
};

/** Two items with one name that run at the same time: the problem offers Edit and End on the row. */
const SAME_NAME: RecurringSnapshot = {
	today: TODAY,
	items: [
		...ITEMS.slice(0, 3),
		{
			id: "r-9",
			name: "Sample power bill",
			amountCents: -9_500,
			kind: "variable bill",
			schedule: { unit: "month", every: 1, day: 16, start: day("2026-06-16"), shift: "after" },
			entriesAhead: 0,
		},
	],
};

const BLANK_FORM: RecurringFormValues = recurringBlankForm(TODAY);

const UI: RecurringUi = {
	filter: "",
	kind: "",
	showEnded: false,
	show: "all",
	view: "all",
	editing: undefined,
	form: BLANK_FORM,
	errors: {},
	startedEdit: false,
	warnings: [],
	plan: undefined,
	preview: undefined,
	saving: false,
	ending: undefined,
	endCheck: undefined,
	clearCheck: undefined,
	endingNow: undefined,
	confirmingRemove: undefined,
	removing: undefined,
	notice: undefined,
	stale: false,
	onFilter: () => {},
	onKind: () => {},
	onShowEnded: () => {},
	onShow: () => {},
	onView: () => {},
	onShowProblems: () => {},
	onClearSearch: () => {},
	onShowAll: () => {},
	onGoToField: () => {},
	onAdd: () => {},
	onEdit: () => {},
	onField: () => {},
	onSave: () => {},
	onCancel: () => {},
	onEnd: () => {},
	onEndDay: () => {},
	onConfirmEnd: () => {},
	onClearEnd: () => {},
	onCancelEnd: () => {},
	onAskRemove: () => {},
	onCancelRemove: () => {},
	onRemove: () => {},
	onRefresh: () => {},
};
const FOCUS = { id: "status", seq: 0 } as const;

/** The page in one state: `snapshot` is the table, `ui` what is typed and said, `layout` the compact list (a phone) or the table with the form beside it (from 56rem). */
function view(
	snapshot: RecurringSnapshot,
	ui: Partial<RecurringUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const merged = { ...UI, ...ui };
	const page = recurringPage(snapshot, {
		filter: merged.filter,
		showEnded: merged.showEnded || merged.show === "ended",
	});
	const editedId = merged.editing?.kind === "edit" ? merged.editing.id : undefined;
	return (
		<RecurringView
			state="ready"
			message=""
			view={page}
			list={recurringList(page, recurringSummary(snapshot), merged.show, snapshot.items.length)}
			upcoming={recurringUpcoming(snapshot)}
			subscriptions={subscriptionAudit(snapshot)}
			editedRow={
				editedId === undefined
					? undefined
					: recurringPage(snapshot, { showEnded: true }).rows.find((row) => row.id === editedId)
			}
			layout={layout}
			ui={merged}
			focus={FOCUS}
			onRetry={() => {}}
		/>
	);
}

/** The form open on `input` (for the item `id` when given), with what saving would do and where the days fall. */
function editor(
	snapshot: RecurringSnapshot,
	input: RecurringFormInput,
	ui: Partial<RecurringUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const { id, basis, ...values } = input;
	const check = recurringFormCheck(snapshot, input);
	const item = snapshot.items.find((i) => i.id === id);
	return view(
		snapshot,
		{
			editing: id === undefined || basis === undefined ? { kind: "new" } : { kind: "edit", id, basis },
			form: values,
			startedEdit: item !== undefined && item.schedule.start <= snapshot.today,
			warnings: check.ok ? check.warnings : [],
			plan: check.ok ? planWords(check.plan) : undefined,
			preview: recurringPreview(snapshot, input),
			...ui,
		},
		layout,
	);
}

const record = (id: string, snapshot: RecurringSnapshot = LIST): RecurringRecord => {
	const found = snapshot.items.find((i) => i.id === id);
	if (found === undefined) throw new Error(`No sample item ${id}`);
	return found;
};
const editOf = (id: string, over: Partial<RecurringFormInput> = {}): RecurringFormInput => {
	const item = record(id);
	return { ...recurringFormFor(item, TODAY), id, basis: recurringBasis(item), ...over };
};
const NEW_RENT: Partial<RecurringFormInput> = { name: "Sample insurance", amount: "180.00", day: "12" };
const newForm = (over: Partial<RecurringFormInput>): RecurringFormInput => ({
	...recurringBlankForm(TODAY),
	...over,
});

const endBox = (id: string, on: string, snapshot: RecurringSnapshot = LIST): Partial<RecurringUi> => ({
	ending: { id, on },
	endCheck: recurringEndCheck(snapshot, {
		id,
		basis: recurringBasis(record(id, snapshot)),
		on: parseIsoDate(on),
	}),
	// Only an item that has a last day offers "No end".
	clearCheck:
		record(id, snapshot).schedule.end === undefined
			? undefined
			: recurringEndCheck(snapshot, { id, basis: recurringBasis(record(id, snapshot)), on: null }),
});

/** The add form with every field wrong, and the mistakes core finds in it, written on the fields. */
function wrongForm(): ComponentChildren {
	const input = newForm({ name: "", amount: "", day: "40", every: "0" });
	const check = recurringFormCheck(LIST, input);
	return editor(LIST, input, { errors: check.ok ? {} : check.errors });
}

/** Every state, in the order the gallery shows them: a caption and the page in that state. */
/** Each caption starts with "Recurring:", so no two states on the gallery share a landmark name with the Aliases page's. */
export const recurringStates = (): readonly (readonly [string, ComponentChildren])[] =>
	STATES().map(([title, node]): readonly [string, ComponentChildren] => [
		`Recurring: ${title}`,
		/\btable\b|56rem/.test(title) ? scrolled(`Recurring: ${title}`, node) : node,
	]);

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

const STATES = (): readonly (readonly [string, ComponentChildren])[] => [
	["Upcoming (the first look)", view(LIST, { view: "upcoming" })],
	["Upcoming as a table (from 56rem)", view(LIST, { view: "upcoming" }, "table")],
	["Upcoming, rows that need fixing", view(PROBLEMS, { view: "upcoming" })],
	["Upcoming, nothing due", view(NOTHING_SOON, { view: "upcoming" })],
	[
		"Upcoming, the edit form covers the list on a phone",
		editor(LIST, editOf("r-2", { amount: "1250.00", effective: "2027-01-01" }), { view: "upcoming" }),
	],
	[
		"Upcoming, the edit form beside the table (from 56rem)",
		editor(LIST, editOf("r-3", { amount: "95.00", effective: "2027-01-01" }), { view: "upcoming" }, "table"),
	],
	["The edit form, End box open in it", editor(LIST, editOf("r-2"), endBox("r-2", "2027-03-31"))],
	["The edit form, Remove asking first", editor(LIST, editOf("r-3"), { confirmingRemove: "r-3" })],
	[
		"The edit form, Remove asking first, entries already placed",
		editor(LIST, editOf("r-4"), { confirmingRemove: "r-4" }),
	],
	["The list", view(LIST)],
	["The list with subscriptions, one went up", view(SUBSCRIPTIONS_UP)],
	["The list with subscriptions, one went up, as a table (from 56rem)", view(SUBSCRIPTIONS_UP, {}, "table")],
	["The list with subscriptions, none went up", view(SUBSCRIPTIONS_STEADY)],
	["The list as a table (from 56rem)", view(LIST, {}, "table")],
	["The list with ended items shown", view(LIST, { showEnded: true })],
	["The list with ended items shown, as a table", view(LIST, { showEnded: true }, "table")],
	["No items yet", view(EMPTY)],
	["No items yet, with the form open (no second Add button)", editor(EMPTY, recurringBlankForm(TODAY))],
	["Rows that need fixing", view(PROBLEMS)],
	["Rows that need fixing, as a table", view(PROBLEMS, {}, "table")],
	["Two items with one name (Edit this one, End this one)", view(SAME_NAME)],
	["A transfers group that goes both ways", view(TRANSFERS_BOTH_WAYS)],
	["Show: Needs fixing", view(PROBLEMS, { show: "fixing" })],
	["Show: Needs fixing, and nothing does", view(LIST, { show: "fixing" })],
	[
		"Show: Needs fixing, with a search, and none of the matches does",
		view(LIST, { filter: "rent", show: "fixing" }),
	],
	["Show: Ended", view(LIST, { show: "ended", showEnded: true })],
	["Show: Ended, and nothing has ended", view(EMPTY_ENDED, { show: "ended", showEnded: true })],
	["A filter with some rows", view(LIST, { filter: "rent" })],
	["A filter that finds nothing", view(LIST, { filter: "zzzz" })],
	["The add form, nothing typed yet", editor(LIST, recurringBlankForm(TODAY))],
	["The add form beside the list (from 56rem)", editor(LIST, recurringBlankForm(TODAY), {}, "table")],
	[
		"The edit form beside the table (from 56rem)",
		editor(LIST, editOf("r-3", { amount: "95.00", effective: "2027-01-01" }), {}, "table"),
	],
	["The add form, a good monthly item", editor(LIST, newForm(NEW_RENT))],
	["The add form, every field wrong", wrongForm()],
	[
		"The edit form, a new amount on a running item",
		editor(LIST, editOf("r-2", { amount: "1250.00", effective: "2027-01-01" })),
	],
	["The edit form, a new name only", editor(LIST, editOf("r-2", { name: "Sample rent and fees" }))],
	["The edit form, an item that has not begun", editor(LIST, editOf("r-6", { amount: "45.00" }))],
	[
		"The edit form, entries already placed",
		editor(LIST, editOf("r-1", { amount: "2600.00", effective: "2026-12-18" })),
	],
	[
		"The add form, a change on its way",
		editor(LIST, newForm(NEW_RENT), {
			saving: true,
			notice: { kind: "working", title: W.workingSave, lines: [] },
		}),
	],
	[
		"After saving",
		view(LIST, {
			notice: { kind: "saved", title: W.saved("Sample insurance"), lines: [W.savedCreated("Dec 3, 2026")] },
		}),
	],
	[
		"After a refusal from the server",
		editor(LIST, newForm(NEW_RENT), {
			errors: { amount: "Server words for the amount." },
			notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
		}),
	],
	["The End box", view(LIST, endBox("r-2", "2027-03-31"))],
	["The End box, a day before the start", view(LIST, endBox("r-2", "2025-12-31"))],
	[
		"The End box, working",
		view(LIST, {
			...endBox("r-2", "2027-03-31"),
			endingNow: "r-2",
			notice: { kind: "working", title: W.endWorking, lines: [] },
		}),
	],
	[
		"The End box, an item with a last day (No end offered)",
		view(LIST, { showEnded: true, ...endBox("r-5", "2026-10-31") }),
	],
	[
		"The End box, No end refused (a new rule took over)",
		view(RULE_CHANGED, { showEnded: true, ...endBox("r-7", "2026-11-30", RULE_CHANGED) }),
	],
	[
		"The End box, working on No end",
		view(LIST, {
			showEnded: true,
			...endBox("r-5", "2026-10-31"),
			endingNow: "r-5",
			notice: { kind: "working", title: W.endWorking, lines: [] },
		}),
	],
	[
		"After No end",
		view(LIST, { notice: { kind: "saved", title: W.cleared("Sample streaming"), lines: [] } }),
	],
	[
		"After removing",
		view(LIST, { notice: { kind: "removed", title: W.removed("Sample streaming"), lines: [W.removedBody] } }),
	],
	[
		"An item that changed first",
		view(LIST, {
			notice: {
				kind: "stale",
				title: W.staleNoticeTitle,
				lines: ["Someone changed this item since the page read it. The list has been read again."],
			},
		}),
	],
	[
		"An item that was already gone",
		view(LIST, {
			notice: {
				kind: "gone",
				title: W.goneTitle,
				lines: ["That item is already gone. The list has been read again."],
			},
		}),
	],
	[
		"A call that failed",
		view(LIST, { notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] } }),
	],
	["The list may be out of date", view(LIST, { stale: true })],
	[
		"Loading",
		<RecurringView
			state="loading"
			message=""
			view={undefined}
			list={undefined}
			upcoming={undefined}
			editedRow={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
	[
		"An error",
		<RecurringView
			state="error"
			message={W.unreadable}
			view={undefined}
			list={undefined}
			upcoming={undefined}
			editedRow={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
];
