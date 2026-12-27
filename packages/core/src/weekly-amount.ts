/**
 * Changing a weekly envelope's amount (MR-183): the one thing the admin edits on Groceries, Shopping and Eating out. The
 * amount lives in one place (a weekly envelope's rows of "from this week, this many cents": `envelope_weekly_amounts`), and
 * this file is the form for it. Pure: what is typed comes in, the checks and the words go out, and a good form comes back as the
 * request to send. Nothing here reads or writes a database; the Worker runs the same check again on its own rows.
 *
 * A change is **from a week's first day** and never reaches back: weeks before it keep the amount they had (an amount is read by
 * `envelopeAmount` as the latest row that has begun by the week's first day). It can start this week (its first day may already
 * be past: the week's amount is the new one from the first charge) or next week. A weekly envelope is still never closed,
 * renamed or archived (MR-130).
 */

import { addDays, compareDates, type IsoDate } from "./dates.ts";
import { formatMoney, parseAmountText } from "./format.ts";
import {
	amountText,
	envelopeDay,
	type EnvelopeRecord,
	type EnvelopeViewer,
	WEEKLY_NOT_FOR_YOU,
} from "./envelopes-page.ts";
import { envelopeWeek } from "./weeks.ts";

/** The most a weekly envelope may hold: $100,000.00 (the Worker enforces the same). */
export const WEEKLY_MAX_CENTS = 10_000_000;

/** The two weeks a change may start in. */
export const WEEKLY_STARTS = ["this-week", "next-week"] as const;
/** This envelope week or the next one. */
export type WeeklyStart = (typeof WEEKLY_STARTS)[number];

/** A change that has not started yet: the first day it is in force, and the amount from then. */
export interface WeeklyLater {
	readonly from: IsoDate;
	readonly cents: number;
}

/** A field of the weekly amount form. */
export type WeeklyAmountField = "amount" | "start";

/** What is typed and picked: the amount as text, and which week it starts in ("" = not picked). */
export interface WeeklyAmountInput {
	readonly amountText: string;
	readonly start: string;
}

/** The write: the amount in whole cents and the week it starts in. */
export interface WeeklyAmountRequest {
	readonly cents: number;
	readonly start: WeeklyStart;
}

/** The request and the day it starts, or the mistakes. */
export type WeeklyAmountCheck =
	| {
			readonly ok: true;
			readonly request: WeeklyAmountRequest;
			/** The first day the new amount is in force (a week's Tuesday). */
			readonly from: IsoDate;
			readonly warnings: readonly string[];
	  }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<WeeklyAmountField, string>>>;
			readonly first: WeeklyAmountField;
	  };

/** The first day a change that starts in `start` is in force: this week's first day, or next week's. */
export function weeklyStartDay(today: IsoDate, start: WeeklyStart): IsoDate {
	const week = envelopeWeek(today);
	return start === "this-week" ? week.start : addDays(week.end, 1);
}

const isStart = (value: string): value is WeeklyStart => WEEKLY_STARTS.some((s) => s === value);

/** The two choices, with the day each starts on in words ("This week, from Dec 1, 2026"). */
export function weeklyStartChoices(
	today: IsoDate,
): readonly { readonly value: WeeklyStart; readonly label: string; readonly from: IsoDate }[] {
	return WEEKLY_STARTS.map((value) => {
		const from = weeklyStartDay(today, value);
		return {
			value,
			from,
			label: `${value === "this-week" ? "This week" : "Next week"}, from ${envelopeDay(from)}`,
		};
	});
}

/** Whether the viewer may change this envelope's amount: the admin, on a standing weekly envelope. */
export const canChangeWeeklyAmount = (e: EnvelopeRecord, viewer: EnvelopeViewer): boolean =>
	viewer === "admin" && e.builtIn && e.cadence === "weekly" && !e.hidden;

