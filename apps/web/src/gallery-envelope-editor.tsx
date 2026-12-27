/**
 * The Envelopes page's states for `/gallery`: each is the pure `EnvelopesView` on made-up data (read through core's own view
 * models, so the words are the real ones), with the form and the notices set by hand. Kept out of `Gallery.tsx` so that file
 * stays a list. The people and envelopes are made up for the gallery, not the demo household's.
 */

import {
	blankEnvelopeForm,
	blankFundMoneyForm,
	envelopeFormCheck,
	envelopesPage,
	envelopesSnapshotOf,
	formFromRecord,
	parseIsoDate,
	WEEKLY_LOCKED,
	type EnvelopeFacts,
	type EnvelopeFormInput,
	type EnvelopesSnapshot,
	type EnvelopeViewer,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { MoneyForm } from "./pages/envelopes/envelopes-controller.ts";
import { EnvelopesView, type EnvelopesUi } from "./pages/envelopes/EnvelopesPage.tsx";
import { ENVELOPES_WORDS as W } from "./pages/envelopes/envelopes-words.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-03");
const PEOPLE = [
	{ id: "alex", name: "Alex" },
	{ id: "sam", name: "Sam" },
];

const facts = (over: Partial<EnvelopeFacts> & Pick<EnvelopeFacts, "id" | "name" | "tag">): EnvelopeFacts => ({
	kind: "budget",
	cadence: "custom",
	start: d("2026-12-01"),
	end: d("2026-12-31"),
	amountCents: 60_000,
	spentCents: 14_550,
	leftCents: 45_450,
	private: false,
	createdBy: "alex",
	builtIn: false,
	version: 1,
	...over,
});

const WEEKLY: EnvelopeFacts[] = [
	{
		id: "groceries",
		name: "Groceries",
		tag: "groceries",
		kind: "budget",
		cadence: "weekly",
		amountCents: 22_500,
		spentCents: 8_740,
		leftCents: 13_760,
		private: false,
		createdBy: "alex",
		builtIn: true,
		version: 0,
	},
];
/** Shopping closed for this week (MR-184): the row says so and has Reopen. */
const SHOPPING_CLOSED: EnvelopeFacts = {
	id: "shopping",
	name: "Shopping",
	tag: "shopping",
	kind: "budget",
	cadence: "weekly",
	amountCents: 9_000,
	spentCents: 1_200,
	leftCents: 7_800,
	private: false,
	createdBy: "alex",
	builtIn: true,
	version: 2,
	closedThisWeek: true,
};
const SHOPPING_OPEN: EnvelopeFacts = { ...SHOPPING_CLOSED, version: 1, closedThisWeek: undefined };

