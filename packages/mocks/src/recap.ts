/**
 * What the monthly recap reads for the Addams household on `today`, for Gomez (the admin) or Morticia (the member): the Insights
 * history (every merchant, name and amount is made up), who each purchase belongs to, and the household's people. Each viewer
 * gets the other's private things masked the way the Worker masks them.
 */

import {
	addMonths,
	monthOf,
	monthStart,
	PRIVATE_DESCRIPTION,
	type IsoDate,
	type RecapInput,
} from "@home-budget/core";
import { people } from "./addams.ts";
import { insightsInput } from "./insights.ts";

/**
 * How much history the recap has: `full` reaches back eight months (an average of six), `short` is the four months of the Insights
 * history (last month has two to be set against), `thin` began part-way through last month (nothing to set it against), `one-month`
 * only this month and `empty` nothing.
 */
export type RecapScenario = "full" | "short" | "thin" | "one-month" | "empty";

/** Whose each made-up purchase is, by the words of its note: a store that is one person's, else the household's. */
const OWNER_BY_WORDS: readonly (readonly [(note: string) => boolean, string])[] = [
	[(note) => /Model Rail|Check back/.test(note), "gomez"],
	[(note) => /Hemlock|Cellar Market|florist|Hush Hush|manicure/.test(note), "morticia"],
	[(note) => note.includes("Graveside"), "morticia"],
	// Only Morticia ticks purchases Private in the mock history, so a note Gomez cannot read is hers.
	[(note) => note.includes(PRIVATE_DESCRIPTION), "morticia"],
];

/** The owner of a made-up purchase: a person's by its store, else the household. */
export const recapOwnerOf = (note: string): string =>
	OWNER_BY_WORDS.find(([matches]) => matches(note))?.[1] ?? "household";

export function recapInput(
	today: IsoDate,
	scenario: RecapScenario = "full",
	viewerId: "gomez" | "morticia" = "gomez",
): RecapInput {
	const first = scenario === "full" ? monthStart(addMonths(monthOf(today), -8)) : undefined;
	const base = insightsInput(
		today,
		scenario === "thin"
			? "partial"
			: scenario === "one-month"
				? "one-month"
				: scenario === "empty"
					? "empty"
					: "history",
		viewerId,
		first,
	);
	return {
		...base,
		// What a viewer may not read keeps its owner (the amount is counted under them), as the Worker's rows do.
		entryOwners: Object.fromEntries(base.entries.map((entry) => [entry.id, recapOwnerOf(entry.note)])),
		people: people.map((p) => ({ id: p.id, name: p.name })),
	};
}
