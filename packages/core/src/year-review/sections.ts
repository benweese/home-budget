/**
 * The three sections of the review that are totals (MR-292 to MR-294): spending by envelope, the top stores, and what the funds
 * saved. All read the same spending lines as Insights (`spendLines`, MR-230), so what counts as spending is decided in one place.
 */

import { compareDates, type IsoDate } from "../dates.ts";
import { envelopeNameFor, entryEffect, type Envelope } from "../envelopes.ts";
import { PRIVATE_ENVELOPE_NAME, NO_ENVELOPE_ROW_ID, NO_ENVELOPE_ROW_NAME } from "../insights/types.ts";
import { UNNAMED_STORE_KEY, type SpendLine } from "../insights/lines.ts";
import { compareText, wholePercent } from "../insights/words.ts";
import { formatMoney } from "../format.ts";
import { isWithheldFrom } from "../ledger.ts";
import { distinctEntries, inRange, sumCents, type YearContext } from "./context.ts";
import {
	YEAR_TOP_MERCHANTS,
	YEAR_TOP_SAVINGS_REASONS,
	type YearEnvelopeRow,
	type YearFundRow,
	type YearFunds,
	type YearMerchants,
	type YearSavingsReasonRow,
	type YearSavingsReasons,
} from "./types.ts";

/** Lines grouped by a key. */
export function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const bucket = groups.get(key(item));
		if (bucket === undefined) groups.set(key(item), [item]);
		else bucket.push(item);
	}
	return groups;
}

/** A. What each envelope took, biggest first, with its share and the "No envelope" row for what none took. */
export function envelopeRows(ctx: YearContext): YearEnvelopeRow[] {
	const total = sumCents(ctx.lines);
	return [...groupBy(ctx.lines, (line) => line.envelopeId).entries()]
		.map(([id, mine]): YearEnvelopeRow => {
			const label = ctx.all.envelopes.get(id);
			const cents = sumCents(mine);
			return {
				id,
				name: id === NO_ENVELOPE_ROW_ID ? NO_ENVELOPE_ROW_NAME : (label?.name ?? id),
				hidden: label?.hidden ?? false,
				kind: label?.kind ?? "none",
				cents,
				count: distinctEntries(mine),
				sharePercent: wholePercent(cents, total),
			};
		})
		.sort((a, b) => b.cents - a.cents || compareText(a.name, b.name));
}

/** B. The biggest stores by their canonical name; a purchase the viewer may not read is counted and never named. */
export function merchants(ctx: YearContext): YearMerchants {
	const total = sumCents(ctx.lines);
	const byStore = groupBy(ctx.lines, (line) => line.storeKey);
	let privateLines: SpendLine[] = [];
	let unnamedLines: SpendLine[] = [];
	const rows = [...byStore.entries()].flatMap(([key, mine]) => {
		const label = ctx.all.stores.get(key);
		if (label?.hidden === true) {
			privateLines = [...privateLines, ...mine];
			return [];
		}
		if (key === UNNAMED_STORE_KEY) {
			unnamedLines = [...unnamedLines, ...mine];
			return [];
		}
		const cents = sumCents(mine);
		return [
			{
				key,
				name: label?.name ?? key,
				cents,
				count: distinctEntries(mine),
				sharePercent: wholePercent(cents, total),
			},
		];
	});
	return {
		rows: rows.sort((a, b) => b.cents - a.cents || compareText(a.name, b.name)).slice(0, YEAR_TOP_MERCHANTS),
		privateCents: sumCents(privateLines),
		privateCount: distinctEntries(privateLines),
		unnamedCents: sumCents(unnamedLines),
		unnamedCount: distinctEntries(unnamedLines),
	};
}

/**
 * C. What each fund saved in the period (MR-135). Money put in is the fund's starting amount when it began in the period (it sits in
 * savings); spending counts from checking, a check back is money given back, and money in tagged to the fund only pays checking back
 * (it never raises the fund). A correction (MR-138) counts like spending from its day. The entries are counted by `entryEffect`, the
 * one rule the Envelopes page uses, so this can't disagree with it.
 */
export function funds(ctx: YearContext): YearFunds {
	const rows: YearFundRow[] = [];
	for (const envelope of ctx.input.envelopes) {
		if (envelope.kind !== "fund" || envelope.cadence.kind !== "custom") continue;
		const row = fundRow(ctx, envelope, envelope.cadence.start, envelope.cadence.cents);
		if (row !== undefined) rows.push(row);
	}
	rows.sort((a, b) => b.netCents - a.netCents || compareText(a.name, b.name));
	const putInCents = rows.reduce((t, r) => t + r.putInCents, 0);
	const spentCents = rows.reduce((t, r) => t + r.spentCents, 0);
	const returnedCents = rows.reduce((t, r) => t + r.returnedCents, 0);
	const netCents = putInCents - spentCents - returnedCents;
	return {
		rows,
		putInCents,
		spentCents,
		returnedCents,
		netCents,
		sentence: fundsSentence(ctx, rows, netCents),
	};
}

