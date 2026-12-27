/**
 * The Insights widgets' states for `/gallery` (MR-230): each is the pure `InsightsWidgetView` drawn from core's `buildInsights` on a
 * made-up household (a sample, nothing here is real data, and none of it is the mock household). The view is one read for all five
 * widgets, so the states are the read's states (loading, error, not enough history, figures) times the widgets.
 */

import {
	addDays,
	addMonths,
	buildInsights,
	monthOf,
	monthStart,
	parseIsoDate,
	type Envelope,
	type ForecastEntry,
	type InsightsInput,
	type InsightsView,
	type IsoDate,
	type LedgerEntryFacts,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { InsightsState } from "./pages/dashboard/dashboard-controller.ts";
import { InsightsWidgetView, type InsightsWidgetId } from "./pages/dashboard/insights-widgets.tsx";

/** Thu Dec 3 2026, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");
const TODAY = parseIsoDate("2026-12-03");

const budget = (id: string, name: string, createdBy: string, isPrivate = false): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: parseIsoDate("2026-01-01"), cents: 20_000 }] },
	private: isPrivate,
	createdBy,
	builtIn: !isPrivate,
});

/** Sample 1 is the one looking; "Hidden" belongs to someone else, so its name is withheld. */
const ENVELOPES: readonly Envelope[] = [
	budget("groceries", "Groceries", "sample-1"),
	budget("dining", "Eating out", "sample-1"),
	budget("home", "Home", "sample-1"),
	{ ...budget("private-1", "Private", "sample-b", true), tag: "private-1" },
];

interface Buy {
	readonly back: number;
	readonly cents: number;
	readonly note: string;
	readonly envelopeId: string;
}

/** Days back from today, so every month has the same shape whatever today is. */
const BUYS: readonly Buy[] = [
	...[3, 10, 17, 24, 31, 38, 45, 52, 59, 66, 73, 80, 87, 94, 101, 108].map((back, i): Buy => ({
		back,
		cents: 8_000 + ((i * 1_370) % 4_000),
		note: i % 5 === 4 ? "Fresh Stall" : "Corner Market",
		envelopeId: "groceries",
	})),
	...[1, 6, 13, 20, 29, 41, 55, 70, 90].map((back, i): Buy => ({
		back,
		cents: 2_100 + ((i * 710) % 1_900),
		note: "Sample Diner",
		envelopeId: "dining",
	})),
	...[5, 33, 62, 96].map((back, i): Buy => ({
		back,
		cents: 4_500 + i * 1_900,
		note: "Hardware Hut",
		envelopeId: "home",
	})),
	{ back: 8, cents: 6_400, note: "Gift shop", envelopeId: "private-1" },
	{ back: 50, cents: 3_300, note: "Gift shop", envelopeId: "private-1" },
];

function inputFor(first: IsoDate, entriesFrom: IsoDate, withSpending: boolean): InsightsInput {
	const facts: LedgerEntryFacts[] = [];
	const entries: ForecastEntry[] = withSpending
		? BUYS.map((buy, i): ForecastEntry => ({
				id: `gallery-${String(i + 1).padStart(2, "0")}`,
				date: addDays(TODAY, -buy.back),
				amountCents: -buy.cents,
				status: "posted",
				note: buy.note,
				parts: [{ envelopeId: buy.envelopeId, cents: buy.cents }],
			})).filter((entry) => entry.date >= entriesFrom)
		: [];
	return {
		viewerId: "sample-1",
		timeZone: "America/New_York",
		envelopes: ENVELOPES,
		entries,
		entryFacts: facts,
		aliases: [],
		movements: [],
		words: {
			virtualCard: { start: "VCX", marker: "VCARDCO" },
			debitLeads: ["Purchase authorized on"],
			cardWord: "Card",
			placeCodes: ["NJ"],
			transferWords: ["transfer"],
		},
		historyStart: first,
	};
}

const thisMonth = monthStart(monthOf(TODAY));
const lastMonth = monthStart(addMonths(monthOf(TODAY), -1));
const firstOfAll = monthStart(addMonths(monthOf(TODAY), -3));

const build = (input: InsightsInput): InsightsView => buildInsights(input, { now: NOW });

/** Four months of spending. */
export const GALLERY_INSIGHTS: InsightsView = build(inputFor(firstOfAll, firstOfAll, true));
/** Only this month so far. */
const ONE_MONTH: InsightsView = build(inputFor(thisMonth, thisMonth, true));
/** A first month that began part-way through. */
const PARTIAL: InsightsView = build(inputFor(addDays(lastMonth, 17), addDays(lastMonth, 17), true));
/** Nothing spent in the months looked at. */
const NOTHING: InsightsView = build(inputFor(thisMonth, thisMonth, false));

const ready = (view: InsightsView): InsightsState => ({ kind: "ready", view });
const LOADING: InsightsState = { kind: "loading" };
const FAILED: InsightsState = {
	kind: "error",
	message: "Can't load the insights right now. Check the connection and try again.",
};

const IDS: readonly InsightsWidgetId[] = [
	"insights-highlights",
	"insights-month",
	"insights-envelopes",
	"insights-stores",
	"insights-trend",
	"insights-tags",
];
const NAMES: Readonly<Record<InsightsWidgetId, string>> = {
	"insights-highlights": "Highlights",
	"insights-month": "This month vs last month",
	"insights-envelopes": "Spend by envelope",
	"insights-stores": "Top stores",
	"insights-trend": "Last few months",
	"insights-tags": "Tag totals",
};

/** A card in a box that is a size container, like a dashboard cell. */
function card(id: InsightsWidgetId, state: InsightsState, months?: number): ComponentChildren {
	return (
		<div class="dash-w">
			<InsightsWidgetView
				id={id}
				state={state}
				onRetry={() => undefined}
				{...(months === undefined ? {} : { months })}
			/>
		</div>
	);
}

/** Each Insights widget loading, failed, short of history and with figures, plus part-way histories and the months setting. */
export function insightsStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const out: { title: string; node: ComponentChildren }[] = [];
	const add = (id: InsightsWidgetId, what: string, state: InsightsState): void => {
		out.push({ title: `${NAMES[id]}: ${what}`, node: card(id, state) });
	};
	for (const id of IDS) {
		add(id, "four months of figures", ready(GALLERY_INSIGHTS));
		add(id, "loading", LOADING);
		add(id, "couldn't load (Try again)", FAILED);
		add(id, "not enough history yet", ready(NOTHING));
	}
	add("insights-highlights", "only this month on record", ready(ONE_MONTH));
	add("insights-month", "only this month on record", ready(ONE_MONTH));
	add("insights-month", "last month's history began part-way", ready(PARTIAL));
	add("insights-trend", "only this month on record", ready(ONE_MONTH));
	// The months setting (3 is a phone's usual, 12 asks for more than the four months on record).
	const trend = (what: string, state: InsightsState, months: number): void => {
		out.push({ title: `${NAMES["insights-trend"]}: ${what}`, node: card("insights-trend", state, months) });
	};
	trend("set to 3 months", ready(GALLERY_INSIGHTS), 3);
	trend("set to 12 months, only four on record (says so)", ready(GALLERY_INSIGHTS), 12);
	trend("set to 3 months, only this month on record", ready(ONE_MONTH), 3);
	return out;
}
