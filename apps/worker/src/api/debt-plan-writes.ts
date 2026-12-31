/**
 * The writes behind the debt management plan (MR-480 to MR-483, ADR 0039): set it up, change it, end it. Admin only (the route calls
 * `requireAdmin` first). The pattern is `debt-writes.ts`'s, so read that first: one `db.batch` with a guarded audit line, then the change
 * only while that line exists; idempotent on the request id (a repeat of one press gets the first answer, the same id for something else
 * or from someone else is a 409); a plan changed since the page read it (`basis` is its `updated_at`) is `stale` in SQL as well as in
 * the check. The audit lines are content-free: ids, the plan's status, the bill's id, the request id, a hash of what was asked and the
 * answer, never the plan's name.
 *
 * - **Set up:** one active plan at most (the table's unique index says so too), a name (`debtPlanCheck`), and up to two bills that
 *   take the money from checking (MR-508). Each is an existing bill (active, not a paycheck, not another debt's and not another
 *   plan's) or a new one the plan form asks for (an amount and a day; core's `newPlanPullsCheck`). New bills and the plan are
 *   written in one batch, each guarded by the plan's audit line, so there is never a bill without its plan.
 * - **Change:** the name and the bills (left out keeps one, null unlinks it, new adds one). The amount and day of a linked bill are
 *   changed on the Recurring page, whose rule change moves the plan's link to the new row. An ended plan is final.
 * - **End:** refused while any debt enrolled in it is still active (the page says "mark every debt in it paid off first"). It ends
 *   the plan's bills with the Recurring page's own writers, as paying off a debt does (`endPayment`: the last day is today, or the
 *   bill is removed when it has not started), then sets the plan's status and day. The bills are ended first, so if the plan's own
 *   write loses a race a retry finds them already ended and finishes the plan (the same known limit as a debt marked paid off). The
 *   open-debt check is made again right before each bill is ended, and if a debt was put in the plan after that (the plan's own write
 *   is guarded in SQL and refuses), the answer says the plan stays active with its bill already ended.
 */

