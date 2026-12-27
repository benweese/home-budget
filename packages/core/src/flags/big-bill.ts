/**
 * MR-380, a big bill is coming: a Recurring item that takes money out only once a year or less often (a yearly schedule, or every 12
 * months or more) and costs at least $150.00. It is flagged from 90 days before its day ("low", just so you know) and again from 30
 * days before ("medium", worth a look), each stage its own flag, with what to set aside per paycheck to have it ready.
 *
 * The amount is the item's. A variable bill, or an item marked as varying, uses what the bank last posted for it (`lastActualCents`,
 * the item's own amount when nothing posted yet) and the flag says it is an estimate. The per-paycheck figure is the amount over
 * the paychecks that land strictly before the bill's day (every paycheck item of the household, from today on), rounded UP to the
 * cent so the bill is always covered; with no paycheck before it, the whole amount. A bill whose charge has already posted for that
 * time is not warned about. Never high: the rule gives notice, it does not judge. One flag per item, for its next time only.
 */

import { addDays, compareDates, daysBetween, type IsoDate } from "../dates.ts";
import { formatDay } from "../format.ts";
import { scheduledDates } from "../schedule.ts";
import { billPaid } from "./missing-bill.ts";
import { flagId, money, plural, rawFlag } from "./shared.ts";
import {
	FLAG_LIMITS,
	type FlagLimits,
	type FlagRecurring,
	type FlagSeverity,
	type FlagsInput,
	type RawFlag,
} from "./types.ts";

/** Which warning a day count is in: 31 to 90 days out is `90`, 0 to 30 is `30`. */
export const bigBillStage = (daysAway: number, limits: FlagLimits): 30 | 90 =>
	daysAway <= limits.bigBill.nearDays ? 30 : 90;

/** "medium" once inside the near stage, "low" before it (MR-380). */
export const bigBillSeverity = (daysAway: number, limits: FlagLimits = FLAG_LIMITS): FlagSeverity =>
	bigBillStage(daysAway, limits) === 30 ? "medium" : "low";

/** Money out, once a year or rarer, not a paycheck, income, transfer or the old set-aside. The size is the rule's own test. */
export const isBigBillItem = (item: FlagRecurring): boolean => {
	if (item.amountCents >= 0 || item.paycheck !== undefined || item.setAside === true) return false;
	if (item.kind === "income" || item.kind === "transfer") return false;
	const { schedule } = item;
	return schedule.unit === "year" || (schedule.unit === "month" && schedule.every >= 12);
};

/** The amount over the paychecks, rounded up to the cent. */
export const perPaycheckCents = (amountCents: number, paychecks: number): number =>
	paychecks <= 0 ? amountCents : Math.ceil(amountCents / paychecks);

/** "Hearse registration ($600.00) is due Mon, Feb 15, in 74 days: set aside $100.00 a paycheck (6 paychecks before then)." */
export const bigBillReason = (
	name: string | undefined,
	amountCents: number,
	due: IsoDate,
	daysAway: number,
	estimate: boolean,
	paychecksLeft: number,
	perPayCents: number,
): string => {
	const what = `${name ?? "A big bill"} (${estimate ? `about ${money(amountCents)}, an estimate from the last one` : money(amountCents)})`;
	const when = `is due ${formatDay(due)}, ${daysAway === 0 ? "today" : daysAway === 1 ? "tomorrow" : `in ${String(daysAway)} days`}`;
	const todo =
		paychecksLeft === 0
			? `no paycheck lands before then, so set the whole ${money(amountCents)} aside now`
			: `set aside ${money(perPayCents)} a paycheck (${plural(paychecksLeft, "paycheck")} before then)`;
	return `${what} ${when}: ${todo}.`;
};

/** Flags yearly or rarer bills that are coming up, with what to set aside per paycheck (MR-380). */
export function bigBillFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.bigBill;
	const horizon = addDays(input.today, rule.farDays);
	const paychecks = input.recurring.filter((item) => item.paycheck !== undefined && item.amountCents > 0);
	const out: RawFlag[] = [];
	for (const item of input.recurring) {
		if (!isBigBillItem(item)) continue;
		const time = scheduledDates(item.schedule, input.today, horizon).at(0);
		if (time === undefined) continue;
		const estimate = item.kind === "variable bill" || item.varies === true;
		const signed = estimate ? (item.lastActualCents ?? item.amountCents) : item.amountCents;
		const amountCents = Math.abs(signed);
		if (amountCents < rule.minCents) continue;
		if (billPaid(item, time, input.entries, limits, input.recurring)) continue;
		const daysAway = daysBetween(input.today, time.actual);
		const before = addDays(time.actual, -1);
		const paychecksLeft = paychecks.reduce(
			(sum, p) =>
				sum +
				(compareDates(before, input.today) < 0 ? 0 : scheduledDates(p.schedule, input.today, before).length),
			0,
		);
		const perPayCents = perPaycheckCents(amountCents, paychecksLeft);
		const stage = bigBillStage(daysAway, limits);
		out.push(
			rawFlag({
				rule: "big-bill",
				severity: bigBillSeverity(daysAway, limits),
				id: flagId("big-bill", item.id, time.scheduled, String(stage)),
				date: time.actual,
				amountCents: -amountCents,
				subject: { entryIds: [], recurringId: item.id },
				facts: {
					rule: "big-bill",
					recurringId: item.id,
					amountCents,
					dueDate: time.actual,
					daysAway,
					stage,
					estimate,
					paychecksLeft,
					perPaycheckCents: perPayCents,
				},
				name: item.name,
				privateOwners: [],
				reasonFor: (name) =>
					bigBillReason(name, amountCents, time.actual, daysAway, estimate, paychecksLeft, perPayCents),
			}),
		);
	}
	return out;
}
