/**
 * What the app knows about each debt from its bank account and the agency's list (MR-620 to MR-624), put together for the Debts
 * page and the flags. Pure: it only chooses which debts each check applies to; the checks are in `debt-bank.ts`.
 *
 * - **The payment check** is for a debt in a debt management plan with an agency payment day: the amount is its monthly amount
 *   (or what is left, when that is less). A debt that owes nothing is not checked.
 * - **A closed card** is any debt in a plan, still owing or marked paid off.
 * - **Interest and fees** are for any debt with a bank account.
 * - **The estimate** is compared for a debt in a plan with a listed payoff date.
 */

import type { IsoDate } from "./dates.ts";
import {
	cardTotals,
	closedCardCharges,
	paymentCheck,
	payoffProgress,
	type ChargeTotals,
	type DebtBankLine,
	type PaymentCheck,
	type PaymentState,
	type PayoffProgress,
} from "./debt-bank.ts";
import type { Debt } from "./debts.ts";
import type { FlagClosedCardCharge, FlagMissedPayment } from "./flags/types.ts";
import { formatDay, formatMoney } from "./format.ts";

/** What has been read from one debt's bank account. */
export interface DebtBankWatch {
	/** The day watching started: no earlier purchase is new. */
	readonly since: IsoDate;
	/** The day payment checks start, when later than `since` (the plan's terms changed, or days went unread): no earlier pay day is warned about. */
	readonly paymentsSince?: IsoDate | undefined;
	/** The day the bank's data is current to. */
	readonly through: IsoDate;
	readonly lines: readonly DebtBankLine[];
}

/** By debt id. */
export type DebtBankWatches = Readonly<Record<string, DebtBankWatch>>;

function checkOf(debt: Debt, bank: DebtBankWatch | undefined, today: IsoDate): PaymentCheck | undefined {
	if (bank === undefined || debt.status !== "active" || debt.planId === undefined) return undefined;
	if (debt.agencyDay === undefined || debt.minimumCents <= 0 || debt.balanceCents <= 0) return undefined;
	return paymentCheck({
		payDay: debt.agencyDay,
		monthlyCents: Math.min(debt.minimumCents, debt.balanceCents),
		lines: bank.lines,
		watchedSince: bank.paymentsSince ?? bank.since,
		through: bank.through,
		today,
	});
}

const newChargesOf = (debt: Debt, bank: DebtBankWatch | undefined, today: IsoDate): DebtBankLine[] =>
	bank === undefined || debt.planId === undefined
		? []
		: closedCardCharges(bank.lines, { since: bank.since, today });

/** What a debt's card says about its bank account and the agency's estimate; every text is "" when there is nothing to say. */
export interface DebtWatchRow {
	readonly paymentState?: PaymentState;
	readonly paymentText: string;
	readonly missedText: string;
	readonly chargesText: string;
	/** "$12.00 charged Mon, Feb 1: STREAMING CLUB", newest first. */
	readonly newCharges: readonly string[];
	readonly progressState?: PayoffProgress["state"];
	readonly progressText: string;
}

const totalsWords = (month: ChargeTotals, year: ChargeTotals): string =>
	year.interestCents === 0 && year.feeCents === 0
		? "No interest or fees seen this year."
		: `Interest: ${formatMoney(month.interestCents)} this month, ${formatMoney(year.interestCents)} this year. Fees: ${formatMoney(month.feeCents)} this month, ${formatMoney(year.feeCents)} this year.`;

/** The words for one debt. `projected` is the payoff plan's date for it (none when it never pays off). */
export function debtWatchRow(
	debt: Debt,
	bank: DebtBankWatch | undefined,
	today: IsoDate,
	projected: IsoDate | undefined,
): DebtWatchRow {
	const check = checkOf(debt, bank, today);
	const earlier = check?.missed.filter((day) => day !== check.dueDate) ?? [];
	const progress =
		debt.status === "active" && debt.planId !== undefined && debt.agencyPayoffDate !== undefined
			? payoffProgress({
					balanceCents: debt.balanceCents,
					estimated: debt.agencyPayoffDate,
					...(projected === undefined ? {} : { projected }),
				})
			: undefined;
	const totals = bank === undefined ? undefined : cardTotals(bank.lines, today);
	return {
		...(check === undefined ? {} : { paymentState: check.state }),
		paymentText: check?.text ?? "",
		missedText:
			earlier.length === 0
				? ""
				: `No payment showed up for ${earlier.map((day) => formatDay(day)).join(" or ")}${check?.state === "missing" ? " either" : ""}.`,
		chargesText: totals === undefined ? "" : totalsWords(totals.month, totals.year),
		newCharges: newChargesOf(debt, bank, today).map(
			(line) =>
				`${formatMoney(-line.amountCents)} charged ${formatDay(line.day)}${line.description === "" ? "" : `: ${line.description}`}`,
		),
		...(progress === undefined ? {} : { progressState: progress.state }),
		progressText: progress?.text ?? "",
	};
}

/** The two debt alerts (MR-624) across every debt, as the flags take them. */
export function debtAlerts(
	debts: readonly Debt[],
	bank: DebtBankWatches,
	today: IsoDate,
): { readonly missedPayments: FlagMissedPayment[]; readonly closedCardCharges: FlagClosedCardCharge[] } {
	const missedPayments: FlagMissedPayment[] = [];
	const charges: FlagClosedCardCharge[] = [];
	for (const debt of debts) {
		const watch = bank[debt.id];
		const check = checkOf(debt, watch, today);
		for (const dueDate of check?.missed ?? []) {
			missedPayments.push({
				debtId: debt.id,
				debtName: debt.name,
				dueDate,
				monthlyCents: Math.min(debt.minimumCents, debt.balanceCents),
			});
		}
		for (const line of newChargesOf(debt, watch, today)) {
			charges.push({
				debtId: debt.id,
				debtName: debt.name,
				lineId: line.id,
				day: line.day,
				amountCents: line.amountCents,
				description: line.description,
			});
		}
	}
	return { missedPayments, closedCardCharges: charges };
}
