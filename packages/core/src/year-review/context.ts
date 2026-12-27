/** What every section and insight reads: the spending lines of the period, who they belong to and how much history there is. */

import { compareDates, dateInZone, type IsoDate } from "../dates.ts";
import { spendLines, type SpendLine, type SpendLines } from "../insights/lines.ts";
import type { YearHistory, YearPeriod, YearReviewInput, YearReviewOptions } from "./types.ts";
import { yearHistory, yearPeriod } from "./period.ts";

/** What every section and insight of the review reads, worked out once. */
export interface YearContext {
	readonly input: YearReviewInput;
	readonly today: IsoDate;
	readonly period: YearPeriod;
	readonly history: YearHistory;
	/** The first and last day the figures cover (undefined when the history is empty). */
	readonly from: IsoDate | undefined;
	readonly to: IsoDate;
	/** Every spending line up to today, whatever the period (the runway looks back across it). */
	readonly all: SpendLines;
	/** The spending lines inside the period and the history, fund spending left out (it has its own section). */
	readonly lines: readonly SpendLine[];
	/** What each purchase cost in all (its lines added up). */
	readonly entryCents: ReadonlyMap<string, number>;
}

const earliest = (dates: readonly IsoDate[]): IsoDate | undefined =>
	dates.reduce<IsoDate | undefined>(
		(first, d) => (first === undefined || compareDates(d, first) < 0 ? d : first),
		undefined,
	);

/** Whether `day` is within `from` to `to`, both included; false when there is no `from`. */
export const inRange = (day: IsoDate, from: IsoDate | undefined, to: IsoDate): boolean =>
	from !== undefined && compareDates(from, day) <= 0 && compareDates(day, to) <= 0;

/** Resolves the period and history and picks the spending lines that count. */
export function yearContext(input: YearReviewInput, options: YearReviewOptions): YearContext {
	const today = dateInZone(options.now, input.timeZone);
	const period = yearPeriod(today, options.year);
	const firstDay = input.historyStart ?? earliest(input.entries.map((entry) => entry.date));
	const from =
		firstDay === undefined ? undefined : compareDates(firstDay, period.start) > 0 ? firstDay : period.start;
	const all = spendLines(input, today);
	// A fund is paid for by money put aside or given to the household, so its spending is not what the household spent (MR-291):
	// it is told in the funds section instead. The runway still reads `all`, since the money did leave checking.
	const fundIds = new Set(input.envelopes.filter((e) => e.kind === "fund").map((e) => e.id));
	const lines = all.lines.filter(
		(line) => inRange(line.day, from, period.end) && !fundIds.has(line.envelopeId),
	);
	const hasData = lines.length > 0 || input.entries.some((entry) => inRange(entry.date, from, period.end));
	const history = yearHistory(period, firstDay, hasData);
	const entryCents = new Map<string, number>();
	for (const line of all.lines)
		entryCents.set(line.entryId, (entryCents.get(line.entryId) ?? 0) + line.cents);
	return {
		input,
		today,
		period,
		history,
		from: history.state === "empty" ? undefined : from,
		to: period.end,
		all,
		lines: history.state === "empty" ? [] : lines,
		entryCents,
	};
}

/** Total of some spending lines. */
export const sumCents = (lines: readonly SpendLine[]): number => lines.reduce((t, l) => t + l.cents, 0);
/** How many purchases the lines come from (a split counts once). */
export const distinctEntries = (lines: readonly SpendLine[]): number =>
	new Set(lines.map((l) => l.entryId)).size;

/** Whole cents `numerator / denominator`, rounded half up, for positive integers. */
export const roundDiv = (numerator: number, denominator: number): number =>
	Math.floor((2 * numerator + denominator) / (2 * denominator));
