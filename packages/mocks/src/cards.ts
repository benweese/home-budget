/**
 * What the Cards page reads for the Addams household (Gomez, the admin, is the only one who opens it): the registry from
 * `addams.ts` with ids and notes, the people a card may belong to, and what reconcile reads a bank line with (aliases, money
 * movements, bank words, the virtual-card owner) so the look-up can read a pasted line. Every name and number here is made up.
 * Each call builds a fresh copy.
 */

import type { AliasRow, CardChoice, CardRecord, CardsSnapshot } from "@home-budget/core";
import { aliases, bankLineWords, cards, demoToday, movementRows, ownerSettings, people } from "./addams.ts";

/** The states the page shows: the usual registry, nothing yet, and a registry with rows that need fixing. */
export type CardsScenario = "list" | "empty" | "problems";

const notes: Readonly<Record<string, string>> = {
	"0666": "Replaced in the autumn.",
	"1031": "The replacement for 0666.",
};

/** The registry with ids (`card-1` ...) and notes. */
export function cardRecords(): CardRecord[] {
	return cards.map((row, i) => ({ ...row, id: `card-${String(i + 1)}`, notes: notes[row.last4] ?? "" }));
}

/** People a card may belong to: those with a login (a child has none). */
export const cardOwnerChoices = (): CardChoice[] =>
	people.filter((p) => p.role !== "kid").map((p) => ({ value: p.id, label: p.name }));

/** The aliases as the look-up reads them: the words, the merchant, the usual owner and whether it is a card payment. */
export const cardLookupAliases = (): AliasRow[] =>
	aliases.map((a) => ({
		match: a.match,
		merchant: a.merchant,
		...(a.owner === undefined ? {} : { owner: a.owner }),
		...(a.cardPayment === true ? { cardPayment: true } : {}),
	}));

/** The page's data in a state, as plain JSON. */
export function cardsSnapshot(scenario: CardsScenario = "list"): CardsSnapshot {
	const base = {
		today: demoToday,
		people: cardOwnerChoices(),
		aliases: cardLookupAliases(),
		movements: movementRows.map((m) => ({ ...m })),
		words: {
			...bankLineWords,
			debitLeads: [...bankLineWords.debitLeads],
			placeCodes: [...bankLineWords.placeCodes],
			transferWords: [...bankLineWords.transferWords],
			virtualCard: { ...bankLineWords.virtualCard },
		},
		virtualCardOwner: ownerSettings.virtualCardOwner,
	};
	switch (scenario) {
		case "empty":
			return { ...base, cards: [] };
		case "problems":
			return {
				...base,
				cards: [
					...cardRecords(),
					// The same card as card-1 for days it already covers (an overlap), a card that isn't four digits, and a
					// row whose last day is before its first.
					{ id: "card-20", last4: "1313", owner: "morticia", from: demoToday, notes: "" },
					{ id: "card-21", last4: "13", owner: "gomez", notes: "" },
					{
						id: "card-22",
						last4: "2468",
						owner: "gomez",
						from: demoToday,
						to: cardRecords().at(1)?.to ?? demoToday,
						notes: "",
					},
				],
			};
		default:
			return { ...base, cards: cardRecords() };
	}
}
