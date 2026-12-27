/**
 * The monthly recap (MR-410 to MR-416): `buildMonthlyRecap(input, options)` turns the household's entries into one calendar
 * month's spending (last month by default), set against the average of the months before it, with who spent it. Pure and
 * read-only: all money is whole cents, every sentence is built here from facts, and nothing is asked of a model. What counts
 * as spending is Insights' (`spendLines`, MR-230): money movements and money in never count.
 */

import { compareDates, dateInZone, type IsoDate } from "../dates.ts";
import { formatMoney } from "../format.ts";
import {
	addMonths,
	dayOfMonth,
	daysInMonth,
	insightMonthLabel,
	monthOf,
	monthStart,
	type MonthKey,
} from "../insights/months.ts";
import { spendLines, type EnvelopeLabel, type SpendLine, type StoreLabel } from "../insights/lines.ts";
import { NO_ENVELOPE_ROW_ID } from "../insights/types.ts";
import { changePercentOf, compareText, wholePercent } from "../insights/words.ts";
import { HOUSEHOLD } from "../owners.ts";
import {
	RECAP_AVERAGE_MONTHS,
	RECAP_CARD_LIMIT_TEXT,
	RECAP_CHOICE_MONTHS,
	RECAP_FLEX_NAME,
	RECAP_HOUSEHOLD_NAME,
	RECAP_MIN_AVERAGE_MONTHS,
	RECAP_TOP_STORES,
	RECAP_UNKNOWN_OWNER_NAME,
	type RecapChoice,
	type RecapCompare,
	type RecapEnvelopeRow,
	type RecapFlex,
	type RecapInput,
	type RecapOptions,
	type RecapOtherStores,
	type RecapOwnerRow,
	type RecapSentence,
	type RecapState,
	type RecapStoreRow,
	type RecapView,
} from "./types.ts";
import {
	averageLabelOf,
	averageOf,
	endSentence,
	RECAP_NOT_ENOUGH_TEXT,
	recapChangeText,
	sentence,
	spanText,
} from "./words.ts";

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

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

/** The month asked for, or last month when none is asked for, it is not a month, or it has not started (MR-410). */
export function recapMonthOf(asked: string | undefined, current: MonthKey): MonthKey {
	return asked !== undefined && MONTH_KEY.test(asked) && asked <= current ? asked : addMonths(current, -1);
}

const byBiggest =
	<T extends { readonly spentCents: number; readonly averageCents: number; readonly name: string }>() =>
	(a: T, b: T): number =>
		b.spentCents - a.spentCents || b.averageCents - a.averageCents || compareText(a.name, b.name);

