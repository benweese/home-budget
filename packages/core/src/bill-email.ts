/**
 * Reading a forwarded bill email (MR-340): the amount due and the due date, found by their own words, never guessed. Pure:
 * the Worker's email handler (`apps/worker/src/email/`) reads the message, calls this and decides what to write.
 *
 * Only an amount that sits right after a label that means "pay this" counts ("amount due", "total due", "balance due",
 * "payment of", "autopay of ..."). A dollar figure anywhere else (an offer, a discount, a past payment) is never read as the
 * bill. If two labelled amounts disagree, or a "past due", "previous" or "minimum" figure differs from the main one, there is
 * no result: a wrong amount on a bill is worse than asking.
 */

import { daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
/** An amount over this many cents ($100,000.00) is not a household bill: no result. */
export const BILL_MAX_CENTS = 10_000_000;

/** A bill's due date as the email wrote it: the year may be missing ("Dec 15"). */
export interface BillDue {
	readonly month: number;
	readonly day: number;
	readonly year?: number;
}

export type BillParse =
	| { readonly ok: true; readonly amountCents: number; readonly due?: BillDue }
	| {
			readonly ok: false;
			readonly reason: "no-amount" | "ambiguous-amount" | "zero-amount" | "too-large";
	  };

const ENTITIES: Readonly<Record<string, string>> = {
	amp: "&",
	nbsp: " ",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	dollar: "$",
};

function decodeEntity(whole: string, body: string): string {
	const named = ENTITIES[body.toLowerCase()];
	if (named !== undefined) return named;
	const code = /^#x([0-9a-f]{1,6})$/i.exec(body)?.at(1);
	const dec = /^#(\d{1,7})$/.exec(body)?.at(1);
	const point = code !== undefined ? parseInt(code, 16) : dec !== undefined ? Number(dec) : undefined;
	if (point === undefined || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return whole;
	return String.fromCodePoint(point);
}

/** At most this many characters of a message body are ever read: a bill is a few kilobytes, a bomb is not. */
export const BILL_MAX_TEXT_CHARS = 100_000;
/** A tag longer than this (between `<` and `>`) is not a tag: its `<` is plain text. */
const MAX_TAG_CHARS = 2000;
const RAW_TEXT_OPEN = /<(script|style)\b/iy;
const SCRIPT_CLOSE = /<\/script\s*>/gi;
const STYLE_CLOSE = /<\/style\s*>/gi;

/** The index just past the `>` of a tag that starts at `from` (a `<`), or -1 when it is not a tag. One bounded forward scan. */
function tagEnd(html: string, from: number): number {
	const stop = Math.min(html.length, from + MAX_TAG_CHARS);
	for (let i = from + 1; i < stop; i++) {
		const c = html.charCodeAt(i);
		if (c === 62) return i + 1;
		if (c === 60) return -1;
	}
	return -1;
}

/**
 * Strips scripts, styles, comments and tags in ONE linear pass (each `<` is looked at once and scans a bounded distance), so no
 * input can make it quadratic. An unclosed script, style or comment drops the rest, as a browser would.
 */
function stripMarkup(html: string): string {
	const out: string[] = [];
	let at = 0;
	for (;;) {
		const lt = html.indexOf("<", at);
		if (lt === -1) {
			out.push(html.slice(at));
			break;
		}
		out.push(html.slice(at, lt));
		if (html.startsWith("<!--", lt)) {
			const close = html.indexOf("-->", lt + 4);
			out.push(" ");
			if (close === -1) break;
			at = close + 3;
			continue;
		}
		RAW_TEXT_OPEN.lastIndex = lt;
		const raw = RAW_TEXT_OPEN.exec(html)?.at(1)?.toLowerCase();
		if (raw !== undefined) {
			const closer = raw === "script" ? SCRIPT_CLOSE : STYLE_CLOSE;
			closer.lastIndex = lt;
			const found = closer.exec(html);
			out.push(" ");
			if (found === null) break;
			at = found.index + found[0].length;
			continue;
		}
		const end = tagEnd(html, lt);
		if (end === -1) {
			out.push("<");
			at = lt + 1;
		} else {
			out.push(" ");
			at = end;
		}
	}
	return out.join("");
}

/** An HTML body as plain words: scripts and styles dropped, tags become spaces, the usual entities decoded. Linear time. */
export function htmlToText(html: string): string {
	return stripMarkup(html.slice(0, BILL_MAX_TEXT_CHARS * 2)).replace(
		/&(#x?[0-9a-f]{1,8}|[a-z]{1,10});/gi,
		decodeEntity,
	);
}

/**
 * The words a bill is read from: the plain-text part when it has any, else the HTML part as text. Quote marks of a forwarded
 * message ("> ") are dropped and every run of white space becomes one space.
 */
export function billText(text: string | undefined, html?: string): string {
	const plain = (text ?? "").slice(0, BILL_MAX_TEXT_CHARS).trim();
	const source =
		plain !== "" ? plain : html === undefined ? "" : htmlToText(html.slice(0, BILL_MAX_TEXT_CHARS));
	return (
		source
			.slice(0, BILL_MAX_TEXT_CHARS)
			// eslint-disable-next-line security/detect-unsafe-regex -- anchored per line, bounded by the line; runs on one email body
			.replace(/^[ \t]*(?:>[ \t]*)+/gm, "")
			.replace(/\s+/g, " ")
			.trim()
	);
}

// A dollar amount: "$84.12", "$1,234.56", "$84". No third decimal, no "$12.5", no "$12,34".
const MONEY = String.raw`\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d|[.,]\d)`;
const GAP = String.raw`(?:\s|[:*\-\u2212–—(]|\bis\b)*`;
const LABELS = [
	"total amount due",
	"amount due",
	"total due",
	"balance due",
	"amount owed",
	"payment of",
	"autopay of",
	"auto-pay of",
	"automatic payment of",
].join("|");
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants, never from input
const LABELLED = new RegExp(String.raw`\b(${LABELS})(${GAP})${MONEY}`, "gi");
/** A sign or opening bracket right before the "$": a negative figure (a credit), never owed. */
const NEGATIVE_GAP = /[-\u2212(]$/;
/** "CR" or "credit" right after an amount: a credit balance, never owed. */
const CREDIT_AFTER = /^\s?(?:cr\b|credit\b)/i;
/** Words just before a label that make its amount a different figure: not the bill to pay now. */
const OTHER_BEFORE = /\b(?:past|previous|prior|last|minimum|overdue|late)\b[^.]{0,12}$/i;
/** Words just after an amount that make it money already paid or a perk. */
const PAID_AFTER =
	/^[^.]{0,40}\b(?:was|has been|have been)\s+(?:received|processed|posted|applied|made|credited)\b/i;
const PERK_AFTER = /^\s*(?:off|back|discount|credit|rebate|bonus|reward|savings|cashback)\b/i;

function cents(whole: string, fraction: string | undefined): number {
	return Number(whole.replace(/,/g, "")) * 100 + (fraction === undefined ? 0 : Number(fraction));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;

const MONTH_NAME = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const WEEKDAY = String.raw`(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?,?\s+)?`;
const DATE_LABELS = [
	String.raw`payment due(?: date)?`,
	String.raw`due(?: date| on| by)?`,
	String.raw`pay by`,
	String.raw`autopay date`,
	String.raw`will be (?:drawn|drafted|debited|withdrawn|charged|deducted)(?: from your (?:bank )?account)? on`,
].join("|");
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants, never from input
const DATED = new RegExp(
	String.raw`\b(?:${DATE_LABELS})${GAP}${WEEKDAY}(?:(\d{4})-(\d{2})-(\d{2})(?!\d)|(\d{1,2})/(\d{1,2})(?:/(\d{4}|\d{2}))?(?![\d/])|${MONTH_NAME}\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?!\d)(?:,?\s+(\d{4})(?!\d))?)`,
	"gi",
);

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function validDue(month: number, day: number, year: number | undefined): BillDue | undefined {
	const longest = DAYS_IN_MONTH[month - 1];
	if (longest === undefined || day < 1 || day > longest) return undefined;
	if (year === undefined) return { month, day };
	const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
	return isIsoDate(iso) ? { month, day, year } : undefined;
}

/** "03/04": both parts could be the month, so the day is unknown (US or not). Equal parts ("03/03") are the same either way. */
function isAmbiguousSlash(a: number, b: number): boolean {
	return a <= 12 && b <= 12 && a !== b;
}

function dueFrom(m: RegExpExecArray): BillDue | undefined {
	if (m[1] !== undefined) return validDue(Number(m[2]), Number(m[3]), Number(m[1]));
	if (m[4] !== undefined) {
		const y = m[6];
		return validDue(
			Number(m[4]),
			Number(m[5]),
			y === undefined ? undefined : y.length === 2 ? 2000 + Number(y) : Number(y),
		);
	}
	const name = m[7]?.slice(0, 3).toLowerCase();
	const month = MONTHS.findIndex((x) => x === name) + 1;
	if (month === 0) return undefined;
	return validDue(month, Number(m[8]), m[9] === undefined ? undefined : Number(m[9]));
}

const dueKey = (d: BillDue): string => `${String(d.year ?? "")}-${String(d.month)}-${String(d.day)}`;

/** The one due date the text names, or undefined when it names none or more than one (never a guess). */
function findDue(text: string): BillDue | undefined {
	const found = new Map<string, BillDue>();
	for (const m of text.matchAll(DATED)) {
		// A date that could be read two ways poisons the lot: no date, so a person is asked.
		if (m[4] !== undefined && isAmbiguousSlash(Number(m[4]), Number(m[5]))) return undefined;
		const due = dueFrom(m);
		if (due !== undefined) found.set(dueKey(due), due);
	}
	// Two dates, one with a year and one without, that are the same day are one date.
	const all = [...found.values()];
	const first = all.at(0);
	if (first === undefined) return undefined;
	const same = all.every((d) => d.month === first.month && d.day === first.day);
	const years = new Set(all.flatMap((d) => (d.year === undefined ? [] : [d.year])));
	if (!same || years.size > 1) return undefined;
	return all.find((d) => d.year !== undefined) ?? first;
}

/**
 * Reads a bill from an email's body. `text` is the plain part, `html` the HTML part (used when there is no plain text). The
 * amount is whole cents, never a float. No result (with the reason) when no labelled amount is found, when two disagree, when the
 * amount is zero or more than {@link BILL_MAX_CENTS}. The due date is optional: a bill with no readable single date still
 * has its amount, and the caller will not write it without a date.
 */
export function parseBillEmail(text: string | undefined, html?: string): BillParse {
	const words = billText(text, html);
	const main = new Set<number>();
	const other = new Set<number>();
	let credit = false;
	for (const m of words.matchAll(LABELLED)) {
		const amount = cents(m[3] ?? "0", m[4]);
		const before = words.slice(Math.max(0, m.index - 24), m.index);
		const after = words.slice(m.index + m[0].length, m.index + m[0].length + 80);
		if (NEGATIVE_GAP.test(m[2] ?? "") || CREDIT_AFTER.test(after)) {
			credit = true;
			continue;
		}
		if (PERK_AFTER.test(after)) continue;
		if (OTHER_BEFORE.test(before) || PAID_AFTER.test(after)) other.add(amount);
		else main.add(amount);
	}
	const [only, ...rest] = [...main];
	if (only === undefined) return { ok: false, reason: "no-amount" };
	if (rest.length > 0 || credit) return { ok: false, reason: "ambiguous-amount" };
	if ([...other].some((amount) => amount !== only)) return { ok: false, reason: "ambiguous-amount" };
	if (only === 0) return { ok: false, reason: "zero-amount" };
	if (only > BILL_MAX_CENTS) return { ok: false, reason: "too-large" };
	const due = findDue(words);
	return due === undefined ? { ok: true, amountCents: only } : { ok: true, amountCents: only, due };
}

// ---------------------------------------------------------------------------------------------------------------
// The "write or check" threshold

/** A parsed bill more than this percent away from the last actual is checked by a person first. */
export const BILL_CHECK_PERCENT = 50;
/** ... and only when it is also more than this many cents away ($100.00). Both must hold. */
export const BILL_CHECK_MIN_CENTS = 10_000;

/**
 * Whether a bill that differs from what is expected needs a person to confirm it: **more than 50% and more than $100.00**
 * away (both strictly; exactly 50% or exactly $100.00 is still written). Compared in whole cents on the sizes, never on a
 * float. An expected size of 0 has no percent to compare, so only the dollars decide.
 */
export function billNeedsCheck(newCents: number, expectedCents: number): boolean {
	const was = Math.abs(expectedCents);
	const delta = Math.abs(Math.abs(newCents) - was);
	return delta * 100 > was * BILL_CHECK_PERCENT && delta > BILL_CHECK_MIN_CENTS;
}

// ---------------------------------------------------------------------------------------------------------------
// Which recurring item it is

/** A recurring item as the matcher sees it. `amountCents` is signed like the item (money out is negative). */
export interface BillItem {
	readonly id: string;
	/** The item's own name first, then any other words that mean the same vendor (merchant names, alias text). */
	readonly names: readonly string[];
	readonly amountCents: number;
	/** What the last posted entry for the item cost, signed like the item. Missing: the item's own amount stands in. */
	readonly lastActualCents?: number;
	/** The day of the month the item falls on, or "last"; none for a weekly item. */
	readonly day: number | "last" | undefined;
	readonly unit: "week" | "month" | "year";
	readonly paycheck: boolean;
}

export type BillCheckWhy = "no-date" | "date-far" | "big-change";

export type BillMatch =
	| { readonly kind: "none" }
	| { readonly kind: "ambiguous" }
	| {
			readonly kind: "match";
			readonly itemId: string;
			/** "YYYY-MM": the month whose occurrence the amount is for (the due date's month). */
			readonly month: string;
			readonly due: IsoDate | undefined;
			/** What the item usually costs, as a size (last actual, else its own amount). */
			readonly expectedCents: number;
			/** `set` = safe to write; `check` = a person confirms first, and why. */
			readonly verdict: "set" | { readonly check: BillCheckWhy };
	  };

/** Words only: lower case, "&" as "and", every other mark a space. */
export function billWords(text: string): string {
	return text
		.toLowerCase()
		.replace(/&/g, " and ")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

/**
 * A name with fewer letters than this (spaces and marks not counted, after {@link billWords}) is too common to find a vendor
 * by: it never matches. A three-letter utility ("LES") can match as a whole word.
 */
export const BILL_MIN_NAME_LENGTH = 3;

/**
 * Three-letter (or shorter) words that are too common in a bill email to find a vendor by: a name that is exactly one of
 * them never matches by itself ("Gas" alone, "Pay", "Inc"). Inside a longer name ("The Gas Co") they are only words.
 */
export const BILL_STOP_NAMES: readonly string[] = [
	"the",
	"and",
	"for",
	"you",
	"our",
	"inc",
	"llc",
	"ltd",
	"pay",
	"due",
	"gas",
	"com",
	"net",
	"www",
	"new",
	"all",
	"not",
];

/** How far from the item's own day (in days) a due date may fall and still be "its" bill. */
export const BILL_DAY_TOLERANCE = 10;
/** The tighter nearness that tells two items of one vendor apart. */
export const BILL_PICK_DAY_TOLERANCE = 5;

/** Only a monthly or yearly item that takes money out and is not a paycheck can be a bill. */
function canBeBill(item: BillItem): boolean {
	return item.unit !== "week" && item.amountCents < 0 && !item.paycheck;
}

/** How many of these items {@link matchBill} can compare an email with (a count only: it says nothing about any one item). */
export function countBillCandidates(items: readonly BillItem[]): number {
	return items.filter(canBeBill).length;
}

function hasName(words: string, item: BillItem): boolean {
	const hay = ` ${words} `;
	return item.names.some((name) => {
		const w = billWords(name);
		return (
			w.replace(/ /g, "").length >= BILL_MIN_NAME_LENGTH &&
			!BILL_STOP_NAMES.includes(w) &&
			hay.includes(` ${w} `)
		);
	});
}

function monthLength(year: number, month: number): number {
	for (let day = 31; day > 28; day--) {
		if (isIsoDate(`${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`)) return day;
	}
	return 28;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** The calendar day a due date names: its own year, else the year that lands it nearest to `today`. */
export function resolveDue(due: BillDue, today: IsoDate): IsoDate | undefined {
	const year = Number(today.slice(0, 4));
	const options = (due.year === undefined ? [year - 1, year, year + 1] : [due.year])
		.map((y) => `${String(y).padStart(4, "0")}-${pad(due.month)}-${pad(due.day)}`)
		.filter(isIsoDate)
		.map((iso) => ({ iso, gap: Math.abs(daysBetween(today, iso)) }))
		.sort((a, b) => a.gap - b.gap);
	return options.at(0)?.iso;
}

/** How many days a due date is from the item's own day in the same month (the month's last day for "last"). */
function dayGap(due: IsoDate, day: number | "last"): number {
	const year = Number(due.slice(0, 4));
	const month = Number(due.slice(5, 7));
	const last = monthLength(year, month);
	const target = day === "last" ? last : Math.min(day, last);
	return Math.abs(Number(due.slice(8, 10)) - target);
}

const expectedOf = (item: BillItem): number => Math.abs(item.lastActualCents ?? item.amountCents);

/**
 * Which recurring item a bill is for, and whether it is safe to write.
 *
 * - The vendor decides: an item is a candidate only when one of its names appears, as whole words, in `haystack` (the email's
 *   subject and body). Only monthly and yearly items that take money out and are not paychecks are candidates.
 * - Two or more candidates are narrowed first by the date being within {@link BILL_PICK_DAY_TOLERANCE} days of the item's day,
 *   then by the amount being within 50% of what it usually costs; anything but exactly one left is `ambiguous`.
 * - The date and amount then confirm the one candidate: no readable date, a date more than {@link BILL_DAY_TOLERANCE} days
 *   from the item's day, or an amount that {@link billNeedsCheck} flags makes a `check`, never a write.
 */
export function matchBill(input: {
	readonly haystack: string;
	readonly amountCents: number;
	readonly due: BillDue | undefined;
	readonly today: IsoDate;
	readonly items: readonly BillItem[];
}): BillMatch {
	const words = billWords(input.haystack);
	const dueDay = input.due === undefined ? undefined : resolveDue(input.due, input.today);
	let candidates = input.items.filter((i) => canBeBill(i) && hasName(words, i));
	if (candidates.length === 0) return { kind: "none" };
	if (candidates.length > 1) {
		if (dueDay !== undefined) {
			candidates = candidates.filter(
				(i) => i.day !== undefined && dayGap(dueDay, i.day) <= BILL_PICK_DAY_TOLERANCE,
			);
		}
		candidates = candidates.filter((i) => !billNeedsCheckPercent(input.amountCents, expectedOf(i)));
	}
	const [item, ...others] = candidates;
	if (item === undefined || others.length > 0) return { kind: "ambiguous" };
	const expected = expectedOf(item);
	const verdict = verdictFor(item, dueDay, input.amountCents, expected);
	return {
		kind: "match",
		itemId: item.id,
		month: dueDay === undefined ? "" : dueDay.slice(0, 7),
		due: dueDay,
		expectedCents: expected,
		verdict,
	};
}

function verdictFor(
	item: BillItem,
	dueDay: IsoDate | undefined,
	amountCents: number,
	expected: number,
): "set" | { readonly check: BillCheckWhy } {
	if (dueDay === undefined) return { check: "no-date" };
	if (item.day === undefined || dayGap(dueDay, item.day) > BILL_DAY_TOLERANCE) return { check: "date-far" };
	if (billNeedsCheck(amountCents, expected)) return { check: "big-change" };
	return "set";
}

/** True when the amount is more than {@link BILL_CHECK_PERCENT}% away from expected (the narrowing test; no dollar floor). */
function billNeedsCheckPercent(newCents: number, expectedCents: number): boolean {
	const was = Math.abs(expectedCents);
	const delta = Math.abs(Math.abs(newCents) - was);
	return delta * 100 > was * BILL_CHECK_PERCENT;
}
