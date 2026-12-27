/**
 * An envelope's charges: the lines currently counted against one envelope for one period (MR-150), with the totals the
 * envelope cards show. Click an envelope card and this is what opens: the Sheet's "what is in this envelope" view.
 *
 * Pure: a {@link LedgerSnapshot} (plain JSON, already redacted for the viewer), the current moment, the envelope's id
 * and (for a weekly envelope) the week to look at go in; a view model with the words and the money text already made
 * comes out. Nothing here adds money up on its own: the totals are {@link envelopeSummary} and {@link envelopeReserve}
 * (the same numbers the cards and the forecast use), and each line's place in the totals is {@link entryEffect}, the
 * rule `envelopeSummary` itself adds up, so the lines and the totals cannot disagree.
 *
 * - A weekly envelope shows one Tue to Mon week, this one by default, and `previous` / `next` say which weeks can be
 *   stepped to: back as far as the snapshot carries every entry (see {@link snapshotCutoff}), forward to this week.
 *   A custom or fund envelope shows its own range, from its first day on, late lines included.
 * - Counted lines are the ones in the totals. Lines dated after today, and a refund on a weekly envelope (which gives
 *   nothing back), are listed apart as "Not counted", each with its reason.
 * - Another person's private envelope shows only its totals: no lines, no name (the snapshot already says "Private").
 * - A line another person marked Private keeps its amount, day, status and owner; its description is "Private
 *   transaction" (MR-113).
 * - An envelope that is unknown, or archived (MR-136), is "not found".
 * - Money out is written with a leading minus sign (U+2212) and money in without a sign, so the sign, not the colour
 *   alone, says which way it went; the page colours them red and green.
 */

import type { AvatarKey } from "./avatars.ts";
import { addDays, compareDates, dateInZone, type IsoDate } from "./dates.ts";
import {
	entryEffect,
	CLOSED_THAT_WEEK_WORDS,
	CLOSED_WEEK_WORDS,
	envelopeReserve,
	envelopeSummary,
	isArchived,
	spendDay,
	type Envelope,
	type EntryEffectKind,
	type FundCorrection,
	type EnvelopePeriod,
	type EnvelopeSummary,
} from "./envelopes.ts";
import type { EntryStatus } from "./entries.ts";
import { fundCorrectionName } from "./fund.ts";
import { formatDay, formatMoney, MINUS } from "./format.ts";
import type { ForecastEntry } from "./forecast.ts";
import { factsOf, isWithheldFrom, PRIVATE_DESCRIPTION, type LedgerSnapshot } from "./ledger.ts";
import { HOUSEHOLD } from "./owners.ts";
import { snapshotCutoff } from "./snapshot-window.ts";
import { envelopeWeek } from "./weeks.ts";

/** "−$12.00" for money out (negative cents), "$12.00" for money in. */
export function moneyWithSign(cents: number): string {
	return cents < 0 ? `${MINUS}${formatMoney(-cents)}` : formatMoney(cents);
}

const STATUS_WORD: Readonly<Record<EntryStatus, string>> = {
	planned: "Planned",
	charged: "Charged",
	pending: "Pending",
	posted: "Posted",
};

/** What a line is: one of an entry's effects, or a fund's correction of what it has left (MR-138). */
export type ChargeLineKind = EntryEffectKind | "corrected";

const kindWord = (kind: ChargeLineKind): string =>
	kind === "spent"
		? "Spent"
		: kind === "refund"
			? "Refund"
			: kind === "paidBack"
				? "Paid back"
				: kind === "corrected"
					? "Correction"
					: "Given back";

/** "Tue Dec 1": a day in a line (no comma, as the Ledger writes it). */
const day = (date: IsoDate): string => formatDay(date).replace(",", "");

