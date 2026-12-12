/**
 * Warning flags, read and written: the bounded read of the household (about 120 days of entries, never the whole history),
 * the mapping to core's `FlagsInput`, the dismissals that are in force, and the two writes (dismiss, undo). Core decides what
 * is flagged (`computeFlags`) and what a person may see of it (`flagsFor`); this file only feeds it and records the answer.
 *
 * A "look at this later" mark (MR-248 to MR-250) is a flag a person sets by hand: it is read here (the newest row of each line, when it
 * says marked) and handed to core as `marks`; core makes the flag, and the same dismiss and undo answer it. Marks are household-wide and
 * append-only too, and never touch the entry.
 *
 * A dismissal is household-wide and append-only: a `dismissed` row hides a flag for both people, an `undone` row after it shows it
 * again, and the newest row for a flag id says which. Every write has its audit line in the same `db.batch`.
 */

import {
	addDays,
	computeFlags,
	dateInZone,
	daysBetween,
	flagsFor,
	hidesOn,
	isIsoDate,
	type FlagCanaryHit,
	type FlagEntry,
	type FlagMark,
	type FlagRecurring,
	type FlagsInput,
	type FlagsView,
	type IsoDate,
	type RawFlag,
} from "@home-budget/core";
import {
	FLAG_UNKNOWN_WORDS,
	MARK_UNKNOWN_WORDS,
	type FlagMarkAnswer,
	type FlagWriteAnswer,
} from "@home-budget/core/wire";
import { and, desc, eq, gt, gte, inArray, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { CANARY_ACTION, CANARY_RECORD, CANARY_TABLE } from "../bob/canary.ts";
import type { Db } from "../db/index.ts";
import type { FlagDismissalKind } from "../db/enums.ts";
import * as t from "../db/schema.ts";
import { householdSettings } from "../db/settings.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { forecastEntriesOf, forecastRecurringOf } from "./model.ts";

/** How many days of entries the flags read: the longest look-back any rule has (90 days) and a margin. */
export const FLAG_HISTORY_DAYS = 120;

/** How long a caught canary token stays raised (MR-246): a month, unless someone dismisses it first. */
export const CANARY_FLAG_DAYS = 30;
/** The most catches read: a flood of them can't make the flags slow, and the flag only says how many days had one. */
const CANARY_READ_ROWS = 500;

/** Ids per `IN (...)` read: D1 allows 100 bound values in a statement. */
const ID_CHUNK = 90;

/** The most marked lines read at once (the newest marks first): D1 allows 100 bound values in a statement, and the household's own read adds one. */
export const MARK_READ_ROWS = 90;

/** The flags' input from a household read with `entriesFrom` (or whole: only the window is read). */
export function flagsInputOf(
	household: Household,
	today: IsoDate,
	canaryHits: readonly FlagCanaryHit[] = [],
	marks: readonly FlagMark[] = [],
): FlagsInput {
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
	// A marked line older than the window is read by its id: only the mark rule is shown it, so no other rule changes.
	const markedIds = new Set(marks.map((mark) => mark.entryId));
	const old = (entry: FlagEntry): boolean => entry.date < entriesFrom;
	const kinds = new Map(household.recurring.map((item) => [item.id, item.kind]));
	const recurring = forecastRecurringOf(household, settings).map((item): FlagRecurring => {
		const kind = kinds.get(item.id);
		return kind === undefined ? item : { ...item, kind };
	});
	return {
		today,
		entries: entries.filter((entry) => !old(entry)),
		// Only this window of entries is read, so a custom envelope older than it is not judged.
		entriesFrom,
		recurring,
		// Every envelope, archived ones too: archiving a private envelope never un-hides what is private to its owner.
		envelopes: household.everyEnvelope,
		moves: household.moves.map((m) => m.move),
		canaryHits,
		marks,
		markedEntries: entries.filter((entry) => old(entry) && markedIds.has(entry.id)),
	};
}

/**
 * The "look at this later" marks that are ON, newest first, at most {@link MARK_READ_ROWS}: the newest row of a line, when it says
 * marked. The person's name comes from the people table (a person who no longer exists reads "Someone").
 */
export async function marksOn(db: Db, clock: Clock): Promise<FlagMark[]> {
	const later = alias(t.entryFlagMarks, "later");
	const rows = await db
		.select()
		.from(t.entryFlagMarks)
		.where(
			and(
				eq(t.entryFlagMarks.marked, true),
				notExists(
					db
						.select({ one: sql`1` })
						.from(later)
						.where(and(eq(later.entryId, t.entryFlagMarks.entryId), gt(later.id, t.entryFlagMarks.id))),
				),
			),
		)
		.orderBy(desc(t.entryFlagMarks.id))
		.limit(MARK_READ_ROWS);
	if (rows.length === 0) return [];
	const people = await db
		.select({ id: t.people.id, name: t.people.name })
		.from(t.people)
		.where(isNull(t.people.archivedAt));
	const names = new Map(people.map((person) => [person.id, person.name]));
	return rows.flatMap((row): FlagMark[] => {
		const markedOn = dateInZone(new Date(row.requestedAt), clock.timeZone);
		if (!isIsoDate(markedOn)) return [];
		return [
			{
				id: String(row.id),
				entryId: row.entryId,
				markedBy: row.markedBy,
				markedByName: names.get(row.markedBy) ?? "Someone",
				markedOn,
			},
		];
	});
}

/** The prefix an audit line holds: 3 characters at most, or none when the line is not what it should be. */
function prefixOf(after: string | null): string | undefined {
	if (after === null) return undefined;
	try {
		const parsed: unknown = JSON.parse(after);
		if (typeof parsed !== "object" || parsed === null || !("prefix" in parsed)) return undefined;
		const { prefix } = parsed;
		return typeof prefix === "string" && prefix !== "" ? prefix.slice(0, 3) : undefined;
	} catch {
		return undefined;
	}
}

/** The canary tokens caught in the last {@link CANARY_FLAG_DAYS} days, newest first, from the audit lines `bob/canary.ts` writes. */
export async function canaryHitsOf(db: Db, clock: Clock): Promise<FlagCanaryHit[]> {
	const lines = await db
		.select({ id: t.auditLog.id, at: t.auditLog.at, after: t.auditLog.after })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.action, CANARY_ACTION),
				eq(t.auditLog.tableName, CANARY_TABLE),
				eq(t.auditLog.recordId, CANARY_RECORD),
				// A day of slack for the time zone; the exact cut is made on the household's day below.
				gte(t.auditLog.at, addDays(clock.today, -(CANARY_FLAG_DAYS + 1))),
			),
		)
		.orderBy(desc(t.auditLog.id))
		.limit(CANARY_READ_ROWS);
	return lines.flatMap((line): FlagCanaryHit[] => {
		const prefix = prefixOf(line.after);
		const date = dateInZone(new Date(line.at), clock.timeZone);
		if (prefix === undefined || !isIsoDate(date)) return [];
		if (daysBetween(date, clock.today) > CANARY_FLAG_DAYS) return [];
		return [{ id: String(line.id), date, prefix }];
	});
}

