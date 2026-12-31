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
	bankAccountFacts,
	bankTroublesOf,
	type FlagBankTrouble,
	MARK_LIMIT,
	addDays,
	computeFlags,
	dateInZone,
	daysBetween,
	debtAlerts,
	type DebtBankWatches,
	type Debt,
	flagsFor,
	hidesOn,
	type FlagAskedBy,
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
	MARK_LIMIT_WORDS,
	MARK_UNKNOWN_WORDS,
	type FlagMarkAnswer,
	type FlagWriteAnswer,
} from "@home-budget/core/wire";
import { and, desc, eq, gte, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { CANARY_ACTION, CANARY_RECORD, CANARY_TABLE } from "../bob/canary.ts";
import type { Db } from "../db/index.ts";
import type { FlagDismissalKind } from "../db/enums.ts";
import * as t from "../db/schema.ts";
import { householdSettings } from "../db/settings.ts";
import { loadDebtBank } from "./debt-bank-data.ts";
import { loadDebtRows } from "./debts-data.ts";
import type { Clock, Viewer } from "./env.ts";
import { debtOfRow, loadHousehold, type Household } from "./load.ts";
import { forecastEntriesOf, forecastRecurringOf } from "./model.ts";

/** How many days of entries the flags read: the longest look-back any rule has (90 days) and a margin. */
export const FLAG_HISTORY_DAYS = 120;

/** How long a caught canary token stays raised (MR-246): a month, unless someone dismisses it first. */
export const CANARY_FLAG_DAYS = 30;
/** The most catches read: a flood of them can't make the flags slow, and the flag only says how many days had one. */
const CANARY_READ_ROWS = 500;

/** Ids per `IN (...)` read: D1 allows 100 bound values in a statement. */
const ID_CHUNK = 90;

/**
 * The most marked lines read at once (the newest marks first): D1 allows 100 bound values in a statement, and the household's own
 * read adds one. A new mark is refused at this many, so a mark that is accepted is always one that shows (MR-250).
 */
export const MARK_READ_ROWS = MARK_LIMIT;

/**
 * Which rows of `entry_flag_marks` are a mark that is ON (it needs the table under its own name): the newest row of a line says
 * marked, and the line is still on the Ledger. A mark on a removed line raises nothing, so it neither takes a place in the read nor
 * counts toward {@link MARK_LIMIT}; both use this one test, so what is counted is what is read.
 */
const MARK_IS_ON: SQL = sql`entry_flag_marks.marked = 1
	AND NOT EXISTS (SELECT 1 FROM entry_flag_marks AS later WHERE later.entry_id = entry_flag_marks.entry_id AND later.id > entry_flag_marks.id)
	AND EXISTS (SELECT 1 FROM entries WHERE entries.id = entry_flag_marks.entry_id AND entries.archived_at IS NULL)`;

/** The flags' input from a household read with `entriesFrom` (or whole: only the window is read). */
export function flagsInputOf(
	household: Household,
	today: IsoDate,
	canaryHits: readonly FlagCanaryHit[] = [],
	marks: readonly FlagMark[] = [],
	bankTroubles: readonly FlagBankTrouble[] = [],
	debts: { readonly rows: readonly Debt[]; readonly bank: DebtBankWatches } = { rows: [], bank: {} },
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
			...(row?.movementKind === "savings out" ? { savingsOut: true as const } : {}),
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
		bankTroubles,
		markedEntries: entries.filter((entry) => old(entry) && markedIds.has(entry.id)),
		...debtAlerts(debts.rows, debts.bank, today),
	};
}

/**
 * The "look at this later" marks that are ON ({@link MARK_IS_ON}), newest first, at most {@link MARK_READ_ROWS}. The person's name comes from the people table (a person who no longer exists reads "Someone").
 */
