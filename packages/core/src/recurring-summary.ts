/**
 * The Recurring page's grouped view (MR-171): the items filed under Money out, Money in, Transfers and (apart) Ended, each group
 * with its count and what it comes to in a month, and every item's next day in words. Pure: the page's
 * {@link RecurringSnapshot} comes in, plain words and integer cents go out. It reads the snapshot only; it never changes an item,
 * and it leaves the list's own words (`recurringPage`) as they are.
 *
 * Only an item that is running and still has a time to come counts: one that starts later is named and left out, and one whose
 * row says "No more times." (its last day is today or past with nothing left to fall) adds nothing.
 *
 * A month is a twelfth of a year: an item that falls every week counts 52 times over the 12 months, every 2 weeks 26 times, a
 * monthly item 12 times, a yearly one once. Each item's share is rounded to the cent (half away from zero), and a group's total is
 * the sum of those rounded shares, so the lines a person adds up agree with the total.
 */

import { addDays, compareDates, daysBetween, type IsoDate } from "./dates.ts";
import { formatMoney } from "./format.ts";
import { canonicalKey } from "./merchants.ts";
import type { RecurringRecord, RecurringSnapshot } from "./recurring-page.ts";
import { scheduledDates, scheduleProblems, type Schedule } from "./schedule.ts";

/** Where an item is filed: by what it is, or "ended" once its last day has passed. */
export type RecurringGroupId = "out" | "in" | "transfers" | "ended";

/** The groups in the order the page draws them. */
export const RECURRING_GROUP_ORDER: readonly RecurringGroupId[] = ["out", "in", "transfers", "ended"];

function headingOf(id: RecurringGroupId): string {
	switch (id) {
		case "out":
			return "Money out";
		case "in":
			return "Money in";
		case "transfers":
			return "Transfers";
		case "ended":
			return "Ended";
	}
}

/** One item's place in the grouped list. */
export interface RecurringItemSummary {
	readonly id: string;
	readonly group: RecurringGroupId;
	/** The next day it falls on (the day the bank sees: shift included), or none when it has no more times or has ended. */
	readonly nextDay: IsoDate | undefined;
	/** "Dec 20, in 2 weeks", "Dec 3, today", "No more times." for a live item with none left, and "" for an ended item. */
	readonly nextText: string;
	/**
	 * Its share of a month, in signed cents (money out is negative). 0 for an item that isn't running, that can't fall or that has no
	 * more times to come (its row says "No more times.", so it adds nothing to the month).
	 */
	readonly monthlyCents: number;
}

/** One group of the list, whole table (a search never narrows it). */
export interface RecurringGroupSummary {
	readonly id: RecurringGroupId;
	/** "Money out", "Money in", "Transfers", "Ended". */
	readonly heading: string;
	/** Every item in the group, the soonest next day first (an ended group: the latest end first), then by name. */
	readonly ids: readonly string[];
	/** "3 items" / "1 item". */
	readonly countText: string;
	/** The group's share of a month in signed cents (in less out): the items running with a time to come only. 0 for the ended group. */
	readonly monthlyCents: number;
	/** What goes out in a month, as a positive number of cents: the money-out items' shares (a transfer's, when it goes out). */
	readonly outCents: number;
	/** What comes in in a month, in cents. A transfer group that goes both ways has both, and says so in its words. */
	readonly inCents: number;
	/**
	 * "About $1,234.00 a month out.", "About $3,100.00 a month in.", "About $40.00 a month out and $25.00 a month in." (a transfers
	 * group that goes both ways), "Nothing a month yet.", and "" for the ended group.
	 */
	readonly monthlyText: string;
	/** "1 item that starts later is not counted." or "". */
	readonly notCountedText: string;
}

/** The Recurring page's grouped view (MR-171). */
export interface RecurringSummary {
	/** The groups that have items, in {@link RECURRING_GROUP_ORDER}. */
	readonly groups: readonly RecurringGroupSummary[];
	/** Every item, by id. */
	readonly items: Readonly<Record<string, RecurringItemSummary>>;
}

const MONTH_ABBREVIATIONS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

