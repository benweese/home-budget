/**
 * The writes behind the College page (MR-560 to MR-566): add a kid, change one, remove (archive) one, and save the household's
 * assumptions. Admin only (the route calls `requireAdmin` first). Core decides what may be saved (`collegeKidCheck`,
 * `collegeAssumptionsCheck`, run here on the Worker's own day); this file persists exactly that, in one `db.batch`: a guarded
 * audit line, then the change only while that line exists. A repeat of the same request id gets the first answer back and writes
 * nothing; the same id for something else, or from someone else, is a 409. A change from a page that read an older row is
 * `stale`, in SQL as well.
 *
 * The audit lines hold no content: who, when, which row, the request id, a hash of what was asked and the answer. Never a name,
 * a birth month or an amount.
 */

import {
	collegeAssumptionsCheck,
	collegeAssumptionsPriced,
	collegeKidCheck,
	collegeKidPriced,
	COLLEGE_MAX_KIDS,
	type CollegeAssumptionsInput,
	type CollegeKidFields,
	type CollegeKidInput,
} from "@home-budget/core";
import {
	collegeAssumptionsResultSchema,
	collegeKidResultSchema,
	COLLEGE_CHECK_WORDS,
	COLLEGE_FULL_WORDS,
	COLLEGE_SAVED_WORDS,
	COLLEGE_GONE_WORDS,
	COLLEGE_STALE_WORDS,
	type CollegeAssumptionsResult,
	type CollegeKidResult,
} from "@home-budget/core/wire";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import {
	ASSUMPTIONS_ID,
	assumptionsOfRow,
	kidOfRow,
	loadAssumptionsRow,
	loadKidRows,
	NO_ASSUMPTIONS_BASIS,
	type CollegeKidRecord,
} from "./college-data.ts";
import { USED } from "./debt-writes.ts";
import { sha256 } from "./sha256.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new kid gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const kidIdFor = (requestId: string): string => `college-${requestId}`;

const TABLES = sql`table_name IN ('college_kids', 'college_assumptions')`;

interface Press {
	readonly db: Db;
	readonly clock: Clock;
	readonly viewer: Viewer;
	readonly requestId: string;
}

/** The first answer a request id got, or undefined when it has none yet. */
async function replayOf<S extends z.ZodType>(
	press: Press,
	hash: string,
	answer: S,
): Promise<z.output<S> | undefined> {
	const line = await press.db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(and(TABLES, sql`json_extract(${t.auditLog.after}, '$.requestId') = ${press.requestId}`))
		.get();
	if (line === undefined) return undefined;
	const used = new ApiError(409, "conflict", USED);
	if (line.actorId !== press.viewer.id) throw used;
	let parsed: unknown;
	try {
		parsed = line.after === null ? undefined : JSON.parse(line.after);
	} catch {
		parsed = undefined;
	}
	if (typeof parsed !== "object" || parsed === null) throw used;
	if (!("request" in parsed) || parsed.request !== hash) throw used;
	const result = answer.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE ${TABLES} AND json_extract(after, '$.requestId') = ${requestId})`;

/** This request's audit line for the row, written at this moment. */
const lineWritten = (table: string, id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = ${table} AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/**
 * Runs the batch (the audit line, then the change). Returns the answer when the change was made, the first answer when a second
 * copy of this press got there first, or `otherwise()` when the guard wrote nothing.
 */
async function persist<S extends z.ZodType>(
	press: Press,
	hash: string,
	schema: S,
	statements: [BatchItem<"sqlite">, BatchItem<"sqlite">],
	answer: z.output<S>,
	otherwise: () => z.output<S>,
): Promise<z.output<S>> {
	let results: unknown[];
	try {
		results = await press.db.batch(statements);
	} catch (error) {
		const raced = await replayOf(press, hash, schema);
		if (raced === undefined) throw error;
		return raced;
	}
	const changed = results.at(1);
	if (Array.isArray(changed) && changed.length > 0) return answer;
	return (await replayOf(press, hash, schema)) ?? otherwise();
}

const staleKid = (): CollegeKidResult => ({ result: "stale", message: COLLEGE_STALE_WORDS });
const full = (): CollegeKidResult => ({
	result: "refused",
	message: COLLEGE_FULL_WORDS,
	errors: {},
	first: null,
});

/** The values a kid's row holds, from core's checked and priced fields. */
const columnsOf = (kid: CollegeKidFields) => ({
	name: kid.name,
	birthYear: kid.birthYear,
	birthMonth: kid.birthMonth,
	goal: kid.goal,
	startYear: kid.startYear ?? null,
	balanceCents: kid.balanceCents,
	balanceAsOf: kid.balanceAsOf,
	monthlyCents: kid.monthlyCents,
	yearCostCents: kid.yearCostCents ?? null,
	yearCostPriceYear: kid.yearCostPriceYear ?? null,
});

/**
 * Adds a kid on the College page (Admin only): checked by core, saved once per request id, refused when the list
 * is full.
 */
export async function addKid(press: Press, input: CollegeKidInput): Promise<CollegeKidResult> {
	const { db, clock, viewer, requestId } = press;
	const hash = await sha256(JSON.stringify(["add", input]));
	const first = await replayOf(press, hash, collegeKidResultSchema);
	if (first !== undefined) return first;
	const checked = collegeKidCheck(input, clock.today);
	if (!checked.ok) {
		return { result: "refused", message: COLLEGE_CHECK_WORDS, errors: checked.errors, first: checked.first };
	}
	if ((await loadKidRows(db)).length >= COLLEGE_MAX_KIDS) return full();
	const id = kidIdFor(requestId);
	const at = clock.now.toISOString();
	const k = columnsOf(collegeKidPriced(checked.kid, undefined, clock.today));
	const answer: CollegeKidResult = { result: "saved", kidId: id, message: COLLEGE_SAVED_WORDS };
	return persist(
		press,
		hash,
		collegeKidResultSchema,
		[
			db.insert(t.auditLog).select(
				sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'college_kids', ${id}, NULL,
					${JSON.stringify({ requestId, request: hash, answer })}, NULL
					WHERE ${requestUnseen(requestId)}
					AND (SELECT count(*) FROM college_kids WHERE archived_at IS NULL) < ${COLLEGE_MAX_KIDS}`,
			),
			db
				.insert(t.collegeKids)
				.select(
					sql`SELECT ${id}, ${k.name}, ${k.birthYear}, ${k.birthMonth}, ${k.goal}, ${k.startYear}, ${k.balanceCents},
						${k.balanceAsOf}, ${k.monthlyCents}, ${k.yearCostCents}, ${k.yearCostPriceYear}, ${viewer.id}, ${at}, ${at},
						NULL, ${checked.last4 ?? null}, '', 0
						WHERE ${lineWritten("college_kids", id, requestId, at)}`,
				)
				.returning({ id: t.collegeKids.id }),
		],
		answer,
		// Nothing written and no earlier copy of this press: the list filled up between the check and the insert.
		full,
	);
}