/** One charge, refund or fund movement against the envelope, with this envelope's share of it. */
export interface EnvelopeChargeLine {
	readonly id: string;
	/** The day it counts on (the day it was spent, for a line the bank pull rolled forward). */
	readonly date: IsoDate;
	/** "Fri Nov 27". */
	readonly dayText: string;
	/** What it was, or "Private transaction" when another person marked it Private. */
	readonly name: string;
	readonly withheld: boolean;
	readonly direction: "out" | "in";
	/** "Money out" / "Money in", for screen readers (the sign and the colour are not all there is). */
	readonly directionWords: string;
	/** This envelope's share, signed: negative = money out. */
	readonly amountCents: number;
	/** "−$58.30" or "$20.00". */
	readonly amountText: string;
	readonly status: EntryStatus;
	/** Planned, Charged, Pending or Posted. */
	readonly statusWord: string;
	/** Spent, Refund, Paid back, Given back, or a fund's Correction. */
	readonly kind: ChargeLineKind;
	readonly kindWord: string;
	/** A fund's correction: its id, so the page can offer Undo (the id is not an entry's). */
	readonly correctionId?: string;
	/** Who it belongs to; none for the household. */
	readonly owner?: { readonly id: string; readonly name: string; readonly avatar: AvatarKey | null };
	/** Counted in the totals. */
	readonly counted: boolean;
	/** For a line that isn't counted: why. */
	readonly notCountedWhy?: string;
	/** Other words about the line: that it rolled, that it is a share of a split. */
	readonly notes: readonly string[];
}

/** One figure of the totals: a label and its text, with which way the money went when it is money. */
export interface EnvelopeChargeFigure {
	readonly label: string;
	readonly text: string;
	/** "out" is red, "in" is green, none is plain (an amount that is not a flow, like what was set aside). */
	readonly flow?: "out" | "in";
}

/** Where the week switcher of a weekly envelope's charges can go (MR-150). */
export interface EnvelopeChargesWeek {
	/** Where to go: the first day of the week before / after this one; none when it can't be stepped to. */
	readonly previous?: IsoDate;
	readonly next?: IsoDate;
	/** Why there is no previous week. */
	readonly previousReason?: string;
	/** This week's first day, for "This week". */
	readonly current: IsoDate;
}

/** Everything an envelope's charge list shows for one period (MR-150). */
export interface EnvelopeChargesReady {
	readonly kind: "ready";
	readonly envelopeId: string;
	/** "Private" for another person's private envelope. */
	readonly name: string;
	readonly private: boolean;
	/** Another person's private envelope: the totals only, no lines. */
	readonly linesHidden: boolean;
	/** Who made another person's private envelope, to say so. */
	readonly makerName?: string;
	readonly fund: boolean;
	readonly cadence: "weekly" | "custom";
	readonly period: EnvelopePeriod;
	/** "Tue Dec 1 to Mon Dec 7". */
	readonly periodText: string;
	/** The period holds today. */
	readonly isCurrent: boolean;
	/** "This week", "Last week" or the dates: how the heading's week is named. */
	readonly periodLabel: string;
	/** Weekly only: the week switcher. */
	readonly week?: EnvelopeChargesWeek;
	/** "Closed on Mon Nov 2": a closed custom envelope's reminder; none when open. */
	readonly closedText?: string;
	/** "$126.60 left", "$20.00 over" or "Not set up". */
	readonly leftText: string;
	readonly over: boolean;
	readonly notSetUp: boolean;
	/** The figures, in order: what it started with, what moved, what was spent, what is left. */
	readonly figures: readonly EnvelopeChargeFigure[];
	/** What the forecast still holds back for it right now ("$126.60"); only for the current period of an open envelope. */
	readonly heldBackText?: string;
	/** The lines counted in the totals, newest first. */
	readonly lines: readonly EnvelopeChargeLine[];
	/** Lines in the period that the totals don't count, with why, newest first. */
	readonly notCounted: readonly EnvelopeChargeLine[];
	/** What to say when nothing is counted. */
	readonly emptyText: string;
	/** The summary itself, for tests and callers that want the cents. */
	readonly summary: EnvelopeSummary;
}

/** An envelope's charge list, or "not found" for an unknown or archived envelope. */
export type EnvelopeCharges = EnvelopeChargesReady | { readonly kind: "not-found" };

