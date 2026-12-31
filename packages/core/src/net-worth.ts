/**
 * Net worth and its trend (MR-640 to MR-643): checking, savings, retirement and college savings, less what is owed. The caller hands
 * in each thing with what it holds today and what was recorded for it on earlier days; nothing here reads a database or a clock.
 *
 * A balance nobody knows is never zero: the thing is named instead. A change over time only compares what is known at both ends, so
 * adding an account to the app never reads as getting richer. Pure.
 */

import { addDays, daysBetween, type IsoDate } from "./dates.ts";
import { formatMonthDay } from "./format.ts";

/** What kind of money a thing is, in the order the card lists them. `debt` is taken away; the rest are added. */
export const NET_WORTH_GROUPS = ["checking", "savings", "retirement", "college", "debt"] as const;
/** One of the kinds of money. */
export type NetWorthGroup = (typeof NET_WORTH_GROUPS)[number];

/** A balance the bank gives is old after this many days: longer than any weekend with a holiday on it. */
export const NET_WORTH_BANK_STALE_DAYS = 4;
/** A balance typed by hand (or read monthly) is old after this many days, the same as the Retirement page's. */
export const NET_WORTH_TYPED_STALE_DAYS = 35;
/** The most points the trend keeps before today. */
export const NET_WORTH_PAST_POINTS = 12;
/** The change looks back to a point at least this old, so it isn't a comparison with yesterday on the 1st of a month. */
export const NET_WORTH_CHANGE_DAYS = 28;

/** What a thing held, and the day that figure is from. Cents are never negative for a debt: it is what is owed. */
export interface NetWorthBalance {
	readonly cents: number;
	readonly asOf: IsoDate;
}

/** A balance as it stood on a day that was recorded. */
export interface NetWorthRecord extends NetWorthBalance {
	readonly day: IsoDate;
}

/** One account, fund or debt. */
export interface NetWorthItem {
	/** Unique among the items. */
	readonly key: string;
	readonly group: NetWorthGroup;
	/** What it is called on the page. */
	readonly name: string;
	/** The first day it was in the app. */
	readonly from: IsoDate;
	/** The day it stopped counting: a debt paid off, or anything removed. */
	readonly ended?: { readonly day: IsoDate; readonly how: "paid-off" | "removed" };
	/** What it holds today; left out when nobody knows. */
	readonly now?: NetWorthBalance;
	/** What was recorded on earlier days, in any order. */
	readonly records: readonly NetWorthRecord[];
}

/** What the view is built from. */
export interface NetWorthInput {
	readonly today: IsoDate;
	readonly items: readonly NetWorthItem[];
	/** The first day balances were recorded; left out before the first recording. The trend starts there. */
	readonly recordingSince?: IsoDate;
}

/** One line of today's figure. Debts are negative. */
export interface NetWorthGroupView {
	readonly group: NetWorthGroup;
	readonly label: string;
	readonly cents: number;
}

/** One point of the trend. */
export interface NetWorthPoint {
	readonly day: IsoDate;
	/** "Today", or the day in words. */
	readonly label: string;
	readonly totalCents: number;
	/** 0 to 100: this total's size beside the largest one, for the bar. */
	readonly barPercent: number;
	/** What this point could not count, in words. */
	readonly note?: string;
}

/** The net worth card. */
export interface NetWorthView {
	/** `empty`: no balance is known at all. */
	readonly state: "empty" | "figures";
	readonly totalCents: number;
	readonly groups: readonly NetWorthGroupView[];
	/** What is not counted today because it has no balance, in words. */
	readonly missing?: string;
	/** What is counted with an old balance, in words. */
	readonly old?: string;
	/** How it moved since an earlier point, over the things known at both ends. */
	readonly change?: { readonly cents: number; readonly sinceLabel: string; readonly leftOut?: string };
	/** Oldest first, ending with today. */
	readonly points: readonly NetWorthPoint[];
}

/** What a kind of money is called on the card. */
function labelOf(group: NetWorthGroup): string {
	switch (group) {
		case "checking":
			return "Checking";
		case "savings":
			return "Savings";
		case "retirement":
			return "Retirement";
		case "college":
			return "College savings";
		case "debt":
			return "Debts";
	}
}

