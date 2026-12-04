import { describe, expect, test } from "vitest";
import {
	BackupError,
	HEADER_BYTES,
	KEY_BYTES,
	NONCE_BYTES,
	backupDay,
	decryptBackup,
	encryptBackup,
	parseKey,
} from "../../src/backup/crypto.ts";
import { MAX_DUMP_BYTES, gunzip, gzip } from "../../src/backup/compress.ts";

/** A made-up key: 32 bytes, base64 (what `openssl rand -base64 32` prints). */
const bytesToBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const keyOf = (fill: (i: number) => number): string =>
	bytesToBase64(Uint8Array.from({ length: KEY_BYTES }, (_, i) => fill(i)));
const KEY = keyOf((i) => (i * 7 + 3) % 256);
const OTHER_KEY = keyOf((i) => (i * 11 + 5) % 256);
const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const DAY = "2026-12-03";
const ENCODER = new TextEncoder();

/**
 * An object made by hand, from the documented layout (header, nonce, AES-GCM with the header as associated data), so the
 * layout is tested against something other than the code under test. `payload` is what GCM seals (a gzip, in a real one).
 */
async function craft(payload: Uint8Array, day = DAY, magic = "HBB2"): Promise<Uint8Array> {
	const header = ENCODER.encode(`${magic}${day}`);
	const iv = Uint8Array.from({ length: 12 }, (_, i) => i + 20);
	const cryptoKey = await crypto.subtle.importKey(
		"raw",
		Uint8Array.from(atob(KEY), (c) => c.charCodeAt(0)),
		"AES-GCM",
		false,
		["encrypt"],
	);
	const sealed = new Uint8Array(
		await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header }, cryptoKey, payload),
	);
	return Uint8Array.from([...header, ...iv, ...sealed]);
}

async function codeOf(promise: Promise<unknown> | (() => unknown)): Promise<string> {
	try {
		await (typeof promise === "function" ? promise() : promise);
	} catch (error) {
		if (error instanceof BackupError) return error.code;
		throw error;
	}
	return "no error";
}

describe("parseKey", () => {
	test("accepts 32 random-looking bytes in base64, with or without a trailing newline", () => {
		expect(parseKey(KEY)).toHaveLength(KEY_BYTES);
		expect(parseKey(`${KEY}\n`)).toEqual(parseKey(KEY));
		expect(parseKey(`  ${KEY}\r\n`)).toEqual(parseKey(KEY));
	});

	test.each([undefined, "", "   ", "\n"])("a missing key (%j) is key_missing", (value) => {
		expect(() => parseKey(value)).toThrow(expect.objectContaining({ code: "key_missing" }));
	});

	test.each([
		["not base64", "this is not a key at all, not even base64!!!"],
		["16 bytes", bytesToBase64(Uint8Array.from({ length: 16 }, (_, i) => i * 13 + 1))],
		["33 bytes", bytesToBase64(Uint8Array.from({ length: 33 }, (_, i) => i * 13 + 1))],
		["url-safe alphabet", KEY.replaceAll("+", "-").replaceAll("/", "_") + "x"],
		["no padding", KEY.slice(0, -1)],
		["a space inside", `${KEY.slice(0, 10)} ${KEY.slice(10)}`],
		["two keys", `${KEY}${KEY}`],
		["all zero bytes", keyOf(() => 0)],
		["one repeated byte", keyOf(() => 65)],
	])("a bad key (%s) is key_invalid", (_name, value) => {
		expect(() => parseKey(value)).toThrow(expect.objectContaining({ code: "key_invalid" }));
	});

	test("the error never contains the key", () => {
		for (const value of ["short-secret-value", `${KEY}${KEY}`, keyOf(() => 0)]) {
			try {
				parseKey(value);
			} catch (error) {
				expect(String(error)).not.toContain(value.trim());
				expect(error instanceof BackupError && error.message).not.toContain(value.trim());
			}
		}
	});
});

