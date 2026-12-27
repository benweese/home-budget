/**
 * An uploaded avatar picture, checked as pure functions. The page shrinks whatever a person picks to a small square and
 * re-encodes it (which also drops the camera's metadata), then sends it as a data address. The Worker runs `checkAvatarPicture`
 * on it again and stores the address only when it is what the page makes: a JPEG, PNG or WebP of a few kilobytes, small
 * on both sides, whose bytes really are that kind of file. Nothing else gets in: no SVG (it can carry script), no GIF, no
 * address to somewhere else, no extra text around the data.
 *
 * Not a money rule. No sentence here repeats what was sent, and a picture is never written to a log.
 */

/** The kinds of picture that are stored, and the word each has in the data address. */
export const AVATAR_PICTURE_TYPES = ["jpeg", "png", "webp"] as const;

/** One picture kind the app stores. */
export type AvatarPictureType = (typeof AVATAR_PICTURE_TYPES)[number];

/** The longest side of a stored picture, in pixels: the page makes 96, and a little room is allowed. */
export const AVATAR_PICTURE_MAX_SIDE = 256;
/** The page shrinks a picture to this many pixels on each side. */
export const AVATAR_PICTURE_SIZE = 96;
/** The most bytes a stored picture may have once decoded (about 13.7 KB as a data address, so the request stays under 16 KB). */
export const AVATAR_PICTURE_MAX_BYTES = 10 * 1024;
/** The largest file a person may pick to start from, before the page shrinks it. */
export const AVATAR_SOURCE_MAX_BYTES = 10 * 1024 * 1024;

/** The refusals for an uploaded picture; none repeats what was sent. */
export const PICTURE_WORDS = {
	notPicture: "That isn't a picture the app can use. Pick a JPEG, PNG or WebP picture.",
	tooBig: "That picture is too big. Pick a smaller one.",
	tooBigFile: "That file is too big. Pick a picture under 10 MB.",
	wrongType: "Use a JPEG, PNG or WebP picture.",
	unreadable: "The app couldn't read that picture. Pick another one.",
} as const;

/** What a good picture is: its data address as it is stored, what kind it is, how big it is. */
export interface AvatarPicture {
	readonly dataUrl: string;
	readonly type: AvatarPictureType;
	readonly bytes: number;
	readonly width: number;
	readonly height: number;
}

type PictureCheck =
	{ readonly ok: true; readonly value: AvatarPicture } | { readonly ok: false; readonly error: string };

const bad = (error: string): PictureCheck => ({ ok: false, error });

const PREFIX = /^data:image\/(jpeg|png|webp);base64,/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** The longest data address that can hold {@link AVATAR_PICTURE_MAX_BYTES} bytes: checked first, so a huge string is never walked. */
export const AVATAR_PICTURE_MAX_CHARS =
	"data:image/jpeg;base64,".length + Math.ceil(AVATAR_PICTURE_MAX_BYTES / 3) * 4;

/** Base64 to bytes. The text has already been checked: a multiple of four characters, the alphabet, padding only at the end. */
function decode(text: string): Uint8Array {
	const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
	const bytes = new Uint8Array((text.length / 4) * 3 - padding);
	let out = 0;
	for (let at = 0; at < text.length; at += 4) {
		let chunk = 0;
		for (let i = 0; i < 4; i++) {
			const char = text.charAt(at + i);
			chunk = chunk * 64 + (char === "=" ? 0 : ALPHABET.indexOf(char));
		}
		for (let shift = 16; shift >= 0 && out < bytes.length; shift -= 8) {
			bytes[out++] = Math.floor(chunk / 2 ** shift) % 256;
		}
	}
	return bytes;
}

const byteAt = (bytes: Uint8Array, at: number): number => bytes.at(at) ?? -1;
const u16be = (bytes: Uint8Array, at: number): number => byteAt(bytes, at) * 256 + byteAt(bytes, at + 1);
const u32be = (bytes: Uint8Array, at: number): number => u16be(bytes, at) * 65536 + u16be(bytes, at + 2);
const u16le = (bytes: Uint8Array, at: number): number => byteAt(bytes, at) + byteAt(bytes, at + 1) * 256;
const u24le = (bytes: Uint8Array, at: number): number => u16le(bytes, at) + byteAt(bytes, at + 2) * 65536;
const startsWith = (bytes: Uint8Array, at: number, expected: readonly number[]): boolean =>
	expected.every((value, i) => byteAt(bytes, at + i) === value);
const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));

interface Size {
	readonly width: number;
	readonly height: number;
}