/** Builds one month's recap against the months before it (MR-410). */
export function buildMonthlyRecap(input: RecapInput, options: RecapOptions): RecapView {
	const today = dateInZone(options.now, input.timeZone);
	const current = monthOf(today);
	const month = recapMonthOf(options.month, current);
	const isCurrent = month === current;
	// The days the figures cover: the whole month, or the days so far (the average then covers the same days of each month).
	const days = isCurrent ? dayOfMonth(today) : daysInMonth(month);

	const start = input.historyStart ?? earliest(input.entries.map((entry) => entry.date));
	const startMonth = start === undefined ? undefined : monthOf(start);
	const wholeHistory = (m: MonthKey): boolean =>
		start !== undefined &&
		startMonth !== undefined &&
		(m > startMonth || (m === startMonth && start === monthStart(m)));

	const owners = new Map(Object.entries(input.entryOwners));
	const ownerOf = (entryId: string): string => owners.get(entryId) ?? HOUSEHOLD;
	const people = new Map(input.people.map((p) => [p.id, p.name]));
	const nameOfOwner = (ownerId: string): string =>
		ownerId === HOUSEHOLD ? RECAP_HOUSEHOLD_NAME : (people.get(ownerId) ?? RECAP_UNKNOWN_OWNER_NAME);

	const all = spendLines(input, today);
	const scoped =
		options.ownerId === undefined
			? all.lines
			: all.lines.filter((line) => ownerOf(line.entryId) === options.ownerId);

	// The months the average is made of: the six before, those the history covers from their first day.
	const priorMonths = Array.from({ length: RECAP_AVERAGE_MONTHS }, (_, i) =>
		addMonths(month, i - RECAP_AVERAGE_MONTHS),
	).filter(wholeHistory);
	const priorSet = new Set(priorMonths);
	const n = priorMonths.length;
	const enough = n >= RECAP_MIN_AVERAGE_MONTHS;
	const averageLabel = averageLabelOf(n);

	const mine = scoped.filter((line) => line.month === month && dayOfMonth(line.day) <= days);
	const before = scoped.filter((line) => priorSet.has(line.month) && dayOfMonth(line.day) <= days);
	const totalCents = sum(mine);
	const averageCents = averageOf(sum(before), n);

	const coverage = startMonth === month && start !== monthStart(month) ? "from-mid-month" : "full";
	const state: RecapState =
		startMonth === undefined || month < startMonth
			? "no-history"
			: mine.length === 0
				? "nothing-spent"
				: "ok";

	const words = (spent: number, average: number): string =>
		enough ? recapChangeText(spent, average, averageLabel) : "";
	const change = (spent: number, average: number): number => (enough ? spent - average : 0);
	const percent = (spent: number, average: number): number | null =>
		enough ? changePercentOf(spent - average, average) : null;

	const compare: RecapCompare = {
		state: enough ? "ok" : "not-enough-history",
		months: priorMonths,
		averageLabel,
		averageCents: enough ? averageCents : 0,
		changeCents: change(totalCents, averageCents),
		changePercent: percent(totalCents, averageCents),
		text: enough ? recapChangeText(totalCents, averageCents, averageLabel) : RECAP_NOT_ENOUGH_TEXT,
	};

	const sums = (lines: readonly SpendLine[], key: (line: SpendLine) => string): Map<string, number> =>
		new Map([...group(lines, key)].map(([k, v]) => [k, sum(v)]));

	// By envelope: money no envelope took is Flex, apart.
	const thisByEnvelope = group(mine, (line) => line.envelopeId);
	const beforeByEnvelope = sums(before, (line) => line.envelopeId);
	const envelopeIds = [...new Set([...thisByEnvelope.keys(), ...beforeByEnvelope.keys()])].filter(
		(id) => id !== NO_ENVELOPE_ROW_ID,
	);
	const envelopes: RecapEnvelopeRow[] = envelopeIds
		.map((id): RecapEnvelopeRow => {
			const label: EnvelopeLabel = all.envelopes.get(id) ?? { name: id, hidden: false, kind: "none" };
			const spent = sum(thisByEnvelope.get(id) ?? []);
			const average = averageOf(beforeByEnvelope.get(id) ?? 0, n);
			return {
				id,
				name: label.name,
				hidden: label.hidden,
				kind: label.kind,
				spentCents: spent,
				averageCents: average,
				changeCents: change(spent, average),
				changePercent: percent(spent, average),
				changeText: words(spent, average),
				sharePercent: wholePercent(spent, totalCents),
			};
		})
		.sort(byBiggest<RecapEnvelopeRow>());

	const flexLines = thisByEnvelope.get(NO_ENVELOPE_ROW_ID) ?? [];
	const flexSpent = sum(flexLines);
	const flexAverage = averageOf(beforeByEnvelope.get(NO_ENVELOPE_ROW_ID) ?? 0, n);
	const flex: RecapFlex = {
		spentCents: flexSpent,
		averageCents: flexAverage,
		changeCents: change(flexSpent, flexAverage),
		changePercent: percent(flexSpent, flexAverage),
		changeText: words(flexSpent, flexAverage),
		count: distinct(flexLines),
		sharePercent: wholePercent(flexSpent, totalCents),
	};

	// By store: the biggest few by name, the rest added up, and what the viewer may not read counted and never named.
	const thisByStore = group(mine, (line) => line.storeKey);
	const beforeByStore = sums(before, (line) => line.storeKey);
	const storeRow = (key: string): RecapStoreRow => {
		const label: StoreLabel = all.stores.get(key) ?? { name: key, hidden: false };
		const here = thisByStore.get(key) ?? [];
		const spent = sum(here);
		const average = averageOf(beforeByStore.get(key) ?? 0, n);
		return {
			key,
			name: label.name,
			hidden: label.hidden,
			spentCents: spent,
			averageCents: average,
			changeCents: change(spent, average),
			changePercent: percent(spent, average),
			changeText: words(spent, average),
			count: distinct(here),
			sharePercent: wholePercent(spent, totalCents),
		};
	};
	const keyHidden = (key: string): boolean => all.stores.get(key)?.hidden === true;
	const named = [...thisByStore.keys()]
		.filter((key) => !keyHidden(key))
		.map(storeRow)
		.sort(byBiggest<RecapStoreRow>());
	const stores = named.slice(0, RECAP_TOP_STORES);
	const rest = named.slice(RECAP_TOP_STORES);
	const otherStores: RecapOtherStores | undefined =
		rest.length === 0
			? undefined
			: {
					count: rest.length,
					spentCents: rest.reduce((total, row) => total + row.spentCents, 0),
					averageCents: averageOf(
						rest.reduce((total, row) => total + (beforeByStore.get(row.key) ?? 0), 0),
						n,
					),
				};
	const privateKey = [...thisByStore.keys(), ...beforeByStore.keys()].find(keyHidden);
	const privateStore = privateKey === undefined ? undefined : storeRow(privateKey);

	// Who spent it.
	const thisByOwner = group(mine, (line) => ownerOf(line.entryId));
	const beforeByOwner = sums(before, (line) => ownerOf(line.entryId));
	const ownerIds = [...new Set([...thisByOwner.keys(), ...beforeByOwner.keys()])];
	const whoSpent: RecapOwnerRow[] = ownerIds
		.map((ownerId): RecapOwnerRow => {
			const here = thisByOwner.get(ownerId) ?? [];
			const spent = sum(here);
			const average = averageOf(beforeByOwner.get(ownerId) ?? 0, n);
			return {
				ownerId,
				name: nameOfOwner(ownerId),
				person: people.has(ownerId),
				spentCents: spent,
				averageCents: average,
				changeCents: change(spent, average),
				changePercent: percent(spent, average),
				changeText: words(spent, average),
				count: distinct(here),
				sharePercent: wholePercent(spent, totalCents),
			};
		})
		.sort(byBiggest<RecapOwnerRow>());

	const choices: RecapChoice[] = Array.from({ length: RECAP_CHOICE_MONTHS }, (_, i) => addMonths(current, -i))
		.filter((m) => startMonth !== undefined && m >= startMonth)
		.map((m) => ({ month: m, label: insightMonthLabel(m), current: m === current }));

	const label = insightMonthLabel(month);
	const ownerId = options.ownerId ?? null;
	const view: Omit<RecapView, "sentences"> = {
		today,
		timeZone: input.timeZone,
		month,
		label,
		current: isCurrent,
		days,
		coverage,
		state,
		ownerId,
		ownerName: ownerId === null ? "Everyone" : nameOfOwner(ownerId),
		totalCents,
		count: distinct(mine),
		compare,
		envelopes,
		stores,
		...(otherStores === undefined ? {} : { otherStores }),
		...(privateStore === undefined ? {} : { privateStore }),
		flex,
		whoSpent,
		choices,
		owners: [
			...input.people.map((p) => ({ id: p.id, name: p.name, person: true })),
			{ id: HOUSEHOLD, name: RECAP_HOUSEHOLD_NAME, person: false },
		],
		cardLimitText: RECAP_CARD_LIMIT_TEXT,
	};
	return {
		...view,
		sentences: sentencesOf(view, start),
	};
}

