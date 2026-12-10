/**
 * Warning flags, read and written: the bounded read of the household (about 120 days of entries, never the whole history),
 * the mapping to core's `FlagsInput`, the dismissals that are in force, and the two writes (dismiss, undo). Core decides what
 * is flagged (`computeFlags`) and what a person may see of it (`flagsFor`); this file only feeds it and records the answer.
 *
 * A dismissal is household-wide and append-only: a `dismissed` row hides a flag for both people, an `undone` row after it shows it
 * again, and the newest row for a flag id says which. Every write has its audit line in the same `db.batch`.
 */

import {
	addDays,
	computeFlags,
	flagsFor,
	type FlagEntry,
	type FlagRecurring,
	type FlagsInput,
	type FlagsView,
	type IsoDate,
	type RawFlag,
} from "@home-budget/core";
import { FLAG_UNKNOWN_WORDS, type FlagWriteAnswer } from "@home-budget/core/wire";
import { desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import type { FlagDismissalKind } from "../db/enums.ts";
import * as t from "../db/schema.ts";
import { householdSettings } from "../db/settings.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { forecastEntriesOf, forecastRecurringOf } from "./model.ts";

/** How many days of entries the flags read: the longest look-back any rule has (90 days) and a margin. */
export const FLAG_HISTORY_DAYS = 120;

/** Ids per `IN (...)` read: D1 allows 100 bound values in a statement. */
const ID_CHUNK = 90;

/** The flags' input from a household read with `entriesSince` (or whole: only the window is read). */
export function flagsInputOf(household: Household, today: IsoDate): FlagsInput {
	const entriesFrom = addDays(today, -FLAG_HISTORY_DAYS);
	const settings = householdSettings(household.settingRows, today);
	const stored = new Map(household.entries.map((entry) => [entry.id, entry]));
	const entries = forecastEntriesOf(household, settings).map((entry): FlagEntry => {
		const row = stored.get(entry.id);
		return {
			...entry,
			...(row?.merchant === undefined ? {} : { merchant: row.merchant }),
			...(row?.movementKind === undefined ? {} : { movement: true as const }),
			...(row?.privateBy === undefined ? {} : { privateBy: row.privateBy }),
		};
	});
	const kinds = new Map(household.recurring.map((item) => [item.id, item.kind]));
	const recurring = forecastRecurringOf(household, settings).map((item): FlagRecurring => {
		const kind = kinds.get(item.id);
		return kind === undefined ? item : { ...item, kind };
	});
	return {
		today,
		entries,
		// Only this window of entries is read, so a custom envelope older than it is not judged.
		entriesFrom,
		recurring,
		// Every envelope, archived ones too: archiving a private envelope never un-hides what is private to its owner.
		envelopes: household.everyEnvelope,
		moves: household.moves.map((m) => m.move),
	};
}

/** Every flag raised right now, before any dismissal (what a dismiss or undo id is checked against). */
export async function raisedFlags(db: Db, clock: Clock): Promise<RawFlag[]> {
	const household = await loadHousehold(db, { entriesSince: addDays(clock.today, -FLAG_HISTORY_DAYS) });
	return computeFlags(flagsInputOf(household, clock.today));
}

/** The newest row of each given flag id. */
async function latestRows(db: Db, flagIds: readonly string[]) {
	const latest = new Map<string, { kind: FlagDismissalKind; snoozeUntil: string | null }>();
	for (let at = 0; at < flagIds.length; at += ID_CHUNK) {
		const rows = await db
			.select({
				flagId: t.flagDismissals.flagId,
				kind: t.flagDismissals.kind,
				snoozeUntil: t.flagDismissals.snoozeUntil,
			})
			.from(t.flagDismissals)
			.where(inArray(t.flagDismissals.flagId, flagIds.slice(at, at + ID_CHUNK)))
			.orderBy(desc(t.flagDismissals.id));
		for (const row of rows) {
			if (!latest.has(row.flagId)) latest.set(row.flagId, { kind: row.kind, snoozeUntil: row.snoozeUntil });
		}
	}
	return latest;
}

/** The ids, among `flagIds`, that are hidden today: the newest row is `dismissed` and it has no end day, or one not yet past. */
export async function dismissedAmong(
	db: Db,
	flagIds: readonly string[],
	today: IsoDate,
): Promise<Set<string>> {
	const latest = await latestRows(db, flagIds);
	const hidden = new Set<string>();
	for (const [flagId, row] of latest) {
		if (row.kind === "dismissed" && (row.snoozeUntil === null || row.snoozeUntil >= today)) {
			hidden.add(flagId);
		}
	}
	return hidden;
}

/** What one person is sent: the raised flags, minus the dismissed, with what is private to someone else withheld. */
export async function flagsViewFor(db: Db, clock: Clock, viewer: Viewer): Promise<FlagsView> {
	const raised = await raisedFlags(db, clock);
	const dismissed = await dismissedAmong(
		db,
		raised.map((flag) => flag.id),
		clock.today,
	);
	return flagsFor(raised, { viewerId: viewer.id, dismissed, now: clock.now, timeZone: clock.timeZone });
}

/** What a write came to: the answer to send, or a request id that was used for something else. */
export type FlagWrite =
	{ readonly kind: "answer"; readonly answer: FlagWriteAnswer } | { readonly kind: "conflict" };

/** The row a request id already wrote, if any. */
async function earlier(db: Db, requestId: string) {
	const [row] = await db
		.select()
		.from(t.flagDismissals)
		.where(eq(t.flagDismissals.requestId, requestId))
		.limit(1);
	return row;
}

interface WriteOptions {
	readonly kind: FlagDismissalKind;
	readonly flagId: string;
	readonly requestId: string;
	readonly snoozeUntil?: IsoDate;
}

/** The answer to a request id that was already used: the same press again is a repeat, anything else a conflict. */
function replay(
	row: NonNullable<Awaited<ReturnType<typeof earlier>>>,
	options: WriteOptions,
	viewer: Viewer,
): FlagWrite {
	const same = row.flagId === options.flagId && row.kind === options.kind && row.personId === viewer.id;
	return same
		? { kind: "answer", answer: { kind: "done", flagId: options.flagId, repeat: true } }
		: { kind: "conflict" };
}

/**
 * Writes one dismissal row (and its audit line, atomically) for a flag that is raised right now. A flag id nothing raises writes
 * nothing. The same request id again answers `repeat: true` and writes nothing; a request id that did something else is a conflict.
 */
export async function writeFlagRow(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	options: WriteOptions,
): Promise<FlagWrite> {
	const { kind, flagId, requestId, snoozeUntil } = options;
	const first = await earlier(db, requestId);
	if (first !== undefined) return replay(first, options, viewer);
	const raised = await raisedFlags(db, clock);
	if (!raised.some((flag) => flag.id === flagId)) {
		return { kind: "answer", answer: { kind: "unknown", message: FLAG_UNKNOWN_WORDS } };
	}
	const at = clock.now.toISOString();
	try {
		await db.batch([
			db.insert(t.flagDismissals).values({
				requestId,
				flagId,
				kind,
				snoozeUntil: snoozeUntil ?? null,
				personId: viewer.id,
				at,
			}),
			// Who did it and when; never what the flag was (a name or an amount does not reach the log).
			db.insert(t.auditLog).values({
				at,
				actorKind: "person",
				actorId: viewer.id,
				action: kind === "dismissed" ? "dismiss" : "undo",
				tableName: "flag_dismissals",
				recordId: flagId,
				before: null,
				after: JSON.stringify({ kind, ...(snoozeUntil === undefined ? {} : { snoozeUntil }) }),
			}),
		]);
	} catch (error) {
		// The same request id landing between the read and the write: answer as a repeat would.
		const raced = await earlier(db, requestId);
		if (raced === undefined) throw error;
		return replay(raced, options, viewer);
	}
	return { kind: "answer", answer: { kind: "done", flagId, repeat: false } };
}
