/**
 * What the Recurring items page reads (MR-124), built from the household's rows: today and the active items, each with how
 * many entries dated today or later are tied to it and whether its name reads as the mortgage set-aside. One loader serves the
 * page's read and every write's re-check, so a save is checked against exactly the data the page was shown.
 *
 * An archived item is never read (`loadHousehold` leaves it out). Nothing here is private: an item has a name, an amount and a
 * schedule, and the entry count is only a number.
 */

import {
	compareDates,
	mortgageNoteKind,
	type RecurringRecord,
	type RecurringSnapshot,
} from "@home-budget/core";
import type { Db } from "../db/index.ts";
import type { Clock } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { settingsOn } from "./views.ts";

/** The page's data, from rows already read. */
export function recurringSnapshotOf(household: Household, clock: Clock): RecurringSnapshot {
	const { mortgageWords } = settingsOn(household, clock);
	const ahead = new Map<string, number>();
	for (const entry of household.entries) {
		if (entry.recurringId === undefined || compareDates(entry.date, clock.today) < 0) continue;
		ahead.set(entry.recurringId, (ahead.get(entry.recurringId) ?? 0) + 1);
	}
	const items = household.recurring.map((item): RecurringRecord => ({
		id: item.id,
		name: item.name,
		amountCents: item.amountCents,
		kind: item.kind,
		...(item.paycheck === undefined ? {} : { paycheck: item.paycheck }),
		schedule: item.schedule,
		entriesAhead: ahead.get(item.id) ?? 0,
		...(mortgageNoteKind(item.name, item.amountCents, household.movementRows, mortgageWords) === "set-aside"
			? { setAside: true }
			: {}),
	}));
	return { today: clock.today, items };
}

/** Reads everything the Recurring items page needs, fresh. */
export async function loadRecurringSnapshot(db: Db, clock: Clock): Promise<RecurringSnapshot> {
	return recurringSnapshotOf(await loadHousehold(db), clock);
}
