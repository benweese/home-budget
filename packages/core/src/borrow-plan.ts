/**
 * Plan a borrow (MR-285): what taking money out of the mortgage pot would do, worked out BEFORE anything is written. Pure: the
 * forecast's own input comes in, the household's forecast is built twice (as it is, and with the borrow planned on its day),
 * and the difference is the answer. Nothing is stored and nothing is written; the Worker writes the planned Mortgage borrow
 * entry only when an admin presses the commit button, and it runs this same check again on its own rows first.
 *
 * Because the forecast is the one that makes the "Mortgage to trust" transfers (MR-181), the refill per remaining paycheck is
 * never a second copy of that rule: it is the transfers before and after.
 */

import { addDays, compareDates, daysBetween, isIsoDate, parseIsoDate, type IsoDate } from "./dates.ts";
import {
	FORECAST_DAYS,
	buildForecast,
	type Forecast,
	type ForecastEntry,
	type ForecastInput,
} from "./forecast.ts";
import { formatDay, formatMoney, parseAmountText } from "./format.ts";
import { isInLockWindow, lockWindow, mortgagePot } from "./mortgage.ts";
import { MORTGAGE_TRANSFER_ID, monthlyMortgageForMonth } from "./mortgage-split.ts";
import { spendHorizon } from "./spend.ts";

/** The most a borrow may be (integer cents, $1,000,000.00): far above any pot, and well inside a safe integer. */
export const BORROW_MAX_CENTS = 100_000_000;

/** The note a planned borrow carries (the Money movements table reads it as a mortgage borrow). */
export const BORROW_NOTE = "Mortgage borrow";

/** A borrow being planned (MR-285): the day, and how many cents to take out of the mortgage pot. */
export interface BorrowRequest {
	readonly date: IsoDate;
	readonly cents: number;
}

/** Whether a borrow can go ahead: fine, needs the warning acknowledged, or not allowed. */
export type BorrowStatus = "ok" | "warn" | "blocked";

/** One thing to tell the person about a borrow, and how serious it is. */
export interface BorrowIssue {
	readonly code: "amount" | "date" | "pot-too-small" | "locked" | "not-refilled" | "lock-note";
	readonly severity: "block" | "warn" | "note";
	readonly text: string;
}

/** One "Mortgage to trust" transfer the borrow changes. */
export interface BorrowRefill {
	readonly date: IsoDate;
	readonly beforeCents: number;
	readonly afterCents: number;
	/** What the borrow adds to this transfer. */
	readonly extraCents: number;
}

/** What a borrow would do (MR-285), worked out before anything is written. */
export interface BorrowPlan {
	readonly request: BorrowRequest;
	readonly status: BorrowStatus;
	readonly issues: readonly BorrowIssue[];
	/** The pot today. */
	readonly potNowCents: number;
	/** The pot on the borrow's day, without the borrow and with it (it can go below zero: that is a block). */
	readonly potBeforeCents: number;
	readonly potAfterCents: number;
	/** The transfers in the borrow's month that grow, earliest first. */
	readonly refills: readonly BorrowRefill[];
	readonly refillTotalCents: number;
	/** What the borrow leaves unfilled at the end of its month (nothing refills it). */
	readonly shortCents: number;
	readonly locked: boolean;
	/** The last day of the lock window the day is in, when it is locked and the window says. */
	readonly lockedUntil?: IsoDate;
	/** The most "Can I spend" would say yes to today, before and after the borrow (the lowest balance to the horizon less the cushion). */
	readonly spendRoomBeforeCents: number;
	readonly spendRoomAfterCents: number;
}

const monthOf = (date: IsoDate): string => date.slice(0, 7);
const monthEnd = (date: IsoDate): IsoDate => {
	const first = parseIsoDate(`${monthOf(date)}-01`);
	return addDays(parseIsoDate(`${monthOf(addDays(first, 31))}-01`), -1);
};

/** The last day a borrow can be planned for: the end of the latest month the forecast covers whole (its refills are all in it). */
export function latestBorrowDate(today: IsoDate): IsoDate {
	const last = addDays(today, FORECAST_DAYS - 1);
	const lastMonthEnd = monthEnd(last);
	return compareDates(lastMonthEnd, last) === 0
		? last
		: monthEnd(addDays(parseIsoDate(`${monthOf(last)}-01`), -1));
}

/** The planned entry a commit writes: money in on the day, read as a mortgage borrow. */
export function borrowEntryOf(request: BorrowRequest, id = "planned-borrow"): ForecastEntry {
	return {
		id,
		date: request.date,
		amountCents: request.cents,
		status: "planned",
		note: BORROW_NOTE,
		parts: [],
		mortgage: "borrow",
	};
}

type Ledger = Omit<ForecastInput, "today">;

const transfersOf = (forecast: Forecast, month: string): Map<IsoDate, number> => {
	const out = new Map<IsoDate, number>();
	for (const day of forecast.days) {
		for (const line of day.lines) {
			if (
				line.kind === "recurring" &&
				line.itemId === MORTGAGE_TRANSFER_ID &&
				monthOf(line.scheduled) === month
			) {
				out.set(day.date, (out.get(day.date) ?? 0) - line.amountCents);
			}
		}
	}
	return out;
};