/** A PNG: the signature, then the header chunk first (its width and height), and the end chunk last. */
function pngSize(bytes: Uint8Array): Size | undefined {
	if (bytes.length < 45) return undefined;
	if (!startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return undefined;
	if (u32be(bytes, 8) !== 13 || !startsWith(bytes, 12, ascii("IHDR"))) return undefined;
	if (!startsWith(bytes, bytes.length - 12, [0, 0, 0, 0, ...ascii("IEND"), 0xae, 0x42, 0x60, 0x82]))
		return undefined;
	return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
}

/** The "start of frame" markers: the ones that carry the picture's size. */
const isFrameMarker = (marker: number): boolean =>
	marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** A JPEG: starts FF D8 FF, ends FF D9, and a frame header (read by walking the segments) says how big it is. */
function jpegSize(bytes: Uint8Array): Size | undefined {
	if (!startsWith(bytes, 0, [0xff, 0xd8, 0xff])) return undefined;
	if (!startsWith(bytes, bytes.length - 2, [0xff, 0xd9])) return undefined;
	let at = 2;
	while (at < bytes.length) {
		if (byteAt(bytes, at) !== 0xff) return undefined;
		const marker = byteAt(bytes, at + 1);
		if (marker === 0xff) {
			at += 1;
			continue;
		}
		const length = u16be(bytes, at + 2);
		if (length < 2) return undefined;
		if (isFrameMarker(marker)) {
			if (length < 8) return undefined;
			return { width: u16be(bytes, at + 7), height: u16be(bytes, at + 5) };
		}
		at += 2 + length;
	}
	return undefined;
}

/** A WebP: RIFF, the size of the rest, WEBP, then one of the three kinds of first chunk (plain, lossless or extended), each with its size. */
function webpSize(bytes: Uint8Array): Size | undefined {
	if (bytes.length < 30 || !startsWith(bytes, 0, ascii("RIFF")) || !startsWith(bytes, 8, ascii("WEBP"))) {
		return undefined;
	}
	// A stored picture is under 64 KB, so the size field's top two bytes are zero.
	if (byteAt(bytes, 6) !== 0 || byteAt(bytes, 7) !== 0 || u16le(bytes, 4) !== bytes.length - 8)
		return undefined;
	if (startsWith(bytes, 12, ascii("VP8 "))) {
		if (!startsWith(bytes, 23, [0x9d, 0x01, 0x2a])) return undefined;
		return { width: u16le(bytes, 26) % 16384, height: u16le(bytes, 28) % 16384 };
	}
	if (startsWith(bytes, 12, ascii("VP8L"))) {
		if (byteAt(bytes, 20) !== 0x2f) return undefined;
		const bits = u16le(bytes, 21) + u16le(bytes, 23) * 65536;
		return { width: (bits % 16384) + 1, height: Math.floor(bits / 16384) + 1 };
	}
	if (startsWith(bytes, 12, ascii("VP8X")))
		return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
	return undefined;
}

const SIZE_OF: Readonly<Record<AvatarPictureType, (bytes: Uint8Array) => Size | undefined>> = {
	jpeg: jpegSize,
	png: pngSize,
	webp: webpSize,
};

/**
 * A picture as sent: `data:image/jpeg|png|webp;base64,<data>` and nothing else. It is refused when it is not that exactly (SVG,
 * GIF, an address, spaces or line breaks, bad padding), when it is over {@link AVATAR_PICTURE_MAX_BYTES} decoded, when its
 * first bytes are not the kind of file it says (a JPEG says so with FF D8 FF, a PNG with its 8-byte signature, a WebP with RIFF
 * and WEBP), when it doesn't end the way that kind ends or says a different length, and when it is wider or taller than
 * {@link AVATAR_PICTURE_MAX_SIDE} pixels or has no size at all.
 */
export function checkAvatarPicture(sent: unknown): PictureCheck {
	if (typeof sent !== "string") return bad(PICTURE_WORDS.notPicture);
	if (sent.length > AVATAR_PICTURE_MAX_CHARS) return bad(PICTURE_WORDS.tooBig);
	const prefix = PREFIX.exec(sent);
	if (prefix === null) return bad(PICTURE_WORDS.notPicture);
	const data = sent.slice(prefix[0].length);
	if (data.length % 4 !== 0 || !BASE64.test(data)) return bad(PICTURE_WORDS.notPicture);
	const bytes = decode(data);
	if (bytes.length > AVATAR_PICTURE_MAX_BYTES) return bad(PICTURE_WORDS.tooBig);
	const type = AVATAR_PICTURE_TYPES.find((kind) => kind === prefix[1]);
	if (type === undefined) return bad(PICTURE_WORDS.notPicture);
	// eslint-disable-next-line security/detect-object-injection -- `type` is one of AVATAR_PICTURE_TYPES
	const size = SIZE_OF[type](bytes);
	if (size === undefined) return bad(PICTURE_WORDS.unreadable);
	const { width, height } = size;
	if (width < 1 || height < 1 || width > AVATAR_PICTURE_MAX_SIDE || height > AVATAR_PICTURE_MAX_SIDE) {
		return bad(PICTURE_WORDS.tooBig);
	}
	return { ok: true, value: { dataUrl: sent, type, bytes: bytes.length, width, height } };
}

/**
 * The square to cut from the middle of a picture before it is shrunk: its left and top edges and its side. A wide picture loses
 * its sides, a tall one its top and bottom, and a picture that is already square is used whole.
 */
export function squareCrop(
	width: number,
	height: number,
): { readonly x: number; readonly y: number; readonly side: number } {
	const side = Math.min(width, height);
	return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side };
}

/** What the page checks about a file before it tries to read it: its kind and its size. `type` is the file's own claim (the page reads the picture itself next). */
export function checkAvatarSource(file: {
	readonly type: string;
	readonly size: number;
}): { readonly ok: true } | { readonly ok: false; readonly error: string } {
	if (!AVATAR_PICTURE_TYPES.some((kind) => file.type === `image/${kind}`)) {
		return { ok: false, error: PICTURE_WORDS.wrongType };
	}
	if (file.size > AVATAR_SOURCE_MAX_BYTES) return { ok: false, error: PICTURE_WORDS.tooBigFile };
	return { ok: true };
}

/** A stored value as page data: the picture's data address when it is still a good picture, else null (a row edited by hand shows no picture). */
export function avatarPictureOf(stored: unknown): string | null {
	const checked = checkAvatarPicture(stored);
	return checked.ok ? checked.value.dataUrl : null;
}
