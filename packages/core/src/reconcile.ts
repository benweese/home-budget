/**
 * Reconcile, part one: matching the checking account's bank items to the record's entries. Four passes, each item
 * used once; then what's left over on either side. Pure: the bank items and entries come in
 * as arguments, and nothing is written here.
 */

import { readTransferLine, mortgageNoteKind, type AccountRow } from "./accounts.ts";
import { addDays, daysBetween, parseIsoDate, type IsoDate } from "./dates.ts";
import {
	matchLine,
	matchWords,
	MOVEMENT_KINDS,
	purchaseDate,
	wordsMatch,
	type AliasRow,
	type BankLineWords,
	type MovementRow,
} from "./matching.ts";
import { fallbackNoteWords, resolveMerchant, sameCanonical } from "./merchants.ts";
import { stripNoteTags } from "./tags.ts";

/** How far (in days) an entry may sit from its bank item's dates and still match. */
export const RECONCILE_TOLERANCE_DAYS = 3;
/** How far back a run looks at least: today and the 13 days before. */
export const RECONCILE_LOOKBACK_DAYS = 14;

/** A checking-account transaction from the bank (integer cents; negative = money out). */
export interface BankItem {
	readonly id: string;
	readonly amountCents: number;
	readonly description: string;
	/** The canonical merchant this line resolved to (`canonicalizeAll` + `withCanonical`), when it did. */
	readonly canonical?: string;
	/**
	 * The day the bank posted it (missing while pending). The bank's "transacted" date isn't used: it's often just the
	 * posted date, so matching also counts a card line's own purchase date ({@link purchaseDate}); placement never does.
	 */
	readonly posted?: IsoDate;
	readonly pending: boolean;
}

/** What reconcile needs from an entry in the record. */
export interface RecordEntry {
	readonly id: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly note: string;
	/** The canonical merchant this note resolved to (`canonicalizeAll` + `withCanonical`), when it did. */
	readonly canonical?: string;
}

/**
 * A bank line the record already knows by the bank's own id (MR-496): which entry it was while pending, and whether a
 * person has since removed that entry.
 */
export interface BankLink {
	readonly bankLineId: string;
	readonly entryId: string;
	/** A person removed the entry on the Ledger: the line is never added again while the bank still shows it pending. */
	readonly removed: boolean;
}

/** The household's matching tables and words. */
export interface MatchContext {
	readonly aliases: readonly AliasRow[];
	readonly movements: readonly MovementRow[];
	readonly words: BankLineWords;
	readonly accounts: readonly AccountRow[];
	readonly mortgageWords: readonly string[];
}

/** The days a run reports on (both inclusive), and today. */
export interface ReconcileWindow {
	readonly from: IsoDate;
	readonly to: IsoDate;
	readonly today: IsoDate;
}

/** A bank item matched to an entry. A split pairs 2–3 bank items with one entry, one pair each. */
export interface MatchedPair<T extends RecordEntry> {
	readonly bank: BankItem;
	readonly entry: T;
	/** `exact`: amount + merchant; `amount`: amount only; `split`: part of 2–3 bank items adding up to the entry. */
	readonly how: "exact" | "amount" | "split";
	readonly gapDays: number;
	/** For a split: how many bank items make up the entry. */
	readonly parts?: number;
}

/** The same merchant at another amount. */
export interface AmountDiffers<T extends RecordEntry> {
	readonly bank: BankItem;
	readonly entry: T;
	/** Bank − entry, in cents. */
	readonly diffCents: number;
	readonly gapDays: number;
}

/** The result of matching. Missing and extra list only items dated inside the window. */
export interface ReconcileMatch<T extends RecordEntry> {
	readonly matched: MatchedPair<T>[];
	readonly amountDiffers: AmountDiffers<T>[];
	/** Bank items with no entry. */
	readonly missing: BankItem[];
	/** Entries with no bank item. */
	readonly extra: T[];
}

/** The day a bank item counts on: when it posted, else (pending) today. */
const bankDate = (item: BankItem, today: IsoDate): IsoDate => item.posted ?? today;

/** A date as a whole-day number, so a gap is a subtraction instead of date parsing. */
const EPOCH = parseIsoDate("1970-01-01");
export const dayNumber = (date: IsoDate): number => daysBetween(EPOCH, date);

/**
 * The day numbers a bank item can sit on: the day it counts on (posted, or today while pending), and a card line's
 * purchase date, so an entry typed on its purchase day is found however late the bank posts.
 */