import {
	debtPlanCheck,
	newPlanPullsCheck,
	type IsoDate,
	type NewPlanPull,
	type PlanRolloverOrder,
	type RecurringFields,
} from "@home-budget/core";
import {
	DEBT_PLAN_ENDED_WORDS,
	DEBT_PLAN_GONE_WORDS,
	DEBT_PLAN_OPEN_WORDS,
	DEBT_PLAN_STALE_BILL_ENDED_WORDS,
	DEBT_PLAN_STALE_WORDS,
	DEBT_PLAN_TAKEN_WORDS,
	debtPlanWriteResultSchema,
	type DebtPlanWriteField,
	type DebtPlanWriteResult,
} from "@home-budget/core/wire";
import { and, eq, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { auditCreate, endPayment, USED, type Common } from "./debt-writes.ts";
import { sha256 } from "./sha256.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";
import { loadRecurringSnapshot } from "./recurring-data.ts";
import { auditFieldsOf, itemInsertWhen, earlierRows } from "./recurring-writes.ts";

/** The id a new plan gets from the request that made it; its own prefix, so it never meets a debt's. */
export const debtPlanIdFor = (requestId: string): string => `debt-plan-${requestId}`;
/** The id of a bill the plan form adds; short, so it stays within an id's 64 characters. */
const planBillIdFor = (requestId: string, slot: 1 | 2): string => `rec-p${String(slot)}-${requestId}`;

const SAVED = "Saved.";
const CHECK_WORDS = "Some of what you entered needs another look.";
const LINK_WORDS = {
	gone: "That payment is not on the Recurring items list any more.",
	income: "A paycheck or other money in can't be the payment on a plan. Pick a bill, or leave this blank.",
	debt: "A debt already uses that payment.",
	plan: "Another plan already uses that payment.",
	unusable: "That payment can't be used any more.",
	both: "Pick a bill or add one, not both.",
	twice: "That is the same bill twice. Pick a different one for the second pull.",
} as const;

/** What a set-up or a change may carry besides the first bill (MR-508). */
export interface PlanPullInput {
	/** The second bill: left out keeps it (a set-up has none), null unlinks it. */
	readonly secondRecurringId?: string | null | undefined;
	/** A bill to add for the first pull. */
	readonly newPull1?: NewPlanPull | undefined;
	/** A bill to add for the second pull. */
	readonly newPull2?: NewPlanPull | undefined;
}

const carriesPulls = (more: PlanPullInput): boolean =>
	more.secondRecurringId !== undefined || more.newPull1 !== undefined || more.newPull2 !== undefined;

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
const refusedLink = (
	message: string,
	field: "recurring" | "recurring2" = "recurring",
): DebtPlanWriteResult => ({
	result: "refused",
	message: CHECK_WORDS,
	errors: { [field]: message },
	first: field,
});
const refusedFields = (
	errors: Readonly<Partial<Record<DebtPlanWriteField, string>>>,
	first: DebtPlanWriteField,
): DebtPlanWriteResult => ({ result: "refused", message: CHECK_WORDS, errors, first });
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
		.where(or(eq(t.debtPlans.recurringId, recurringId), eq(t.debtPlans.secondRecurringId, recurringId)))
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
			AND NOT EXISTS (SELECT 1 FROM debt_plans
				WHERE (recurring_id = ${recurringId} OR second_recurring_id = ${recurringId}) AND id <> ${planId})`;

const lineWritten = (id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'debt_plans' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'debt_plans' AND json_extract(after, '$.requestId') = ${requestId})`;

/** The two slots as asked: a bill's id, or a new pull, never both and never one bill twice. */
function slotsProblem(
	first: string | null,
	second: string | null,
	more: PlanPullInput,
	asked: string | null | undefined,
): DebtPlanWriteResult | undefined {
	if (more.newPull1 !== undefined && typeof asked === "string") return refusedLink(LINK_WORDS.both);
	if (more.newPull2 !== undefined && typeof more.secondRecurringId === "string")
		return refusedLink(LINK_WORDS.both, "recurring2");
	if (first !== null && first === second) return refusedLink(LINK_WORDS.twice, "recurring2");
	return undefined;
}

/** The bills to add, checked by core against the list as it is now, or the refusal. */
async function newBills(
	db: Db,
	clock: Clock,
	name: string,
	more: PlanPullInput,
): Promise<DebtPlanWriteResult | readonly (RecurringFields | undefined)[]> {
	if (more.newPull1 === undefined && more.newPull2 === undefined) return [];
	const checked = newPlanPullsCheck(await loadRecurringSnapshot(db, clock), name, [
		more.newPull1,
		more.newPull2,
	]);
	return checked.ok ? checked.fields : refusedFields(checked.errors, checked.first);
}

/** The statements that add the new bills, inside the plan's own batch and only when its audit line was written. */
const billStatements = (
	c: Common,
	at: string,
	planId: string,
	bills: readonly (RecurringFields | undefined)[],
): BatchItem<"sqlite">[] =>
	bills.flatMap((fields, slot) =>
		fields === undefined
			? []
			: itemInsertWhen(
					c.db,
					{
						id: planBillIdFor(c.requestId, slot === 0 ? 1 : 2),
						fields,
						at,
						actorId: c.viewer.id,
						after: { ...auditFieldsOf(fields), plan: planId },
					},
					lineWritten(planId, c.requestId, at),
				),
	);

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
	more: PlanPullInput = {},
): Promise<DebtPlanWriteResult> {
	// The order joins the hash only when it is not the default, so a request that never named it hashes as it always did.
	const asked =
		rolloverOrder === "smallest_balance"
			? ["plan-add", name, recurringId]
			: ["plan-add", name, recurringId, rolloverOrder];
	// A request with no pull fields hashes as it did before them.
	const hash = await sha256(JSON.stringify(carriesPulls(more) ? [...asked, more] : asked));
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
	const second = more.secondRecurringId ?? null;
	const clash = slotsProblem(recurringId, second, more, recurringId);
	if (clash !== undefined) return clash;
	if (recurringId !== null) {
		const problem = await linkProblem(db, clock, recurringId, undefined);
		if (problem !== undefined) return refusedLink(problem);
	}
	if (second !== null) {
		const problem = await linkProblem(db, clock, second, undefined);
		if (problem !== undefined) return refusedLink(problem, "recurring2");
	}
	const bills = await newBills(db, clock, checked.name, more);
	if ("result" in bills) return bills;
	const link = more.newPull1 === undefined ? recurringId : planBillIdFor(requestId, 1);
	const secondLink = more.newPull2 === undefined ? second : planBillIdFor(requestId, 2);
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
				after: {
					status: "active",
					recurringId: link,
					secondRecurringId: secondLink,
					rolloverOrder,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`${requestUnseen(requestId)} AND ${linkStillOk(recurringId, id, true)} AND ${linkStillOk(second, id, true)}
				AND NOT EXISTS (SELECT 1 FROM debt_plans WHERE status = 'active')`,
		),
		...billStatements(common, at, id, bills),
		// The columns are in the table's order.
		db.insert(t.debtPlans).select(
			sql`SELECT ${id}, ${checked.name}, ${link}, 'active', NULL, ${viewer.id}, ${at}, ${at}, ${rolloverOrder}, ${secondLink}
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

/** Changes the active plan's name or bills. `recurringId` undefined keeps the bill, null unlinks it; the second works the same. */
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
	more: PlanPullInput = {},
): Promise<DebtPlanWriteResult> {
	const asked =
		rolloverOrder === undefined
			? ["plan-edit", planId, basis, name, recurringId ?? "keep"]
			: ["plan-edit", planId, basis, name, recurringId ?? "keep", rolloverOrder];
	const hash = await sha256(
		JSON.stringify(
			carriesPulls(more)
				? [
						...asked,
						{
							first: recurringId === undefined ? "keep" : recurringId,
							second: more.secondRecurringId === undefined ? "keep" : more.secondRecurringId,
							pull1: more.newPull1 ?? null,
							pull2: more.newPull2 ?? null,
						},
					]
				: asked,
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
	// The bill each slot holds after the change, before any new one is added.
	const kept = more.newPull1 !== undefined ? null : recurringId === undefined ? row.recurringId : recurringId;
	const keptSecond =
		more.newPull2 !== undefined
			? null
			: more.secondRecurringId === undefined
				? row.secondRecurringId
				: more.secondRecurringId;
	const clash = slotsProblem(kept, keptSecond, more, recurringId);
	if (clash !== undefined) return clash;
	const order = rolloverOrder ?? row.rolloverOrder;
	// A bill the plan already holds, in either slot, is not a new link: one removed on the Recurring page never blocks a rename.
	const isNewLink = (id: string | null): boolean =>
		id !== null && id !== row.recurringId && id !== row.secondRecurringId;
	if (kept !== null && isNewLink(kept)) {
		const problem = await linkProblem(db, clock, kept, planId);
		if (problem !== undefined) return refusedLink(problem);
	}
	if (keptSecond !== null && isNewLink(keptSecond)) {
		const problem = await linkProblem(db, clock, keptSecond, planId);
		if (problem !== undefined) return refusedLink(problem, "recurring2");
	}
	const bills = await newBills(db, clock, checked.name, more);
	if ("result" in bills) return bills;
	const link = more.newPull1 === undefined ? kept : planBillIdFor(requestId, 1);
	const secondLink = more.newPull2 === undefined ? keptSecond : planBillIdFor(requestId, 2);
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
				before: {
					status: row.status,
					recurringId: row.recurringId,
					secondRecurringId: row.secondRecurringId,
					rolloverOrder: row.rolloverOrder,
				},
				after: {
					status: "active",
					recurringId: link,
					secondRecurringId: secondLink,
					rolloverOrder: order,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`${stillSo} AND ${requestUnseen(requestId)} AND ${linkStillOk(kept, planId, isNewLink(kept))}
				AND ${linkStillOk(keptSecond, planId, isNewLink(keptSecond))}`,
		),
		...billStatements(common, at, planId, bills),
		db
			.update(t.debtPlans)
			.set({
				name: checked.name,
				recurringId: link,
				secondRecurringId: secondLink,
				rolloverOrder: order,
				updatedAt: at,
			})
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
	// The plan's update is last, after any new bills.
	const changed = done.at(-1);
	return Array.isArray(changed) && changed.length > 0
		? answer
		: { result: "stale", message: DEBT_PLAN_STALE_WORDS };
}

/** Ends the plan: only when every debt enrolled in it is paid off. Ends its bills too (today, or removed when not started). */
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
	// A bill is the one thing that can't be taken back: look for open debts once more right before ending each.
	for (const [slot, recurringId] of [row.recurringId, row.secondRecurringId].entries()) {
		if (recurringId === null) continue;
		// A rule change that has not started yet leaves the row it replaces running, so that one is ended too.
		const chain = [...(await earlierRows(db, recurringId)), recurringId];
		for (const [step, id] of chain.entries()) {
			const item = (await loadRecurringSnapshot(db, clock)).items.find((i) => i.id === id);
			if (item === undefined) continue;
			const open = await hasOpenDebt();
			const tag = `${String(slot)}${step === chain.length - 1 ? "" : `-${String(step)}`}`;
			const ended = open ? "changed" : await endPayment(common, item, tag);
			if (ended === "changed") {
				if (billEnded) return { result: "stale", message: DEBT_PLAN_STALE_BILL_ENDED_WORDS };
				return open ? refusedWith(DEBT_PLAN_OPEN_WORDS) : { result: "stale", message: DEBT_PLAN_STALE_WORDS };
			}
			billEnded ||= ended === "ended";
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
				before: {
					status: row.status,
					recurringId: row.recurringId,
					secondRecurringId: row.secondRecurringId,
				},
				after: {
					status: "ended",
					recurringId: row.recurringId,
					secondRecurringId: row.secondRecurringId,
					requestId,
					request: hash,
					answer,
				},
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