/** The audit line and the row change for one kid, only while the row is as the page read it. */
async function changeKid(
	press: Press,
	hash: string,
	kidId: string,
	basis: string,
	set: Partial<typeof t.collegeKids.$inferInsert>,
): Promise<CollegeKidResult> {
	const { db, clock, viewer, requestId } = press;
	const at = clock.now.toISOString();
	const answer: CollegeKidResult = { result: "saved", kidId, message: COLLEGE_SAVED_WORDS };
	return persist(
		press,
		hash,
		collegeKidResultSchema,
		[
			auditWhen(
				db,
				{
					at,
					actorId: viewer.id,
					action: "update",
					table: "college_kids",
					recordId: kidId,
					before: {},
					after: { requestId, request: hash, answer },
				},
				sql`EXISTS (SELECT 1 FROM college_kids WHERE id = ${kidId} AND updated_at = ${basis} AND archived_at IS NULL)
					AND ${requestUnseen(requestId)}`,
			),
			db
				.update(t.collegeKids)
				.set({ ...set, updatedAt: at })
				.where(
					and(
						eq(t.collegeKids.id, kidId),
						eq(t.collegeKids.updatedAt, basis),
						isNull(t.collegeKids.archivedAt),
						lineWritten("college_kids", kidId, requestId, at),
					),
				)
				.returning({ id: t.collegeKids.id }),
		],
		answer,
		staleKid,
	);
}

/** The row a change to `kidId` read at `basis` would change, or why it can't go ahead. */
async function kidAt(
	db: Db,
	kidId: string,
	basis: string,
): Promise<{ readonly row: CollegeKidRecord } | { readonly problem: CollegeKidResult }> {
	const row = (await loadKidRows(db)).find((r) => r.id === kidId);
	if (row === undefined) return { problem: { result: "gone", message: COLLEGE_GONE_WORDS } };
	return row.updatedAt === basis ? { row } : { problem: staleKid() };
}

