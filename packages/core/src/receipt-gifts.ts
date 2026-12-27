/**
 * Marking gifts bought from a receipt (MR-507). A person says which gift each line of a saved receipt was; those gifts are then bought on
 * the receipt's day, at its store, for the line's share of what was paid. Nothing is picked for them: the words on a line only suggest.
 * All of a press is written or none of it. Pure: the receipt, the season's gifts and today come in.
 */

import {
	activeGifts,
	christmasBasis,
	christmasFieldsOf,
	CHRISTMAS_MAX_CENTS,
	CHRISTMAS_STORE_MAX,
	isPurchased,
	upcomingChristmasYear,
	type ChristmasFields,
	type ChristmasGift,
} from "./christmas.ts";
import { plainText } from "./christmas-text.ts";
import { compareDates, type IsoDate } from "./dates.ts";
import { centsInputText, formatMoney, parseAmountText } from "./format.ts";
import { receiptGapCents, type Receipt, type ReceiptLine } from "./receipts.ts";

/** How many gifts one line suggests. */
const SUGGESTIONS = 3;
/** A word this short says nothing; the start of a word counts from four letters (receipts cut words short). */
const WORD_MIN = 3;
const PREFIX_MIN = 4;

/** Why marking gifts from a receipt is refused (MR-507). */
export const RECEIPT_GIFT_WORDS = {
	unchecked: "Check and save this receipt first.",
	nothing: "This receipt has no day or nothing paid on it, so no gift can be marked from it.",
	future: "The day on this receipt hasn't happened yet. Change it first.",
	noLines: "This receipt has no items with a price. Change it to add them.",
	gift: "That gift isn't on the list any more.",
	none: "Pick the gift for at least one item.",
	twice: "That gift is already picked on another item.",
	price: "Enter what it cost, more than $0.00 and at most $1,000,000.00.",
	stale: "The receipt or a gift changed since you opened this. It has been read again.",
} as const;

const closedWords = (year: number): string =>
	`Christmas ${String(year)} is closed, so its gifts can't change.`;

/**
 * What each line cost once tax and discounts are shared out: a line with a price gets `price × paid ÷ all the prices`, where `paid` is the
 * prices plus tax plus the discount lines. The shares add up to exactly `paid` (leftover cents go to the largest remainders, the first
 * line on a tie). Discount and free lines, and every line when nothing was paid, get 0.
 */
export function paidShares(lines: readonly Pick<ReceiptLine, "cents">[], taxCents: number | null): number[] {
	const listed = lines.reduce((sum, line) => sum + Math.max(line.cents, 0), 0);
	const paid = lines.reduce((sum, line) => sum + line.cents, taxCents ?? 0);
	if (listed <= 0 || paid <= 0) return lines.map(() => 0);
	// BigInt: a price times what was paid can pass what a float holds exactly.
	const parts = lines.map((line, index) => {
		const top = BigInt(Math.max(line.cents, 0)) * BigInt(paid);
		return { index, share: Number(top / BigInt(listed)), rest: Number(top % BigInt(listed)) };
	});
	let left = paid - parts.reduce((sum, part) => sum + part.share, 0);
	const extra = new Set<number>();
	for (const part of parts.toSorted((a, b) => b.rest - a.rest || a.index - b.index)) {
		if (left <= 0) break;
		extra.add(part.index);
		left -= 1;
	}
	return parts.map((part) => part.share + (extra.has(part.index) ? 1 : 0));
}

/**
 * What a receipt item is remembered by: its words and price, not its place, so a gift keeps hold of its item when lines move. Two items
 * that read the same are two places: each gift takes one.
 */
export const receiptLineKey = (line: ReceiptLine): string => JSON.stringify([line.description, line.cents]);

/** The receipt item a gift was marked from. */
export interface ReceiptGiftSource {
	readonly receiptId: string;
	/** `receiptLineKey` of the item. */
	readonly line: string;
}

/** The season the receipt's day falls in, as stored. */
export interface ReceiptGiftSeason {
	readonly year: number;
	readonly closed: boolean;
	readonly gifts: readonly ChristmasGift[];
	/** The receipt item each gift was marked from, by gift id. */
	readonly receiptOf: ReadonlyMap<string, ReceiptGiftSource>;
}

/** A receipt item that can be marked as a gift. */
export interface ReceiptGiftLine {
	/** Its place on the receipt. */
	readonly index: number;
	readonly description: string;
	readonly cents: number;
	/** Its share of what was paid; 0 when the receipt doesn't add up. */
	readonly paidCents: number;
	/** Gifts whose words are on the line, closest first. */
	readonly suggested: readonly string[];
}

