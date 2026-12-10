/**
 * The ONE way a savings plan is written (MR-225, ADR 0029): {@link applyPlanProposal}. The Savings plans page calls it through
 * `POST /api/plans`; Bob and the Discord buttons build a core `PlanProposal` and call the same function, so a plan can only be made,
 * changed, closed, reopened or have money recorded in the ways core's `planProposalCheck` allows. Core decides on the rows read here
 * (ALL the plans: who may see a private one is decided by core), this file persists exactly the writes it returns, in one
 * `db.batch`, with one audit line.
 *
 * The audit line names the real person and what kind of change it was, never what the plan was called, cost or noted: a private
 * plan leaves nothing in the log that says what it is. It also holds a hash of the request and the answer, so a repeat of the same
 * press (same request id) gets the first answer back and writes nothing; the same id for something else, or from someone else, is a 409.
 * A new plan's id is made from the request id, so two copies of one press insert once.
 */

import {
	addDays,
	planProposalCheck,
	planTag,
	PLAN_MAX_DAYS,
	type IsoDate,
	type Plan,
	type PlanProposal,
	type PlanWrite,
} from "@home-budget/core";
import { planWriteResultSchema, type PlanWriteResult } from "@home-budget/core/wire";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { takenTags } from "./envelopes-data.ts";
import { loadHousehold } from "./load.ts";
import { loadAllPlans } from "./plans-data.ts";
import { privacyFor } from "./privacy.ts";

/** The id a new plan (and its envelope) gets from the request that made it; its own prefix, so it never meets a seeded id. */
export const planIdFor = (requestId: string): string => `plan-${requestId}`;
/** The id a deposit gets from the request that made it. */
export const depositIdFor = (requestId: string): string => `dep-${requestId}`;

const USED = "That request id was already used for something else. Make a new request.";

/** What the audit line says instead of a private plan's words. */
const GENERIC_SAVED = "Saved.";

