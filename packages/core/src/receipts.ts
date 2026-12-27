/**
 * Receipts (MR-502 to MR-506): a photo, a PDF or a typed-in slip with its store, day, total and lines, which a person checks and then
 * attaches to the charge that paid it. A receipt is general: nothing here knows what it was bought for. Only a CONFIRMED receipt counts;
 * what a model read is a draft until a person saves it.
 */

import { daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import { centsInputText, formatDay, formatMoney, parseAmountText, signedMoney } from "./format.ts";

/** The longest store name (MR-502). */
export const RECEIPT_STORE_MAX = 60;
/** A receipt or order number, as printed. */
export const RECEIPT_NUMBER_MAX = 60;
/** The longest item description. */
export const RECEIPT_LINE_TEXT_MAX = 120;
/** The most lines a receipt holds. */
export const RECEIPT_MAX_LINES = 100;
/** The biggest total, tax or line, either way: $1,000,000.00. */
export const RECEIPT_MAX_CENTS = 100_000_000;
/** The biggest file kept: 4 MB (a phone photo is made smaller before it is sent). */
export const RECEIPT_MAX_FILE_BYTES = 4 * 1024 * 1024;
/** MR-504: how far a charge's amount may be from the receipt's total, and its day from the receipt's day, to be suggested. */
export const RECEIPT_MATCH_CENTS = 100;
/** MR-504: how many days apart a receipt and a charge may be and still be suggested as a match. */
export const RECEIPT_MATCH_DAYS = 5;
/** MR-504: the most charges suggested for one receipt. */
export const RECEIPT_MAX_SUGGESTIONS = 3;
/** MR-504: the other charges the picker lists: this far either side of the receipt's day, or this far back from today when it has none. */
export const RECEIPT_CHARGE_WINDOW_DAYS = 14;
/** MR-504: how far back from today the picker lists charges when the receipt has no day. */
export const RECEIPT_CHARGE_RECENT_DAYS = 45;

/** The files a receipt may be. */
export const RECEIPT_FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;
/** One of {@link RECEIPT_FILE_TYPES}. */
export type ReceiptFileType = (typeof RECEIPT_FILE_TYPES)[number];

/** One item, fee or discount of a receipt. */
export interface ReceiptLine {
	readonly description: string;
	/** What the line cost; a discount or a return is negative. */
	readonly cents: number;
}

/** "review" is a draft; only "confirmed" counts. */
export type ReceiptStatus = "review" | "confirmed";

/** A stored receipt (MR-502). */
export interface Receipt {
	readonly id: string;
	readonly status: ReceiptStatus;
	readonly store: string | null;
	/** The receipt or order number printed on it. */
	readonly receiptNumber: string | null;
	readonly boughtOn: IsoDate | null;
	readonly totalCents: number | null;
	readonly taxCents: number | null;
	readonly lines: readonly ReceiptLine[];
	/** The Ledger charge that paid it; null when it isn't attached to one. */
	readonly entryId: string | null;
	readonly file: ReceiptFileType | null;
	readonly createdBy: string;
	/** The moment of the last change: the `basis` a save must carry. */
	readonly updatedAt: string;
}

/** A money-out line a receipt can be attached to, as the person may read it. */
export interface ReceiptCharge {
	readonly id: string;
	readonly date: IsoDate;
	/** Negative: money out. */
	readonly amountCents: number;
	readonly label: string;
}

/**
 * MR-503: how far the total is from the lines plus tax (`total - lines - tax`): 0 when they add up, above 0 when something is missing,
 * below 0 when there is too much. Undefined when there is nothing to compare: no total, or no lines.
 */
export function receiptGapCents(
	totalCents: number | null,
	taxCents: number | null,
	lines: readonly Pick<ReceiptLine, "cents">[],
): number | undefined {
	if (totalCents === null || lines.length === 0) return undefined;
	return totalCents - lines.reduce((sum, line) => sum + line.cents, 0) - (taxCents ?? 0);
}

/** MR-503 in words; undefined when they add up or there is nothing to compare. */
export function receiptGapText(
	totalCents: number | null,
	taxCents: number | null,
	lines: readonly Pick<ReceiptLine, "cents">[],
): string | undefined {
	const gap = receiptGapCents(totalCents, taxCents, lines);
	if (gap === undefined || gap === 0 || totalCents === null) return undefined;
	const read = formatMoney(totalCents - gap);
	const way = gap > 0 ? "less" : "more";
	return `The lines and tax add up to ${read}, ${formatMoney(Math.abs(gap))} ${way} than the total of ${formatMoney(totalCents)}.`;
}

/**
 * MR-504: the charges that look like this receipt, closest first: money out, within $1.00 of the total and 5 days of its day. A charge
 * whose words hold the store's first word comes before one that doesn't; then the closer amount, then the closer day.
 */
export function suggestCharges(
	receipt: Pick<Receipt, "store" | "boughtOn" | "totalCents">,
	charges: readonly ReceiptCharge[],
): readonly ReceiptCharge[] {
	const { boughtOn, totalCents, store } = receipt;
	if (boughtOn === null || totalCents === null || totalCents <= 0) return [];
	const word = (store ?? "").toLowerCase().split(/[^a-z0-9]+/)[0] ?? "";
	const named = (charge: ReceiptCharge): number =>
		word.length > 2 && charge.label.toLowerCase().includes(word) ? 0 : 1;
	const off = (charge: ReceiptCharge): number => Math.abs(-charge.amountCents - totalCents);
	const apart = (charge: ReceiptCharge): number => Math.abs(daysBetween(boughtOn, charge.date));
	return charges
		.filter((c) => c.amountCents < 0 && off(c) <= RECEIPT_MATCH_CENTS && apart(c) <= RECEIPT_MATCH_DAYS)
		.toSorted(
			(a, b) => named(a) - named(b) || off(a) - off(b) || apart(a) - apart(b) || a.id.localeCompare(b.id),
		)
		.slice(0, RECEIPT_MAX_SUGGESTIONS);
}

/* The form. */

/** A receipt line as typed. */
export interface ReceiptLineInput {
	readonly description: string;
	readonly amount: string;
}

/** The receipt form as typed. */
export interface ReceiptFormInput {
	/** The receipt being checked; none for one typed in by hand. */
	readonly id: string | undefined;
	readonly basis: string | undefined;
	readonly store: string;
	/** The receipt or order number; may be left empty. */
	readonly number: string;
	readonly date: string;
	readonly total: string;
	readonly tax: string;
	readonly lines: readonly ReceiptLineInput[];
	/** The charge picked; empty = not attached. */
	readonly entryId: string;
	/** The person ticked "save it even though it doesn't add up". */
	readonly acceptGap: boolean;
}

/** A save as the Worker takes it: every number in whole cents. */
export interface ReceiptSaveRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly store: string;
	readonly receiptNumber: string | null;
	readonly boughtOn: IsoDate;
	readonly totalCents: number;
	readonly taxCents: number | null;
	readonly lines: readonly ReceiptLine[];
	readonly entryId: string | null;
	readonly acceptGap: boolean;
}