/** The few plain sentences, each with the facts it was built from. */
function sentencesOf(view: Omit<RecapView, "sentences">, start: IsoDate | undefined): RecapSentence[] {
	const { label } = view;
	if (view.state === "no-history") {
		return [
			sentence(
				"history-none",
				start === undefined
					? "Nothing is on record yet, so there is nothing to recap."
					: `There is no history for ${label}: the first purchase on record is later.`,
				{ month: view.month },
			),
		];
	}
	if (view.state === "nothing-spent") {
		return [
			sentence(
				"nothing-spent",
				view.current ? `Nothing has been spent in ${label} so far.` : `Nothing was spent in ${label}.`,
				{ month: view.month, totalCents: 0 },
			),
		];
	}
	const subject =
		view.ownerId === null
			? "The household"
			: view.ownerId === HOUSEHOLD
				? "The household's own spending"
				: view.ownerName;
	const verb = view.ownerId === HOUSEHOLD ? "was" : view.current ? "has spent" : "spent";
	const span = view.current ? `${label} so far (${spanText(view.month, view.days)})` : label;
	const { compare } = view;
	const against =
		compare.state !== "ok"
			? ". There are not enough earlier months to set it against an average yet."
			: compare.changeCents === 0
				? `, the same as the ${compare.averageLabel} (${formatMoney(compare.averageCents)}).`
				: `, ${formatMoney(Math.abs(compare.changeCents))}${
						compare.changePercent === null || compare.changePercent === 0
							? ""
							: ` (${String(Math.abs(compare.changePercent))}%)`
					} ${compare.changeCents > 0 ? "more" : "less"} than the ${compare.averageLabel} (${formatMoney(compare.averageCents)}).`;
	const out: RecapSentence[] = [
		sentence(
			"total",
			`${subject} ${verb} ${formatMoney(view.totalCents)} in ${span}${against}`,
			{
				month: view.month,
				totalCents: view.totalCents,
				count: view.count,
				averageCents: compare.state === "ok" ? compare.averageCents : null,
				changeCents: compare.state === "ok" ? compare.changeCents : null,
				changePercent: compare.state === "ok" ? compare.changePercent : null,
				owner: view.ownerId === null || view.ownerId === HOUSEHOLD ? view.ownerId : null,
			},
			view.ownerId !== null && view.ownerId !== HOUSEHOLD,
		),
	];
	if (compare.state === "ok") {
		const movers = view.envelopes.filter((row) => row.changeCents !== 0 && row.averageCents > 0);
		const up = movers
			.filter((row) => row.changeCents > 0)
			.sort((a, b) => b.changeCents - a.changeCents)
			.at(0);
		const down = movers
			.filter((row) => row.changeCents < 0)
			.sort((a, b) => a.changeCents - b.changeCents)
			.at(0);
		for (const [row, direction] of [
			[up, "up"],
			[down, "down"],
		] as const) {
			if (row === undefined) continue;
			const who = row.hidden ? "A private envelope" : row.name;
			const pct =
				row.changePercent === null || row.changePercent === 0
					? ""
					: ` (${String(Math.abs(row.changePercent))}%)`;
			out.push(
				sentence(
					direction === "up" ? "envelope-up" : "envelope-down",
					endSentence(
						`${who} is ${direction} ${formatMoney(Math.abs(row.changeCents))}${pct} on the ${compare.averageLabel}`,
					),
					{
						envelope: row.hidden ? null : row.name,
						spentCents: row.spentCents,
						averageCents: row.averageCents,
						changeCents: row.changeCents,
						changePercent: row.changePercent,
					},
				),
			);
		}
	}
	const topStore = view.stores.at(0);
	if (topStore !== undefined) {
		const times = topStore.count === 1 ? "1 purchase" : `${String(topStore.count)} purchases`;
		out.push(
			sentence(
				"top-store",
				`${topStore.name} is where the most went: ${formatMoney(topStore.spentCents)} in ${times}, ${String(topStore.sharePercent)}% of the month.`,
				{
					store: topStore.name,
					spentCents: topStore.spentCents,
					count: topStore.count,
					sharePercent: topStore.sharePercent,
				},
			),
		);
	}
	if (view.flex.spentCents > 0) {
		out.push(
			sentence(
				"flex",
				`${formatMoney(view.flex.spentCents)} (${String(view.flex.sharePercent)}%) had no envelope: ${RECAP_FLEX_NAME} money.`,
				{ spentCents: view.flex.spentCents, sharePercent: view.flex.sharePercent, count: view.flex.count },
			),
		);
	}
	const top = view.whoSpent.at(0);
	if (view.ownerId === null && top !== undefined && view.whoSpent.length >= 2 && top.spentCents > 0) {
		out.push(
			sentence(
				"top-spender",
				`${top.person ? top.name : top.name === RECAP_HOUSEHOLD_NAME ? "The household's own spending" : top.name} ${top.person ? "spent the most" : "was the biggest"}: ${formatMoney(top.spentCents)}, ${String(top.sharePercent)}% of the month.`,
				{ owner: top.ownerId, spentCents: top.spentCents, sharePercent: top.sharePercent },
				top.person,
			),
		);
	}
	return out;
}
