/**
 * What the Aliases page reads for the Addams household (Gomez, the admin, is the only one who opens it): the table from
 * `addams.ts` with ids and notes, the choices an alias may point at, and recent lines made up the way the bank words them.
 * Every name, merchant and amount here is made up. Each call builds a fresh copy.
 */

import {
	parseIsoDate,
	varyingSpend,
	type AliasApplyEntry,
	type AliasChoice,
	type AliasRecord,
	type AliasesSnapshot,
	type IsoDate,
	type SampleLine,
	type VaryEntry,
} from "@home-budget/core";
import { aliases, bankLineWords, envelopes, movementRows, people } from "./addams.ts";

/** The states the page shows: the usual table, no aliases yet, and a table with rows that need fixing. */
export type AliasesScenario = "list" | "empty" | "problems" | "varies";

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
		case "varies": {
			// The corner grocer's amount is different every time (MR-210); one more marked store has too few amounts to say what is usual.
			const rows: AliasRecord[] = [
				...aliasRecords().map((row) => (row.match === "Graveside" ? { ...row, varies: true } : row)),
				{ id: "alias-30", match: "Moonlit", merchant: "Moonlit Market", varies: true, notes: "" },
			];
			return { ...base, aliases: rows, varying: aliasVaryingStores(rows) };
		}
		default:
			return { ...base, aliases: aliasRecords() };
	}
}

/** The demo's moment for the numbers of a marked store (the demo's own now, the household's zone). */
export const ALIAS_VARY_NOW = new Date("2026-12-03T15:00:00Z");

/** The household's zone, as the demo reads it. */
const DEMO_ZONE = "America/New_York";

/**
 * Posted money out at the corner grocer over the last months, newest last in the array, and two at Moonlit Market. All made up;
 * each id is unique and the dates are inside the six months before the demo's Dec 3.
 */
export function aliasVaryEntries(): VaryEntry[] {
	const grocer = (id: string, date: string, cents: number): VaryEntry => ({
		id,
		date: parseIsoDate(date),
		amountCents: -cents,
		status: "posted",
		merchant: "Graveside Grocer",
	});
	return [
		grocer("vary-g01", "2026-07-14", 9_450),
		grocer("vary-g02", "2026-08-09", 10_200),
		grocer("vary-g03", "2026-08-30", 8_800),
		grocer("vary-g04", "2026-09-20", 11_340),
		grocer("vary-g05", "2026-10-11", 9_975),
		grocer("vary-g06", "2026-10-25", 12_105),
		grocer("vary-g07", "2026-11-08", 8_030),
		grocer("vary-g08", "2026-11-22", 10_860),
		grocer("vary-g09", "2026-11-29", 9_120),
		grocer("vary-g10", "2026-12-01", 8_412),
		{
			id: "vary-m01",
			date: parseIsoDate("2026-11-20"),
			amountCents: -4_000,
			status: "posted",
			merchant: "Moonlit Market",
		},
		{
			id: "vary-m02",
			date: parseIsoDate("2026-12-02"),
			amountCents: -5_500,
			status: "posted",
			merchant: "Moonlit Market",
		},
	];
}

/** The numbers of the marked rows among `rows`, from the demo's entries. */
export const aliasVaryingStores = (rows: readonly AliasRecord[]) =>
	varyingSpend(aliasVaryEntries(), rows, ALIAS_VARY_NOW, DEMO_ZONE);

/** The day the demo's Aliases page reads "earlier entries" on (the demo's own today). */
export const ALIAS_APPLY_TODAY: IsoDate = parseIsoDate("2026-12-03");

/**
 * Earlier bank entries for the Aliases page's "Also apply to N earlier entries?" (MR-123), worded as the bank words them. They
 * cover what the question has to tell apart: entries a new "Cobweb" alias would name (no merchant yet), entries a changed
 * "Graveside" alias would change, one with an envelope a person moved, one with a #tag, a locked one, and a line a longer alias
 * keeps. Each call builds a fresh copy.
 */
export function aliasApplyEntries(): AliasApplyEntry[] {
	const ref = ["S", "0000", "5821"].join("");
	const debit = (day: string, rest: string): string =>
		`Purchase authorized on ${day} ${rest} ${ref} Card 1031`;
	const bank = (
		id: string,
		date: string,
		note: string,
		amountCents: number,
		over: Partial<AliasApplyEntry> = {},
	): AliasApplyEntry => ({
		id,
		date: parseIsoDate(date),
		note,
		amountCents,
		status: "posted",
		confirmed: false,
		owner: "household",
		parts: [],
		neededNote: false,
		handEdited: false,
		...over,
	});
	const grocer = { merchant: "Graveside Grocer" };
	const inGroceries = (cents: number) => [{ envelopeId: "groceries", cents }];
	return [
		bank("bank-0001", "2026-11-20", debit("11/20", "GRAVESIDE GROCER #12 NJ"), -6_200, {
			...grocer,
			parts: inGroceries(6_200),
		}),
		// A person moved this one to Shopping: its envelope stays.
		bank("bank-0002", "2026-11-27", debit("11/27", "GRAVESIDE GROCER #12 NJ"), -9_145, {
			...grocer,
			parts: [{ envelopeId: "shopping", cents: 9_145 }],
			handEdited: true,
		}),
		// Tagged by hand: envelope and owner stay.
		bank("bank-0003", "2026-12-01", "GRAVESIDE GROCER #12 #shopping", -8_412, { ...grocer }),
		// Locked: Posted and confirmed by the bank.
		bank("bank-0004", "2026-11-30", debit("11/30", "GRAVESIDE GROCER #12 NJ"), -7_310, {
			...grocer,
			parts: inGroceries(7_310),
			confirmed: true,
		}),
		// A longer alias ("Graveside Fuel") keeps this one.
		bank("bank-0005", "2026-11-29", debit("11/29", "GRAVESIDE FUEL 0044 NJ"), -3_875, {
			merchant: "Graveside Fuel",
		}),
		// The bank's words nobody named yet: a new "Cobweb" alias would.
		bank("bank-0006", "2026-10-15", debit("10/15", "COBWEB SUBSCRIPTION BOX NJ"), -1_800, {
			neededNote: true,
		}),
		bank("bank-0007", "2026-11-15", debit("11/15", "COBWEB SUBSCRIPTION BOX NJ"), -1_800, {
			neededNote: true,
		}),
		bank("bank-0008", "2026-12-01", debit("12/01", "COBWEB SUBSCRIPTION BOX NJ"), -1_800, {
			neededNote: true,
		}),
		bank("bank-0009", "2026-12-03", debit("12/03", "MODEL RAIL EMPORIUM NY"), -6_999, {
			merchant: "Model Rail Emporium",
		}),
		bank("bank-0010", "2026-11-25", debit("11/25", "RAVENS ROOST NJ"), -4_206, {
			merchant: "The Raven's Roost",
			parts: [{ envelopeId: "eatingout", cents: 4_206 }],
		}),
		// After today: not an earlier entry.
		bank("bank-0011", "2026-12-04", debit("12/04", "GRAVESIDE GROCER #12 NJ"), -2_000, { status: "pending" }),
	];
}
