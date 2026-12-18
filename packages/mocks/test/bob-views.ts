/** The Insights and flags views the Addams household's two people are sent, as Bob's tools read them (the demo's Thursday). */

import {
	buildInsights,
	computeFlags,
	flagsFor,
	parseIsoDate,
	type BobViewed,
	type FlagsView,
	type InsightsView,
} from "@home-budget/core";
import { demoNow, flagsInput, insightsInput, type InsightsScenario } from "../src/index.ts";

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