/** `store`, `number`, `date`, `total`, `tax`, `lines`, `gap`, `entry`, `line-3-description`, `line-3-amount`. */
export type ReceiptField = string;
/** Mistakes by form field. */
export type ReceiptErrors = Readonly<Record<ReceiptField, string>>;

/** The receipt form's refusals. */
export const RECEIPT_WORDS = {
	store: `Type the store, up to ${String(RECEIPT_STORE_MAX)} characters.`,
	number: `Keep the receipt number to ${String(RECEIPT_NUMBER_MAX)} characters.`,
	date: "Pick the day on the receipt.",
	total: "Enter the total, like 42.50. A return starts with a minus sign.",
	tax: "Enter the tax, like 2.50, or leave it empty.",
	lineText: `Type what it was, up to ${String(RECEIPT_LINE_TEXT_MAX)} characters.`,
	lineAmount: "Enter the price, like 4.99. A discount starts with a minus sign.",
	lines: `A receipt holds up to ${String(RECEIPT_MAX_LINES)} lines.`,
	gap: "Fix the lines or the total, or tick the box to save it as it is.",
	entry: "That charge isn't there any more. Pick another, or none.",
	stale: "Someone changed this receipt since you opened it. The list has been read again.",
	gone: "That receipt isn't there any more. The list has been read again.",
} as const;

/** A typed amount that may start with a minus sign (also `−`), in whole cents; undefined when it isn't one. */
export function signedCentsFromText(text: string): number | undefined {
	const trimmed = text.trim();
	const negative = trimmed.startsWith("-") || trimmed.startsWith("−");
	const read = parseAmountText(negative ? trimmed.slice(1) : trimmed);
	if (!("cents" in read) || read.cents > RECEIPT_MAX_CENTS) return undefined;
	return negative && read.cents !== 0 ? -read.cents : read.cents;
}

