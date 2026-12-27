/**
 * A spending breakdown to send to someone outside the household (MR-510 to MR-513): one fund's spending, or every line that
 * carries one tag, with its totals. The page draws it and turns it into a PDF, so what is in the report is all that can leave:
 * no balance, no other envelope, no tag, no bank digits, nothing about who in the household did what.
 *
 * Pure: the whole Ledger (`ledgerSnapshotOf(input, { whole: true })` on the Worker, the mock's ledger in the demo), the moment
 * and what was picked go in; the words and whole cents come out. A fund's lines are counted by {@link entryEffect}, the rule
 * the fund's own page adds up, and its "Left" by {@link fundTally}.
 */

import { compareDates, dateInZone, type IsoDate } from "./dates.ts";
import { entryEffect, type Envelope } from "./envelopes.ts";
import { fundTally } from "./fund.ts";
import { formatDay, formatMoney } from "./format.ts";
import {
	factsOf,
	isWithheldFrom,
	PRIVATE_DESCRIPTION,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "./ledger.ts";
import type { ForecastEntry } from "./forecast.ts";
import type { FindExtra } from "./ledger-find.ts";
import { textWithLineNote } from "./line-note.ts";
import { RECEIPT_MATCH_CENTS, type Receipt, type ReceiptFileType } from "./receipts.ts";
import { NO_ENVELOPE_TAG, noteTags, partCents, tagKey } from "./tags.ts";

/** Names for report lines that have no words of their own, or whose words must stay private. */
export const BREAKDOWN_WORDS = {
	/** A line with no words of its own and no bank name. */
	purchase: "Purchase",
	moneyBack: "Money back",
	/** A fund's correction (MR-138). Its note is the household's, so it stays out. */
	adjustment: "Adjustment",
} as const;

/** The longest tag a request may name (the Ledger search's own limit). */
export const BREAKDOWN_TAG_MAX = 100;

/** What a breakdown is about: one fund or one tag. */
export type BreakdownPick =
	{ readonly kind: "fund"; readonly id: string } | { readonly kind: "tag"; readonly tag: string };

/** What was picked on the breakdown page and the period. */
export interface BreakdownQuery {
	readonly pick?: BreakdownPick;
	/** The first and last day to include, both ends; left out, everything up to today. */
	readonly from?: IsoDate;
	readonly to?: IsoDate;
}

/** What a report line is: money spent, money back, returned or a fund correction. */
export type BreakdownLineKind = "spent" | "back" | "returned" | "adjustment";

/** One line of the report, holding only what may leave the household. */
export interface BreakdownLine {
	readonly id: string;
	readonly date: IsoDate;
	/** "Dec 3, 2026". */
	readonly dayText: string;
	readonly name: string;
	/** What a person wrote on the line; the page includes it only when asked. */
	readonly note?: string;
	readonly kind: BreakdownLineKind;
	/** The share that belongs to the report, signed: negative = money out. */
	readonly amountCents: number;
	/** The purchase was bigger than the share shown. */
	readonly partOfLarger: boolean;
}

/** A checked receipt of one line in the report (MR-513). The words are the line's own, never what was read off the receipt. */
export interface BreakdownReceipt {
	readonly id: string;
	readonly lineId: string;
	readonly name: string;
	readonly dayText: string;
	/** The line's share in the report, signed. */
	readonly amountCents: number;
	/** The photo or PDF to attach; null for one typed in by hand. */
	readonly file: ReceiptFileType | null;
	/** The receipt covers more than this report does, so its picture shows other spending. */
	readonly showsMore: boolean;
}

/** One total, as a size (never negative): the label says which way it went. */
export interface BreakdownFigure {
	readonly label: string;
	readonly cents: number;
}

/** The report to hand to someone outside the household (MR-510 to MR-513). */
export interface BreakdownReport {
	/** The fund's name or the tag: what the page offers as the heading. */
	readonly title: string;
	/** "Nov 1, 2026 to Dec 3, 2026". */
	readonly periodText: string;
	/** Oldest first. */
	readonly lines: readonly BreakdownLine[];
	readonly figures: readonly BreakdownFigure[];
	/** Planned lines in the period: money not spent yet, so they are not in the report. */
	readonly plannedLeftOut: number;
	/** In the lines' order. */
	readonly receipts: readonly BreakdownReceipt[];
}

/** The breakdown page: what can be picked, and the report for the pick. */
export interface BreakdownPage {
	readonly today: IsoDate;
	readonly funds: readonly { readonly id: string; readonly name: string }[];
	/** Tags that name no envelope and no person, by the word as it is compared. */
	readonly tags: readonly { readonly key: string; readonly label: string }[];
	readonly report?: BreakdownReport;
	/** What was picked isn't offered (gone, private to someone else, or nothing carries the tag). */
	readonly notFound?: true;
}

// A name may go to a stranger, so anything shaped like a number of the household's goes, in this order. The price of being
// careful is that a model or room number of four digits goes too; a year on its own stays.
// Every pattern here must stay linear however long the text is: nothing open-ended that can fail after it, no `\S*` hunt.
/** A `#tag` wherever it sits, with the amount or word after its `:`. */
// eslint-disable-next-line security/detect-unsafe-regex -- optional groups after a required `#`, on one short line
const ANY_TAG = /#[\p{L}\p{N}_-]+(?::(?:\s*\$?\p{Nd}[\p{Nd}.,]*|\S*))?/gu;
/** A card or account word and its figure: "Card 13", "Acct ending: 987", "VISA 2024". */
const NAMED_DIGITS =
	// eslint-disable-next-line security/detect-unsafe-regex -- bounded separators and repeats
	/\b(?:card|acct|account|ending|ends|visa|mastercard|debit|routing|checking|savings)\b[^\p{L}\p{N}]{0,5}(?:(?:ending|in|no|number)[^\p{L}\p{N}]{1,5}){0,3}\p{Nd}{3,}/giu;
/** Three digits or more behind a mask: "*482", "x-123", "XXXX 123", "...123". */
const MASKED_DIGITS = /(?:\bx{2,20}[\s-]{0,3}|\bx-?|[*#•·…]{1,20}\s{0,3}|\.{2,20}\s{0,3})\p{Nd}{3,}/giu;
/** Runs of digits and the marks between them (a phone or card number): taken out when they add up to seven or more. */
// eslint-disable-next-line security/detect-unsafe-regex -- nothing required after the repeat, so it never backs up
const SPACED_DIGITS = /\p{Nd}+(?:[\s.\-–/()]{1,2}\p{Nd}+)*/gu;
const FOUR_DIGITS = /\p{Nd}{4}/u;
const YEAR = /^\(?(?:19|20)\d\d[),.:;!?]*$/u;
/** A mask left with its digits gone, once the punctuation around it is off. */
const BARE_MASK = /^(?:x{3,}|[*•]+)$/iu;
/** What is left hanging at either end once something was taken out. */
const LOOSE_END = /[\s,:;/|*#•–—-]/u;

const digitCount = (text: string): number => text.replace(/\P{Nd}/gu, "").length;

/** A word that goes whole: an email address, four digits in a row (not a year) or a mask on its own. */
const goes = (word: string): boolean =>
	word.includes("@") ||
	(FOUR_DIGITS.test(word) && !YEAR.test(word)) ||
	BARE_MASK.test(word.replace(/[^\p{L}\p{N}*•]/gu, ""));

const without = (text: string): string =>
	text
		.split(/\s+/u)
		.filter((word) => !goes(word))
		.join(" ");

function trimLooseEnds(text: string): string {
	let start = 0;
	let end = text.length;
	while (start < end && LOOSE_END.test(text.charAt(start))) start += 1;
	while (end > start && LOOSE_END.test(text.charAt(end - 1))) end -= 1;
	return text.slice(start, end);
}

/** Words that may leave the household: every `#tag`, email and number shaped like a card, account or phone taken out. */
export function breakdownName(text: string): string {
	const marked = text
		.normalize("NFKC")
		.replace(ANY_TAG, " ")
		.replace(NAMED_DIGITS, " ")
		.replace(MASKED_DIGITS, " ")
		.replace(SPACED_DIGITS, (run) => (digitCount(run) >= 7 ? " " : run));
	return trimLooseEnds(without(marked).replace(/#+/gu, ""));
}

/** A line's amount as the PDF writes it: what was spent, with a minus for money that came back (MR-512). */
export const breakdownAmountText = (amountCents: number): string =>
	amountCents > 0 ? `-${formatMoney(amountCents)}` : formatMoney(-amountCents);

const dayText = (date: IsoDate): string => `${formatDay(date).slice(5)}, ${date.slice(0, 4)}`;

/** What the viewer may read of one line. */
interface Readable {
	readonly hidden: boolean;
	/** The line's own words and the person's note, tags and all (nothing when hidden). */
	readonly own: string;
	readonly userNote: string;
	readonly text: string;
	/** Money the household moved between its own pots: never part of a tag's report. */
	readonly moved: boolean;
	readonly name: string;
	readonly note: string;
}

type Reader = (entry: ForecastEntry) => Readable;

function readerOf(snapshot: LedgerSnapshot, extras: readonly FindExtra[]): Reader {
	const extra = new Map(extras.map((e) => [e.id, e]));
	const theirs = new Set(
		snapshot.ledger.envelopes.filter((e) => e.private && e.createdBy !== snapshot.viewerId).map((e) => e.id),
	);
	const known = new Map<string, LedgerEntryFacts>();
	for (const f of snapshot.entryFacts) if (!known.has(f.entryId)) known.set(f.entryId, f);
	return (entry) => {
		const facts = known.get(entry.id) ?? factsOf({ ...snapshot, entryFacts: [] }, entry.id);
		const found = extra.get(entry.id);
		const hidden =
			isWithheldFrom(facts, snapshot.viewerId) ||
			found?.hidden === true ||
			entry.parts.some((p) => theirs.has(p.envelopeId));
		const moved = facts.movement === true || facts.savingsIn === true;
		if (hidden)
			return { hidden, own: "", userNote: "", text: "", moved, name: PRIVATE_DESCRIPTION, note: "" };
		const userNote = facts.userNote ?? "";
		const name =
			breakdownName(entry.note) ||
			breakdownName(found?.merchant ?? "") ||
			(entry.amountCents > 0 ? BREAKDOWN_WORDS.moneyBack : BREAKDOWN_WORDS.purchase);
		const text = textWithLineNote(entry.note, userNote);
		return { hidden, own: entry.note, userNote, text, moved, name, note: breakdownName(userNote) };
	};
}

/** The line for `entry`, with `cents` (a size) of it in the report. */
function lineOf(entry: ForecastEntry, read: Readable, kind: BreakdownLineKind, cents: number): BreakdownLine {
	return {
		id: entry.id,
		date: entry.date,
		dayText: dayText(entry.date),
		name: read.name,
		...(read.note === "" ? {} : { note: read.note }),
		kind,
		amountCents: entry.amountCents < 0 ? -cents : cents,
		partOfLarger: cents < Math.abs(entry.amountCents),
	};
}

const oldestFirst = (a: BreakdownLine, b: BreakdownLine): number =>
	compareDates(a.date, b.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const earlier = (a: IsoDate, b: IsoDate): IsoDate => (compareDates(a, b) <= 0 ? a : b);
const later = (a: IsoDate, b: IsoDate): IsoDate => (compareDates(a, b) >= 0 ? a : b);

const sizeOf = (lines: readonly BreakdownLine[], kind: BreakdownLineKind): number =>
	lines.filter((l) => l.kind === kind).reduce((sum, l) => sum + Math.abs(l.amountCents), 0);

const periodText = (from: IsoDate, to: IsoDate): string => `${dayText(from)} to ${dayText(to)}`;

/** How much a receipt's picture is about: its total, or its lines and tax when they come to more, as a size. */
function covers(receipt: Receipt): number {
	const items = receipt.lines.reduce((sum, l) => sum + l.cents, receipt.taxCents ?? 0);
	return Math.max(Math.abs(receipt.totalCents ?? 0), Math.abs(items));
}

/** The receipts of the report's lines (MR-513): confirmed ones only, and none of a line the viewer can't read. */
function receiptsOf(
	lines: readonly BreakdownLine[],
	snapshot: LedgerSnapshot,
	read: Reader,
	receipts: readonly Receipt[],
): BreakdownReceipt[] {
	const entries = new Map(snapshot.ledger.entries.map((e) => [e.id, e]));
	const confirmed = receipts
		.filter((r) => r.status === "confirmed")
		.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	return lines.flatMap((line) => {
		const entry = entries.get(line.id);
		if (entry === undefined || read(entry).hidden) return [];
		const own = confirmed.filter((r) => r.entryId === line.id);
		// Together, since two slips of one charge can each fit under it and still show more than it between them.
		const together = own.reduce((sum, r) => sum + (r.file === null ? 0 : covers(r)), 0);
		const showsMore = line.partOfLarger || together > Math.abs(line.amountCents) + RECEIPT_MATCH_CENTS;
		return own.map((r) => ({
			id: r.id,
			lineId: line.id,
			name: line.name,
			dayText: line.dayText,
			amountCents: line.amountCents,
			file: r.file,
			showsMore,
		}));
	});
}

type FundEnvelope = Envelope & { readonly cadence: { readonly kind: "custom" } };

const isFund = (envelope: Envelope): envelope is FundEnvelope =>
	envelope.kind === "fund" && envelope.cadence.kind === "custom";

/** A fund's report (MR-510): its spending, checks back and corrections from its first day, with what was left either side. */
function fundReport(
	snapshot: LedgerSnapshot,
	read: Reader,
	fund: FundEnvelope,
	today: IsoDate,
	query: BreakdownQuery,
	receipts: readonly Receipt[],
): BreakdownReport {
	const { start, end, cents: startCents } = fund.cadence;
	const to = earlier(query.to ?? today, today);
	const from = later(query.from ?? start, start);
	const period = { start, end };
	const all: BreakdownLine[] = [];
	let plannedLeftOut = 0;
	for (const entry of snapshot.ledger.entries) {
		const effect = entryEffect(fund, period, to, entry);
		// Money in tagged to a fund is savings paying checking back: the household's own business.
		if (effect === undefined || effect.kind === "paidBack") continue;
		if (entry.status === "planned") {
			if (compareDates(entry.date, from) >= 0) plannedLeftOut += 1;
			continue;
		}
		all.push(lineOf(entry, read(entry), effect.kind === "returned" ? "returned" : "spent", effect.cents));
	}
	for (const correction of fund.corrections ?? []) {
		if (compareDates(correction.date, start) < 0 || compareDates(correction.date, to) > 0) continue;
		all.push({
			id: correction.id,
			date: correction.date,
			dayText: dayText(correction.date),
			name: BREAKDOWN_WORDS.adjustment,
			kind: "adjustment",
			amountCents: -correction.cents,
			partOfLarger: false,
		});
	}
	all.sort(oldestFirst);
	const before = all.filter((l) => compareDates(l.date, from) < 0);
	const lines = all.filter((l) => compareDates(l.date, from) >= 0);
	// What left the fund is below zero and a correction that put money back is above it, so the sum is the change.
	const opening = before.reduce((left, l) => left + l.amountCents, startCents);
	const spent = sizeOf(lines, "spent");
	const returned = sizeOf(lines, "returned");
	const adjusted = -lines.filter((l) => l.kind === "adjustment").reduce((sum, l) => sum + l.amountCents, 0);
	const { tally } = fundTally({ start: opening, spent, returned, paidBack: 0, adjusted });
	return {
		title: fund.name,
		periodText: compareDates(to, start) < 0 ? `Up to ${dayText(to)}` : periodText(from, later(to, from)),
		lines,
		figures: [
			{
				label: compareDates(from, start) > 0 ? `Left before ${dayText(from)}` : "Started with",
				cents: opening,
			},
			{ label: "Spent", cents: spent },
			...(returned === 0 ? [] : [{ label: "Given back", cents: returned }]),
			...(adjusted === 0
				? []
				: [{ label: adjusted > 0 ? "Adjustments" : "Adjustments added", cents: Math.abs(adjusted) }]),
			tally < 0 ? { label: "Over by", cents: -tally } : { label: "Left", cents: tally },
		],
		plannedLeftOut,
		receipts: receiptsOf(lines, snapshot, read, receipts),
	};
}

/** The figure after a tag's `:`, also with a thousands comma or the sentence's punctuation; nothing when it names none. */
function typedCents(part: string): number | undefined {
	// eslint-disable-next-line security/detect-unsafe-regex -- anchored; runs on one short tag
	const figure = /^:\$?\d+(?:\.\d{1,2})?/.exec(part.replaceAll(",", ""))?.[0];
	return figure === undefined ? undefined : (partCents(figure) ?? 0);
}

/** What is typed for the tag in one piece of writing, added up; nothing when no figure is. */
function typedShare(text: string, key: string): number | undefined {
	let typed: number | undefined;
	for (const tag of noteTags(text)) {
		if (tagKey(tag.name) !== key) continue;
		const cents = typedCents(tag.part);
		if (cents !== undefined) typed = (typed ?? 0) + cents;
	}
	return typed;
}

/**
 * The share of a line a tag takes: what is typed in the line's note, else in the person's note on it, else all of it, never
 * more than all. A second, bare mention never widens a typed share: that would show more of the purchase than was tagged.
 */
function tagShare(entry: ForecastEntry, read: Readable, key: string): number {
	const size = Math.abs(entry.amountCents);
	return Math.min(typedShare(read.own, key) ?? typedShare(read.userNote, key) ?? size, size);
}

const carries = (text: string, key: string): boolean =>
	noteTags(text).some((tag) => tagKey(tag.name) === key);

/** A tag's report (MR-511): every line up to today that carries exactly that word. None at all reads as not there. */
function tagReport(
	snapshot: LedgerSnapshot,
	read: Reader,
	key: string,
	label: string,
	today: IsoDate,
	query: BreakdownQuery,
	receipts: readonly Receipt[],
): BreakdownReport | undefined {
	const to = earlier(query.to ?? today, today);
	const lines: BreakdownLine[] = [];
	let plannedLeftOut = 0;
	for (const entry of snapshot.ledger.entries) {
		if (entry.amountCents === 0 || compareDates(entry.date, to) > 0) continue;
		if (query.from !== undefined && compareDates(entry.date, query.from) < 0) continue;
		const readable = read(entry);
		if (readable.moved || !carries(readable.text, key)) continue;
		if (entry.status === "planned") {
			plannedLeftOut += 1;
			continue;
		}
		const kind = entry.amountCents < 0 ? "spent" : "back";
		const share = tagShare(entry, readable, key);
		if (share > 0) lines.push(lineOf(entry, readable, kind, share));
	}
	lines.sort(oldestFirst);
	const spent = sizeOf(lines, "spent");
	const back = sizeOf(lines, "back");
	const total =
		back > spent
			? { label: "Came back more than spent", cents: back - spent }
			: { label: "Total", cents: spent - back };
	const from = query.from ?? lines.at(0)?.date ?? to;
	const words = label.slice(1).replace(/[_-]+/g, " ");
	return {
		title: `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`,
		periodText: periodText(from, later(to, from)),
		lines,
		figures: [
			...(back === 0
				? []
				: [
						{ label: "Spent", cents: spent },
						{ label: "Came back", cents: back },
					]),
			total,
		],
		plannedLeftOut,
		receipts: receiptsOf(lines, snapshot, read, receipts),
	};
}

/** The words that already mean something else, so they are not offered as tags: envelopes, people and `#none`, `#private`. */
function takenWords(snapshot: LedgerSnapshot): ReadonlySet<string> {
	const { envelopes, owners } = snapshot.tagVocabulary;
	return new Set(
		[
			...envelopes.map((e) => e.tag),
			...snapshot.ledger.envelopes.map((e) => e.tag),
			...owners.map((o) => o.tag),
			...(snapshot.tagVocabulary.debts ?? []).map((debt) => debt.tag),
			NO_ENVELOPE_TAG,
			"private",
		].map(tagKey),
	);
}

/** Every free tag on a line up to today that the viewer may read and that isn't only planned, by its compared word. */
function tagsOf(snapshot: LedgerSnapshot, read: Reader, today: IsoDate): ReadonlyMap<string, string> {
	const taken = takenWords(snapshot);
	const found = new Map<string, string>();
	for (const entry of snapshot.ledger.entries) {
		if (entry.status === "planned" || entry.amountCents === 0 || compareDates(entry.date, today) > 0)
			continue;
		const readable = read(entry);
		if (readable.moved) continue;
		for (const tag of noteTags(readable.text)) {
			const key = tagKey(tag.name);
			if (!taken.has(key) && !found.has(key)) found.set(key, `#${tag.name.toLowerCase()}`);
		}
	}
	return found;
}

/** The page: what can be picked, and the report for what was. `extras` are the Worker's bank names and hidden marks. */
export function breakdownPage(
	snapshot: LedgerSnapshot,
	now: Date,
	query: BreakdownQuery,
	extras: readonly FindExtra[] = [],
	receipts: readonly Receipt[] = [],
): BreakdownPage {
	const today = dateInZone(now, snapshot.timeZone);
	const read = readerOf(snapshot, extras);
	// A fund that hasn't started has nothing to report; another person's private one is not the viewer's to send.
	const funds = snapshot.ledger.envelopes
		.filter(isFund)
		.filter((e) => !e.private || e.createdBy === snapshot.viewerId)
		.filter((e) => compareDates(e.cadence.start, today) <= 0);
	const tags = tagsOf(snapshot, read, today);
	const page: BreakdownPage = {
		today,
		funds: funds.map((e) => ({
			id: e.id,
			name: e.closedOn !== undefined && compareDates(e.closedOn, today) <= 0 ? `${e.name} (closed)` : e.name,
		})),
		tags: [...tags]
			.map(([key, label]) => ({ key, label }))
			.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
	};
	const { pick } = query;
	if (pick === undefined) return page;
	if (pick.kind === "fund") {
		const fund = funds.find((e) => e.id === pick.id);
		if (fund === undefined) return { ...page, notFound: true };
		return { ...page, report: fundReport(snapshot, read, fund, today, query, receipts) };
	}
	const key = tagKey(pick.tag.replace(/^#+/, ""));
	const label = tags.get(key);
	const report =
		label === undefined ? undefined : tagReport(snapshot, read, key, label, today, query, receipts);
	return report === undefined ? { ...page, notFound: true } : { ...page, report };
}
