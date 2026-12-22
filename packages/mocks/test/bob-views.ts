/** The Insights and flags views the Addams household's two people are sent, as Bob's tools read them (the demo's Thursday). */

import {
	buildInsights,
	computeFlags,
	flagsFor,
	parseIsoDate,
	type BobViewed,
	type FlagsView,
	type InsightsView,
	type TaxesPage,
	taxesPage,
} from "@home-budget/core";
import {
	demoNow,
	flagsInput,
	insightsInput,
	taxesSnapshot,
	type InsightsScenario,
	type TaxesScenario,
} from "../src/index.ts";

type Who = "gomez" | "morticia";

export const insightsView = (
	who: Who,
	scenario: InsightsScenario = "history",
	day = "2026-12-03",
	now = demoNow,
): InsightsView => buildInsights(insightsInput(parseIsoDate(day), scenario, who), { now });

export const insightsOf = (who: Who, scenario?: InsightsScenario): BobViewed<InsightsView> => ({
	viewerId: who,
	view: insightsView(who, scenario),
});

export const flagsView = (who: string, dismissed: ReadonlySet<string> = new Set()): FlagsView =>
	flagsFor(computeFlags(flagsInput()), {
		viewerIsAdmin: who === "gomez",
		viewerId: who,
		dismissed,
		now: demoNow,
		timeZone: "America/New_York",
	});

export const flagsOf = (who: string): BobViewed<FlagsView> => ({ viewerId: who, view: flagsView(who) });

/** The Taxes page as the Worker hands it to Bob for one person: built from the whole snapshot, the worksheet dropped (no box value reaches Bob). */
export const taxesOf = (
	who: Who,
	scenario: TaxesScenario = "list",
	today = "2026-12-03",
): BobViewed<TaxesPage> => ({
	viewerId: who,
	view: {
		...taxesPage(taxesSnapshot(scenario), who === "gomez" ? "admin" : "member", parseIsoDate(today)),
		worksheet: null,
	},
});
