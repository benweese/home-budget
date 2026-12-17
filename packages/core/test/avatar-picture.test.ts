import { describe, expect, it } from "vitest";
import {
	AVATAR_PICTURE_MAX_BYTES,
	AVATAR_PICTURE_MAX_CHARS,
	AVATAR_PICTURE_MAX_SIDE,
	AVATAR_SOURCE_MAX_BYTES,
	PICTURE_WORDS,
	avatarPictureOf,
	checkAvatarPicture,
	checkAvatarSource,
	squareCrop,
} from "../src/avatar-picture.ts";
import { dataUrl, jpeg, png, webpExtended, webpLossless, webpLossy } from "./support/pictures.ts";

const refused = (error: string) => ({ ok: false, error });

describe("checkAvatarPicture: good pictures", () => {
	it("takes a PNG, a JPEG and the three kinds of WebP, and reports kind, size and bytes", () => {
		const cases = [
			["png", png(96, 96), 96, 96],
			["jpeg", jpeg(96, 80), 96, 80],
			["webp", webpLossy(64, 48), 64, 48],
			["webp", webpLossless(33, 17), 33, 17],
			["webp", webpExtended(256, 1), 256, 1],
		] as const;
		for (const [type, bytes, width, height] of cases) {
			const sent = dataUrl(type, bytes);
			expect(checkAvatarPicture(sent)).toEqual({
				ok: true,
				value: { dataUrl: sent, type, bytes: bytes.length, width, height },
			});
		}
	});
	it("allows exactly the largest side, and refuses one pixel more, on either side", () => {
		expect(checkAvatarPicture(dataUrl("png", png(AVATAR_PICTURE_MAX_SIDE, AVATAR_PICTURE_MAX_SIDE))).ok).toBe(
			true,
		);
		expect(checkAvatarPicture(dataUrl("png", png(AVATAR_PICTURE_MAX_SIDE + 1, 10)))).toEqual(
			refused(PICTURE_WORDS.tooBig),
		);
		expect(checkAvatarPicture(dataUrl("png", png(10, AVATAR_PICTURE_MAX_SIDE + 1)))).toEqual(
			refused(PICTURE_WORDS.tooBig),
		);
		expect(checkAvatarPicture(dataUrl("jpeg", jpeg(AVATAR_PICTURE_MAX_SIDE + 1, 10)))).toEqual(
			refused(PICTURE_WORDS.tooBig),
		);
		expect(checkAvatarPicture(dataUrl("jpeg", jpeg(10, AVATAR_PICTURE_MAX_SIDE + 1)))).toEqual(
			refused(PICTURE_WORDS.tooBig),
		);
		expect(checkAvatarPicture(dataUrl("webp", webpLossless(AVATAR_PICTURE_MAX_SIDE + 1, 10)))).toEqual(
			refused(PICTURE_WORDS.tooBig),
		);
	});
	it("refuses a picture with no width or no height", () => {
		expect(checkAvatarPicture(dataUrl("png", png(0, 10)))).toEqual(refused(PICTURE_WORDS.tooBig));
		expect(checkAvatarPicture(dataUrl("png", png(10, 0)))).toEqual(refused(PICTURE_WORDS.tooBig));
		expect(checkAvatarPicture(dataUrl("jpeg", jpeg(0, 10)))).toEqual(refused(PICTURE_WORDS.tooBig));
	});
	it("decodes every padding length", () => {
		// PNG is 45 bytes (45 % 3 = 0, no padding); add bytes to the JPEG to reach each remainder.
		for (const extra of [0, 1, 2]) {
			const bytes = jpeg(8, 8);
			bytes.splice(bytes.length - 2, 0, ...Array.from({ length: extra }, () => 0));
			const sent = dataUrl("jpeg", bytes);
			// A JPEG with padding bytes before the end marker is still a JPEG; its decoded length is what was built.
			const answer = checkAvatarPicture(sent);
			expect(answer.ok && answer.value.bytes).toBe(bytes.length);
		}
	});
});