/** A gift an item may be. */
export interface ReceiptGiftChoice {
	readonly id: string;
	readonly label: string;
	/** Already marked bought, though not from a receipt. */
	readonly bought: boolean;
	/** What a press must carry back: it changes when the gift does. */
	readonly basis: string;
}

/** What the mark-gifts form is built from. */
export interface ReceiptGiftsData {
	readonly receiptId: string;
	/** The receipt's last change. */
	readonly basis: string;
	readonly year: number;
	readonly store: string | null;
	readonly boughtOn: IsoDate;
	/** Whether the items and tax come to the total. When they don't, no price is filled in. */
	readonly addsUp: boolean;
	/** The priced items no gift has yet. */
	readonly lines: readonly ReceiptGiftLine[];
	/** The gifts a line may be: not bought first. */
	readonly gifts: readonly ReceiptGiftChoice[];
	/** The gifts already marked from this receipt, in words. */
	readonly marked: readonly string[];
	/** How many gifts each item's words and price already have, by `receiptLineKey`. */
	readonly used: Readonly<Record<string, number>>;
}

/** The form's data, or why there is none. */
export type ReceiptGiftsView =
	| { readonly kind: "ready"; readonly data: ReceiptGiftsData }
	| { readonly kind: "refused"; readonly message: string };

const wordsOf = (text: string): string[] =>
	text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((word) => word.length >= WORD_MIN && /[a-z]/.test(word));

const sameWord = (a: string, b: string): boolean => {
	const [short, long] = a.length <= b.length ? [a, b] : [b, a];
	return short === long || (short.length >= PREFIX_MIN && long.startsWith(short));
};

function suggestedFor(description: string, gifts: readonly ChristmasGift[]): string[] {
	const words = wordsOf(description);
	return gifts
		.filter((gift) => !isPurchased(gift))
		.map((gift) => ({
			id: gift.id,
			score: wordsOf(gift.item).filter((word) => words.some((other) => sameWord(word, other))).length,
		}))
		.filter((match) => match.score > 0)
		.toSorted((a, b) => b.score - a.score || a.id.localeCompare(b.id))
		.slice(0, SUGGESTIONS)
		.map((match) => match.id);
}

const nameOf = (gift: ChristmasGift): string => `${gift.recipient}: ${gift.item}`;

/** How many gifts each item of this receipt has, by `receiptLineKey`. A gift removed or un-ticked has let go of its item. */
function takenPerKey(receiptId: string, season: ReceiptGiftSeason): ReadonlyMap<string, number> {
	const taken = new Map<string, number>();
	for (const gift of activeGifts(season.gifts)) {
		const source = season.receiptOf.get(gift.id);
		if (!isPurchased(gift) || source?.receiptId !== receiptId) continue;
		taken.set(source.line, (taken.get(source.line) ?? 0) + 1);
	}
	return taken;
}

