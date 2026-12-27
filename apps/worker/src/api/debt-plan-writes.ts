/**
 * The writes behind the debt management plan (MR-480 to MR-483, ADR 0039): set it up, change it, end it. Admin only (the route calls
 * `requireAdmin` first). The pattern is `debt-writes.ts`'s, so read that first: one `db.batch` with a guarded audit line, then the change
 * only while that line exists; idempotent on the request id (a repeat of one press gets the first answer, the same id for something else
 * or from someone else is a 409); a plan changed since the page read it (`basis` is its `updated_at`) is `stale` in SQL as well as in
 * the check. The audit lines are content-free: ids, the plan's status, the bill's id, the request id, a hash of what was asked and the
 * answer, never the plan's name.
 *
 * - **Set up:** one active plan at most (the table's unique index says so too), a name (`debtPlanCheck`), and optionally one existing
 *   bill: active, not a paycheck, not another debt's and not another plan's. Nothing here makes a recurring item.
 * - **Change:** the name and the bill (left out keeps it, null unlinks it). An ended plan is final.
 * - **End:** refused while any debt enrolled in it is still active (the page says "mark every debt in it paid off first"). It ends
 *   the plan's bill with the Recurring page's own writers, as paying off a debt does (`endPayment`: its last day is today, or it is
 *   removed when it has not started), then sets the plan's status and day. The bill is ended first, so if the plan's own write loses a
 *   race a retry finds the bill already ended and finishes the plan (the same known limit as a debt marked paid off). The open-debt
 *   check is made again right before the bill is ended, and if a debt was put in the plan after that (the plan's own write is guarded
 *   in SQL and refuses), the answer says the plan stays active with its bill already ended, so the page never claims a plain "stale".
 */

import { debtPlanCheck, type IsoDate, type PlanRolloverOrder } from "@home-budget/core";
import {
	DEBT_PLAN_ENDED_WORDS,
	DEBT_PLAN_GONE_WORDS,
	DEBT_PLAN_OPEN_WORDS,
	DEBT_PLAN_STALE_BILL_ENDED_WORDS,
	DEBT_PLAN_STALE_WORDS,
	DEBT_PLAN_TAKEN_WORDS,
	debtPlanWriteResultSchema,
	type DebtPlanWriteResult,
} from "@home-budget/core/wire";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { auditCreate, endPayment, USED, type Common } from "./debt-writes.ts";
import { sha256 } from "./sha256.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";
import { loadRecurringSnapshot } from "./recurring-data.ts";

/** The id a new plan gets from the request that made it; its own prefix, so it never meets a debt's. */
export const debtPlanIdFor = (requestId: string): string => `debt-plan-${requestId}`;

const SAVED = "Saved.";
const CHECK_WORDS = "Some of what you entered needs another look.";
const LINK_WORDS = {
	gone: "That payment is not on the Recurring items list any more.",
	income: "A paycheck or other money in can't be the payment on a plan. Pick a bill, or leave this blank.",
	debt: "A debt already uses that payment.",
	plan: "Another plan already uses that payment.",
	unusable: "That payment can't be used any more.",
} as const;

type PlanRow = typeof t.debtPlans.$inferSelect;

const loadPlanRow = (db: Db, id: string): Promise<PlanRow | undefined> =>
	db.select().from(t.debtPlans).where(eq(t.debtPlans.id, id)).get();

/** The first answer a request id got, or undefined when it has none yet. */
async function replayOf(
	db: Db,
	requestId: string,
	viewer: Viewer,
	requestHash: string,
): Promise<DebtPlanWriteResult | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "debt_plans"),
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
	if (!("request" in parsed) || parsed.request !== requestHash) throw used;
	const result = debtPlanWriteResultSchema.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

const refusedName = (error: string): DebtPlanWriteResult => ({
	result: "refused",
	message: CHECK_WORDS,
	errors: { name: error },
	first: "name",
});
const refusedLink = (message: string): DebtPlanWriteResult => ({
	result: "refused",
	message: CHECK_WORDS,
	errors: { recurring: message },
	first: "recurring",
});
const refusedWith = (message: string): DebtPlanWriteResult => ({
	result: "refused",
	message,
	errors: {},
	first: null,
});

/** The bill as asked, checked now: active, a bill (not a paycheck), and no debt's or other plan's. */
async function linkProblem(
	db: Db,
	clock: Clock,
	recurringId: string,
	exceptPlanId: string | undefined,
): Promise<string | undefined> {
	const item = (await loadRecurringSnapshot(db, clock)).items.find((i) => i.id === recurringId);
	if (item === undefined) return LINK_WORDS.gone;
	if (item.kind === "income" || item.paycheck !== undefined) return LINK_WORDS.income;
	const debt = await db
		.select({ id: t.debts.id })
		.from(t.debts)
		.where(eq(t.debts.recurringId, recurringId))
		.get();
	if (debt !== undefined) return LINK_WORDS.debt;
	const other = await db
		.select({ id: t.debtPlans.id })
		.from(t.debtPlans)
		.where(eq(t.debtPlans.recurringId, recurringId))
		.get();
	if (other !== undefined && other.id !== exceptPlanId) return LINK_WORDS.plan;
	return undefined;
}

