/**
 * The facts behind "Recently added" (`PartnerSnapshot.added`): for each entry a person typed in through the app, who
 * added it, when, whether reconcile confirmed it and whether anything touched it since. Core's `recentlyAdded` and
 * `canUndo` read these; the Worker only collects them. Pure (rows in, facts out) apart from the one read of the audit
 * log (`loadChangedEntryIds`).
 *
 * Who sees what: every typed entry is already in the viewer's ledger (private envelopes masked there), so its fact says
 * nothing new. What comes from the audit log, the row's own change stamp and whether reconcile confirmed it are kept for
 * the people who may act on the entry (its creator, and the Admin). For anyone else the fact reads "untouched since it was
 * added, not confirmed": a Member's undo answer for somebody else's entry is "not yours" whatever the facts say, so nothing
 * about its history or its place in the bank reconcile needs to reach her. The Admin does see these for every entry,
 * including one in a Member's private envelope: that matches the undo refusal he would get (the reason is the entry's state).
 */

import { RECENT_ADDS_DAYS, RECENT_ADDS_LIMIT, type AddedFact } from "@home-budget/core";
import { and, eq, gte, ne } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { StoredEntry } from "../db/map.ts";
import type { Viewer } from "./env.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How far back a fact may be, in days: the list's own window plus a margin for the household's time zone and the
 * day edge, so core (which counts days in the household's zone) is always the one that decides the exact cut.
 */
export const ADDED_LOOKBACK_DAYS = RECENT_ADDS_DAYS + 2;

/** The earliest moment a fact can be for, at `now` (ISO, to compare with stored stamps). */
export const addedSince = (now: Date): string =>
	new Date(now.getTime() - ADDED_LOOKBACK_DAYS * DAY_MS).toISOString();

/**
 * Ids of the entries with an audit line after the one that made them (a note save, a reconcile change, an unlock),
 * among those added since `since`: any such line is later than the add, so it is at or after `since` too.
 */
export async function loadChangedEntryIds(db: Db, since: string): Promise<ReadonlySet<string>> {
	const lines = await db
		.selectDistinct({ id: t.auditLog.recordId })
		.from(t.auditLog)
		.where(
			and(eq(t.auditLog.tableName, "entries"), ne(t.auditLog.action, "create"), gte(t.auditLog.at, since)),
		);
	return new Set(lines.map((l) => l.id));
}

/** What {@link addedFactsOf} builds the "Recently added" facts from. */
export interface AddedInput {
	readonly entries: readonly StoredEntry[];
	readonly viewer: Viewer;
	readonly now: Date;
	/** From `loadChangedEntryIds`. */
	readonly changed: ReadonlySet<string>;
}

/** The facts for the newest entries people typed in, newest first, at most {@link RECENT_ADDS_LIMIT}. */
export function addedFactsOf(input: AddedInput): AddedFact[] {
	const { entries, viewer, now, changed } = input;
	const since = Date.parse(addedSince(now));
	const found = entries.flatMap((entry): { at: number; fact: AddedFact }[] => {
		if (entry.source !== "typed" || entry.createdBy === undefined || entry.archivedAt !== undefined)
			return [];
		// The database holds only real ISO instants (a CHECK), so these read cleanly; anything older than the window is out.
		const addedAt = entry.createdAt;
		const at = Date.parse(addedAt);
		// Only what was added within the window and not after "now" (a pinned local clock can sit before an older add).
		if (!(at >= since && at <= now.getTime())) return [];
		const mayAct = viewer.role === "admin" || entry.createdBy === viewer.id;
		return [
			{
				at,
				fact: {
					entryId: entry.id,
					addedBy: entry.createdBy,
					addedAt,
					updatedAt: mayAct ? entry.updatedAt : addedAt,
					confirmed: mayAct && entry.confirmed,
					...(mayAct && changed.has(entry.id) ? { changedSince: true } : {}),
				},
			},
		];
	});
	// Newest first; the same moment keeps a steady order by id (as core's list does).
	found.sort((a, b) => b.at - a.at || (a.fact.entryId < b.fact.entryId ? -1 : 1));
	return found.slice(0, RECENT_ADDS_LIMIT).map((f) => f.fact);
}
