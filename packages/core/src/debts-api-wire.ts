/**
 * The Debts page's API on the wire (MR-420 to MR-425): what `GET /api/debts` answers, what the three writes send and what they answer.
 * The money rules themselves are in `debts.ts`, `debts-payoff.ts` and `debts-page.ts`; this file only says what crosses the wire.
 *
 * - `GET /api/debts?extra=<cents>`: {@link DebtsResponse}. `snapshot` is what the page's maths ran on, `page` is core's `debtsPage` for the
 *   caller's role (so `page.canEdit` says whether to show the add / edit / paid-off buttons), `meta` holds per debt what the page needs to
 *   write back (the `basis` to send, and the recurring item that pays it).
 * - `POST /api/debts` (admin): {@link DebtCreateBody}. `PATCH /api/debts/:id` (admin): {@link DebtEditBody}.
 *   `POST /api/debts/:id/paid-off` (admin): {@link DebtPaidOffBody}. Each answers {@link DebtWriteResult} (200 for saved, refused, stale
 *   and gone; 403 for a member).
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import type { DebtField } from "./debts.ts";
import { DEBT_KINDS } from "./debts.ts";
import type { DebtFact, DebtRow, DebtsPage, DebtTotals, NextPromo, PayoffSummary } from "./debts-page.ts";
import { debtInputSchema, debtsSnapshotSchema, payoffPlanSchema, promoReminderSchema } from "./debts-wire.ts";
import type { DebtInput } from "./debts.ts";
import type { DebtsSnapshot } from "./debts-page.ts";

z.config({ jitless: true });

const opt = z.exactOptional;
const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const id = z.string().min(1).max(64);
const requestId = z.string().min(1).max(54);
const sum = z.number().int();

const fact: z.ZodType<DebtFact> = z.object({
	id: z.enum(["owed", "payment", "rate", "last_payment", "deadline", "deferred_interest"]),
	term: z.string(),
	text: z.string(),
});

const row: z.ZodType<DebtRow> = z.object({
	id,
	name: z.string(),
	kind: z.enum(DEBT_KINDS),
	kindLabel: z.string(),
	kindHelp: z.string(),
	status: z.enum(["active", "paid_off"]),
	balanceText: z.string(),
	asOfText: z.string(),
	rateText: z.string(),
	paymentText: z.string(),
	summary: z.string(),
	facts: z.array(fact),
	promoText: z.string(),
	daysToDeadline: opt(sum),
	promoNear: z.boolean(),
	tracksFamilyLoan: z.boolean(),
});

const totals: z.ZodType<DebtTotals> = z.object({
	balanceCents: sum,
	minimumCents: sum,
	text: z.string(),
});

const nextPromo: z.ZodType<NextPromo> = z.object({
	debtId: id,
	name: z.string(),
	deadline: day,
	daysLeft: sum,
	text: z.string(),
});

const payoffSummary: z.ZodType<PayoffSummary> = z.object({
	state: z.enum(["paid_off", "never", "none"]),
	headline: z.string(),
	lines: z.array(z.string()),
	warnings: z.array(z.string()),
	plan: payoffPlanSchema,
	snowball: payoffPlanSchema,
});

export const debtsPageSchema: z.ZodType<DebtsPage> = z.object({
	empty: z.boolean(),
	canEdit: z.boolean(),
	countText: z.string(),
	emptyText: z.string(),
	active: z.array(row),
	paidOff: z.array(row),
	totals,
	nextPromo: opt(nextPromo),
	reminders: z.array(promoReminderSchema),
	payoff: payoffSummary.nullable(),
});

/** What the page needs to write one debt back. */
export interface DebtMeta {
	/** Send it back as `basis` when changing or paying off this debt: a change made since is refused as `stale`. */
	readonly basis: string;
	/** The recurring item that pays this debt, or null. */
	readonly recurringId: string | null;
}

export const debtMetaSchema: z.ZodType<DebtMeta> = z.object({
	basis: z.string().min(1).max(40),
	recurringId: id.nullable(),
});

