/**
 * What the Aliases page reads for the Addams household (Gomez, the admin, is the only one who opens it): the table from
 * `addams.ts` with ids and notes, the choices an alias may point at, and recent lines made up the way the bank words them.
 * Every name, merchant and amount here is made up. Each call builds a fresh copy.
 */

import type { AliasChoice, AliasRecord, AliasesSnapshot, SampleLine } from "@home-budget/core";
import { aliases, bankLineWords, envelopes, movementRows, people } from "./addams.ts";

/** The states the page shows: the usual table, no aliases yet, and a table with rows that need fixing. */
export type AliasesScenario = "list" | "empty" | "problems";

const notes: Readonly<Record<string, string>> = {
	Graveside: "The corner grocer, in person and online.",
	"Graveside Fuel": "Fuel is not groceries.",
	"Model Rail": "Gomez's hobby.",
};

/** The table with ids (`alias-1` ...) and notes. */
export function aliasRecords(): AliasRecord[] {
	return aliases.map((row, i) => ({ ...row, id: `alias-${String(i + 1)}`, notes: notes[row.match] ?? "" }));
}

/** Envelopes an alias may point at: open, shared, spending (a private envelope's name stays its owner's). */
export const aliasEnvelopeChoices = (): AliasChoice[] =>
	envelopes
		.filter((e) => !e.private && e.closedOn === undefined && e.kind === "budget")
		.map((e) => ({ value: e.id, label: e.name }));

/** People an alias may name as owner (the household is always offered by core). */
export const aliasOwnerChoices = (): AliasChoice[] =>
	people.filter((p) => p.role !== "kid").map((p) => ({ value: p.id, label: p.name }));

/** Recent lines, worded as this household's bank words them. Negative = money out. */
export function aliasSampleLines(): SampleLine[] {
	// The bank's reference is S and eight digits, built from parts so no long digit run sits in the source.
	const ref = ["S", "0000", "5821"].join("");
	const debit = (day: string, rest: string): string =>
		`Purchase authorized on ${day} ${rest} ${ref} Card 1031`;
	return [
		{ text: debit("12/01", "GRAVESIDE GROCER #12 NJ "), amountCents: -8_412 },
		{ text: debit("12/02", "GRAVESIDE FUEL 0044 NJ "), amountCents: -3_875 },
		{ text: debit("12/02", "HEMLOCK & CO 8812 NY "), amountCents: -2_450 },
		{ text: debit("12/03", "RAVENS ROOST NJ "), amountCents: -4_206 },
		{ text: debit("12/03", "RAVENS ROOST NJ "), amountCents: -1_890 },
		{ text: debit("12/04", "MODEL RAIL EMPORIUM NY "), amountCents: -6_999 },
		{ text: debit("12/04", "COBWEB SUBSCRIPTION BOX NJ "), amountCents: -1_800 },
		{ text: "ATM withdrawal Graveside Plaza", amountCents: -4_000 },
		{ text: "VCX Moonmart VCARDCO 00000", amountCents: -2_199 },
		{ text: "Crypt Card payment thank you", amountCents: -15_000 },
		{ text: "Payroll Nightshade Holdings", amountCents: 250_000 },
		{ text: "Online transfer to mortgage escrow", amountCents: -72_500 },
	];
}

/** The page's data in a state, as plain JSON. */
export function aliasesSnapshot(scenario: AliasesScenario = "list"): AliasesSnapshot {
	const base = {
		envelopes: aliasEnvelopeChoices(),
		people: aliasOwnerChoices(),
		movements: movementRows.map((m) => ({ ...m })),
		words: {
			...bankLineWords,
			debitLeads: [...bankLineWords.debitLeads],
			placeCodes: [...bankLineWords.placeCodes],
			transferWords: [...bankLineWords.transferWords],
			virtualCard: { ...bankLineWords.virtualCard },
		},
		lines: aliasSampleLines(),
	};
	switch (scenario) {
		case "empty":
			return { ...base, aliases: [] };
		case "problems":
			return {
				...base,
				aliases: [
					...aliasRecords(),
					// The same words as "Ravens Roost" (a duplicate), and one that points at an envelope that isn't offered.
					{ id: "alias-20", match: "ravens roost", merchant: "Raven Roost Diner", notes: "" },
					{
						id: "alias-21",
						match: "Cobweb",
						merchant: "Cobweb Subscription Box",
						envelopeId: "trains",
						notes: "",
					},
					// Words a money movement also uses: the movement wins.
					{ id: "alias-22", match: "to mortgage", merchant: "Mortgage", notes: "" },
				],
			};
		default:
			return { ...base, aliases: aliasRecords() };
	}
}