/** '2026-12-20' → "Dec 20"; another year than `today`'s adds it: "Jan 15, 2027". */
function shortDay(date: IsoDate, today: IsoDate): string {
	const month = MONTH_ABBREVIATIONS.at(Number(date.slice(5, 7)) - 1) ?? "";
	const day = `${month} ${String(Number(date.slice(8, 10)))}`;
	return date.slice(0, 4) === today.slice(0, 4) ? day : `${day}, ${date.slice(0, 4)}`;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** How far off a day is, roughly, in words: "today", "tomorrow", "in 5 days", "in 2 weeks", "in 3 months", "in 2 years". */
export function inWords(days: number): string {
	if (days <= 0) return "today";
	if (days === 1) return "tomorrow";
	if (days < 7) return `in ${String(days)} days`;
	if (days < 56) return `in ${plural(Math.floor(days / 7), "week", "weeks")}`;
	if (days < 730) return `in ${plural(Math.round(days / 30), "month", "months")}`;
	return `in ${plural(Math.floor(days / 365), "year", "years")}`;
}

/** The first day `schedule` falls on, today or later, or none within six years. */
function nextDayOf(schedule: Schedule, today: IsoDate): IsoDate | undefined {
	const first = compareDates(schedule.start, today) > 0 ? schedule.start : today;
	const next = scheduledDates(schedule, first, addDays(first, 366 * 6)).at(0);
	return next?.actual;
}

/** Whole cents `amount * times / over`, rounded half away from zero, with no floating point. */
function roundedShare(amountCents: number, times: number, over: number): number {
	const sign = amountCents < 0 ? -1 : 1;
	const top = Math.abs(amountCents) * times;
	// `+ 0` turns a negative zero (a tiny negative amount that rounds away) into a plain 0.
	return sign * Math.floor((2 * top + over) / (2 * over)) + 0;
}

/** An item's share of a month, in signed cents: a twelfth of what it comes to in a year. An item that can't fall is 0. */
export function monthlyCentsOf(item: Pick<RecurringRecord, "amountCents" | "schedule">): number {
	const { schedule, amountCents } = item;
	if (scheduleProblems(schedule).length > 0) return 0;
	// Times a year, over `every`: 52 weeks, 12 months or 1 year, each repeated every N of its unit.
	const perYear = schedule.unit === "week" ? 52 : schedule.unit === "month" ? 12 : 1;
	return roundedShare(amountCents, perYear, schedule.every * 12);
}

/**
 * An item's cost in a year, in signed cents: what it comes to in a year, rounded to the cent like `monthlyCentsOf` (a weekly item 52
 * times, a monthly one 12, a yearly one once, each divided by its every-N). An item that can't fall is 0. The year in review reads it.
 */
export function yearlyCentsOf(item: Pick<RecurringRecord, "amountCents" | "schedule">): number {
	const { schedule, amountCents } = item;
	if (scheduleProblems(schedule).length > 0) return 0;
	const perYear = schedule.unit === "week" ? 52 : schedule.unit === "month" ? 12 : 1;
	return roundedShare(amountCents, perYear, schedule.every);
}

function groupOf(item: RecurringRecord): Exclude<RecurringGroupId, "ended"> {
	if (item.kind === "transfer") return "transfers";
	if (item.amountCents === 0) return item.kind === "income" ? "in" : "out";
	return item.amountCents > 0 ? "in" : "out";
}

/** The group's month in words: a group that goes both ways says each way (one net figure would hide a transfer in each direction). */
function monthlyWords(outCents: number, inCents: number): string {
	if (outCents > 0 && inCents > 0) {
		return `About ${formatMoney(outCents)} a month out and ${formatMoney(inCents)} a month in.`;
	}
	if (outCents > 0) return `About ${formatMoney(outCents)} a month out.`;
	if (inCents > 0) return `About ${formatMoney(inCents)} a month in.`;
	return "Nothing a month yet.";
}

interface Placed {
	readonly item: RecurringRecord;
	readonly group: RecurringGroupId;
	readonly running: boolean;
	readonly summary: RecurringItemSummary;
}

/** Groups the table and words each item's next day and share of a month. */
export function recurringSummary(snapshot: RecurringSnapshot): RecurringSummary {
	const { today } = snapshot;
	const placed: Placed[] = snapshot.items.map((item) => {
		const { start, end } = item.schedule;
		const ended = end !== undefined && compareDates(end, today) < 0;
		const running = !ended && compareDates(start, today) <= 0;
		const group: RecurringGroupId = ended ? "ended" : groupOf(item);
		const nextDay = ended ? undefined : nextDayOf(item.schedule, today);
		const nextText = ended
			? ""
			: nextDay === undefined
				? "No more times."
				: `${shortDay(nextDay, today)}, ${inWords(daysBetween(today, nextDay))}`;
		return {
			item,
			group,
			running,
			summary: {
				id: item.id,
				group,
				nextDay,
				nextText,
				monthlyCents: running && nextDay !== undefined ? monthlyCentsOf(item) : 0,
			},
		};
	});
	const byName = (a: Placed, b: Placed): number => {
		const x = canonicalKey(a.item.name);
		const y = canonicalKey(b.item.name);
		return x < y ? -1 : x > y ? 1 : a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0;
	};
	const bySoonest = (a: Placed, b: Placed): number => {
		const x = a.summary.nextDay;
		const y = b.summary.nextDay;
		if (x !== undefined && y !== undefined) return compareDates(x, y) || byName(a, b);
		if (x !== undefined) return -1;
		if (y !== undefined) return 1;
		return byName(a, b);
	};
	const byLatestEnd = (a: Placed, b: Placed): number => {
		const x = a.item.schedule.end;
		const y = b.item.schedule.end;
		return x !== undefined && y !== undefined ? compareDates(y, x) || byName(a, b) : byName(a, b);
	};
	const groups = RECURRING_GROUP_ORDER.flatMap((id): RecurringGroupSummary[] => {
		const inGroup = placed.filter((p) => p.group === id).sort(id === "ended" ? byLatestEnd : bySoonest);
		if (inGroup.length === 0) return [];
		const shares = inGroup.map((p) => p.summary.monthlyCents);
		const monthlyCents = shares.reduce((sum, cents) => sum + cents, 0);
		const outCents = shares.reduce((sum, cents) => (cents < 0 ? sum - cents : sum), 0);
		const inCents = shares.reduce((sum, cents) => (cents > 0 ? sum + cents : sum), 0);
		const later = inGroup.filter((p) => !p.running && id !== "ended").length;
		return [
			{
				id,
				heading: headingOf(id),
				ids: inGroup.map((p) => p.item.id),
				countText: plural(inGroup.length, "item", "items"),
				monthlyCents,
				outCents,
				inCents,
				monthlyText: id === "ended" ? "" : monthlyWords(outCents, inCents),
				notCountedText:
					later === 0
						? ""
						: `${plural(later, "item that starts later is", "items that start later are")} not counted.`,
			},
		];
	});
	return { groups, items: Object.fromEntries(placed.map((p) => [p.item.id, p.summary])) };
}
