import { z } from "zod";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FOLLOW_UP_TIMEOUT_MS, isSnowflake, postFollowUp } from "../../src/discord/follow-up.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { APP_ID, INTERACTION_TOKEN, sentBody } from "./helpers.ts";

const Sent = z.object({ content: z.string() });

afterEach(() => {
	vi.restoreAllMocks();
});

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
		expect(await postFollowUp(APP_ID, INTERACTION_TOKEN, "Hello", send)).toBe(false);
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
