/**
 * The College page on the wire (MR-560 to MR-566): what `GET /api/college` answers and what the four writes send and answer.
 * The page's words and sums are not sent: the page runs core's `collegePage` on the snapshot. A refusal, a stale page and a kid
 * who is gone are answers (200), not errors. The bodies check shape and size only; `collegeKidCheck` words the mistakes.
 *
 * - `GET /api/college`: {@link CollegeResponse}, for everyone signed in.
 * - `POST /api/college/kids`, `PATCH /api/college/kids/:id`, `POST /api/college/kids/:id/remove` and
 *   `PUT /api/college/assumptions`: the admin's (403 for a member).
 */

import { z } from "zod";
import {
	COLLEGE_ASSUMPTION_FIELD_ORDER,
	COLLEGE_GOALS,
	COLLEGE_KID_FIELD_ORDER,
	type CollegeAssumptionErrors,
	type CollegeAssumptionField,
	type CollegeAssumptions,
	type CollegeAssumptionsInput,
	type CollegeKid,
	type CollegeKidErrors,
	type CollegeKidField,
	type CollegeKidInput,
} from "./college.ts";
import type { CollegeSnapshot } from "./college-page.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";
import { accountDepositsSchema, listedDepositLineSchema } from "./retirement/wire.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

/** A form that does not pass the checks: the fields carry their own words. */
export const COLLEGE_CHECK_WORDS = "Some of what you entered needs another look.";
/** The answer to a write that worked. */
export const COLLEGE_SAVED_WORDS = "Saved.";
/** Refuses a change made from an out-of-date page. */
export const COLLEGE_STALE_WORDS =
	"This changed since you opened it, so nothing was saved. The page is being read again.";
/** Refuses a change to a kid who has been removed. */
export const COLLEGE_GONE_WORDS = "That kid is not on the list any more.";
/** Refuses another kid once the list is full. */
export const COLLEGE_FULL_WORDS = "The list is full. Remove a kid before adding another.";

const day = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Not a real day.",
});
const id = z.string().min(1).max(64);
// The new kid's id is made from the request id, and an id is at most 64.
const requestId = z.string().min(1).max(54);
const basis = z.string().min(1).max(64);
// The same bound as MAX_REQUEST_CENTS in wire.ts (which re-exports this file, so it can't be imported back).
const cents = z.number().int().min(-1_000_000_000).max(1_000_000_000);
const whole = z.number().int().min(-1_000_000).max(1_000_000);

const assumptionShape = { growthBp: whole, costIncreaseBp: whole, fourYearCents: cents, twoYearCents: cents };
/** What a write sends: never a price year, which is the server's to set. */
export const collegeAssumptionsInputSchema: z.ZodType<CollegeAssumptionsInput> = z
	.object(assumptionShape)
	.strict();
/** Checks the saved assumptions, price years included. */
export const collegeAssumptionsSchema: z.ZodType<CollegeAssumptions> = z
	.object({ ...assumptionShape, fourYearPriceYear: whole, twoYearPriceYear: whole })
	.strict();

/** Checks one saved kid. */
export const collegeKidSchema: z.ZodType<CollegeKid> = z.object({
	id,
	name: z.string(),
	birthYear: whole,
	birthMonth: whole,
	goal: z.enum(COLLEGE_GOALS),
	startYear: z.exactOptional(whole),
	balanceCents: cents,
	balanceAsOf: day,
	monthlyCents: cents,
	yearCostCents: z.exactOptional(cents),
	yearCostPriceYear: z.exactOptional(whole),
	balanceFromBank: z.exactOptional(z.boolean()),
	deposits: z.exactOptional(accountDepositsSchema),
	bankLines: z.exactOptional(z.array(listedDepositLineSchema)),
});

/** Checks the rows the page's sums run on (MR-560 to MR-566). */
export const collegeSnapshotSchema: z.ZodType<CollegeSnapshot> = z.object({
	today: day,
	kids: z.array(collegeKidSchema),
	assumptions: collegeAssumptionsSchema,
});

/** What the College page reads: the snapshot and what each write must send back. */
export interface CollegeResponse {
	readonly snapshot: CollegeSnapshot;
	/** True for the admin: show the buttons. The Worker checks the role again on every write. */
	readonly canEdit: boolean;
	/** By kid id, what a change or a removal sends back; `last4` is the admin's only (MR-567). */
	readonly meta: Readonly<Record<string, { readonly basis: string; readonly last4?: string | undefined }>>;
	/** What a change to the assumptions sends back. */
	readonly assumptionsBasis: string;
}