const signedCents = (item: NetWorthItem, cents: number): number => (item.group === "debt" ? -cents : cents);

const sum = (values: readonly number[]): number => values.reduce((total, cents) => total + cents, 0);

const namesOf = (items: readonly NetWorthItem[]): string => items.map((item) => item.name).join(", ");

const endedBy = (item: NetWorthItem, date: IsoDate): boolean =>
	item.ended !== undefined && daysBetween(item.ended.day, date) >= 0;

/** Whether the thing was in the app and still counting on a day. */
const liveOn = (item: NetWorthItem, date: IsoDate): boolean =>
	daysBetween(item.from, date) >= 0 && !endedBy(item, date);

/** The latest record made on or before a day. */
const recordOn = (item: NetWorthItem, date: IsoDate): NetWorthRecord | undefined =>
	item.records.reduce<NetWorthRecord | undefined>(
		(best, record) =>
			daysBetween(record.day, date) >= 0 && (best === undefined || daysBetween(best.day, record.day) > 0)
				? record
				: best,
		undefined,
	);

const lastDayOfMonth = (date: IsoDate): boolean => addDays(date, 1).slice(5, 7) !== date.slice(5, 7);

/** The days the trend shows before today: the first recorded day and every month end after it. */
function pastDays(since: IsoDate, today: IsoDate): IsoDate[] {
	const days: IsoDate[] = [];
	for (let date = since; daysBetween(date, today) > 0; date = addDays(date, 1)) {
		if (date === since || lastDayOfMonth(date)) days.push(date);
	}
	return days.slice(-NET_WORTH_PAST_POINTS);
}

/** What each thing held on a past day (signed), and the things that counted then but had no record. */
function onDay(
	items: readonly NetWorthItem[],
	date: IsoDate,
): { readonly known: Map<string, number>; readonly unknown: NetWorthItem[] } {
	const known = new Map<string, number>();
	const unknown: NetWorthItem[] = [];
	for (const item of items) {
		if (!liveOn(item, date)) continue;
		const record = recordOn(item, date);
		if (record === undefined) unknown.push(item);
		else known.set(item.key, signedCents(item, record.cents));
	}
	return { known, unknown };
}

/** What the change could not compare, as one or two sentences; nothing when it compared everything. */
function leftOutWords(
	added: readonly NetWorthItem[],
	unmatched: readonly NetWorthItem[],
	date: IsoDate,
): string | undefined {
	const words: string[] = [];
	if (added.length > 0) {
		const [was, it] = added.length === 1 ? ["was", "it"] : ["were", "them"];
		words.push(
			`${namesOf(added)} ${was} added since ${formatMonthDay(date)}, so this change doesn't count ${it}.`,
		);
	}
	if (unmatched.length > 0) {
		const [removed, isNot] =
			unmatched.length === 1 ? ["was removed", "it isn't"] : ["were removed", "they aren't"];
		words.push(`${namesOf(unmatched)} had no balance then or ${removed} since, so ${isNot} in this change.`);
	}
	return words.length === 0 ? undefined : words.join(" ");
}

/**
 * The change from a past day: over things known then and now. A debt paid off since is nothing now, which is a real gain; anything
 * removed is left out on both sides (money moved to a new account would otherwise read as lost). A debt taken on and paid off in
 * between is named, since the money it moved still shows.
 */
function changeSince(
	items: readonly NetWorthItem[],
	then: ReadonlyMap<string, number>,
	date: IsoDate,
	today: IsoDate,
): NetWorthView["change"] {
	const compared: number[] = [];
	const added: NetWorthItem[] = [];
	const unmatched: NetWorthItem[] = [];
	const leaveOut = (item: NetWorthItem): void => {
		(daysBetween(date, item.from) > 0 ? added : unmatched).push(item);
	};
	for (const item of items) {
		const before = then.get(item.key);
		if (endedBy(item, today)) {
			const paidOff = item.ended?.how === "paid-off";
			if (before === undefined) {
				if (paidOff && daysBetween(date, item.from) > 0) added.push(item);
			} else if (paidOff) compared.push(-before);
			else unmatched.push(item);
		} else if (item.now !== undefined) {
			if (before === undefined) leaveOut(item);
			else compared.push(signedCents(item, item.now.cents) - before);
		}
	}
	if (compared.length === 0) return undefined;
	const leftOut = leftOutWords(added, unmatched, date);
	return {
		cents: sum(compared),
		sinceLabel: formatMonthDay(date),
		...(leftOut === undefined ? {} : { leftOut }),
	};
}

