/**
 * The Insights widgets on the mock data source (the public demo and every test): the Addams household's spending history
 * (`@home-budget/mocks`) summed by core's `buildInsights`, for the person using the page. The same pure function the Worker
 * runs, so the demo shows the real words and numbers, with no model and no network.
 */

import { buildInsights, dateInZone, type InsightsView } from "@home-budget/core";
import { insightsInput, type InsightsScenario } from "@home-budget/mocks";
import type { Role } from "./data-source.ts";

/** Who is looking and when, for the mock dashboard Insights. */
export interface MockInsightsParts {
	/** Who is using the page: Gomez (admin) or Morticia (member). */
	readonly role: Role;
	/** The mock's moment (the demo's Thursday, or what `?now=` named). */
	readonly now: Date;
	/** The household's time zone. */
	readonly timeZone: string;
	/** How much history there is; none is the usual four months. */
	readonly start?: InsightsScenario | undefined;
	/** The mock's own failure switch (`?mock=error` rejects everything, `?mock=loading` never answers). */
	readonly fail: () => Promise<never> | undefined;
}

/** The Insights call of the mock data source. */
export interface MockInsights {
	getInsights(months?: number): Promise<InsightsView>;
}

/** Builds the mock Insights from the Addams spending history. */
export function createMockInsights(parts: MockInsightsParts): MockInsights {
	return {
		getInsights: (months?: number) => {
			const failed = parts.fail();
			if (failed !== undefined) return failed;
			const today = dateInZone(parts.now, parts.timeZone);
			const input = insightsInput(
				today,
				parts.start ?? "history",
				parts.role === "admin" ? "gomez" : "morticia",
			);
			return Promise.resolve(
				buildInsights(input, { now: parts.now, ...(months === undefined ? {} : { months }) }),
			);
		},
	};
}
