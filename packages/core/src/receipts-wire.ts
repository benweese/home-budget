/**
 * The Receipts page on the wire (MR-502): the list, sending a file, reading it, saving what a person checked and removing. A refused
 * save carries the same words as `receiptFormCheck`, because the Worker checks on its own rows; refused, stale and gone are answers.
 */

import { z } from "zod";
import { CHRISTMAS_MAX_CENTS } from "./christmas.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";
import type { ReceiptGiftsData, ReceiptGiftsRequest } from "./receipt-gifts.ts";
import {
	RECEIPT_FILE_TYPES,
	RECEIPT_LINE_TEXT_MAX,
	RECEIPT_MAX_CENTS,
	RECEIPT_MAX_FILE_BYTES,
	RECEIPT_MAX_LINES,
	RECEIPT_NUMBER_MAX,
	RECEIPT_STORE_MAX,
	type Receipt,
	type ReceiptCharge,
	type ReceiptFileType,
	type ReceiptSaveRequest,
} from "./receipts.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDay = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Not a real day.",
});
const cents = z.number().int().min(-RECEIPT_MAX_CENTS).max(RECEIPT_MAX_CENTS);
const line = z.strictObject({
	description: z.string().min(1).max(RECEIPT_LINE_TEXT_MAX),
	cents,
});
const requestId = z.string().min(1).max(50);
const receiptId = z.string().min(1).max(64);
const fileType = z.enum(RECEIPT_FILE_TYPES);

/** A receipt on the wire. */
export const receiptSchema: z.ZodType<Receipt> = z.object({
	id: receiptId,
	status: z.enum(["review", "confirmed"]),
	store: z.string().nullable(),
	receiptNumber: z.string().nullable(),
	boughtOn: isoDay.nullable(),
	totalCents: cents.nullable(),
	taxCents: cents.nullable(),
	lines: z.array(line),
	entryId: z.string().nullable(),
	file: fileType.nullable(),
	createdBy: z.string(),
	updatedAt: z.string(),
});

const chargeSchema: z.ZodType<ReceiptCharge> = z.object({
	id: z.string(),
	date: isoDay,
	amountCents: z.number().int(),
	label: z.string(),
});

/** What the Receipts page reads. */
export interface ReceiptsData {
	readonly today: IsoDate;
	readonly receipts: readonly Receipt[];
	/** The charges a receipt may be attached to, and those the listed receipts are attached to. */
	readonly charges: readonly ReceiptCharge[];
	/** Whether photos and PDFs can be kept here (false: only typing one in). */
	readonly storage: boolean;
}

/** {@link ReceiptsData} on the wire. */
export const receiptsDataSchema: z.ZodType<ReceiptsData> = z.object({
	today: isoDay,
	receipts: z.array(receiptSchema),
	charges: z.array(chargeSchema),
	storage: z.boolean(),
});

/** A photo or PDF being sent: its kind and its bytes in base64. */
export interface ReceiptUploadBody {
	readonly requestId: string;
	readonly type: ReceiptFileType;
	readonly data: string;
}

/** Base64 of the biggest file (4 characters for each 3 bytes). */
export const RECEIPT_MAX_BASE64 = Math.ceil(RECEIPT_MAX_FILE_BYTES / 3) * 4;

/** Sends a photo or PDF, as base64. */
export const receiptUploadBodySchema: z.ZodType<ReceiptUploadBody> = z.strictObject({
	requestId,
	type: fileType,
	data: z.string().min(1).max(RECEIPT_MAX_BASE64),
});

/** Added, or why the file was refused. */
export type ReceiptUploadResult =
	{ readonly kind: "added"; readonly id: string } | { readonly kind: "refused"; readonly message: string };

/** {@link ReceiptUploadResult} on the wire. */
export const receiptUploadResultSchema: z.ZodType<ReceiptUploadResult> = z.union([
	z.object({ kind: z.literal("added"), id: z.string() }),
	z.object({ kind: z.literal("refused"), message: z.string() }),
]);

/** What asking the model to read a receipt came to. `unread` and `resting` leave the receipt to be typed in. */
export type ReceiptReadResult =
	{ readonly kind: "read" } | { readonly kind: "unread" | "resting" | "gone"; readonly message: string };

/** What asking the model to read a receipt answers. */
export const receiptReadResultSchema: z.ZodType<ReceiptReadResult> = z.union([
	z.object({ kind: z.literal("read") }),
	z.object({ kind: z.enum(["unread", "resting", "gone"]), message: z.string() }),
]);

/** A checked receipt to save, with the press's id. */
export interface ReceiptSaveBody extends ReceiptSaveRequest {
	readonly requestId: string;
}

