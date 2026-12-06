/**
 * What the Money movements page reads for the Addams household (Gomez, the admin, is the only one who opens it): the table
 * from `addams.ts` with ids, everyone an allowance may be for, the aliases (to warn about shared words) and recent lines made
 * up the way the bank words them. Every name and amount here is made up. Each call builds a fresh copy.
 */

import type { AliasChoice, MovementLine, MovementRecord, MovementsSnapshot } from "@home-budget/core";
import { aliasSampleLines } from "./aliases.ts";
import { aliases, bankLineWords, movementRows, people } from "./addams.ts";

/** The states the page shows: the usual table, no rows yet, and a table with rows that need fixing. */
export type MovementsScenario = "list" | "empty" | "problems";

/** The table with ids (`movement-1` ...). */
export function movementRecords(): MovementRecord[] {
	return movementRows.map((row, i) => ({ ...row, id: `movement-${String(i + 1)}` }));
}

/** Everyone an allowance may be for, the children too. */
export const movementPersonChoices = (): AliasChoice[] => people.map((p) => ({ value: p.id, label: p.name }));

/** Recent lines, worded as this household's bank words them. Negative = money out. */
export function movementSampleLines(): MovementLine[] {
	return [
		...aliasSampleLines(),
		{ text: "Online transfer from trust", amountCents: 15_000 },
		{ text: "Online transfer to trust for model trains", amountCents: -6_000 },
		{ text: "Overdraft protection transfer", amountCents: 5_000 },
		{ text: "Fester loan payback", amountCents: -2_500 },
		{ text: "Coffin Cash weekly", amountCents: -1_000 },
		// Notes with a tag: `text` is the note without it, `note` the whole note (a Match typed as `#cousin` reads the tag).
		{ text: "Venmo birthday gift", note: "Venmo birthday gift #cousin", amountCents: -2_000 },
		{ text: "Venmo pizza night", note: "Venmo pizza night #cousins", amountCents: -1_500 },
		{ text: "Venmo gift returned", note: "Venmo gift returned #cousin", amountCents: 2_000 },
	];
}

/** The page's data in a state, as plain JSON. */
export function movementsSnapshot(scenario: MovementsScenario = "list"): MovementsSnapshot {
	const base = {
		people: movementPersonChoices(),
		aliases: aliases.map((a) => ({ match: a.match, merchant: a.merchant })),
		words: {
			...bankLineWords,
			debitLeads: [...bankLineWords.debitLeads],
			placeCodes: [...bankLineWords.placeCodes],
			transferWords: [...bankLineWords.transferWords],
			virtualCard: { ...bankLineWords.virtualCard },
		},
		lines: movementSampleLines(),
	};
	switch (scenario) {
		case "empty":
			return { ...base, movements: [] };
		case "problems":
			return {
				...base,
				movements: [
					...movementRecords(),
					// The same words as "to trust" (a duplicate), an allowance with no person, and words an alias also uses.
					{ id: "movement-20", match: "To Trust", moneyOut: "savings out" },
					{ id: "movement-21", match: "pocket money", moneyOut: "allowance" },
					{ id: "movement-22", match: "Graveside", moneyOut: "savings out" },
				],
			};
		default:
			return { ...base, movements: movementRecords() };
	}
}