/** The SQL twin of {@link linkProblem}, for a NEW link only (a link the plan already holds is left alone). */
const linkStillOk = (recurringId: string | null, planId: string, isNew: boolean) =>
	recurringId === null || !isNew
		? sql`1`
		: sql`EXISTS (SELECT 1 FROM recurring WHERE id = ${recurringId} AND archived_at IS NULL)
			AND NOT EXISTS (SELECT 1 FROM debts WHERE recurring_id = ${recurringId})
			AND NOT EXISTS (SELECT 1 FROM debt_plans WHERE recurring_id = ${recurringId} AND id <> ${planId})`;

const lineWritten = (id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'debt_plans' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'debt_plans' AND json_extract(after, '$.requestId') = ${requestId})`;

/** Runs a batch; a second copy of one press (or a lost race) answers with the first answer, else the error stands. */
async function runBatch(
	c: Common,
	hash: string,
	statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
): Promise<unknown[] | DebtPlanWriteResult> {
	try {
		return await c.db.batch(statements);
	} catch (error) {
		const raced = await replayOf(c.db, c.requestId, c.viewer, hash);
		if (raced === undefined) throw error;
		return raced;
	}
}

const isResult = (value: unknown[] | DebtPlanWriteResult): value is DebtPlanWriteResult =>
	!Array.isArray(value);

/** Sets up the plan. `refused` says which field, or (a plan already active) says it in words. */
export async function createPlan(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	name: string,
	recurringId: string | null,
	rolloverOrder: PlanRolloverOrder = "smallest_balance",
): Promise<DebtPlanWriteResult> {
	// The order joins the hash only when it is not the default, so a request that never named it hashes as it always did.
	const hash = await sha256(
		JSON.stringify(
			rolloverOrder === "smallest_balance"
				? ["plan-add", name, recurringId]
				: ["plan-add", name, recurringId, rolloverOrder],
		),
	);
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const checked = debtPlanCheck({ name });
	if (!checked.ok) return refusedName(checked.error);
	const active = await db
		.select({ id: t.debtPlans.id })
		.from(t.debtPlans)
		.where(eq(t.debtPlans.status, "active"))
		.get();
	if (active !== undefined) return refusedWith(DEBT_PLAN_TAKEN_WORDS);
	const id = debtPlanIdFor(requestId);
	if (recurringId !== null) {
		const problem = await linkProblem(db, clock, recurringId, undefined);
		if (problem !== undefined) return refusedLink(problem);
	}
	const at = clock.now.toISOString();
	const answer: DebtPlanWriteResult = { result: "saved", planId: id, message: SAVED };
	const common: Common = { db, clock, viewer, requestId };
	const done = await runBatch(common, hash, [
		auditCreate(
			db,
			{
				at,
				actorId: viewer.id,
				recordId: id,
				table: "debt_plans",
				after: { status: "active", recurringId, rolloverOrder, requestId, request: hash, answer },
			},
			sql`${requestUnseen(requestId)} AND ${linkStillOk(recurringId, id, true)}
				AND NOT EXISTS (SELECT 1 FROM debt_plans WHERE status = 'active')`,
		),
		// The columns are in the table's order.
		db.insert(t.debtPlans).select(
			sql`SELECT ${id}, ${checked.name}, ${recurringId}, 'active', NULL, ${viewer.id}, ${at}, ${at}, ${rolloverOrder}
				WHERE ${lineWritten(id, requestId, at)}`,
		),
	]);
	if (isResult(done)) return done;
	const saved = await loadPlanRow(db, id);
	if (saved !== undefined) return answer;
	// The guarded audit line wrote nothing: another plan became active, or the bill was taken, in between.
	const nowActive = await db
		.select({ id: t.debtPlans.id })
		.from(t.debtPlans)
		.where(eq(t.debtPlans.status, "active"))
		.get();
	return nowActive === undefined ? refusedLink(LINK_WORDS.unusable) : refusedWith(DEBT_PLAN_TAKEN_WORDS);
}

/** Changes the active plan's name or bill. `recurringId` undefined keeps the bill, null unlinks it. */
export async function editPlan(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	planId: string,
	basis: string,
	name: string,
	recurringId: string | null | undefined,
	rolloverOrder?: PlanRolloverOrder,
): Promise<DebtPlanWriteResult> {
	const hash = await sha256(
		JSON.stringify(
			rolloverOrder === undefined
				? ["plan-edit", planId, basis, name, recurringId ?? "keep"]
				: ["plan-edit", planId, basis, name, recurringId ?? "keep", rolloverOrder],
		),
	);
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await loadPlanRow(db, planId);
	if (row === undefined) return { result: "gone", message: DEBT_PLAN_GONE_WORDS };
	if (row.status === "ended") return refusedWith(DEBT_PLAN_ENDED_WORDS);
	if (row.updatedAt !== basis) return { result: "stale", message: DEBT_PLAN_STALE_WORDS };
	const checked = debtPlanCheck({ name });
	if (!checked.ok) return refusedName(checked.error);
	const link = recurringId === undefined ? row.recurringId : recurringId;
	const order = rolloverOrder ?? row.rolloverOrder;
	const linkIsNew = link !== null && link !== row.recurringId;
	if (link !== null && linkIsNew) {
		const problem = await linkProblem(db, clock, link, planId);
		if (problem !== undefined) return refusedLink(problem);
	}
	const at = clock.now.toISOString();
	const answer: DebtPlanWriteResult = { result: "saved", planId, message: SAVED };
	const common: Common = { db, clock, viewer, requestId };
	const stillSo = sql`EXISTS (SELECT 1 FROM debt_plans WHERE id = ${planId} AND updated_at = ${basis} AND status = 'active')`;
	const done = await runBatch(common, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "debt_plans",
				recordId: planId,
				before: { status: row.status, recurringId: row.recurringId, rolloverOrder: row.rolloverOrder },
				after: {
					status: "active",
					recurringId: link,
					rolloverOrder: order,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`${stillSo} AND ${requestUnseen(requestId)} AND ${linkStillOk(link, planId, linkIsNew)}`,
		),
		db
			.update(t.debtPlans)
			.set({ name: checked.name, recurringId: link, rolloverOrder: order, updatedAt: at })
			.where(
				and(
					eq(t.debtPlans.id, planId),
					eq(t.debtPlans.updatedAt, basis),
					eq(t.debtPlans.status, "active"),
					lineWritten(planId, requestId, at),
				),
			)
			.returning({ id: t.debtPlans.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0
		? answer
		: { result: "stale", message: DEBT_PLAN_STALE_WORDS };
}

/** Ends the plan: only when every debt enrolled in it is paid off. Ends its bill too (today, or removed when not started). */
export async function endPlan(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	planId: string,
	basis: string,
	/** A seam for the tests: runs after the bill was ended and before the plan's own write, where a race would land. */
	betweenWrites?: () => Promise<void>,
): Promise<DebtPlanWriteResult> {
	const hash = await sha256(JSON.stringify(["plan-end", planId, basis]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await loadPlanRow(db, planId);
	if (row === undefined) return { result: "gone", message: DEBT_PLAN_GONE_WORDS };
	if (row.status === "ended") return refusedWith(DEBT_PLAN_ENDED_WORDS);
	if (row.updatedAt !== basis) return { result: "stale", message: DEBT_PLAN_STALE_WORDS };
	const hasOpenDebt = async (): Promise<boolean> =>
		(await db
			.select({ id: t.debts.id })
			.from(t.debts)
			.where(and(eq(t.debts.planId, planId), eq(t.debts.status, "active")))
			.get()) !== undefined;
	if (await hasOpenDebt()) return refusedWith(DEBT_PLAN_OPEN_WORDS);

	const common: Common = { db, clock, viewer, requestId };
	let billEnded = false;
	if (row.recurringId !== null) {
		const item = (await loadRecurringSnapshot(db, clock)).items.find((i) => i.id === row.recurringId);
		if (item !== undefined) {
			// The bill is the one thing that can't be taken back: look once more right before ending it.
			if (await hasOpenDebt()) return refusedWith(DEBT_PLAN_OPEN_WORDS);
			const ended = await endPayment(common, item);
			if (ended === "changed") return { result: "stale", message: DEBT_PLAN_STALE_WORDS };
			billEnded = ended === "ended";
		}
	}

	const at = clock.now.toISOString();
	const today: IsoDate = clock.today;
	const answer: DebtPlanWriteResult = { result: "saved", planId, message: SAVED, billEnded };
	await betweenWrites?.();
	const done = await runBatch(common, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "debt_plans",
				recordId: planId,
				before: { status: row.status, recurringId: row.recurringId },
				after: { status: "ended", recurringId: row.recurringId, requestId, request: hash, answer },
			},
			sql`EXISTS (SELECT 1 FROM debt_plans WHERE id = ${planId} AND updated_at = ${basis} AND status = 'active')
				AND NOT EXISTS (SELECT 1 FROM debts WHERE plan_id = ${planId} AND status = 'active')
				AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.debtPlans)
			.set({ status: "ended", endedAt: today, updatedAt: at })
			.where(
				and(
					eq(t.debtPlans.id, planId),
					eq(t.debtPlans.updatedAt, basis),
					eq(t.debtPlans.status, "active"),
					lineWritten(planId, requestId, at),
				),
			)
			.returning({ id: t.debtPlans.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	if (Array.isArray(changed) && changed.length > 0) return answer;
	// The plan's own write lost a race (a debt was put in the plan, or the plan changed). If the bill was already ended, say so.
	return {
		result: "stale",
		message: billEnded ? DEBT_PLAN_STALE_BILL_ENDED_WORDS : DEBT_PLAN_STALE_WORDS,
	};
}