function fundRow(
	ctx: YearContext,
	envelope: Envelope,
	start: IsoDate,
	startCents: number,
): YearFundRow | undefined {
	const { input, period, from, to } = ctx;
	const fundPeriod = { start, end: to };
	let spent = 0;
	let returned = 0;
	let paidBack = 0;
	let touched = false;
	for (const entry of input.entries) {
		if (!inRange(entry.date, from, to)) continue;
		const effect = entryEffect(envelope, fundPeriod, to, entry);
		if (effect === undefined) continue;
		touched = true;
		if (effect.kind === "paidBack") paidBack += effect.cents;
		else if (effect.kind === "returned") returned += effect.cents;
		else spent += effect.cents;
	}
	for (const correction of envelope.corrections ?? []) {
		if (!inRange(correction.date, from, to) || compareDates(correction.date, start) < 0) continue;
		spent += correction.cents;
		touched = true;
	}
	const began = inRange(start, period.start, to);
	if (!began && !touched) return undefined;
	const putIn = began ? startCents : 0;
	const name = envelopeNameFor(envelope, input.viewerId);
	return {
		id: envelope.id,
		name: name ?? PRIVATE_ENVELOPE_NAME,
		hidden: name === undefined,
		putInCents: putIn,
		spentCents: spent,
		returnedCents: returned,
		paidBackCents: paidBack,
		netCents: putIn - spent - returned,
	};
}

function fundsSentence(ctx: YearContext, rows: readonly YearFundRow[], netCents: number): string {
	if (ctx.history.state === "empty")
		return "There is no history yet, so there is nothing to say about the funds.";
	if (rows.length === 0) return `No fund was started or used ${ctx.history.coverText}.`;
	const put = rows.reduce((t, r) => t + r.putInCents, 0);
	const out = rows.reduce((t, r) => t + r.spentCents + r.returnedCents, 0);
	const net =
		netCents > 0
			? `${formatMoney(netCents)} more went in than came out`
			: netCents < 0
				? `${formatMoney(-netCents)} more came out than went in`
				: "what went in matched what came out";
	return `The funds had ${formatMoney(put)} put in and ${formatMoney(out)} spent or given back ${ctx.history.coverText}: ${net}.`;
}

/**
 * D. Why money came out of savings (MR-402): the period's "Savings in" lines (money in), grouped by the optional reason written on
 * each. Reasons that differ only in case or spacing are one row, shown as first written. A line with no reason is counted apart,
 * and another person's Private line is counted as money and never named (its reason never reaches here). Reads only what a person
 * wrote: nothing is guessed, and no money moves.
 */
export function savingsReasons(ctx: YearContext): YearSavingsReasons {
	const { input, from, to } = ctx;
	const facts = new Map(input.entryFacts.map((f) => [f.entryId, f]));
	const groups = new Map<string, { reason: string; cents: number; count: number }>();
	let noReason = { cents: 0, count: 0 };
	let hidden = { cents: 0, count: 0 };
	for (const entry of input.entries) {
		const fact = facts.get(entry.id);
		if (
			fact?.savingsIn !== true ||
			entry.amountCents <= 0 ||
			entry.status === "planned" ||
			!inRange(entry.date, from, to)
		)
			continue;
		const cents = entry.amountCents;
		const reason = (fact.userNote ?? "").replace(/\s+/gu, " ").trim();
		if (isWithheldFrom(fact, input.viewerId))
			hidden = { cents: hidden.cents + cents, count: hidden.count + 1 };
		else if (reason === "") noReason = { cents: noReason.cents + cents, count: noReason.count + 1 };
		else {
			const key = reason.toLowerCase();
			const row = groups.get(key);
			if (row === undefined) groups.set(key, { reason, cents, count: 1 });
			else groups.set(key, { ...row, cents: row.cents + cents, count: row.count + 1 });
		}
	}
	const totalCents = noReason.cents + hidden.cents + [...groups.values()].reduce((t, g) => t + g.cents, 0);
	const count = noReason.count + hidden.count + [...groups.values()].reduce((t, g) => t + g.count, 0);
	const ranked = [...groups.values()].sort((a, b) => b.cents - a.cents || compareText(a.reason, b.reason));
	const top = ranked.slice(0, YEAR_TOP_SAVINGS_REASONS);
	const rest = ranked.slice(YEAR_TOP_SAVINGS_REASONS);
	const rows = top.map((g): YearSavingsReasonRow => ({
		...g,
		sharePercent: wholePercent(g.cents, totalCents),
	}));
	return {
		rows,
		otherCents: rest.reduce((t, g) => t + g.cents, 0),
		otherCount: rest.reduce((t, g) => t + g.count, 0),
		noReasonCents: noReason.cents,
		noReasonCount: noReason.count,
		privateCents: hidden.cents,
		privateCount: hidden.count,
		totalCents,
		count,
		sentence: savingsReasonsSentence(ctx, rows, totalCents, count),
	};
}

function savingsReasonsSentence(
	ctx: YearContext,
	rows: readonly YearSavingsReasonRow[],
	totalCents: number,
	count: number,
): string {
	if (count === 0) return `No money came out of savings ${ctx.history.coverText}.`;
	const times = count === 1 ? "once" : `${String(count)} times`;
	const first = rows.at(0);
	const lead =
		first === undefined
			? ""
			: ` The biggest reason written was ${first.reason}, ${formatMoney(first.cents)}.`;
	return `${formatMoney(totalCents)} came out of savings ${times} ${ctx.history.coverText}.${lead}`;
}
