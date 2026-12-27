/**
 * Turns a picked file into what is sent, in the browser. A photo is drawn again on a canvas, no bigger than 2000 pixels on its long side,
 * and written out as a new JPEG: that keeps it small enough to send and drops the camera's details (where and when it was taken). A PDF
 * goes as it is. Nothing leaves the device here; nothing is logged.
 */

import { RECEIPT_FILE_WORDS, RECEIPT_MAX_FILE_BYTES, type ReceiptFileType } from "@home-budget/core";
import { RECEIPTS_WORDS as W } from "./receipts-words.ts";

/** A file ready to send, or why it can't be. */
export type Prepared =
	| { readonly ok: true; readonly type: ReceiptFileType; readonly data: string }
	| { readonly ok: false; readonly message: string };

/** The longest side, in pixels, a photo is shrunk to before sending. */
export const PHOTO_MAX_SIDE = 2000;
/** The JPEG qualities to try, best first: the first one that fits the size limit is used. */
const QUALITIES = [0.85, 0.7, 0.55, 0.4] as const;

/** The size a photo is drawn at: the same shape, its long side at most {@link PHOTO_MAX_SIDE}. */
export function photoSize(
	width: number,
	height: number,
): { readonly width: number; readonly height: number } {
	const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(width, height));
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function base64Of(bytes: Uint8Array): string {
	let text = "";
	for (let at = 0; at < bytes.length; at += 0x8000)
		text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	return btoa(text);
}

/** The bytes a base64 text holds. */
const bytesIn = (data: string): number =>
	(data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);

async function preparePhoto(file: Blob): Promise<Prepared> {
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file);
	} catch {
		return { ok: false, message: W.fileUnreadable };
	}
	try {
		const size = photoSize(bitmap.width, bitmap.height);
		const canvas = document.createElement("canvas");
		canvas.width = size.width;
		canvas.height = size.height;
		const context = canvas.getContext("2d");
		if (context === null) return { ok: false, message: W.fileUnreadable };
		context.fillStyle = "#ffffff";
		context.fillRect(0, 0, size.width, size.height);
		context.drawImage(bitmap, 0, 0, size.width, size.height);
		for (const quality of QUALITIES) {
			const data = canvas.toDataURL("image/jpeg", quality).split(",").at(1) ?? "";
			if (data !== "" && bytesIn(data) <= RECEIPT_MAX_FILE_BYTES)
				return { ok: true, type: "image/jpeg", data };
		}
		return { ok: false, message: RECEIPT_FILE_WORDS.size };
	} finally {
		bitmap.close();
	}
}

/** Gets a picked photo or PDF ready to upload. */
export async function prepareReceiptFile(file: File): Promise<Prepared> {
	if (file.type === "application/pdf") {
		if (file.size > RECEIPT_MAX_FILE_BYTES) return { ok: false, message: RECEIPT_FILE_WORDS.size };
		return { ok: true, type: "application/pdf", data: base64Of(new Uint8Array(await file.arrayBuffer())) };
	}
	if (!file.type.startsWith("image/")) return { ok: false, message: RECEIPT_FILE_WORDS.type };
	return preparePhoto(file);
}