const textOk = (text: string, max: number): boolean => text !== "" && text.length <= max;

/** A form ready to save, or what to fix. */
export type ReceiptFormCheck =
	| { readonly ok: true; readonly request: ReceiptSaveRequest }
	| { readonly ok: false; readonly errors: ReceiptErrors; readonly first: ReceiptField };

/** MR-502: reads the form. A line left wholly empty is dropped; every mistake is reported, in the order the form shows the fields. */
export function receiptFormCheck(input: ReceiptFormInput): ReceiptFormCheck {
	const errors: [ReceiptField, string][] = [];
	const store = input.store.trim();
	if (!textOk(store, RECEIPT_STORE_MAX)) errors.push(["store", RECEIPT_WORDS.store]);
	const number = input.number.trim();
	if (number.length > RECEIPT_NUMBER_MAX) errors.push(["number", RECEIPT_WORDS.number]);
	const date = input.date.trim();
	const boughtOn = isIsoDate(date) ? date : undefined;
	if (boughtOn === undefined) errors.push(["date", RECEIPT_WORDS.date]);
	const totalCents = signedCentsFromText(input.total);
	if (totalCents === undefined || totalCents === 0) errors.push(["total", RECEIPT_WORDS.total]);
	const taxText = input.tax.trim();
	const tax = taxText === "" ? null : signedCentsFromText(taxText);
	if (tax === undefined) errors.push(["tax", RECEIPT_WORDS.tax]);
	const lines: ReceiptLine[] = [];
	input.lines.forEach((line, index) => {
		const description = line.description.trim();
		if (description === "" && line.amount.trim() === "") return;
		const cents = signedCentsFromText(line.amount);
		if (!textOk(description, RECEIPT_LINE_TEXT_MAX)) {
			errors.push([`line-${String(index)}-description`, RECEIPT_WORDS.lineText]);
		}
		if (cents === undefined) errors.push([`line-${String(index)}-amount`, RECEIPT_WORDS.lineAmount]);
		else lines.push({ description, cents });
	});
	if (lines.length > RECEIPT_MAX_LINES) errors.push(["lines", RECEIPT_WORDS.lines]);
	if (errors.length === 0) {
		const gap = receiptGapCents(totalCents ?? null, tax ?? null, lines);
		if (gap !== undefined && gap !== 0 && !input.acceptGap) errors.push(["gap", RECEIPT_WORDS.gap]);
	}
	const first = errors.at(0);
	if (first !== undefined || boughtOn === undefined || totalCents === undefined || tax === undefined) {
		return { ok: false, errors: Object.fromEntries(errors), first: first?.[0] ?? "store" };
	}
	return {
		ok: true,
		request: {
			...(input.id === undefined ? {} : { id: input.id }),
			...(input.basis === undefined ? {} : { basis: input.basis }),
			store,
			receiptNumber: number === "" ? null : number,
			boughtOn,
			totalCents,
			taxCents: tax,
			lines,
			entryId: input.entryId === "" ? null : input.entryId,
			acceptGap: input.acceptGap,
		},
	};
}

/** The form for a receipt, filled with what is saved or was read; empty for one typed in by hand. */
export function receiptFormFor(receipt: Receipt | undefined): ReceiptFormInput {
	const amount = (cents: number | null): string =>
		cents === null ? "" : `${cents < 0 ? "-" : ""}${centsInputText(Math.abs(cents))}`;
	return {
		id: receipt?.id,
		basis: receipt?.updatedAt,
		store: receipt?.store ?? "",
		number: receipt?.receiptNumber ?? "",
		date: receipt?.boughtOn ?? "",
		total: amount(receipt?.totalCents ?? null),
		tax: amount(receipt?.taxCents ?? null),
		lines: (receipt?.lines ?? []).map((l) => ({ description: l.description, amount: amount(l.cents) })),
		entryId: receipt?.entryId ?? "",
		// A gap someone already accepted on a saved receipt stays accepted until an amount changes.
		acceptGap:
			receipt?.status === "confirmed" &&
			(receiptGapCents(receipt.totalCents, receipt.taxCents, receipt.lines) ?? 0) !== 0,
	};
}

/** The words of the form's running total, as typed so far; undefined until there is a total and a line that reads. */
export function receiptFormGapText(input: ReceiptFormInput): string | undefined {
	const lines = input.lines.flatMap((line) => {
		const cents = signedCentsFromText(line.amount);
		return cents === undefined ? [] : [{ cents }];
	});
	const tax = input.tax.trim() === "" ? null : (signedCentsFromText(input.tax) ?? null);
	return receiptGapText(signedCentsFromText(input.total) ?? null, tax, lines);
}