const REUNION = facts({ id: "reunion", name: "Family reunion", tag: "reunion" });
const GIFT = facts({
	id: "gift",
	name: "Birthday gift fund",
	tag: "giftfund",
	kind: "fund",
	createdBy: "sam",
	amountCents: 25_000,
	spentCents: 0,
	leftCents: 25_000,
	fund: { startCents: 25_000, spentCents: 0, returnedCents: 0, paidBackCents: 0 },
});
/** A fund that has been paid back part of what was spent: some is still owed to checking. */
const POTLUCK = facts({
	id: "potluck",
	name: "Potluck fund",
	tag: "potluck",
	kind: "fund",
	createdBy: "sam",
	amountCents: 40_000,
	spentCents: 31_000,
	leftCents: 9_000,
	fund: { startCents: 40_000, spentCents: 31_000, returnedCents: 0, paidBackCents: 10_000 },
});
/** A fund spent past its starting amount: it is over, so savings owes checking. */
const SHORT_FUND = facts({
	id: "shortfund",
	name: "Team shirts",
	tag: "shirts",
	kind: "fund",
	createdBy: "alex",
	amountCents: 20_000,
	spentCents: 23_500,
	leftCents: -3_500,
	fund: { startCents: 20_000, spentCents: 23_500, returnedCents: 0, paidBackCents: 0 },
});
const SECRET = facts({
	id: "secret",
	name: "Surprise trip",
	tag: "surprise",
	private: true,
	amountCents: 40_000,
	spentCents: 12_900,
	leftCents: 27_100,
});
/** A private envelope the Member (Sam) made: the Admin sees it as an opaque row, like Sam sees the Admin's. */
const HERS = facts({
	id: "hers",
	name: "Birthday surprise",
	tag: "surpriseparty",
	private: true,
	createdBy: "sam",
	amountCents: 15_000,
	spentCents: 3_200,
	leftCents: 11_800,
});
const OVER = facts({
	id: "over",
	name: "Garden party",
	tag: "garden",
	amountCents: 10_000,
	spentCents: 10_000,
	leftCents: 0,
});
/** Spent past its total: a negative "left", over its amount in words. */
const OVERSPENT = facts({
	id: "overspent",
	name: "Block party",
	tag: "blockparty",
	amountCents: 20_000,
	spentCents: 22_500,
	leftCents: -2_500,
});
const OLD = facts({
	id: "old",
	name: "Spring picnic",
	tag: "picnic",
	start: d("2026-04-01"),
	end: d("2026-04-30"),
	closedOn: d("2026-12-01"),
	amountCents: 30_000,
	spentCents: 12_000,
	leftCents: 18_000,
});
const SPENT_OLD = {
	...OLD,
	id: "old2",
	name: "Winter coats",
	tag: "coats",
	spentCents: 30_000,
	leftCents: 0,
};
const LATER = facts({
	id: "later",
	name: "Summer camp",
	tag: "camp",
	start: d("2027-06-01"),
	end: d("2027-06-30"),
});
const PAST = facts({
	id: "past",
	name: "Autumn fair",
	tag: "fair",
	start: d("2026-10-01"),
	end: d("2026-10-31"),
});

/** What `viewer` may read of `list`: nobody but the maker reads a private envelope by name (Sam doesn't see Alex's, Alex doesn't see Sam's). */
export function snapshotOf(list: readonly EnvelopeFacts[], viewer = "alex"): EnvelopesSnapshot {
	const hidden = list.filter((f) => f.private && f.createdBy !== viewer).map((f) => f.id);
	return envelopesSnapshotOf(
		{
			today: TODAY,
			viewerId: viewer,
			people: PEOPLE,
			facts: list,
			taken: [
				...list.filter((f) => !hidden.includes(f.id)).map((f) => ({ tag: f.tag, by: f.name })),
				{ tag: "none", word: true },
			],
		},
		{
			hides: (id) => hidden.includes(id),
			id: (id) => (hidden.includes(id) ? `private-${String(hidden.indexOf(id) + 1)}` : id),
		},
	);
}

const MAIN = snapshotOf([...WEEKLY, REUNION, GIFT, SECRET, OLD]);
const THEIRS = snapshotOf([...WEEKLY, REUNION, GIFT, SECRET, OLD], "sam");
const WITH_HERS = snapshotOf([...WEEKLY, REUNION, HERS]);
/** Sam's own view of the list with her private envelope on it (by name) and the Admin's hidden. */
const HER_VIEW = snapshotOf([...WEEKLY, REUNION, GIFT, SECRET, HERS], "sam");
const EMPTY = snapshotOf(WEEKLY);
const EMPTY_HERS = snapshotOf(WEEKLY, "sam");
const MIXED = snapshotOf([...WEEKLY, REUNION, OVERSPENT, OVER, LATER, PAST, OLD, SPENT_OLD]);
const WEEK_CLOSED = snapshotOf([...WEEKLY, SHOPPING_CLOSED, REUNION]);
const WEEK_OPEN = snapshotOf([...WEEKLY, SHOPPING_OPEN, REUNION]);
/** A fund with a goal (MR-320), on the gallery's day (Thu Dec 3, 2026): it started on `from` with `startCents` and holds `leftCents`. */
const goalFund = (
	id: string,
	name: string,
	from: string,
	startCents: number,
	leftCents: number,
	goal: { cents: number; date?: string },
): EnvelopeFacts =>
	facts({
		id,
		name,
		tag: id,
		kind: "fund",
		createdBy: "sam",
		start: d(from),
		end: d("2027-06-30"),
		amountCents: startCents,
		spentCents: startCents - leftCents,
		leftCents,
		fund: {
			startCents,
			spentCents: startCents - leftCents,
			returnedCents: 0,
			paidBackCents: 0,
			goal: { cents: goal.cents, ...(goal.date === undefined ? {} : { date: d(goal.date) }) },
		},
	});