/** MR-507: what a person can mark from this receipt. `seenAs` is how this person was sent each gift (a hidden fund has another id). */
export function receiptGiftsView(
	receipt: Receipt,
	season: ReceiptGiftSeason,
	today: IsoDate,
	seenAs: (gift: ChristmasGift) => ChristmasGift = (gift) => gift,
): ReceiptGiftsView {
	const refused = (message: string): ReceiptGiftsView => ({ kind: "refused", message });
	if (receipt.status !== "confirmed") return refused(RECEIPT_GIFT_WORDS.unchecked);
	const { boughtOn, totalCents } = receipt;
	if (boughtOn === null || totalCents === null || totalCents <= 0) return refused(RECEIPT_GIFT_WORDS.nothing);
	if (compareDates(boughtOn, today) > 0) return refused(RECEIPT_GIFT_WORDS.future);
	const addsUp = receiptGapCents(totalCents, receipt.taxCents, receipt.lines) === 0;
	const shares = paidShares(receipt.lines, receipt.taxCents);
	const gifts = activeGifts(season.gifts);
	const fromHere = (gift: ChristmasGift): boolean =>
		isPurchased(gift) && season.receiptOf.get(gift.id)?.receiptId === receipt.id;
	const offered = gifts.filter((gift) => !isPurchased(gift) || !season.receiptOf.has(gift.id));
	const taken = takenPerKey(receipt.id, season);
	// Each gift from this receipt uses up one item that reads like its own.
	const used = new Map(taken);
	const isFree = (line: ReceiptLine): boolean => {
		const key = receiptLineKey(line);
		const left = used.get(key) ?? 0;
		used.set(key, left - 1);
		return left <= 0;
	};
	if (!receipt.lines.some((line) => line.cents > 0)) return refused(RECEIPT_GIFT_WORDS.noLines);
	const lines = receipt.lines.flatMap((line, index) =>
		line.cents > 0 && isFree(line)
			? [
					{
						index,
						description: line.description,
						cents: line.cents,
						paidCents: addsUp ? (shares.at(index) ?? 0) : 0,
						suggested: suggestedFor(line.description, offered),
					},
				]
			: [],
	);
	if (season.closed) return refused(closedWords(season.year));
	return {
		kind: "ready",
		data: {
			receiptId: receipt.id,
			basis: receipt.updatedAt,
			year: season.year,
			store: receipt.store,
			boughtOn,
			addsUp,
			lines,
			gifts: offered
				.toSorted(
					(a, b) =>
						Number(isPurchased(a)) - Number(isPurchased(b)) ||
						nameOf(a).localeCompare(nameOf(b)) ||
						a.id.localeCompare(b.id),
				)
				.map((gift) => ({
					id: gift.id,
					label: nameOf(gift),
					bought: isPurchased(gift),
					basis: christmasBasis(seenAs(gift)),
				})),
			marked: gifts
				.filter(fromHere)
				.map((gift) =>
					gift.actualCents === undefined ? nameOf(gift) : `${nameOf(gift)}, ${formatMoney(gift.actualCents)}`,
				)
				.toSorted((a, b) => a.localeCompare(b)),
			used: Object.fromEntries(taken),
		},
	};
}

/** Whether a receipt is worth offering this for: checked, something paid, and at least one item with a price. */
export const receiptCanMarkGifts = (receipt: Pick<Receipt, "status" | "totalCents" | "lines">): boolean =>
	receipt.status === "confirmed" &&
	(receipt.totalCents ?? 0) > 0 &&
	receipt.lines.some((line) => line.cents > 0);

/** The season a receipt dated `boughtOn` belongs to. */
export const receiptGiftYear = (boughtOn: IsoDate): number => upcomingChristmasYear(boughtOn);

/** What a line's picker offers: none, then what looks like the line, then every other gift. */
export function receiptGiftOptions(
	data: ReceiptGiftsData,
	line: number,
): readonly { readonly value: string; readonly label: string }[] {
	const suggested = data.lines.find((l) => l.index === line)?.suggested ?? [];
	const rank = (gift: ReceiptGiftChoice): number => {
		const at = suggested.indexOf(gift.id);
		return at === -1 ? suggested.length : at;
	};
	return [
		{ value: "", label: "Not a gift on the list" },
		...data.gifts
			.toSorted((a, b) => rank(a) - rank(b))
			.map((gift) => ({
				value: gift.id,
				label: `${suggested.includes(gift.id) ? "Looks like it: " : ""}${gift.label}${
					gift.bought ? " (already marked bought)" : ""
				}`,
			})),
	];
}

/** One line of the form. */
export interface ReceiptGiftPickInput {
	readonly line: number;
	/** Empty = not a gift. */
	readonly giftId: string;
	readonly price: string;
}

/** The form as it opens: no gift picked, each price filled in with the line's share. */
export const receiptGiftPicks = (data: ReceiptGiftsData): ReceiptGiftPickInput[] =>
	data.lines.map((line) => ({
		line: line.index,
		giftId: "",
		price: line.paidCents > 0 ? centsInputText(line.paidCents) : "",
	}));

/** One item said to be one gift, at a price. */
export interface ReceiptGiftPick {
	readonly line: number;
	readonly giftId: string;
	readonly basis: string;
	readonly cents: number;
}

/** All the picks of one press, written together or not at all. */
export interface ReceiptGiftsRequest {
	/** The receipt as the page read it. */
	readonly basis: string;
	readonly picks: readonly ReceiptGiftPick[];
}

/** `line-2-gift` or `line-2-price`, by the line's place on the receipt. */
export type ReceiptGiftErrors = Readonly<Record<string, string>>;

/** Picks ready to send, or what to fix. */
export type ReceiptGiftsFormCheck =
	| { readonly ok: true; readonly request: ReceiptGiftsRequest }
	| { readonly ok: false; readonly errors: ReceiptGiftErrors; readonly first: string };

const inRange = (cents: number): boolean =>
	Number.isSafeInteger(cents) && cents > 0 && cents <= CHRISTMAS_MAX_CENTS;