/**
 * MR-504: what the "charge that paid it" picker offers, from what the form holds now: none, then the charges that look like this receipt,
 * then the others near its day (or recent, when the form has no day). The one already picked stays listed.
 */
export function receiptChargeOptions(
	input: Pick<ReceiptFormInput, "store" | "date" | "total" | "entryId">,
	charges: readonly ReceiptCharge[],
	today: IsoDate,
): readonly { readonly value: string; readonly label: string }[] {
	const date = input.date.trim();
	const near = (charge: ReceiptCharge): boolean =>
		isIsoDate(date)
			? Math.abs(daysBetween(date, charge.date)) <= RECEIPT_CHARGE_WINDOW_DAYS
			: daysBetween(charge.date, today) <= RECEIPT_CHARGE_RECENT_DAYS;
	const suggested = suggestCharges(
		{
			store: input.store.trim(),
			boughtOn: isIsoDate(date) ? date : null,
			totalCents: signedCentsFromText(input.total) ?? null,
		},
		charges,
	);
	const looks = new Set(suggested.map((c) => c.id));
	return [
		{ value: "", label: "Not attached to a charge" },
		...suggested.map((c) => ({ value: c.id, label: `Looks like it: ${chargeText(c)}` })),
		...charges
			.filter((c) => !looks.has(c.id) && (c.id === input.entryId || (c.amountCents < 0 && near(c))))
			.map((c) => ({ value: c.id, label: chargeText(c) })),
	];
}

/* The save, checked again by the Worker on its own rows. */

/** Whether the Worker may save, checked on its own rows. */
export type ReceiptSaveCheck =
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: ReceiptErrors;
			readonly first: ReceiptField;
	  }
	| { readonly ok: false; readonly kind: "stale" | "gone"; readonly message: string };

/**
 * MR-502: whether a save may be written. `current` is the saved receipt the save names (undefined when it names one that isn't there);
 * `chargeIds` are the charges this person may attach to. The words a refusal carries are the form's own.
 */
export function receiptSaveCheck(
	request: ReceiptSaveRequest,
	current: Receipt | undefined,
	chargeIds: ReadonlySet<string>,
): ReceiptSaveCheck {
	if (request.id !== undefined) {
		if (current === undefined) return { ok: false, kind: "gone", message: RECEIPT_WORDS.gone };
		if (current.updatedAt !== request.basis)
			return { ok: false, kind: "stale", message: RECEIPT_WORDS.stale };
	}
	const refused = (field: ReceiptField, words: string): ReceiptSaveCheck => ({
		ok: false,
		kind: "refused",
		errors: { [field]: words },
		first: field,
	});
	if (!textOk(request.store.trim(), RECEIPT_STORE_MAX)) return refused("store", RECEIPT_WORDS.store);
	if (request.receiptNumber !== null && !textOk(request.receiptNumber.trim(), RECEIPT_NUMBER_MAX)) {
		return refused("number", RECEIPT_WORDS.number);
	}
	const within = (cents: number): boolean =>
		Number.isSafeInteger(cents) && Math.abs(cents) <= RECEIPT_MAX_CENTS;
	if (!within(request.totalCents) || request.totalCents === 0) return refused("total", RECEIPT_WORDS.total);
	if (request.taxCents !== null && !within(request.taxCents)) return refused("tax", RECEIPT_WORDS.tax);
	if (request.lines.length > RECEIPT_MAX_LINES) return refused("lines", RECEIPT_WORDS.lines);
	for (const [index, line] of request.lines.entries()) {
		if (!textOk(line.description.trim(), RECEIPT_LINE_TEXT_MAX)) {
			return refused(`line-${String(index)}-description`, RECEIPT_WORDS.lineText);
		}
		if (!within(line.cents)) return refused(`line-${String(index)}-amount`, RECEIPT_WORDS.lineAmount);
	}
	const gap = receiptGapCents(request.totalCents, request.taxCents, request.lines);
	if (gap !== undefined && gap !== 0 && !request.acceptGap) return refused("gap", RECEIPT_WORDS.gap);
	if (request.entryId !== null && !chargeIds.has(request.entryId))
		return refused("entry", RECEIPT_WORDS.entry);
	return { ok: true };
}

/* The page. */

/** A charge in the attach select. */
export interface ReceiptChargeView {
	readonly id: string;
	readonly text: string;
}

