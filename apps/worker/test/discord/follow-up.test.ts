import { z } from "zod";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
	FOLLOW_UP_TIMEOUT_MS,
	RETRY_PAUSE_MS,
	isSnowflake,
	postFollowUp,
} from "../../src/discord/follow-up.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { APP_ID, INTERACTION_TOKEN, sentBody } from "./helpers.ts";

const Sent = z.object({ content: z.string() });

afterEach(() => {
	vi.restoreAllMocks();
});

type Pause = (ms: number) => Promise<void>;

const ok = () => vi.fn<Fetch>(() => Promise.resolve(new Response("{}", { status: 200 })));

describe("postFollowUp", () => {
	test("PATCHes the interaction's original message with the text and no mentions, and says it worked", async () => {
		const send = ok();
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send)).toBe(true);
		const [url, init] = send.mock.calls[0] ?? [];
		expect(url).toBe(
			`https://discord.com/api/v10/webhooks/${APP_ID}/${INTERACTION_TOKEN}/messages/@original`,
		);
		expect(init?.method).toBe("PATCH");
		expect(init?.redirect).toBe("error");
		expect(init?.body).toBe(JSON.stringify({ content: "Hello", allowed_mentions: { parse: [] } }));
		expect(new Headers(init?.headers).get("authorization")).toBeNull();
	});

	test("has a five second limit", async () => {
		const timeout = vi.spyOn(AbortSignal, "timeout");
		await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", ok());
		expect(FOLLOW_UP_TIMEOUT_MS).toBe(5000);
		expect(timeout).toHaveBeenCalledWith(5000);
	});

	test.each([[400], [404], [429], [500]])("a %i from Discord is false, not an error", async (status) => {
		const send = vi.fn<Fetch>(() => Promise.resolve(new Response("{}", { status })));
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, () => Promise.resolve())).toBe(false);
	});

	test.each([[400], [404]])("a %i is not retried", async (status) => {
		const send = vi.fn<Fetch>(() => Promise.resolve(new Response("{}", { status })));
		const pause = vi.fn<Pause>(() => Promise.resolve());
		await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pause);
		expect(send).toHaveBeenCalledTimes(1);
		expect(pause).not.toHaveBeenCalled();
	});

	test("a network failure is false, not an error", async () => {
		const send = vi.fn<Fetch>(() => Promise.reject(new Error("down")));
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send)).toBe(false);
	});

	test.each([["../x"], ["12"], [`${APP_ID}/x`], [`${APP_ID}?y=1`], [""], ["a".repeat(18)]])(
		"an app id of %j is never put in a web address",
		async (appId) => {
			const send = ok();
			expect(await postFollowUp(appId, INTERACTION_TOKEN, "Hello", send)).toBe(false);
			expect(send).not.toHaveBeenCalled();
		},
	);

	test.each([["../../x?y="], ["short"], ["has space in it, long enough"], ["a".repeat(501)], [""]])(
		"an interaction token of %j is never put in a web address",
		async (token) => {
			const send = ok();
			expect(await postFollowUp(APP_ID, token, "Hello", send)).toBe(false);
			expect(send).not.toHaveBeenCalled();
		},
	);

	test("a token of 20 or 500 allowed characters is accepted", async () => {
		const send = ok();
		expect(await postFollowUp(APP_ID, "a".repeat(20), "x", send)).toBe(true);
		expect(await postFollowUp(APP_ID, "A_-".repeat(166) + "ab", "x", send)).toBe(true);
	});

	test("long text is cut to Discord's limit", async () => {
		const send = ok();
		await postFollowUp(APP_ID, INTERACTION_TOKEN, "x".repeat(3000), send);
		const { content } = Sent.parse(sentBody(send));
		expect(content).toHaveLength(2000);
	});
});

