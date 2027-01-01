/** What goes into a workplace plan each month, worked out from the percents of pay and the salary (MR-593). */

import type { RetirementAccount, RetirementMissingPay, RetirementPay } from "./types.ts";

/** A month's own and employer money, or what is needed before it can be worked out. */
export interface PayContributions {
	readonly ownMonthlyCents: number;
	readonly employerMonthlyCents: number;
	/** There when the figures can't be worked out; both are then 0 and the page says so. */
	readonly missing?: RetirementMissingPay;
}

/** A twelfth of a year's percent of pay, down to the cent so twelve months never come to more than the percent. */
const monthlyOfPay = (salaryCents: number, percentBp: number): number =>
	Math.floor((salaryCents * percentBp) / 120_000);

const unknown = (missing: RetirementMissingPay): PayContributions => ({
	ownMonthlyCents: 0,
	employerMonthlyCents: 0,
	missing,
});

/**
 * MR-593: a blank percent beside a filled one is none. Percents of 0 need no salary (nothing goes in); anything else does, and with
 * no percent at all there is nothing to work from.
 */
export function payContributions(pay: RetirementPay | undefined): PayContributions {
	const own = pay?.ownPercentBp;
	const employer = pay?.employerPercentBp;
	if (own === undefined && employer === undefined) return unknown("percent");
	const salary = pay?.salaryCents;
	if (salary === undefined && (own ?? 0) + (employer ?? 0) > 0) return unknown("salary");
	return {
		ownMonthlyCents: monthlyOfPay(salary ?? 0, own ?? 0),
		employerMonthlyCents: monthlyOfPay(salary ?? 0, employer ?? 0),
	};
}

/**
 * The account with its monthly figures as the page reads them: a workplace plan's come from its pay, an IRA keeps the typed one. Run
 * it before a Member's copy drops the percents and salary.
 */
export function withPayContributions(account: RetirementAccount): RetirementAccount {
	if (account.kind !== "workplace") return account;
	const { missing, ...monthly } = payContributions(account.pay);
	const rest = { ...account };
	delete rest.missingPay;
	return { ...rest, ...monthly, ...(missing === undefined ? {} : { missingPay: missing }) };
}