/** Every flag raised right now, before any dismissal (what a dismiss or undo id is checked against). */
export async function raisedFlags(db: Db, clock: Clock): Promise<RawFlag[]> {
	const marks = await marksOn(db, clock);
	const household = await loadHousehold(db, {
		entriesFrom: addDays(clock.today, -FLAG_HISTORY_DAYS),
		alsoEntryIds: marks.map((mark) => mark.entryId),
	});
	return computeFlags(flagsInputOf(household, clock.today, await canaryHitsOf(db, clock), marks));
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
		if (hidesOn(row, today)) hidden.add(flagId);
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

/** What a mark press came to: the answer to send, or a request id that was used for something else. */
export type MarkWrite =
	{ readonly kind: "answer"; readonly answer: FlagMarkAnswer } | { readonly kind: "conflict" };

/** The row a request id already wrote on the marks log, if any. */
async function earlierMark(db: Db, requestId: string) {
	const [row] = await db
		.select()
		.from(t.entryFlagMarks)
		.where(eq(t.entryFlagMarks.requestId, requestId))
		.limit(1);
	return row;
}

interface MarkOptions {
	readonly entryId: string;
	readonly marked: boolean;
	readonly requestId: string;
}

/** The answer to a request id that was already used: the same press again is a repeat, anything else a conflict. */
function replayMark(
	row: NonNullable<Awaited<ReturnType<typeof earlierMark>>>,
	options: MarkOptions,
	viewer: Viewer,
): MarkWrite {
	const same = row.entryId === options.entryId && row.marked === options.marked && row.markedBy === viewer.id;
	return same
		? {
				kind: "answer",
				answer: { kind: "done", entryId: options.entryId, marked: options.marked, repeat: true },
			}
		: { kind: "conflict" };
}

/**
 * Puts a "look at this later" mark on a Ledger line, or takes it off: one row on the log (and its audit line, atomically). Either
 * person may, on any line that is on the Ledger (not removed); a line that isn't answers `unknown` and writes nothing. A line already
 * that way (marked and told to mark, or not marked and told to clear) writes nothing and answers as a repeat, so a stale page can't
 * start a second mark and lose the first one's answer. The same request id again is a repeat; one used for something else is a
 * conflict. Never touches the entry.
 */
export async function writeMark(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	options: MarkOptions,
): Promise<MarkWrite> {
	const { entryId, marked, requestId } = options;
	const first = await earlierMark(db, requestId);
	if (first !== undefined) return replayMark(first, options, viewer);
	const [entry] = await db
		.select({ id: t.entries.id })
		.from(t.entries)
		.where(and(eq(t.entries.id, entryId), isNull(t.entries.archivedAt)))
		.limit(1);
	if (entry === undefined) {
		return { kind: "answer", answer: { kind: "unknown", message: MARK_UNKNOWN_WORDS } };
	}
	const [newest] = await db
		.select({ marked: t.entryFlagMarks.marked })
		.from(t.entryFlagMarks)
		.where(eq(t.entryFlagMarks.entryId, entryId))
		.orderBy(desc(t.entryFlagMarks.id))
		.limit(1);
	if ((newest?.marked ?? false) === marked) {
		return { kind: "answer", answer: { kind: "done", entryId, marked, repeat: true } };
	}
	const at = clock.now.toISOString();
	try {
		await db.batch([
			db
				.insert(t.entryFlagMarks)
				.values({ requestId, entryId, marked, markedBy: viewer.id, requestedAt: at }),
			// Who did it and when; never what the line was (no name, amount or note reaches the log).
			db.insert(t.auditLog).values({
				at,
				actorKind: "person",
				actorId: viewer.id,
				action: marked ? "mark" : "unmark",
				tableName: "entry_flag_marks",
				recordId: entryId,
				before: null,
				after: JSON.stringify({ marked }),
			}),
		]);
	} catch (error) {
		// The same request id landing between the read and the write: answer as a repeat would.
		const raced = await earlierMark(db, requestId);
		if (raced === undefined) throw error;
		return replayMark(raced, options, viewer);
	}
	return { kind: "answer", answer: { kind: "done", entryId, marked, repeat: false } };
}
