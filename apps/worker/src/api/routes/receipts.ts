/**
 * The Receipts page's routes (MR-502 to MR-506), for anyone signed in: the list, sending a photo or PDF, reading it, saving what a
 * person checked, removing, and the file itself. Files live in the private R2 bucket under `receipts/`, beside the backups (the backup
 * only ever touches its own `backups/` names), and are read only through `GET /receipts/:id/file`.
 */

import {
	receiptGiftsCheck,
	receiptGiftsView,
	receiptGiftYear,
	RECEIPT_GIFT_WORDS,
	RECEIPT_WORDS,
	receiptChargesFor,
	receiptFileProblem,
	receiptSaveCheck,
	type ReceiptFileType,
} from "@home-budget/core";
import {
	RECEIPT_MAX_BASE64,
	receiptFileSchema,
	receiptGiftsBodySchema,
	receiptGiftsResultSchema,
	receiptGiftsSaveResultSchema,
	receiptReadBodySchema,
	receiptReadResultSchema,
	receiptRemoveBodySchema,
	receiptRemoveResultSchema,
	receiptSaveBodySchema,
	receiptSaveResultSchema,
	receiptUploadBodySchema,
	receiptUploadResultSchema,
	receiptsDataSchema,
	type ReceiptGiftsResult,
	type ReceiptGiftsSaveResult,
	type ReceiptReadResult,
	type ReceiptRemoveResult,
	type ReceiptSaveResult,
	type ReceiptUploadResult,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { base64Of, readReceiptFile } from "../../receipts/reader.ts";
import { giftAsSeen } from "../christmas-data.ts";
import { replayChristmas } from "../christmas-writes.ts";
import { sha256 } from "../debt-writes.ts";
import type { AppEnv } from "../env.ts";
import { ApiError, errorBody } from "../errors.ts";
import { loadHousehold } from "../load.ts";
import { privacyFor } from "../privacy.ts";
import { persistReceiptGifts, receiptGiftSeason } from "../receipt-gifts-data.ts";
import {
	fingerprint,
	persistCheck,
	persistRead,
	persistRemove,
	persistTyped,
	persistUpload,
	receiptIdFor,
	replayReceipt,
} from "../receipt-writes.ts";
import { loadReceiptView, receiptFileOf, receiptRow } from "../receipts-data.ts";
import type { Context } from "hono";
import { emptyQuery, idParam, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** A checked save carries up to 100 lines. */
const saveBody = bodyLimit({
	maxSize: 64 * 1024,
	onError: (c) => c.json(errorBody("payload_too_large", "That request is too large."), 413),
});

const uploadBody = bodyLimit({
	maxSize: RECEIPT_MAX_BASE64 + 1024,
	onError: (c) => c.json(errorBody("payload_too_large", "That file is too big (4 MB at most)."), 413),
});

const EXTENSION = new Map<ReceiptFileType, string>([
	["image/jpeg", "jpg"],
	["image/png", "png"],
	["application/pdf", "pdf"],
]);

/** A press carries each picked gift's copy of itself, links included. */
const giftsBody = bodyLimit({
	// A hundred picks, each with its gift's links.
	maxSize: 1536 * 1024,
	onError: (c) => c.json(errorBody("payload_too_large", "That request is too large."), 413),
});

/** What MR-507 works from, read fresh: the receipt as this person may see it, its season, and how they were sent each gift. */
async function receiptGiftRows(c: Context<AppEnv>, id: string) {
	const db = c.get("db");
	const viewer = c.get("viewer");
	const today = c.get("clock").today;
	const receipt = (await loadReceiptView(db, viewer)).receipts.find((r) => r.id === id);
	if (receipt === undefined) return undefined;
	// A receipt with no day is refused by the view whatever the season holds.
	const season = await receiptGiftSeason(db, receiptGiftYear(receipt.boughtOn ?? today));
	const household = await loadHousehold(db, { entriesFrom: today });
	const view = receiptGiftsView(receipt, season, today, giftAsSeen(privacyFor(household, viewer)));
	return { view, season };
}

/** The file's bytes, or undefined when the text isn't base64. A plain loop: a file is millions of characters. */
function bytesOf(data: string): Uint8Array | undefined {
	let text: string;
	try {
		text = atob(data);
	} catch {
		return undefined;
	}
	const bytes = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i += 1) bytes.fill(text.charCodeAt(i), i, i + 1);
	return bytes;
}

/** The Receipts page: upload, read, check, remove and fetch a receipt, and tick gifts from it; anyone signed in. */
export const receiptRoutes = new Hono<AppEnv>()
	.get("/receipts", validate("query", emptyQuery), async (c) => {
		const view = await loadReceiptView(c.get("db"), c.get("viewer"));
		const today = c.get("clock").today;
		return c.json(
			receiptsDataSchema.parse({
				today,
				receipts: view.receipts,
				charges: receiptChargesFor(view.receipts, view.charges, today),
				storage: c.env.BACKUPS !== undefined,
			}),
		);
	})

	// A photo or PDF: stored, then listed as waiting to be checked. Reading it is a second call, so a model that fails never loses it.
	.post("/receipts/upload", uploadBody, validate("json", receiptUploadBodySchema), async (c) => {
		const { requestId, type, data } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const bucket = c.env.BACKUPS;
		const refuse = (message: string) => {
			const answer: ReceiptUploadResult = { kind: "refused", message };
			return c.json(receiptUploadResultSchema.parse(answer));
		};
		if (bucket === undefined) return refuse("Photos can't be kept here yet. Type the receipt in.");
		const print = await fingerprint([type, data]);
		const first = await replayReceipt(db, requestId, viewer, print);
		const id = receiptIdFor(requestId);
		const added: ReceiptUploadResult = { kind: "added", id };
		if (first !== undefined) return c.json(receiptUploadResultSchema.parse(added));
		const bytes = bytesOf(data);
		if (bytes === undefined) return refuse("That file didn't arrive whole. Try again.");
		const problem = receiptFileProblem(type, bytes);
		if (problem !== undefined) return refuse(problem);
		// Written once: a second copy of this press finds the object there and leaves it.
		const fileKey = `receipts/${id}.${EXTENSION.get(type) ?? "bin"}`;
		await bucket.put(fileKey, bytes, { storageClass: "Standard", onlyIf: { etagDoesNotMatch: "*" } });
		const written = await persistUpload(db, {
			id,
			requestId,
			print,
			viewer,
			clock: c.get("clock"),
			fileKey,
			fileType: type,
		});
		if (!written && (await replayReceipt(db, requestId, viewer, print)) === undefined) {
			throw new ApiError(409, "conflict", "That request id was already used. Make a new request.");
		}
		return c.json(receiptUploadResultSchema.parse(added));
	})

	// Ask the model for a draft. Only a receipt nobody has read or checked yet is sent; asking again costs nothing.
	.post(
		"/receipts/:id/read",
		smallBody,
		validate("param", idParam),
		validate("json", receiptReadBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const answer = (result: ReceiptReadResult) => c.json(receiptReadResultSchema.parse(result));
			const view = await loadReceiptView(db, viewer);
			const receipt = view.receipts.find((r) => r.id === id);
			const row = await receiptRow(db, id);
			if (receipt === undefined || row === undefined)
				return answer({ kind: "gone", message: RECEIPT_WORDS.gone });
			const empty = receipt.store === null && receipt.totalCents === null && receipt.lines.length === 0;
			if (receipt.status !== "review" || !empty) return answer({ kind: "read" });
			const object = row.fileKey === null ? null : await c.env.BACKUPS?.get(row.fileKey);
			if (row.fileType === null || object === null || object === undefined) {
				return answer({ kind: "unread", message: "That receipt has no file to read. Type it in." });
			}
			const outcome = await readReceiptFile(
				c.env,
				{ db, clock, viewer },
				{ type: row.fileType, bytes: new Uint8Array(await object.arrayBuffer()) },
			);
			if (outcome.kind !== "read") return answer(outcome);
			// Only while nobody has saved it since: a person's typing is never overwritten.
			await persistRead(
				db,
				// The stamp seen with the empty receipt: a save landing while the model runs changes it, and the draft is dropped.
				{ id, basis: receipt.updatedAt, requestId, print: await fingerprint(["read", id]), viewer, clock },
				outcome.reading,
			);
			return answer({ kind: "read" });
		},
	)

	// The gifts a receipt's lines can be marked as (MR-507).
	.get("/receipts/:id/gifts", validate("param", idParam), validate("query", emptyQuery), async (c) => {
		const rows = await receiptGiftRows(c, c.req.valid("param").id);
		const answer: ReceiptGiftsResult = rows?.view ?? { kind: "gone", message: RECEIPT_WORDS.gone };
		return c.json(receiptGiftsResultSchema.parse(answer));
	})

	.post(
		"/receipts/:id/gifts",
		giftsBody,
		validate("param", idParam),
		validate("json", receiptGiftsBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, ...body } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const answer = (result: ReceiptGiftsSaveResult) => c.json(receiptGiftsSaveResultSchema.parse(result));
			const request = await sha256(JSON.stringify(["receipt-gifts", id, body]));
			const replay = () => replayChristmas(db, requestId, viewer, request, receiptGiftsSaveResultSchema);
			const first = await replay();
			if (first !== undefined) return answer(first);
			const rows = await receiptGiftRows(c, id);
			if (rows === undefined) return answer({ kind: "gone", message: RECEIPT_WORDS.gone });
			const checked = receiptGiftsCheck(rows.view, rows.season.gifts, body);
			if (!checked.ok) return answer({ kind: checked.kind, message: checked.message });
			const marked: ReceiptGiftsSaveResult = { kind: "marked", count: checked.changes.length };
			const written = await persistReceiptGifts(db, {
				requestId,
				request,
				answer: marked,
				viewer,
				clock,
				receiptId: id,
				receiptBasis: body.basis,
				year: rows.season.year,
				changes: checked.changes,
			});
			if (written) return answer(marked);
			// An earlier copy of this press got there first, or something moved between the check and the write.
			return answer((await replay()) ?? { kind: "stale", message: RECEIPT_GIFT_WORDS.stale });
		},
	)

	// Save what a person checked (no `id` = one typed in by hand).
	.post("/receipts", saveBody, validate("json", receiptSaveBodySchema), async (c) => {
		const { requestId, ...request } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const answer = (result: ReceiptSaveResult) => c.json(receiptSaveResultSchema.parse(result));
		const print = await fingerprint(["save", request]);
		const first = await replayReceipt(db, requestId, viewer, print);
		if (first !== undefined) return answer({ kind: "saved", id: first });
		const view = await loadReceiptView(db, viewer);
		const checked = receiptSaveCheck(
			request,
			view.receipts.find((r) => r.id === request.id),
			new Set(view.charges.map((x) => x.id)),
		);
		if (!checked.ok) {
			return answer(
				checked.kind === "refused"
					? { kind: "refused", errors: checked.errors, first: checked.first }
					: { kind: checked.kind, message: checked.message },
			);
		}
		const write = { requestId, print, viewer, clock };
		const id = request.id ?? receiptIdFor(requestId);
		const written =
			request.id === undefined
				? await persistTyped(db, write, request)
				: await persistCheck(db, { ...write, id, basis: request.basis ?? "" }, request);
		if (written) return answer({ kind: "saved", id });
		const raced = await replayReceipt(db, requestId, viewer, print);
		return answer(
			raced === undefined ? { kind: "stale", message: RECEIPT_WORDS.stale } : { kind: "saved", id: raced },
		);
	})

	// Remove (archive): it leaves the list, never the history; the file stays in the bucket.
	.post(
		"/receipts/:id/remove",
		smallBody,
		validate("param", idParam),
		validate("json", receiptRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const answer = (result: ReceiptRemoveResult) => c.json(receiptRemoveResultSchema.parse(result));
			const print = await fingerprint(["remove", id]);
			if ((await replayReceipt(db, requestId, viewer, print)) !== undefined)
				return answer({ kind: "removed" });
			const view = await loadReceiptView(db, viewer);
			const receipt = view.receipts.find((r) => r.id === id);
			const gone: ReceiptRemoveResult = { kind: "gone", message: RECEIPT_WORDS.gone };
			if (receipt === undefined) return answer(gone);
			const written = await persistRemove(db, {
				id,
				basis: receipt.updatedAt,
				requestId,
				print,
				viewer,
				clock: c.get("clock"),
			});
			return answer(written ? { kind: "removed" } : gone);
		},
	)

	// The photo or PDF, as base64: the page shows it from a data address (the CSP allows nothing else, and a local login is a header
	// an <img> can't send).
	.get("/receipts/:id/file", validate("param", idParam), validate("query", emptyQuery), async (c) => {
		const { id } = c.req.valid("param");
		const file = await receiptFileOf(c.get("db"), c.get("viewer"), id);
		const object = file === undefined ? null : await c.env.BACKUPS?.get(file.key);
		if (file === undefined || object === null || object === undefined) {
			throw new ApiError(404, "not_found", "That file isn't there.");
		}
		const data = base64Of(new Uint8Array(await object.arrayBuffer()));
		return c.json(receiptFileSchema.parse({ type: file.type, data }));
	});
