/**
 * The writes behind the Debts page (MR-420 to MR-425, ADR 0038): add a debt, change one, mark one paid off. Admin only (the route
 * calls `requireAdmin` first). Core decides what a debt may be (`debtCheck`, run again here on the Worker's own words, and the table's
 * CHECKs say the same); this file persists exactly that, in one `db.batch`, with an audit line that holds the row before and after, the
 * request id, a hash of what was asked and the answer. So a repeat of the same press (same request id) gets the first answer back and
 * writes nothing; the same id for something else, or from someone else, is a 409. A debt may also be put in the debt management plan
 * (`planId`, MR-480 to MR-483, ADR 0039); the plan's own writes are in `debt-plan-writes.ts`.
 *
 * A change goes through only while the row is still as the page read it: the audit line is written only when the row's `updated_at`
 * is the `basis` the page sent and no line has this request id, and the UPDATE only when that line exists. A page that went stale
 * between the check and the write writes nothing and is told `stale`. A new debt's id is made from the request id, so two copies of
 * one press can only insert once.
 *
 * Nothing is deleted. Marking a debt paid off sets `status`, `ended_at` and a balance of 0 (the audit line keeps the balance it had),
 * and ends the recurring item that pays it with the Recurring page's own writers (`persistItemEnd`, or `persistItemRemove` for an item
 * that has not started yet), never a second copy of that code. The item is ended first: if the debt's own write then loses a race, a
 * retry finds the item already ended and finishes the debt. The cost: a debt write that then loses a race (the debt changed in
 * between) leaves the bill ended and the debt still active; see "Known limits" in docs/debts.md.
 *
 * A debt may be linked to an existing recurring item (a bill, not income) that no other debt uses; the link is only a pointer and
 * the debt's own payment amount is the one the plan runs on. Making a recurring rule from a debt is not done here (a debt has no
 * payment day).
 */

import {
	debtCheck,
	debtTagProblem,
	planBillWords,
	recurringBasis,
	recurringEndCheck,
	recurringRemoveCheck,
	type DebtCheck,
	type DebtInput,
	type IsoDate,
	type RecurringRecord,
} from "@home-budget/core";
import {
	DEBT_GONE_WORDS,
	DEBT_PAID_OFF_WORDS,
	DEBT_STALE_WORDS,
	debtWriteResultSchema,
	type DebtWriteResult,
} from "@home-budget/core/wire";
import { and, eq, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { loadDebtRows } from "./debts-data.ts";
import { loadHousehold } from "./load.ts";
import { tagWordsOf } from "./tags-data.ts";
import { auditWhen } from "./item-writes.ts";
import { loadRecurringSnapshot } from "./recurring-data.ts";
import { persistItemEnd, persistItemRemove } from "./recurring-writes.ts";
import { sha256 } from "./sha256.ts";

/** The id a new debt gets from the request that made it; its own prefix, so it never meets a seeded id. */
export const debtIdFor = (requestId: string): string => `debt-${requestId}`;
/**
 * The request id the recurring writers get when a payment is ended (theirs must differ from the debt's own audit line's, and from
 * each other when a plan ends two bills).
 */
const endRequestIdFor = (requestId: string, second = false): string =>
	`${second ? "debt-end2" : "debt-end"}-${requestId}`;

/**
 * The 409 words for a request id that was already used for another write or by another person; the debt plan and college
 * writes use them too.
 */
export const USED = "That request id was already used for something else. Make a new request.";
const SAVED = "Saved.";
const LINK_WORDS = {
	gone: "That payment is not on the Recurring items list any more.",
	income: "A paycheck or other money in can't be the payment on a debt. Pick a bill, or leave this blank.",
	taken: "Another debt already uses that payment.",
	/** The bill already pays the debt management plan. */
	plan: "The debt management plan already uses that payment.",
	/** For a lost race where the row can't say whether the item was removed or taken meanwhile. */
	unusable: "That payment can't be used any more.",
} as const;

/** The first answer a request id got, or undefined when it has none yet. */
async function replayOf(
	db: Db,
	requestId: string,
	viewer: Viewer,
	requestHash: string,
): Promise<DebtWriteResult | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "debts"),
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
	const result = debtWriteResultSchema.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

