/**
 * Contributions read off a savings account's own bank lines (MR-590 and MR-591), so they needn't be typed. Pure: the lines, the days
 * the account has been watched and nothing else. A bank that sends no usable lines gives no figure, and the typed one is used.
 *
 * The words are deliberately narrow: a missed deposit only leaves the typed figure in place, while a market gain counted as a
 * deposit would inflate years of projections.
 */

import { addDays, daysBetween, parseIsoDate, type IsoDate } from "./dates.ts";
import { formatDay, formatMoney } from "./format.ts";
import { monthYearText } from "./retirement/math.ts";

/** One posted line of a savings account: its day, its signed cents and the bank's words for it. */
export interface DepositLine {
	readonly day: IsoDate;
	readonly cents: number;
	readonly text: string;
}

/** Whose money a deposit line says it is. */
export type DepositBy = "own" | "employer" | "unsaid";

/** How many full months the usual month is worked from, at most. */
export const DEPOSIT_MONTHS = 3;
/** Deposits on fewer different days than this say nothing about a usual month. */
export const DEPOSIT_MIN_DAYS = 2;
/** An account whose lines haven't been read for more than this many days gives no usual month. */
export const DEPOSIT_STALE_DAYS = 35;
/** How many of an account's newest lines a page lists. */
export const DEPOSIT_LINES_SHOWN = 6;

// "Company" alone is often just the payer's name, so it only counts beside "match" or "contribution".
const EMPLOYER =
	/\b(?:employer|company (?:match(?:ing)?|contributions?)|match(?:ing)?|safe harbor|profit sharing)\b/i;
const OWN = /\b(?:employee|deferrals?|elective|pre-?tax|roth|salary)\b/i;
const MONEY_IN =
	/\b(?:contributions?|contrib|deferrals?|deposits?|payroll|employee|employer|match(?:ing)?|auto(?:matic)? invest(?:ment)?|profit sharing|safe harbor)\b/i;
/** Words that mean the money was not newly put in, whatever else the line says. */
const NOT_NEW =
	/\b(?:dividends?|div|interest|gains?|earnings?|reinvest\w*|roll[- ]?over|conversion|refund|revers\w*|correction|adjustment|fees?|exchange|distribution|withdrawal|loan|sweep)\b/i;

/** MR-590: whose deposit a line is, or undefined when it isn't new money put in. */
export function depositBy(line: Pick<DepositLine, "cents" | "text">): DepositBy | undefined {
	if (line.cents <= 0 || NOT_NEW.test(line.text) || !MONEY_IN.test(line.text)) return undefined;
	if (EMPLOYER.test(line.text)) return "employer";
	return OWN.test(line.text) ? "own" : "unsaid";
}

/** The days an account's lines have been seen without a gap, both included. */
export interface DepositCoverage {
	readonly since: IsoDate;
	readonly through: IsoDate;
}

/** The coverage after a pull that read `from` to `to`: a window that doesn't touch what is held starts the count again. */
export function depositCoverage(
	held: DepositCoverage | undefined,
	pull: { readonly from: IsoDate; readonly to: IsoDate },
): DepositCoverage {
	if (held === undefined || daysBetween(addDays(held.through, 1), pull.from) > 0)
		return { since: pull.from, through: pull.to };
	return {
		since: pull.from < held.since ? pull.from : held.since,
		through: pull.to > held.through ? pull.to : held.through,
	};
}

/** What goes in a usual month, and the months (`YYYY-MM`) it was worked from. */
export interface MonthlyDeposits {
	readonly cents: number;
	/** The person's own share; there only when every line says whose it is. */
	readonly ownCents?: number;
	readonly fromMonth: string;
	readonly toMonth: string;
}

/** What an account's lines say has gone in. */
export interface AccountDeposits {
	/** The first day `soFarCents` counts from. */
	readonly since: IsoDate;
	readonly soFarCents: number;
	/** There once a full month has been watched with deposits on two different days (MR-591). */
	readonly monthly?: MonthlyDeposits;
	/** Only when the lines are too old to say anything: the last day they were read. */
	readonly readThrough?: IsoDate;
}

