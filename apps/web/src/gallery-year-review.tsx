/**
 * The Year in review page's states for `/gallery`: the pure `YearReviewView` drawn from core's `buildYearReview` on a made-up
 * household (a sample: nothing here is real data, and none of it is the mock household, so the app's bundle never carries it),
 * in each way the page can look: loading, an error with Try again, a full year, a history that began part-way, the hours a week
 * not set, one month on record, no history yet and a past year.
 */

import {
	addDays,
	buildYearReview,
	parseIsoDate,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type IsoDate,
	type LedgerEntryFacts,
	type YearReviewInput,
	type YearReviewView,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { LoadState } from "./pages/year-review/year-review-controller.ts";
import { YearReviewView as Page } from "./pages/year-review/YearReviewPage.tsx";
import type { YearReviewState } from "./pages/dashboard/dashboard-controller.ts";
import { YearReviewCardView } from "./pages/dashboard/year-review-widget.tsx";

/** Thu Dec 3 2026, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");
const TODAY = parseIsoDate("2026-12-03");

const weekly = (id: string, name: string, cents: number, isPrivate = false): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: parseIsoDate("2025-01-01"), cents }] },
	private: isPrivate,
	createdBy: isPrivate ? "sample-b" : "sample-1",
	builtIn: !isPrivate,
});

/** Sample 1 is the one looking; the private one belongs to someone else, so its name is withheld. */
const ENVELOPES: readonly Envelope[] = [
	weekly("groceries", "Groceries", 9_000),
	weekly("dining", "Eating out", 4_000),
	weekly("home", "Home", 5_000),
	{ ...weekly("private-1", "Private", 3_000, true), tag: "private-1" },
	{
		id: "trip",
		name: "Spring trip",
		tag: "trip",
		kind: "fund",
		cadence: {
			kind: "custom",
			start: parseIsoDate("2026-02-01"),
			end: parseIsoDate("2027-03-31"),
			cents: 60_000,
		},
		private: false,
		createdBy: "sample-1",
		builtIn: false,
	},
];

const RECURRING: readonly ForecastRecurring[] = [
	{
		id: "pay-1",
		name: "Sample paycheck",
		amountCents: 190_000,
		kind: "income",
		paycheck: "paycheck",
		schedule: { unit: "week", every: 2, weekday: 5, start: parseIsoDate("2025-01-03"), shift: "before" },
	},
	{
		id: "sub-1",
		name: "Sample streaming",
		amountCents: -1_599,
		kind: "subscription",
		schedule: { unit: "month", every: 1, day: 12, start: parseIsoDate("2025-01-01"), shift: "none" },
	},
	{
		id: "sub-2",
		name: "Sample news",
		amountCents: -899,
		kind: "subscription",
		schedule: { unit: "month", every: 1, day: 3, start: parseIsoDate("2025-01-01"), shift: "none" },
	},
];

interface Built {
	readonly entries: ForecastEntry[];
	readonly facts: LedgerEntryFacts[];
}

/** A history from `first` to today, built from day counts back from it so every month keeps its shape. */
function history(first: IsoDate): Built {
	const entries: ForecastEntry[] = [];
	const facts: LedgerEntryFacts[] = [];
	let n = 0;
	const reach = daysFromTo(first, TODAY);
	const add = (
		back: number,
		cents: number,
		note: string,
		parts: readonly (readonly [string, number])[],
		extra: Partial<ForecastEntry> = {},
	): void => {
		if (back < 0 || back > reach) return;
		n += 1;
		entries.push({
			id: `gallery-${String(n).padStart(4, "0")}`,
			date: addDays(TODAY, -back),
			amountCents: cents,
			status: "posted",
			note,
			parts: parts.map(([envelopeId, share]) => ({ envelopeId, cents: share })),
			...extra,
		});
	};
	for (let back = reach; back >= 0; back--) {
		if (back % 3 === 1) {
			const cents = 7_200 + ((back * 37) % 17) * 100 + (back % 28 < 7 ? 6_000 : 0);
			add(back, -cents, "Corner Market", [["groceries", cents]]);
		}
		if (back % 5 === 2) {
			const cents = 1_100 + ((back * 13) % 9) * 100;
			add(back, -cents, "Sample Diner", [["dining", cents]]);
		}
		if (back % 9 === 4) {
			const cents = 3_100 + ((back * 7) % 12) * 200;
			add(back, -cents, "Hardware Hut", [["home", cents]]);
		}
		if (back % 17 === 6) add(back, -5_400, "Gift shop", [["private-1", 5_400]]);
		if (back % 19 === 8) add(back, -7_700, "Trip outfitters", [["trip", 7_700]]);
		if (back % 14 === 0) {
			add(back, 190_000, "Sample paycheck", [], {
				recurring: { itemId: "pay-1", scheduled: addDays(TODAY, -back) },
			});
		}
		if (back % 30 === 12)
			add(back, -1_599, "Sample streaming", [], {
				recurring: { itemId: "sub-1", scheduled: addDays(TODAY, -back) },
			});
		if (back % 30 === 3)
			add(back, -899, "Sample news", [], {
				recurring: { itemId: "sub-2", scheduled: addDays(TODAY, -back) },
			});
	}
	return { entries, facts };
}

/** Whole days from `a` to `b` (both IsoDates). */
function daysFromTo(a: IsoDate, b: IsoDate): number {
	return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

const WORDS = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
} as const;

function inputFor(first: IsoDate, withSpending: boolean, hours: number | undefined): YearReviewInput {
	const built = withSpending ? history(first) : { entries: [], facts: [] };
	return {
		viewerId: "sample-1",
		timeZone: "America/New_York",
		envelopes: ENVELOPES,
		entries: built.entries,
		entryFacts: built.facts,
		aliases: [],
		movements: [],
		words: WORDS,
		historyStart: first,
		recurring: RECURRING,
		...(hours === undefined ? {} : { hoursPerWeek: hours }),
		balances: { checkingCents: 410_000, heldBackCents: 62_000 },
	};
}

const build = (input: YearReviewInput, year?: number): YearReviewView =>
	buildYearReview(input, { now: NOW, ...(year === undefined ? {} : { year }) });

const FIRST_OF_ALL = parseIsoDate("2025-09-01");
const PART_WAY = parseIsoDate("2026-08-19");
const THIS_MONTH = parseIsoDate("2026-12-01");

const ready = (view: YearReviewView): LoadState => ({ kind: "ready", view });
const YEARS = [2026, 2025] as const;

function page(state: LoadState, selected: number | undefined, years: readonly number[]): ComponentChildren {
	return (
		<Page
			state={state}
			years={years}
			selected={selected}
			status=""
			onYear={() => undefined}
			onRetry={() => undefined}
		/>
	);
}

/** A full year with the hours set: what the dashboard card and the gallery's dashboard read. */
let galleryYearReview: YearReviewView | undefined;

/** Built when first asked for, not when the gallery loads: every gallery page imports this file, and few of them draw the card. */
export function galleryYearReviewView(): YearReviewView {
	galleryYearReview ??= build(inputFor(FIRST_OF_ALL, true, 40));
	return galleryYearReview;
}

const cardReady = (view: YearReviewView): YearReviewState => ({ kind: "ready", view });

/** The dashboard card in a box that is a size container, like a dashboard cell. */
function card(state: YearReviewState): ComponentChildren {
	return (
		<div class="dash-w">
			<YearReviewCardView state={state} onRetry={() => undefined} />
		</div>
	);
}

function cardStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const states: readonly (readonly [string, YearReviewState])[] = [
		["figures (the total, the hours it cost, the runway)", cardReady(galleryYearReviewView())],
		["a history that began part-way (since when)", cardReady(build(inputFor(PART_WAY, true, 40)))],
		["the hours a week not set (no hours line)", cardReady(build(inputFor(FIRST_OF_ALL, true, undefined)))],
		["not enough history yet", cardReady(build(inputFor(THIS_MONTH, false, 40)))],
		["loading", { kind: "loading" }],
		[
			"couldn't load (Try again)",
			{
				kind: "error",
				message: "Can't load the year in review right now. Check the connection and try again.",
			},
		],
	];
	return states.map(([what, state]) => ({ title: `Dashboard card: ${what}`, node: card(state) }));
}