const refusedFrom = (checked: Extract<DebtCheck, { ok: false }>): DebtWriteResult => ({
	result: "refused",
	message: "Some of what you entered needs another look.",
	errors: checked.errors,
	first: checked.first,
});

const refusedLink = (message: string): DebtWriteResult => ({
	result: "refused",
	message: "Some of what you entered needs another look.",
	errors: { recurring: message },
	first: "recurring",
});

/** A "create" audit line (no row before it: `before` is SQL NULL, like the other create lines), written only when `when` holds. */
export const auditCreate = (
	db: Db,
	line: {
		readonly at: string;
		readonly actorId: string;
		readonly recordId: string;
		readonly after: unknown;
		/** The table the line is about (default `debts`). */
		readonly table?: "debts" | "debt_plans";
	},
	when: ReturnType<typeof sql>,
): BatchItem<"sqlite"> =>
	db
		.insert(t.auditLog)
		.select(
			sql`SELECT NULL, ${line.at}, 'person', ${line.actorId}, 'create', ${line.table ?? "debts"}, ${line.recordId}, NULL, ${JSON.stringify(line.after)}, NULL WHERE ${when}`,
		);

/** The debt's own fields as the audit line keeps them. */
const fieldsOf = (row: typeof t.debts.$inferSelect) => ({
	name: row.name,
	kind: row.kind,
	balanceCents: row.balanceCents,
	aprBp: row.aprBp,
	minimumCents: row.minimumCents,
	endDate: row.endDate,
	promoDeadline: row.promoDeadline,
	deferredInterestCents: row.deferredInterestCents,
	status: row.status,
	endedAt: row.endedAt,
	recurringId: row.recurringId,
	tracksFamilyLoan: row.tracksFamilyLoan,
	planId: row.planId,
	tag: row.tag,
	// Whether it is linked, never the digits.
	bankLink: row.last4 !== null,
	agencyDay: row.agencyDay,
	agencyPayoffDate: row.agencyPayoffDate,
});

const FAMILY_LOAN_TAKEN = "Another debt is already the family loan. Only one debt can be.";

/** True when an active debt other than `debtId` is already the family loan. */
async function familyLoanTaken(db: Db, debtId: string): Promise<boolean> {
	const other = await db
		.select({ id: t.debts.id })
		.from(t.debts)
		.where(
			and(eq(t.debts.tracksFamilyLoan, true), eq(t.debts.status, "active"), sql`${t.debts.id} <> ${debtId}`),
		)
		.get();
	return other !== undefined;
}

const refusedFamilyLoan = (): DebtWriteResult => ({
	result: "refused",
	message: "Some of what you entered needs another look.",
	errors: { familyLoan: FAMILY_LOAN_TAKEN },
	first: "familyLoan",
});

const refusedTag = (message: string): DebtWriteResult => ({
	result: "refused",
	message: "Some of what you entered needs another look.",
	errors: { tag: message },
	first: "tag",
});

/**
 * Why the tag can't be used, or undefined: it must mean nothing else yet (an envelope's, a fund's, a person's, `#none`, a private
 * envelope's (said without naming it), another debt's). `debtId` is the debt being saved, whose own tag is
 * not "taken". Paid-off debts keep their tags, like closed envelopes.
 */
async function tagProblem(db: Db, viewer: Viewer, debtId: string, tag: string): Promise<string | undefined> {
	const household = await loadHousehold(db);
	const others = household.debtTags.filter((d) => d.debtId !== debtId);
	return debtTagProblem(tag, {
		// The other debts' words are said by the check below ("Another debt already uses ..."), so they are left out of the words.
		words: tagWordsOf({ ...household, debtTags: [] }, viewer, true),
		otherDebtTags: others.map((d) => d.tag),
		christmasTags: household.christmasTags,
	});
}

const PLAN_WORDS = {
	gone: "That plan is not there any more.",
	ended: "That plan has ended, so no debt can be put in it.",
} as const;

