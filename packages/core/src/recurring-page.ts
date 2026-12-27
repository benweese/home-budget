/**
 * The Recurring items page (MR-124): the admin's list of bills, paychecks and transfers that repeat, each with the problems
 * the check finds in it, and a form to add, change, end or remove one. Pure: a plain-JSON {@link RecurringSnapshot} comes in,
 * the page's words and checks go out, and a good form comes back as the request to send and the plan it makes. Nothing here
 * reads or writes a database; the Worker runs the same checks and the same plan on its own rows before it writes.
 *
 * Two kinds of change. A change to what the item IS (its amount, its schedule, its paycheck flag) never rewrites history: the
 * old row ends the day before the new rule starts and a new row begins that day, so the schedule engine keeps answering
 * for the past as it did ({@link changeSchedule}). A change to what the item is CALLED or filed under (name, kind) edits the
 * row in place. Nothing is deleted: removing an item archives it.
 */

import {
	addDays,
	compareDates,
	isIsoDate,
	parseIsoDate,
	weekday,
	type IsoDate,
	type Weekday,
} from "./dates.ts";
import { formatDay, formatMoney, parseAmountText, signedMoney } from "./format.ts";
import type { PaycheckKind } from "./forecast.ts";
import { matchWords } from "./matching.ts";
import { canonicalKey } from "./merchants.ts";
import { scheduledDates, scheduleProblems, type Schedule, type Shift } from "./schedule.ts";

// ---------------------------------------------------------------------------------------------------------------
// Words and limits
// ---------------------------------------------------------------------------------------------------------------

/** The longest name the page takes (the Worker enforces the same). */
export const RECURRING_NAME_MAX = 80;
/** The biggest amount an item may hold, in cents ($1,000,000.00). */
export const RECURRING_MAX_CENTS = 100_000_000;
/** The biggest "every N" the page takes. */
export const RECURRING_MAX_EVERY = 99;
/** The first and last day the page takes (the API answers for the same days). */
export const RECURRING_FIRST_DAY: IsoDate = parseIsoDate("2000-01-01");
/** The latest day the page takes; a schedule with no end is treated as running to it. */
export const RECURRING_LAST_DAY: IsoDate = parseIsoDate("2100-12-31");
/** How many coming times the form's preview lists. */
export const PREVIEW_COUNT = 5;

/**
 * What an item is. There is no envelope kind: an envelope's reserve is computed from the envelope itself, so nothing is
 * stored or rewritten for it, and the editor never offers it.
 */
export const RECURRING_ITEM_KINDS = [
	"fixed",
	"variable bill",
	"flex",
	"subscription",
	"transfer",
	"income",
	"other",
] as const;
/** What a recurring item is; it files the item in lists and decides which features read it. */
export type RecurringItemKind = (typeof RECURRING_ITEM_KINDS)[number];

const KIND_LABELS: Readonly<Record<RecurringItemKind, string>> = {
	fixed: "Fixed bill",
	"variable bill": "Variable bill",
	flex: "Flex spending",
	subscription: "Subscription",
	transfer: "Transfer",
	income: "Income",
	other: "Other",
};

/** The kinds that are bills the household pays: they take money out, and a subscription is counted in the page's subscriptions line. */
const TAKES_MONEY_OUT: readonly RecurringItemKind[] = ["fixed", "variable bill", "flex", "subscription"];

const PAYCHECK_LABELS: Readonly<Record<PaycheckKind, string>> = {
	paycheck: "Paycheck",
	"mortgage paycheck": "Mortgage paycheck",
};

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTH_NAMES = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

const SHIFT_LABELS: Readonly<Record<Shift, string>> = {
	before: "Move it to the business day before",
	after: "Move it to the business day after",
	none: "Leave it on its day",
};

/** A choice in a dropdown: the stored value and the name shown. */
export interface RecurringChoice {
	readonly value: string;
	readonly label: string;
}

const choicesOf = (labels: Readonly<Record<string, string>>): RecurringChoice[] =>
	Object.entries(labels).map(([value, label]) => ({ value, label }));

/** The Kind dropdown's options. */
export const RECURRING_KIND_CHOICES: readonly RecurringChoice[] = choicesOf(KIND_LABELS);
/** The kind filter's choices: every kind, or none picked (the value is empty). */
export const RECURRING_KIND_FILTER_CHOICES: readonly RecurringChoice[] = [
	{ value: "", label: "All kinds" },
	...RECURRING_KIND_CHOICES,
];
/** The paycheck dropdown's options, "Not a paycheck" first. */
export const RECURRING_PAYCHECK_CHOICES: readonly RecurringChoice[] = [
	{ value: "", label: "Not a paycheck" },
	...choicesOf(PAYCHECK_LABELS),
];
/** What the "every N" counts: weeks, months or years. */
export const RECURRING_UNIT_CHOICES: readonly RecurringChoice[] = [
	{ value: "week", label: "Weeks" },
	{ value: "month", label: "Months" },
	{ value: "year", label: "Years" },
];
/** The weekday dropdown of a weekly schedule, 0 for Sunday, with a blank first. */
export const RECURRING_WEEKDAY_CHOICES: readonly RecurringChoice[] = [
	{ value: "", label: "Choose a day" },
	...WEEKDAY_NAMES.map((label, i) => ({ value: String(i), label })),
];
/** The day-of-month dropdown of a monthly or yearly schedule, with a blank first. */
export const RECURRING_DAY_CHOICES: readonly RecurringChoice[] = [
	{ value: "", label: "Choose a day" },
	...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })),
	{ value: "last", label: "The last day of the month" },
];
/** What to do when the day is a closed bank day (MR-021). */
export const RECURRING_SHIFT_CHOICES: readonly RecurringChoice[] = [
	{ value: "before", label: SHIFT_LABELS.before },
	{ value: "after", label: SHIFT_LABELS.after },
	{ value: "none", label: SHIFT_LABELS.none },
];
/** Money out or in: the form takes an unsigned amount and this gives it its sign. */
export const RECURRING_DIRECTION_CHOICES: readonly RecurringChoice[] = [
	{ value: "out", label: "Money out" },
	{ value: "in", label: "Money in" },
];

// ---------------------------------------------------------------------------------------------------------------
// The data
// ---------------------------------------------------------------------------------------------------------------

/** What a recurring item is, apart from its id: the fields a save writes and a change keeps for the audit. */
export interface RecurringFields {
	readonly name: string;
	/** Negative = money out. */
	readonly amountCents: number;
	readonly kind: RecurringItemKind;
	readonly paycheck?: PaycheckKind;
	readonly schedule: Schedule;
}

/** One active recurring item as the page reads it. */
export interface RecurringRecord extends RecurringFields {
	readonly id: string;
	/** How many entries dated today or later are tied to this item (a change leaves them where they are). */
	readonly entriesAhead: number;
	/** The name reads as the mortgage set-aside: its amount comes from the Settings page, not from here. */
	readonly setAside?: boolean;
}