export interface DebtsResponse {
	readonly snapshot: DebtsSnapshot;
	readonly page: DebtsPage;
	/** By debt id, for every debt in `snapshot`. */
	readonly meta: Readonly<Record<string, DebtMeta>>;
}

export const debtsResponseSchema: z.ZodType<DebtsResponse> = z.object({
	snapshot: debtsSnapshotSchema,
	page: debtsPageSchema,
	meta: z.record(id, debtMetaSchema),
});

/** The most extra a month may be set aside for the plan, in cents (the same cap as a debt's own amounts). */
export const DEBTS_EXTRA_MAX_CENTS = 100_000_000;

/** What `GET /api/debts` reads from the query: the extra money a month to plan with (cents, default 0). */
export const debtsQuerySchema = z
	.object({
		extra: z
			.string()
			.regex(/^\d{1,9}$/, { error: "Use a whole number of cents." })
			.transform(Number)
			.pipe(z.number().int().min(0).max(DEBTS_EXTRA_MAX_CENTS))
			.optional(),
	})
	.strict();

export interface DebtCreateBody {
	readonly requestId: string;
	readonly debt: DebtInput;
	/** An existing recurring item that pays this debt (it must be active and not another debt's). Left out or null = none. */
	readonly recurringId?: string | null | undefined;
}

export const debtCreateBodySchema: z.ZodType<DebtCreateBody> = z
	.object({ requestId, debt: debtInputSchema, recurringId: opt(id.nullable()) })
	.strict();

export interface DebtEditBody {
	readonly requestId: string;
	/** The debt's `meta.basis` as the page read it. */
	readonly basis: string;
	readonly debt: DebtInput;
	/** Left out = keep the link; null = unlink; an id = link that item. */
	readonly recurringId?: string | null | undefined;
}

export const debtEditBodySchema: z.ZodType<DebtEditBody> = z
	.object({
		requestId,
		basis: z.string().min(1).max(40),
		debt: debtInputSchema,
		recurringId: opt(id.nullable()),
	})
	.strict();

export interface DebtPaidOffBody {
	readonly requestId: string;
	readonly basis: string;
}

export const debtPaidOffBodySchema: z.ZodType<DebtPaidOffBody> = z
	.object({ requestId, basis: z.string().min(1).max(40) })
	.strict();

/** The form fields a refusal can name: core's {@link DebtField}, and `recurring` for the payment link. */
export type DebtWriteField = DebtField | "recurring";

export type DebtWriteResult =
	| {
			readonly result: "saved";
			readonly debtId: string;
			readonly message: string;
			/** Paying off only: whether a linked recurring item was ended (false when there was none, or it had already ended). */
			readonly recurringEnded?: boolean;
	  }
	| {
			readonly result: "refused";
			readonly message: string;
			readonly errors: Readonly<Partial<Record<DebtWriteField, string>>>;
			readonly first: DebtWriteField | null;
	  }
	| { readonly result: "stale" | "gone"; readonly message: string };

export const debtWriteResultSchema: z.ZodType<DebtWriteResult> = z.union([
	z.object({
		result: z.literal("saved"),
		debtId: id,
		message: z.string(),
		recurringEnded: opt(z.boolean()),
	}),
	z.object({
		result: z.literal("refused"),
		message: z.string(),
		errors: z.partialRecord(
			z.enum([
				"name",
				"kind",
				"balance",
				"apr",
				"minimum",
				"endDate",
				"promoDeadline",
				"deferredInterest",
				"familyLoan",
				"recurring",
			]),
			z.string(),
		),
		first: z
			.enum([
				"name",
				"kind",
				"balance",
				"apr",
				"minimum",
				"endDate",
				"promoDeadline",
				"deferredInterest",
				"familyLoan",
				"recurring",
			])
			.nullable(),
	}),
	z.object({ result: z.enum(["stale", "gone"]), message: z.string() }),
]);

export const DEBT_STALE_WORDS = "This debt was changed since you opened it. Reload the page and try again.";
export const DEBT_GONE_WORDS = "That debt is not on the list any more.";
export const DEBT_PAID_OFF_WORDS = "This debt is already marked paid off, so it can no longer be changed.";