/** The day a balance is from; the year too when it isn't this one, so last March can't read as this March. */
const fromWords = (asOf: IsoDate, today: IsoDate): string =>
	asOf.slice(0, 4) === today.slice(0, 4)
		? formatMonthDay(asOf)
		: `${formatMonthDay(asOf)}, ${asOf.slice(0, 4)}`;

const isOld = (item: NetWorthItem, asOf: IsoDate, today: IsoDate): boolean =>
	daysBetween(asOf, today) >
	(item.group === "checking" || item.group === "savings"
		? NET_WORTH_BANK_STALE_DAYS
		: NET_WORTH_TYPED_STALE_DAYS);

/** Today's net worth, what it leaves out, and the trend. */
export function netWorthView(input: NetWorthInput): NetWorthView {
	const { today } = input;
	const ordered = NET_WORTH_GROUPS.flatMap((group) => input.items.filter((item) => item.group === group));
	const current = ordered.filter((item) => !endedBy(item, today));
	const known = current.flatMap((item) => (item.now === undefined ? [] : [{ item, now: item.now }]));
	const unknown = current.filter((item) => item.now === undefined);
	const stale = known.filter(({ item, now }) => isOld(item, now.asOf, today));

	const past = (input.recordingSince === undefined ? [] : pastDays(input.recordingSince, today))
		.map((date) => ({ date, ...onDay(ordered, date) }))
		.filter((point) => point.known.size > 0);

	if (known.length === 0 && past.length === 0) {
		return {
			state: "empty",
			totalCents: 0,
			groups: [],
			...(unknown.length === 0 ? {} : { missing: `Not counted, no balance yet: ${namesOf(unknown)}.` }),
			points: [],
		};
	}

	const totalCents = sum(known.map(({ item, now }) => signedCents(item, now.cents)));
	const points = [
		...past.map((point) => ({
			day: point.date,
			label: formatMonthDay(point.date),
			totalCents: sum([...point.known.values()]),
			...(point.unknown.length === 0 ? {} : { note: `Not counting ${namesOf(point.unknown)}.` }),
		})),
		{
			day: today,
			label: "Today",
			totalCents,
			...(unknown.length === 0 ? {} : { note: `Not counting ${namesOf(unknown)}.` }),
		},
	];
	const largest = Math.max(...points.map((point) => Math.abs(point.totalCents)));

	const baseline =
		past.findLast((point) => daysBetween(point.date, today) >= NET_WORTH_CHANGE_DAYS) ?? past.at(0);
	const change =
		baseline === undefined ? undefined : changeSince(ordered, baseline.known, baseline.date, today);

	return {
		state: "figures",
		totalCents,
		groups: NET_WORTH_GROUPS.flatMap((group) => {
			const mine = known.filter(({ item }) => item.group === group);
			return mine.length === 0
				? []
				: [
						{
							group,
							label: labelOf(group),
							cents: sum(mine.map(({ item, now }) => signedCents(item, now.cents))),
						},
					];
		}),
		...(unknown.length === 0 ? {} : { missing: `Not counted, no balance yet: ${namesOf(unknown)}.` }),
		...(stale.length === 0
			? {}
			: {
					old: `Old balances, still counted: ${stale
						.map(({ item, now }) => `${item.name} (from ${fromWords(now.asOf, today)})`)
						.join(", ")}.`,
				}),
		...(change === undefined ? {} : { change }),
		points: points.map((point) => ({
			...point,
			barPercent: largest === 0 ? 0 : Math.round((Math.abs(point.totalCents) * 100) / largest),
		})),
	};
}