/** Everything the page reads: today (the household's day) and the active items. An archived item is not in it. */
export interface RecurringSnapshot {
	readonly today: IsoDate;
	readonly items: readonly RecurringRecord[];
}

/** The text that says what a person last saw of an item: a save that finds the item different is stale. */
export function recurringBasis(fields: RecurringFields): string {
	const s = fields.schedule;
	return JSON.stringify([
		fields.name,
		fields.amountCents,
		fields.kind,
		fields.paycheck ?? null,
		s.unit,
		s.every,
		s.unit === "week" ? s.weekday : s.day,
		s.start,
		s.end ?? null,
		s.shift,
	]);
}

/** True when the item is still running or yet to start: it has no end day, or the end day is today or later. */
const isOpen = (fields: RecurringFields, today: IsoDate): boolean =>
	fields.schedule.end === undefined || compareDates(fields.schedule.end, today) >= 0;

// ---------------------------------------------------------------------------------------------------------------
// Words about a day, an amount and a schedule
// ---------------------------------------------------------------------------------------------------------------

/** '2026-12-15' → "Dec 15, 2026". */
export function dayWithYear(date: IsoDate): string {
	const month = (MONTH_NAMES.at(Number(date.slice(5, 7)) - 1) ?? "").slice(0, 3);
	return `${month} ${String(Number(date.slice(8, 10)))}, ${date.slice(0, 4)}`;
}

/** 1 → "1st", 22 → "22nd", 13 → "13th". */
function ordinal(n: number): string {
	const rest = n % 100;
	if (rest >= 11 && rest <= 13) return `${String(n)}th`;
	switch (n % 10) {
		case 1:
			return `${String(n)}st`;
		case 2:
			return `${String(n)}nd`;
		case 3:
			return `${String(n)}rd`;
		default:
			return `${String(n)}th`;
	}
}

/** "Every Friday", "Every 2 weeks on Friday", "On the 15th of every month", "Every year on the 1st of March". */
export function scheduleWords(schedule: Schedule): string {
	if (schedule.unit === "week") {
		const day = WEEKDAY_NAMES.at(schedule.weekday) ?? "";
		return schedule.every === 1 ? `Every ${day}` : `Every ${String(schedule.every)} weeks on ${day}`;
	}
	const day = schedule.day === "last" ? "the last day" : `the ${ordinal(schedule.day)}`;
	if (schedule.unit === "month") {
		return schedule.every === 1
			? `On ${day} of every month`
			: `On ${day}, every ${String(schedule.every)} months`;
	}
	const month = MONTH_NAMES.at(Number(schedule.start.slice(5, 7)) - 1) ?? "";
	return schedule.every === 1
		? `Every year on ${day} of ${month}`
		: `Every ${String(schedule.every)} years on ${day} of ${month}`;
}

const shiftWords = (shift: Shift): string =>
	shift === "none"
		? "It stays on its day even when the bank is closed."
		: `If the bank is closed, it moves to the business day ${shift}.`;

/** "−$725.00" / "$3,100.00": money out wears the minus, money in has no sign (MR-160). */
const signedText = (cents: number): string => signedMoney(cents).text;

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------------------------------------------
// Problems
// ---------------------------------------------------------------------------------------------------------------

/** A field of the form, so a mistake is shown beside its input. */
export type RecurringFormField =
	| "name"
	| "amount"
	| "kind"
	| "paycheck"
	| "unit"
	| "every"
	| "weekday"
	| "day"
	| "shift"
	| "start"
	| "effective"
	| "end";

/** The fields in the order the form shows them: the first with a mistake gets focus. */
export const RECURRING_FIELD_ORDER: readonly RecurringFormField[] = [
	"name",
	"amount",
	"kind",
	"paycheck",
	"unit",
	"every",
	"weekday",
	"day",
	"shift",
	"start",
	"effective",
	"end",
];

/** The form's mistakes in words, by field. */
export type RecurringErrors = Readonly<Partial<Record<RecurringFormField, string>>>;

/** One thing wrong with a row, and the form field it belongs to. */
export interface RecurringProblem {
	readonly field: RecurringFormField;
	readonly text: string;
}

const inRange = (date: IsoDate): boolean =>
	compareDates(date, RECURRING_FIRST_DAY) >= 0 && compareDates(date, RECURRING_LAST_DAY) <= 0;

/** A mortgage paycheck has to come at least monthly, or some months have no payday for the day lock to start from. */
function comesMonthly(schedule: Schedule): boolean {
	if (schedule.unit === "week") return schedule.every <= 4;
	return schedule.unit === "month" && schedule.every === 1;
}

/** The same schedule with no last day (what a "No end" press would leave). */
function withoutEnd(schedule: Schedule): Schedule {
	const { every, start, shift } = schedule;
	return schedule.unit === "week"
		? { unit: "week", every, weekday: schedule.weekday, start, shift }
		: { unit: schedule.unit, every, day: schedule.day, start, shift };
}

/** The last day an item can fall on, or the end of the calendar when it has no end. */
const lastDayOf = (schedule: Schedule): IsoDate => schedule.end ?? RECURRING_LAST_DAY;

/** The problems of one item taken alone: a name, an amount, a schedule, a kind that doesn't fit its direction or flag. */
function ownProblems(fields: RecurringFields): RecurringProblem[] {
	const out: RecurringProblem[] = [];
	const add = (field: RecurringFormField, text: string): void => {
		out.push({ field, text });
	};
	const { name, amountCents, kind, paycheck, schedule } = fields;
	if (name.trim() === "") add("name", "Enter a name.");
	else if (name.length > RECURRING_NAME_MAX) {
		add("name", `Keep the name to ${String(RECURRING_NAME_MAX)} characters or fewer.`);
	}
	if (!Number.isSafeInteger(amountCents) || Math.abs(amountCents) > RECURRING_MAX_CENTS) {
		add("amount", `The amount has to be under ${formatMoney(RECURRING_MAX_CENTS)}.`);
	} else if (amountCents === 0) {
		add("amount", "The amount is $0.00, so this item does nothing. Enter an amount.");
	}
	if (!RECURRING_ITEM_KINDS.some((k) => k === kind)) add("kind", "Pick what kind of item this is.");
	if (kind === "income" && amountCents < 0) {
		add("amount", "Income brings money in. Choose Money in.");
	} else if (TAKES_MONEY_OUT.includes(kind) && amountCents > 0) {
		add(
			"amount",
			kind === "subscription"
				? "A subscription takes money out. Choose Money out."
				: "A bill takes money out. Choose Money out.",
		);
	}
	if (paycheck !== undefined) {
		// A paycheck that goes out is already said by the income check above.
		if (kind !== "income")
			add("paycheck", "A paycheck is income. Change the kind to Income, or this to Not a paycheck.");
		if (paycheck === "mortgage paycheck" && !comesMonthly(schedule)) {
			add(
				"paycheck",
				"A mortgage paycheck has to come at least once a month, or some months have no payday for the day lock to start from.",
			);
		}
	}
	for (const text of scheduleProblems(schedule)) {
		if (text.startsWith('"every"')) {
			add("every", `Enter a whole number from 1 to ${String(RECURRING_MAX_EVERY)}.`);
		} else if (text.startsWith("end date")) add("end", "The end day is before the start day.");
		else if (text.startsWith("weekday")) add("weekday", "Choose the day of the week.");
		else add("day", "Choose the day of the month.");
	}
	if (schedule.every > RECURRING_MAX_EVERY) {
		add("every", `Enter a whole number from 1 to ${String(RECURRING_MAX_EVERY)}.`);
	}
	if (!inRange(schedule.start)) {
		add("start", `Pick a start day from ${String(2000)} through ${String(2100)}.`);
	}
	if (schedule.end !== undefined && !inRange(schedule.end)) {
		add("end", `Pick an end day from ${String(2000)} through ${String(2100)}.`);
	}
	return out;
}