/** One receipt on the page. */
export interface ReceiptRowView {
	readonly id: string;
	readonly title: string;
	readonly dateText: string;
	readonly totalText: string;
	/** "Receipt number: …", or undefined without one. */
	readonly numberText: string | undefined;
	/** What needs a look, in words; empty when nothing does. */
	readonly flags: readonly string[];
	readonly chargeText: string;
	readonly file: ReceiptFileType | null;
	readonly receipt: Receipt;
}

/** Receipts split into those to check and those saved. */
export interface ReceiptsPage {
	readonly toCheck: readonly ReceiptRowView[];
	readonly saved: readonly ReceiptRowView[];
}

/** A charge as one line: day, what it was, amount. */
export const chargeText = (charge: ReceiptCharge): string =>
	`${formatDay(charge.date)}: ${charge.label}, ${signedMoney(charge.amountCents).text}`;

/** The page: receipts waiting to be checked (newest first), then the saved ones (newest day first). */
export function receiptsPage(receipts: readonly Receipt[], charges: readonly ReceiptCharge[]): ReceiptsPage {
	const byId = new Map(charges.map((c) => [c.id, c]));
	const row = (receipt: Receipt): ReceiptRowView => {
		const charge = receipt.entryId === null ? undefined : byId.get(receipt.entryId);
		const gap = receiptGapText(receipt.totalCents, receipt.taxCents, receipt.lines);
		return {
			id: receipt.id,
			title: receipt.store ?? "Receipt not read yet",
			dateText: receipt.boughtOn === null ? "No day yet" : formatDay(receipt.boughtOn),
			numberText: receipt.receiptNumber === null ? undefined : `Receipt number: ${receipt.receiptNumber}`,
			totalText: receipt.totalCents === null ? "No total yet" : formatMoney(receipt.totalCents),
			flags: gap === undefined ? [] : [gap],
			chargeText: charge === undefined ? "Not attached to a charge." : `Paid by: ${chargeText(charge)}`,
			file: receipt.file,
			receipt,
		};
	};
	return {
		toCheck: receipts
			.filter((r) => r.status === "review")
			.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
			.map(row),
		saved: receipts
			.filter((r) => r.status === "confirmed")
			.toSorted((a, b) => (b.boughtOn ?? "").localeCompare(a.boughtOn ?? "") || a.id.localeCompare(b.id))
			.map(row),
	};
}

/* The file and the charges offered, shared by the Worker and the mock. */

/** The first bytes a file of each kind starts with. */
const MAGIC = new Map<ReceiptFileType, readonly number[]>([
	["image/jpeg", [0xff, 0xd8, 0xff]],
	["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
	// "%PDF-"
	["application/pdf", [0x25, 0x50, 0x44, 0x46, 0x2d]],
]);

/** Refusals for a file that can't be kept. */
export const RECEIPT_FILE_WORDS = {
	type: "That file isn't a photo or a PDF.",
	size: "That file is too big (4 MB at most).",
} as const;

/** Why a file can't be kept, in words; undefined when it can. Its first bytes must be what `type` says it is. */
export function receiptFileProblem(type: ReceiptFileType, bytes: Uint8Array): string | undefined {
	if (bytes.length > RECEIPT_MAX_FILE_BYTES) return RECEIPT_FILE_WORDS.size;
	const magic = MAGIC.get(type);
	return magic !== undefined && bytes.length > magic.length && magic.every((byte, i) => bytes.at(i) === byte)
		? undefined
		: RECEIPT_FILE_WORDS.type;
}

/** How far back the charges are sent; the picker narrows them to the receipt's day. */
export const RECEIPT_CHARGE_KEEP_DAYS = 400;

/**
 * The charges to send with the page: money out of the last {@link RECEIPT_CHARGE_KEEP_DAYS} days, and any already attached to a listed
 * receipt; newest first. `charges` are the ones this person may see (MR-505).
 */
export function receiptChargesFor(
	receipts: readonly Pick<Receipt, "entryId">[],
	charges: readonly ReceiptCharge[],
	today: IsoDate,
): readonly ReceiptCharge[] {
	const attached = new Set(receipts.flatMap((r) => (r.entryId === null ? [] : [r.entryId])));
	return charges
		.filter(
			(c) =>
				attached.has(c.id) || (c.amountCents < 0 && daysBetween(c.date, today) <= RECEIPT_CHARGE_KEEP_DAYS),
		)
		.toSorted((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}