/** What a missing or archived envelope says. */
export const ENVELOPE_NOT_FOUND_WORDS =
	"That envelope isn't here. It may have been closed and archived, or the link may be old.";

const weekWords = (period: EnvelopePeriod): string => `${day(period.start)} to ${day(period.end)}`;

/**
 * The week a request lands on: the week holding `weekOf`, kept between the earliest week the snapshot carries in full and
 * this week.
 */
function clampWeek(weekOf: IsoDate | undefined, today: IsoDate, earliest: IsoDate): EnvelopePeriod {
	const current = envelopeWeek(today);
	if (weekOf === undefined) return current;
	const wanted = envelopeWeek(weekOf);
	if (compareDates(wanted.start, current.start) > 0) return current;
	if (compareDates(wanted.start, earliest) < 0) return envelopeWeek(earliest);
	return wanted;
}

/** The first week whose first day is on or after the snapshot's cutoff: the oldest one every entry of is carried. */
function earliestWeek(cutoff: IsoDate): IsoDate {
	const week = envelopeWeek(cutoff);
	return compareDates(week.start, cutoff) >= 0 ? week.start : envelopeWeek(addDays(week.end, 1)).start;
}

/** The part of an entry that is this envelope's, in cents (positive). */
const shareOf = (entry: ForecastEntry, envelopeId: string): number =>
	entry.parts.filter((p) => p.envelopeId === envelopeId).reduce((sum, p) => sum + p.cents, 0);

/**
 * Everything the envelope's charges page shows at `now`. `weekOf` is any day of the week to show (a weekly envelope
 * only); left out it is this week, and a week outside what the snapshot carries is the nearest one it does.
 */
export function envelopeCharges(
	snapshot: LedgerSnapshot,
	now: Date,
	envelopeId: string,
	weekOf?: IsoDate,
): EnvelopeCharges {
	const today = dateInZone(now, snapshot.timeZone);
	const { envelopes, entries, moves } = snapshot.ledger;
	const envelope = envelopes.find((e) => e.id === envelopeId);
	if (envelope === undefined || isArchived(envelope, today)) return { kind: "not-found" };

	const weekly = envelope.cadence.kind === "weekly";
	const cutoff = snapshotCutoff(today, envelopes);
	const earliest = earliestWeek(cutoff);
	const { cadence } = envelope;
	const found: EnvelopePeriod =
		cadence.kind === "weekly"
			? clampWeek(weekOf, today, earliest)
			: { start: cadence.start, end: cadence.end };
	const summary = envelopeSummary(envelope, found.start, today, entries, moves, envelopes);
	if (summary === undefined) return { kind: "not-found" };

	const foreign = envelope.private && envelope.createdBy !== snapshot.viewerId;
	const maker = snapshot.people.find((p) => p.id === envelope.createdBy)?.name;
	const fund = envelope.kind === "fund" && !weekly;
	const isCurrent = compareDates(found.start, today) <= 0 && compareDates(today, found.end) <= 0;
	const lines = foreign ? [] : lineViews(snapshot, envelope, found, today);
	const counted = lines.filter((l) => l.counted);
	const notCounted = lines.filter((l) => !l.counted);

	const { left } = summary;
	const over = left !== undefined && left < 0;
	return {
		kind: "ready",
		envelopeId: envelope.id,
		name: foreign ? "Private" : envelope.name,
		private: envelope.private,
		linesHidden: foreign,
		...(foreign && maker !== undefined ? { makerName: maker } : {}),
		fund,
		cadence: weekly ? "weekly" : "custom",
		period: found,
		periodText: weekWords(found),
		isCurrent,
		periodLabel: !weekly
			? weekWords(found)
			: isCurrent
				? "This week"
				: found.end === addDays(envelopeWeek(today).start, -1)
					? "Last week"
					: `Week of ${day(found.start)}`,
		...(weekly ? { week: weekSwitcher(found, today, earliest) } : {}),
		...(envelope.closedOn === undefined ? {} : { closedText: `Closed on ${day(envelope.closedOn)}` }),
		leftText:
			left === undefined
				? "Not set up"
				: over
					? `${formatMoney(-left)} over`
					: summary.closed === true
						? isCurrent
							? CLOSED_WEEK_WORDS
							: CLOSED_THAT_WEEK_WORDS
						: `${formatMoney(left)} left`,
		over,
		notSetUp: left === undefined,
		figures: figuresOf(summary, fund),
		...heldBack(envelope, summary, today, isCurrent),
		lines: counted,
		notCounted,
		emptyText: foreign
			? ""
			: fund
				? "Nothing has been paid out of or back into this fund yet."
				: weekly
					? `Nothing is counted against ${envelope.name} in this week.`
					: `Nothing is counted against ${envelope.name} yet.`,
		summary,
	};
}

