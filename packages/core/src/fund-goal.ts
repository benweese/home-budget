/**
 * A fund's goal (MR-320): an optional amount to reach and an optional day to reach it by. The view model words where the fund
 * stands against it: done, ahead, on track, behind by an amount, past its day, or no day yet. Pure: nothing here reads or writes
 * a database, and the Worker runs the same form check again on its own rows.
 *
 * A fund's balance is what it has left (`fundTally`): money tagged to the fund comes off it, and raising its starting amount puts
 * it up. The pace line is a straight line from nothing on the fund's first day to the goal's amount on the goal's day (the fund is
 * saved up, a little each day); a fund at or past that line is on track, above it ahead. When the fund also puts a known amount in each week (`weeklyCents`), where it will be
 * on the goal's day is read from that instead. Savings plans (MR-220) are their own thing and are not read here.
 */

import { daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import { formatMoney, parseAmountText } from "./format.ts";

/** The most a goal may be, in cents (the same ceiling as a fund's total). */
export const FUND_GOAL_MAX_CENTS = 100_000_000;
/** How far from the pace line still counts as on track, in cents: a dollar, so rounding never reads as behind. */
export const FUND_GOAL_SLACK_CENTS = 100;
/** The last day a goal may name (the API's own range for a day). */
export const FUND_GOAL_LAST_DAY = "2100-12-31";

/** What is stored for a goal: the amount to reach, and the day to reach it by (left out when there is none). */
export interface FundGoalTarget {
	readonly cents: number;
	readonly date?: IsoDate;
}

/** What the view model needs of one fund. */
export interface FundGoalFund {
	readonly name: string;
	/** What the fund has left now (negative when it is over). */
	readonly balanceCents: number;
	/** The fund's first day: when the pace line begins. */
	readonly startDay: IsoDate;
	/** The goal; none = no goal set. */
	readonly target?: FundGoalTarget | undefined;
	/** What the fund puts in each week, when that is known (a weekly or recurring deposit). Left out when it is not. */
	readonly weeklyCents?: number | undefined;
}

/** Where a fund stands against its goal (MR-320). */
export type FundGoalState = "none" | "done" | "no-date" | "passed" | "ahead" | "on-track" | "behind";

/** A fund's goal progress with its words. */
export interface FundGoalView {
	readonly state: FundGoalState;
	readonly targetCents: number;
	/** What is still to reach: 0 once the goal is reached. */
	readonly remainingCents: number;
	/** Days from today to the goal's day (0 on the day); none when there is no day or it has passed. */
	readonly daysLeft?: number;
	/** What to set aside each week to arrive on the day (all of it once a week or less is left); none unless the goal is open and dated. */
	readonly perWeekCents?: number;
	/** How far ahead or behind: the amount in cents for ahead, behind and passed (what is short); 0 otherwise. */
	readonly gapCents: number;
	/** The status without the fund's name: "$600.00 by Dec 20, you're $40.00 behind." Empty when there is no goal. */
	readonly short: string;
	/** The status with the name: "Christmas: $600.00 by Dec 20, you're $40.00 behind." Empty when there is no goal. */
	readonly line: string;
	/** What to do about it, in a sentence ("Set aside $25.00 a week to get there.", with the plan's pace when it is known). May be empty. */
	readonly pace: string;
	/** The status word a chip shows ("Ahead", "On track", "Behind", "Done", "Day passed", "No day set"); empty when there is no goal. */
	readonly label: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** '2026-12-20' → "Dec 20" (the year only when it isn't this one's). */
const dayShort = (day: IsoDate, today: IsoDate): string => {
	const month = MONTHS.at(Number(day.slice(5, 7)) - 1) ?? "";
	const base = `${month} ${String(Number(day.slice(8, 10)))}`;
	return day.slice(0, 4) === today.slice(0, 4) ? base : `${base}, ${day.slice(0, 4)}`;
};

const NONE: FundGoalView = {
	state: "none",
	targetCents: 0,
	remainingCents: 0,
	gapCents: 0,
	short: "",
	line: "",
	pace: "",
	label: "",
};

const weeks = (n: number): string => `${String(n)} ${n === 1 ? "week" : "weeks"}`;

/** Where a fund stands against its goal on `today`. A fund with no goal gives state "none" and no words. */
export function fundGoal(fund: FundGoalFund, today: IsoDate): FundGoalView {
	const target = fund.target;
	if (target === undefined) return NONE;
	const targetCents = target.cents;
	const remainingCents = Math.max(0, targetCents - fund.balanceCents);
	const money = formatMoney(targetCents);
	const make = (
		state: Exclude<FundGoalState, "none">,
		label: string,
		short: string,
		extra: Partial<Pick<FundGoalView, "daysLeft" | "perWeekCents" | "gapCents" | "pace">> = {},
	): FundGoalView => ({
		state,
		targetCents,
		remainingCents,
		gapCents: 0,
		pace: "",
		...extra,
		short,
		line: `${fund.name}: ${short}`,
		label,
	});

	if (remainingCents === 0) {
		const over = fund.balanceCents - targetCents;
		const text =
			over === 0
				? `Goal of ${money} reached.`
				: `Goal of ${money} reached, with ${formatMoney(over)} to spare.`;
		return make("done", "Done", text);
	}
	if (target.date === undefined) {
		return make(
			"no-date",
			"No day set",
			`${money} goal, ${formatMoney(remainingCents)} to go. Add a day to see if you're on track.`,
			{ gapCents: 0 },
		);
	}
	const day = dayShort(target.date, today);
	const left = daysBetween(today, target.date);
	if (left < 0) {
		return make(
			"passed",
			"Day passed",
			`${day} has passed and the fund is ${formatMoney(remainingCents)} short of ${money}.`,
			{ gapCents: remainingCents },
		);
	}

	// Set aside each week to arrive on the day: all of what is left once a week or less remains.
	const perWeekCents = left <= 7 ? remainingCents : Math.ceil((remainingCents * 7) / left);
	const weekly = fund.weeklyCents;
	let state: "ahead" | "on-track" | "behind";
	let gapCents: number;
	let pace: string;
	const need = `Set aside ${formatMoney(perWeekCents)} a week to get there${left > 7 ? ` (${weeks(Math.ceil(left / 7))} left)` : ""}.`;
	if (weekly !== undefined && weekly > 0) {
		// Where the fund lands on the day at its own weekly amount, against the goal.
		const landing = fund.balanceCents + Math.trunc((weekly * left) / 7);
		const diff = landing - targetCents;
		state = diff > FUND_GOAL_SLACK_CENTS ? "ahead" : diff >= -FUND_GOAL_SLACK_CENTS ? "on-track" : "behind";
		gapCents = state === "behind" ? -diff : state === "ahead" ? diff : 0;
		pace =
			state === "behind"
				? `At ${formatMoney(weekly)} a week it ends ${formatMoney(-diff)} short. ${need}`
				: `At ${formatMoney(weekly)} a week it gets there.`;
	} else {
		const total = daysBetween(fund.startDay, target.date);
		const elapsed = Math.min(Math.max(daysBetween(fund.startDay, today), 0), Math.max(total, 0));
		const expected = total <= 0 ? targetCents : Math.trunc((targetCents * elapsed) / total);
		const diff = fund.balanceCents - expected;
		state = diff > FUND_GOAL_SLACK_CENTS ? "ahead" : diff >= -FUND_GOAL_SLACK_CENTS ? "on-track" : "behind";
		gapCents = state === "behind" ? -diff : state === "ahead" ? diff : 0;
		pace = need;
	}
	const head = `${money} by ${day}`;
	if (state === "behind") {
		return make(state, "Behind", `${head}, you're ${formatMoney(gapCents)} behind.`, {
			daysLeft: left,
			perWeekCents,
			gapCents,
			pace,
		});
	}
	if (state === "ahead") {
		return make(state, "Ahead", `${head}, you're ${formatMoney(gapCents)} ahead.`, {
			daysLeft: left,
			perWeekCents,
			gapCents,
			pace,
		});
	}
	return make(state, "On track", `${head}, you're on track.`, { daysLeft: left, perWeekCents, pace });
}

// ---------------------------------------------------------------------------------------------------------------
// The form: an amount and a day
// ---------------------------------------------------------------------------------------------------------------

/** A field of the goal form. */
export type FundGoalField = "target" | "date";

/** What is typed: the amount to reach ("" = none) and the day ("" = none). Both blank clears the goal. */
export interface FundGoalInput {
	readonly targetText: string;
	readonly dateText: string;
}

/** What the check knows besides the form. */
export interface FundGoalFacts {
	readonly today: IsoDate;
}

/** The write: the goal as checked, or null to clear it. */
export interface FundGoalRequest {
	readonly goal: FundGoalTarget | null;
}

/** A goal ready to send, or what to fix. */
export type FundGoalCheck =
	| { readonly ok: true; readonly request: FundGoalRequest }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<FundGoalField, string>>>;
			/** The first field to fix, in the order the form shows them. */
			readonly first: FundGoalField;
	  };

/** A goal's amount as the field's own text ("600.00"), or "" for none. */
export const fundGoalText = (target: FundGoalTarget | undefined): string =>
	target === undefined
		? ""
		: `${String(Math.trunc(target.cents / 100))}.${String(target.cents % 100).padStart(2, "0")}`;

/**
 * Checks the goal form before anything is sent. Both fields blank clears the goal. An amount is more than $0 in whole cents
 * (and at most {@link FUND_GOAL_MAX_CENTS}); a day is optional, real, today or later, and no later than {@link FUND_GOAL_LAST_DAY}.
 * A day with no amount is refused. An amount below what the fund already has is fine: the goal reads as reached. Each mistake
 * is on its own field.
 */
export function fundGoalCheck(facts: FundGoalFacts, input: FundGoalInput): FundGoalCheck {
	const errors: Partial<Record<FundGoalField, string>> = {};
	const amountText = input.targetText.trim();
	const dateText = input.dateText.trim();
	let cents = 0;
	if (amountText === "") {
		if (dateText !== "") errors.target = "Type the amount to reach, or clear the day.";
	} else {
		const amount = parseAmountText(amountText);
		if ("problem" in amount) errors.target = amount.problem;
		else if (amount.cents <= 0) errors.target = "Enter an amount more than $0.";
		else if (amount.cents > FUND_GOAL_MAX_CENTS) {
			errors.target = `Keep it to ${formatMoney(FUND_GOAL_MAX_CENTS)} or less.`;
		} else cents = amount.cents;
	}

	let date: IsoDate | undefined;
	if (dateText !== "") {
		if (!isIsoDate(dateText)) errors.date = "Pick a real day.";
		else if (dateText < facts.today) errors.date = "Pick today or a later day.";
		else if (dateText > FUND_GOAL_LAST_DAY) errors.date = "Pick a day before 2101.";
		else date = dateText;
	}

	if (errors.target !== undefined) return { ok: false, errors, first: "target" };
	if (errors.date !== undefined) return { ok: false, errors, first: "date" };
	if (amountText === "") return { ok: true, request: { goal: null } };
	return { ok: true, request: { goal: date === undefined ? { cents } : { cents, date } } };
}

/** What a saved goal says it did, in words. */
export function fundGoalDone(request: FundGoalRequest): string {
	if (request.goal === null) return "The goal is cleared.";
	const by = request.goal.date === undefined ? "" : ` by ${request.goal.date}`;
	return `The goal is ${formatMoney(request.goal.cents)}${by}.`;
}