describe("postFollowUp retries once", () => {
	const answers = (...responses: Response[]) => {
		const queue = [...responses];
		return vi.fn<Fetch>(() => Promise.resolve(queue.shift() ?? new Response("{}", { status: 200 })));
	};
	const pauser = () => vi.fn<Pause>(() => Promise.resolve());

	test.each([[429], [500], [502], [503], [599]])(
		"a %i with no Retry-After is tried again after a short pause, and the second answer decides",
		async (status) => {
			const send = answers(new Response("{}", { status }), new Response("{}", { status: 200 }));
			const pause = pauser();
			expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pause)).toBe(true);
			expect(send).toHaveBeenCalledTimes(2);
			expect(pause).toHaveBeenCalledTimes(1);
			expect(pause.mock.calls[0]?.[0]).toBe(RETRY_PAUSE_MS);
			expect(sentBody(send, 1)).toEqual(sentBody(send, 0));
		},
	);

	test("the retry is the only one: two failures in a row is false after exactly two tries", async () => {
		const send = answers(new Response("{}", { status: 500 }), new Response("{}", { status: 503 }));
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pauser())).toBe(false);
		expect(send).toHaveBeenCalledTimes(2);
	});

	test("a retried 429 that still says 429 is false", async () => {
		const send = answers(new Response("{}", { status: 429 }), new Response("{}", { status: 429 }));
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pauser())).toBe(false);
		expect(send).toHaveBeenCalledTimes(2);
	});

	test.each([
		["0", 0],
		["0.5", 500],
		["1", 1000],
	])("a Retry-After of %s second(s) is waited out before the retry", async (header, ms) => {
		const send = answers(new Response("{}", { status: 429, headers: { "Retry-After": header } }));
		const pause = pauser();
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pause)).toBe(true);
		expect(send).toHaveBeenCalledTimes(2);
		expect(pause).toHaveBeenCalledWith(ms);
	});

	test.each([["1.0005"], ["1.1"], ["2"], ["30"]])(
		"a Retry-After of %s seconds (over one) is not retried",
		async (header) => {
			const send = answers(new Response("{}", { status: 429, headers: { "Retry-After": header } }));
			const pause = pauser();
			expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pause)).toBe(false);
			expect(send).toHaveBeenCalledTimes(1);
			expect(pause).not.toHaveBeenCalled();
		},
	);

	test.each([["soon"], ["-3"], [""], ["1x"], ["0.5s"], ["1.2.3"], ["."], ["Wed, 21 Oct 2026 07:28:00 GMT"]])(
		"a Retry-After of %j can't be trusted: the usual short pause",
		async (header) => {
			const send = answers(new Response("{}", { status: 503, headers: { "Retry-After": header } }));
			const pause = pauser();
			expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pause)).toBe(true);
			expect(pause).toHaveBeenCalledWith(RETRY_PAUSE_MS);
		},
	);

	test("the usual pause is a quarter of a second", () => {
		expect(RETRY_PAUSE_MS).toBe(250);
	});

	test("both tries share the one five second limit", async () => {
		const timeout = vi.spyOn(AbortSignal, "timeout");
		const send = answers(new Response("{}", { status: 500 }));
		await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pauser());
		expect(timeout).toHaveBeenCalledTimes(1);
		expect(timeout).toHaveBeenCalledWith(5000);
		const signals = send.mock.calls.map(([, init]) => init.signal);
		expect(signals[0]).toBeDefined();
		expect(signals[1]).toBe(signals[0]);
	});

	test("no retry once the five seconds are used up", async () => {
		const used = new AbortController();
		vi.spyOn(AbortSignal, "timeout").mockReturnValue(used.signal);
		const send = vi.fn<Fetch>(() => {
			used.abort();
			return Promise.resolve(new Response("{}", { status: 500 }));
		});
		const pause = pauser();
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pause)).toBe(false);
		expect(send).toHaveBeenCalledTimes(1);
		expect(pause).not.toHaveBeenCalled();
	});

	test("a network failure is not retried", async () => {
		const send = vi.fn<Fetch>(() => Promise.reject(new Error("down")));
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pauser())).toBe(false);
		expect(send).toHaveBeenCalledTimes(1);
	});

	test("a network failure on the retry is false, not an error", async () => {
		const send = vi
			.fn<Fetch>()
			.mockResolvedValueOnce(new Response("{}", { status: 500 }))
			.mockRejectedValueOnce(new Error("down"));
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send, pauser())).toBe(false);
	});

	test("the default pause really waits (a short real one)", async () => {
		const send = answers(new Response("{}", { status: 429, headers: { "Retry-After": "0.05" } }));
		const started = Date.now();
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send)).toBe(true);
		expect(Date.now() - started).toBeGreaterThanOrEqual(40);
	});
});

describe("isSnowflake", () => {
	test("accepts 15 to 25 digits and nothing else", () => {
		expect(isSnowflake("1".repeat(15))).toBe(true);
		expect(isSnowflake("1".repeat(25))).toBe(true);
		for (const bad of [
			undefined,
			"",
			"1".repeat(14),
			"1".repeat(26),
			`${"1".repeat(17)}a`,
			` ${"1".repeat(17)}`,
		]) {
			expect(isSnowflake(bad), String(bad)).toBe(false);
		}
	});
});