/** How far ahead of the later start the check looks for a day two items share (a rule longer than this is never compared). */
const CLASH_YEARS = 10;

/**
 * The first day two items both fall on while they run at the same time, or undefined. Two items with one name that fall on
 * different days (a car payment on the 1st and another on the 15th, one on each paycheck) are not a duplicate; two that land
 * on the same day are. An item with a schedule mistake can't be placed, so it counts as sharing the day they both start running.
 */
function sharedDay(a: RecurringFields, b: RecurringFields): IsoDate | undefined {
	const lastOfA = lastDayOf(a.schedule);
	const lastOfB = lastDayOf(b.schedule);
	if (compareDates(a.schedule.start, lastOfB) > 0 || compareDates(b.schedule.start, lastOfA) > 0)
		return undefined;
	const from = compareDates(a.schedule.start, b.schedule.start) >= 0 ? a.schedule.start : b.schedule.start;
	if (scheduleProblems(a.schedule).length > 0 || scheduleProblems(b.schedule).length > 0) return from;
	const to = [lastOfA, lastOfB, addDays(from, 366 * CLASH_YEARS)].reduce((x, y) =>
		compareDates(x, y) <= 0 ? x : y,
	);
	const days = new Set(scheduledDates(a.schedule, from, to).map((o) => o.actual));
	return scheduledDates(b.schedule, from, to)
		.map((o) => o.actual)
		.find((day) => days.has(day));
}

/**
 * Every problem in the table, by item id: each item's own, and two items with the same name that run at the same time
 * (a rule change makes a second row with the name, but the old one ended the day before, so they never overlap). A row with a
 * problem is flagged on the page and a save that would leave one is refused.
 */
