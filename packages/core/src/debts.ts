/**
 * Debts (MR-420): what the household owes, the checks on one debt, and the promo-deadline reminders. Pure: nothing here reads or
 * writes a database; the Worker runs the same checks again on its own rows. The payoff maths is in `debts-payoff.ts` and the
 * page's words in `debts-page.ts`.
 *
 * Money is integer cents and a rate is integer basis points (2499 = 24.99% a year), never a float. A month's interest on a
 * balance is `round-half-up(balance * aprBp / 120000)` cents (a year of 10,000 basis points, twelve months).
 */

import { daysBetween, isIsoDate, parseIsoDate, type IsoDate } from "./dates.ts";
import { tagNameProblem, tidyTagName } from "./defined-tags.ts";
import { formatMoney } from "./format.ts";

/** The kinds of debt (MR-420); the kind decides which fields it may carry and whether extra money can target it. */
export const DEBT_KINDS = [
	"fixed_term",
	"installment",
	"revolving",
	"promo_purchase",
	"managed_plan",
	"informal",
] as const;
/** One of {@link DEBT_KINDS}. */
export type DebtKind = (typeof DEBT_KINDS)[number];

/** The most a balance or a payment may be, in cents ($1,000,000.00). */
export const DEBT_MAX_CENTS = 100_000_000;
/** The most a rate may be, in basis points (100%). */
export const DEBT_MAX_APR_BP = 10_000;
/** The longest a name may be. */
export const DEBT_NAME_MAX = 60;
/** The longest a debt's tag may be (the tag list's own limit). */
export const DEBT_TAG_MAX = 30;
/** The last day a debt's end or deadline may name (the API's own range for a day). */
export const DEBT_LAST_DAY = "2100-12-31";

/** A debt as saved. A debt is never deleted: paying it off sets `status` and `endedAt`. */
export interface Debt {
	readonly id: string;
	readonly name: string;
	readonly kind: DebtKind;
	/** What is owed now. */
	readonly balanceCents: number;
	/** The day (in the household's time zone) the balance was last typed in; the page shows it, nothing is worked out from it. */
	readonly balanceAsOf: IsoDate;
	/** The yearly rate in basis points; 0 for none. For a promo purchase it is the rate charged back if the deadline is missed. */
	readonly aprBp: number;
	/** What is paid each month (0 = no set payment). */
	readonly minimumCents: number;
	/** The day the last payment falls (fixed term, installment, payment plan). */
	/** Shown on the page only: the payoff plan never reads it (it runs on the balance and the payment). */
	readonly endDate?: IsoDate | undefined;
	/** A promo purchase's deadline: the last day to pay it in full without the deferred interest. */
	readonly promoDeadline?: IsoDate | undefined;
	/** The interest already built up on a promo purchase (from the statement); charged if the deadline is missed. */
	readonly deferredInterestCents: number;
	readonly status: "active" | "paid_off";
	/** The day a paid-off debt was marked paid. */
	readonly endedAt?: IsoDate | undefined;
	/**
	 * This is the family loan (money owed to a person only): the Money movements table's "family loan in" adds to its balance and
	 * "family loan payback" takes from it (MR-137), and the dashboard's Owed card reads it. At most one active debt is.
	 */
	readonly tracksFamilyLoan?: boolean | undefined;
	/**
	 * The debt management plan this debt is enrolled in (MR-480), or none. An enrolled debt's `aprBp` is its lowered rate in the plan and
	 * `minimumCents` is the monthly amount the agency applies to it. It is never a payoff target: extra money does not reach it (MR-481).
	 */
	readonly planId?: string | undefined;
	/**
	 * The debt's tag (MR-484), without the `#`: a Ledger note that carries it moves this balance (MR-485). None when the debt has no tag. The
	 * family loan may have one too, on top of the Money movements words (MR-137).
	 */
	readonly tag?: string | undefined;
	/** The balance was read from the bank (MR-551): it already holds every payment, so tagged lines don't move it. */
	readonly balanceFromBank?: boolean | undefined;
	/** The day of the month the agency says it pays this debt (MR-509). Only for a debt in the plan; shown, never used in any sum. */
	readonly agencyDay?: number | undefined;
	/** The payoff date the agency lists for this debt (MR-509). Only for a debt in the plan; shown, never used in any sum. */
	readonly agencyPayoffDate?: IsoDate | undefined;
}

