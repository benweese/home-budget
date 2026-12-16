/**
 * One date of a recurring item, changed or skipped on its own (MR-251). The rule is never touched: an override belongs to
 * the occurrence the schedule put on `scheduled` (the day before any weekend or holiday shift), so every other date of the
 * item, and the item itself, read exactly as before. The forecast applies these (`buildForecast`); the Ledger's Edit this one,
 * Skip this one and Put it back write them (`occurrence-edit.ts`). This file imports no other core file but the date maths,
 * so the forecast can use it without a loop.
 */

import { addDays, type IsoDate } from "./dates.ts";

/** What an override does to the date it names. */
export type OccurrenceAction = "skip" | "override";

/** The longest a changed name may be. */
export const OCCURRENCE_NAME_MAX = 100;

/** How far from the day the schedule gave an occurrence it may be moved, either way (and how far back the forecast looks for one). */
export const OCCURRENCE_MOVE_DAYS = 31;

/**
 * One occurrence's change. `scheduled` is the schedule's own day, so the item's rule never has to be read to find it again.
 * A skip carries nothing else. An override carries at least one of `amountCents` (signed like the item's: money out is negative,
 * and the way the money goes never changes), `name` and `day` (the day it falls on instead, shift and all).
 */
export interface OccurrenceOverride {
	readonly itemId: string;
	readonly scheduled: IsoDate;
	readonly action: OccurrenceAction;
	readonly amountCents?: number;
	readonly name?: string;
	readonly day?: IsoDate;
}

/** The key an occurrence goes by: the item and the schedule's day. An entry's recurring link makes the same key. */
export const occurrenceKey = (itemId: string, scheduled: IsoDate): string => `${itemId}|${scheduled}`;

/** The overrides by occurrence. A later one for the same occurrence wins (the Worker only ever sends the newest). */
export function overridesByOccurrence(
	overrides: readonly OccurrenceOverride[] | undefined,
): ReadonlyMap<string, OccurrenceOverride> {
	return new Map((overrides ?? []).map((o) => [occurrenceKey(o.itemId, o.scheduled), o]));
}

/** An override that changes something (a skip, or an override with an amount, a name or a day), and whose pieces are sound. */
export function overrideProblem(override: OccurrenceOverride): string | undefined {
	if (override.action === "skip") {
		return override.amountCents === undefined && override.name === undefined && override.day === undefined
			? undefined
			: "A skip carries nothing else.";
	}
	if (override.amountCents === undefined && override.name === undefined && override.day === undefined) {
		return "An override changes the amount, the name or the day.";
	}
	if (override.amountCents !== undefined && !Number.isSafeInteger(override.amountCents)) {
		return "An override's amount must be whole cents.";
	}
	if (override.amountCents === 0) return "An override's amount can't be $0.00.";
	if (
		override.name !== undefined &&
		(override.name.trim() === "" || override.name.length > OCCURRENCE_NAME_MAX)
	) {
		return `An override's name is 1 to ${String(OCCURRENCE_NAME_MAX)} characters.`;
	}
	return undefined;
}

/** The earliest day the forecast looks for an override's occurrence from `today`: one that was moved later may start before today. */
export const occurrenceLookback = (today: IsoDate): IsoDate => addDays(today, -OCCURRENCE_MOVE_DAYS);