export function recurringProblems(
	items: readonly (RecurringFields & { readonly id: string })[],
): Map<string, RecurringProblem[]> {
	const out = new Map<string, RecurringProblem[]>();
	for (const item of items) {
		const own = ownProblems(item);
		const key = canonicalKey(item.name);
		if (key !== "") {
			const twin = items.find(
				(other) =>
					other.id !== item.id && canonicalKey(other.name) === key && sharedDay(item, other) !== undefined,
			);
			if (twin !== undefined) {
				own.push({
					field: "name",
					text: `Another item named "${twin.name}" runs at the same time (from ${dayWithYear(twin.schedule.start)}) and falls on the same day. End one of them, change a name, or move one to a different day.`,
				});
			}
		}
		if (own.length > 0) {
			out.set(
				item.id,
				own.sort((x, y) => RECURRING_FIELD_ORDER.indexOf(x.field) - RECURRING_FIELD_ORDER.indexOf(y.field)),
			);
		}
	}
	return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------

/** Where an item stands today. */
export type RecurringStatus = "running" | "upcoming" | "ended";

/** One row of the list, in words. */
export interface RecurringRowView {
	readonly id: string;
	readonly name: string;
	readonly amountText: string;
	/** The item's signed cents: the page draws the amount red or green from it (MR-160). */
	readonly amountCents: number;
	/** "Money out" / "Money in", for the words beside the amount. */
	readonly directionText: string;
	readonly kindLabel: string;
	/** The stored kind, for the page's kind filter. */
	readonly kind: RecurringItemKind;
	/** "Paycheck" / "Mortgage paycheck", or an empty string. */
	readonly paycheckLabel: string;
	readonly scheduleText: string;
	readonly shiftText: string;
	readonly status: RecurringStatus;
	/** "Running", "Starts Dec 21, 2026", "Ended Nov 30, 2026"; an end still ahead says "Runs through Dec 31, 2026". */
	readonly statusText: string;
	/** "Next: Fri, Dec 18; Fri, Jan 1; Fri, Jan 15." or "No more times." */
	readonly nextText: string;
	/** Plain-words problems with the row. Empty = fine. */
	readonly problems: readonly string[];
	/** For the mortgage set-aside: where its amount really comes from. Empty for everything else. */
	readonly setAsideText: string;
	/** "2 entries dated today or later are tied to it." or an empty string. */
	readonly entriesText: string;
}

/** The admin's Recurring list, in words (MR-124). */
export interface RecurringPage {
	readonly rows: readonly RecurringRowView[];
	/** "7 items." / "1 item." / "No recurring items yet." and, with a filter, "Showing 2 of 7." */
	readonly countText: string;
	/** "2 need fixing." or an empty string. */
	readonly problemText: string;
	/** "2 ended items are hidden." / "Showing the 2 ended items." or an empty string. */
	readonly endedText: string;
	/** Things about the table as a whole that the dashboard cares about (no paycheck, no mortgage paycheck). */
	readonly notes: readonly string[];
	/** True when the table has no rows at all (the empty state). */
	readonly empty: boolean;
	/** True when a filter hides every row (a different empty state). */
	readonly noneShown: boolean;
	/** How many ended items there are (the "Show ended items" box is only worth showing when there are some). */
	readonly endedCount: number;
	/** What the running subscriptions cost, from the whole table: "2 subscriptions cost about $23.98 a month ($287.76 a year)." Empty when there are none. */
	readonly subscriptionText: string;
}

/** The list's filters. */
export interface RecurringPageOptions {
	/** Words from the name to narrow the list to. */
	readonly filter?: string;
	/** Only items of this kind (a blank or unknown value shows every kind). */
	readonly kind?: string;
	/** Ended items are hidden unless this is true (or they have a problem). */
	readonly showEnded?: boolean;
}

const statusOf = (fields: RecurringFields, today: IsoDate): RecurringStatus => {
	if (!isOpen(fields, today)) return "ended";
	return compareDates(fields.schedule.start, today) > 0 ? "upcoming" : "running";
};

function statusWords(fields: RecurringFields, status: RecurringStatus): string {
	const { start, end } = fields.schedule;
	if (status === "ended" && end !== undefined) return `Ended ${dayWithYear(end)}`;
	if (status === "upcoming") return `Starts ${dayWithYear(start)}`;
	return end === undefined ? "Running" : `Runs through ${dayWithYear(end)}`;
}

/** The next few days an item falls on, from `from`, as the engine places them (shift included). */
function comingDays(
	schedule: Schedule,
	from: IsoDate,
	count: number,
): { scheduled: IsoDate; actual: IsoDate }[] {
	const first = compareDates(schedule.start, from) > 0 ? schedule.start : from;
	const horizon = addDays(first, 366 * 6);
	const last = compareDates(horizon, RECURRING_LAST_DAY) > 0 ? RECURRING_LAST_DAY : horizon;
	if (compareDates(first, last) > 0) return [];
	return scheduledDates(schedule, first, last).slice(0, count);
}

const COUNT_IN_LIST = 3;

/** What one money-out item costs in a year, in whole cents: a weekly one comes 52 times a year, a monthly one 12, a yearly one once. */
export function yearlyCents(item: RecurringFields): number {
	const s = item.schedule;
	const perYear = s.unit === "week" ? 52 : s.unit === "month" ? 12 : 1;
	return Math.round((Math.abs(item.amountCents) * perYear) / Math.max(1, s.every));
}

/** The cost of the subscriptions running today, from the whole table: "2 subscriptions cost about $23.98 a month ($287.76 a year)." */
export function subscriptionWords(items: readonly RecurringFields[], today: IsoDate): string {
	const running = items.filter(
		(i) => i.kind === "subscription" && i.amountCents < 0 && statusOf(i, today) === "running",
	);
	if (running.length === 0) return "";
	const yearly = running.reduce((sum, i) => sum + yearlyCents(i), 0);
	const monthly = Math.round(yearly / 12);
	return `${plural(running.length, "subscription costs", "subscriptions cost")} about ${formatMoney(monthly)} a month (${formatMoney(yearly)} a year).`;
}

/** The page's list, with the table's own checks run on every row (a filter never hides a problem from the counts). */
export function recurringPage(
	snapshot: RecurringSnapshot,
	options: RecurringPageOptions = {},
): RecurringPage {
	const { today, items } = snapshot;
	const problems = recurringProblems(items);
	const views: RecurringRowView[] = items.map((item) => {
		const status = statusOf(item, today);
		const coming =
			status === "ended"
				? []
				: comingDays(item.schedule, today, COUNT_IN_LIST).map((c) => formatDay(c.actual));
		return {
			id: item.id,
			name: item.name,
			amountText: signedText(item.amountCents),
			amountCents: item.amountCents,
			directionText: item.amountCents < 0 ? "Money out" : "Money in",
			kindLabel: KIND_LABELS[item.kind],
			kind: item.kind,
			paycheckLabel: item.paycheck === undefined ? "" : PAYCHECK_LABELS[item.paycheck],
			scheduleText: scheduleWords(item.schedule),
			shiftText: shiftWords(item.schedule.shift),
			status,
			statusText: statusWords(item, status),
			nextText: coming.length === 0 ? "No more times." : `Next: ${coming.join("; ")}.`,
			problems: (problems.get(item.id) ?? []).map((p) => p.text),
			setAsideText:
				item.setAside === true
					? "This is the old mortgage set-aside. The app works the mortgage out from the Escrow in Settings now, and ends this item by itself."
					: "",
			entriesText:
				item.entriesAhead === 0
					? ""
					: `${plural(item.entriesAhead, "entry dated today or later is", "entries dated today or later are")} tied to it.`,
		};
	});
	// Running items first, then ones yet to start, then ended ones; by name inside each group.
	const order: Readonly<Record<RecurringStatus, number>> = { running: 0, upcoming: 1, ended: 2 };
	views.sort(
		(x, y) =>
			order[x.status] - order[y.status] ||
			compareText(canonicalKey(x.name), canonicalKey(y.name)) ||
			compareText(x.id, y.id),
	);
	const endedCount = views.filter((v) => v.status === "ended").length;
	const words = matchWords(options.filter ?? "");
	const kind = RECURRING_ITEM_KINDS.find((k) => k === options.kind);
	const byName = (v: RecurringRowView): boolean => {
		if (kind !== undefined && v.kind !== kind) return false;
		if (words.length === 0) return true;
		const hay = matchWords(v.name);
		return words.every((w) => hay.some((h) => h.includes(w)));
	};
	const visible = views.filter(
		(v) => byName(v) && (v.status !== "ended" || options.showEnded === true || v.problems.length > 0),
	);
	const hiddenEnded = views.filter(
		(v) => byName(v) && v.status === "ended" && options.showEnded !== true && v.problems.length === 0,
	).length;
	const open = views.length - endedCount;
	const fixing = views.filter((v) => v.problems.length > 0).length;
	const notes: string[] = [];
	const live = items.filter((i) => isOpen(i, today));
	if (items.length > 0 && !live.some((i) => i.paycheck !== undefined)) {
		notes.push("No paycheck is set up, so the dashboard can't tell whether you are okay.");
	}
	if (items.length > 0 && !live.some((i) => i.paycheck === "mortgage paycheck")) {
		notes.push("No mortgage paycheck is set up, so the day lock has no payday to start from.");
	}
	return {
		rows: visible,
		countText:
			items.length === 0
				? "No recurring items yet."
				: words.length === 0 && kind === undefined
					? `${plural(open, "item", "items")}.`
					: `Showing ${String(visible.filter((v) => v.status !== "ended").length)} of ${String(open)}.`,
		problemText: fixing === 0 ? "" : `${String(fixing)} ${fixing === 1 ? "needs" : "need"} fixing.`,
		endedText:
			endedCount === 0
				? ""
				: options.showEnded === true
					? `Showing the ${plural(endedCount, "ended item", "ended items")}.`
					: hiddenEnded === 0
						? ""
						: `${plural(hiddenEnded, "ended item is", "ended items are")} hidden.`,
		notes,
		empty: items.length === 0,
		noneShown: items.length > 0 && visible.length === 0,
		endedCount,
		subscriptionText: subscriptionWords(items, today),
	};
}

/** "2 entries dated today or later are already tied to this item. They stay where they are." */
function entriesNote(n: number, already: boolean): string {
	const subject = plural(n, "entry dated today or later is", "entries dated today or later are");
	return `${subject} ${already ? "already " : ""}tied to this item. ${n === 1 ? "It stays where it is." : "They stay where they are."}`;
}

/** Plain code-unit order: the same on every device, never the browser's locale. */
function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------------------------
// The request, the plan and the check
// ---------------------------------------------------------------------------------------------------------------

/**
 * A save: the item's new fields. `id` names the item to change (none = a new item), and `basis` is what the person last saw of it
 * ({@link recurringBasis}), so a save made on an out-of-date page is refused. `schedule.start` is the first day of the item
 * (a new item), or the day the new rule takes over (a change to a running item).
 */
export interface RecurringSaveRequest extends RecurringFields {
	readonly id?: string;
	readonly basis?: string;
}

/** What a save does. */
export type RecurringPlan =
	/** A new row. */
	| { readonly kind: "create"; readonly fields: RecurringFields }
	/** The same row, with a new name, kind or end day (or any field, while the item hasn't started). */
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: RecurringFields;
			readonly fields: RecurringFields;
	  }
	/** The rule changed: the old row ends the day before, and a new row starts on `fields.schedule.start`. */
	| {
			readonly kind: "change";
			readonly id: string;
			readonly before: RecurringFields;
			readonly endOn: IsoDate;
			readonly fields: RecurringFields;
	  }
	/** Nothing is different. */
	| { readonly kind: "same"; readonly id: string };

