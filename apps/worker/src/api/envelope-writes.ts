/**
 * The writes behind the Envelopes page (MR-130 to MR-133): a new custom or fund envelope, a change to one, closing and
 * reopening. Like `alias-writes.ts`: core decides (`envelopeFormCheck`, `reopenCheck`), this file persists exactly that in one
 * `db.batch`, with one audit line that also keeps the request id, what was asked and the answer, so a repeat of the same request
 * gets the first answer back and writes nothing. Nothing is deleted: a close sets `closed_on`, a reopen clears it.
 *
 * A change goes through only while the envelope's history still holds the line count the person saw (its `version`): the audit
 * line is written only then, and the row's UPDATE only when that line was written, so two presses can't both win and a stale
 * save writes nothing. A new envelope's id is made from the request id, so two copies of one press insert once.
 */

import {
	envelopeSummary,
	shouldAutoClose,
	type EditorKind,
	type FundGoalTarget,
	type IsoDate,
} from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";
import { loadHousehold } from "./load.ts";

/** The id a new envelope gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const envelopeIdFor = (requestId: string): string => `env-req-${requestId}`;

/** The fields a save changes, as stored: no field is ever `undefined`. */
export interface EnvelopeFields {
	readonly name: string;
	readonly kind: EditorKind;
	readonly customStart: IsoDate;
	readonly customEnd: IsoDate;
	readonly customCents: number;
	readonly private: boolean;
}

const USED = "That request id was already used for something else. Make a new request.";

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made
 * it (someone else's repeat is a 409), and to one request: the same id with other changes, another envelope or the other
 * button is a 409 too. `request` says what was asked (compared as text).
 */
export async function replayEnvelope<S extends z.ZodType>(
	db: Db,
	requestId: string,
	viewer: Viewer,
	request: string,
	answer: S,
): Promise<z.output<S> | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "envelopes"),
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
			),
		)
		.get();
	if (line === undefined) return undefined;
	const used = new ApiError(409, "conflict", USED);
	if (line.actorId !== viewer.id) throw used;
	let parsed: unknown;
	try {
		parsed = line.after === null ? undefined : JSON.parse(line.after);
	} catch {
		parsed = undefined;
	}
	if (typeof parsed !== "object" || parsed === null) throw used;
	if (!("request" in parsed) || parsed.request !== request) throw used;
	const result = answer.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