async function sha256(text: string): Promise<string> {
	const bytes = new TextEncoder().encode(text);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The first answer a request id got, or undefined when it has none yet (a request id belongs to the person who made it, and to one request). */
async function replayOf(
	db: Db,
	requestId: string,
	viewer: Viewer,
	requestHash: string,
): Promise<PlanWriteResult | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				sql`${t.auditLog.tableName} IN ('envelopes', 'plan_deposits')`,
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
	const result = planWriteResultSchema.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

/** The last day a plan's envelope reaches: always the longest a plan may run, so the envelope's own period never shows the date wanted. */
const endOf = (plan: Plan): IsoDate => addDays(plan.startedOn, PLAN_MAX_DAYS);

const goalColumns = (plan: Plan) => ({
	name: plan.name,
	private: plan.private,
	customEnd: endOf(plan),
	closedOn: plan.closedOn,
	goalTargetCents: plan.costCents,
	goalTargetDate: plan.targetDate,
	goalPlanCents: plan.planCents,
	goalPeriod: plan.period,
	goalOpeningCents: plan.openingCents,
	goalNote: plan.note === "" ? null : plan.note,
	goalPrivate: plan.private,
});

/** The envelope holds what is set aside: its amount is always the opening amount plus every live deposit, worked out by the database. */
const recompute = (db: Db, planId: string): BatchItem<"sqlite"> =>
	db
		.update(t.envelopes)
		.set({
			customCents: sql`${t.envelopes.goalOpeningCents} + COALESCE((SELECT SUM(cents) FROM plan_deposits WHERE envelope_id = ${t.envelopes.id} AND archived_at IS NULL), 0)`,
		})
		.where(and(eq(t.envelopes.id, planId), sql`${t.envelopes.goalTargetCents} IS NOT NULL`));

/** A plan's own rows only, and never another person's private one, whatever was asked. */
const planRow = (planId: string, viewer: Viewer) =>
	and(
		eq(t.envelopes.id, planId),
		sql`${t.envelopes.goalTargetCents} IS NOT NULL`,
		sql`(${t.envelopes.goalPrivate} = 0 OR ${t.envelopes.createdBy} = ${viewer.id})`,
	);

interface Persist {
	readonly db: Db;
	readonly viewer: Viewer;
	readonly at: string;
	readonly tag: string;
}

function statementsOf(write: PlanWrite, p: Persist): BatchItem<"sqlite">[] {
	const { db, viewer, at } = p;
	switch (write.op) {
		case "insert": {
			const plan = write.plan;
			return [
				db.insert(t.envelopes).values({
					id: plan.id,
					tag: p.tag,
					kind: plan.holder === "savings" ? "fund" : "budget",
					cadence: "custom",
					customStart: plan.startedOn,
					customCents: plan.openingCents,
					builtIn: false,
					createdBy: plan.ownerId,
					createdAt: at,
					...goalColumns(plan),
				}),
			];
		}
		case "update":
			return [db.update(t.envelopes).set(goalColumns(write.plan)).where(planRow(write.plan.id, viewer))];
		case "deposit":
			return [
				db.insert(t.planDeposits).values({
					id: write.deposit.id,
					envelopeId: write.planId,
					day: write.deposit.day,
					cents: write.deposit.cents,
					note: write.deposit.note,
					byPersonId: viewer.id,
					createdAt: at,
				}),
			];
		case "undeposit":
			return [
				db
					.update(t.planDeposits)
					.set({ archivedAt: at })
					.where(
						and(
							eq(t.planDeposits.id, write.depositId),
							eq(t.planDeposits.envelopeId, write.planId),
							sql`${t.planDeposits.archivedAt} IS NULL`,
							sql`EXISTS (SELECT 1 FROM envelopes WHERE id = ${write.planId} AND (goal_private = 0 OR created_by = ${viewer.id}))`,
						),
					),
			];
	}
}

const ACTION: Readonly<Record<PlanProposal["kind"], string>> = {
	create: "create",
	edit: "update",
	close: "close",
	reopen: "reopen",
	deposit: "deposit",
	undeposit: "undeposit",
};

/**
 * Checks a proposal on the rows the server holds and, if it passes, writes it. The answer is `saved`, `refused` (with the same
 * per-field words as core's check) or `gone`: none of them is an error, and the last two write nothing. A plan the asker may not
 * see is `gone`, worded and shaped exactly as a plan that was never there.
 */
export async function applyPlanProposal(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	proposal: PlanProposal,
	requestId: string,
	/** Where the confirm came from when it was not the page ("bob-app", "bob-discord"): the audit line says so. */
	via?: string,
): Promise<PlanWriteResult> {
	const hash = await sha256(JSON.stringify(proposal));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;

	const [household, plans] = await Promise.all([loadHousehold(db), loadAllPlans(db)]);
	const checked = planProposalCheck(plans, proposal, {
		today: clock.today,
		viewerId: viewer.id,
		newId: planIdFor(requestId),
		newDepositId: depositIdFor(requestId),
	});
	if (!checked.ok) {
		return checked.result === "gone"
			? { result: "gone", message: checked.message }
			: {
					result: "refused",
					message: checked.message,
					errors: checked.errors ?? {},
					first: checked.first ?? null,
				};
	}

	const at = clock.now.toISOString();
	const inserted = checked.writes.find((w) => w.op === "insert");
	const tag =
		inserted === undefined
			? ""
			: planTag(
					inserted.plan.name,
					inserted.plan.private,
					inserted.plan.id,
					takenTags(household, privacyFor(household, viewer), false),
				);
	const isPrivate = checked.next.find((p) => p.id === checked.planId)?.private === true;
	const answer: PlanWriteResult = {
		result: "saved",
		planId: checked.planId,
		message: isPrivate ? GENERIC_SAVED : checked.message,
	};
	// The log keeps no names: a repeat of the press gets this plain answer back.
	const logged: PlanWriteResult = { ...answer, message: GENERIC_SAVED };
	const deposit = checked.writes.find((w) => w.op === "deposit");
	const changed = proposal.kind === "edit" ? Object.keys(proposal.changes) : [];
	const audit = db.insert(t.auditLog).values({
		at,
		actorKind: "person",
		actorId: viewer.id,
		action: ACTION[proposal.kind],
		tableName: deposit === undefined ? "envelopes" : "plan_deposits",
		recordId: deposit === undefined ? checked.planId : deposit.deposit.id,
		before: null,
		after: JSON.stringify({
			kind: proposal.kind,
			plan: checked.planId,
			changed,
			...(via === undefined ? {} : { via }),
			requestId,
			request: hash,
			answer: logged,
		}),
	});
	const statements: BatchItem<"sqlite">[] = [
		audit,
		...checked.writes.flatMap((w) => statementsOf(w, { db, viewer, at, tag })),
		recompute(db, checked.planId),
	];
	const [head, ...rest] = statements;
	if (head === undefined) throw new RangeError("a plan write has no statements");
	try {
		await db.batch([head, ...rest]);
	} catch (error) {
		// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
		const raced = await replayOf(db, requestId, viewer, hash);
		if (raced === undefined) throw error;
		return raced;
	}
	return answer;
}
