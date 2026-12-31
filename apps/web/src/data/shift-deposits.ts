/**
 * The public demo follows today, so a savings row's bank lines and the months they were worked from move with it, by whole months: a
 * line keeps its day of the month (the 28th at most), so the current month never turns into a full one.
 */

import { parseIsoDate, type AccountDeposits, type IsoDate, type ListedDepositLine } from "@home-budget/core";

interface Fed {
	readonly deposits?: AccountDeposits | undefined;
	readonly bankLines?: readonly ListedDepositLine[] | undefined;
}

const monthIndex = (text: string): number => Number(text.slice(0, 4)) * 12 + Number(text.slice(5, 7)) - 1;

/** How many months later `to` is than `from`. */
export const monthsBetween = (from: IsoDate, to: IsoDate): number => monthIndex(to) - monthIndex(from);

export function shiftDeposits<T extends Fed>(row: T, months: number): T {
	const { deposits, bankLines } = row;
	if (months === 0 || deposits === undefined) return row;
	const month = (text: string): string => {
		const index = monthIndex(text) + months;
		return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
	};
	const day = (from: IsoDate): IsoDate =>
		parseIsoDate(`${month(from)}-${String(Math.min(28, Number(from.slice(8)))).padStart(2, "0")}`);
	const { monthly } = deposits;
	return {
		...row,
		deposits: {
			...deposits,
			since: day(deposits.since),
			...(monthly === undefined
				? {}
				: { monthly: { ...monthly, fromMonth: month(monthly.fromMonth), toMonth: month(monthly.toMonth) } }),
		},
		...(bankLines === undefined
			? {}
			: { bankLines: bankLines.map((line) => ({ ...line, day: day(line.day) })) }),
	};
}