/** Why a weekly row has no Change amount button, in words; empty when it has one or is not a weekly row. */
export const weeklyAmountReason = (e: EnvelopeRecord, viewer: EnvelopeViewer): string =>
	e.builtIn && e.cadence === "weekly" && viewer !== "admin" ? WEEKLY_NOT_FOR_YOU : "";

/**
 * The amount in force on `day` for this envelope, as the page knows it: what it holds this week, or the change waiting for a
 * later week once that week has started. Only the next change is known to the page, which is all a form may start from.
 */
function amountOn(e: EnvelopeRecord, day: IsoDate, thisWeekStart: IsoDate): number | null {
	if (e.later !== undefined && compareDates(e.later.from, day) <= 0 && compareDates(day, thisWeekStart) > 0) {
		return e.later.cents;
	}
	return e.amountCents;
}

/** The form as it opens: this week's amount, starting this week. */
export const blankWeeklyAmountForm = (e: EnvelopeRecord): WeeklyAmountInput => ({
	amountText: e.amountCents === null ? "" : amountText(e.amountCents),
	start: "this-week",
});

/** What the envelope holds this week, in words ("It holds $225.00 a week now."). */
export const weeklyNowWords = (e: EnvelopeRecord): string =>
	e.amountCents === null ? "No amount is set." : `It holds ${formatMoney(e.amountCents)} a week now.`;

/** A change waiting for a later week, in words ("From Dec 29, 2026 it is $250.00 a week."); empty when none is waiting. */
export const weeklyLaterWords = (e: EnvelopeRecord): string =>
	e.later === undefined
		? ""
		: `From ${envelopeDay(e.later.from)} it is ${formatMoney(e.later.cents)} a week.`;

/** What a saved change says: whether it holds this week or waits for a later one. */
export function weeklyAmountSavedWords(name: string, cents: number, from: IsoDate, today: IsoDate): string {
	return compareDates(from, today) <= 0
		? `${name} is now ${formatMoney(cents)} a week, from ${envelopeDay(from)}.`
		: `${name} will be ${formatMoney(cents)} a week from ${envelopeDay(from)}.`;
}

/**
 * Checks the form before anything is sent: an amount in dollars and cents from $0.00 to $100,000.00 that is not what the week
 * already holds, and a week to start in. A good form comes back as the request, the day it starts and any heads-up. The Worker
 * runs this again on its own rows.
 */
export function weeklyAmountCheck(
	facts: { readonly today: IsoDate; readonly current: EnvelopeRecord },
	input: WeeklyAmountInput,
): WeeklyAmountCheck {
	const errors: Partial<Record<WeeklyAmountField, string>> = {};
	const { today, current } = facts;
	const thisWeek = envelopeWeek(today).start;

	const amount = parseAmountText(input.amountText);
	let cents = 0;
	if ("problem" in amount) errors.amount = amount.problem;
	else if (amount.cents > WEEKLY_MAX_CENTS) {
		errors.amount = `Keep the amount to ${formatMoney(WEEKLY_MAX_CENTS)} or less.`;
	} else cents = amount.cents;

	if (!isStart(input.start)) errors.start = "Pick this week or next week.";
	else if (
		errors.amount === undefined &&
		cents === amountOn(current, weeklyStartDay(today, input.start), thisWeek)
	) {
		errors.amount =
			input.start === "this-week"
				? "That is already this week's amount. Enter a different amount."
				: "That is already the amount for next week. Enter a different amount.";
	}

	const first = errors.amount === undefined ? (errors.start === undefined ? undefined : "start") : "amount";
	if (first !== undefined) return { ok: false, errors, first };
	if (!isStart(input.start)) throw new RangeError("a checked form lost its week");

	const warnings: string[] = [];
	if (input.start === "this-week" && cents < current.spentCents) {
		warnings.push(
			`${formatMoney(current.spentCents)} is already spent this week, which is more than this amount. It will show as over.`,
		);
	}
	return {
		ok: true,
		request: { cents, start: input.start },
		from: weeklyStartDay(today, input.start),
		warnings,
	};
}
