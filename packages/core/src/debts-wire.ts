/**
 * Debts on the wire (MR-420 to MR-425): a debt, what the form sends, the snapshot the page reads and the payoff plans core
 * returns. Rows and money are checked here (days are real days, cents whole numbers in range); which fields a kind may carry is
 * `debtCheck`'s job, which the Worker runs again on its own rows.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import { DEBT_PLAN_NAME_MAX, type DebtPlan } from "./debt-plans.ts";
import {
	DEBT_KINDS,
	DEBT_MAX_APR_BP,
	DEBT_MAX_CENTS,
	DEBT_NAME_MAX,
	DEBT_TAG_MAX,
	type Debt,
	type DebtInput,
	type PromoReminder,
} from "./debts.ts";
import { PLAN_ROLLOVER_ORDERS } from "./debts-payoff.ts";
import type { DebtsSnapshot } from "./debts-page.ts";
import type {
	PayoffClear,
	PayoffPayment,
	PayoffPlan,
	PayoffResult,
	PayoffStep,
	PayoffWarning,
} from "./debts-payoff.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;
// Not imported from wire.ts, which re-exports this file: the import cycle would read it before it exists.
const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const id = z.string().min(1).max(64);
const cents = z.number().int().min(0).max(DEBT_MAX_CENTS);
/** A total over many months or debts: a whole number, no cap here. */
const sumCents = z.number().int();
const apr = z.number().int().min(0).max(DEBT_MAX_APR_BP);
const kind = z.enum(DEBT_KINDS);

/** One debt as sent and received (MR-420); bounds only, `debtCheck` decides which fields a kind may carry. */
export const debtSchema: z.ZodType<Debt> = z.object({
	id,
	name: z.string().min(1).max(DEBT_NAME_MAX),
	kind,
	balanceCents: cents,
	balanceAsOf: day,
	aprBp: apr,
	minimumCents: cents,
	endDate: opt(day),
	promoDeadline: opt(day),
	deferredInterestCents: cents,
	status: z.enum(["active", "paid_off"]),
	endedAt: opt(day),
	tracksFamilyLoan: opt(z.boolean()),
	planId: opt(id),
	tag: opt(z.string().min(1).max(DEBT_TAG_MAX)),
	balanceFromBank: opt(z.boolean()),
	agencyDay: opt(z.number().int().min(1).max(31)),
	agencyPayoffDate: opt(day),
});

/** A debt management plan as the snapshot carries it (MR-480). */
export const debtPlanSchema: z.ZodType<DebtPlan> = z.object({
	id,
	name: z.string().min(1).max(DEBT_PLAN_NAME_MAX),
	status: z.enum(["active", "ended"]),
	endedAt: opt(day),
	rolloverOrder: opt(z.enum(PLAN_ROLLOVER_ORDERS)),
	billLinked: z.boolean(),
	pulls: opt(
		z
			.array(
				z.object({
					cents: z.number().int(),
					when: z.string(),
					from: opt(day),
					until: opt(day),
					ended: opt(day),
				}),
			)
			// Each of the two can also list the rows a rule change that has not started is about to replace.
			.max(12),
	),
});

/** What the form sends. The length of the name and the kind's own rules are `debtCheck`'s, so only the shape is checked here (and a key it does not know is refused, never dropped). */
export const debtInputSchema: z.ZodType<DebtInput> = z
	.object({
		name: z.string().max(2_000),
		kind,
		balanceCents: z.number().int(),
		aprBp: opt(z.number().int()),
		minimumCents: z.number().int(),
		endDate: opt(z.string().max(32)),
		promoDeadline: opt(z.string().max(32)),
		deferredInterestCents: opt(z.number().int()),
		tracksFamilyLoan: opt(z.boolean()),
		inPlan: opt(z.boolean()),
		tag: opt(z.string().max(2_000)),
		last4: opt(z.string().max(32)),
		agencyDay: opt(z.number()),
		agencyPayoffDate: opt(z.string().max(32)),
	})
	.strict();

/** What the Debts page reads. */
export const debtsSnapshotSchema: z.ZodType<DebtsSnapshot> = z.object({
	today: day,
	debts: z.array(debtSchema),
	extraCents: cents,
	paychecksLeft: z.record(id, z.number().int().min(0)),
	plan: opt(debtPlanSchema),
	bank: opt(
		z.record(
			id,
			z.object({
				since: day,
				paymentsSince: day.optional(),
				through: day,
				lines: z.array(
					z.object({
						id: z.string().max(200),
						day,
						amountCents: z.number().int(),
						description: z.string().max(400),
					}),
				),
			}),
		),
	),
});

/** A promo deadline reminder on the wire. */
export const promoReminderSchema: z.ZodType<PromoReminder> = z.object({
	debtId: id,
	name: z.string(),
	deadline: day,
	daysLeft: z.number().int(),
	stage: z.enum(["sixty", "thirty", "past_due"]),
	balanceCents: cents,
	neededPerPaycheckCents: opt(sumCents),
	text: z.string(),
});

const payoffPayment: z.ZodType<PayoffPayment> = z.object({
	debtId: id,
	interestCents: sumCents,
	paidCents: sumCents,
	balanceCents: sumCents,
});

const payoffStep: z.ZodType<PayoffStep> = z.object({
	month: z.number().int().min(1),
	date: day,
	payments: z.array(payoffPayment),
	paidCents: sumCents,
	interestCents: sumCents,
	balanceCents: sumCents,
});

const payoffClear: z.ZodType<PayoffClear> = z.object({
	debtId: id,
	name: z.string(),
	month: z.number().int().min(1),
	date: day,
});

const payoffWarning: z.ZodType<PayoffWarning> = z.union([
	z.object({
		kind: z.literal("deferred_interest"),
		debtId: id,
		name: z.string(),
		deadline: day,
		addedCents: sumCents,
		text: z.string(),
	}),
	z.object({ kind: z.literal("never_pays_off"), debtIds: z.array(id), text: z.string() }),
	z.object({ kind: z.literal("no_payment"), debtId: id, text: z.string() }),
]);

/** One payoff plan on the wire (MR-421). */
export const payoffPlanSchema: z.ZodType<PayoffPlan> = z.object({
	strategy: z.enum(["avalanche", "snowball"]),
	status: z.enum(["paid_off", "never", "none"]),
	months: z.number().int().min(0),
	debtFreeDate: opt(day),
	totalInterestCents: sumCents,
	deferredChargedCents: sumCents,
	totalPaidCents: sumCents,
	order: z.array(payoffClear),
	steps: z.array(payoffStep),
	warnings: z.array(payoffWarning),
});

/** Both payoff plans and the interest saved, as the page receives them. */
export const payoffResultSchema: z.ZodType<PayoffResult> = z.object({
	plan: payoffPlanSchema,
	snowball: payoffPlanSchema,
	savedInterestCents: opt(sumCents),
});