/** Which kinds can be filled from a bank account (MR-551): money owed to a person has none. */
export const isBankDebtKind = (kind: DebtKind): boolean => kind !== "informal";

/** The kinds that may be enrolled in a debt management plan (MR-480): the ones an agency takes in. */
export const isPlanKind = (kind: DebtKind): boolean => kind === "revolving" || kind === "installment";

/** Which kinds take extra money (everything else is paid its minimum and no more). */
export const isPayoffTarget = (kind: DebtKind): boolean =>
	kind === "revolving" || kind === "installment" || kind === "promo_purchase";

/** A month's interest in cents on a balance at a yearly rate in basis points, half a cent rounding up. */
export function monthlyInterestCents(balanceCents: number, aprBp: number): number {
	return Math.floor((2 * balanceCents * aprBp + 120_000) / 240_000);
}

/** The date `months` calendar months after `date`, on the same day of the month or the month's last day when it has none. */
export function addMonthsClamped(date: IsoDate, months: number): IsoDate {
	const total = Number(date.slice(0, 4)) * 12 + (Number(date.slice(5, 7)) - 1) + months;
	const year = Math.floor(total / 12);
	const month = total - year * 12;
	const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	const day = Math.min(Number(date.slice(8, 10)), lastDay);
	return parseIsoDate(
		`${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
	);
}

// ---------------------------------------------------------------------------------------------------------------
// The check on one debt
// ---------------------------------------------------------------------------------------------------------------

/** A field of the debt form, so a mistake can be shown on it. */
export type DebtField =
	| "name"
	| "kind"
	| "balance"
	| "apr"
	| "minimum"
	| "endDate"
	| "promoDeadline"
	| "deferredInterest"
	| "familyLoan"
	| "plan"
	| "tag"
	| "last4"
	| "agencyDay"
	| "agencyPayoffDate";

/** What the form sends, already read into numbers (the page parses the typed text). */
export interface DebtInput {
	readonly name: string;
	readonly kind: DebtKind;
	readonly balanceCents: number;
	readonly aprBp?: number | undefined;
	readonly minimumCents: number;
	readonly endDate?: string | undefined;
	readonly promoDeadline?: string | undefined;
	readonly deferredInterestCents?: number | undefined;
	readonly tracksFamilyLoan?: boolean | undefined;
	/** The debt is to be enrolled in the active debt management plan (the plan's id travels beside it, not in it). */
	readonly inPlan?: boolean | undefined;
	/** The word a Ledger note types after `#` to move this debt (blank = none). Whether it is free is the Worker's check (`debtTagProblem`). */
	readonly tag?: string | undefined;
	/** The last 4 digits of the account at the bank, so the bank pull can fill the balance (MR-551); blank = none. */
	readonly last4?: string | undefined;
	/** The day of the month the agency pays this debt (MR-509); only for a debt in the plan. */
	readonly agencyDay?: number | undefined;
	/** The agency's estimated payoff date (MR-509); only for a debt in the plan, blank = none. */
	readonly agencyPayoffDate?: string | undefined;
}

/** The debt as it would be saved. */
export interface DebtDraft {
	readonly name: string;
	readonly kind: DebtKind;
	readonly balanceCents: number;
	readonly aprBp: number;
	readonly minimumCents: number;
	readonly endDate?: IsoDate;
	readonly promoDeadline?: IsoDate;
	readonly deferredInterestCents: number;
	/** Only ever `true` (a debt that isn't the family loan carries nothing). */
	readonly tracksFamilyLoan?: true;
	/** Only ever `true` (a debt outside a plan carries nothing). */
	readonly inPlan?: true;
	/** The tag, tidied (lower case, no `#`); left out when there is none. */
	readonly tag?: string;
	/** Left out when there is none. It is saved beside the debt and never part of {@link Debt}, which both people read. */
	readonly last4?: string;
	/** Left out when there is none. */
	readonly agencyDay?: number;
	readonly agencyPayoffDate?: IsoDate;
}

/** The checked debt ready to save, or what to fix. */
export type DebtCheck =
	| { readonly ok: true; readonly debt: DebtDraft }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<DebtField, string>>>;
			/** The first field to fix, in the order the form shows them. */
			readonly first: DebtField;
	  };