export function bankDays(item: BankItem, today: IsoDate, words: BankLineWords): readonly number[] {
	const counted = bankDate(item, today);
	const bought = purchaseDate(item.description, counted, words);
	return bought ? [dayNumber(counted), dayNumber(bought)] : [dayNumber(counted)];
}

/** The first index of `rows` (sorted by day) whose day is at least `day`. */
function firstFrom(rows: readonly { readonly day: number }[], day: number): number {
	let lo = 0;
	let hi = rows.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if ((rows.at(mid)?.day ?? Infinity) < day) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/**
 * Keys worked out for one household's tables, kept while that context lives (the tables must not be changed in place
 * meanwhile; a change is a new context): a run asks for the same bank line's key
 * once per entry it could pair with, and each key scans every alias.
 */
const keyCaches = new WeakMap<
	MatchContext,
	{ text: Map<string, string>; bank: Map<BankItem, string>; source: Map<BankItem, string> }
>();
function cachesOf(ctx: MatchContext): {
	text: Map<string, string>;
	bank: Map<BankItem, string>;
	source: Map<BankItem, string>;
} {
	const known = keyCaches.get(ctx);
	if (known) return known;
	const made = {
		text: new Map<string, string>(),
		bank: new Map<BankItem, string>(),
		source: new Map<BankItem, string>(),
	};
	keyCaches.set(ctx, made);
	return made;
}

/** A text's merchant or money movement, as a key without spaces. A text that is a movement's name is that movement. */
function textKey(text: string, amountCents: number, ctx: MatchContext): string {
	const cache = cachesOf(ctx).text;
	const id = `${String(amountCents)}|${text}`;
	const known = cache.get(id);
	if (known !== undefined) return known;
	const made = readTextKey(text, amountCents, ctx);
	cache.set(id, made);
	return made;
}

function readTextKey(text: string, amountCents: number, ctx: MatchContext): string {
	const named = MOVEMENT_KINDS.find((kind) => kind === matchWords(text).join(" "));
	if (named) return named;
	const read = matchLine(text, amountCents, ctx.aliases, ctx.movements, ctx.words);
	if (read.kind === "movement") return read.movement;
	if (!read.alias && mortgageNoteKind(text, amountCents, ctx.movements, ctx.mortgageWords) === "set-aside") {
		return "set-aside";
	}
	return matchWords(read.merchant).join("");
}

/**
 * A bank line's key: a trust or savings transfer by its account (for the trust, also whether the memo has a mortgage
 * word), else as any other text.
 */
function bankKey(item: BankItem, ctx: MatchContext): string {
	const cache = cachesOf(ctx).bank;
	const known = cache.get(item);
	if (known !== undefined) return known;
	const made = readBankKey(item, ctx);
	cache.set(item, made);
	return made;
}

function readBankKey(item: BankItem, ctx: MatchContext): string {
	const transfer = readTransferLine(
		item.description,
		item.amountCents,
		ctx.accounts,
		ctx.words,
		ctx.mortgageWords,
	);
	if (transfer) return transfer.kind === "set-aside" ? "set-aside" : transfer.movement;
	return textKey(item.description, item.amountCents, ctx);
}

/** Whether an alias or a money movement says what a note is. */
function resolvesToTable(note: string, amountCents: number, ctx: MatchContext): boolean {
	return resolveMerchant(note, ctx.aliases, ctx.movements, {
		amountCents,
		words: ctx.words,
		accounts: ctx.accounts,
		mortgageWords: ctx.mortgageWords,
	}).resolved;
}

/**
 * Same merchant? When both sides carry a canonical merchant, only that decides: equal is the same, different is
 * not. When either is missing (it resolved to nothing), the old way: the names agree as read here; or the note's
 * words (2+ characters, tags left out) appear as one unbroken run of the bank line's words, with or without its
 * one-character words. The bank may cut the note's last word short only where its line ends (trailing
 * one-character words aside). A note whose name is useless (a lone "&", just "Card", one letter) never pairs by
 * words, and a note like "H&M", whose only 2+ character word is "and", has to match all its words.
 */
function sameMerchant(item: BankItem, entry: RecordEntry, ctx: MatchContext): boolean {
	const canonical = sameCanonical(item.canonical, entry.canonical);
	if (canonical !== undefined) return canonical;
	const note = stripNoteTags(entry.note);
	const noteWords = fallbackNoteWords(note, ctx.words);
	// A useless name (a lone "&", just "Card") never pairs by words, unless an alias or a movement says what it is.
	if (noteWords === undefined && !resolvesToTable(note, entry.amountCents, ctx)) return false;
	const key = textKey(note, entry.amountCents, ctx);
	if (key !== "" && bankKey(item, ctx) === key) return true;
	if (noteWords === undefined) return false;
	const bankWords = matchWords(item.description);
	return (
		wordsMatch(
			noteWords,
			bankWords.filter((w) => w.length >= 2),
			true,
		) || wordsMatch(noteWords, bankWords, true)
	);
}

/**
 * A bank item's source, for grouping a deposit made in parts: a trust or savings transfer by its account (for the
 * trust, also whether the memo has a mortgage word), else its money movement or alias's merchant, else the first
 * three words of a card line's merchant part, or of any other line its first three words without digits (so
 * reference numbers don't split one payer). Other lines sharing those three words, such as transfers from accounts
 * not in the list, count as one source.
 */
function sourceKey(item: BankItem, ctx: MatchContext): string {
	const cache = cachesOf(ctx).source;
	const known = cache.get(item);
	if (known !== undefined) return known;
	const made = readSourceKey(item, ctx);
	cache.set(item, made);
	return made;
}

function readSourceKey(item: BankItem, ctx: MatchContext): string {
	const transfer = readTransferLine(
		item.description,
		item.amountCents,
		ctx.accounts,
		ctx.words,
		ctx.mortgageWords,
	);
	if (transfer) return transfer.kind === "set-aside" ? "set-aside" : transfer.movement;
	const read = matchLine(item.description, item.amountCents, ctx.aliases, ctx.movements, ctx.words);
	if (read.kind === "movement") return read.movement;
	if (read.alias) return matchWords(read.alias.merchant).join("");
	const card = read.segment !== item.description.trim();
	return matchWords(read.segment)
		.filter((w) => card || !/\d/.test(w))
		.slice(0, 3)
		.join(" ");
}

/** The first 2 or 3 items (in order) whose amounts add up to `wantCents`, or undefined. */
function partsAddingUp<T extends { readonly item: BankItem }>(
	list: readonly T[],
	wantCents: number,
): T[] | undefined {
	for (let a = 0; a < list.length; a++) {
		for (let b = a + 1; b < list.length; b++) {
			const x = list.at(a);
			const y = list.at(b);
			if (!x || !y) continue;
			if (x.item.amountCents + y.item.amountCents === wantCents) return [x, y];
			for (let c = b + 1; c < list.length; c++) {
				const z = list.at(c);
				if (z && x.item.amountCents + y.item.amountCents + z.item.amountCents === wantCents) return [x, y, z];
			}
		}
	}
	return undefined;
}

/**
 * Matches bank items to entries, each item used once. First, a line the record already knows by the bank's id (`known`,
 * MR-496) goes to its own entry whatever the amount, the name or the day say now, so a pending amount a person changed
 * is held instead of the line being added again; same sign only, and an entry with several known lines takes them only
 * while all are pending (once one posts, the passes below decide). Then four passes. In passes 1, 2 and 4, pairs are taken
 * closest dates first (then the earlier bank item, then the earlier entry):
 * 1. same amount and same merchant (`exact`);
 * 2. same amount (`amount`);
 * 3. 2–3 bank items from one source, same sign, adding up to an entry to the cent (`split`). Entries are taken in
 *    record order, sources in the bank's order, and the first 2–3 items (in order) that add up;
 * 4. same merchant, same sign, another amount (amount differs).
 *
 * Only pairs within {@link RECONCILE_TOLERANCE_DAYS} count. Pairs with neither side inside the window helped the
 * edges only and aren't returned, and missing / extra list only items dated inside the window.
 *
 * @param bankItems The checking account's transactions, in the bank's order.
 * @param entries The record's entries around the window.
 * @param window The days to report on, and today.
 * @param ctx The household's matching tables and words.
 * @param known The entry id each bank line id was last pending as.
 */
export function reconcileMatch<T extends RecordEntry>(
	bankItems: readonly BankItem[],
	entries: readonly T[],
	window: ReconcileWindow,
	ctx: MatchContext,
	known: ReadonlyMap<string, string> = new Map(),
): ReconcileMatch<T> {
	const bank = bankItems.map((item, index) => ({ item, index, used: false }));
	const record = entries.map((entry, index) => ({ entry, index, used: false }));
	type Bank = (typeof bank)[number];
	type Rec = (typeof record)[number];
	// Day numbers are worked out once. Only pairs within the tolerance can ever match, so each side keeps a list of
	// those (the bank's order, then the record's) with its gap, instead of every pass looking at every pair.
	const days = bank.map((b) => bankDays(b.item, window.today, ctx.words));
	const byDay = record
		.map((e) => ({ e, day: dayNumber(e.entry.date) }))
		.sort((x, y) => x.day - y.day || x.e.index - y.e.index);
	const near = new Map<Bank, { e: Rec; gap: number }[]>();
	const nearEntry = new Map<Rec, { b: Bank; gap: number }[]>();
	for (const b of bank) {
		const mine = days.at(b.index) ?? [];
		const lo = Math.min(...mine) - RECONCILE_TOLERANCE_DAYS;
		const hi = Math.max(...mine) + RECONCILE_TOLERANCE_DAYS;
		const list: { e: Rec; gap: number }[] = [];
		let at = firstFrom(byDay, lo);
		for (; at < byDay.length; at++) {
			const row = byDay.at(at);
			if (!row || row.day > hi) break;
			const gap = Math.min(...mine.map((d) => Math.abs(d - row.day)));
			if (gap > RECONCILE_TOLERANCE_DAYS) continue;
			list.push({ e: row.e, gap });
			const nearBanks = nearEntry.get(row.e);
			if (nearBanks) nearBanks.push({ b, gap });
			else nearEntry.set(row.e, [{ b, gap }]);
		}
		near.set(b, list);
	}
	const gapOf = (b: Bank, e: Rec): number => (near.get(b) ?? []).find((n) => n.e === e)?.gap ?? Infinity;
	const matched: MatchedPair<T>[] = [];
	const amountDiffers: AmountDiffers<T>[] = [];

	const pass = (
		fits: (item: BankItem, entry: T) => boolean,
		take: (b: Bank, e: Rec, gapDays: number) => void,
	): void => {
		const pairs: { b: Bank; e: Rec; gapDays: number }[] = [];
		for (const b of bank) {
			if (b.used) continue;
			for (const { e, gap } of near.get(b) ?? []) {
				if (!e.used && fits(b.item, e.entry)) pairs.push({ b, e, gapDays: gap });
			}
		}
		pairs.sort((x, y) => x.gapDays - y.gapDays || x.b.index - y.b.index || x.e.index - y.e.index);
		for (const p of pairs) {
			if (p.b.used || p.e.used) continue;
			p.b.used = true;
			p.e.used = true;
			take(p.b, p.e, p.gapDays);
		}
	};

	// The lines already known by their id, before anything can take their entry or them.
	const byId = new Map(record.map((e) => [e.entry.id, e]));
	const mine = new Map<Rec, Bank[]>();
	for (const b of bank) {
		const e = byId.get(known.get(b.item.id) ?? "");
		if (e === undefined || Math.sign(b.item.amountCents) !== Math.sign(e.entry.amountCents)) continue;
		mine.set(e, [...(mine.get(e) ?? []), b]);
	}
	for (const [e, list] of mine) {
		if (list.length > 1 && !list.every((b) => b.item.pending)) continue;
		const day = dayNumber(e.entry.date);
		e.used = true;
		for (const b of list) {
			b.used = true;
			const gapDays = Math.min(...(days.at(b.index) ?? []).map((d) => Math.abs(d - day)));
			const pair = { bank: b.item, entry: e.entry, gapDays };
			if (list.length > 1) matched.push({ ...pair, how: "split", parts: list.length });
			else if (b.item.amountCents === e.entry.amountCents) matched.push({ ...pair, how: "exact" });
			else amountDiffers.push({ ...pair, diffCents: b.item.amountCents - e.entry.amountCents });
		}
	}

	pass(
		(item, entry) => item.amountCents === entry.amountCents && sameMerchant(item, entry, ctx),
		(b, e, gapDays) => matched.push({ bank: b.item, entry: e.entry, how: "exact", gapDays }),
	);
	pass(
		(item, entry) => item.amountCents === entry.amountCents,
		(b, e, gapDays) => matched.push({ bank: b.item, entry: e.entry, how: "amount", gapDays }),
	);
	for (const e of record) {
		if (e.used) continue;
		const bySource = new Map<string, Bank[]>();
		const close = (nearEntry.get(e) ?? []).sort((x, y) => x.b.index - y.b.index);
		for (const { b } of close) {
			if (b.used || Math.sign(b.item.amountCents) !== Math.sign(e.entry.amountCents)) continue;
			const key = sourceKey(b.item, ctx);
			bySource.set(key, [...(bySource.get(key) ?? []), b]);
		}
		let found: Bank[] | undefined;
		for (const list of bySource.values()) {
			found = partsAddingUp(list, e.entry.amountCents);
			if (found) break;
		}
		if (!found) continue;
		e.used = true;
		for (const b of found) {
			b.used = true;
			matched.push({ bank: b.item, entry: e.entry, how: "split", gapDays: gapOf(b, e), parts: found.length });
		}
	}
	pass(
		(item, entry) =>
			Math.sign(item.amountCents) === Math.sign(entry.amountCents) && sameMerchant(item, entry, ctx),
		(b, e, gapDays) =>
			amountDiffers.push({
				bank: b.item,
				entry: e.entry,
				diffCents: b.item.amountCents - e.entry.amountCents,
				gapDays,
			}),
	);

	const inWindow = (date: IsoDate): boolean =>
		daysBetween(window.from, date) >= 0 && daysBetween(date, window.to) >= 0;
	const shown = (p: { readonly bank: BankItem; readonly entry: T }): boolean =>
		inWindow(bankDate(p.bank, window.today)) || inWindow(p.entry.date);
	return {
		matched: matched.filter(shown),
		amountDiffers: amountDiffers.filter(shown),
		missing: bank.filter((b) => !b.used && inWindow(bankDate(b.item, window.today))).map((b) => b.item),
		extra: record.filter((e) => !e.used && inWindow(e.entry.date)).map((e) => e.entry),
	};
}

/**
 * The entries a match can see: those dated within the tolerance of a bank item's days (or of the window), kept in
 * their order. Matching never pairs an entry further away, and `extra` lists only entries inside the window, so the
 * rest only cost time. A household's whole record can be thousands of entries; one run looks at a few weeks. An entry a
 * bank item is already known as (`known`) is kept however far off it sits.
 */
export function entriesInReach<T extends RecordEntry>(
	bankItems: readonly BankItem[],
	entries: readonly T[],
	window: ReconcileWindow,
	words: BankLineWords,
	known: ReadonlyMap<string, string> = new Map(),
): T[] {
	const all = [
		dayNumber(window.from),
		dayNumber(window.to),
		...bankItems.flatMap((item) => bankDays(item, window.today, words)),
	];
	const lo = Math.min(...all) - RECONCILE_TOLERANCE_DAYS;
	const hi = Math.max(...all) + RECONCILE_TOLERANCE_DAYS;
	const linked = new Set(bankItems.map((item) => known.get(item.id)));
	return entries.filter((e) => {
		const day = dayNumber(e.date);
		return (day >= lo && day <= hi) || linked.has(e.id);
	});
}

/** One-line counts for the run log. */
export interface ReconcileCounts {
	readonly matched: number;
	readonly amountDiffers: number;
	readonly missing: number;
	readonly extra: number;
	/** Pending bank items among the matched, amount-differs and missing ones. */
	readonly pending: number;
}

/** Counts each list of a match, and the pending bank items in it. */
export function reconcileCounts<T extends RecordEntry>(r: ReconcileMatch<T>): ReconcileCounts {
	const paired = [...r.matched, ...r.amountDiffers].filter((p) => p.bank.pending).length;
	return {
		matched: r.matched.length,
		amountDiffers: r.amountDiffers.length,
		missing: r.missing.length,
		extra: r.extra.length,
		pending: paired + r.missing.filter((b) => b.pending).length,
	};
}

/** The last day the bank has posted items for: the latest posted date of a non-pending item. */
export function postedThrough(bankItems: readonly BankItem[]): IsoDate | undefined {
	let latest: IsoDate | undefined;
	for (const item of bankItems) {
		if (item.pending || item.posted === undefined) continue;
		if (latest === undefined || daysBetween(latest, item.posted) > 0) latest = item.posted;
	}
	return latest;
}

/** The balance check's result: record − bank, in cents. */
export interface BalanceCheck {
	readonly diffCents: number;
	readonly ok: boolean;
}

/**
 * The bank's posted balance vs the record's end of the posted-through day ({@link postedThrough}).
 *
 * @param bankCents The bank's posted balance.
 * @param recordCents The record's balance at the end of the posted-through day.
 */
export function balanceCheck(bankCents: number, recordCents: number): BalanceCheck {
	const diffCents = recordCents - bankCents;
	return { diffCents, ok: diffCents === 0 };
}

/**
 * Where a run starts looking: the last good run's day (backfill after an outage), or the 1st of the month on a first
 * run, unless {@link RECONCILE_LOOKBACK_DAYS} back is earlier.
 *
 * @param today The run's day.
 * @param lastGood The day of the last good live run, if there was one.
 */
export function reconcileWindowStart(today: IsoDate, lastGood?: IsoDate): IsoDate {
	const lookback = addDays(today, -(RECONCILE_LOOKBACK_DAYS - 1));
	const start = lastGood ?? addDays(today, 1 - Number(today.slice(8, 10)));
	return daysBetween(start, lookback) < 0 ? lookback : start;
}