/** What a save does, or why not; the Worker persists the plan. */
export type RecurringSaveCheck =
	| {
			readonly ok: true;
			readonly plan: RecurringPlan;
			/** Things to know that don't block the save. */
			readonly warnings: readonly string[];
	  }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: RecurringErrors;
			readonly first: RecurringFormField;
	  }
	/** The item has changed since the page read it. */
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	/** The item isn't there any more (ended and archived, or never was). */
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

/** Said when the item being changed or removed is no longer there. */
export const RECURRING_GONE_WORDS = "That item is already gone. The list has been read again.";
/** Said when the item changed after the page read it. */
export const RECURRING_STALE_WORDS =
	"That item changed since you opened it, so nothing was saved. The list has been read again: look at it, then change it again.";

/** Everything that decides what a schedule does, except its first and last day. */
function ruleKey(fields: RecurringFields): string {
	const s = fields.schedule;
	return JSON.stringify([
		fields.amountCents,
		fields.paycheck ?? null,
		s.unit,
		s.every,
		s.unit === "week" ? s.weekday : s.day,
		s.shift,
	]);
}

const restOf = (fields: RecurringFields): RecurringFields => ({
	name: fields.name,
	amountCents: fields.amountCents,
	kind: fields.kind,
	...(fields.paycheck === undefined ? {} : { paycheck: fields.paycheck }),
	schedule: fields.schedule,
});

/** The fields that have an error, in the order the form shows them. */
function erroredFields(errors: RecurringErrors): RecurringFormField[] {
	const named = new Set(Object.keys(errors));
	return RECURRING_FIELD_ORDER.filter((f) => named.has(f));
}

function firstError(errors: RecurringErrors): RecurringFormField | undefined {
	return erroredFields(errors).at(0);
}

/** The errors with their fields in the order the form shows them. */
function inFormOrder(errors: RecurringErrors): RecurringErrors {
	const text = new Map(Object.entries(errors));
	return Object.fromEntries(erroredFields(errors).map((f) => [f, text.get(f)]));
}

function refused(errors: RecurringErrors): RecurringSaveCheck {
	return { ok: false, kind: "refused", errors, first: firstError(errors) ?? "name" };
}

/** The first problem of each field, as the form's errors. */
function errorsOf(found: readonly RecurringProblem[]): RecurringErrors {
	const errors: Partial<Record<RecurringFormField, string>> = {};
	for (const p of found) errors[p.field] ??= p.text;
	return errors;
}

/**
 * Decides what a save does and whether it may: the item must still be as the person saw it, the table as it would be after the
 * save must have no problem in the rows it touches, and a change to a running item's rule must start today or later, after its
 * first day, and not after it ended. A change to a running item's amount, schedule or paycheck flag ends the old row the day
 * before and starts a new one; anything else is edited in place.
 */
export function recurringSaveCheck(
	snapshot: RecurringSnapshot,
	request: RecurringSaveRequest,
): RecurringSaveCheck {
	const { today, items } = snapshot;
	const fields = restOf({ ...request, name: request.name.trim() });
	const current = request.id === undefined ? undefined : items.find((i) => i.id === request.id);
	if (request.id !== undefined && current === undefined) {
		return { ok: false, kind: "gone", message: RECURRING_GONE_WORDS };
	}
	if (current !== undefined && request.basis !== recurringBasis(current)) {
		return { ok: false, kind: "stale", message: RECURRING_STALE_WORDS };
	}

	const warnings: string[] = [];
	let plan: RecurringPlan;
	// The id the touched row has in the table after the save, to look for its problems.
	let touched: string;
	let after: (RecurringFields & { readonly id: string })[];

	if (current === undefined) {
		plan = { kind: "create", fields };
		touched = "new";
		after = [...items, { ...fields, id: touched }];
	} else {
		const before = restOf(current);
		const started = compareDates(current.schedule.start, today) <= 0;
		const sameRule = ruleKey(fields) === ruleKey(before);
		if (!started || sameRule) {
			// Not started yet: nothing has happened under the old rule, so any field may be corrected. Started and the rule is the
			// same: only the name, kind and end day may change, and the first day stays.
			const kept: RecurringFields = started
				? { ...fields, schedule: { ...fields.schedule, start: current.schedule.start } }
				: fields;
			if (started && fields.schedule.start !== current.schedule.start) {
				return refused({
					effective: "The first day of a running item can't change. End it and add a new one.",
				});
			}
			plan =
				recurringBasis(kept) === recurringBasis(before)
					? { kind: "same", id: current.id }
					: { kind: "edit", id: current.id, before, fields: kept };
			touched = current.id;
			after = items.map((i) => (i.id === current.id ? { ...kept, id: i.id } : i));
		} else {
			const effective = fields.schedule.start;
			const errors: Partial<Record<RecurringFormField, string>> = {};
			if (compareDates(effective, current.schedule.start) <= 0) {
				errors.effective = `The new rule has to start after this item's first day (${dayWithYear(current.schedule.start)}).`;
			} else if (compareDates(effective, today) < 0) {
				errors.effective =
					"The new rule has to start today or later. Days that have passed are left as they are.";
			} else if (
				current.schedule.end !== undefined &&
				compareDates(effective, addDays(current.schedule.end, 1)) > 0
			) {
				errors.effective = `This item ended on ${dayWithYear(current.schedule.end)}. Add a new item to start it again, or clear its end day first.`;
			}
			if (firstError(errors) !== undefined) return refused(errors);
			const endOn = addDays(effective, -1);
			plan = { kind: "change", id: current.id, before, endOn, fields };
			touched = "new";
			after = [
				...items.map((i) =>
					i.id === current.id ? { ...before, id: i.id, schedule: { ...before.schedule, end: endOn } } : i,
				),
				{ ...fields, id: touched },
			];
			if (current.entriesAhead > 0) {
				warnings.push(entriesNote(current.entriesAhead, true));
			}
		}
		if (current.setAside === true && fields.amountCents !== current.amountCents) {
			warnings.push(
				"This is the old mortgage set-aside. The app works the mortgage out from the Escrow in Settings now, and ends this item by itself, so a new amount here only counts until then.",
			);
		}
		if (
			fields.paycheck !== current.paycheck &&
			(fields.paycheck === "mortgage paycheck" || current.paycheck === "mortgage paycheck")
		) {
			warnings.push("The day lock follows the mortgage paychecks. This moves the lock window.");
		}
	}

	// Problems in the row the save makes (the ended row of a change can't gain one by being ended).
	const found = recurringProblems(after).get(touched) ?? [];
	// An error about the first day belongs to "effective" when a running item's new rule is what starts there.
	const mapped = found.map((p): RecurringProblem =>
		plan.kind === "change" && p.field === "start" ? { field: "effective", text: p.text } : p,
	);
	const errors = errorsOf(mapped);
	if (firstError(errors) !== undefined) return refused(errors);

	return { ok: true, plan, warnings: [...warnings, ...dayWarning(fields.schedule)] };
}