const FIELD_ORDER: readonly DebtField[] = [
	"name",
	"kind",
	"plan",
	"balance",
	"last4",
	"apr",
	"minimum",
	"agencyDay",
	"agencyPayoffDate",
	"endDate",
	"promoDeadline",
	"deferredInterest",
	"tag",
	"familyLoan",
];

/** Said when a debt that is not a credit card or a loan is put in a plan. */
export const PLAN_KIND_WORDS =
	"Only a credit card or a loan with an end day can be in a debt management plan.";

const isCents = (n: number): boolean => Number.isSafeInteger(n) && n >= 0 && n <= DEBT_MAX_CENTS;

/**
 * Checks one debt before anything is saved. A name is 1 to {@link DEBT_NAME_MAX} characters; the balance is in whole cents from $0.00
 * to {@link DEBT_MAX_CENTS}. Which other fields apply depends on the kind:
 * - fixed term and installment need an end day, and a payment of more than $0.00; installment also needs a rate; a fixed term's rate may be left out (none);
 * - revolving needs a rate and a payment of more than $0.00, and has no end day;
 * - a promo purchase needs a rate (what is charged back if the deadline is missed), a deadline and a payment of more than $0.00; the interest so far is optional;
 * - a payment plan needs a payment of more than $0.00 and may have a rate and an end day;
 * - money owed to a person has no rate (blank or 0 is fine, anything else is refused), no end day and no deadline, and may have no set payment;
 *   only that kind may be marked as the family loan (`tracksFamilyLoan`);
 * - any kind may have a tag (MR-484): lower case letters and single hyphens, up to 30 characters, a leading `#` dropped;
 * - any kind but money owed to a person may have the last 4 digits of its account at the bank (MR-551);
 * - a debt in a debt management plan may also carry the day of the month the agency pays it (1 to 31) and the agency's estimated payoff date
 *   (MR-509); outside the plan both are refused;
 * - a debt in a debt management plan (`inPlan`) is a credit card or a loan with an end day only (MR-480); its rate is the plan's (0 is fine) and its payment
 *   the monthly amount the agency applies to it, so the rules above hold for it as they do for the kind.
 * A field that does not apply to the kind is refused rather than dropped, so nothing is saved that the page did not show.
 */
