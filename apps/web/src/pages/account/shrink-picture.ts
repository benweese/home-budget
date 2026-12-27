/**
 * Turns a picked file into the small picture that is saved, in the browser: cropped to the middle square (`squareCrop`),
 * drawn at 96 by 96 on a canvas and written out again as a new JPEG. Drawing it again is what drops the camera's details (where
 * and when it was taken): only the pixels are kept. A transparent picture gets a white background, since a JPEG has none. The
 * quality steps down until the result fits core's size limit. Nothing leaves the device here; nothing is logged.
 */

import { AVATAR_PICTURE_SIZE, PICTURE_WORDS, checkAvatarPicture, squareCrop } from "@home-budget/core";

/** The picture ready to save, or why the file couldn't be used. */
export type Shrunk =
	{ readonly ok: true; readonly url: string } | { readonly ok: false; readonly error: string };

/** The JPEG qualities to try, best first: the first one that fits the size limit is used. */
const QUALITIES = [0.85, 0.7, 0.55, 0.4, 0.25] as const;

/** Makes a picked photo small enough to save as an avatar, dropping the camera's details. */
export async function shrinkPicture(file: Blob): Promise<Shrunk> {
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file);
	} catch {
		return { ok: false, error: PICTURE_WORDS.unreadable };
	}
	try {
		const canvas = document.createElement("canvas");
		canvas.width = AVATAR_PICTURE_SIZE;
		canvas.height = AVATAR_PICTURE_SIZE;
		const context = canvas.getContext("2d");
		if (context === null) return { ok: false, error: PICTURE_WORDS.unreadable };
		const { x, y, side } = squareCrop(bitmap.width, bitmap.height);
		context.fillStyle = "#ffffff";
		context.fillRect(0, 0, AVATAR_PICTURE_SIZE, AVATAR_PICTURE_SIZE);
		context.drawImage(bitmap, x, y, side, side, 0, 0, AVATAR_PICTURE_SIZE, AVATAR_PICTURE_SIZE);
		for (const quality of QUALITIES) {
			const url = canvas.toDataURL("image/jpeg", quality);
			if (checkAvatarPicture(url).ok) return { ok: true, url };
		}
		return { ok: false, error: PICTURE_WORDS.tooBig };
	} finally {
		bitmap.close();
	}
}