const refusedPlan = (message: string, field: "plan" | "recurring" = "plan"): DebtWriteResult => ({
	result: "refused",
	message: "Some of what you entered needs another look.",
	errors: { [field]: message },
	first: field,
});

/** The plan as asked for a debt, checked now: it exists and is active. */
async function planProblem(db: Db, planId: string): Promise<string | undefined> {
	const plan = await db
		.select({ status: t.debtPlans.status })
		.from(t.debtPlans)
		.where(eq(t.debtPlans.id, planId))
		.get();
	if (plan === undefined) return PLAN_WORDS.gone;
	return plan.status === "active" ? undefined : PLAN_WORDS.ended;
}

/** The SQL twin: the plan is still active when the batch runs (only for a plan the debt is newly put in). */
const planStillActive = (planId: string | null, isNew: boolean) =>
	planId === null || !isNew
		? sql`1`
		: sql`EXISTS (SELECT 1 FROM debt_plans WHERE id = ${planId} AND status = 'active')`;

/** The link as asked, checked against the recurring items now (a bill, active, and not another debt's). */
async function linkProblem(db: Db, clock: Clock, recurringId: string): Promise<string | undefined> {
	const item = (await loadRecurringSnapshot(db, clock)).items.find((i) => i.id === recurringId);
	if (item === undefined) return LINK_WORDS.gone;
	if (item.kind === "income" || item.paycheck !== undefined) return LINK_WORDS.income;
	const other = await db
		.select({ id: t.debts.id })
		.from(t.debts)
		.where(eq(t.debts.recurringId, recurringId))
		.get();
	if (other !== undefined) return LINK_WORDS.taken;
	const plan = await db
		.select({ id: t.debtPlans.id })
		.from(t.debtPlans)
		.where(or(eq(t.debtPlans.recurringId, recurringId), eq(t.debtPlans.secondRecurringId, recurringId)))
		.get();
	if (plan !== undefined) return LINK_WORDS.plan;
	return undefined;
}

/**
 * The SQL twin of {@link linkProblem}: the recurring item is still active, and no other debt holds it. It applies only to a NEW link
 * (`isNew`): a link the debt already holds is left alone, so a bill removed on the Recurring page later never blocks a rename.
 */
const linkStillOk = (recurringId: string | null, debtId: string, isNew: boolean) =>
	recurringId === null || !isNew
		? sql`1`
		: sql`EXISTS (SELECT 1 FROM recurring WHERE id = ${recurringId} AND archived_at IS NULL)
			AND NOT EXISTS (SELECT 1 FROM debts WHERE recurring_id = ${recurringId} AND id <> ${debtId})
			AND NOT EXISTS (SELECT 1 FROM debt_plans WHERE recurring_id = ${recurringId} OR second_recurring_id = ${recurringId})`;

