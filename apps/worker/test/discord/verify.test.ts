import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { SIGNATURE_WINDOW_SECONDS, verifyDiscordSignature } from "../../src/discord/verify.ts";
import { makeKeys, stampNow, type TestKeys } from "./keys.ts";

const enc = new TextEncoder();

afterEach(() => {
	vi.restoreAllMocks();
});
const BODY = '{"type":1}';

let keys: TestKeys;
let other: TestKeys;
beforeAll(async () => {
	keys = await makeKeys();
	other = await makeKeys();
});

const check = async (
	over: Partial<{
		publicKey: string | undefined;
		signature: string | null | undefined;
		timestamp: string | null | undefined;
		body: string;
		now: Date;
	}> = {},
	signWith?: { timestamp: string; body: string },
) => {
	const timestamp = over.timestamp === undefined ? stampNow() : over.timestamp;
	const signature =
		"signature" in over
			? over.signature
			: await keys.sign(signWith?.timestamp ?? timestamp ?? "", signWith?.body ?? over.body ?? BODY);
	return verifyDiscordSignature({
		publicKey: "publicKey" in over ? over.publicKey : keys.publicKeyHex,
		signature,
		timestamp,
		body: enc.encode(over.body ?? BODY),
		now: over.now ?? new Date(),
	});
};

describe("verifyDiscordSignature", () => {
	test("accepts a body signed over the timestamp and the raw bytes", async () => {
		expect(await check()).toBe(true);
	});

	test("accepts the hex in any case", async () => {
		const timestamp = stampNow();
		const signature = (await keys.sign(timestamp, BODY)).toUpperCase();
		expect(await check({ timestamp, signature, publicKey: keys.publicKeyHex.toUpperCase() })).toBe(true);
	});

	test("refuses a body that changed after signing", async () => {
		expect(await check({ body: '{"type":2}' }, { timestamp: stampNow(), body: BODY })).toBe(false);
	});

	test("refuses a timestamp that changed after signing", async () => {
		const signed = stampNow(-1);
		expect(await check({ timestamp: stampNow() }, { timestamp: signed, body: BODY })).toBe(false);
	});

	test("refuses a signature made with another key", async () => {
		const timestamp = stampNow();
		expect(await check({ timestamp, signature: await other.sign(timestamp, BODY) })).toBe(false);
	});

	test("refuses a missing, empty, odd or short signature, or one that isn't hex", async () => {
		const good = await keys.sign(stampNow(), BODY);
		for (const signature of [
			undefined,
			null,
			"",
			"zz".repeat(64),
			good.slice(0, -1),
			good.slice(0, -2),
			`${good}00`,
		]) {
			expect(await check({ signature }), String(signature)).toBe(false);
		}
	});

	test("refuses a non-hex digit even where reading it as a number would give zero (no sloppy signatures)", async () => {
		// Find a body whose signature has a 00 byte on a byte boundary, then spell that byte "0z".
		const timestamp = stampNow();
		for (let n = 0; n < 2000; n += 1) {
			const body = `{"type":1,"n":${String(n)}}`;
			const good = await keys.sign(timestamp, body);
			const at = [...Array(64).keys()].find((i) => good.slice(i * 2, i * 2 + 2) === "00");
			if (at === undefined) continue;
			const sloppy = `${good.slice(0, at * 2)}0z${good.slice(at * 2 + 2)}`;
			expect(await check({ timestamp, body, signature: good })).toBe(true);
			expect(await check({ timestamp, body, signature: sloppy })).toBe(false);
			return;
		}
		throw new Error("no signature with a zero byte found");
	});

	test("a crypto failure is a refusal, never an error", async () => {
		vi.spyOn(crypto.subtle, "verify").mockRejectedValue(new Error("boom"));
		expect(await check()).toBe(false);
	});

	test("refuses a missing, odd or short public key without throwing", async () => {
		for (const publicKey of [
			undefined,
			"",
			"abc",
			"zz".repeat(32),
			keys.publicKeyHex.slice(2),
			`${keys.publicKeyHex}00`,
		]) {
			expect(await check({ publicKey }), String(publicKey)).toBe(false);
		}
	});

	test("refuses a key that is 32 bytes but not a point on the curve, without throwing", async () => {
		expect(await check({ publicKey: "ff".repeat(32) })).toBe(false);
	});

	test("refuses a missing or odd timestamp", async () => {
		for (const timestamp of [null, "", "abc", "-5", "1.5", "1e9", " 1700000000", `17${"0".repeat(21)}`]) {
			const signature = await keys.sign(timestamp ?? "", BODY);
			expect(await check({ timestamp, signature }), String(timestamp)).toBe(false);
		}
	});

	test("refuses a signed request older than five minutes, or from more than five minutes ahead", async () => {
		expect(SIGNATURE_WINDOW_SECONDS).toBe(300);
		const now = new Date(1_800_000_000_000);
		const at = (seconds: number) => String(1_800_000_000 + seconds);
		expect(await check({ now, timestamp: at(-301) })).toBe(false);
		expect(await check({ now, timestamp: at(301) })).toBe(false);
		expect(await check({ now, timestamp: at(-300) })).toBe(true);
		expect(await check({ now, timestamp: at(300) })).toBe(true);
		expect(await check({ now, timestamp: at(0) })).toBe(true);
	});
});
