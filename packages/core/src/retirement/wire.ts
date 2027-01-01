/**
 * The Retirement page on the wire (MR-540 to MR-550): what the read answers, what each write sends and what it gets back. The rules are
 * in `page.ts`, `math.ts` and `checks.ts`; this file only says what crosses the wire. Shapes are checked here; words and ranges by the
 * checks, which the Worker runs again.
 *
 * - `GET /api/retirement`: {@link RetirementResponse} (everyone). The app works the figures out itself (`retirementPage`), so a slider
 *   moves without asking the server. A member's answer has no account's last four digits.
 * - Every write is the admin's and answers {@link RetirementWriteResult} (200 for saved, refused, stale and gone; 403 for a member).
 *   `PUT /api/retirement/people/:id`, `POST /api/retirement/accounts`, `PATCH /api/retirement/accounts/:id`,
 *   `POST /api/retirement/accounts/:id/archive`, `POST /api/retirement/accounts/:id/balance`, `POST /api/retirement/estimates`,
 *   `PUT /api/retirement/assumptions`.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "../dates.ts";
import type { AccountDeposits } from "../deposits.ts";
import type { RetirementAccountInput, RetirementField } from "./checks.ts";
import type { SocialSecurityFigures } from "./math.ts";
import {
	RETIREMENT_ACCOUNT_KINDS,
	RETIREMENT_BALANCE_SOURCES,
	RETIREMENT_MISSING_PAY,
	type RetirementBankLine,
	type RetirementPay,
	type RetirementAccount,
	type RetirementAssumptions,
	type RetirementBalance,
	type RetirementEstimate,
	type RetirementPerson,
	type RetirementSnapshot,
} from "./types.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;
const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const id = z.string().min(1).max(64);
const requestId = z.string().min(1).max(54);
/**
 * The row's version the person saw; "" while there is no row yet. An estimate's version is its row id, which holds a
 * request id, so the two lengths go together.
 */
const basis = z.string().max(64);
const cents = z.number().int();
/** A typed word: the length is a shape check only; the checks decide what is allowed. */
const word = z.string().max(200);
const kind = z.enum(RETIREMENT_ACCOUNT_KINDS);

const person: z.ZodType<RetirementPerson> = z.object({
	id,
	name: z.string(),
	birthMonth: opt(z.string()),
	targetAge: z.number().int(),
});

const balance: z.ZodType<RetirementBalance> = z.object({
	asOf: day,
	cents,
	source: z.enum(RETIREMENT_BALANCE_SOURCES),
});

const month = z.string().regex(/^\d{4}-\d{2}$/);

/** Checks what an account's lines say has gone in (also the College page's). */
export const accountDepositsSchema: z.ZodType<AccountDeposits> = z.object({
	since: day,
	soFarCents: cents,
	monthly: opt(z.object({ cents, ownCents: opt(cents), fromMonth: month, toMonth: month })),
	readThrough: opt(day),
});

const pay: z.ZodType<RetirementPay> = z.object({
	ownPercentBp: opt(z.number().int()),
	employerPercentBp: opt(z.number().int()),
	salaryCents: opt(cents),
});

/** Checks one listed bank line. */
export const listedDepositLineSchema: z.ZodType<RetirementBankLine> = z.object({
	day,
	cents,
	text: z.string(),
	counted: z.boolean(),
});

const account: z.ZodType<RetirementAccount> = z.object({
	id,
	personId: id,
	name: z.string(),
	kind,
	ownMonthlyCents: cents,
	employerMonthlyCents: cents,
	missingPay: opt(z.enum(RETIREMENT_MISSING_PAY)),
	last4: opt(z.string()),
	linked: z.boolean(),
	balance: opt(balance),
	deposits: opt(accountDepositsSchema),
	pay: opt(pay),
	bankLines: opt(z.array(listedDepositLineSchema)),
});

const estimate: z.ZodType<RetirementEstimate> = z.object({
	personId: id,
	enteredYear: z.number().int(),
	at62Cents: cents,
	at67Cents: cents,
	at70Cents: cents,
});

const assumptions: z.ZodType<RetirementAssumptions> = z.object({
	growthBp: z.number().int(),
	spreadBp: z.number().int(),
	withdrawalBp: z.number().int(),
	ssLowPercent: z.number().int(),
});

/** Checks the snapshot the page works its figures from. */
export const retirementSnapshotSchema: z.ZodType<RetirementSnapshot> = z.object({
	today: day,
	people: z.array(person),
	accounts: z.array(account),
	estimates: z.array(estimate),
	assumptions,
});

/** What the page needs to write back: each row's version, by person or account id. */
export interface RetirementMeta {
	readonly people: Readonly<Record<string, string>>;
	readonly accounts: Readonly<Record<string, string>>;
	/** This year's estimate, by person id. */
	readonly estimates: Readonly<Record<string, string>>;
	readonly assumptions: string;
}

/** What `GET /api/retirement` answers; `canEdit` is true for the admin. */
export interface RetirementResponse {
	readonly snapshot: RetirementSnapshot;
	readonly meta: RetirementMeta;
	readonly canEdit: boolean;
}

