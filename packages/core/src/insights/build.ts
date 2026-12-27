/**
 * Insights (MR-230): where the money is going, as a view model. `buildInsights(input, options)` turns the household's entries,
 * envelopes, aliases and Money movements into the months, this month against last month (the same number of days from the
 * 1st, so the 10th is never set against a whole month), spending by envelope and by store, the top stores, a trend per
 * envelope, and a few plain sentences. Pure and read-only: all money is whole cents, every sentence is built here from facts,
 * and nothing is asked of a model.
 */

import { compareDates, dateInZone, type IsoDate } from "../dates.ts";
import type { TagTotalsView } from "../tag-totals.ts";
import { tagTotalsView } from "../tag-totals.ts";
import { textWithLineNote } from "../line-note.ts";
import { highlightsOf } from "./highlights.ts";
import { spendLines, type EnvelopeLabel, type SpendLine, type StoreLabel } from "./lines.ts";
import {
	addMonths,
	dayOfMonth,
	daysInMonth,
	monthBefore,
	insightMonthLabel,
	monthName,
	monthOf,
	monthShort,
	monthStart,
	type MonthKey,
} from "./months.ts";
import {
	INSIGHTS_DEFAULT_MONTHS,
	INSIGHTS_MAX_MONTHS,
	INSIGHTS_MIN_MONTHS,
	INSIGHTS_STORE_ROWS,
	INSIGHTS_TOP_MONTHS,
	INSIGHTS_TOP_STORES,
	type CompareGap,
	type EnvelopeRow,
	type InsightsCompare,
	type InsightsHistory,
	type InsightsInput,
	type InsightsMonth,
	type InsightsOptions,
	type InsightsView,
	type StoreRank,
	type StoreRow,
	type TopStores,
	type TrendRow,
} from "./types.ts";
import { changePercentOf, changeText, compareText, wholePercent } from "./words.ts";

/** The number of months asked for, kept between the fewest and the most (a bad number is the default). */
export function insightsMonthCount(asked: number | undefined): number {
	if (asked === undefined || !Number.isFinite(asked)) return INSIGHTS_DEFAULT_MONTHS;
	return Math.min(INSIGHTS_MAX_MONTHS, Math.max(INSIGHTS_MIN_MONTHS, Math.trunc(asked)));
}

const sum = (lines: readonly SpendLine[]): number => lines.reduce((total, line) => total + line.cents, 0);
const distinct = (lines: readonly SpendLine[]): number => new Set(lines.map((line) => line.entryId)).size;

/** Lines grouped by a key, in the order the keys first appear. */
function group(lines: readonly SpendLine[], key: (line: SpendLine) => string): Map<string, SpendLine[]> {
	const groups = new Map<string, SpendLine[]>();
	for (const line of lines) {
		const bucket = groups.get(key(line));
		if (bucket === undefined) groups.set(key(line), [line]);
		else bucket.push(line);
	}
	return groups;
}

const earliest = (dates: readonly IsoDate[]): IsoDate | undefined =>
	dates.reduce<IsoDate | undefined>(
		(first, d) => (first === undefined || compareDates(d, first) < 0 ? d : first),
		undefined,
	);

/** "Dec 1 to 3" or "Dec 1". */
const rangeOf = (month: MonthKey, days: number): string =>
	days <= 1 ? `${monthShort(month)} 1` : `${monthShort(month)} 1 to ${String(days)}`;