/** A day past 28 falls on the month's last day in shorter months. */
function dayWarning(schedule: Schedule): string[] {
	return schedule.unit !== "week" && schedule.day !== "last" && schedule.day > 28
		? [`Months with fewer than ${String(schedule.day)} days use their last day.`]
		: [];
}

/** The plan in one sentence for the form and the notice. */
export function planWords(plan: RecurringPlan): string {
	switch (plan.kind) {
		case "create":
			return `A new item that starts ${dayWithYear(plan.fields.schedule.start)}.`;
		case "edit":
			return "The item changes where it is. Its history stays as it was.";
		case "change":
			return `The old rule ends ${dayWithYear(plan.endOn)}, and a new one starts ${dayWithYear(plan.fields.schedule.start)}. Earlier days keep the old rule.`;
		case "same":
			return "Nothing is different yet.";
	}
}

// ---------------------------------------------------------------------------------------------------------------
// End and remove
// ---------------------------------------------------------------------------------------------------------------

/** Ending an item: the last day it falls on, or `null` for no last day. The row stays, so the past keeps its rule. */
export interface RecurringEndRequest {
	readonly id: string;
	readonly basis: string;
	readonly on: IsoDate | null;
}

/** What setting or clearing an item's last day does, or why not. */
export type RecurringEndCheck =
	| {
			readonly ok: true;
			readonly plan: {
				readonly id: string;
				readonly before: RecurringFields;
				readonly endOn: IsoDate | null;
			};
			readonly same: boolean;
			readonly warnings: readonly string[];
	  }
	| { readonly ok: false; readonly kind: "refused"; readonly message: string }
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

/**
 * Whether an item may end on a day: not before it starts, and a real day in the calendar's range. `on: null` clears the last day (so
 * a mistaken End can be undone), unless the item would then run at the same time as another item with its name.
 */
export function recurringEndCheck(
	snapshot: RecurringSnapshot,
	request: RecurringEndRequest,
): RecurringEndCheck {
	const current = snapshot.items.find((i) => i.id === request.id);
	if (current === undefined) return { ok: false, kind: "gone", message: RECURRING_GONE_WORDS };
	if (request.basis !== recurringBasis(current)) {
		return { ok: false, kind: "stale", message: RECURRING_STALE_WORDS };
	}
	if (request.on === null) {
		const key = canonicalKey(current.name);
		const twin = snapshot.items.find(
			(other) =>
				other.id !== current.id &&
				key !== "" &&
				canonicalKey(other.name) === key &&
				sharedDay({ ...current, schedule: withoutEnd(current.schedule) }, other) !== undefined,
		);
		if (twin !== undefined) {
			return {
				ok: false,
				kind: "refused",
				message: `Without a last day it would run at the same time as another item named "${twin.name}" (from ${dayWithYear(twin.schedule.start)}). Change a name, or end that one first.`,
			};
		}
	} else if (!inRange(request.on)) {
		return { ok: false, kind: "refused", message: "Pick an end day from 2000 through 2100." };
	} else if (compareDates(request.on, current.schedule.start) < 0) {
		return {
			ok: false,
			kind: "refused",
			message: `It can't end before it starts (${dayWithYear(current.schedule.start)}).`,
		};
	}
	const warnings = current.entriesAhead > 0 ? [entriesNote(current.entriesAhead, true)] : [];
	return {
		ok: true,
		plan: { id: current.id, before: restOf(current), endOn: request.on },
		same: (current.schedule.end ?? null) === request.on,
		warnings,
	};
}

/** Removing an item (it is archived: it leaves the list and the forecast, and nothing is deleted). */
export interface RecurringRemoveRequest {
	readonly id: string;
	readonly basis: string;
}

/** What a remove does, or why not. */
export type RecurringRemoveCheck =
	| { readonly ok: true; readonly before: RecurringFields; readonly warnings: readonly string[] }
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

