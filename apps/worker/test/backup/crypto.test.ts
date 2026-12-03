import { describe, expect, test } from "vitest";
import {
	BackupError,
	KEY_BYTES,
	NONCE_BYTES,
	decryptBackup,
	encryptBackup,
	parseKey,
} from "../../src/backup/crypto.ts";

/** A made-up key: 32 bytes, base64 (what `openssl rand -base64 32` prints). */
const bytesToBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const keyOf = (fill: (i: number) => number): string =>
	bytesToBase64(Uint8Array.from({ length: KEY_BYTES }, (_, i) => fill(i)));
const KEY = keyOf((i) => (i * 7 + 3) % 256);
const OTHER_KEY = keyOf((i) => (i * 11 + 5) % 256);
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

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
	test("round trips, including empty and binary-looking input", async () => {
		for (const plain of [
			text("hello"),
			new Uint8Array(0),
			Uint8Array.from({ length: 1000 }, (_, i) => i % 256),
		]) {
			expect(await decryptBackup(KEY, await encryptBackup(KEY, plain))).toEqual(plain);
		}
	});

	test("the layout: magic, a 12 byte nonce, then ciphertext and a 16 byte tag", async () => {
		const plain = text("some rows");
		const sealed = await encryptBackup(KEY, plain);
		expect(new TextDecoder().decode(sealed.slice(0, 4))).toBe("HBB1");
		expect(NONCE_BYTES).toBe(12);
		expect(sealed).toHaveLength(4 + 12 + plain.length + 16);
	});

	test("never contains the plaintext", async () => {
		const plain = text("INSERT INTO people VALUES ('Gomez');");
		const sealed = await encryptBackup(KEY, plain);
		expect(new TextDecoder("latin1").decode(sealed)).not.toContain("Gomez");
	});

	test("a fresh random nonce for every object: the same input never gives the same bytes", async () => {
		const plain = text("same input");
		const seen = new Set<string>();
		for (let i = 0; i < 20; i++) {
			const sealed = await encryptBackup(KEY, plain);
			seen.add(bytesToBase64(sealed.slice(4, 16)));
		}
		expect(seen.size).toBe(20);
	});

	test("the nonce comes from the random source it is given, so the layout is testable", async () => {
		const sealed = await encryptBackup(KEY, text("x"), () =>
			Uint8Array.from({ length: 12 }, (_, i) => i + 1),
		);
		expect([...sealed.slice(4, 16)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
	});

	test("the wrong key fails, plainly, and gives back nothing", async () => {
		const sealed = await encryptBackup(KEY, text("secret rows"));
		expect(await codeOf(decryptBackup(OTHER_KEY, sealed))).toBe("wrong_key_or_damaged");
	});

	test("a missing or bad key fails the same way as everywhere else", async () => {
		expect(await codeOf(encryptBackup(undefined, text("x")))).toBe("key_missing");
		expect(await codeOf(encryptBackup("nope", text("x")))).toBe("key_invalid");
		expect(await codeOf(decryptBackup(undefined, new Uint8Array(40)))).toBe("key_missing");
	});

	test("changing any single byte of the object is caught: header, nonce, ciphertext and tag", async () => {
		const sealed = await encryptBackup(KEY, text("a short backup of some rows"));
		for (let i = 0; i < sealed.length; i++) {
			const bad = sealed.slice();
			bad[i] = (bad.at(i) ?? 0) ^ 0x01;
			const code = await codeOf(decryptBackup(KEY, bad));
			expect(["wrong_key_or_damaged", "not_a_backup"], `byte ${String(i)}`).toContain(code);
		}
	});

	test("a cut-off or extended object is caught", async () => {
		const sealed = await encryptBackup(KEY, text("rows"));
		expect(await codeOf(decryptBackup(KEY, sealed.slice(0, sealed.length - 1)))).toBe("wrong_key_or_damaged");
		expect(await codeOf(decryptBackup(KEY, Uint8Array.from([...sealed, 0])))).toBe("wrong_key_or_damaged");
		expect(await codeOf(decryptBackup(KEY, sealed.slice(0, 10)))).toBe("not_a_backup");
		expect(await codeOf(decryptBackup(KEY, new Uint8Array(0)))).toBe("not_a_backup");
	});

	test("the shortest object that can be a backup is magic + nonce + tag: one byte less is not a backup, exactly that is a failed decrypt", async () => {
		const shortest = new Uint8Array(32); // 4 magic + 12 nonce + 16 tag, written out so a changed constant can't move it
		shortest.set(new TextEncoder().encode("HBB1"));
		expect(await codeOf(decryptBackup(KEY, shortest))).toBe("wrong_key_or_damaged");
		expect(await codeOf(decryptBackup(KEY, shortest.slice(0, shortest.length - 1)))).toBe("not_a_backup");
	});

	test("something that is not a backup (no magic) is named as such, not as a key problem", async () => {
		expect(
			await codeOf(
				decryptBackup(KEY, text("-- just a plain sql file, long enough to pass the length check --")),
			),
		).toBe("not_a_backup");
	});
});