/** This request's audit line for the envelope, written at this moment. */
export const lineWritten = (id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'envelopes' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
export const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'envelopes' AND json_extract(after, '$.requestId') = ${requestId})`;

/** SQL condition: the envelope is still there and not archived, so a write to it may go ahead. */
export const activeRow = (id: string) =>
	sql`EXISTS (SELECT 1 FROM envelopes WHERE id = ${id} AND archived_at IS NULL)`;

/** The envelope's history still holds exactly the lines the person saw. */
export const atVersion = (id: string, version: number) =>
	sql`(SELECT COUNT(*) FROM audit_log WHERE table_name = 'envelopes' AND record_id = ${id}) = ${version}`;

interface Common {
	readonly requestId: string;
	/** What was asked, as `replayEnvelope` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** A new custom or fund envelope that core accepted (Envelopes page, either person, MR-132). */
export interface NewEnvelopeWrite extends Common {
	readonly fields: EnvelopeFields;
	readonly tag: string;
}

/** Inserts a new custom envelope and its audit line. Returns the new id. A second copy of the request throws (the id is taken). */
export async function persistNewEnvelope(db: Db, write: NewEnvelopeWrite): Promise<string> {
	const { requestId, request, viewer, clock, fields, tag, answer } = write;
	const id = envelopeIdFor(requestId);
	const at = clock.now.toISOString();
	await db.batch([
		db.insert(t.envelopes).values({
			id,
			name: fields.name,
			tag,
			kind: fields.kind,
			cadence: "custom",
			customStart: fields.customStart,
			customEnd: fields.customEnd,
			customCents: fields.customCents,
			private: fields.private,
			builtIn: false,
			createdBy: viewer.id,
			createdAt: at,
		}),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: "envelopes",
			recordId: id,
			before: null,
			after: JSON.stringify({ ...fields, tag, requestId, request, answer }),
		}),
	]);
	return id;
}

/** What a change writes: the new values and the old ones, for the audit line. */
interface Change {
	readonly action: "update" | "close" | "reopen";
	readonly set: Partial<typeof t.envelopes.$inferInsert>;
	readonly before: unknown;
	readonly after: object;
}

/** A change to an envelope (edit, close, reopen or fund goal), refused when its history moved past `version`. */
export interface ChangeEnvelopeWrite extends Common {
	readonly id: string;
	/** The `version` the person was looking at. */
	readonly version: number;
	readonly change: Change;
}

/**
 * Changes an active envelope, with its audit line, while its history is still at `version`. Returns false when nothing was
 * written (the envelope is gone or archived, it changed since, or this request's line already exists).
 */
export async function persistEnvelopeChange(db: Db, write: ChangeEnvelopeWrite): Promise<boolean> {
	const { id, version, requestId, request, viewer, clock, change, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: change.action,
				table: "envelopes",
				recordId: id,
				before: change.before,
				after: { ...change.after, requestId, request, answer },
			},
			sql`${activeRow(id)} AND ${requestUnseen(requestId)} AND ${atVersion(id, version)}`,
		),
		db
			.update(t.envelopes)
			.set(change.set)
			.where(and(eq(t.envelopes.id, id), isNull(t.envelopes.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.envelopes.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** The change a save makes (custom envelopes only). */
export const updateChange = (before: EnvelopeFields, fields: EnvelopeFields): Change => ({
	action: "update",
	set: {
		name: fields.name,
		kind: fields.kind,
		customStart: fields.customStart,
		customEnd: fields.customEnd,
		customCents: fields.customCents,
		private: fields.private,
		// A goal belongs to a fund (MR-320): an envelope made a budget carries none.
		...(fields.kind === "fund" ? {} : { fundTargetCents: null, fundTargetDate: null }),
	},
	before,
	after: fields,
});

/** Setting or clearing a fund's goal (MR-320): the amount and day replace what was there (null = none). */
export const goalChange = (before: FundGoalTarget | undefined, goal: FundGoalTarget | null): Change => ({
	action: "update",
	set: { fundTargetCents: goal?.cents ?? null, fundTargetDate: goal?.date ?? null },
	before: { goal: before ?? null },
	after: { goal },
});

/** Closing: the closed day is today. */
export const closeChange = (today: IsoDate): Change => ({
	action: "close",
	set: { closedOn: today },
	before: { closedOn: null },
	after: { closedOn: today },
});

/** Reopening clears the closed day. */
export const reopenChange = (closedOn: IsoDate): Change => ({
	action: "reopen",
	set: { closedOn: null },
	before: { closedOn },
	after: { closedOn: null },
});

/**
 * Closes an envelope that has nothing left, by itself (the system, not a person): one audit line and the closed day, only while
 * it is still open. Returns whether it closed.
 */
export async function persistAutoClose(db: Db, id: string, clock: Clock): Promise<boolean> {
	const at = clock.now.toISOString();
	const open = sql`EXISTS (SELECT 1 FROM envelopes WHERE id = ${id} AND archived_at IS NULL AND closed_on IS NULL AND built_in = 0)`;
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'system', NULL, 'close', 'envelopes', ${id},
				${JSON.stringify({ closedOn: null })}, ${JSON.stringify({ closedOn: clock.today, auto: true })}, NULL WHERE ${open}`,
		),
		db
			.update(t.envelopes)
			.set({ closedOn: clock.today })
			.where(
				and(
					eq(t.envelopes.id, id),
					isNull(t.envelopes.archivedAt),
					isNull(t.envelopes.closedOn),
					sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'envelopes' AND record_id = ${id} AND at = ${at} AND actor_kind = 'system')`,
				),
			)
			.returning({ id: t.envelopes.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const closed = results.at(1);
	return Array.isArray(closed) && closed.length > 0;
}

/**
 * Closes each open custom budget envelope with nothing left (core's `shouldAutoClose`), by itself. Run after anything that can use
 * one up: a save, close or reopen on the Envelopes page, and a charge added from the pages. A fund never closes by itself.
 */
export async function closeUsedUpEnvelopes(db: Db, clock: Clock): Promise<void> {
	const household = await loadHousehold(db);
	const moves = household.moves.map((m) => m.move);
	for (const envelope of household.envelopes) {
		if (envelope.cadence.kind !== "custom") continue;
		const summary = envelopeSummary(
			envelope,
			envelope.cadence.start,
			clock.today,
			household.entries,
			moves,
			household.envelopes,
		);
		if (summary !== undefined && shouldAutoClose(envelope, summary))
			await persistAutoClose(db, envelope.id, clock);
	}
}