function weekSwitcher(period: EnvelopePeriod, today: IsoDate, earliest: IsoDate): EnvelopeChargesWeek {
	const current = envelopeWeek(today);
	const before = envelopeWeek(addDays(period.start, -1));
	const hasPrevious = compareDates(before.start, earliest) >= 0;
	const after = envelopeWeek(addDays(period.end, 1));
	return {
		current: current.start,
		...(hasPrevious ? { previous: before.start } : {}),
		...(hasPrevious ? {} : { previousReason: "Older weeks aren't loaded on this page." }),
		...(compareDates(after.start, current.start) <= 0 ? { next: after.start } : {}),
	};
}

function heldBack(
	envelope: Envelope,
	summary: EnvelopeSummary,
	today: IsoDate,
	isCurrent: boolean,
): { heldBackText?: string } {
	if (!isCurrent) return {};
	const cents = envelopeReserve(envelope, summary, today);
	return cents > 0 ? { heldBackText: formatMoney(cents) } : {};
}

function figuresOf(summary: EnvelopeSummary, fund: boolean): readonly EnvelopeChargeFigure[] {
	if (summary.fund !== undefined && fund) {
		const { start, spent, returned, paidBack, adjusted } = summary.fund;
		const owed = spent + returned + (adjusted ?? 0) - paidBack;
		return [
			{ label: "Started with", text: formatMoney(start) },
			{ label: "Spent", text: moneyWithSign(-spent), ...(spent > 0 ? { flow: "out" as const } : {}) },
			{
				label: "Given back",
				text: moneyWithSign(-returned),
				...(returned > 0 ? { flow: "out" as const } : {}),
			},
			...(adjusted === undefined
				? []
				: [
						{
							label: "Corrected",
							text: moneyWithSign(-adjusted),
							...(adjusted === 0 ? {} : { flow: adjusted > 0 ? ("out" as const) : ("in" as const) }),
						},
					]),
			{ label: "Paid back", text: formatMoney(paidBack), ...(paidBack > 0 ? { flow: "in" as const } : {}) },
			owed < 0
				? { label: "Checking is ahead by", text: formatMoney(-owed), flow: "in" as const }
				: {
						label: "Owed to checking",
						text: moneyWithSign(-owed),
						...(owed > 0 ? { flow: "out" as const } : {}),
					},
		];
	}
	const figures: EnvelopeChargeFigure[] = [];
	if (summary.budget !== undefined) figures.push({ label: "Set aside", text: formatMoney(summary.budget) });
	if (summary.moved !== 0) {
		figures.push({
			label: "Moved",
			text: moneyWithSign(summary.moved),
			flow: summary.moved < 0 ? "out" : "in",
		});
	}
	const spentFlow =
		summary.spent === 0 ? {} : { flow: summary.spent > 0 ? ("out" as const) : ("in" as const) };
	figures.push({ label: "Spent", text: moneyWithSign(-summary.spent), ...spentFlow });
	return figures;
}

