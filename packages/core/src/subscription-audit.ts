/**
 * The subscription audit: what the household's subscriptions cost and which of them went up. Pure: the Recurring page's
 * {@link RecurringSnapshot} comes in, plain words and integer cents go out. It reads the snapshot only and never changes an item,
 * so it sits beside the edit flows and touches none of them.
 *
 * Which items count: kind Subscription, money out (an amount of nothing or money in is a problem of its own, not a cost), running
 * today (started, not ended). One that starts later and one that has ended are not counted; they are only counted apart.
 *
 * What it costs (the same rule as the Recurring page's own line, {@link subscriptionWords}): an item's year is its amount times the
 * times it falls in a year (weekly 52, monthly 12, yearly 1, each divided by "every N"), rounded to the cent (half up). The year
 * is the sum of those, and the month is the year over 12 rounded to the cent. A line's own month is its own year over 12 rounded, so
 * the lines can differ from the total by a cent or two; the total is never the sum of the rounded lines.
 *
 * What went up: a price change never rewrites history. The Recurring page ends the old row the day before and begins a new one
 * the next day under the same name ({@link changeSchedule}), so the old rows ARE the amount history. A chain is the rows of one
 * name, each starting the day after the one before ended. Over the last 12 months (the days after the same date a year ago, up to
 * today) a subscription went up when its amount now is more than the amount in force a year ago (or, for one that began inside the
 * year, more than its first amount). A change of how often it falls (monthly to yearly) is a plan change, not a price rise: the
 * comparison starts again from it. The date is the day the latest step up began. The percentage is the rise over the old amount,
 * rounded to a whole percent (half up).
 */

import { addDays, compareDates, parseIsoDate, type IsoDate } from "./dates.ts";
import { formatMoney, signedMoney } from "./format.ts";
import { canonicalKey } from "./merchants.ts";
import {
	dayWithYear,
	yearlyCents as yearlyOf,
	type RecurringRecord,
	type RecurringSnapshot,
} from "./recurring-page.ts";
import type { Schedule } from "./schedule.ts";

/** What a hidden (Private) subscription is called. Its amount is still counted. */
export const PRIVATE_SUBSCRIPTION_NAME = "A private subscription";

/** One running subscription. Amounts are positive cents of what it costs. */
export interface SubscriptionLine {
	readonly id: string;
	/** Its name, or {@link PRIVATE_SUBSCRIPTION_NAME}. */
	readonly name: string;
	readonly private: boolean;
	/** What one charge costs. */
	readonly amountCents: number;
	/** How often: "each month", "every 2 weeks", "each year". */
	readonly cadenceText: string;
	/** Its own month and year (see the rounding rule above). */
	readonly monthlyCents: number;
	readonly yearlyCents: number;
}

/** One subscription whose price went up in the last 12 months. Amounts are positive cents of one charge. */
export interface SubscriptionRise {
	readonly id: string;
	readonly name: string;
	readonly private: boolean;
	readonly oldCents: number;
	readonly newCents: number;
	/** `newCents - oldCents`, always more than 0. */
	readonly diffCents: number;
	/** The rise as a whole percent of the old amount. */
	readonly percent: number;
	/** The day the latest step up began. */
	readonly since: IsoDate;
}

/** What subscriptions cost and which went up (MR-360). */
export interface SubscriptionAudit {
	readonly today: IsoDate;
	/** The running subscriptions, the biggest month first, then by name. */
	readonly lines: readonly SubscriptionLine[];
	readonly count: number;
	readonly monthlyCents: number;
	readonly yearlyCents: number;
	/** The ones that went up in the last 12 months, the latest first, then by name. */
	readonly rises: readonly SubscriptionRise[];
	/** Subscriptions that ended (a chain with nothing running now) and subscriptions that start later: counted apart, never in the total. */
	readonly endedCount: number;
	readonly startsLaterCount: number;
	/** "3 subscriptions cost about $27.99 a month ($335.88 a year)." or "No subscriptions are running." */
	readonly sentence: string;
	/** "2 subscriptions went up in the last 12 months." / "No subscription went up in the last 12 months." */
	readonly risesSentence: string;
}

