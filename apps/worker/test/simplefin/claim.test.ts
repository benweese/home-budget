import { SIMPLEFIN_REFUSAL_WORDS } from "@home-budget/core/wire";
import { describe, expect, test, vi } from "vitest";
import { claimSetupToken, type Fetch } from "../../src/simplefin/claim.ts";

const CLAIM_URL = "https://bridge.example.com/simplefin/claim/ONE-TIME-CODE-77";
const TOKEN = btoa(CLAIM_URL);
const ACCESS_URL = "https://gomez-user:s3cr3t-pass-9f2@bridge.example.com/simplefin";

/** A fake fetch that records what it was asked and answers with `respond`. */
function fake(respond: () => Response | Promise<Response>) {
	const calls: { input: string; init: RequestInit }[] = [];
	const send: Fetch = async (input, init) => {
		calls.push({ input, init });
		return await respond();
	};
	return { send, calls };
}

const text = (body: string, status = 200): Response => new Response(body, { status });

describe("claimSetupToken", () => {
	test("POSTs once to the claim URL with no credentials and no body, and never follows a redirect", async () => {
		const { send, calls } = fake(() => text(`${ACCESS_URL}\n`));
		const outcome = await claimSetupToken(TOKEN, send);
		expect(outcome).toEqual({ ok: true, accessUrl: ACCESS_URL });
		expect(calls).toHaveLength(1);
		expect(calls[0]?.input).toBe(CLAIM_URL);
		expect(calls[0]?.init.method).toBe("POST");
		expect(calls[0]?.init.redirect).toBe("manual");
		expect(calls[0]?.init.body ?? null).toBeNull();
		expect(new Headers(calls[0]?.init.headers).has("authorization")).toBe(false);
		expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
	});

	test("a 403 is 'already used'", async () => {
		const { send } = fake(() => text("", 403));
		expect(await claimSetupToken(TOKEN, send)).toEqual({ ok: false, reason: "already-used" });
	});

	test("the words for a used token say so and tell the person to disable it in SimpleFIN Bridge", () => {
		expect(SIMPLEFIN_REFUSAL_WORDS["already-used"]).toMatch(/already used/);
		expect(SIMPLEFIN_REFUSAL_WORDS["already-used"]).toMatch(/Disable that token in SimpleFIN Bridge/);
	});

	test.each([301, 302, 303, 307, 308, 399])("a %i redirect is refused and not followed", async (status) => {
		const { send, calls } = fake(
			() => new Response(null, { status, headers: { Location: "https://elsewhere.example.net/x" } }),
		);
		expect(await claimSetupToken(TOKEN, send)).toEqual({ ok: false, reason: "redirected" });
		expect(calls).toHaveLength(1);
	});

	test("a 404 or a 500 is a bridge error", async () => {
		for (const status of [404, 500, 201]) {
			expect(await claimSetupToken(TOKEN, fake(() => text(ACCESS_URL, status)).send)).toEqual({
				ok: false,
				reason: "bridge-error",
			});
		}
	});

	test("a 204 with no body is a bridge error too", async () => {
		const { send } = fake(() => new Response(null, { status: 204 }));
		expect(await claimSetupToken(TOKEN, send)).toEqual({ ok: false, reason: "bridge-error" });
	});

	test("a network error, a timeout and a failure while reading are 'unreachable'", async () => {
		const down = fake(() => Promise.reject(new TypeError(`connect failed to ${ACCESS_URL}`)));
		expect(await claimSetupToken(TOKEN, down.send)).toEqual({ ok: false, reason: "unreachable" });
		const slow = fake(() => Promise.reject(new DOMException("timed out", "TimeoutError")));
		expect(await claimSetupToken(TOKEN, slow.send)).toEqual({ ok: false, reason: "unreachable" });
		const broken = new Response(
			new ReadableStream({
				pull() {
					throw new Error(`stream died with ${ACCESS_URL}`);
				},
			}),
		);
		expect(await claimSetupToken(TOKEN, fake(() => broken).send)).toEqual({
			ok: false,
			reason: "unreachable",
		});
	});

	test("a bad token never reaches the network", async () => {
		const { send, calls } = fake(() => text(ACCESS_URL));
		expect(await claimSetupToken("not a token!", send)).toEqual({ ok: false, reason: "bad-token" });
		expect(await claimSetupToken("", send)).toEqual({ ok: false, reason: "bad-token" });
		expect(calls).toHaveLength(0);
	});

	test("a bad host never reaches the network (never http, never an IP address, never credentials)", async () => {
		const { send, calls } = fake(() => text(ACCESS_URL));
		for (const url of [
			"http://bridge.example.com/simplefin/claim/x",
			"https://127.0.0.1/simplefin/claim/x",
			"https://localhost/simplefin/claim/x",
			"https://u:p@bridge.example.com/simplefin/claim/x",
			"https://bridge/claim/x",
		]) {
			expect(await claimSetupToken(btoa(url), send)).toEqual({ ok: false, reason: "bad-host" });
		}
		expect(calls).toHaveLength(0);
	});

	test.each([
		["nothing", ""],
		["words", "Thanks for claiming!"],
		["an http access URL", "http://u:p@bridge.example.com/simplefin"],
		["an access URL without credentials", "https://bridge.example.com/simplefin"],
		["an access URL on an IP address", "https://u:p@203.0.113.9/simplefin"],
		["an HTML page", "<html><body>https://u:p@bridge.example.com/simplefin</body></html>"],
		["a very long answer", `https://u:p@bridge.example.com/${"a".repeat(3000)}`],
	])("an answer that isn't a usable access URL is bad: %s", async (_name, body) => {
		expect(await claimSetupToken(TOKEN, fake(() => text(body)).send)).toEqual({
			ok: false,
			reason: "bad-answer",
		});
	});

	test("only the first few KB of an answer are read", async () => {
		let pulled = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled += 1;
				controller.enqueue(new TextEncoder().encode("a".repeat(1000)));
				if (pulled > 50) controller.close();
			},
		});
		expect(await claimSetupToken(TOKEN, fake(() => new Response(body)).send)).toEqual({
			ok: false,
			reason: "bad-answer",
		});
		expect(pulled).toBeLessThan(10);
	});

	test("a body that hands over something other than bytes is a bad answer", async () => {
		class Odd extends Response {
			override get body(): ReadableStream {
				return new ReadableStream({
					start(controller) {
						controller.enqueue("not bytes");
					},
				});
			}
		}
		expect(await claimSetupToken(TOKEN, fake(() => new Odd("x")).send)).toEqual({
			ok: false,
			reason: "bad-answer",
		});
	});

	test("an answer of exactly the size limit reads; one byte more is refused", async () => {
		const base = "https://u:p@bridge.example.com/";
		const exact = base + "a".repeat(2048 - base.length);
		expect(await claimSetupToken(TOKEN, fake(() => text(exact)).send)).toEqual({
			ok: true,
			accessUrl: exact,
		});
		const over = base + "a".repeat(2049 - base.length);
		expect(await claimSetupToken(TOKEN, fake(() => text(over)).send)).toEqual({
			ok: false,
			reason: "bad-answer",
		});
	});

	test("a failure carries nothing but its reason: no token, claim URL, answer or error text, and nothing is logged", async () => {
		const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
		const outcomes = [
			await claimSetupToken(TOKEN, fake(() => text("", 403)).send),
			await claimSetupToken(TOKEN, fake(() => Promise.reject(new Error(`${ACCESS_URL} ${TOKEN}`))).send),
			await claimSetupToken(TOKEN, fake(() => text(`oops ${ACCESS_URL.replace("https", "http")}`)).send),
			await claimSetupToken(TOKEN, fake(() => text(ACCESS_URL)).send),
		];
		const said = JSON.stringify(outcomes.slice(0, 3));
		for (const secret of [TOKEN, "ONE-TIME-CODE", "s3cr3t", "gomez-user"]) expect(said).not.toContain(secret);
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
		vi.restoreAllMocks();
	});
});