export async function marksOn(db: Db, clock: Clock): Promise<FlagMark[]> {
	const rows = await db
		.select()
		.from(t.entryFlagMarks)
		.where(MARK_IS_ON)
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

/** The connected accounts that need a login or have stopped updating (MR-601), as the last pull that got an answer left them. */
export async function bankTroublesNow(db: Db, clock: Clock): Promise<FlagBankTrouble[]> {
	const rows = await db.select().from(t.bankAccounts);
	return bankTroublesOf(bankAccountFacts(rows), (moment) => dateInZone(new Date(moment), clock.timeZone));
}

/** Every flag raised right now, before any dismissal (what a dismiss or undo id is checked against). */
export async function raisedFlags(db: Db, clock: Clock): Promise<RawFlag[]> {
	const marks = await marksOn(db, clock);
	const household = await loadHousehold(db, {
		entriesFrom: addDays(clock.today, -FLAG_HISTORY_DAYS),
		alsoEntryIds: marks.map((mark) => mark.entryId),
	});
	const debts = {
		rows: (await loadDebtRows(db)).map(debtOfRow),
		bank: await loadDebtBank(db, clock.today),
	};
	return computeFlags(
		flagsInputOf(
			household,
			clock.today,
			await canaryHitsOf(db, clock),
			marks,
			await bankTroublesNow(db, clock),
			debts,
		),
	);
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

/**
 * Who asked the admin to update the recurring amount, for each given flag id (MR-282): the person's id and their name as the people
 * table has it ("Someone" for a person who is gone). Only ids that have an ask are in the map.
 */
export async function askedAmong(db: Db, flagIds: readonly string[]): Promise<Map<string, FlagAskedBy>> {
	const asked = new Map<string, FlagAskedBy>();
	for (let at = 0; at < flagIds.length; at += ID_CHUNK) {
		const rows = await db
			.select({ flagId: t.flagAsks.flagId, byId: t.flagAsks.askedBy, byName: t.people.name })
			.from(t.flagAsks)
			.leftJoin(t.people, eq(t.people.id, t.flagAsks.askedBy))
			.where(inArray(t.flagAsks.flagId, flagIds.slice(at, at + ID_CHUNK)));
		for (const row of rows) asked.set(row.flagId, { byId: row.byId, byName: row.byName ?? "Someone" });
	}
	return asked;
}

/** What one person is sent: the raised flags, minus the dismissed, with what is private to someone else withheld. */
export async function flagsViewFor(db: Db, clock: Clock, viewer: Viewer): Promise<FlagsView> {
	const raised = await raisedFlags(db, clock);
	const ids = raised.map((flag) => flag.id);
	const dismissed = await dismissedAmong(db, ids, clock.today);
	const asked = await askedAmong(
		db,
		raised.filter((flag) => flag.rule === "price-up").map((flag) => flag.id),
	);
	return flagsFor(raised, {
		viewerId: viewer.id,
		viewerIsAdmin: viewer.role === "admin",
		dismissed,
		asked,
		now: clock.now,
		timeZone: clock.timeZone,
	});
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

/** What the answer to a press that changed nothing is: it is a repeat when the line already was that way, or a refusal when the most marks are on. */
async function unwritten(db: Db, entryId: string, marked: boolean): Promise<FlagMarkAnswer> {
	const [newest] = await db
		.select({ marked: t.entryFlagMarks.marked })
		.from(t.entryFlagMarks)
		.where(eq(t.entryFlagMarks.entryId, entryId))
		.orderBy(desc(t.entryFlagMarks.id))
		.limit(1);
	return (newest?.marked ?? false) === marked
		? { kind: "done", entryId, marked, repeat: true }
		: { kind: "unknown", message: MARK_LIMIT_WORDS };
}

/**
 * The two statements of a mark press, in one `db.batch`: the row and its audit line. The row is written only if the newest row for
 * the line still differs from the wanted state (and, for a new mark, fewer than {@link MARK_LIMIT} are on), judged in the statement
 * itself, so two people pressing at once on one line can't both put a mark on (a second mark would be a second flag, and lose the
 * answer to the first). The audit line is written only if the row was (`changes()` is the row statement's count).
 */
function markStatements(
	db: Db,
	args: { entryId: string; marked: boolean; requestId: string; viewer: Viewer; at: string },
): [BatchItem<"sqlite">, BatchItem<"sqlite">] {
	const { entryId, marked, requestId, viewer, at } = args;
	const wanted = marked ? 1 : 0;
	const room = marked
		? sql`AND (SELECT COUNT(*) FROM entry_flag_marks WHERE ${MARK_IS_ON}) < ${MARK_LIMIT}`
		: sql``;
	return [
		db.insert(t.entryFlagMarks).select(
			sql`SELECT NULL, ${requestId}, ${entryId}, ${wanted}, ${viewer.id}, ${at}
				WHERE COALESCE((SELECT marked FROM entry_flag_marks WHERE entry_id = ${entryId} ORDER BY id DESC LIMIT 1), 0) != ${wanted}
				${room}`,
		),
		// Who did it and when; never what the line was (no name, amount or note reaches the log).
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, ${marked ? "mark" : "unmark"}, 'entry_flag_marks', ${entryId}, NULL,
				${JSON.stringify({ marked })}, NULL WHERE changes() = 1`,
		),
	];
}

/**
 * Puts a "look at this later" mark on a Ledger line, or takes it off: one row on the log (and its audit line, atomically). Either
 * person may, on any line that is on the Ledger (not removed); a line that isn't answers `unknown` and writes nothing. A line already
 * that way (marked and told to mark, or not marked and told to clear) writes nothing and answers as a repeat, so a stale page can't
 * start a second mark and lose the first one's answer; the write itself checks that again, so two presses at once can't either. A new
 * mark is refused (`unknown`, with words, nothing written) when {@link MARK_LIMIT} are already on, since a 91st would be accepted and
 * never read (the same statement checks it, so two new marks at 89 can't both land). The same request id again is a repeat; one used for something else is a conflict. Never touches the entry.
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
		await db.batch(markStatements(db, { entryId, marked, requestId, viewer, at }));
	} catch (error) {
		// The same request id landing between the read and the write: answer as a repeat would.
		const raced = await earlierMark(db, requestId);
		if (raced === undefined) throw error;
		return replayMark(raced, options, viewer);
	}
	// The row is there if this press wrote it; if not, someone else's press landed first (the line is already that way), or the
	// last place was taken: say which, and nothing was written.
	if ((await earlierMark(db, requestId)) === undefined) {
		return { kind: "answer", answer: await unwritten(db, entryId, marked) };
	}
	return { kind: "answer", answer: { kind: "done", entryId, marked, repeat: false } };
}

/** The row a request id already wrote on the asks log, if any. */
async function earlierAsk(db: Db, requestId: string) {
	const [row] = await db.select().from(t.flagAsks).where(eq(t.flagAsks.requestId, requestId)).limit(1);
	return row;
}

interface AskOptions {
	readonly flagId: string;
	readonly requestId: string;
}

/** The answer to a request id that was already used: the same press again is a repeat, anything else a conflict. */
function replayAsk(
	row: NonNullable<Awaited<ReturnType<typeof earlierAsk>>>,
	options: AskOptions,
	viewer: Viewer,
): FlagWrite {
	return row.flagId === options.flagId && row.askedBy === viewer.id
		? { kind: "answer", answer: { kind: "done", flagId: options.flagId, repeat: true } }
		: { kind: "conflict" };
}

/**
 * A Member asks the admin to update the recurring amount behind a price that went up (MR-282): one row on the asks log and its audit
 * line, atomically. Only a price-up flag the rules raise right now can be asked about (any other id, or one nothing raises, answers
 * `unknown` and writes nothing). A flag that already has an ask, by anyone, writes nothing and answers as a repeat, so the admin is
 * told once; the statement itself checks that, so two presses at once write one row. It never changes the Recurring page or the flag's
 * answer: the admin still presses Yes or No.
 */
export async function writeAsk(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	options: AskOptions,
): Promise<FlagWrite> {
	const { flagId, requestId } = options;
	const first = await earlierAsk(db, requestId);
	if (first !== undefined) return replayAsk(first, options, viewer);
	const raised = await raisedFlags(db, clock);
	if (!raised.some((flag) => flag.id === flagId && flag.rule === "price-up")) {
		return { kind: "answer", answer: { kind: "unknown", message: FLAG_UNKNOWN_WORDS } };
	}
	const at = clock.now.toISOString();
	try {
		await db.batch([
			db.insert(t.flagAsks).select(
				sql`SELECT NULL, ${requestId}, ${flagId}, ${viewer.id}, ${at}
					WHERE NOT EXISTS (SELECT 1 FROM flag_asks WHERE flag_id = ${flagId})`,
			),
			// Who asked and when; never what the flag was (no name or amount reaches the log).
			db
				.insert(t.auditLog)
				.select(
					sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'ask', 'flag_asks', ${flagId}, NULL, '{}', NULL WHERE changes() = 1`,
				),
		]);
	} catch (error) {
		// The same request id landing between the read and the write: answer as a repeat would.
		const raced = await earlierAsk(db, requestId);
		if (raced === undefined) throw error;
		return replayAsk(raced, options, viewer);
	}
	// Written by this press or not (someone else's ask landed first): either way the admin has been asked once.
	return {
		kind: "answer",
		answer: { kind: "done", flagId, repeat: (await earlierAsk(db, requestId)) === undefined },
	};
}
