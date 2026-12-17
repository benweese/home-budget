/** Tiny picture files built byte by byte for the avatar picture checks: right in shape (signature, size, ending), not meant to be drawn. */

const text = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number): number[] => [(n >>> 8) & 255, n & 255];
const le16 = (n: number): number[] => [n & 255, (n >>> 8) & 255];
const le24 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
const le32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

export const png = (width: number, height: number): number[] => [
	0x89,
	0x50,
	0x4e,
	0x47,
	0x0d,
	0x0a,
	0x1a,
	0x0a,
	...be32(13),
	...text("IHDR"),
	...be32(width),
	...be32(height),
	8,
	2,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	...be32(0),
	...text("IEND"),
	0xae,
	0x42,
	0x60,
	0x82,
];

export const jpeg = (width: number, height: number): number[] => [
	0xff,
	0xd8,
	0xff,
	0xe0,
	...be16(16),
	...text("JFIF"),
	0,
	1,
	1,
	0,
	0,
	1,
	0,
	1,
	0,
	0,
	0xff,
	0xc0,
	...be16(11),
	8,
	...be16(height),
	...be16(width),
	1,
	1,
	0x11,
	0,
	0xff,
	0xd9,
];

/** A lossy ("VP8 ") WebP header: frame tag, start code, 14-bit width and height. */
export const webpLossy = (width: number, height: number): number[] => {
	const chunk = [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height), 0, 0, 0, 0];
	const body = [...text("WEBP"), ...text("VP8 "), ...le32(chunk.length), ...chunk];
	return [...text("RIFF"), ...le32(body.length), ...body];
};

export const webpLossless = (width: number, height: number): number[] => {
	const bits = width - 1 + (height - 1) * 16384;
	const chunk = [0x2f, ...le32(bits), 0, 0, 0, 0, 0, 0, 0, 0];
	const body = [...text("WEBP"), ...text("VP8L"), ...le32(chunk.length), ...chunk];
	return [...text("RIFF"), ...le32(body.length), ...body];
};

export const webpExtended = (width: number, height: number): number[] => {
	const chunk = [0, 0, 0, 0, ...le24(width - 1), ...le24(height - 1), 0, 0, 0, 0, 0, 0];
	const body = [...text("WEBP"), ...text("VP8X"), ...le32(chunk.length), ...chunk];
	return [...text("RIFF"), ...le32(body.length), ...body];
};

export const dataUrl = (kind: "jpeg" | "png" | "webp", bytes: readonly number[]): string =>
	`data:image/${kind};base64,${Buffer.from(bytes).toString("base64")}`;
