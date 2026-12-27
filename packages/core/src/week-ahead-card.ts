/**
 * The "This week" dashboard card: the week-ahead reading (`weekAhead`) cut to what a small card draws: the days that have a bill with each bill's name and amount, and a plain-words line for where the balance is
 * lowest. It adds, compares and rounds no money of its own: every amount is the week's own, and a private bill keeps its day
 * and amount and loses its name (the household's rule, see `upcoming-bills.ts`). Pure.
 */

import { formatDay } from "./format.ts";
import type { IsoDate } from "./dates.ts";
import type { BalanceLevel } from "./upcoming-bills.ts";
import type { WeekAhead } from "./week-ahead.ts";

/** How many bills the card lists before it says how many more there are (the Bill calendar lists them all). */
export const WEEK_CARD_BILLS = 6;

/** What a private bill is called on the card. */
export const PRIVATE_BILL_NAME = "Private bill";

/** One bill on the "This week" card. */
export interface WeekCardBill {
	/** Unique in the card. */
	readonly key: string;
	/** What the bill is called ("Private bill" for a private one). */
	readonly name: string;
	/** Signed cents: money out is negative. */
	readonly amountCents: number;
	/** The day a bill that slipped into today was really due, in words ("was due Tue, Dec 1"). */
	readonly wasDue?: string;
}

/** A day with bills on the card. */
export interface WeekCardDay {
	readonly date: IsoDate;
	/** "Today", or the day in words ("Fri, Dec 4"). */
	readonly label: string;
	readonly bills: readonly WeekCardBill[];
}

/** The dashboard's "This week" card. */
export interface WeekAheadCard {
	/** `quiet`: nothing is due this week. */
	readonly state: "quiet" | "bills";
	/** What the bills add up to, as a size (zero or more), the way the sentence says "$412.00 in all". */
	readonly dueCents: number;
	/** The days with a bill, soonest first; at most {@link WEEK_CARD_BILLS} bills in all. */
	readonly days: readonly WeekCardDay[];
	/** How many bills are not listed (past the cap). */
	readonly more: number;
	/**
	 * Where the balance is lowest, said in words next to the figure. Left out when there is nothing to judge (no bank read,
	 * no paycheck: the dashboard's verdict says so, MR-101), so the card never calls a balance fine that nobody knows.
	 */
	readonly lowest?: {
		readonly date: IsoDate;
		readonly label: string;
		readonly cents: number;
		readonly level: BalanceLevel;
		readonly words: string;
	};
}

/** The words a balance level wears beside its figure ("Above the cushion" says nothing is wrong). */
const levelWords = (level: BalanceLevel): string =>
	level === "below-zero"
		? "Below zero"
		: level === "under-cushion"
			? "Under the cushion"
			: "Above the cushion";

/** A planned entry is named by its note, which may be empty: then it is "A bill". */
const nameOf = (name: string | undefined): string =>
	name === undefined || name.trim() === "" ? "A bill" : name;

/** The card for a week. `today` is the week's first day. */
export function weekAheadCard(week: WeekAhead, judge = true): WeekAheadCard {
	const dayLabel = (date: IsoDate): string => (date === week.from ? "Today" : formatDay(date));
	let left = WEEK_CARD_BILLS;
	const days: WeekCardDay[] = [];
	for (const day of week.billDays) {
		if (left === 0) break;
		const bills = day.bills.slice(0, left).map((bill): WeekCardBill => ({
			key: bill.key,
			name: bill.private ? PRIVATE_BILL_NAME : nameOf(bill.name),
			amountCents: bill.amountCents,
			...(bill.wasDue === undefined ? {} : { wasDue: `was due ${formatDay(bill.wasDue)}` }),
		}));
		left -= bills.length;
		days.push({ date: day.date, label: dayLabel(day.date), bills });
	}
	const { date, cents, level } = week.lowest;
	return {
		state: week.count === 0 ? "quiet" : "bills",
		dueCents: Math.abs(week.totalCents),
		days,
		more: week.count - (WEEK_CARD_BILLS - left),
		...(judge ? { lowest: { date, label: dayLabel(date), cents, level, words: levelWords(level) } } : {}),
	};
}