describe("encryptBackup / decryptBackup", () => {
	test("round trips, including empty and binary-looking input, and gives back the day", async () => {
		for (const plain of [
			text("hello"),
			new Uint8Array(0),
			Uint8Array.from({ length: 1000 }, (_, i) => (i * 31) % 256),
		]) {
			const opened = await decryptBackup(KEY, await encryptBackup(KEY, DAY, plain));
			expect(opened.plain).toEqual(plain);
			expect(opened.day).toBe(DAY);
		}
	});

	test("the layout: HBB2, the day, a 12 byte nonce, then the gzipped dump sealed with GCM's 16 byte tag", async () => {
		const plain = text("some rows");
		const sealed = await encryptBackup(KEY, DAY, plain, () =>
			Uint8Array.from({ length: 12 }, (_, i) => i + 1),
		);
		expect(new TextDecoder().decode(sealed.slice(0, 14))).toBe("HBB22026-12-03");
		expect(HEADER_BYTES).toBe(14);
		expect(NONCE_BYTES).toBe(12);
		expect([...sealed.slice(14, 26)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
		expect(sealed).toHaveLength(14 + 12 + (await gzip(plain)).length + 16);
	});

	test("an object made by hand from the documented layout opens (the layout is the contract)", async () => {
		const opened = await decryptBackup(KEY, await craft(await gzip(text("hand made rows"))));
		expect(new TextDecoder().decode(opened.plain)).toBe("hand made rows");
		expect(opened.day).toBe(DAY);
	});

	test("the dump is compressed before it is encrypted: a repetitive dump is much smaller than itself", async () => {
		const plain = text("INSERT INTO t VALUES (1, 'same text');\n".repeat(5000));
		const sealed = await encryptBackup(KEY, DAY, plain);
		expect(sealed.length).toBeLessThan(plain.length / 20);
		expect((await decryptBackup(KEY, sealed)).plain).toEqual(plain);
	});

	test("never contains the plaintext", async () => {
		const plain = text("INSERT INTO people VALUES ('Gomez');");
		const sealed = await encryptBackup(KEY, DAY, plain);
		expect(new TextDecoder("latin1").decode(sealed)).not.toContain("Gomez");
	});

	test("a fresh random nonce for every object: the same input never gives the same bytes", async () => {
		const plain = text("same input");
		const seen = new Set<string>();
		for (let i = 0; i < 20; i++) {
			const sealed = await encryptBackup(KEY, DAY, plain);
			seen.add(bytesToBase64(sealed.slice(14, 26)));
		}
		expect(seen.size).toBe(20);
	});

	test("the nonce must be 12 bytes, and the day must be written YYYY-MM-DD", async () => {
		await expect(encryptBackup(KEY, DAY, text("x"), () => new Uint8Array(11))).rejects.toThrow(RangeError);
		for (const bad of [
			"2026-1-3",
			"20261203",
			"2026-12-03 ",
			" 2026-12-03",
			"x2026-12-03",
			"2026-12-03\n",
			"tomorrow",
			"",
		])
			await expect(encryptBackup(KEY, bad, text("x"))).rejects.toThrow(RangeError);
	});

	test("the wrong key fails, plainly, and gives back nothing", async () => {
		const sealed = await encryptBackup(KEY, DAY, text("secret rows"));
		expect(await codeOf(decryptBackup(OTHER_KEY, sealed))).toBe("wrong_key_or_damaged");
	});

	test("a missing or bad key fails the same way as everywhere else", async () => {
		expect(await codeOf(encryptBackup(undefined, DAY, text("x")))).toBe("key_missing");
		expect(await codeOf(encryptBackup("nope", DAY, text("x")))).toBe("key_invalid");
		expect(await codeOf(decryptBackup(undefined, new Uint8Array(60)))).toBe("key_missing");
	});

	test("changing any single byte of the object is caught: format, day, nonce, ciphertext and tag", async () => {
		const sealed = await encryptBackup(KEY, DAY, text("a short backup of some rows"));
		for (let i = 0; i < sealed.length; i++) {
			const bad = sealed.slice();
			bad[i] = (bad.at(i) ?? 0) ^ 0x01;
			const code = await codeOf(decryptBackup(KEY, bad));
			expect(["wrong_key_or_damaged", "not_a_backup"], `byte ${String(i)}`).toContain(code);
		}
	});

	test("the day in the header can't be edited to another real day: that is a failed decrypt, not a quiet change", async () => {
		const sealed = await encryptBackup(KEY, "2026-12-03", text("rows"));
		const edited = sealed.slice();
		edited.set(ENCODER.encode("2026-12-04"), 4);
		expect(backupDay(edited)).toBe("2026-12-04"); // the header reads as a perfectly good day...
		expect(await codeOf(decryptBackup(KEY, edited))).toBe("wrong_key_or_damaged"); // ...and fails to open
		expect(await codeOf(decryptBackup(KEY, edited, { expectedDay: "2026-12-04" }))).toBe(
			"wrong_key_or_damaged",
		);
	});

	test("an authentic object for another day than expected is day_mismatch: a swapped or renamed file is named as such", async () => {
		const sealed = await encryptBackup(KEY, "2026-12-03", text("rows"));
		expect(await codeOf(decryptBackup(KEY, sealed, { expectedDay: "2026-12-04" }))).toBe("day_mismatch");
		expect((await decryptBackup(KEY, sealed, { expectedDay: "2026-12-03" })).day).toBe("2026-12-03");
		// Without an expected day there is nothing to compare: the day is simply reported.
		expect((await decryptBackup(KEY, sealed)).day).toBe("2026-12-03");
	});

	test("day_mismatch is only said for an authentic object: with the wrong key it is the key that fails", async () => {
		const sealed = await encryptBackup(KEY, "2026-12-03", text("rows"));
		expect(await codeOf(decryptBackup(OTHER_KEY, sealed, { expectedDay: "2026-12-04" }))).toBe(
			"wrong_key_or_damaged",
		);
	});

	test("backupDay reads the day from the header without a key, and only from one of ours", async () => {
		const sealed = await encryptBackup(KEY, DAY, text("rows"));
		expect(backupDay(sealed)).toBe(DAY);
		expect(backupDay(sealed.slice(0, 14))).toBe(DAY);
		expect(backupDay(sealed.slice(0, 13))).toBeUndefined();
		expect(backupDay(text("HBB2not-a-date-and-more"))).toBeUndefined();
		expect(backupDay(text("HBB12026-12-03xxxxxxxx"))).toBeUndefined();
		expect(backupDay(new Uint8Array(0))).toBeUndefined();
	});

	test("a cut-off or extended object is caught", async () => {
		const sealed = await encryptBackup(KEY, DAY, text("rows"));
		expect(await codeOf(decryptBackup(KEY, sealed.slice(0, sealed.length - 1)))).toBe("wrong_key_or_damaged");
		expect(await codeOf(decryptBackup(KEY, Uint8Array.from([...sealed, 0])))).toBe("wrong_key_or_damaged");
		expect(await codeOf(decryptBackup(KEY, sealed.slice(0, 10)))).toBe("not_a_backup");
		expect(await codeOf(decryptBackup(KEY, new Uint8Array(0)))).toBe("not_a_backup");
	});

	test("the shortest object that can be a backup is header + nonce + tag: one byte less is not a backup, exactly that is a failed decrypt", async () => {
		const shortest = new Uint8Array(42); // 4 format + 10 day + 12 nonce + 16 tag, written out so a changed constant can't move it
		shortest.set(ENCODER.encode("HBB22026-12-03"));
		expect(await codeOf(decryptBackup(KEY, shortest))).toBe("wrong_key_or_damaged");
		expect(await codeOf(decryptBackup(KEY, shortest.slice(0, shortest.length - 1)))).toBe("not_a_backup");
	});

	test("something that is not a backup (no format marker, or the old HBB1 one) is named as such, not as a key problem", async () => {
		expect(
			await codeOf(
				decryptBackup(KEY, text("-- just a plain sql file, long enough to pass the length check --")),
			),
		).toBe("not_a_backup");
		expect(await codeOf(decryptBackup(KEY, await craft(await gzip(text("x")), DAY, "HBB1")))).toBe(
			"not_a_backup",
		);
	});
});

describe("what is inside an authentic backup is checked too", () => {
	test("a bomb: a small object that expands past the cap is refused as soon as the cap is passed, never held whole", async () => {
		const bomb = await craft(await gzip(new Uint8Array(5_000_000))); // 5 MB of zeros is a few KB of gzip
		expect(bomb.length).toBeLessThan(50_000);
		expect(await codeOf(decryptBackup(KEY, bomb, { maxBytes: 1_000_000 }))).toBe("expands_too_large");
	});

	test("the cap is on what it expands to: exactly the cap opens, one byte more does not", async () => {
		const exact = await craft(await gzip(new Uint8Array(1000)));
		expect((await decryptBackup(KEY, exact, { maxBytes: 1000 })).plain).toHaveLength(1000);
		expect(await codeOf(decryptBackup(KEY, exact, { maxBytes: 999 }))).toBe("expands_too_large");
	});

	test("by default the cap is what the job itself will write: a dump of exactly that size round trips, one more does not", async () => {
		expect(MAX_DUMP_BYTES).toBe(24 * 1024 * 1024);
		const atCap = await craft(await gzip(new Uint8Array(MAX_DUMP_BYTES)));
		expect((await decryptBackup(KEY, atCap)).plain).toHaveLength(MAX_DUMP_BYTES);
		const over = await craft(await gzip(new Uint8Array(MAX_DUMP_BYTES + 1)));
		expect(await codeOf(decryptBackup(KEY, over))).toBe("expands_too_large");
	});

	test("authentic bytes that are not a whole gzip are bad_contents, never half a dump", async () => {
		expect(await codeOf(decryptBackup(KEY, await craft(text("plain, never compressed"))))).toBe(
			"bad_contents",
		);
		const whole = await gzip(text("some rows that compress"));
		expect(await codeOf(decryptBackup(KEY, await craft(whole.slice(0, whole.length - 5))))).toBe(
			"bad_contents",
		);
		expect(await codeOf(decryptBackup(KEY, await craft(new Uint8Array(0))))).toBe("bad_contents");
	});

	test("gunzip itself: round trip, the cap, and garbage", async () => {
		const data = text("abc".repeat(1000));
		expect(await gunzip(await gzip(data), 3000)).toEqual(data);
		await expect(gunzip(await gzip(data), 2999)).rejects.toThrow(
			expect.objectContaining({ code: "expands_too_large" }),
		);
		await expect(gunzip(text("not gzip"), 100)).rejects.toThrow(
			expect.objectContaining({ code: "bad_contents" }),
		);
	});

	test("the errors say nothing about the key or the contents", () => {
		for (const code of ["day_mismatch", "expands_too_large", "bad_contents"] as const) {
			expect(new BackupError(code).message).not.toMatch(/\d{4}-\d{2}-\d{2}/);
		}
	});
});
