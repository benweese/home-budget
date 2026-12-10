/**
 * The Addams household's inputs for the rolling forecast, built from the mock data: recurring items with ids, the
 * entries as the forecast reads them (with the schedule occurrences they stand for), the set-aside setting and the
 * bank balance. `forecastInput` is what the golden series in `test/forecast-golden.ts` was made from.
 */

import {
	parseIsoDate,
	type ForecastEntry,
	type ForecastInput,
	type ForecastRecurring,
	type SetAsideAmount,
} from "@home-budget/core";
import { demoToday, entries, envelopes, moves, recurring, settings } from "./addams.ts";

const d = parseIsoDate;

/**
 * The bank's posted checking balance at the end of the demo's today (made up). Uncle Fester's gift fund sits in savings, so none
 * of it is in this balance and the forecast holds none of it back (MR-135).
 */
export const openingBalanceCents = 587_400;

const slug = (name: string): string =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");

/** The recurring items with an id each; the mortgage set-aside takes its amount from the setting. */
export const forecastRecurring: readonly ForecastRecurring[] = recurring.map((item) => ({
	id: slug(item.name),
	name: item.name,
	amountCents: item.amountCents,
	schedule: item.schedule,
	...(item.paycheck ? { paycheck: item.paycheck } : {}),
	kind: item.kind,
	...(item.name === "Mortgage set-aside" ? { setAside: true } : {}),
}));

/** The set-aside setting: the household's amount, raised from the new year. */
export const forecastSetAside: readonly SetAsideAmount[] = [
	{ from: d("2026-01-01"), cents: settings.setAsideCents },
	{ from: d("2027-01-01"), cents: 75_000 },
];

/** The scheduled date each linked mock entry stands for. */
const standsFor: Readonly<Record<string, string>> = {
	"Gomez's dividends": "2026-12-04",
	"Thing's manicure": "2026-12-05",
};

/** The mock entries as the forecast reads them, plus December 4th's set-aside (a planned pot entry). */
export const forecastEntries: readonly ForecastEntry[] = [
	...entries.map((entry, i): ForecastEntry => {
		const scheduled = standsFor[entry.note];
		return {
			id: `entry-${String(i + 1)}`,
			date: entry.date,
			amountCents: entry.amountCents,
			status: entry.status,
			note: entry.note,
			parts: entry.parts,
			...(scheduled ? { recurring: { itemId: slug(entry.note), scheduled: d(scheduled) } } : {}),
		};
	}),
	{
		id: "entry-set-aside",
		date: d("2026-12-04"),
		amountCents: -settings.setAsideCents,
		status: "planned",
		note: "Mortgage set-aside",
		parts: [],
		recurring: { itemId: "mortgage-set-aside", scheduled: d("2026-12-04") },
		mortgage: "set-aside",
	},
];

export const forecastInput: ForecastInput = {
	today: demoToday,
	openingCents: openingBalanceCents,
	entries: forecastEntries,
	recurring: forecastRecurring,
	envelopes,
	moves,
	setAside: forecastSetAside,
};