export function debtCheck(input: DebtInput): DebtCheck {
	const errors: Partial<Record<DebtField, string>> = {};
	const name = input.name.trim();
	if (name === "") errors.name = "Type a name for this debt.";
	else if (name.length > DEBT_NAME_MAX)
		errors.name = `Keep the name to ${String(DEBT_NAME_MAX)} characters or fewer.`;
	if (!DEBT_KINDS.includes(input.kind)) errors.kind = "Pick what kind of debt this is.";

	if (!isCents(input.balanceCents))
		errors.balance = `Enter an amount from $0.00 to ${formatMoney(DEBT_MAX_CENTS)}.`;

	const kind = input.kind;
	const needsApr = kind === "installment" || kind === "revolving" || kind === "promo_purchase";
	const noApr = kind === "informal";
	if (input.aprBp === undefined) {
		if (needsApr) errors.apr = "Enter the yearly rate (0 if there is none).";
	} else if (!Number.isSafeInteger(input.aprBp) || input.aprBp < 0 || input.aprBp > DEBT_MAX_APR_BP) {
		errors.apr = "Enter a yearly rate from 0% to 100%.";
	} else if (noApr && input.aprBp !== 0) {
		errors.apr = "Money owed to a person has no rate here. Leave it blank (or 0).";
	}

	const needsPayment = kind !== "informal";
	if (!isCents(input.minimumCents))
		errors.minimum = `Enter a payment from $0.00 to ${formatMoney(DEBT_MAX_CENTS)}.`;
	else if (needsPayment && input.minimumCents === 0)
		errors.minimum = "Enter the monthly payment (more than $0.00).";

	const needsEnd = kind === "fixed_term" || kind === "installment";
	const mayEnd = needsEnd || kind === "managed_plan";
	let endDate: IsoDate | undefined;
	if (input.endDate === undefined || input.endDate === "") {
		if (needsEnd) errors.endDate = "Pick the day of the last payment.";
	} else if (!mayEnd) errors.endDate = "This kind of debt has no end day. Leave it blank.";
	else if (!isIsoDate(input.endDate) || input.endDate > DEBT_LAST_DAY)
		errors.endDate = "Pick a real day before 2101.";
	else endDate = input.endDate;

	let promoDeadline: IsoDate | undefined;
	if (input.promoDeadline === undefined || input.promoDeadline === "") {
		if (kind === "promo_purchase") errors.promoDeadline = "Pick the day the deal ends.";
	} else if (kind !== "promo_purchase")
		errors.promoDeadline = "Only a store deal has a deadline. Leave it blank.";
	else if (!isIsoDate(input.promoDeadline) || input.promoDeadline > DEBT_LAST_DAY) {
		errors.promoDeadline = "Pick a real day before 2101.";
	} else promoDeadline = input.promoDeadline;

	const deferred = input.deferredInterestCents ?? 0;
	if (!isCents(deferred))
		errors.deferredInterest = `Enter an amount from $0.00 to ${formatMoney(DEBT_MAX_CENTS)}.`;
	else if (deferred !== 0 && kind !== "promo_purchase") {
		errors.deferredInterest = "Only a store deal builds up deferred interest. Leave it blank.";
	}

	if (input.tracksFamilyLoan === true && kind !== "informal") {
		errors.familyLoan = "Only money owed to a person can be the family loan.";
	}

	if (input.inPlan === true && !isPlanKind(kind)) {
		errors.plan = PLAN_KIND_WORDS;
	}

	const tag = tidyTagName(input.tag ?? "");
	if (tag !== "") {
		const problem = tagNameProblem(tag);
		if (problem !== undefined) errors.tag = problem;
	}

	const last4 = input.last4?.trim() ?? "";
	if (last4 !== "") {
		if (!/^[0-9]{4}$/.test(last4)) errors.last4 = "Enter the last 4 digits, or leave this blank.";
		else if (!isBankDebtKind(kind))
			errors.last4 = "Money owed to a person has no bank account. Leave this blank.";
	}

	const agencyDay = input.agencyDay;
	if (agencyDay !== undefined) {
		if (input.inPlan !== true) errors.agencyDay = "Only a debt in the plan has an agency payment day.";
		else if (!Number.isInteger(agencyDay) || agencyDay < 1 || agencyDay > 31)
			errors.agencyDay = "Enter a day from 1 to 31, or leave this blank.";
	}

	let agencyPayoffDate: IsoDate | undefined;
	if (input.agencyPayoffDate !== undefined && input.agencyPayoffDate !== "") {
		if (input.inPlan !== true) errors.agencyPayoffDate = "Only a debt in the plan has an agency payoff date.";
		else if (!isIsoDate(input.agencyPayoffDate) || input.agencyPayoffDate > DEBT_LAST_DAY)
			errors.agencyPayoffDate = "Pick a real day before 2101.";
		else agencyPayoffDate = input.agencyPayoffDate;
	}

	const first = FIELD_ORDER.find((field) => Object.hasOwn(errors, field));
	if (first !== undefined) return { ok: false, errors, first };
	const debt: DebtDraft = {
		name,
		kind,
		balanceCents: input.balanceCents,
		aprBp: input.aprBp ?? 0,
		minimumCents: input.minimumCents,
		deferredInterestCents: deferred,
		...(endDate === undefined ? {} : { endDate }),
		...(promoDeadline === undefined ? {} : { promoDeadline }),
		...(input.tracksFamilyLoan === true ? { tracksFamilyLoan: true as const } : {}),
		...(input.inPlan === true ? { inPlan: true as const } : {}),
		...(tag === "" ? {} : { tag }),
		...(last4 === "" ? {} : { last4 }),
		...(agencyDay === undefined ? {} : { agencyDay }),
		...(agencyPayoffDate === undefined ? {} : { agencyPayoffDate }),
	};
	return { ok: true, debt };
}