const GOAL_FUNDS = [
	goalFund("xmas", "Christmas fund", "2026-10-30", 25_000, 25_000, { cents: 60_000, date: "2026-12-20" }),
	goalFund("camp", "Summer camp fund", "2026-11-01", 48_000, 48_000, { cents: 50_000, date: "2027-01-15" }),
	goalFund("trip", "Trip fund", "2026-11-01", 21_098, 21_098, { cents: 60_000, date: "2027-01-31" }),
	goalFund("piano", "Piano fund", "2026-11-01", 20_000, 20_000, { cents: 20_000 }),
	goalFund("bike", "Bike fund", "2026-11-15", 12_000, 12_000, { cents: 50_000 }),
	goalFund("skates", "Skates fund", "2026-10-01", 30_000, 22_000, { cents: 30_000, date: "2026-11-20" }),
];
const GOALS = snapshotOf([...WEEKLY, ...GOAL_FUNDS]);
const GOALS_MEMBER = snapshotOf([...WEEKLY, ...GOAL_FUNDS], "sam");
const FUNDS = snapshotOf([...WEEKLY, GIFT, POTLUCK, SHORT_FUND]);

/** The Envelopes page with nothing open, typed or said, and handlers that do nothing; a state spreads its changes over it. */
export const UI: EnvelopesUi = {
	editing: undefined,
	form: undefined,
	current: undefined,
	editedRow: undefined,
	errors: {},
	warnings: [],
	saving: false,
	money: undefined,
	moneyErrors: {},
	moneySaving: false,
	undoable: undefined,
	confirmingClose: undefined,
	changing: undefined,
	notice: undefined,
	stale: false,
	onGoToField: () => {},
	onGoToMoneyField: () => {},
	onAdd: () => {},
	onEdit: () => {},
	onField: () => {},
	onSave: () => {},
	onCancel: () => {},
	onOpenMoney: () => {},
	onMoneyField: () => {},
	onSaveMoney: () => {},
	onCancelMoney: () => {},
	onUndoCorrection: () => {},
	onAskClose: () => {},
	onCancelClose: () => {},
	onClose: () => {},
	onReopen: () => {},
	onWeek: () => {},
	onRefresh: () => {},
};
/** `seq` 0 moves no focus, so a gallery state never takes it. */
export const FOCUS = { id: "status", seq: 0 } as const;

/**
 * The page in one state: `snapshot` is the list, `ui` what is typed and said, `layout` the compact list (a phone) or the table with
 * the form beside it (from 56rem), `viewer` who looks (both change custom and fund envelopes; the words differ a little).
 */
export function view(
	snapshot: EnvelopesSnapshot,
	ui: Partial<EnvelopesUi> = {},
	layout: "list" | "table" = "list",
	viewer: EnvelopeViewer = "admin",
): ComponentChildren {
	const words = envelopesPage(snapshot, viewer);
	// The row an open form (or money form) is on, as the page words it.
	const open = ui.editing?.kind === "edit" ? ui.editing.id : ui.money?.id;
	const editedRow = [...words.open, ...words.closed, ...words.weekly].find((r) => r.id === open);
	return (
		<EnvelopesView
			state="ready"
			message=""
			view={words}
			layout={layout}
			ui={{ ...UI, ...(editedRow === undefined ? {} : { editedRow }), ...ui }}
			focus={FOCUS}
			onRetry={() => {}}
		/>
	);
}

/** The form open on `values` for a new envelope. */
function adding(
	values: Partial<EnvelopeFormInput>,
	ui: Partial<EnvelopesUi> = {},
	layout: "list" | "table" = "list",
	viewer: EnvelopeViewer = "admin",
): ComponentChildren {
	return view(
		viewer === "admin" ? MAIN : THEIRS,
		{
			editing: { kind: "new" },
			form: { ...blankEnvelopeForm(TODAY), ...values },
			...ui,
		},
		layout,
		viewer,
	);
}

