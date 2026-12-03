/**
 * Just enough of the zip format to read and write a spreadsheet file (an .xlsx is a zip of XML files). Reading
 * handles stored and deflated entries from the central directory; it refuses zip64 files and anything that would
 * unpack to an unreasonable size. Nothing is ever written to disk from here: entries stay in memory.
 */

import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

const MAX_ENTRIES = 5_000;
/** A spreadsheet download of years of budget rows is a few MB unpacked; anything past this is not one. */
export const MAX_TOTAL_BYTES = 100 * 1024 * 1024;

export type ZipFiles = Map<string, Buffer>;

/** Reads every file of a zip into memory. Throws a plain-words Error when the file isn't a readable zip. */
export function readZip(buf: Buffer): ZipFiles {
	try {
		return readZipParts(buf);
	} catch (e) {
		// A cut-short or scrambled file makes the byte reads and the unpacking throw their own technical errors.
		if (e instanceof RangeError || (e instanceof Error && "code" in e && typeof e.code === "string"))
			throw new Error(
				"The zip is cut short or damaged (was the download interrupted?). Download the file again.",
				{ cause: e },
			);
		throw e;
	}
}

function readZipParts(buf: Buffer): ZipFiles {
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	if (eocd === -1)
		throw new Error("This isn't a zip file (an .xlsx download is one). Is it the Excel download?");
	const total = buf.readUInt16LE(eocd + 10);
	const dirOffset = buf.readUInt32LE(eocd + 16);
	if (total === 0xffff || dirOffset === 0xffffffff)
		throw new Error("This zip uses the zip64 format, which the import doesn't read.");
	if (total > MAX_ENTRIES) throw new Error("This zip holds too many files to be a spreadsheet.");
	const files: ZipFiles = new Map();
	let pos = dirOffset;
	let bytes = 0;
	for (let n = 0; n < total; n++) {
		if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error("The zip's file list is damaged.");
		const method = buf.readUInt16LE(pos + 10);
		const compressed = buf.readUInt32LE(pos + 20);
		const size = buf.readUInt32LE(pos + 24);
		const nameLen = buf.readUInt16LE(pos + 28);
		const extraLen = buf.readUInt16LE(pos + 30);
		const commentLen = buf.readUInt16LE(pos + 32);
		const local = buf.readUInt32LE(pos + 42);
		const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen);
		pos += 46 + nameLen + extraLen + commentLen;
		if (name.endsWith("/")) continue;
		bytes += size;
		if (bytes > MAX_TOTAL_BYTES)
			throw new Error("This zip unpacks to far more than a spreadsheet should; the import won't open it.");
		if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`The zip entry ${name} is damaged.`);
		const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
		const raw = buf.subarray(start, start + compressed);
		if (method === 0) files.set(name, Buffer.from(raw));
		else if (method === 8) files.set(name, inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) + 16 }));
		else throw new Error(`The zip entry ${name} uses a compression method the import doesn't read.`);
	}
	return files;
}

/** Writes files into a zip (deflated, fixed timestamp so the same input gives the same bytes). */
export function writeZip(files: readonly (readonly [string, Buffer])[]): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const [name, data] of files) {
		const nameBuf = Buffer.from(name, "utf8");
		const packed = deflateRawSync(data);
		const sum = crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x0800, 6);
		local.writeUInt16LE(8, 8);
		local.writeUInt16LE(0, 10);
		local.writeUInt16LE(0x21, 12);
		local.writeUInt32LE(sum, 14);
		local.writeUInt32LE(packed.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		locals.push(local, nameBuf, packed);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(0x0800, 8);
		central.writeUInt16LE(8, 10);
		central.writeUInt16LE(0, 12);
		central.writeUInt16LE(0x21, 14);
		central.writeUInt32LE(sum, 16);
		central.writeUInt32LE(packed.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(nameBuf.length, 28);
		central.writeUInt32LE(offset, 42);
		centrals.push(central, nameBuf);
		offset += local.length + nameBuf.length + packed.length;
	}
	const dir = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(dir.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, dir, end]);
}