/** Checks the College page's answer. */
export const collegeResponseSchema: z.ZodType<CollegeResponse> = z.object({
	snapshot: collegeSnapshotSchema,
	canEdit: z.boolean(),
	meta: z.record(z.string(), z.object({ basis, last4: z.exactOptional(z.string().max(4)) })),
	assumptionsBasis: basis,
});

const kidInput: z.ZodType<CollegeKidInput> = z
	.object({
		name: z.string().max(200),
		birthYear: whole,
		birthMonth: whole,
		goal: z.string().max(20),
		startYear: z.exactOptional(whole),
		balanceCents: cents,
		balanceAsOf: z.string().max(10),
		monthlyCents: cents,
		yearCostCents: z.exactOptional(cents),
		last4: z.exactOptional(z.string().max(32)),
	})
	.strict();

/** A request to add a kid. */
export interface CollegeKidCreateBody {
	readonly requestId: string;
	readonly kid: CollegeKidInput;
}
/** A request to change a kid, naming the version the page read. */
export interface CollegeKidEditBody extends CollegeKidCreateBody {
	/** The kid's `meta.basis` as read. */
	readonly basis: string;
}
/** A request to remove a kid. */
export interface CollegeKidRemoveBody {
	readonly requestId: string;
	readonly basis: string;
}
/** A request to change the household's college assumptions. */
export interface CollegeAssumptionsBody {
	readonly requestId: string;
	readonly basis: string;
	readonly assumptions: CollegeAssumptionsInput;
}

/** Checks an add-a-kid request. */
export const collegeKidCreateBodySchema: z.ZodType<CollegeKidCreateBody> = z
	.object({ requestId, kid: kidInput })
	.strict();
/** Checks a change-a-kid request. */
export const collegeKidEditBodySchema: z.ZodType<CollegeKidEditBody> = z
	.object({ requestId, basis, kid: kidInput })
	.strict();
/** Checks a remove-a-kid request. */
export const collegeKidRemoveBodySchema: z.ZodType<CollegeKidRemoveBody> = z
	.object({ requestId, basis })
	.strict();
/** Checks an assumptions change. */
export const collegeAssumptionsBodySchema: z.ZodType<CollegeAssumptionsBody> = z
	.object({ requestId, basis, assumptions: collegeAssumptionsInputSchema })
	.strict();

/** What a kid write answers. */
export type CollegeKidResult =
	| { readonly result: "saved"; readonly kidId: string; readonly message: string }
	| {
			readonly result: "refused";
			readonly message: string;
			readonly errors: CollegeKidErrors;
			readonly first: CollegeKidField | null;
	  }
	| { readonly result: "stale" | "gone"; readonly message: string };

/** What an assumptions write answers. */
export type CollegeAssumptionsResult =
	| { readonly result: "saved"; readonly message: string }
	| {
			readonly result: "refused";
			readonly message: string;
			readonly errors: CollegeAssumptionErrors;
			readonly first: CollegeAssumptionField;
	  }
	| { readonly result: "stale"; readonly message: string };

const message = z.string();
const kidErrors: z.ZodType<CollegeKidErrors> = z.partialRecord(z.enum(COLLEGE_KID_FIELD_ORDER), z.string());
const assumptionErrors: z.ZodType<CollegeAssumptionErrors> = z.partialRecord(
	z.enum(COLLEGE_ASSUMPTION_FIELD_ORDER),
	z.string(),
);

/** Checks the answer to a kid write. */
export const collegeKidResultSchema: z.ZodType<CollegeKidResult> = z.discriminatedUnion("result", [
	z.object({ result: z.literal("saved"), kidId: id, message }),
	z.object({
		result: z.literal("refused"),
		message,
		errors: kidErrors,
		first: z.enum(COLLEGE_KID_FIELD_ORDER).nullable(),
	}),
	z.object({ result: z.literal("stale"), message }),
	z.object({ result: z.literal("gone"), message }),
]);

/** Checks the answer to an assumptions write. */
export const collegeAssumptionsResultSchema: z.ZodType<CollegeAssumptionsResult> = z.discriminatedUnion(
	"result",
	[
		z.object({ result: z.literal("saved"), message }),
		z.object({
			result: z.literal("refused"),
			message,
			errors: assumptionErrors,
			first: z.enum(COLLEGE_ASSUMPTION_FIELD_ORDER),
		}),
		z.object({ result: z.literal("stale"), message }),
	],
);