/** {@link ReceiptSaveBody} on the wire. */
export const receiptSaveBodySchema: z.ZodType<ReceiptSaveBody> = z.strictObject({
	requestId,
	id: z.exactOptional(receiptId),
	basis: z.exactOptional(z.string().min(1).max(64)),
	store: z.string().min(1).max(RECEIPT_STORE_MAX),
	receiptNumber: z.string().min(1).max(RECEIPT_NUMBER_MAX).nullable(),
	boughtOn: isoDay,
	totalCents: cents,
	taxCents: cents.nullable(),
	lines: z.array(line).max(RECEIPT_MAX_LINES),
	entryId: z.string().min(1).max(100).nullable(),
	acceptGap: z.boolean(),
});

/** How a save went. */
export type ReceiptSaveResult =
	| { readonly kind: "saved"; readonly id: string }
	| { readonly kind: "refused"; readonly errors: Readonly<Record<string, string>>; readonly first: string }
	| { readonly kind: "stale" | "gone"; readonly message: string };

/** {@link ReceiptSaveResult} on the wire. */
export const receiptSaveResultSchema: z.ZodType<ReceiptSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string() }),
	z.object({ kind: z.literal("refused"), errors: z.record(z.string(), z.string()), first: z.string() }),
	z.object({ kind: z.enum(["stale", "gone"]), message: z.string() }),
]);

/** Removes a receipt. */
export interface ReceiptRemoveBody {
	readonly requestId: string;
}

/** {@link ReceiptRemoveBody} on the wire. */
export const receiptRemoveBodySchema: z.ZodType<ReceiptRemoveBody> = z.strictObject({ requestId });

/** How a removal went. */
export type ReceiptRemoveResult =
	{ readonly kind: "removed" } | { readonly kind: "gone"; readonly message: string };

/** {@link ReceiptRemoveResult} on the wire. */
export const receiptRemoveResultSchema: z.ZodType<ReceiptRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** A kept file, as base64 (the page draws it from a data address). */
export interface ReceiptFile {
	readonly type: ReceiptFileType;
	readonly data: string;
}

/** A kept photo or PDF on its way back to the page. */
export const receiptFileSchema: z.ZodType<ReceiptFile> = z.object({ type: fileType, data: z.string() });

/** Asks for a receipt to be read. */
export interface ReceiptReadBody {
	readonly requestId: string;
}

/** {@link ReceiptReadBody} on the wire. */
export const receiptReadBodySchema: z.ZodType<ReceiptReadBody> = z.strictObject({ requestId });

/* Marking gifts bought from a receipt (MR-507). */

/** What a receipt can mark, or why it can't. */
export type ReceiptGiftsResult =
	| { readonly kind: "ready"; readonly data: ReceiptGiftsData }
	| { readonly kind: "refused" | "gone"; readonly message: string };

const lineIndex = z
	.number()
	.int()
	.min(0)
	.max(RECEIPT_MAX_LINES - 1);
const giftId = z.string().min(1).max(64);
/** A gift's basis holds the fields it was made from, its links included. */
const giftBasis = z.string().min(1).max(40_000);

const giftsDataSchema: z.ZodType<ReceiptGiftsData> = z.object({
	receiptId,
	basis: z.string(),
	year: z.number().int(),
	store: z.string().nullable(),
	boughtOn: isoDay,
	addsUp: z.boolean(),
	lines: z.array(
		z.object({
			index: lineIndex,
			description: z.string(),
			cents,
			paidCents: z.number().int().min(0),
			suggested: z.array(giftId),
		}),
	),
	gifts: z.array(z.object({ id: giftId, label: z.string(), bought: z.boolean(), basis: giftBasis })),
	marked: z.array(z.string()),
	used: z.record(z.string(), z.number().int().min(1)),
});

/** The mark-gifts form's data on the wire. */
export const receiptGiftsResultSchema: z.ZodType<ReceiptGiftsResult> = z.union([
	z.object({ kind: z.literal("ready"), data: giftsDataSchema }),
	z.object({ kind: z.enum(["refused", "gone"]), message: z.string() }),
]);

/** The gift picks with the press's id. */
export interface ReceiptGiftsBody extends ReceiptGiftsRequest {
	readonly requestId: string;
}

/** {@link ReceiptGiftsBody} on the wire. */
export const receiptGiftsBodySchema: z.ZodType<ReceiptGiftsBody> = z.strictObject({
	requestId,
	basis: z.string().min(1).max(64),
	picks: z
		.array(
			z.strictObject({
				line: lineIndex,
				giftId,
				basis: giftBasis,
				cents: z.number().int().min(1).max(CHRISTMAS_MAX_CENTS),
			}),
		)
		.min(1)
		.max(RECEIPT_MAX_LINES),
});

/** How marking gifts went. */
export type ReceiptGiftsSaveResult =
	| { readonly kind: "marked"; readonly count: number }
	| { readonly kind: "refused" | "stale" | "gone"; readonly message: string };

/** {@link ReceiptGiftsSaveResult} on the wire. */
export const receiptGiftsSaveResultSchema: z.ZodType<ReceiptGiftsSaveResult> = z.union([
	z.object({ kind: z.literal("marked"), count: z.number().int().min(1) }),
	z.object({ kind: z.enum(["refused", "stale", "gone"]), message: z.string() }),
]);