function spendRoom(forecast: Forecast, today: IsoDate, cushionCents: number): number {
	const horizon = spendHorizon(today);
	const lows = forecast.balances.filter((b) => daysBetween(b.date, horizon) >= 0).map((b) => b.cents);
	const lowest = lows.length === 0 ? 0 : Math.min(...lows);
	return Math.max(0, lowest - cushionCents);
}

/**
 * What a borrow of `request.cents` on `request.date` does. A bad amount or day is a block with the household's numbers
 * unchanged. Blocks: the pot would go below $0 that day; the day is in the lock window and nothing fills the money back by
 * the month's end. Warns: nothing (or not all of it) is filled back by the month's end. A note: the day is in the lock
 * window but the paychecks still to come fill it back.
 */
export function planBorrow(
	ledger: Ledger,
	today: IsoDate,
	cushionCents: number,
	request: BorrowRequest,
): BorrowPlan {
	const before = buildForecast({ ...ledger, today });
	const potNow = mortgagePot(before.mortgage.entries, today, before.mortgage.shifts);
	const room = spendRoom(before, today, cushionCents);
	const unchanged = (issue: BorrowIssue): BorrowPlan => ({
		request,
		status: "blocked",
		issues: [issue],
		potNowCents: potNow,
		potBeforeCents: potNow,
		potAfterCents: potNow,
		refills: [],
		refillTotalCents: 0,
		shortCents: 0,
		locked: false,
		spendRoomBeforeCents: room,
		spendRoomAfterCents: room,
	});
	if (!Number.isSafeInteger(request.cents) || request.cents <= 0 || request.cents > BORROW_MAX_CENTS) {
		return unchanged({ code: "amount", severity: "block", text: "Enter an amount more than $0." });
	}
	const latest = latestBorrowDate(today);
	if (compareDates(request.date, today) < 0 || compareDates(request.date, latest) > 0) {
		return unchanged({
			code: "date",
			severity: "block",
			text: `Pick a day from today to ${formatDay(latest)}.`,
		});
	}

	const after = buildForecast({
		...ledger,
		today,
		entries: [...ledger.entries, borrowEntryOf(request)],
	});
	const month = monthOf(request.date);
	const was = transfersOf(before, month);
	const now = transfersOf(after, month);
	const days = [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => daysBetween(b, a));
	const refills = days.flatMap((date) => {
		const beforeCents = was.get(date) ?? 0;
		const afterCents = now.get(date) ?? 0;
		return afterCents === beforeCents
			? []
			: [{ date, beforeCents, afterCents, extraCents: afterCents - beforeCents }];
	});
	const refillTotal = refills.reduce((sum, r) => sum + r.extraCents, 0);

	const potBefore = mortgagePot(before.mortgage.entries, request.date, before.mortgage.shifts);
	const potAfter = mortgagePot(after.mortgage.entries, request.date, after.mortgage.shifts);
	const monthly = monthlyMortgageForMonth(ledger.mortgageMonthly ?? [], request.date, today);
	let short = request.cents;
	if (monthly !== undefined) {
		const end = monthEnd(request.date);
		const unfilled = (f: Forecast): number =>
			Math.max(0, monthly - mortgagePot(f.mortgage.entries, end, f.mortgage.shifts));
		short = Math.max(0, unfilled(after) - unfilled(before));
	}
	const lock = lockWindow(request.date, after.mortgage.paydays);
	const locked = isInLockWindow(request.date, after.mortgage.paydays);

	const issues: BorrowIssue[] = [];
	if (potAfter < 0) {
		issues.push({
			code: "pot-too-small",
			severity: "block",
			text: `The pot only has ${formatMoney(Math.max(0, potBefore))} on ${formatDay(request.date)}.`,
		});
	}
	if (short > 0 && locked) {
		issues.push({
			code: "locked",
			severity: "block",
			text: `${formatDay(request.date)} is in the lock window and no paycheck is left to put ${formatMoney(short)} back before the month ends.`,
		});
	} else if (short > 0) {
		issues.push({
			code: "not-refilled",
			severity: "warn",
			text:
				monthly === undefined
					? "The Escrow isn't set, so nothing puts this back."
					: `${formatMoney(short)} won't be put back before the month ends.`,
		});
	} else if (locked) {
		issues.push({
			code: "lock-note",
			severity: "note",
			text: `${formatDay(request.date)} is in the lock window${lock.to === undefined ? "" : ` (until ${formatDay(lock.to)})`}, and the paychecks still to come put it back.`,
		});
	}
	const status: BorrowStatus = issues.some((i) => i.severity === "block")
		? "blocked"
		: issues.some((i) => i.severity === "warn")
			? "warn"
			: "ok";
	return {
		request,
		status,
		issues,
		potNowCents: potNow,
		potBeforeCents: potBefore,
		potAfterCents: potAfter,
		refills,
		refillTotalCents: refillTotal,
		shortCents: short,
		locked,
		...(locked && lock.to !== undefined ? { lockedUntil: lock.to } : {}),
		spendRoomBeforeCents: room,
		spendRoomAfterCents: spendRoom(after, today, cushionCents),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The form

/** The borrow form's fields that can carry an error. */
export type BorrowField = "amount" | "date";

/** A checked borrow form, or the errors by field. */
export type BorrowFormCheck =
	| { readonly ok: true; readonly request: BorrowRequest }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<BorrowField, string>>>;
			readonly first: BorrowField;
	  };

/** What was typed: the amount as text, the day as `YYYY-MM-DD`. */
export function borrowFormCheck(
	today: IsoDate,
	input: { readonly amountText: string; readonly dateText: string },
): BorrowFormCheck {
	const errors: Partial<Record<BorrowField, string>> = {};
	const amount = parseAmountText(input.amountText);
	let cents = 0;
	if ("problem" in amount) errors.amount = amount.problem;
	else if (amount.cents <= 0) errors.amount = "Enter an amount more than $0.";
	else if (amount.cents > BORROW_MAX_CENTS) errors.amount = "That amount is too large.";
	else cents = amount.cents;
	const latest = latestBorrowDate(today);
	let date: IsoDate | undefined;
	if (!isIsoDate(input.dateText)) errors.date = "Pick a day.";
	else {
		date = parseIsoDate(input.dateText);
		if (compareDates(date, today) < 0 || compareDates(date, latest) > 0) {
			errors.date = `Pick a day from today to ${formatDay(latest)}.`;
		}
	}
	if (errors.amount !== undefined || errors.date !== undefined || date === undefined) {
		return { ok: false, errors, first: errors.amount === undefined ? "date" : "amount" };
	}
	return { ok: true, request: { date, cents } };
}

// ---------------------------------------------------------------------------------------------------------------
// Words

/** The one-line verdict the form and the answers lead with. */
export function borrowHeadline(plan: BorrowPlan): string {
	const what = `${formatMoney(plan.request.cents)} on ${formatDay(plan.request.date)}`;
	if (plan.status === "blocked") return `No: borrowing ${what} isn't allowed.`;
	if (plan.status === "warn") return `Careful: borrowing ${what} leaves the mortgage short.`;
	return `Yes: borrowing ${what} works.`;
}

/**
 * The read-only answer Bob and Discord give for "can I borrow 150": the verdict, the pot, the refill and what it does to
 * "Can I spend". Plain sentences, every figure from the plan.
 */
export function borrowAnswerText(plan: BorrowPlan): string {
	const lines = [borrowHeadline(plan)];
	for (const issue of plan.issues) lines.push(issue.text);
	if (plan.status !== "blocked") {
		lines.push(
			`The pot goes from ${formatMoney(plan.potBeforeCents)} to ${formatMoney(plan.potAfterCents)} on ${formatDay(plan.request.date)}.`,
		);
		if (plan.refills.length > 0) {
			lines.push(
				`Each paycheck still to come puts back: ${plan.refills
					.map((r) => `${formatMoney(r.extraCents)} more on ${formatDay(r.date)}`)
					.join(", ")}.`,
			);
		}
		lines.push(
			`Can I spend today: up to ${formatMoney(plan.spendRoomBeforeCents)} now, ${formatMoney(plan.spendRoomAfterCents)} after.`,
		);
	}
	lines.push("Nothing was saved.");
	return lines.join("\n");
}

/** One line of the form's preview: a term and the words that go with it. */
export interface BorrowRow {
	readonly term: string;
	readonly text: string;
}

/**
 * The preview the form shows, as term and text pairs (a screen reader reads each pair together): the pot, what each paycheck
 * still to come puts back, and what "Can I spend" says today. A blocked plan shows no numbers (there is nothing to preview).
 */
export function borrowRows(plan: BorrowPlan): BorrowRow[] {
	if (plan.status === "blocked") return [];
	const day = formatDay(plan.request.date);
	const rows: BorrowRow[] = [
		{ term: "Pot now", text: formatMoney(plan.potNowCents) },
		{
			term: `Pot on ${day}`,
			text: `${formatMoney(plan.potBeforeCents)} now, ${formatMoney(plan.potAfterCents)} after the borrow`,
		},
	];
	if (plan.refills.length === 0) rows.push({ term: "Put back", text: "Nothing: no paycheck puts it back" });
	for (const refill of plan.refills) {
		rows.push({
			term: `Paycheck ${formatDay(refill.date)}`,
			text: `${formatMoney(refill.extraCents)} more to the trust (${formatMoney(refill.beforeCents)} becomes ${formatMoney(refill.afterCents)})`,
		});
	}
	if (plan.shortCents > 0) rows.push({ term: "Not put back this month", text: formatMoney(plan.shortCents) });
	rows.push({
		term: "Lock window",
		text: plan.locked
			? plan.lockedUntil === undefined
				? "In it"
				: `In it, until ${formatDay(plan.lockedUntil)}`
			: "Not in it",
	});
	rows.push({
		term: "Can I spend today",
		text: `Up to ${formatMoney(plan.spendRoomBeforeCents)} now, ${formatMoney(plan.spendRoomAfterCents)} after`,
	});
	return rows;
}
