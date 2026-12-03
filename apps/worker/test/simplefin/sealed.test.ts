import { describe, expect, test } from "vitest";
import { fromBase64, loadSettingsKey, openText, sealText, toBase64 } from "../../src/simplefin/sealed.ts";
import { OTHER_KEY, TEST_KEY } from "./keys.ts";

const usable = async (secret: string) => {
	const loaded = await loadSettingsKey(secret);
	if (!loaded.ok) throw new Error(`key refused: ${loaded.problem}`);
	return loaded.key;
};

describe("loadSettingsKey", () => {
	test("accepts 32 bytes of base64", async () => {
		expect((await loadSettingsKey(TEST_KEY)).ok).toBe(true);
	});

	test("ignores spaces and a trailing newline around the secret", async () => {
		expect((await loadSettingsKey(` ${TEST_KEY}\n`)).ok).toBe(true);
	});

	test("nothing, an empty value or only spaces is missing", async () => {
		expect(await loadSettingsKey(undefined)).toEqual({ ok: false, problem: "missing" });
		expect(await loadSettingsKey("")).toEqual({ ok: false, problem: "missing" });
		expect(await loadSettingsKey("  \n")).toEqual({ ok: false, problem: "missing" });
	});

	test.each([
		["not base64", "this is not base64!"],
		["too short (31 bytes)", toBase64(new Uint8Array(31).fill(9))],
		["too long (33 bytes)", toBase64(new Uint8Array(33).fill(9))],
		["16 bytes", toBase64(new Uint8Array(16).fill(9))],
		["32 zero bytes", toBase64(new Uint8Array(32))],
		["32 bytes of 0xFF", toBase64(new Uint8Array(32).fill(255))],
		["32 bytes of one repeated byte", toBase64(new Uint8Array(32).fill(65))],
		["missing padding", TEST_KEY.replace(/=+$/, "")],
		["URL-safe alphabet", TEST_KEY.replaceAll("+", "-").replaceAll("/", "_") + "-"],
	])("is invalid: %s", async (_name, secret) => {
		expect(await loadSettingsKey(secret)).toEqual({ ok: false, problem: "invalid" });
	});

	test("a refusal never carries the secret's text", async () => {
		const secret = "super-secret-but-wrong";
		expect(JSON.stringify(await loadSettingsKey(secret))).not.toContain(secret);
	});
});

describe("sealText and openText", () => {
	test("round-trips text, including non-ASCII", async () => {
		const key = await usable(TEST_KEY);
		for (const text of ["https://u:p@bridge.example.com/simplefin", "pässwörd ✓", "x"]) {
			expect(await openText(key, await sealText(key, text, "ctx"), "ctx")).toBe(text);
		}
	});

	test("what is stored is ciphertext, not the plain text", async () => {
		const key = await usable(TEST_KEY);
		const plain = "https://gomez:plain-secret@bridge.example.com/simplefin";
		const sealed = await sealText(key, plain, "ctx");
		expect(sealed).not.toContain("plain-secret");
		expect(sealed).not.toContain("bridge.example.com");
		expect(sealed).not.toContain(toBase64(new TextEncoder().encode(plain)));
		expect(sealed).toMatch(/^v1\.[A-Za-z0-9+/]+=*\.[A-Za-z0-9+/]+=*$/);
	});

	test("a different random 12-byte nonce on every write, so the same text seals differently", async () => {
		const key = await usable(TEST_KEY);
		const sealed = await Promise.all(Array.from({ length: 20 }, () => sealText(key, "same text", "ctx")));
		expect(new Set(sealed).size).toBe(20);
		const nonces = sealed.map((s) => fromBase64(s.split(".")[1] ?? ""));
		expect(nonces.every((n) => n?.length === 12)).toBe(true);
		expect(new Set(nonces.map((n) => toBase64(n ?? new Uint8Array()))).size).toBe(20);
	});

	test("another key can't open it", async () => {
		const sealed = await sealText(await usable(TEST_KEY), "secret", "ctx");
		expect(await openText(await usable(OTHER_KEY), sealed, "ctx")).toBeUndefined();
	});

	test("another context can't open it (a sealed value can't be moved to another row)", async () => {
		const key = await usable(TEST_KEY);
		const sealed = await sealText(key, "secret", "simplefin_access");
		expect(await openText(key, sealed, "other_row")).toBeUndefined();
	});

	test("a changed byte anywhere fails (authenticated)", async () => {
		const key = await usable(TEST_KEY);
		const sealed = await sealText(key, "secret text", "ctx");
		const [version, nonce, data] = sealed.split(".");
		const bytes = fromBase64(data ?? "") ?? new Uint8Array();
		for (const at of [0, Math.floor(bytes.length / 2), bytes.length - 1]) {
			const flipped = Uint8Array.from(bytes);
			flipped[at] = (flipped[at] ?? 0) ^ 1;
			expect(
				await openText(key, `${version ?? ""}.${nonce ?? ""}.${toBase64(flipped)}`, "ctx"),
			).toBeUndefined();
		}
		const other = Uint8Array.from(fromBase64(nonce ?? "") ?? new Uint8Array());
		other[0] = (other[0] ?? 0) ^ 1;
		expect(await openText(key, `${version ?? ""}.${toBase64(other)}.${data ?? ""}`, "ctx")).toBeUndefined();
	});

	test("a real sealed value under another version label is not opened", async () => {
		const key = await usable(TEST_KEY);
		const sealed = await sealText(key, "secret text", "ctx");
		expect(await openText(key, sealed, "ctx")).toBe("secret text");
		expect(await openText(key, sealed.replace(/^v1\./, "v2."), "ctx")).toBeUndefined();
	});

	test.each([
		["empty", ""],
		["no dots", "v1"],
		["two parts", "v1.AAAA"],
		["four parts", "v1.AAAA.AAAA.AAAA"],
		["wrong version", "v2.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
		["a nonce of the wrong length", "v1.AAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
		["data that isn't base64", "v1.AAAAAAAAAAAAAAAA.not base64!"],
	])("a value that isn't sealed text is undefined: %s", async (_name, text) => {
		expect(await openText(await usable(TEST_KEY), text, "ctx")).toBeUndefined();
	});
});

describe("base64 helpers", () => {
	test("fromBase64 is strict", () => {
		expect(fromBase64("")).toBeUndefined();
		expect(fromBase64("AAA")).toBeUndefined();
		expect(fromBase64("AA A=")).toBeUndefined();
		expect(fromBase64("AAA-")).toBeUndefined();
		expect(Array.from(fromBase64("AQID") ?? [])).toEqual([1, 2, 3]);
	});
});
