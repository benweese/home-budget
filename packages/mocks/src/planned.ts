/**
 * The planned costs the Addams household has written down (MR-390 to MR-395): two needs with a day, one that waits for an event, and
 * three wants (one the money is there for, one that is not, one with no day yet). The page shows a household with none (`empty`) or these
 * (`list`). Every name and amount is made up; each call builds a fresh copy and nothing is stored. The people are Gomez (admin) and
 * Morticia (member).
 */

import { parseIsoDate, type PlannedCost } from "@home-budget/core";
import { shiftDay } from "./follow-today.ts";

const d = parseIsoDate;

/** The states the page shows: none yet, and the usual list. */
export type PlannedScenario = "list" | "empty";

/** The planned costs of a scenario, their days moved forward by `days` (whole weeks) for the demo that follows today. */
export function plannedCostFixtures(scenario: PlannedScenario = "list", days = 0): readonly PlannedCost[] {
	if (scenario === "empty") return [];
	const day = (iso: string) => shiftDay(d(iso), days);
	return [
		{
			id: "planned-roof",
			name: "Gargoyle repair",
			amountCents: 25_000,
			kind: "need",
			date: day("2026-12-10"),
			addedBy: "gomez",
		},
		{
			id: "planned-tuition",
			name: "Nevermore tuition",
			amountCents: 120_000,
			kind: "need",
			date: day("2026-12-18"),
			addedBy: "morticia",
		},
		{
			id: "planned-renewal",
			name: "Crypt insurance top-up",
			amountCents: 9_000,
			kind: "need",
			event: "Policy renewal",
			addedBy: "gomez",
		},
		{
			id: "planned-telescope",
			name: "Telescope for the tower",
			amountCents: 18_000,
			kind: "want",
			date: day("2026-12-12"),
			addedBy: "gomez",
		},
		{
			id: "planned-organ",
			name: "Haunted pipe organ",
			amountCents: 900_000,
			kind: "want",
			date: day("2026-12-14"),
			addedBy: "morticia",
		},
		{
			id: "planned-chandelier",
			name: "Chandelier",
			amountCents: 45_000,
			kind: "want",
			event: "Spring sale",
			addedBy: "morticia",
		},
	];
}