/** Checks the picks before they are sent; `first` is the field to focus. */
export function receiptGiftsFormCheck(
	data: ReceiptGiftsData,
	inputs: readonly ReceiptGiftPickInput[],
): ReceiptGiftsFormCheck {
	const errors: [string, string][] = [];
	const picks: ReceiptGiftPick[] = [];
	const taken = new Set<string>();
	const byId = new Map(data.gifts.map((gift) => [gift.id, gift]));
	for (const input of inputs) {
		if (input.giftId === "") continue;
		const gift = byId.get(input.giftId);
		if (gift === undefined) errors.push([`line-${String(input.line)}-gift`, RECEIPT_GIFT_WORDS.gift]);
		else if (taken.has(gift.id)) errors.push([`line-${String(input.line)}-gift`, RECEIPT_GIFT_WORDS.twice]);
		taken.add(input.giftId);
		const read = parseAmountText(input.price);
		if (!("cents" in read) || !inRange(read.cents)) {
			errors.push([`line-${String(input.line)}-price`, RECEIPT_GIFT_WORDS.price]);
		} else if (gift !== undefined) {
			picks.push({ line: input.line, giftId: gift.id, basis: gift.basis, cents: read.cents });
		}
	}
	if (taken.size === 0) {
		errors.push([`line-${String(data.lines.at(0)?.index ?? 0)}-gift`, RECEIPT_GIFT_WORDS.none]);
	}
	const first = errors.at(0);
	if (first !== undefined) return { ok: false, errors: Object.fromEntries(errors), first: first[0] };
	return { ok: true, request: { basis: data.basis, picks } };
}

/** A gift before and after being marked bought. */
export interface ReceiptGiftChange {
	readonly id: string;
	readonly before: ChristmasFields;
	readonly after: ChristmasFields;
	/** The item it came from, and how many gifts that item's words and price already had: the write holds to both. */
	readonly lineKey: string;
	readonly lineUsed: number;
}

/** The gift changes to write, or why none are. */
export type ReceiptGiftsCheck =
	| { readonly ok: true; readonly changes: readonly ReceiptGiftChange[] }
	| { readonly ok: false; readonly kind: "refused" | "stale"; readonly message: string };

/**
 * MR-507, checked again by the Worker on its own rows: `view` is made from them now, `stored` are the season's gifts as stored.
 * Returns each picked gift as it is and as it will be.
 */
export function receiptGiftsCheck(
	view: ReceiptGiftsView,
	stored: readonly ChristmasGift[],
	request: ReceiptGiftsRequest,
): ReceiptGiftsCheck {
	if (view.kind === "refused") return { ok: false, kind: "refused", message: view.message };
	const { data } = view;
	const refused = (message: string): ReceiptGiftsCheck => ({ ok: false, kind: "refused", message });
	const stale: ReceiptGiftsCheck = { ok: false, kind: "stale", message: RECEIPT_GIFT_WORDS.stale };
	if (request.basis !== data.basis) return stale;
	const { picks } = request;
	if (picks.length === 0) return refused(RECEIPT_GIFT_WORDS.none);
	if (new Set(picks.map((p) => p.line)).size !== picks.length) return refused(RECEIPT_GIFT_WORDS.twice);
	if (new Set(picks.map((p) => p.giftId)).size !== picks.length) return refused(RECEIPT_GIFT_WORDS.twice);
	const lines = new Map(data.lines.map((l) => [l.index, l]));
	const offered = new Map(data.gifts.map((g) => [g.id, g]));
	const byId = new Map(stored.map((g) => [g.id, g]));
	const used = new Map(Object.entries(data.used));
	const changes: ReceiptGiftChange[] = [];
	const store = plainText(data.store ?? "", CHRISTMAS_STORE_MAX, "none");
	for (const pick of picks) {
		if (!inRange(pick.cents)) return refused(RECEIPT_GIFT_WORDS.price);
		const gift = byId.get(pick.giftId);
		const line = lines.get(pick.line);
		if (line === undefined || gift === undefined || offered.get(pick.giftId)?.basis !== pick.basis) {
			return stale;
		}
		const lineKey = receiptLineKey(line);
		const before = christmasFieldsOf(gift);
		changes.push({
			id: gift.id,
			lineKey,
			lineUsed: used.get(lineKey) ?? 0,
			before,
			after: {
				...before,
				purchasedOn: data.boughtOn,
				actualCents: pick.cents,
				store: "text" in store ? store.text : before.store,
			},
		});
	}
	return { ok: true, changes };
}