/** This request's audit line for the debt, written at this moment. */
const lineWritten = (id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'debts' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'debts' AND json_extract(after, '$.requestId') = ${requestId})`;

/** What a debt or debt plan write passes to its shared steps: the database, the clock, who is writing and the request id. */
export interface Common {
	readonly db: Db;
	readonly clock: Clock;
	readonly viewer: Viewer;
	readonly requestId: string;
}

/** Runs a batch; a second copy of one press (or a lost race on the link) answers with the first answer, else the error stands. */
async function runBatch(
	c: Common,
	hash: string,
	statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
): Promise<unknown[] | DebtWriteResult> {
	try {
		return await c.db.batch(statements);
	} catch (error) {
		const raced = await replayOf(c.db, c.requestId, c.viewer, hash);
		if (raced === undefined) throw error;
		return raced;
	}
}

const isResult = (value: unknown[] | DebtWriteResult): value is DebtWriteResult => !Array.isArray(value);

/** Adds a debt. The answer is `saved` (with the new id) or `refused` with core's words per field; neither is an error. */
export async function addDebt(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	input: DebtInput,
	recurringId: string | null,
	planId: string | null = null,
): Promise<DebtWriteResult> {
	const hash = await sha256(JSON.stringify(["add", input, recurringId, planId]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const checked = debtCheck({ ...input, inPlan: planId !== null });
	if (!checked.ok) return refusedFrom(checked);
	const id = debtIdFor(requestId);
	const ownBill = planBillWords(planId !== null, recurringId !== null);
	if (ownBill !== undefined) return refusedPlan(ownBill, "recurring");
	if (planId !== null) {
		const problem = await planProblem(db, planId);
		if (problem !== undefined) return refusedPlan(problem);
	}
	if (checked.debt.tracksFamilyLoan === true && (await familyLoanTaken(db, id))) return refusedFamilyLoan();
	if (checked.debt.tag !== undefined) {
		const problem = await tagProblem(db, viewer, id, checked.debt.tag);
		if (problem !== undefined) return refusedTag(problem);
	}
	if (recurringId !== null) {
		const problem = await linkProblem(db, clock, recurringId);
		if (problem !== undefined) return refusedLink(problem);
	}
	const at = clock.now.toISOString();
	const d = checked.debt;
	const answer: DebtWriteResult = { result: "saved", debtId: id, message: SAVED };
	const common: Common = { db, clock, viewer, requestId };
	const done = await runBatch(common, hash, [
		auditCreate(
			db,
			{
				at,
				actorId: viewer.id,
				recordId: id,
				after: {
					name: d.name,
					kind: d.kind,
					balanceCents: d.balanceCents,
					aprBp: d.aprBp,
					minimumCents: d.minimumCents,
					endDate: d.endDate ?? null,
					promoDeadline: d.promoDeadline ?? null,
					deferredInterestCents: d.deferredInterestCents,
					tracksFamilyLoan: d.tracksFamilyLoan === true,
					recurringId,
					planId,
					tag: d.tag ?? null,
					bankLink: d.last4 !== undefined,
					agencyDay: d.agencyDay ?? null,
					agencyPayoffDate: d.agencyPayoffDate ?? null,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`${requestUnseen(requestId)} AND ${linkStillOk(recurringId, id, true)} AND ${planStillActive(planId, true)}`,
		),
		// The columns are in the table's order.
		db.insert(t.debts).select(
			sql`SELECT ${id}, ${d.name}, ${d.kind}, ${d.balanceCents}, ${clock.today}, ${d.aprBp}, ${d.minimumCents}, ${d.endDate ?? null},
				${d.promoDeadline ?? null}, ${d.deferredInterestCents}, 'active', NULL, ${recurringId}, ${d.tracksFamilyLoan === true ? 1 : 0}, ${planId}, ${d.tag ?? null},
				${d.last4 ?? null}, '', 0, ${d.agencyDay ?? null}, ${d.agencyPayoffDate ?? null}, ${viewer.id}, ${at}, ${at}
				WHERE ${lineWritten(id, requestId, at)}`,
		),
	]);
	if (isResult(done)) return done;
	const saved = await db.select({ id: t.debts.id }).from(t.debts).where(eq(t.debts.id, id)).get();
	return saved === undefined ? refusedLink(LINK_WORDS.unusable) : answer;
}

/**
 * Changes an active debt. `recurringId` undefined keeps the link, null unlinks it. A paid-off debt is final (`refused`), a missing one
 * is `gone`, and a row changed since the page read it (`basis` is its `updated_at`) is `stale`.
 */
export async function editDebt(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	debtId: string,
	basis: string,
	input: DebtInput,
	recurringId: string | null | undefined,
	planId?: string | null,
): Promise<DebtWriteResult> {
	const hash = await sha256(
		JSON.stringify([
			"edit",
			debtId,
			basis,
			input,
			recurringId ?? "keep",
			planId === undefined ? "keep" : planId,
		]),
	);
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = (await loadDebtRows(db)).find((r) => r.id === debtId);
	if (row === undefined) return { result: "gone", message: DEBT_GONE_WORDS };
	if (row.status === "paid_off") {
		return { result: "refused", message: DEBT_PAID_OFF_WORDS, errors: {}, first: null };
	}
	if (row.updatedAt !== basis) return { result: "stale", message: DEBT_STALE_WORDS };
	const plan = planId === undefined ? row.planId : planId;
	const checked = debtCheck({ ...input, inPlan: plan !== null });
	if (!checked.ok) return refusedFrom(checked);
	if (checked.debt.tracksFamilyLoan === true && (await familyLoanTaken(db, debtId)))
		return refusedFamilyLoan();
	if (checked.debt.tag !== undefined) {
		const problem = await tagProblem(db, viewer, debtId, checked.debt.tag);
		if (problem !== undefined) return refusedTag(problem);
	}
	const link = recurringId === undefined ? row.recurringId : recurringId;
	const ownBill = planBillWords(plan !== null, link !== null);
	if (ownBill !== undefined) return refusedPlan(ownBill, "recurring");
	const planIsNew = plan !== null && plan !== row.planId;
	if (plan !== null && planIsNew) {
		const problem = await planProblem(db, plan);
		if (problem !== undefined) return refusedPlan(problem);
	}
	const linkIsNew = link !== null && link !== row.recurringId;
	if (link !== null && linkIsNew) {
		const problem = await linkProblem(db, clock, link);
		if (problem !== undefined) return refusedLink(problem);
	}
	const at = clock.now.toISOString();
	const d = checked.debt;
	const answer: DebtWriteResult = { result: "saved", debtId, message: SAVED };
	const common: Common = { db, clock, viewer, requestId };
	const last4 = d.last4 ?? null;
	const typed = row.balanceCents !== d.balanceCents;
	const relinked = row.last4 !== last4;
	// The balance's day restarts when a new figure is typed. Without the bank, a new or changed tag restarts it too, so lines from before
	// it was tagged are never pulled in (MR-485). Unlinking a bank-filled balance restarts it: the bank's number already holds the
	// payments up to now (MR-551).
	const restart = typed || (row.balanceFromBank ? relinked : row.tag !== (d.tag ?? null));
	const stillSo = sql`EXISTS (SELECT 1 FROM debts WHERE id = ${debtId} AND updated_at = ${basis} AND status = 'active')`;
	const done = await runBatch(common, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "debts",
				recordId: debtId,
				before: fieldsOf(row),
				after: {
					name: d.name,
					kind: d.kind,
					balanceCents: d.balanceCents,
					aprBp: d.aprBp,
					minimumCents: d.minimumCents,
					endDate: d.endDate ?? null,
					promoDeadline: d.promoDeadline ?? null,
					deferredInterestCents: d.deferredInterestCents,
					tracksFamilyLoan: d.tracksFamilyLoan === true,
					recurringId: link,
					planId: plan,
					tag: d.tag ?? null,
					bankLink: last4 !== null,
					agencyDay: d.agencyDay ?? null,
					agencyPayoffDate: d.agencyPayoffDate ?? null,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`${stillSo} AND ${requestUnseen(requestId)} AND ${linkStillOk(link, debtId, linkIsNew)} AND ${planStillActive(plan, planIsNew)}`,
		),
		db
			.update(t.debts)
			.set({
				name: d.name,
				kind: d.kind,
				balanceCents: d.balanceCents,
				balanceAsOf: restart ? clock.today : sql`${t.debts.balanceAsOf}`,
				// The bank account is left alone unless the last 4 changed: a pull may have just filled it in.
				last4,
				...(relinked ? { bankAccountId: "" } : {}),
				...(typed || relinked ? { balanceFromBank: false } : {}),
				aprBp: d.aprBp,
				minimumCents: d.minimumCents,
				endDate: d.endDate ?? null,
				promoDeadline: d.promoDeadline ?? null,
				deferredInterestCents: d.deferredInterestCents,
				tracksFamilyLoan: d.tracksFamilyLoan === true,
				recurringId: link,
				planId: plan,
				tag: d.tag ?? null,
				agencyDay: d.agencyDay ?? null,
				agencyPayoffDate: d.agencyPayoffDate ?? null,
				updatedAt: at,
			})
			.where(
				and(
					eq(t.debts.id, debtId),
					eq(t.debts.updatedAt, basis),
					eq(t.debts.status, "active"),
					lineWritten(debtId, requestId, at),
				),
			)
			.returning({ id: t.debts.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0
		? answer
		: { result: "stale", message: DEBT_STALE_WORDS };
}

/**
 * Ends the recurring item that pays a debt that is now paid off, with the Recurring page's own writers: its last day is today (the
 * payment that cleared the debt may fall today), or the item is removed (archived) when it has not started yet. An item that already
 * ends on or before today is left alone. Returns whether an item was changed, or `"changed"` when it was edited under us.
 */
export async function endPayment(
	c: Common,
	item: RecurringRecord,
	second = false,
): Promise<"ended" | "already" | "changed"> {
	const { db, clock, viewer, requestId } = c;
	const today: IsoDate = clock.today;
	if (item.schedule.end !== undefined && item.schedule.end <= today) return "already";
	const endRequest = endRequestIdFor(requestId, second);
	const answer = { kind: "ended" };
	const snapshot = await loadRecurringSnapshot(db, clock);
	const basis = recurringBasis(item);
	if (item.schedule.start > today) {
		const checked = recurringRemoveCheck(snapshot, { id: item.id, basis });
		if (!checked.ok) return "changed";
		const done = await persistItemRemove(db, {
			id: item.id,
			requestId: endRequest,
			request: JSON.stringify(["remove", item.id, basis]),
			viewer,
			clock,
			before: checked.before,
			answer: { kind: "removed" },
		});
		return done ? "ended" : "changed";
	}
	const checked = recurringEndCheck(snapshot, { id: item.id, basis, on: today });
	if (!checked.ok) return "changed";
	const done = await persistItemEnd(db, {
		id: item.id,
		requestId: endRequest,
		request: JSON.stringify(["end", item.id, basis, today]),
		viewer,
		clock,
		before: checked.plan.before,
		endOn: today,
		answer,
	});
	return done ? "ended" : "changed";
}

/** Marks a debt paid off: `status`, `ended_at` (today) and a balance of 0, and ends its payment rule. Never a delete. */
export async function markPaidOff(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	debtId: string,
	basis: string,
): Promise<DebtWriteResult> {
	const hash = await sha256(JSON.stringify(["paid-off", debtId, basis]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = (await loadDebtRows(db)).find((r) => r.id === debtId);
	if (row === undefined) return { result: "gone", message: DEBT_GONE_WORDS };
	if (row.status === "paid_off") {
		return { result: "refused", message: DEBT_PAID_OFF_WORDS, errors: {}, first: null };
	}
	if (row.updatedAt !== basis) return { result: "stale", message: DEBT_STALE_WORDS };

	const common: Common = { db, clock, viewer, requestId };
	let recurringEnded = false;
	if (row.recurringId !== null) {
		const item = (await loadRecurringSnapshot(db, clock)).items.find((i) => i.id === row.recurringId);
		if (item !== undefined) {
			const ended = await endPayment(common, item);
			if (ended === "changed") return { result: "stale", message: DEBT_STALE_WORDS };
			recurringEnded = ended === "ended";
		}
	}

	const at = clock.now.toISOString();
	const answer: DebtWriteResult = { result: "saved", debtId, message: SAVED, recurringEnded };
	const done = await runBatch(common, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "debts",
				recordId: debtId,
				before: fieldsOf(row),
				after: {
					...fieldsOf(row),
					balanceCents: 0,
					status: "paid_off",
					endedAt: clock.today,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`EXISTS (SELECT 1 FROM debts WHERE id = ${debtId} AND updated_at = ${basis} AND status = 'active') AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.debts)
			.set({
				status: "paid_off",
				endedAt: clock.today,
				balanceCents: 0,
				balanceAsOf: clock.today,
				updatedAt: at,
			})
			.where(
				and(
					eq(t.debts.id, debtId),
					eq(t.debts.updatedAt, basis),
					eq(t.debts.status, "active"),
					lineWritten(debtId, requestId, at),
				),
			)
			.returning({ id: t.debts.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0
		? answer
		: { result: "stale", message: DEBT_STALE_WORDS };
}