describe("checkAvatarPicture: what is refused", () => {
	it("refuses anything that is not a string", () => {
		for (const value of [undefined, null, 1, {}, [], true]) {
			expect(checkAvatarPicture(value)).toEqual(refused(PICTURE_WORDS.notPicture));
		}
	});
	it("refuses SVG, GIF, an address, a bare string and a wrong prefix", () => {
		const good = Buffer.from(png(8, 8)).toString("base64");
		const bad = [
			`data:image/svg+xml;base64,${good}`,
			`data:image/gif;base64,${good}`,
			`data:image/png;charset=utf-8;base64,${good}`,
			`data:text/html;base64,${good}`,
			`data:image/png,${good}`,
			`https://example.com/a.png`,
			`/api/people/gomez/avatar`,
			good,
			"",
			`DATA:image/png;base64,${good}`,
			` data:image/png;base64,${good}`,
			`data:image/png;base64,${good} `,
			`data:image/png;base64,`,
		];
		for (const sent of bad) expect(checkAvatarPicture(sent)).toEqual(refused(PICTURE_WORDS.notPicture));
	});
	it("refuses base64 that is not strict: line breaks, spaces, URL-safe letters, bad length or padding in the middle", () => {
		const good = Buffer.from(png(8, 8)).toString("base64");
		const bad = [
			`data:image/png;base64,${good.slice(0, 8)}\n${good.slice(8)}`,
			`data:image/png;base64,${good.slice(0, 8)} ${good.slice(8)}`,
			`data:image/png;base64,${good.replaceAll("+", "-").replaceAll("/", "_")}x`,
			`data:image/png;base64,${good.slice(0, -1)}`,
			`data:image/png;base64,${good}=`,
			`data:image/png;base64,=${good.slice(1)}`,
			`data:image/png;base64,${good.slice(0, 4)}=${good.slice(5)}`,
			`data:image/png;base64,${good}%3D`,
		];
		for (const sent of bad) expect(checkAvatarPicture(sent)).toEqual(refused(PICTURE_WORDS.notPicture));
	});
	it("refuses a picture whose first bytes are not the kind it says", () => {
		expect(checkAvatarPicture(dataUrl("jpeg", png(8, 8)))).toEqual(refused(PICTURE_WORDS.unreadable));
		expect(checkAvatarPicture(dataUrl("png", jpeg(8, 8)))).toEqual(refused(PICTURE_WORDS.unreadable));
		expect(checkAvatarPicture(dataUrl("webp", png(8, 8)))).toEqual(refused(PICTURE_WORDS.unreadable));
		// An SVG with the right words but not the bytes.
		const svg = [...Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>')];
		for (const kind of ["jpeg", "png", "webp"] as const) {
			expect(checkAvatarPicture(dataUrl(kind, svg))).toEqual(refused(PICTURE_WORDS.unreadable));
		}
	});
	it("refuses a PNG that is too short, has no header chunk first or doesn't end with its end chunk", () => {
		const base = png(8, 8);
		expect(checkAvatarPicture(dataUrl("png", base.slice(0, 44)))).toEqual(refused(PICTURE_WORDS.unreadable));
		const wrongLength = [...base];
		wrongLength[11] = 14;
		expect(checkAvatarPicture(dataUrl("png", wrongLength))).toEqual(refused(PICTURE_WORDS.unreadable));
		const wrongName = [...base];
		wrongName[12] = 0x58;
		expect(checkAvatarPicture(dataUrl("png", wrongName))).toEqual(refused(PICTURE_WORDS.unreadable));
		const wrongEnd = [...base];
		wrongEnd[wrongEnd.length - 1] = 0;
		expect(checkAvatarPicture(dataUrl("png", wrongEnd))).toEqual(refused(PICTURE_WORDS.unreadable));
		const wrongSignature = [...base];
		wrongSignature[7] = 0x0b;
		expect(checkAvatarPicture(dataUrl("png", wrongSignature))).toEqual(refused(PICTURE_WORDS.unreadable));
	});
	it("refuses a JPEG with no end marker, no frame header, a broken segment or a short frame header", () => {
		const base = jpeg(8, 8);
		expect(checkAvatarPicture(dataUrl("jpeg", base.slice(0, -1)))).toEqual(refused(PICTURE_WORDS.unreadable));
		// The frame marker renamed to a table marker (C4): no frame header is found before the end.
		const noFrame = [...base];
		noFrame[21] = 0xc4;
		expect(checkAvatarPicture(dataUrl("jpeg", noFrame))).toEqual(refused(PICTURE_WORDS.unreadable));
		// A segment that doesn't start with FF.
		const broken = [...base];
		broken[20] = 0x00;
		expect(checkAvatarPicture(dataUrl("jpeg", broken))).toEqual(refused(PICTURE_WORDS.unreadable));
		// A segment length under 2.
		const zero = [...base];
		zero[4] = 0;
		zero[5] = 1;
		expect(checkAvatarPicture(dataUrl("jpeg", zero))).toEqual(refused(PICTURE_WORDS.unreadable));
		// A frame header too short to hold a size.
		const short = [...base];
		short[22] = 0;
		short[23] = 7;
		expect(checkAvatarPicture(dataUrl("jpeg", short))).toEqual(refused(PICTURE_WORDS.unreadable));
		expect(checkAvatarPicture(dataUrl("jpeg", [0xff, 0xd8, 0xff, 0xd9]))).toEqual(
			refused(PICTURE_WORDS.unreadable),
		);
	});
	it("walks past fill bytes (FF FF) between JPEG segments, and reads the other frame kinds", () => {
		const base = jpeg(20, 10);
		const padded = [...base.slice(0, 20), 0xff, ...base.slice(20)];
		expect(checkAvatarPicture(dataUrl("jpeg", padded))).toMatchObject({
			ok: true,
			value: { width: 20, height: 10 },
		});
		for (const marker of [0xc1, 0xc2, 0xc3, 0xc5, 0xc7, 0xc9, 0xcb, 0xcd, 0xcf]) {
			const other = [...base];
			other[21] = marker;
			expect(checkAvatarPicture(dataUrl("jpeg", other))).toMatchObject({
				ok: true,
				value: { width: 20, height: 10 },
			});
		}
		for (const marker of [0xc8, 0xcc, 0xc4]) {
			const other = [...base];
			other[21] = marker;
			expect(checkAvatarPicture(dataUrl("jpeg", other)).ok).toBe(false);
		}
	});
	it("refuses a WebP whose size field is wrong, whose first chunk is unknown or whose lossy start code or lossless signature is wrong", () => {
		for (const make of [webpLossy, webpLossless, webpExtended]) {
			const base = make(8, 8);
			const lie = [...base];
			lie[4] = (lie[4] ?? 0) + 1;
			expect(checkAvatarPicture(dataUrl("webp", lie))).toEqual(refused(PICTURE_WORDS.unreadable));
			const high = [...base];
			high[7] = 1;
			expect(checkAvatarPicture(dataUrl("webp", high))).toEqual(refused(PICTURE_WORDS.unreadable));
			const midLie = [...base];
			midLie[6] = 1;
			expect(checkAvatarPicture(dataUrl("webp", midLie))).toEqual(refused(PICTURE_WORDS.unreadable));
			const unknown = [...base];
			unknown[15] = 0x5a;
			expect(checkAvatarPicture(dataUrl("webp", unknown))).toEqual(refused(PICTURE_WORDS.unreadable));
			const notWebp = [...base];
			notWebp[11] = 0x51;
			expect(checkAvatarPicture(dataUrl("webp", notWebp))).toEqual(refused(PICTURE_WORDS.unreadable));
			const notRiff = [...base];
			notRiff[0] = 0x51;
			expect(checkAvatarPicture(dataUrl("webp", notRiff))).toEqual(refused(PICTURE_WORDS.unreadable));
			expect(checkAvatarPicture(dataUrl("webp", base.slice(0, 29)))).toEqual(
				refused(PICTURE_WORDS.unreadable),
			);
		}
		const lossy = webpLossy(8, 8);
		lossy[25] = 0;
		expect(checkAvatarPicture(dataUrl("webp", lossy))).toEqual(refused(PICTURE_WORDS.unreadable));
		const lossless = webpLossless(8, 8);
		lossless[20] = 0;
		expect(checkAvatarPicture(dataUrl("webp", lossless))).toEqual(refused(PICTURE_WORDS.unreadable));
	});
	it("masks the lossy frame's two scale bits so they never add to the size", () => {
		const lossy = webpLossy(8, 8);
		lossy[27] = 0xc0;
		lossy[29] = 0x40;
		expect(checkAvatarPicture(dataUrl("webp", lossy))).toMatchObject({
			ok: true,
			value: { width: 8, height: 8 },
		});
	});
	it("holds the size of a decoded picture to its limit, to the byte", () => {
		const fits = [...png(8, 8)];
		fits.splice(33, 0, ...Array.from({ length: AVATAR_PICTURE_MAX_BYTES - fits.length }, () => 0));
		expect(fits).toHaveLength(AVATAR_PICTURE_MAX_BYTES);
		expect(checkAvatarPicture(dataUrl("png", fits)).ok).toBe(true);
		const over = [...png(8, 8)];
		over.splice(33, 0, ...Array.from({ length: AVATAR_PICTURE_MAX_BYTES + 1 - over.length }, () => 0));
		expect(checkAvatarPicture(dataUrl("png", over))).toEqual(refused(PICTURE_WORDS.tooBig));
	});
	it("refuses a string longer than the longest allowed address without reading it", () => {
		const huge = `data:image/png;base64,${"A".repeat(AVATAR_PICTURE_MAX_CHARS)}`;
		expect(checkAvatarPicture(huge)).toEqual(refused(PICTURE_WORDS.tooBig));
		const limit = "data:image/jpeg;base64,".length + Math.ceil(AVATAR_PICTURE_MAX_BYTES / 3) * 4;
		expect(AVATAR_PICTURE_MAX_CHARS).toBe(limit);
		// Exactly the limit is read (and found not to be a picture), not refused as too big.
		const atLimit = `data:image/jpeg;base64,${"A".repeat(limit - "data:image/jpeg;base64,".length - 2)}==`;
		expect(atLimit).toHaveLength(limit);
		expect(checkAvatarPicture(atLimit)).toEqual(refused(PICTURE_WORDS.unreadable));
	});
	it("never repeats what was sent in its words", () => {
		const sent = `data:image/svg+xml;base64,${Buffer.from("<script>alert(1)</script>").toString("base64")}`;
		const answer = checkAvatarPicture(sent);
		expect(answer.ok).toBe(false);
		expect(JSON.stringify(answer)).not.toContain("script");
	});
});

describe("checkAvatarPicture: the edges of each format", () => {
	it("reads width and height the right way round in all three formats", () => {
		expect(checkAvatarPicture(dataUrl("png", png(100, 50)))).toMatchObject({
			ok: true,
			value: { width: 100, height: 50 },
		});
		expect(checkAvatarPicture(dataUrl("png", png(50, 100)))).toMatchObject({
			ok: true,
			value: { width: 50, height: 100 },
		});
		expect(checkAvatarPicture(dataUrl("jpeg", jpeg(100, 50)))).toMatchObject({
			ok: true,
			value: { width: 100, height: 50 },
		});
		expect(checkAvatarPicture(dataUrl("webp", webpLossy(100, 50)))).toMatchObject({
			ok: true,
			value: { width: 100, height: 50 },
		});
		expect(checkAvatarPicture(dataUrl("webp", webpLossless(100, 50)))).toMatchObject({
			ok: true,
			value: { width: 100, height: 50 },
		});
		expect(checkAvatarPicture(dataUrl("webp", webpExtended(100, 50)))).toMatchObject({
			ok: true,
			value: { width: 100, height: 50 },
		});
	});
	it("walks past an empty segment (length 2), refuses one whose length is under 2, and reads a frame header of exactly 8", () => {
		const frame = [0xff, 0xc0, 0, 8, 8, 0, 50, 0, 100];
		const empty = [0xff, 0xd8, 0xff, 0xe0, 0, 2, ...frame, 0xff, 0xd9];
		expect(checkAvatarPicture(dataUrl("jpeg", empty))).toMatchObject({
			ok: true,
			value: { width: 100, height: 50 },
		});
		for (const length of [0, 1]) {
			const broken = [0xff, 0xd8, 0xff, 0xe0, 0, length, ...frame, 0xff, 0xd9];
			expect(checkAvatarPicture(dataUrl("jpeg", broken))).toEqual(refused(PICTURE_WORDS.unreadable));
		}
		// A frame header that says it is 7 long can't hold a size.
		const shortFrame = [0xff, 0xd8, 0xff, 0xc0, 0, 7, 8, 0, 50, 0, 100, 0xff, 0xd9];
		expect(checkAvatarPicture(dataUrl("jpeg", shortFrame))).toEqual(refused(PICTURE_WORDS.unreadable));
	});
	it("takes the smallest extended WebP (its header and nothing more), 30 bytes", () => {
		const chunk = [0, 0, 0, 0, 7, 0, 0, 7, 0, 0];
		const body = [...Buffer.from("WEBPVP8X"), 10, 0, 0, 0, ...chunk];
		const file = [...Buffer.from("RIFF"), body.length, 0, 0, 0, ...body];
		expect(file).toHaveLength(30);
		expect(checkAvatarPicture(dataUrl("webp", file))).toMatchObject({
			ok: true,
			value: { width: 8, height: 8 },
		});
	});
	it("holds the limits to the numbers written in the docs", () => {
		expect(AVATAR_PICTURE_MAX_BYTES).toBe(10_240);
		expect(AVATAR_PICTURE_MAX_SIDE).toBe(256);
		expect(AVATAR_SOURCE_MAX_BYTES).toBe(10_485_760);
	});
});

describe("avatarPictureOf", () => {
	it("gives back a good stored picture and null for anything else", () => {
		const good = dataUrl("png", png(8, 8));
		expect(avatarPictureOf(good)).toBe(good);
		expect(avatarPictureOf(null)).toBeNull();
		expect(avatarPictureOf(undefined)).toBeNull();
		expect(avatarPictureOf("")).toBeNull();
		expect(avatarPictureOf("https://example.com/a.png")).toBeNull();
		expect(avatarPictureOf(dataUrl("png", jpeg(8, 8)))).toBeNull();
	});
});

describe("squareCrop", () => {
	it("cuts the middle square: a wide picture loses its sides, a tall one its top and bottom", () => {
		expect(squareCrop(300, 100)).toEqual({ x: 100, y: 0, side: 100 });
		expect(squareCrop(100, 300)).toEqual({ x: 0, y: 100, side: 100 });
		expect(squareCrop(100, 100)).toEqual({ x: 0, y: 0, side: 100 });
		expect(squareCrop(101, 100)).toEqual({ x: 0, y: 0, side: 100 });
		expect(squareCrop(103, 100)).toEqual({ x: 1, y: 0, side: 100 });
		expect(squareCrop(100, 103)).toEqual({ x: 0, y: 1, side: 100 });
	});
});

describe("checkAvatarSource", () => {
	it("takes a JPEG, PNG or WebP up to the limit, to the byte", () => {
		for (const type of ["image/jpeg", "image/png", "image/webp"]) {
			expect(checkAvatarSource({ type, size: 1 })).toEqual({ ok: true });
			expect(checkAvatarSource({ type, size: AVATAR_SOURCE_MAX_BYTES })).toEqual({ ok: true });
			expect(checkAvatarSource({ type, size: AVATAR_SOURCE_MAX_BYTES + 1 })).toEqual({
				ok: false,
				error: PICTURE_WORDS.tooBigFile,
			});
		}
	});
	it("refuses another kind, whatever its size, saying the type first", () => {
		for (const type of ["image/svg+xml", "image/gif", "text/html", "", "image/jpeg2", "IMAGE/PNG"]) {
			expect(checkAvatarSource({ type, size: 1 })).toEqual({ ok: false, error: PICTURE_WORDS.wrongType });
		}
		expect(checkAvatarSource({ type: "image/gif", size: AVATAR_SOURCE_MAX_BYTES + 1 })).toEqual({
			ok: false,
			error: PICTURE_WORDS.wrongType,
		});
	});
});
