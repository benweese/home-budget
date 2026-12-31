/**
 * The Retirement page's forms: what is typed (all text), read into what the writes send. Core's checks decide what is accepted; this
 * only turns text into figures, and says so when it can't.
 */

import {
	aprText,
	centsInputText,
	parseAmountText,
	parseRateText,
	retirementAccountCheck,
	retirementAssumptionsCheck,
	retirementBalanceCheck,
	retirementEstimateCheck,
	retirementProfileCheck,
	type IsoDate,
	type RetirementAccount,
	type RetirementAccountInput,
	type RetirementAccountKind,
	type RetirementAssumptions,
	type RetirementErrors,
	type RetirementField,
	type RetirementPay,
	type SocialSecurityFigures,
} from "@home-budget/core";
import { RETIREMENT_WORDS } from "./retirement-words.ts";

/** One person's birth month and year as picked. */
export interface ProfileForm {
	readonly month: string;
	readonly year: string;
}

/** A retirement account as typed. */
export interface AccountForm {
	readonly name: string;
	readonly kind: RetirementAccountKind;
	readonly own: string;
	readonly employer: string;
	readonly last4: string;
	/** A workplace plan's percents and salary, for reference only; blank for none. */
	readonly ownPercent: string;
	readonly employerPercent: string;
	readonly salary: string;
	/** The first balance, on a new account only; blank for none. */
	readonly balance: string;
	readonly asOf: string;
}

/** A new balance for an account, as typed. */
export interface BalanceForm {
	readonly balance: string;
	readonly asOf: string;
}

/** The three Social Security estimates as typed. */
export interface EstimateForm {
	readonly at62: string;
	readonly at67: string;
	readonly at70: string;
}

/** The figures the projections assume, as typed. */
export interface AssumptionsForm {
	readonly growth: string;
	readonly spread: string;
	readonly withdrawal: string;
	readonly ssLow: string;
}

/** A typed form turned into figures, or its mistakes and which box to focus. */
export type Read<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly errors: RetirementErrors; readonly first: RetirementField };

type Problems = Partial<Record<RetirementField, string>>;

/** The fields each form shows, in order: the first with a mistake takes focus. */
export const FORM_ORDER = {
	profile: ["birthMonth"],
	account: [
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
	],
	balance: ["balance", "asOf"],
	estimate: ["at62", "at67", "at70"],
	assumptions: ["growth", "spread", "withdrawal", "ssLow"],
} as const satisfies Record<string, readonly RetirementField[]>;

/** A read with mistakes, focusing the first box of the form that has one. */
export const failed = (order: readonly RetirementField[], errors: Problems): Read<never> => ({
	ok: false,
	errors,
	first: order.find((field) => Object.hasOwn(errors, field)) ?? "name",
});

/** A typed amount, or a problem on `field`. Blank is `blank` (undefined = it must be typed). */
function amount(text: string, field: RetirementField, problems: Problems, blank?: number): number {
	if (text.trim() === "" && blank !== undefined) return blank;
	const read = parseAmountText(text);
	if ("cents" in read) return read.cents;
	problems[field] = read.problem;
	return 0;
}

/** Checks a picked birth month and year together with the slider's retirement age. */
export function readProfile(form: ProfileForm, targetAge: number, today: IsoDate) {
	const { month, year } = form;
	if ((month === "") !== (year === "")) {
		return failed(FORM_ORDER.profile, { birthMonth: "Choose both the month and the year, or neither." });
	}
	return retirementProfileCheck({ birthMonth: month === "" ? null : `${year}-${month}`, targetAge }, today);
}

/** An account to save, with its first balance when one was typed. */
export interface AccountRead {
	readonly account: RetirementAccountInput;
	readonly balance?: { readonly cents: number; readonly asOf: IsoDate };
}

/** The typed percents and salary; a blank box is not saved. */
function payOf(form: AccountForm, problems: Problems): RetirementPay {
	const percent = (text: string, field: "ownPercent" | "employerPercent"): number | undefined => {
		const read = parseRateText(text);
		if ("basisPoints" in read) return read.basisPoints;
		problems[field] = RETIREMENT_WORDS.percentProblem;
		return undefined;
	};
	const ownPercentBp = percent(form.ownPercent, "ownPercent");
	const employerPercentBp = percent(form.employerPercent, "employerPercent");
	const salaryCents = form.salary.trim() === "" ? undefined : amount(form.salary, "salary", problems);
	return {
		...(ownPercentBp === undefined ? {} : { ownPercentBp }),
		...(employerPercentBp === undefined ? {} : { employerPercentBp }),
		...(salaryCents === undefined ? {} : { salaryCents }),
	};
}

