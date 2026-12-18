/**
 * What the Sale events section reads for the Addams household (MR-440 to MR-443): four made-up sale events around the demo day
 * (Dec 3, 2026) and the tagged lines that draw them down. One is closed with money left over, one is on now with room, one is on now
 * and over its budget, one is coming. Every name and figure here is made up. Each call builds a fresh copy.
 */

import {
	parseIsoDate,
	pickerTagOf,
	saleEventsView,
	type SaleEvent,
	type SaleEventContext,
	type SaleEventEntry,
	type SaleEventsView,
} from "@home-budget/core";
import { demoToday } from "./addams.ts";
import { definedTagRecords, tagWords } from "./tags.ts";

/** The states the section shows: the usual list, or nothing yet. */
export type SaleEventsScenario = "list" | "empty";

const d = parseIsoDate;

export function saleEventRecords(): SaleEvent[] {
	return [
		{
			id: "sale-1",
			name: "Black Friday",
			tag: "black-friday",
			start: d("2026-11-26"),
			end: d("2026-11-30"),
			budgetCents: 40000,
		},
		{
			id: "sale-2",
			name: "Cyber Week",
			tag: "cyber-week",
			start: d("2026-12-01"),
			end: d("2026-12-07"),
			budgetCents: 15000,
		},
		{
			id: "sale-3",
			name: "Cobweb Clearance",
			tag: "cobweb-clearance",
			start: d("2026-11-29"),
			end: d("2026-12-04"),
			budgetCents: 5000,
		},
		{
			id: "sale-4",
			name: "Gnome Garden Sale",
			tag: "gnome-sale",
			start: d("2026-12-05"),
			end: d("2026-12-08"),
			budgetCents: 8000,
		},
	];
}

/** The lines the events read (the viewer may read all of them here). */
export function saleEventEntries(): SaleEventEntry[] {
	const line = (date: string, amountCents: number, note: string): SaleEventEntry => ({
		date: d(date),
		amountCents,
		note,
		hidden: false,
	});
	return [
		line("2026-11-27", -12500, "Hemlock & Co. toaster #black-friday"),
		line("2026-11-28", -9800, "Moonlit Market lamp #black-friday"),
		line("2026-11-30", -4500, "Cobweb Subscription Box #black-friday"),
		line("2026-12-01", -4500, "Witch Hazel Apothecary candles #cyber-week"),
		line("2026-12-02", -3000, "Moonlit Market scarf #cyber-week"),
		line("2026-11-30", -2500, "Cauldron & Co. pans #cobweb-clearance"),
		line("2026-12-02", -4000, "Cauldron & Co. kettle #cobweb-clearance"),
		line("2026-12-01", 0, "Not tagged"),
	];
}

/** What the admin's form checks against. */
export function saleEventContext(): SaleEventContext {
	return { events: saleEventRecords(), words: tagWords(), defined: definedTagRecords().map(pickerTagOf) };
}

/** The section's view in a state, for a role. */
export function saleEventsPageView(scenario: SaleEventsScenario, isAdmin: boolean): SaleEventsView {
	return saleEventsView({
		today: demoToday,
		isAdmin,
		events: scenario === "empty" ? [] : saleEventRecords(),
		entries: saleEventEntries(),
	});
}
