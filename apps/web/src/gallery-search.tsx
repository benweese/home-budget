/**
 * Search the Ledger (MR-196 to MR-199) for `/gallery`: each state is the pure `LedgerSearchView` on made-up matches (not the demo
 * household's: the real build must not carry it), with what is typed and shown set by hand. Also what the component tests draw.
 */

import {
	EMPTY_FIND_FORM,
	parseIsoDate,
	partsText,
	type FindChoices,
	type FoundDay,
	type FoundLine,
	type LedgerFound,
	type MoneyPart,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import {
	LedgerSearchView,
	type SearchActions,
	type SearchUi,
} from "./pages/ledger/search/LedgerSearchView.tsx";

/** The made-up envelopes and owners the Search form offers in these states. */
export const SEARCH_CHOICES: FindChoices = {
	envelopes: [
		{ value: "", label: "Any envelope" },
		{ value: "none", label: "No envelope" },
		{ value: "env-groceries", label: "Groceries" },
		{ value: "env-gifts", label: "Gifts" },
		{ value: "env-trip", label: "Beach trip (closed)" },
	],
	owners: [
		{ value: "", label: "Anyone" },
		{ value: "household", label: "The household" },
		{ value: "p-one", label: "Pugsley" },
		{ value: "p-two", label: "Wednesday" },
	],
};

const line = (
	id: string,
	date: string,
	name: string,
	cents: number,
	statusWord: string,
	envelope: string,
	extra: Partial<FoundLine> = {},
): FoundLine => ({
	id,
	date: parseIsoDate(date),
	name,
	withheld: false,
	amountCents: cents,
	status: statusWord === "Posted" ? "posted" : "charged",
	statusWord,
	envelope,
	recurring: false,
	...extra,
});

const WEDNESDAY = { id: "p-two", name: "Wednesday", avatar: null } as const;
const PUGSLEY = { id: "p-one", name: "Pugsley", avatar: "badge-3" } as const;

/** Three days, six lines: money out and in, an owner with an avatar and one with initials, a private line and a recurring one. */
export const SEARCH_DAYS: readonly FoundDay[] = [
	{
		date: parseIsoDate("2026-12-03"),
		dayText: "Thu, Dec 3, 2026",
		lines: [
			line("s-1", "2026-12-03", "Cake for the bake sale #bfund", -4_218, "Charged", "Gifts", {
				owner: PUGSLEY,
			}),
			line("s-2", "2026-12-03", "Private transaction", -6_500, "Posted", "Groceries", {
				withheld: true,
				owner: WEDNESDAY,
			}),
		],
	},
	{
		date: parseIsoDate("2026-12-02"),
		dayText: "Wed, Dec 2, 2026",
		lines: [
			line("s-3", "2026-12-02", "Paycheck", 310_000, "Posted", "No envelope"),
			line(
				"s-4",
				"2026-12-02",
				"Electric bill with a very long name that has to wrap on a small phone",
				-21_350,
				"Pending",
				"No envelope",
				{
					recurring: true,
				},
			),
		],
	},
	{
		date: parseIsoDate("2025-11-20"),
		dayText: "Thu, Nov 20, 2025",
		lines: [
			line("s-5", "2025-11-20", "Wrapping paper #xmas", -1_375, "Posted", "Gifts", { owner: PUGSLEY }),
			line("s-6", "2025-11-20", "Refund for the party hats #xmas", 1_500, "Posted", "No envelope"),
		],
	},
];

const parts = (count: number, out: number, inn: number): readonly MoneyPart[] => [
	`${String(count)} matches`,
	", ",
	{ cents: out, plain: true },
	" out, ",
	{ cents: inn, plain: true },
	" in",
];

const foundOf = (days: readonly FoundDay[], count: number, out: number, inn: number): LedgerFound => {
	const countParts = count === 0 ? (["No matches"] as const) : parts(count, out, inn);
	return {
		count,
		outCents: out,
		inCents: inn,
		days,
		shown: days.reduce((n, d) => n + d.lines.length, 0),
		countParts,
		countText: partsText(countParts),
	};
};

/** Six lines, all of the matches: $329.58 out, $3,115.00 in. */
export const SEARCH_FOUND = foundOf(SEARCH_DAYS, 6, 33_443, 311_500);

const noop = (): void => {};
/** Search handlers that do nothing, for drawing a state (the component tests use them too). */
export const SEARCH_NO_ACTIONS: SearchActions = {
	setField: noop,
	setMoreOpen: noop,
	search: noop,
	retry: noop,
	more: noop,
	clear: noop,
};

/** Search before anything has been searched; other states spread their changes over it. */
export const SEARCH_BASE: SearchUi = {
	choices: SEARCH_CHOICES,
	form: EMPTY_FIND_FORM,
	errors: {},
	moreOpen: false,
	state: { kind: "idle" },
	days: [],
	found: undefined,
	hasMore: false,
	shown: 0,
	loadingMore: false,
	narrowed: false,
	focus: { id: "find", seq: 0 },
};

/** The results of a search for "paper" or whatever: six lines, none more to show. */
export const SEARCH_READY: SearchUi = {
	...SEARCH_BASE,
	form: { ...EMPTY_FIND_FORM, text: "a" },
	state: { kind: "ready" },
	days: SEARCH_DAYS,
	found: SEARCH_FOUND,
	shown: 6,
	narrowed: true,
};

const view = (ui: SearchUi): ComponentChildren => <LedgerSearchView ui={ui} actions={SEARCH_NO_ACTIONS} />;

const FILLED = {
	...EMPTY_FIND_FORM,
	text: "gift",
	from: "2025-11-01",
	to: "2026-12-31",
	min: "5",
	max: "250.00",
	direction: "out",
	envelope: "env-gifts",
	owner: "p-one",
	status: "posted",
	tag: "xmas",
	recurring: false,
} as const;

/** Every state, with a caption (the gallery's `State` wraps each). */
export function searchStates(): readonly (readonly [string, ComponentChildren])[] {
	const more = foundOf(SEARCH_DAYS, 140, 1_230_450, 3_115_000);
	return [
		["Search: nothing searched yet", view(SEARCH_BASE)],
		[
			"Search: searching",
			view({ ...SEARCH_BASE, state: { kind: "loading" }, form: { ...EMPTY_FIND_FORM, text: "paper" } }),
		],
		[
			"Search: couldn't search",
			view({
				...SEARCH_BASE,
				state: { kind: "error", message: "Can't reach the server right now." },
				form: { ...EMPTY_FIND_FORM, text: "paper" },
			}),
		],
		["Search: matches, by day", view(SEARCH_READY)],
		["Search: more matches to show", view({ ...SEARCH_READY, found: more, hasMore: true })],
		["Search: loading more", view({ ...SEARCH_READY, found: more, hasMore: true, loadingMore: true })],
		[
			"Search: couldn't load more",
			view({
				...SEARCH_READY,
				found: more,
				hasMore: true,
				moreError: "Couldn't load more. Try again.",
			}),
		],
		[
			"Search: no match",
			view({
				...SEARCH_READY,
				form: { ...EMPTY_FIND_FORM, text: "zebra" },
				days: [],
				found: foundOf([], 0, 0, 0),
				shown: 0,
			}),
		],
		[
			"Search: no transactions at all",
			view({
				...SEARCH_READY,
				form: EMPTY_FIND_FORM,
				days: [],
				found: foundOf([], 0, 0, 0),
				shown: 0,
				narrowed: false,
			}),
		],
		["Search: more filters, every field filled in", view({ ...SEARCH_READY, form: FILLED, moreOpen: true })],
		[
			"Search: one mistake in the form",
			view({
				...SEARCH_BASE,
				form: { ...EMPTY_FIND_FORM, text: "paper", min: "twelve" },
				moreOpen: true,
				errors: { min: "Enter an amount in dollars and cents, like 12.50." },
			}),
		],
		[
			"Search: two mistakes, with the summary",
			view({
				...SEARCH_BASE,
				form: { ...EMPTY_FIND_FORM, from: "2026-12-01", to: "2026-11-01", min: "9", max: "8.99" },
				moreOpen: true,
				errors: {
					to: "The last day can't be before the first day.",
					max: "The largest amount can't be less than the smallest.",
				},
			}),
		],
	];
}
