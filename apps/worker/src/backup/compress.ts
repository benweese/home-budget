/**
 * gzip for the backup: the dump is compressed before it is encrypted (encrypted bytes can't be compressed afterwards),
 * and the restore script decompresses after it decrypts. WebCrypto-era streams only (`CompressionStream` is in the
 * Workers runtime and in Node), no imports, so the Worker and `scripts/backup-decrypt.mjs` share this one file.
 *
 * Decompression always has a cap. A small, authentic-looking file can expand to gigabytes (a "zip bomb"); the cap makes
 * the restore script stop reading instead of filling its memory. Only a file that already decrypted gets this far, so a
 * bomb needs the key; the cap is a second line of defence against a bug, not the first.
 */

import { BackupError } from "./errors.ts";

/**
 * The biggest dump (plain text) the job will compress and encrypt, and the most the restore script will expand a backup
 * to. The Worker holds the dump, its compressed copy and the sealed copy in memory, so this sits well under the
 * 128 MB a Worker has. The real peak is unmeasured.
 */
export const MAX_DUMP_BYTES = 24 * 1024 * 1024;

/** The gzip of `data`. */
export async function gzip(data: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new CompressionStream("gzip"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * What a gzip holds, never more than `maxBytes`. Reads in pieces and stops as soon as the total passes the cap
 * (`expands_too_large`); anything that isn't a whole, valid gzip is `bad_contents`.
 */
export async function gunzip(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
	const reader = new Blob([new Uint8Array(data)])
		.stream()
		.pipeThrough(new DecompressionStream("gzip"))
		.getReader();
	const pieces: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.length;
			if (total > maxBytes) {
				await reader.cancel().catch(() => undefined);
				throw new BackupError("expands_too_large");
			}
			pieces.push(value);
		}
	} catch (error) {
		if (error instanceof BackupError) throw error;
		throw new BackupError("bad_contents");
	}
	const out = new Uint8Array(total);
	let at = 0;
	for (const piece of pieces) {
		out.set(piece, at);
		at += piece.length;
	}
	return out;
}
