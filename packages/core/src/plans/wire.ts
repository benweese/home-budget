/**
 * The Savings plans page on the wire (MR-225, MR-226): the snapshot the page reads, the one write (a {@link PlanProposal} and the
 * press's id) and what it answers. A refusal carries the same per-field words as `planProposalCheck`, because the Worker runs that
 * check again on its own rows; a refusal and "gone" are answers, not errors. An answer never names a plan the asker may not see.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "../dates.ts";
import type { PlanField, PlanProposal } from "./proposal.ts";
import { PLAN_MAX_CENTS, PLAN_MAX_NAME, PLAN_MAX_NOTE, type PlansSnapshot } from "./types.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDateSchema: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const nullable = <T extends z.ZodType>(schema: T) => z.union([schema, z.null()]);
const cents = z.number().int().min(0).max(PLAN_MAX_CENTS);
const period = z.enum(["paycheck", "week"]);
const holder = z.enum(["checking", "savings"]);
const slack = 2;
const opt = z.exactOptional;

const planningSchema = z.object({
	cushionCents: z.number().int(),
	paydays: z.array(isoDateSchema),
	from: isoDateSchema,
	headroom: z.object({ paycheckCents: z.number().int().min(0), weekCents: z.number().int().min(0) }),
	hiddenCommitted: z.object({ paycheckCents: z.number().int().min(0), weekCents: z.number().int().min(0) }),
});

const depositSchema = z.object({
	id: z.string(),
	day: isoDateSchema,
	cents: z.number().int(),
	note: z.string(),
	by: z.string(),
});

/** A plan the viewer may read, on the wire. */
export const planSchema = z.object({
	id: z.string(),
	name: z.string(),
	costCents: z.number().int(),
	targetDate: nullable(isoDateSchema),
	openingCents: z.number().int(),
	planCents: z.number().int(),
	period,
	note: z.string(),
	private: z.boolean(),
	holder,
	ownerId: z.string(),
	startedOn: isoDateSchema,
	closedOn: nullable(isoDateSchema),
	deposits: z.array(depositSchema),
});

/** What the Savings plans page reads. */
export const plansSnapshotSchema: z.ZodType<PlansSnapshot> = z.object({
	today: isoDateSchema,
	viewerId: z.string(),
	people: z.array(z.object({ id: z.string(), name: z.string() })),
	plans: z.array(planSchema),
	// Another person's private plans: an amount and nothing else. The schema has no other key, so none can be read.
	hidden: z.array(z.object({ savedCents: z.number().int() }).strict()),
	planning: planningSchema,
});

const fieldsShape = {
	name: z.string().max(PLAN_MAX_NAME * slack),
	costCents: cents,
	savedCents: cents,
	targetDate: nullable(isoDateSchema),
	planCents: cents,
	period,
	private: z.boolean(),
	note: z.string().max(PLAN_MAX_NOTE * slack),
};

/** A proposal on the wire; strict, so no unknown key slips through. */
export const planProposalSchema: z.ZodType<PlanProposal> = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("create"), plan: z.object({ ...fieldsShape, holder }).strict() }).strict(),
	z
		.object({
			kind: z.literal("edit"),
			planId: z.string().min(1).max(100),
			changes: z
				.object({
					name: opt(fieldsShape.name),
					costCents: opt(fieldsShape.costCents),
					savedCents: opt(fieldsShape.savedCents),
					targetDate: opt(fieldsShape.targetDate),
					planCents: opt(fieldsShape.planCents),
					period: opt(fieldsShape.period),
					private: opt(fieldsShape.private),
					note: opt(fieldsShape.note),
				})
				.strict(),
		})
		.strict(),
	z.object({ kind: z.literal("close"), planId: z.string().min(1).max(100) }).strict(),
	z.object({ kind: z.literal("reopen"), planId: z.string().min(1).max(100) }).strict(),
	z
		.object({
			kind: z.literal("deposit"),
			planId: z.string().min(1).max(100),
			cents: z.number().int(),
			day: isoDateSchema,
			note: z.string().max(PLAN_MAX_NOTE * slack),
		})
		.strict(),
	z
		.object({
			kind: z.literal("undeposit"),
			planId: z.string().min(1).max(100),
			depositId: z.string().min(1).max(100),
		})
		.strict(),
]);

/** The one write: what to change, and the press's id so a retry writes once. */
export interface PlanWriteBody {
	readonly requestId: string;
	readonly proposal: PlanProposal;
}

/** The one write request for plans, with the press's id. */
export const planWriteBodySchema: z.ZodType<PlanWriteBody> = z
	.object({ requestId: z.string().min(1).max(54), proposal: planProposalSchema })
	.strict();

const FIELDS = [
	"name",
	"cost",
	"saved",
	"date",
	"amount",
	"period",
	"holder",
	"private",
	"note",
	"day",
] as const satisfies readonly PlanField[];

/** How a plan write went. */
export type PlanWriteResult =
	| { readonly result: "saved"; readonly planId: string; readonly message: string }
	| {
			readonly result: "refused";
			readonly message: string;
			readonly errors: Readonly<Partial<Record<PlanField, string>>>;
			readonly first: PlanField | null;
	  }
	| { readonly result: "gone"; readonly message: string };

/** {@link PlanWriteResult} on the wire. */
export const planWriteResultSchema: z.ZodType<PlanWriteResult> = z.union([
	z.object({ result: z.literal("saved"), planId: z.string(), message: z.string() }),
	z.object({
		result: z.literal("refused"),
		message: z.string(),
		errors: z.partialRecord(z.enum(FIELDS), z.string()),
		first: nullable(z.enum(FIELDS)),
	}),
	z.object({ result: z.literal("gone"), message: z.string() }),
]);
