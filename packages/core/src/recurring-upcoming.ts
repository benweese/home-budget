/**
 * What falls soon (MR-172): the Recurring page's "Upcoming" view. Every time a recurring item falls in the next
 * {@link UPCOMING_DAYS} days, from the household's today, as the schedule engine places it (a closed bank day shifted), filed under
 * "Within a week", "In 1 to 2 weeks" and "In 2 to 4 weeks" and in date order inside each. Pure: the page's
 * {@link RecurringSnapshot} comes in (its `today` is the household's day, read once by the Worker in the household's time zone),
 * plain words and integer cents go out. It reads the snapshot only and changes nothing.
 *
 * An item that falls twice in the window (a weekly bill) has two lines. An ended item, an item that starts after the window and one
 * whose schedule can't fall have none. A line carries its item's problems, so a mistake is seen where the day is.
 */

import { addDays, compareDates, daysBetween, type IsoDate } from "./dates.ts";
import { formatDay } from "./format.ts";
import { canonicalKey } from "./merchants.ts";
import {
	RECURRING_KIND_CHOICES,
	RECURRING_PAYCHECK_CHOICES,
	recurringProblems,
	type RecurringSnapshot,
} from "./recurring-page.ts";
import { inWords } from "./recurring-summary.ts";
import { scheduledDates } from "./schedule.ts";

/** How many days ahead the Upcoming view looks, today included (today to the 29th day after it). */
export const UPCOMING_DAYS = 30;

/** Where an upcoming line is filed, by how far off its day is. */
export type UpcomingBucketId = "week" | "fortnight" | "month";

interface Bucket {
	readonly id: UpcomingBucketId;
	readonly heading: string;
	/** The first and last day offset (from today) it holds. */
	readonly from: number;
	readonly to: number;
}

/** The buckets in the order the page draws them. The last runs to the end of the window. */
const BUCKETS: readonly Bucket[] = [
	{ id: "week", heading: "Within a week", from: 0, to: 6 },
	{ id: "fortnight", heading: "In 1 to 2 weeks", from: 7, to: 13 },
	{ id: "month", heading: "In 2 to 4 weeks", from: 14, to: UPCOMING_DAYS - 1 },
];

/** One time an item falls. */
export interface UpcomingLine {
	/** Unique in the view: the item and the day it falls on. */
	readonly key: string;
	/** The item's id, for its Edit button. */
	readonly id: string;
	readonly name: string;
	/** Signed cents: money out is negative. */
	readonly amountCents: number;
	/** The day the bank sees (the shift included). */
	readonly day: IsoDate;
	/** "Fri, Dec 4". */
	readonly dayText: string;
	/** "today", "tomorrow", "in 2 days": how far off the day is. */
	readonly inText: string;
	/** "Fixed bill", "Income". */
	readonly kindLabel: string;
	/** "Paycheck" / "Mortgage paycheck", or an empty string. */
	readonly paycheckLabel: string;
	/** "Scheduled for Sun, Dec 6; the bank is closed, so it moves." or an empty string. */
	readonly movedText: string;
	/** What is wrong with the item, in the list's own words (the same checks as the list). Empty = fine. */
	readonly problems: readonly string[];
}

/** One bucket that has lines. */
export interface UpcomingGroup {
	readonly id: UpcomingBucketId;
	/** "Within a week". */
	readonly heading: string;
	/** "Thu, Dec 3 to Wed, Dec 9". */
	readonly rangeText: string;
	readonly lines: readonly UpcomingLine[];
	/** "2 times" / "1 time": lines, not items (a weekly item falls more than once). */
	readonly countText: string;
}

/** The Recurring page's Upcoming view (MR-172). */
export interface RecurringUpcoming {
	/** The buckets that have lines, nearest first. */
	readonly groups: readonly UpcomingGroup[];
	/** "5 coming up in the next 30 days." / "Nothing is due in the next 30 days." */
	readonly countText: string;
	/** True when nothing falls in the window (and so no group). */
	readonly none: boolean;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

const labelOf = (
	choices: readonly { readonly value: string; readonly label: string }[],
	value: string,
): string => choices.find((choice) => choice.value === value)?.label ?? "";

/** Every time an item falls in the next {@link UPCOMING_DAYS} days, filed by how far off it is. */
export function recurringUpcoming(snapshot: RecurringSnapshot): RecurringUpcoming {
	const { today } = snapshot;
	const last = addDays(today, UPCOMING_DAYS - 1);
	const problems = recurringProblems(snapshot.items);
	const lines = snapshot.items
		.flatMap((item) =>
			scheduledDates(item.schedule, today, last).map((time): UpcomingLine => ({
				key: `${item.id}@${time.actual}`,
				id: item.id,
				name: item.name,
				amountCents: item.amountCents,
				day: time.actual,
				dayText: formatDay(time.actual),
				inText: inWords(daysBetween(today, time.actual)),
				kindLabel: labelOf(RECURRING_KIND_CHOICES, item.kind),
				paycheckLabel: item.paycheck === undefined ? "" : labelOf(RECURRING_PAYCHECK_CHOICES, item.paycheck),
				movedText:
					time.scheduled === time.actual
						? ""
						: `Scheduled for ${formatDay(time.scheduled)}; the bank is closed, so it moves.`,
				problems: (problems.get(item.id) ?? []).map((problem) => problem.text),
			})),
		)
		.sort((a, b) => {
			const byDay = compareDates(a.day, b.day);
			if (byDay !== 0) return byDay;
			const x = canonicalKey(a.name);
			const y = canonicalKey(b.name);
			return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
		});
	const groups = BUCKETS.flatMap((bucket): UpcomingGroup[] => {
		const inBucket = lines.filter((line) => {
			const offset = daysBetween(today, line.day);
			return offset >= bucket.from && offset <= bucket.to;
		});
		if (inBucket.length === 0) return [];
		return [
			{
				id: bucket.id,
				heading: bucket.heading,
				rangeText: `${formatDay(addDays(today, bucket.from))} to ${formatDay(addDays(today, bucket.to))}`,
				lines: inBucket,
				countText: plural(inBucket.length, "time", "times"),
			},
		];
	});
	return {
		groups,
		countText:
			lines.length === 0
				? `Nothing is due in the next ${String(UPCOMING_DAYS)} days.`
				: `${String(lines.length)} coming up in the next ${String(UPCOMING_DAYS)} days.`,
		none: lines.length === 0,
	};
}