/** Months counted from year 0, so they can be walked. */
const monthIndex = (day: IsoDate): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
const monthText = (index: number): string =>
	`${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;

/** The most a month may count for: twice the usual, the lower middle of the months with money. */
function monthCap(totals: readonly number[]): number {
	const some = totals.filter((total) => total > 0).sort((a, b) => a - b);
	return 2 * (some.at(Math.floor((some.length - 1) / 2)) ?? 0);
}

/** The average of the months, half a cent up. */
const average = (totals: readonly number[]): number =>
	Math.floor((2 * totals.reduce((sum, total) => sum + total, 0) + totals.length) / (2 * totals.length));

/** MR-591: what an account's lines say goes in, over the days it has been watched. */
export function accountDeposits(
	lines: readonly DepositLine[],
	coverage: DepositCoverage,
	today: IsoDate,
): AccountDeposits {
	const { since, through } = coverage;
	const running = monthIndex(through);
	const oldest = running - DEPOSIT_MONTHS;
	const first = parseIsoDate(`${monthText(oldest)}-01`);
	const from = since > first ? since : first;
	const deposits = lines.flatMap((line) => {
		const by = depositBy(line);
		return by === undefined || line.day < from || line.day > through ? [] : [{ ...line, by }];
	});
	const soFarCents = deposits.reduce((sum, line) => sum + line.cents, 0);
	const seen: AccountDeposits = { since: from, soFarCents };
	if (daysBetween(through, today) > DEPOSIT_STALE_DAYS) return { ...seen, readThrough: through };

	// A month is full when it was watched from its 1st and a later month has begun.
	const start = Math.max(oldest, monthIndex(since) + (since.endsWith("-01") ? 0 : 1));
	const months = Array.from({ length: Math.max(0, running - start) }, (_, i) => start + i);
	const counted = deposits.filter((line) => months.includes(monthIndex(line.day)));
	if (new Set(counted.map((line) => line.day)).size < DEPOSIT_MIN_DAYS) return seen;
	const totals = (of: typeof counted): number[] =>
		months.map((month) =>
			of.filter((line) => monthIndex(line.day) === month).reduce((sum, line) => sum + line.cents, 0),
		);
	const all = totals(counted);
	const cap = monthCap(all);
	// The own share is held to the same cap as the whole, so it can never come out above it.
	const own = totals(counted.filter((line) => line.by === "own"));
	const told = counted.every((line) => line.by !== "unsaid");
	return {
		...seen,
		monthly: {
			cents: average(all.map((total) => Math.min(total, cap))),
			...(told ? { ownCents: average(own.map((total) => Math.min(total, cap))) } : {}),
			fromMonth: monthText(start),
			toMonth: monthText(running - 1),
		},
	};
}

/** One of an account's newest bank lines, and whether it counts as a deposit (MR-590). */
export interface ListedDepositLine extends DepositLine {
	readonly counted: boolean;
}

/** The newest `count` lines, each marked. `lines` are newest first. */
export const listedLines = (lines: readonly DepositLine[], count: number): ListedDepositLine[] =>
	lines.slice(0, count).map((line) => ({ ...line, counted: depositBy(line) !== undefined }));

/** A listed line in words. */
export interface ListedDepositLineView {
	readonly dayText: string;
	readonly cents: number;
	readonly text: string;
	readonly counted: boolean;
}

const dayWithYear = (day: IsoDate): string => `${formatDay(day)}, ${day.slice(0, 4)}`;

export const listedLineViews = (lines: readonly ListedDepositLine[] | undefined): ListedDepositLineView[] =>
	(lines ?? []).map(({ day, cents, text, counted }) => ({ dayText: dayWithYear(day), cents, text, counted }));

/** What stands in when the bank's lines give no figure: a typed one, the one from pay, or nothing yet. */
export type DepositFallback = "typed" | "pay" | "none";

/**
 * Says where the monthly figure is from, or why the other one is still used; "" for an account whose lines were never read.
 * `fallback` is what the page has without the bank: a typed figure (an IRA, a 529), a workplace plan's pay, or neither.
 */
export function depositsText(deposits: AccountDeposits | undefined, fallback: DepositFallback): string {
	if (deposits === undefined) return "";
	const name = fallback === "pay" ? "figure from pay" : "typed figure";
	const kept = fallback === "none" ? "" : ` The ${name} is kept in case the bank stops showing deposits.`;
	const used = fallback === "none" ? "." : `, so the ${name} is used.`;
	const { monthly, since, soFarCents, readThrough } = deposits;
	if (readThrough !== undefined)
		return `The bank's lines haven't been read since ${dayWithYear(readThrough)}${used}`;
	if (monthly !== undefined) {
		const from = monthYearText(monthly.fromMonth);
		const months =
			monthly.fromMonth === monthly.toMonth ? from : `${from} to ${monthYearText(monthly.toMonth)}`;
		return `Worked out from the bank's deposits, ${months}.${kept}`;
	}
	return soFarCents === 0
		? `No deposits seen in the bank's lines since ${dayWithYear(since)}${used}`
		: `The bank has shown ${formatMoney(soFarCents)} in deposits since ${dayWithYear(since)}.${
				fallback === "none" ? "" : ` Until a full month has two deposit days, the ${name} is used.`
			}`;
}
