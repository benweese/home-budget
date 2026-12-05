import { inflateSync } from "node:zlib";

/** A decoded 8-bit PNG: width, height and the pixels as RGBA bytes. */
export interface Png {
	width: number;
	height: number;
	rgba: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** True when the bytes start with the PNG signature. */
export function isPng(bytes: Uint8Array): boolean {
	return SIGNATURE.every((b, i) => bytes[i] === b);
}

/** Width and height from the IHDR chunk, without decoding the pixels. */
export function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return { width: view.getUint32(16), height: view.getUint32(20) };
}

function paeth(a: number, b: number, c: number): number {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	if (pa <= pb && pa <= pc) return a;
	return pb <= pc ? b : c;
}

/**
 * A small decoder for the PNGs this app ships: 8-bit, not interlaced, RGB (type 2) or RGBA (type 6). It exists so a
 * test can look at pixels without a test-only image dependency. Anything else throws.
 */
export function decodePng(bytes: Uint8Array): Png {
	if (!isPng(bytes)) throw new Error("not a PNG");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const { width, height } = pngDimensions(bytes);
	const depth = bytes[24];
	const colorType = bytes[25];
	const interlace = bytes[28];
	if (depth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
		throw new Error(
			`only 8-bit RGB or RGBA PNGs that are not interlaced are supported (this one: depth ${String(depth)}, colour type ${String(colorType)}, interlace ${String(interlace)}); re-export it as PNG24: or PNG32:`,
		);
	}
	const channels = colorType === 2 ? 3 : 4;
	const idat: Uint8Array[] = [];
	for (let at = 8; at < bytes.length;) {
		const length = view.getUint32(at);
		const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
		if (type === "IDAT") idat.push(bytes.subarray(at + 8, at + 8 + length));
		at += 12 + length;
	}
	const raw = inflateSync(Buffer.concat(idat));
	const stride = width * channels;
	const rgba = new Uint8Array(width * height * 4);
	const prev = new Uint8Array(stride);
	const row = new Uint8Array(stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)] ?? 0;
		for (let i = 0; i < stride; i++) {
			const x = raw[y * (stride + 1) + 1 + i] ?? 0;
			const left = i >= channels ? (row[i - channels] ?? 0) : 0;
			const up = prev[i] ?? 0;
			const upLeft = i >= channels ? (prev[i - channels] ?? 0) : 0;
			const add = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter] ?? 0;
			row[i] = (x + add) & 255;
		}
		for (let px = 0; px < width; px++) {
			const to = (y * width + px) * 4;
			rgba[to] = row[px * channels] ?? 0;
			rgba[to + 1] = row[px * channels + 1] ?? 0;
			rgba[to + 2] = row[px * channels + 2] ?? 0;
			rgba[to + 3] = channels === 4 ? (row[px * channels + 3] ?? 255) : 255;
		}
		prev.set(row);
	}
	return { width, height, rgba };
}

/** The pixel at (x, y) as [r, g, b]. */
export function pixelAt(png: Png, x: number, y: number): [number, number, number] {
	const at = (y * png.width + x) * 4;
	return [png.rgba[at] ?? 0, png.rgba[at + 1] ?? 0, png.rgba[at + 2] ?? 0];
}