/** The form open on the envelope `id`, as `snapshot` has it. */
function editing(
	snapshot: EnvelopesSnapshot,
	id: string,
	values: Partial<EnvelopeFormInput> = {},
	ui: Partial<EnvelopesUi> = {},
	layout: "list" | "table" = "list",
	viewer: EnvelopeViewer = "admin",
): ComponentChildren {
	const current = snapshot.envelopes.find((e) => e.id === id);
	if (current === undefined) throw new RangeError(`no envelope ${id}`);
	const form = { ...formFromRecord(current), ...values };
	const checked = envelopeFormCheck({ today: snapshot.today, taken: snapshot.taken, current }, form);
	return view(
		snapshot,
		{
			editing: { kind: "edit", id },
			form,
			current,
			warnings: checked.ok ? checked.warnings : [],
			...ui,
		},
		layout,
		viewer,
	);
}

/** A fund's money form open on `id`. */
function money(id: string, kind: "deposit" | "return", values: Partial<MoneyForm["input"]> = {}): MoneyForm {
	return { id, kind, input: { ...blankFundMoneyForm(TODAY), ...values } };
}

/** A fund's goal form open on `id` (MR-320): the amount to reach and the day, both typed. */
function goalForm(id: string, values: Partial<MoneyForm["input"]> = {}): MoneyForm {
	return { id, kind: "goal", input: { amountText: "", day: "", note: "", ...values } };
}

/** A fund's correction form open on `id`: what it should have left sits in the first field. */
function correction(id: string, values: Partial<MoneyForm["input"]> = {}): MoneyForm {
	return { id, kind: "correct", input: { amountText: "90.00", day: TODAY, note: "", ...values } };
}

const GOOD = { name: "Pumpkin patch", tag: "pumpkin", end: "2026-12-20", amountText: "75" } as const;

/**
 * A state drawn in the wide layout (a table, the form beside it) is wider than a phone's screen, and the gallery shows it at any
 * width: it sits in a labelled region that scrolls sideways on its own, so the page itself never does. (The real page only draws the
 * wide layout from 56rem, so it never needs this.)
 */
const scrolled = (caption: string, shown: ComponentChildren): ComponentChildren => (
	<div class="gallery-scroll" role="region" tabIndex={0} aria-label={`${caption}, scrolls sideways`}>
		{shown}
	</div>
);

/** Every state, in the order the gallery shows them: a caption and the page in that state. */
export const envelopeEditorStates = (): readonly (readonly [string, ComponentChildren])[] =>
	// Every caption starts with the page's name, so a landmark's name (the caption, which names the sideways-scrolling region of a
	// wide state too) never repeats the Aliases or Cards states' "The list as a table (from 56rem)".
	envelopeEditorStatesRaw().map(([title, node]): readonly [string, ComponentChildren] => {
		const caption = `Envelopes page: ${title}`;
		return [caption, /\btable\b|56rem/.test(title) ? scrolled(caption, node) : node];
	});