// ---------------------------------------------------------------------------------------------------------------
// Promo reminders
// ---------------------------------------------------------------------------------------------------------------

/** A reminder starts this many days before a deadline, and again closer in. */
export const PROMO_FIRST_REMINDER_DAYS = 60;
/** At this many days or fewer before a promo deadline, the second reminder stage starts. */
export const PROMO_SECOND_REMINDER_DAYS = 30;

/** How close a promo deadline is: inside the first reminder, inside the second, or past. */
export type PromoReminderStage = "sixty" | "thirty" | "past_due";

/** A reminder that a promo purchase's deal is ending or has ended with money still owed. */
export interface PromoReminder {
	readonly debtId: string;
	readonly name: string;
	readonly deadline: IsoDate;
	/** Days from today to the deadline (negative once it has passed, 0 on the day). */
	readonly daysLeft: number;
	readonly stage: PromoReminderStage;
	readonly balanceCents: number;
	/** What to put toward it from each remaining paycheck to clear it in time; none when no paycheck is left or it is past due. */
	readonly neededPerPaycheckCents?: number;
	/** The reminder in plain words. */
	readonly text: string;
}

const days = (n: number): string => `${String(n)} ${n === 1 ? "day" : "days"}`;

/**
 * The reminders due on `today`: one per active promo purchase with a balance, at 60 days or fewer before its deadline (stage
 * "sixty"), 30 or fewer ("thirty", which includes the day itself), and after it ("past_due"). A deadline further off, a paid-off
 * debt, and a balance of 0 give none. `paychecksLeft` is how many paydays fall on or before the deadline, by debt id; the caller
 * counts them from the schedule. Most urgent first (past due, then the nearest deadline).
 */
export function promoReminders(
	debts: readonly Debt[],
	today: IsoDate,
	paychecksLeft: Readonly<Record<string, number>>,
): PromoReminder[] {
	const out: PromoReminder[] = [];
	for (const debt of debts) {
		if (debt.status !== "active" || debt.kind !== "promo_purchase" || debt.balanceCents <= 0) continue;
		if (debt.promoDeadline === undefined) continue;
		const daysLeft = daysBetween(today, debt.promoDeadline);
		const stage: PromoReminderStage | undefined =
			daysLeft < 0
				? "past_due"
				: daysLeft <= PROMO_SECOND_REMINDER_DAYS
					? "thirty"
					: daysLeft <= PROMO_FIRST_REMINDER_DAYS
						? "sixty"
						: undefined;
		if (stage === undefined) continue;
		const owed = formatMoney(debt.balanceCents);
		const paychecks = paychecksLeft[debt.id] ?? 0;
		let text: string;
		let need: number | undefined;
		if (stage === "past_due") {
			text = `The deal on ${debt.name} ended ${days(-daysLeft)} ago with ${owed} still owed. The interest it was holding back may now be charged. Check your statement.`;
		} else {
			const when = daysLeft === 0 ? "ends today" : `ends in ${days(daysLeft)}`;
			if (paychecks >= 1) {
				need = Math.ceil(debt.balanceCents / paychecks);
				text = `The deal on ${debt.name} ${when}. You owe ${owed}: set aside ${formatMoney(need)} from each of the ${String(paychecks)} ${paychecks === 1 ? "paycheck" : "paychecks"} left to pay it in full.`;
			} else {
				text = `The deal on ${debt.name} ${when}. You owe ${owed} and no paycheck is left before then: pay it in full now to avoid the interest.`;
			}
		}
		out.push({
			debtId: debt.id,
			name: debt.name,
			deadline: debt.promoDeadline,
			daysLeft,
			stage,
			balanceCents: debt.balanceCents,
			...(need === undefined ? {} : { neededPerPaycheckCents: need }),
			text,
		});
	}
	return out.sort(
		(a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name) || a.debtId.localeCompare(b.debtId),
	);
}