/** Every `/gallery` state of the Year in review page (loading, failed, full and short histories, a past year) and of its dashboard card. */
export function yearReviewStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	return [
		{ title: "Loading", node: page({ kind: "loading" }, undefined, []) },
		{
			title: "Couldn't load (Try again)",
			node: page({ kind: "error", message: "Can't reach the server right now." }, undefined, []),
		},
		{ title: "Loading another year (the picker stays)", node: page({ kind: "loading" }, 2025, YEARS) },
		{
			title: "A full year: all seven insights with figures",
			node: page(ready(build(inputFor(FIRST_OF_ALL, true, 40))), 2026, YEARS),
		},
		{
			title: "A history that began part-way through the year",
			node: page(ready(build(inputFor(PART_WAY, true, 40))), 2026, [2026]),
		},
		{
			title: "The hours a week not set (the true hourly cost needs a setting)",
			node: page(ready(build(inputFor(FIRST_OF_ALL, true, undefined))), 2026, YEARS),
		},
		{
			title: "One month on record (most insights need more history)",
			node: page(ready(build(inputFor(THIS_MONTH, true, 40))), 2026, [2026]),
		},
		{ title: "No history yet", node: page(ready(build(inputFor(THIS_MONTH, false, 40))), 2026, [2026]) },
		{
			title: "A past year (2025, whole and from September)",
			node: page(ready(build(inputFor(FIRST_OF_ALL, true, 40), 2025)), 2025, YEARS),
		},
		...cardStates(),
	];
}
