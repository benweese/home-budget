/**
 * Owners: every entry belongs to one person or to the household. The owner comes from the first rule that
 * applies: set by hand > the alias's default owner > the card rules (a virtual-card charge, a card payment, a registered
 * card) > matched to a recurring item (household) > household (MR-040). The reason is computed with the owner every time, never stored.
 *
 * People are ids from settings; no person, card or merchant word lives in this code. Reading a bank line
 * (is it a virtual-card charge, a card payment, which card) happens before these rules run.
 */

import { daysBetween, type IsoDate } from "./dates.ts";

/** The owner that isn't a person. */
export const HOUSEHOLD = "household";

/** A person id from settings, or {@link HOUSEHOLD}. */
export type OwnerId = string;

/** One row of the Cards registry: a card's last four digits, its owner, and when (both dates inclusive). */
export interface CardRow {
	readonly last4: string;
	readonly owner: OwnerId;
	/** First day the card is this person's; none = since always. */
	readonly from?: IsoDate;
	/** Last day; none = still in use. */
	readonly to?: IsoDate;
}

/** What the bank line says, as read before the owner rules run. */
export interface BankLineFacts {
	/** A virtual-card (privacy card) charge: owned by the settings' virtual-card owner. */
	readonly virtualCard: boolean;
	/** A payment to a household credit card from checking: owned by the household. */
	readonly cardPayment: boolean;
	/** The card's last four digits from the line, if it names one. */
	readonly last4?: string;
}

/** Why an entry has its owner: the rule that decided it. */
export type OwnerReason =
	| { readonly rule: "manual"; readonly imported: boolean }
	| { readonly rule: "alias"; readonly alias: string }
	| { readonly rule: "recurring"; readonly item: string }
	| { readonly rule: "virtual-card" }
	| { readonly rule: "card-payment" }
	| { readonly rule: "card"; readonly last4: string; readonly from?: IsoDate }
	| { readonly rule: "default"; readonly unknownCard?: string; readonly cardRowProblem?: string };

/** What the owner rules know about one entry. Leave out what doesn't apply. */
export interface OwnerInputs {
	/** Set by hand (or the creator, for an entry made in the app). */
	readonly manual?: { readonly owner: OwnerId; readonly imported: boolean };
	/** The alias the entry's note matched, if that alias has a default owner. */
	readonly alias?: { readonly name: string; readonly owner: OwnerId };
	/** The recurring item the entry matched. */
	readonly recurringItem?: string;
	/** The bank line, for entries from the bank. */
	readonly bankLine?: BankLineFacts;
}

/** The settings the owner rules read. */
export interface OwnerSettings {
	/** Who owns virtual-card charges. */
	readonly virtualCardOwner: OwnerId;
}

/** Who an entry belongs to and which rule said so (MR-040). */
export interface OwnerResult {
	readonly owner: OwnerId;
	readonly reason: OwnerReason;
}

function covers(row: CardRow, date: IsoDate): boolean {
	return (
		(row.from === undefined || daysBetween(row.from, date) >= 0) &&
		(row.to === undefined || daysBetween(date, row.to) >= 0)
	);
}

function reversed(row: CardRow): boolean {
	return row.from !== undefined && row.to !== undefined && daysBetween(row.from, row.to) < 0;
}

function overlaps(a: CardRow, b: CardRow): boolean {
	if (reversed(a) || reversed(b)) return false;
	const startsBeforeBEnds = a.from === undefined || b.to === undefined || daysBetween(a.from, b.to) >= 0;
	const startsBeforeAEnds = b.from === undefined || a.to === undefined || daysBetween(b.from, a.to) >= 0;
	return startsBeforeBEnds && startsBeforeAEnds;
}

/**
 * Problems in the Cards registry, by row index: a card that isn't four digits, a `to` before its `from`, or the
 * same card on two rows with overlapping dates (both rows are ignored until fixed).
 */
export function cardRowProblems(rows: readonly CardRow[]): Map<number, string[]> {
	const problems = new Map<number, string[]>();
	const add = (index: number, problem: string): void => {
		problems.set(index, [...(problems.get(index) ?? []), problem]);
	};
	rows.forEach((row, i) => {
		if (!/^\d{4}$/.test(row.last4)) add(i, "card must be the last 4 digits");
		if (reversed(row)) add(i, "effective to is before effective from");
		rows.forEach((other, j) => {
			if (j !== i && other.last4 === row.last4 && overlaps(row, other)) {
				add(i, `same card as row ${String(j + 1)} with overlapping dates`);
			}
		});
	});
	return problems;
}

/** The registry row for a card on a date, skipping rows with problems; undefined when no row covers it. */
export function cardRowOn(rows: readonly CardRow[], last4: string, date: IsoDate): CardRow | undefined {
	const problems = cardRowProblems(rows);
	return rows.find((row, i) => !problems.has(i) && row.last4 === last4 && covers(row, date));
}

/**
 * The owner of an entry on `date` and why. A card that isn't in the registry for that date gives no card owner
 * (so the household, by default) and is named in the reason so it can be flagged: `unknownCard` when no row
 * covers it ("whose card is this?"), `cardRowProblem` when a row with problems would cover it or has its dates
 * reversed (fix the registry).
 */
export function resolveOwner(
	inputs: OwnerInputs,
	date: IsoDate,
	cards: readonly CardRow[],
	settings: OwnerSettings,
): OwnerResult {
	if (inputs.manual) {
		return { owner: inputs.manual.owner, reason: { rule: "manual", imported: inputs.manual.imported } };
	}
	const line = inputs.bankLine;
	// The card used decides, ahead of the alias's usual owner (MR-040). A card payment's digits are nobody's card used.
	if (line?.virtualCard) return { owner: settings.virtualCardOwner, reason: { rule: "virtual-card" } };
	const row = line?.last4 === undefined || line.cardPayment ? undefined : cardRowOn(cards, line.last4, date);
	if (row) {
		const reason: OwnerReason =
			row.from === undefined
				? { rule: "card", last4: row.last4 }
				: { rule: "card", last4: row.last4, from: row.from };
		return { owner: row.owner, reason };
	}
	if (inputs.alias) return { owner: inputs.alias.owner, reason: { rule: "alias", alias: inputs.alias.name } };
	if (line?.cardPayment) return { owner: HOUSEHOLD, reason: { rule: "card-payment" } };
	if (inputs.recurringItem !== undefined) {
		return { owner: HOUSEHOLD, reason: { rule: "recurring", item: inputs.recurringItem } };
	}
	if (line?.last4 !== undefined) {
		const last4 = line.last4;
		const problems = cardRowProblems(cards);
		const blocked = cards.some(
			(r, i) => problems.has(i) && r.last4 === last4 && (covers(r, date) || reversed(r)),
		);
		return {
			owner: HOUSEHOLD,
			reason: blocked ? { rule: "default", cardRowProblem: last4 } : { rule: "default", unknownCard: last4 },
		};
	}
	return { owner: HOUSEHOLD, reason: { rule: "default" } };
}