/** Reads the typed account form and checks it with core. */
export function readAccount(form: AccountForm, today: IsoDate): Read<AccountRead> {
	const problems: Problems = {};
	const own = amount(form.own, "own", problems, 0);
	const employer = form.kind === "ira" ? 0 : amount(form.employer, "employer", problems, 0);
	const balance = form.balance.trim() === "" ? undefined : amount(form.balance, "balance", problems);
	const account = retirementAccountCheck({
		name: form.name,
		kind: form.kind,
		ownMonthlyCents: own,
		employerMonthlyCents: employer,
		last4: form.last4.trim(),
		pay: form.kind === "ira" ? {} : payOf(form, problems),
	});
	const dated =
		balance === undefined ? undefined : retirementBalanceCheck({ cents: balance, asOf: form.asOf }, today);
	const errors: Problems = {
		...(account.ok ? {} : account.errors),
		...(dated === undefined || dated.ok ? {} : dated.errors),
		...problems,
	};
	if (!account.ok || (dated !== undefined && !dated.ok) || Object.keys(errors).length > 0)
		return failed(FORM_ORDER.account, errors);
	return {
		ok: true,
		value: { account: account.value, ...(dated === undefined ? {} : { balance: dated.value }) },
	};
}

/** Reads the typed balance and checks it with core. */
export function readBalance(form: BalanceForm, today: IsoDate) {
	const problems: Problems = {};
	const cents = amount(form.balance, "balance", problems);
	const checked = retirementBalanceCheck({ cents, asOf: form.asOf }, today);
	const errors: Problems = { ...(checked.ok ? {} : checked.errors), ...problems };
	if (!checked.ok || Object.keys(errors).length > 0) return failed(FORM_ORDER.balance, errors);
	return checked;
}

/** Reads the typed Social Security estimates and checks them with core. */
export function readEstimate(form: EstimateForm): Read<SocialSecurityFigures> {
	const problems: Problems = {};
	const figures = {
		at62Cents: amount(form.at62, "at62", problems),
		at67Cents: amount(form.at67, "at67", problems),
		at70Cents: amount(form.at70, "at70", problems),
	};
	// A figure that couldn't be read is not compared with the others: its own problem is the one to fix.
	if (Object.keys(problems).length > 0) return failed(FORM_ORDER.estimate, problems);
	return retirementEstimateCheck(figures);
}

/** Reads the typed assumptions and checks them with core. */
export function readAssumptions(form: AssumptionsForm): Read<RetirementAssumptions> {
	const problems: Problems = {};
	const rate = (text: string, field: RetirementField): number => {
		const read = parseRateText(text);
		if ("basisPoints" in read && read.basisPoints !== undefined) return read.basisPoints;
		problems[field] = "Enter a percent, like 5 or 4.5.";
		return 0;
	};
	const growthBp = rate(form.growth, "growth");
	const spreadBp = rate(form.spread, "spread");
	const withdrawalBp = rate(form.withdrawal, "withdrawal");
	const low = form.ssLow.replace(/[%\s]/g, "");
	const ssLowPercent = /^\d{1,3}$/.test(low) ? Number(low) : -1;
	const checked = retirementAssumptionsCheck({ growthBp, spreadBp, withdrawalBp, ssLowPercent });
	const errors: Problems = { ...(checked.ok ? {} : checked.errors), ...problems };
	if (!checked.ok || Object.keys(errors).length > 0) return failed(FORM_ORDER.assumptions, errors);
	return checked;
}

/** The profile form filled in with a saved birth month. */
export const profileFormOf = (birthMonth: string | undefined): ProfileForm => ({
	month: birthMonth?.slice(5, 7) ?? "",
	year: birthMonth?.slice(0, 4) ?? "",
});

const percentText = (bp: number | undefined): string =>
	bp === undefined ? "" : aprText(bp).replace("%", "");

/** The account form for a saved account, or a new one. */
export const accountFormOf = (account: RetirementAccount | undefined, today: IsoDate): AccountForm => ({
	name: account?.name ?? "",
	kind: account?.kind ?? "workplace",
	own: account === undefined || account.ownMonthlyCents === 0 ? "" : centsInputText(account.ownMonthlyCents),
	employer:
		account === undefined || account.employerMonthlyCents === 0
			? ""
			: centsInputText(account.employerMonthlyCents),
	last4: account?.last4 ?? "",
	ownPercent: percentText(account?.pay?.ownPercentBp),
	employerPercent: percentText(account?.pay?.employerPercentBp),
	salary: account?.pay?.salaryCents === undefined ? "" : centsInputText(account.pay.salaryCents),
	balance: "",
	asOf: today,
});

/** Blank unless entered this year: last year's figures must never be saved as this year's by pressing Save. */
export const estimateFormOf = (
	estimate: (SocialSecurityFigures & { readonly enteredYear: number }) | undefined,
	year: number,
): EstimateForm =>
	estimate === undefined || estimate.enteredYear !== year
		? { at62: "", at67: "", at70: "" }
		: {
				at62: centsInputText(estimate.at62Cents),
				at67: centsInputText(estimate.at67Cents),
				at70: centsInputText(estimate.at70Cents),
			};

/** The assumptions form filled in with the saved figures. */
export const assumptionsFormOf = (a: RetirementAssumptions): AssumptionsForm => ({
	growth: aprText(a.growthBp).replace("%", ""),
	spread: aprText(a.spreadBp).replace("%", ""),
	withdrawal: aprText(a.withdrawalBp).replace("%", ""),
	ssLow: String(a.ssLowPercent),
});