const envelopeEditorStatesRaw = (): readonly (readonly [string, ComponentChildren])[] => [
	["The list as compact rows", view(MAIN)],
	["The list as a table (from 56rem)", view(MAIN, {}, "table")],
	[
		"The list, a Member's view: Edit and Close on the custom ones, the weekly ones locked with their reason, the Admin's private one hidden",
		view(THEIRS, {}, "list", "member"),
	],
	["The list as a table, a Member's view (from 56rem)", view(THEIRS, {}, "table", "member")],
	["The list, a Member's view, her own private envelope by name", view(HER_VIEW, {}, "list", "member")],
	[
		"No custom or fund envelopes yet, a Member's view (she can add one)",
		view(EMPTY_HERS, {}, "list", "member"),
	],
	["The add form, a Member's", adding(GOOD, {}, "list", "member")],
	[
		"The edit form, a Member changing one the Admin made (the Private box is the Admin's)",
		editing(THEIRS, "reunion", {}, {}, "list", "member"),
	],
	[
		"The edit form, a Member changing her own private envelope",
		editing(HER_VIEW, "hers", {}, {}, "list", "member"),
	],
	[
		"A Member's press on a weekly envelope, answered in words",
		view(
			THEIRS,
			{ notice: { kind: "gone", title: W.blockedTitle, lines: [WEEKLY_LOCKED] } },
			"list",
			"member",
		),
	],
	[
		"A Member's press on the Admin's private envelope, answered in words",
		view(
			THEIRS,
			{
				notice: {
					kind: "gone",
					title: W.goneTitle,
					lines: ["That envelope is already gone. The list has been read again."],
				},
			},
			"list",
			"member",
		),
	],
	["Every kind of status", view(MIXED)],
	["A weekly envelope: Close this week on each row", view(WEEK_OPEN)],
	["A weekly envelope closed for the week: its status in words and Reopen", view(WEEK_CLOSED)],
	["A weekly envelope closed for the week, as a table (from 56rem)", view(WEEK_CLOSED, {}, "table")],
	[
		"A weekly envelope closed for the week, a Member's view: the words and no button",
		view(WEEK_CLOSED, {}, "list", "member"),
	],
	[
		"Closing a weekly envelope for the week, on its way",
		view(WEEK_OPEN, {
			changing: "shopping",
			notice: { kind: "working", title: W.closingWeek, lines: [] },
		}),
	],
	[
		"A weekly envelope closed for the week, said after the press",
		view(WEEK_CLOSED, {
			notice: {
				kind: "closed",
				title: W.weekClosed("Shopping"),
				lines: [W.weekClosedBody("Dec 8, 2026")],
			},
		}),
	],
	[
		"A weekly envelope reopened, said after the press",
		view(WEEK_OPEN, {
			notice: { kind: "closed", title: W.weekReopened("Shopping"), lines: [W.weekReopenedBody] },
		}),
	],
	["No custom or fund envelopes yet", view(EMPTY)],
	["Funds: the tally, and what to settle", view(FUNDS)],
	["The add form, nothing typed yet", adding({})],
	["The add form, filled in", adding(GOOD)],
	[
		"The add form, a fund",
		adding({ ...GOOD, name: "Birthday money", tag: "birthday", kind: "fund", private: false }),
	],
	[
		"The add form, every field wrong",
		adding(
			{ name: "", tag: "gift2", start: "", end: "" },
			{
				errors: {
					name: "Enter a name.",
					tag: "Use letters only (a dash or underscore is fine), starting with a letter.",
					start: "Pick the first day.",
					end: "Pick the last day.",
					amount: "Enter an amount in dollars and cents, like 12.50.",
				},
			},
		),
	],
	[
		"The add form, a tag that is taken",
		adding(
			{ ...GOOD, tag: "reunion" },
			{ errors: { tag: '"Family reunion" already uses that tag. Pick another.' } },
		),
	],
	[
		"The add form, a save on its way",
		adding(GOOD, { saving: true, notice: { kind: "working", title: W.workingSave, lines: [] } }),
	],
	["The add form beside the table (from 56rem)", adding(GOOD, {}, "table")],
	["The edit form", editing(MAIN, "reunion")],
	["The edit form, a total under what is spent", editing(MAIN, "reunion", { amountText: "100" })],
	["The edit form, a closed envelope", editing(MAIN, "old")],
	[
		"The list, the Admin's view: a private envelope a Member made is an opaque row, no name and no button",
		view(WITH_HERS),
	],
	["The edit form, a fund", editing(FUNDS, "potluck")],
	["The edit form beside the table (from 56rem)", editing(MAIN, "reunion", {}, {}, "table")],
	["Close asking first", editing(MAIN, "reunion", {}, { confirmingClose: "reunion" })],
	["Funds with goals: ahead, on track, behind, done, no day set and the day passed", view(GOALS)],
	["Funds with goals, as the Member sees them", view(GOALS_MEMBER, {}, "list", "member")],
	["Funds with goals, as a table (from 56rem)", view(GOALS, {}, "table")],
	["A fund's goal form, none set yet", view(FUNDS, { money: goalForm("gift", {}) })],
	[
		"A fund's goal form, a past day",
		view(GOALS, {
			money: goalForm("xmas", { amountText: "600", day: "2026-12-01" }),
			moneyErrors: { day: "Pick today or a later day." },
		}),
	],
	[
		"A fund's goal form beside the table (from 56rem)",
		view(GOALS, { money: goalForm("xmas", { amountText: "600.00", day: "2026-12-20" }) }, "table"),
	],
	["A fund's add money form, nothing typed yet", view(FUNDS, { money: money("gift", "deposit") })],
	[
		"A fund's add money form, every field wrong",
		view(FUNDS, {
			money: money("gift", "deposit", { amountText: "", day: "" }),
			moneyErrors: { amount: "Enter an amount more than $0.", day: "Pick the day." },
		}),
	],
	[
		"A fund's check back form, more than the fund holds",
		view(FUNDS, {
			money: money("potluck", "return", { amountText: "500" }),
			moneyErrors: { amount: "A fund holding $90.00 can't give back more than that." },
		}),
	],
	[
		"A fund's check back form, a save on its way",
		view(FUNDS, {
			money: money("potluck", "return", { amountText: "90" }),
			moneySaving: true,
			notice: { kind: "working", title: W.workingMoney, lines: [] },
		}),
	],
	[
		"A fund's add money form beside the table (from 56rem)",
		view(FUNDS, { money: money("gift", "deposit", { amountText: "50", note: "From Grandma" }) }, "table"),
	],
	["A fund's correction form, what it shows now typed in", view(FUNDS, { money: correction("potluck") })],
	[
		"A fund's correction form, a fund that can't have that much left",
		view(FUNDS, {
			money: correction("potluck", { amountText: "500", day: "2026-13-01" }),
			moneyErrors: {
				amount:
					"The fund started with $120.00, so it can't have more than that left. Change its starting amount instead.",
				day: "Pick a real day.",
			},
		}),
	],
	[
		"A fund's correction form beside the table (from 56rem)",
		view(FUNDS, { money: correction("gift", { amountText: "-35.00", note: "Mis-typed a move" }) }, "table"),
	],
	[
		"After a correction, with its Undo",
		view(FUNDS, {
			undoable: { fundName: "Potluck fund" },
			notice: {
				kind: "saved",
				title: W.corrected("Potluck fund"),
				lines: ["The fund now has $90.00 left. Owed to checking went up by $30.00."],
			},
		}),
	],
	[
		"After adding money",
		view(FUNDS, {
			notice: { kind: "saved", title: W.deposited("Birthday gift fund"), lines: [W.depositedBody] },
		}),
	],
	[
		"After a check back",
		view(FUNDS, { notice: { kind: "saved", title: W.givenBack("Potluck fund"), lines: [W.givenBackBody] } }),
	],
	["After adding", view(MAIN, { notice: { kind: "saved", title: W.added("Pumpkin patch"), lines: [] } })],
	[
		"After saving, with a heads-up",
		view(MAIN, {
			notice: {
				kind: "saved",
				title: W.saved("Family reunion"),
				lines: [
					"$145.50 is already spent, which is more than this total. It will show as over and close by itself.",
				],
			},
		}),
	],
	[
		"After a refusal from the server",
		adding(GOOD, {
			errors: { tag: "That tag is already taken. Pick another." },
			notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
		}),
	],
	[
		"After closing",
		view(MAIN, { notice: { kind: "closed", title: W.closed("Family reunion"), lines: [W.closedBody] } }),
	],
	[
		"After reopening",
		view(MAIN, { notice: { kind: "closed", title: W.reopened("Spring picnic"), lines: [W.reopenedBody] } }),
	],
	[
		"An envelope that changed first",
		view(MAIN, {
			notice: {
				kind: "gone",
				title: W.staleDoneTitle,
				lines: ["That envelope changed since you opened it. The list has been read again."],
			},
		}),
	],
	[
		"An envelope that is already gone",
		view(MAIN, {
			notice: {
				kind: "gone",
				title: W.goneTitle,
				lines: ["That envelope is already gone. The list has been read again."],
			},
		}),
	],
	[
		"An envelope that can't be changed, not for you to change",
		view(MAIN, {
			notice: {
				kind: "gone",
				title: W.blockedTitle,
				lines: [WEEKLY_LOCKED],
			},
		}),
	],
	[
		"A call that failed",
		view(MAIN, { notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] } }),
	],
	["The list may be out of date", view(MAIN, { stale: true })],
	[
		"Loading",
		<EnvelopesView state="loading" message="" view={undefined} ui={UI} focus={FOCUS} onRetry={() => {}} />,
	],
	[
		"An error",
		<EnvelopesView
			state="error"
			message={W.unreadable}
			view={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
];