/** "October, November and December". */
function monthNames(months: readonly MonthKey[]): string {
	const names = months.map(monthName);
	if (names.length <= 1) return names.join("");
	return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

const byBiggest =
	<T extends { readonly thisCents: number; readonly lastCents: number; readonly name: string }>() =>
	(a: T, b: T): number =>
		b.thisCents - a.thisCents || b.lastCents - a.lastCents || compareText(a.name, b.name);

/** Builds the Insights page's numbers and sentences for one viewer's data (MR-230). */
export function buildInsights(input: InsightsInput, options: InsightsOptions): InsightsView {
	const today = dateInZone(options.now, input.timeZone);
	const asked = insightsMonthCount(options.months);
	const current = monthOf(today);
	const lastMonth = addMonths(current, -1);

	const start = input.historyStart ?? earliest(input.entries.map((entry) => entry.date));
	const startMonth = start === undefined ? current : monthOf(start);
	const wanted = Array.from({ length: asked }, (_, i) => addMonths(current, i - (asked - 1)));
	const kept = wanted.filter((month) => !monthBefore(month, startMonth));
	const keptSet = new Set(kept);

	const all = spendLines(input, today);
	const lines = all.lines.filter((line) => keptSet.has(line.month));
	const byMonth = group(lines, (line) => line.month);

	// The months.
	const dayCount = dayOfMonth(today);
	const months: InsightsMonth[] = kept.map((month) => {
		const here = byMonth.get(month) ?? [];
		const isCurrent = month === current;
		return {
			month,
			label: insightMonthLabel(month),
			short: monthShort(month),
			totalCents: sum(here),
			count: distinct(here),
			current: isCurrent,
			days: isCurrent ? dayCount : daysInMonth(month),
			coverage:
				start !== undefined && month === startMonth && compareDates(start, monthStart(month)) > 0
					? "from-mid-month"
					: "full",
		};
	});

	const history: InsightsHistory = {
		state: lines.length === 0 ? "empty" : kept.length <= 1 ? "one-month" : "ok",
		...(start === undefined ? {} : { firstDay: start }),
		monthCount: kept.length,
	};

	// This month against last month, like for like.
	const lastDayCount = Math.min(dayCount, daysInMonth(lastMonth));
	const thisLines = byMonth.get(current) ?? [];
	const lastMonthRow = months.find((m) => m.month === lastMonth);
	const gap: CompareGap | undefined =
		lastMonthRow === undefined
			? "no-history"
			: lastMonthRow.coverage === "full"
				? undefined
				: "last-month-partial";
	const available = gap === undefined;
	const lastFullLines = available ? (byMonth.get(lastMonth) ?? []) : [];
	const lastLikeLines = lastFullLines.filter((line) => dayOfMonth(line.day) <= lastDayCount);
	const thisCents = sum(thisLines);
	const lastLikeForLikeCents = sum(lastLikeLines);
	const compare: InsightsCompare = {
		available,
		...(gap === undefined ? {} : { gap }),
		thisMonth: current,
		lastMonth,
		thisLabel: insightMonthLabel(current),
		lastLabel: insightMonthLabel(lastMonth),
		dayCount,
		lastDayCount,
		thisCents,
		lastLikeForLikeCents,
		lastFullCents: sum(lastFullLines),
		changeCents: available ? thisCents - lastLikeForLikeCents : 0,
		changePercent: available ? changePercentOf(thisCents - lastLikeForLikeCents, lastLikeForLikeCents) : null,
		rangeText: `${rangeOf(current, dayCount)}, against ${rangeOf(lastMonth, lastDayCount)}`,
	};

	// By envelope and by store, this month against last.
	const thisByEnvelope = group(thisLines, (line) => line.envelopeId);
	const lastLikeByEnvelope = group(lastLikeLines, (line) => line.envelopeId);
	const lastFullByEnvelope = group(lastFullLines, (line) => line.envelopeId);
	const envelopeIds = [...new Set([...thisByEnvelope.keys(), ...lastLikeByEnvelope.keys()])];
	const byEnvelope: EnvelopeRow[] = envelopeIds
		.map((id): EnvelopeRow => {
			const label: EnvelopeLabel = all.envelopes.get(id) ?? { name: id, hidden: false, kind: "none" };
			const here = sum(thisByEnvelope.get(id) ?? []);
			const last = sum(lastLikeByEnvelope.get(id) ?? []);
			return {
				id,
				name: label.name,
				hidden: label.hidden,
				kind: label.kind,
				thisCents: here,
				lastCents: last,
				lastFullCents: sum(lastFullByEnvelope.get(id) ?? []),
				changeCents: available ? here - last : 0,
				changePercent: available ? changePercentOf(here - last, last) : null,
				changeText: available ? changeText(here, last) : "",
				sharePercent: wholePercent(here, thisCents),
			};
		})
		.sort(byBiggest<EnvelopeRow>());

	const thisByStore = group(thisLines, (line) => line.storeKey);
	const lastLikeByStore = group(lastLikeLines, (line) => line.storeKey);
	const lastFullByStore = group(lastFullLines, (line) => line.storeKey);
	const storeKeys = [...new Set([...thisByStore.keys(), ...lastLikeByStore.keys()])];
	const everyStore: StoreRow[] = storeKeys
		.map((key): StoreRow => {
			const label: StoreLabel = all.stores.get(key) ?? { name: key, hidden: false };
			const mine = thisByStore.get(key) ?? [];
			const here = sum(mine);
			const last = sum(lastLikeByStore.get(key) ?? []);
			return {
				key,
				name: label.name,
				hidden: label.hidden,
				thisCents: here,
				lastCents: last,
				lastFullCents: sum(lastFullByStore.get(key) ?? []),
				changeCents: available ? here - last : 0,
				changePercent: available ? changePercentOf(here - last, last) : null,
				changeText: available ? changeText(here, last) : "",
				count: distinct(mine),
				sharePercent: wholePercent(here, thisCents),
			};
		})
		.sort(byBiggest<StoreRow>());
	const byStore = everyStore.slice(0, INSIGHTS_STORE_ROWS);
	const rest = everyStore.slice(INSIGHTS_STORE_ROWS);

	// Top stores: this month, and the last three months added up. A purchase the viewer may not read is never named.
	const recent = kept.slice(-INSIGHTS_TOP_MONTHS);
	const recentLines = lines.filter((line) => recent.includes(line.month));
	const topStores: TopStores = {
		thisMonth: ranked(thisLines, all.stores, thisCents),
		lastThreeMonths: ranked(recentLines, all.stores, sum(recentLines)),
		threeMonthsText: monthNames(recent),
		privateThisCents: hiddenTotal(thisLines, all.stores),
		privateLastThreeCents: hiddenTotal(recentLines, all.stores),
	};

	// Each envelope across the months.
	const byEnvelopeAll = group(lines, (line) => line.envelopeId);
	const trend: TrendRow[] = [...byEnvelopeAll.entries()]
		.map(([id, mine]): TrendRow => {
			const label: EnvelopeLabel = all.envelopes.get(id) ?? { name: id, hidden: false, kind: "none" };
			return {
				id,
				name: label.name,
				hidden: label.hidden,
				kind: label.kind,
				cents: kept.map((month) => sum(mine.filter((line) => line.month === month))),
				totalCents: sum(mine),
			};
		})
		.sort((a, b) => b.totalCents - a.totalCents || compareText(a.name, b.name));

	const view: Omit<InsightsView, "highlights"> = {
		today,
		timeZone: input.timeZone,
		history,
		months,
		compare,
		byEnvelope,
		byStore,
		...(rest.length === 0
			? {}
			: {
					otherStores: {
						count: rest.length,
						thisCents: rest.reduce((total, row) => total + row.thisCents, 0),
						lastCents: rest.reduce((total, row) => total + row.lastCents, 0),
					},
				}),
		topStores,
		trend,
	};
	return {
		...view,
		...(input.tags === undefined ? {} : { tagTotals: tagTotalsOf(input, today, current) }),
		highlights: highlightsOf({
			view,
			asked,
			storeShifts: (envelopeId) => storeShifts(thisLines, lastLikeLines, envelopeId, all.stores),
		}),
	};
}

/** What `lines` hold at stores the viewer may not read. */
const hiddenTotal = (lines: readonly SpendLine[], stores: ReadonlyMap<string, StoreLabel>): number =>
	sum(lines.filter((line) => stores.get(line.storeKey)?.hidden === true));

/** The top few stores by what `lines` hold, never naming one the viewer may not read. */
function ranked(
	lines: readonly SpendLine[],
	stores: ReadonlyMap<string, StoreLabel>,
	total: number,
): StoreRank[] {
	return [...group(lines, (line) => line.storeKey).entries()]
		.flatMap(([key, mine]): StoreRank[] => {
			const label = stores.get(key);
			if (label === undefined || label.hidden) return [];
			const cents = sum(mine);
			return [
				{ key, name: label.name, cents, count: distinct(mine), sharePercent: wholePercent(cents, total) },
			];
		})
		.sort((a, b) => b.cents - a.cents || compareText(a.name, b.name))
		.slice(0, INSIGHTS_TOP_STORES);
}

/** How each store's share of one envelope moved: this month minus last month's matching days. */
function storeShifts(
	thisLines: readonly SpendLine[],
	lastLines: readonly SpendLine[],
	envelopeId: string,
	stores: ReadonlyMap<string, StoreLabel>,
): { readonly name: string; readonly hidden: boolean; readonly deltaCents: number }[] {
	const delta = new Map<string, number>();
	for (const line of thisLines) {
		if (line.envelopeId === envelopeId)
			delta.set(line.storeKey, (delta.get(line.storeKey) ?? 0) + line.cents);
	}
	for (const line of lastLines) {
		if (line.envelopeId === envelopeId)
			delta.set(line.storeKey, (delta.get(line.storeKey) ?? 0) - line.cents);
	}
	return [...delta.entries()]
		.map(([key, deltaCents]) => ({
			name: stores.get(key)?.name ?? key,
			hidden: stores.get(key)?.hidden ?? false,
			deltaCents,
		}))
		.sort((a, b) => b.deltaCents - a.deltaCents || compareText(a.name, b.name));
}

/** This month so far by defined tag (MR-276): money movements are not spending, and a line the viewer may not read is counted as Private. */
function tagTotalsOf(input: InsightsInput, today: IsoDate, current: MonthKey): TagTotalsView {
	const tags = input.tags ?? { defined: [], words: [], hiddenEntryIds: [] };
	const moved = new Set(input.entryFacts.filter((f) => f.movement === true).map((f) => f.entryId));
	const hidden = new Set(tags.hiddenEntryIds);
	const userNotes = new Map(input.entryFacts.map((f) => [f.entryId, f.userNote]));
	return tagTotalsView(
		input.entries
			.filter((entry) => !moved.has(entry.id))
			.map((entry) => ({
				date: entry.date,
				amountCents: entry.amountCents,
				// A person's own note keeps its tags counted (MR-270).
				note: textWithLineNote(entry.note, userNotes.get(entry.id)),
				hidden: hidden.has(entry.id),
			})),
		tags.defined,
		tags.words,
		{ from: monthStart(current), to: today },
		`${insightMonthLabel(current)}, so far`,
		tags.quiet,
	);
}