/** Saves changes to a kid (Admin only). `basis` is the row's version the page read; a newer one answers `stale`. */
export async function editKid(
	press: Press,
	kidId: string,
	basis: string,
	input: CollegeKidInput,
): Promise<CollegeKidResult> {
	const hash = await sha256(JSON.stringify(["edit", kidId, basis, input]));
	const first = await replayOf(press, hash, collegeKidResultSchema);
	if (first !== undefined) return first;
	const found = await kidAt(press.db, kidId, basis);
	if ("problem" in found) return found.problem;
	const checked = collegeKidCheck(input, press.clock.today);
	if (!checked.ok) {
		return { result: "refused", message: COLLEGE_CHECK_WORDS, errors: checked.errors, first: checked.first };
	}
	const priced = collegeKidPriced(checked.kid, kidOfRow(found.row), press.clock.today);
	const last4 = checked.last4 ?? null;
	const relinked = found.row.last4 !== last4;
	const typed =
		found.row.balanceCents !== priced.balanceCents || found.row.balanceAsOf !== priced.balanceAsOf;
	return changeKid(press, hash, kidId, basis, {
		...columnsOf(priced),
		last4,
		// The bank account is left alone unless the last 4 changed: a pull may have just filled it in (MR-567).
		...(relinked ? { bankAccountId: "" } : {}),
		...(typed || relinked ? { balanceFromBank: false } : {}),
	});
}

/** Removes a kid from the list. The row stays, with the day it was removed. */
export async function removeKid(press: Press, kidId: string, basis: string): Promise<CollegeKidResult> {
	const hash = await sha256(JSON.stringify(["remove", kidId, basis]));
	const first = await replayOf(press, hash, collegeKidResultSchema);
	if (first !== undefined) return first;
	const found = await kidAt(press.db, kidId, basis);
	if ("problem" in found) return found.problem;
	return changeKid(press, hash, kidId, basis, { archivedAt: press.clock.now.toISOString() });
}

/** Saves the household's assumptions: the first save inserts the one row, later ones change it in place. */
export async function saveAssumptions(
	press: Press,
	basis: string,
	input: CollegeAssumptionsInput,
): Promise<CollegeAssumptionsResult> {
	const { db, clock, viewer, requestId } = press;
	const hash = await sha256(JSON.stringify(["assumptions", basis, input]));
	const first = await replayOf(press, hash, collegeAssumptionsResultSchema);
	if (first !== undefined) return first;
	const stale = (): CollegeAssumptionsResult => ({ result: "stale", message: COLLEGE_STALE_WORDS });
	const row = await loadAssumptionsRow(db);
	if ((row?.updatedAt ?? NO_ASSUMPTIONS_BASIS) !== basis) return stale();
	const checked = collegeAssumptionsCheck(input);
	if (!checked.ok) {
		return { result: "refused", message: COLLEGE_CHECK_WORDS, errors: checked.errors, first: checked.first };
	}
	const a = collegeAssumptionsPriced(checked.assumptions, assumptionsOfRow(row), clock.today);
	const at = clock.now.toISOString();
	const answer: CollegeAssumptionsResult = { result: "saved", message: COLLEGE_SAVED_WORDS };
	const unchanged =
		row === undefined
			? sql`NOT EXISTS (SELECT 1 FROM college_assumptions)`
			: sql`EXISTS (SELECT 1 FROM college_assumptions WHERE id = ${ASSUMPTIONS_ID} AND updated_at = ${basis})`;
	const written = lineWritten("college_assumptions", ASSUMPTIONS_ID, requestId, at);
	const line = auditWhen(
		db,
		{
			at,
			actorId: viewer.id,
			action: row === undefined ? "create" : "update",
			table: "college_assumptions",
			recordId: ASSUMPTIONS_ID,
			before: {},
			after: { requestId, request: hash, answer },
		},
		sql`${unchanged} AND ${requestUnseen(requestId)}`,
	);
	const change =
		row === undefined
			? db
					.insert(t.collegeAssumptions)
					.select(
						sql`SELECT ${ASSUMPTIONS_ID}, ${a.growthBp}, ${a.costIncreaseBp}, ${a.fourYearCents}, ${a.twoYearCents},
							${a.fourYearPriceYear}, ${a.twoYearPriceYear}, ${viewer.id}, ${at} WHERE ${written}`,
					)
					.returning({ id: t.collegeAssumptions.id })
			: db
					.update(t.collegeAssumptions)
					.set({ ...a, setBy: viewer.id, updatedAt: at })
					.where(
						and(
							eq(t.collegeAssumptions.id, ASSUMPTIONS_ID),
							eq(t.collegeAssumptions.updatedAt, basis),
							written,
						),
					)
					.returning({ id: t.collegeAssumptions.id });
	return persist(press, hash, collegeAssumptionsResultSchema, [line, change], answer, stale);
}