/** Checks a {@link RetirementResponse}. */
export const retirementResponseSchema: z.ZodType<RetirementResponse> = z.object({
	snapshot: retirementSnapshotSchema,
	meta: z.object({
		people: z.record(z.string(), z.string()),
		accounts: z.record(z.string(), z.string()),
		estimates: z.record(z.string(), z.string()),
		assumptions: z.string(),
	}),
	canEdit: z.boolean(),
});

/** Body of `PUT /api/retirement/people/:id` (admin). */
export interface RetirementProfileBody {
	readonly requestId: string;
	readonly basis: string;
	readonly birthMonth: string | null;
	readonly targetAge: number;
}

/** Checks a {@link RetirementProfileBody}. */
export const retirementProfileBodySchema: z.ZodType<RetirementProfileBody> = z.object({
	requestId,
	basis,
	birthMonth: z.string().max(7).nullable(),
	targetAge: z.number().int(),
});

const accountDraft: z.ZodType<RetirementAccountInput> = z.object({
	name: word,
	kind,
	ownMonthlyCents: cents,
	employerMonthlyCents: cents,
	last4: z.string().max(4),
	pay: opt(pay),
});

const balanceDraft = z.object({ cents, asOf: day });

/** Body of `POST /api/retirement/accounts` (admin). */
export interface RetirementAccountCreateBody {
	readonly requestId: string;
	readonly personId: string;
	readonly account: RetirementAccountInput;
	/** The first balance, when one is typed with the new account. */
	readonly balance?: { readonly cents: number; readonly asOf: IsoDate };
}

/** Checks a {@link RetirementAccountCreateBody}. */
export const retirementAccountCreateBodySchema: z.ZodType<RetirementAccountCreateBody> = z.object({
	requestId,
	personId: id,
	account: accountDraft,
	balance: opt(balanceDraft),
});

/** Body of `PATCH /api/retirement/accounts/:id` (admin). */
export interface RetirementAccountEditBody {
	readonly requestId: string;
	readonly basis: string;
	readonly account: RetirementAccountInput;
}

/** Checks a {@link RetirementAccountEditBody}. */
export const retirementAccountEditBodySchema: z.ZodType<RetirementAccountEditBody> = z.object({
	requestId,
	basis,
	account: accountDraft,
});

/** Body of `POST /api/retirement/accounts/:id/archive` (admin). */
export interface RetirementAccountRemoveBody {
	readonly requestId: string;
	readonly basis: string;
}

/** Checks a {@link RetirementAccountRemoveBody}. */
export const retirementAccountRemoveBodySchema: z.ZodType<RetirementAccountRemoveBody> = z.object({
	requestId,
	basis,
});

/** Body of `POST /api/retirement/accounts/:id/balance` (admin). */
export interface RetirementBalanceBody {
	readonly requestId: string;
	readonly cents: number;
	readonly asOf: IsoDate;
}

/** Checks a {@link RetirementBalanceBody}. */
export const retirementBalanceBodySchema: z.ZodType<RetirementBalanceBody> = z.object({
	requestId,
	cents,
	asOf: day,
});

/** Body of `POST /api/retirement/estimates` (admin). */
export interface RetirementEstimateBody extends SocialSecurityFigures {
	readonly requestId: string;
	readonly personId: string;
	/** This year's estimate as the person saw it, or "" when there was none. */
	readonly basis: string;
}

/** Checks a {@link RetirementEstimateBody}. */
export const retirementEstimateBodySchema: z.ZodType<RetirementEstimateBody> = z.object({
	requestId,
	personId: id,
	basis,
	at62Cents: cents,
	at67Cents: cents,
	at70Cents: cents,
});

/** Body of `PUT /api/retirement/assumptions` (admin). */
export interface RetirementAssumptionsBody extends RetirementAssumptions {
	readonly requestId: string;
	readonly basis: string;
}

/** Checks a {@link RetirementAssumptionsBody}. */
export const retirementAssumptionsBodySchema: z.ZodType<RetirementAssumptionsBody> = z.object({
	requestId,
	basis,
	growthBp: z.number().int(),
	spreadBp: z.number().int(),
	withdrawalBp: z.number().int(),
	ssLowPercent: z.number().int(),
});

/** The answer to every retirement write; a refusal, a stale page and a missing row are not errors. */
export type RetirementWriteResult =
	| { readonly result: "saved"; readonly message: string }
	| {
			readonly result: "refused";
			readonly message: string;
			readonly errors: Partial<Record<RetirementField, string>>;
			readonly first: RetirementField;
	  }
	| { readonly result: "stale" | "gone"; readonly message: string };

const field: z.ZodType<RetirementField> = z.enum([
	"birthMonth",
	"targetAge",
	"name",
	"kind",
	"own",
	"employer",
	"last4",
	"ownPercent",
	"employerPercent",
	"salary",
	"balance",
	"asOf",
	"at62",
	"at67",
	"at70",
	"growth",
	"spread",
	"withdrawal",
	"ssLow",
]);

/** Checks a {@link RetirementWriteResult}. */
export const retirementWriteResultSchema: z.ZodType<RetirementWriteResult> = z.discriminatedUnion("result", [
	z.object({ result: z.literal("saved"), message: z.string() }),
	z.object({
		result: z.literal("refused"),
		message: z.string(),
		errors: z.partialRecord(field, z.string()),
		first: field,
	}),
	z.object({ result: z.literal(["stale", "gone"]), message: z.string() }),
]);