/** What the viewer may not see named. */
export interface SubscriptionAuditOptions {
	/** Items to name "A private subscription" (their amounts still count). */
	readonly hiddenIds?: ReadonlySet<string>;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

const UNIT_WORDS = {
	week: ["week", "weeks"],
	month: ["month", "months"],
	year: ["year", "years"],
} as const;

function cadenceOf(schedule: Schedule): string {
	const [one, many] = UNIT_WORDS[schedule.unit];
	return schedule.every <= 1 ? `each ${one}` : `every ${String(schedule.every)} ${many}`;
}

/** The same day a year before, or Feb 28 for Feb 29. */
function yearBefore(day: IsoDate): IsoDate {
	const year = Number(day.slice(0, 4)) - 1;
	const monthDay = day.slice(5) === "02-29" ? "02-28" : day.slice(5);
	return parseIsoDate(`${String(year).padStart(4, "0")}-${monthDay}`);
}

const isOpenOn = (item: RecurringRecord, day: IsoDate): boolean =>
	compareDates(item.schedule.start, day) <= 0 &&
	(item.schedule.end === undefined || compareDates(item.schedule.end, day) >= 0);

const sameCadence = (a: Schedule, b: Schedule): boolean => a.unit === b.unit && a.every === b.every;

/** The rows of one subscription, oldest first, each starting the day after the one before ended. */
function chainsOf(items: readonly RecurringRecord[]): RecurringRecord[][] {
	const byName = new Map<string, RecurringRecord[]>();
	for (const item of items) {
		const key = canonicalKey(item.name);
		byName.set(key, [...(byName.get(key) ?? []), item]);
	}
	const chains: RecurringRecord[][] = [];
	for (const rows of byName.values()) {
		const sorted = [...rows].sort(
			(a, b) => compareDates(a.schedule.start, b.schedule.start) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
		);
		let chain: RecurringRecord[] = [];
		for (const row of sorted) {
			const last = chain.at(-1);
			const end = last?.schedule.end;
			if (last !== undefined && end !== undefined && addDays(end, 1) === row.schedule.start) {
				chain.push(row);
			} else {
				if (chain.length > 0) chains.push(chain);
				chain = [row];
			}
		}
		if (chain.length > 0) chains.push(chain);
	}
	return chains;
}

/** The rise of a running chain over the last 12 months, or none. */
function riseOf(
	chain: readonly RecurringRecord[],
	current: RecurringRecord,
	today: IsoDate,
	name: string,
	hidden: boolean,
): SubscriptionRise | undefined {
	const windowStart = yearBefore(today);
	const upToNow = chain.filter((row) => compareDates(row.schedule.start, today) <= 0);
	const era = upToNow.slice(
		Math.max(
			upToNow.findLastIndex((row) => isOpenOn(row, windowStart)),
			0,
		),
	);
	// A plan change (how often it falls) starts the comparison again from the new plan.
	const planStart = era.findLastIndex(
		(row, i) => i > 0 && !sameCadence(era.at(i - 1)?.schedule ?? row.schedule, row.schedule),
	);
	const rows = planStart > 0 ? era.slice(planStart) : era;
	const base = rows.at(0);
	if (base === undefined) return undefined;
	const oldCents = Math.abs(base.amountCents);
	const newCents = Math.abs(current.amountCents);
	// `oldCents` is more than 0: only items that take money out are in a chain.
	if (newCents <= oldCents) return undefined;
	let since: IsoDate | undefined;
	for (const [i, row] of rows.entries()) {
		const before = rows.at(i - 1);
		if (i > 0 && before !== undefined && Math.abs(row.amountCents) > Math.abs(before.amountCents)) {
			since = row.schedule.start;
		}
	}
	if (since === undefined) return undefined;
	const diffCents = newCents - oldCents;
	return {
		id: current.id,
		name,
		private: hidden,
		oldCents,
		newCents,
		diffCents,
		percent: Math.floor((200 * diffCents + oldCents) / (2 * oldCents)),
		since,
	};
}

const byNameThenId = (a: { name: string; id: string }, b: { name: string; id: string }): number => {
	const x = canonicalKey(a.name);
	const y = canonicalKey(b.name);
	return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** What the household's subscriptions cost and which went up (see the module's rules). */
export function subscriptionAudit(
	snapshot: RecurringSnapshot,
	options: SubscriptionAuditOptions = {},
): SubscriptionAudit {
	const { today } = snapshot;
	const hiddenIds = options.hiddenIds ?? new Set<string>();
	const subscriptions = snapshot.items.filter((item) => item.kind === "subscription" && item.amountCents < 0);
	const lines: SubscriptionLine[] = [];
	const rises: SubscriptionRise[] = [];
	let endedCount = 0;
	let startsLaterCount = 0;
	for (const chain of chainsOf(subscriptions)) {
		const current = chain.find((row) => isOpenOn(row, today));
		const last = chain.at(-1);
		if (current === undefined) {
			const first = chain.at(0);
			if (first !== undefined && compareDates(first.schedule.start, today) > 0) startsLaterCount += 1;
			else if (last !== undefined) endedCount += 1;
			continue;
		}
		// One row marked hides the whole subscription: a price change makes a new row, which must not undo the mark.
		const hidden = chain.some((row) => hiddenIds.has(row.id));
		const name = hidden ? PRIVATE_SUBSCRIPTION_NAME : current.name;
		const yearlyCents = yearlyOf(current);
		lines.push({
			id: current.id,
			name,
			private: hidden,
			amountCents: Math.abs(current.amountCents),
			cadenceText: cadenceOf(current.schedule),
			monthlyCents: Math.round(yearlyCents / 12),
			yearlyCents,
		});
		const rise = riseOf(chain, current, today, name, hidden);
		if (rise !== undefined) rises.push(rise);
	}
	lines.sort((a, b) => b.monthlyCents - a.monthlyCents || byNameThenId(a, b));
	rises.sort((a, b) => compareDates(b.since, a.since) || byNameThenId(a, b));
	const yearlyCents = lines.reduce((sum, line) => sum + line.yearlyCents, 0);
	const monthlyCents = Math.round(yearlyCents / 12);
	return {
		today,
		lines,
		count: lines.length,
		monthlyCents,
		yearlyCents,
		rises,
		endedCount,
		startsLaterCount,
		sentence:
			lines.length === 0
				? "No subscriptions are running."
				: `${plural(lines.length, "subscription costs", "subscriptions cost")} about ${formatMoney(monthlyCents)} a month (${formatMoney(yearlyCents)} a year).`,
		risesSentence:
			rises.length === 0
				? "No subscription went up in the last 12 months."
				: `${plural(rises.length, "subscription", "subscriptions")} went up in the last 12 months.`,
	};
}

/** One rise in words, the amounts as money out: "Ghoulflix went up from −$12.99 to −$15.99, by $3.00 (23%), on Oct 1, 2026." */
export function subscriptionRiseWords(rise: SubscriptionRise): string {
	const was = signedMoney(-rise.oldCents).text;
	const now = signedMoney(-rise.newCents).text;
	return `${rise.name} went up from ${was} to ${now}, by ${formatMoney(rise.diffCents)} (${String(rise.percent)}%), on ${dayWithYear(rise.since)}.`;
}