/** Every line of the period that has a part for the envelope, counted or not, newest first. */
function lineViews(
	snapshot: LedgerSnapshot,
	envelope: Envelope,
	period: EnvelopePeriod,
	today: IsoDate,
): EnvelopeChargeLine[] {
	const custom = envelope.cadence.kind === "custom";
	const fund = custom && envelope.kind === "fund";
	const views: EnvelopeChargeLine[] = [];
	for (const entry of snapshot.ledger.entries) {
		if (entry.amountCents === 0) continue;
		const share = shareOf(entry, envelope.id);
		if (share === 0) continue;
		const counts = fund ? entry.date : spendDay(entry);
		const inPeriod = custom
			? compareDates(period.start, counts) <= 0
			: compareDates(period.start, counts) <= 0 && compareDates(counts, period.end) <= 0;
		if (!inPeriod) continue;
		const effect = entryEffect(envelope, period, today, entry);
		views.push(lineOf(snapshot, envelope, entry, counts, share, effect?.kind, today));
	}
	// A fund's corrections (MR-138): its own dated lines, counted like spending from their day, never an entry.
	if (fund) {
		for (const correction of envelope.corrections ?? []) {
			if (compareDates(period.start, correction.date) > 0 || compareDates(correction.date, today) > 0)
				continue;
			views.push(correctionLine(correction));
		}
	}
	// Newest first; the same day keeps the snapshot's order.
	return views
		.map((view, index) => ({ view, index }))
		.sort((a, b) => compareDates(b.view.date, a.view.date) || a.index - b.index)
		.map((item) => item.view);
}

/** A correction as a line: money out when it takes from what is left (owed grows), money in when it puts back. */
function correctionLine(correction: FundCorrection): EnvelopeChargeLine {
	const out = correction.cents > 0;
	const signed = -correction.cents;
	return {
		id: correction.id,
		date: correction.date,
		dayText: day(correction.date),
		name: fundCorrectionName(correction.note),
		withheld: false,
		direction: out ? "out" : "in",
		directionWords: out ? "Money out" : "Money in",
		amountCents: signed,
		amountText: moneyWithSign(signed),
		status: "posted",
		statusWord: "Correction",
		kind: "corrected",
		kindWord: kindWord("corrected"),
		correctionId: correction.id,
		counted: true,
		notes: [],
	};
}

function lineOf(
	snapshot: LedgerSnapshot,
	envelope: Envelope,
	entry: ForecastEntry,
	counts: IsoDate,
	share: number,
	counted: EntryEffectKind | undefined,
	today: IsoDate,
): EnvelopeChargeLine {
	const facts = factsOf(snapshot, entry.id);
	const withheld = isWithheldFrom(facts, snapshot.viewerId);
	const out = entry.amountCents < 0;
	const fund = envelope.cadence.kind === "custom" && envelope.kind === "fund";
	const kind: EntryEffectKind =
		counted ??
		(fund
			? out
				? entry.fundReturn === true
					? "returned"
					: "spent"
				: "paidBack"
			: out
				? "spent"
				: "refund");
	const owner =
		facts.ownerId === undefined || facts.ownerId === HOUSEHOLD
			? undefined
			: snapshot.people.find((p) => p.id === facts.ownerId);
	const notes: string[] = [];
	if (entry.date !== counts) {
		notes.push(`It counts on ${day(counts)}, the day it was spent. It now sits on ${day(entry.date)}.`);
	}
	if (share !== Math.abs(entry.amountCents)) {
		notes.push(
			`${formatMoney(share)} of a ${formatMoney(Math.abs(entry.amountCents))} entry split across envelopes.`,
		);
	}
	const why =
		counted !== undefined
			? undefined
			: compareDates(counts, today) > 0
				? "Not counted yet: it is dated after today."
				: "Not counted: a refund doesn't give a weekly envelope its money back.";
	return {
		id: entry.id,
		date: counts,
		dayText: day(counts),
		name: withheld ? PRIVATE_DESCRIPTION : entry.note,
		withheld,
		direction: out ? "out" : "in",
		directionWords: out ? "Money out" : "Money in",
		amountCents: out ? -share : share,
		amountText: moneyWithSign(out ? -share : share),
		status: entry.status,
		statusWord: STATUS_WORD[entry.status],
		kind,
		kindWord: kindWord(kind),
		...(owner === undefined ? {} : { owner: { id: owner.id, name: owner.name, avatar: owner.avatar } }),
		counted: counted !== undefined,
		...(why === undefined ? {} : { notCountedWhy: why }),
		notes,
	};
}