/** Decides a remove: the item must still be as the page read it. */
export function recurringRemoveCheck(
	snapshot: RecurringSnapshot,
	request: RecurringRemoveRequest,
): RecurringRemoveCheck {
	const current = snapshot.items.find((i) => i.id === request.id);
	if (current === undefined) return { ok: false, kind: "gone", message: RECURRING_GONE_WORDS };
	if (request.basis !== recurringBasis(current)) {
		return { ok: false, kind: "stale", message: RECURRING_STALE_WORDS };
	}
	return {
		ok: true,
		before: restOf(current),
		warnings: current.entriesAhead > 0 ? [entriesNote(current.entriesAhead, false)] : [],
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------

/** What the person picked and typed. Text fields stay text until the form is checked. */
export interface RecurringFormInput {
	/** Set when changing an item. */
	readonly id?: string;
	/** What the person last saw of the item ({@link recurringBasis}); set with `id`. */
	readonly basis?: string;
	readonly name: string;
	readonly direction: string;
	readonly amount: string;
	readonly kind: string;
	readonly paycheck: string;
	readonly unit: string;
	readonly every: string;
	readonly weekday: string;
	readonly day: string;
	readonly shift: string;
	/** The first day (a new item, or one that hasn't started). */
	readonly start: string;
	/** The day a new rule takes over (a running item). */
	readonly effective: string;
	/** The last day, or empty for no end. */
	readonly end: string;
}

/** A blank form for a new item: money out, monthly, starting today. */
export function recurringBlankForm(today: IsoDate): RecurringFormInput {
	return {
		name: "",
		direction: "out",
		amount: "",
		kind: "fixed",
		paycheck: "",
		unit: "month",
		every: "1",
		weekday: "",
		day: "",
		shift: "after",
		start: today,
		effective: "",
		end: "",
	};
}

/** "725.00" from 72500 (no sign, no comma: a field's own text). */
const amountField = (cents: number): string => {
	const abs = Math.abs(cents);
	return `${String(Math.floor(abs / 100))}.${String(abs % 100).padStart(2, "0")}`;
};

/** The form for changing an item: its own fields, and (for a running item) the day a new rule would take over. */
export function recurringFormFor(record: RecurringRecord, today: IsoDate): RecurringFormInput {
	const s = record.schedule;
	// A change takes over today, or the day after the item's first day when that is today or later.
	const first = compareDates(addDays(s.start, 1), today) > 0 ? addDays(s.start, 1) : today;
	return {
		id: record.id,
		basis: recurringBasis(record),
		name: record.name,
		direction: record.amountCents < 0 ? "out" : "in",
		amount: amountField(record.amountCents),
		kind: record.kind,
		paycheck: record.paycheck ?? "",
		unit: s.unit,
		every: String(s.every),
		weekday: s.unit === "week" ? String(s.weekday) : "",
		day: s.unit === "week" ? "" : String(s.day),
		shift: s.shift,
		start: s.start,
		effective: first,
		end: s.end ?? "",
	};
}

const asWeekday = (text: string): Weekday | undefined => {
	switch (text) {
		case "0":
			return 0;
		case "1":
			return 1;
		case "2":
			return 2;
		case "3":
			return 3;
		case "4":
			return 4;
		case "5":
			return 5;
		case "6":
			return 6;
		default:
			return undefined;
	}
};

const asShift = (text: string): Shift | undefined =>
	text === "before" || text === "after" || text === "none" ? text : undefined;

const asKind = (text: string): RecurringItemKind | undefined => RECURRING_ITEM_KINDS.find((k) => k === text);

/** A typed day as a date, or undefined (not a real `YYYY-MM-DD`). */
const asDay = (text: string): IsoDate | undefined =>
	isIsoDate(text.trim()) ? parseIsoDate(text.trim()) : undefined;

interface Parsed {
	readonly errors: Partial<Record<RecurringFormField, string>>;
	readonly amountCents?: number;
	readonly kind?: RecurringItemKind;
	readonly paycheck?: PaycheckKind | null;
	/** The schedule, with `start` set to `startText`'s day, when everything it needs was typed right. */
	readonly schedule?: (start: IsoDate) => Schedule;
	readonly end?: IsoDate | null;
}

/** Reads what was typed, field by field. Only the fields that read are returned; the others carry their mistake. */
function parseForm(input: RecurringFormInput): Parsed {
	const errors: Partial<Record<RecurringFormField, string>> = {};
	const out: { -readonly [K in keyof Omit<Parsed, "errors">]?: Parsed[K] } = {};

	const amount = parseAmountText(input.amount);
	if ("problem" in amount) errors.amount = amount.problem;
	else out.amountCents = input.direction === "in" ? amount.cents : -amount.cents;

	const kind = asKind(input.kind);
	if (kind === undefined) errors.kind = "Pick what kind of item this is.";
	else out.kind = kind;

	if (input.paycheck === "") out.paycheck = null;
	else if (input.paycheck === "paycheck" || input.paycheck === "mortgage paycheck")
		out.paycheck = input.paycheck;
	else errors.paycheck = "Pick one of the choices.";

	const shift = asShift(input.shift);
	if (shift === undefined) errors.shift = "Pick what happens when the bank is closed.";

	const everyText = input.every.trim();
	const every = /^\d{1,3}$/.test(everyText) ? Number(everyText) : Number.NaN;
	const everyOk = Number.isInteger(every) && every >= 1 && every <= RECURRING_MAX_EVERY;
	if (!everyOk) errors.every = `Enter a whole number from 1 to ${String(RECURRING_MAX_EVERY)}.`;

	const end = input.end.trim();
	if (end === "") out.end = null;
	else {
		const day = asDay(end);
		if (day === undefined) errors.end = "Pick a real day, or leave it empty for no end.";
		else out.end = day;
	}

	const unit = input.unit;
	if (unit !== "week" && unit !== "month" && unit !== "year") errors.unit = "Pick weeks, months or years.";
	let makeSchedule: ((start: IsoDate) => Schedule) | undefined;
	if (unit === "week") {
		const wd = asWeekday(input.weekday);
		if (wd === undefined) errors.weekday = "Choose the day of the week.";
		else if (everyOk && shift !== undefined) {
			makeSchedule = (start) => ({
				unit: "week",
				every,
				weekday: wd,
				start,
				shift,
				...(out.end === undefined || out.end === null ? {} : { end: out.end }),
			});
		}
	} else if (unit === "month" || unit === "year") {
		const dayText = input.day.trim();
		const dayNumber = /^\d{1,2}$/.test(dayText) ? Number(dayText) : Number.NaN;
		const day: number | "last" | undefined =
			dayText === "last"
				? "last"
				: Number.isInteger(dayNumber) && dayNumber >= 1 && dayNumber <= 31
					? dayNumber
					: undefined;
		if (day === undefined) errors.day = "Choose the day of the month.";
		else if (everyOk && shift !== undefined) {
			makeSchedule = (start) => ({
				unit,
				every,
				day,
				start,
				shift,
				...(out.end === undefined || out.end === null ? {} : { end: out.end }),
			});
		}
	}
	if (makeSchedule !== undefined) out.schedule = makeSchedule;
	return { errors, ...out };
}

/** The typed form checked: the request to send and the plan it makes, or each mistake. */
export type RecurringFormCheck =
	| {
			readonly ok: true;
			readonly request: RecurringSaveRequest;
			readonly plan: RecurringPlan;
			readonly warnings: readonly string[];
	  }
	| {
			readonly ok: false;
			readonly errors: RecurringErrors;
			/** The first field to fix, in the order the form shows them. */
			readonly first: RecurringFormField;
	  };

/**
 * Checks the form before anything is sent: each mistake on its own field. A good form comes back as the request to send, the plan
 * it makes (new item, change in place, or end the old rule and start a new one) and the warnings that don't block.
 * `current` is the item being changed (none for a new one).
 */
export function recurringFormCheck(
	snapshot: RecurringSnapshot,
	input: RecurringFormInput,
): RecurringFormCheck {
	const current = input.id === undefined ? undefined : snapshot.items.find((i) => i.id === input.id);
	const parsed = parseForm(input);
	const errors: Partial<Record<RecurringFormField, string>> = { ...parsed.errors };
	const name = input.name.trim();
	if (name === "") errors.name = "Enter a name.";
	else if (name.length > RECURRING_NAME_MAX) {
		errors.name = `Keep the name to ${String(RECURRING_NAME_MAX)} characters or fewer.`;
	}
	// Which day starts the row: a new item (or one yet to start) takes the Starts day, a running item's new rule the Effective day.
	const started = current !== undefined && compareDates(current.schedule.start, snapshot.today) <= 0;
	let startText = input.start.trim();
	if (started) {
		const same =
			parsed.schedule !== undefined &&
			parsed.amountCents !== undefined &&
			parsed.paycheck !== undefined &&
			ruleKey({
				name,
				amountCents: parsed.amountCents,
				kind: parsed.kind ?? "fixed",
				...(parsed.paycheck === null ? {} : { paycheck: parsed.paycheck }),
				schedule: parsed.schedule(current.schedule.start),
			}) === ruleKey(restOf(current));
		startText = same ? current.schedule.start : input.effective.trim();
	}
	const startField: RecurringFormField =
		started && startText !== current.schedule.start ? "effective" : "start";
	const start = asDay(startText);
	if (start === undefined && startField === "effective") errors.effective = "Pick a real day.";
	else if (start === undefined) errors.start = "Pick a real day.";
	const { amountCents, kind, paycheck } = parsed;
	if (
		firstError(errors) !== undefined ||
		parsed.schedule === undefined ||
		start === undefined ||
		amountCents === undefined ||
		kind === undefined ||
		paycheck === undefined
	) {
		return { ok: false, errors: inFormOrder(errors), first: firstError(errors) ?? "name" };
	}
	const request: RecurringSaveRequest = {
		...(input.id === undefined ? {} : { id: input.id }),
		...(input.basis === undefined ? {} : { basis: input.basis }),
		name,
		amountCents,
		kind,
		...(paycheck === null ? {} : { paycheck }),
		schedule: parsed.schedule(start),
	};
	const check = recurringSaveCheck(snapshot, request);
	if (check.ok) return { ok: true, request, plan: check.plan, warnings: check.warnings };
	if (check.kind === "refused") return { ok: false, errors: inFormOrder(check.errors), first: check.first };
	return { ok: false, errors: { name: check.message }, first: "name" };
}

// ---------------------------------------------------------------------------------------------------------------
// The preview
// ---------------------------------------------------------------------------------------------------------------

/** One coming date of the rule being typed. */
export interface PreviewLine {
	/** "Fri, Dec 18". */
	readonly dayText: string;
	/** "$3,100.00" (money out "−$725.00"), or an empty string while the amount isn't typed right. */
	readonly amountText: string;
	/** The typed amount in cents (none while it isn't typed right): the page draws it red or green (MR-160). */
	readonly amountCents?: number;
	/** "Scheduled for Sat, Dec 19; the bank is closed, so it moves." or an empty string. */
	readonly movedText: string;
}

/** The form's live preview of when the typed rule falls. */
export interface PreviewReport {
	readonly lines: readonly PreviewLine[];
	/** The whole answer in one sentence, for a status box. */
	readonly summary: string;
}

const PREVIEW_WAITING = "Fill in the schedule to see when it falls.";

/**
 * The next few times the typed rule falls, as the forecast places them (the schedule engine, shift included). It reads whatever
 * has been typed right, so the preview comes alive as the schedule is filled in, even while the name or amount is still empty.
 * A running item's new rule is shown from the day it would take over.
 */
export function recurringPreview(snapshot: RecurringSnapshot, input: RecurringFormInput): PreviewReport {
	const parsed = parseForm(input);
	const current = input.id === undefined ? undefined : snapshot.items.find((i) => i.id === input.id);
	const started = current !== undefined && compareDates(current.schedule.start, snapshot.today) <= 0;
	const startText = started ? input.effective.trim() : input.start.trim();
	const start = asDay(
		started && parsed.schedule !== undefined && sameRuleAsCurrent(parsed, current)
			? current.schedule.start
			: startText,
	);
	if (parsed.schedule === undefined || start === undefined) return { lines: [], summary: PREVIEW_WAITING };
	const schedule = parsed.schedule(start);
	if (scheduleProblems(schedule).length > 0 || !inRange(start)) {
		return { lines: [], summary: PREVIEW_WAITING };
	}
	const days = comingDays(schedule, snapshot.today, PREVIEW_COUNT);
	const amountText = parsed.amountCents === undefined ? "" : signedText(parsed.amountCents);
	if (days.length === 0) {
		return {
			lines: [],
			summary:
				schedule.end !== undefined && compareDates(schedule.end, snapshot.today) < 0
					? "That rule has already ended, so it never falls again."
					: "That rule never falls from today on.",
		};
	}
	const lines = days.map((d): PreviewLine => ({
		dayText: formatDay(d.actual),
		amountText,
		...(parsed.amountCents === undefined ? {} : { amountCents: parsed.amountCents }),
		movedText:
			d.scheduled === d.actual
				? ""
				: `Scheduled for ${formatDay(d.scheduled)}; the bank is closed, so it moves.`,
	}));
	return {
		lines,
		summary: `${plural(lines.length, "time", "times")} shown: ${lines.map((l) => l.dayText).join("; ")}.`,
	};
}

/** True when the typed amount, paycheck flag and schedule rule are the item's own (so only its name, kind or end may differ). */
function sameRuleAsCurrent(parsed: Parsed, current: RecurringRecord): boolean {
	if (parsed.schedule === undefined || parsed.amountCents === undefined || parsed.paycheck === undefined)
		return false;
	return (
		ruleKey({
			name: current.name,
			amountCents: parsed.amountCents,
			kind: current.kind,
			...(parsed.paycheck === null ? {} : { paycheck: parsed.paycheck }),
			schedule: parsed.schedule(current.schedule.start),
		}) === ruleKey(restOf(current))
	);
}

/** Today's weekday, for the tests' sake and the form's hints. */
export const weekdayName = (date: IsoDate): string => WEEKDAY_NAMES.at(weekday(date)) ?? "";

/**
 * The save that changes only an item's amount, from a day on (MR-256: "Update the recurring amount from now on?"). It is the same
 * request the Recurring page sends for an amount change, so the Worker's check, the audit line and the old-row-ends-the-day-before
 * history are the page's own. `sizeCents` has no sign: the way the money goes is the item's. The new rule takes over on `from`, but
 * never before the earliest day a change may start (today, or the day after the item's first day when that is later).
 */
export function ruleAmountRequest(
	record: RecurringRecord,
	sizeCents: number,
	from: IsoDate,
	today: IsoDate,
): RecurringSaveRequest {
	const afterStart = addDays(record.schedule.start, 1);
	const earliest = compareDates(afterStart, today) > 0 ? afterStart : today;
	const takesOver = compareDates(from, earliest) < 0 ? earliest : from;
	const fields = recurringFieldsOf(record);
	return {
		id: record.id,
		basis: recurringBasis(record),
		...fields,
		amountCents: record.amountCents < 0 ? -sizeCents : sizeCents,
		schedule: { ...record.schedule, start: takesOver },
	};
}

function recurringFieldsOf(record: RecurringRecord): RecurringFields {
	return {
		name: record.name,
		amountCents: record.amountCents,
		kind: record.kind,
		...(record.paycheck === undefined ? {} : { paycheck: record.paycheck }),
		schedule: record.schedule,
	};
}
