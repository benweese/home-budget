import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { z } from "zod";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import app from "../../src/index.ts";
import { DEV_LOGINS } from "../../src/dev/logins.ts";
import { stubToken } from "../../src/dev/stub-token.ts";
import { NOW, localBindings, seedApi } from "../api/helpers.ts";
import { keepHealthFresh } from "./fresh-health.ts";

seedApi();
beforeAll(() => keepHealthFresh());

const auth = (): Record<string, string> => ({
	"Cf-Access-Jwt-Assertion": stubToken(DEV_LOGINS.gomez),
	"X-Now": NOW,
});
const HOOK = `https://discord.com/api/webhooks/${"2".repeat(18)}/${"k".repeat(40)}`;
const tick = (iso: string, bindings = localBindings()) =>
	app.scheduled({ scheduledTime: Date.parse(iso) }, bindings);

const posts = () => vi.spyOn(globalThis, "fetch");
const Sent = z.object({ content: z.string() });
/** The message text of the Nth post (the first by default). */
const contentOf = (spy: ReturnType<typeof posts>, n = 0): string => {
	const body = spy.mock.calls.at(n)?.[1]?.body;
	return Sent.parse(JSON.parse(typeof body === "string" ? body : "null")).content;
};

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("the hourly trigger and the Discord channel", () => {
	test("with no webhook secret, nothing is sent anywhere", async () => {
		const spy = posts().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		await tick("2027-03-10T14:00:00Z");
		expect(spy).not.toHaveBeenCalled();
	});

	test("a tick that ran real jobs posts ONE notice to the webhook, with counts and codes only (then the morning brief, its own message)", async () => {
		const spy = posts().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		await tick("2027-03-11T14:00:00Z", { ...localBindings(), DISCORD_WEBHOOK_URL: HOOK });
		// 09:00 household time: the day's brief has not gone yet, so it follows the notice.
		expect(spy).toHaveBeenCalledTimes(2);
		expect(contentOf(spy, 1)).toMatch(/^Good morning\. Today is /);
		expect(spy.mock.calls[0]?.[0]).toBe(HOOK);
		const content = contentOf(spy);
		expect(content).toMatch(/^ℹ️ /);
		expect(content).toMatch(/Backup: Backup written for 2027-03-11/);
		// (Nothing is connected here, so the pull says so; that is not news and is left out.)
		expect(content).not.toMatch(/Bank pull/);
		expect(content).toMatch(/Job health: /);
	});

	test("a tick with nothing due posts nothing", async () => {
		// (The first tick runs the jobs and posts the day's brief; the second finds nothing to say.)
		const spy = posts().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		await tick("2027-03-12T14:00:00Z", { ...localBindings(), DISCORD_WEBHOOK_URL: HOOK });
		spy.mockClear();
		await tick("2027-03-12T14:30:00Z", { ...localBindings(), DISCORD_WEBHOOK_URL: HOOK });
		expect(spy).not.toHaveBeenCalled();
	});

	test("Discord being down changes nothing: the tick still succeeds", async () => {
		posts().mockImplementation(() => Promise.reject(new TypeError("offline")));
		await expect(
			tick("2027-03-13T14:00:00Z", { ...localBindings(), DISCORD_WEBHOOK_URL: HOOK }),
		).resolves.toBeUndefined();
	});

	test("a secret that isn't a webhook is never posted to", async () => {
		const spy = posts().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		await tick("2027-03-14T14:00:00Z", { ...localBindings(), DISCORD_WEBHOOK_URL: "https://example.com/x" });
		expect(spy).not.toHaveBeenCalled();
	});

	test("a failed job is posted as an error, before the invocation fails as before", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const spy = posts().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		const bindings = { ...localBindings(), BACKUP_KEY: undefined, DISCORD_WEBHOOK_URL: HOOK };
		await expect(tick("2027-03-15T14:00:00Z", bindings)).rejects.toThrow(
			"Scheduled job failed: backup (BackupError: key_missing).",
		);
		const content = contentOf(spy);
		expect(content).toMatch(/^🚨 /);
		expect(content).toContain(
			"Backup failed (BackupError: key_missing). No backup key is set (the BACKUP_KEY secret). Nothing was written.",
		);
		// Nothing secret in what is sent: not the webhook, not a key.
		expect(content).not.toContain("discord.com");
		expect(content).not.toContain("k".repeat(40));
	});
});

describe("a crashed request", () => {
	test("tells the channel once (the route pattern and the error's kind, never the real path or detail), then holds the rest for ten minutes", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const spy = posts().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		const broken = new Proxy(localBindings().DB, {
			get(target, prop): unknown {
				if (prop === "prepare" || prop === "batch") {
					return (): never => {
						throw new Error("SECRET-ROW-7731");
					};
				}
				return Reflect.get(target, prop) as unknown;
			},
		});
		const bindings = { ...localBindings(), DB: broken, DISCORD_WEBHOOK_URL: HOOK };
		// A real request has an execution context; the alert is handed to its `waitUntil`.
		const ctx = createExecutionContext();
		const ask = () =>
			app.fetch(
				new Request("http://localhost/api/envelopes/ID-SECRET-4421/weekly-amounts", {
					headers: { "Cf-Access-Jwt-Assertion": stubToken(DEV_LOGINS.gomez), "X-Now": NOW },
				}),
				bindings,
				ctx,
			);
		const first = await ask();
		expect(first.status).toBe(500);
		await ask();
		await waitOnExecutionContext(ctx);
		expect(spy).toHaveBeenCalledTimes(1);
		const content = contentOf(spy);
		expect(content).toMatch(/^🚨 A request crashed: GET \/api\/envelopes\/:id\/weekly-amounts \(Error\)\./);
		expect(content).not.toContain("ID-SECRET-4421");
		expect(content).not.toContain("SECRET-ROW-7731");
		expect(await first.text()).not.toContain("SECRET-ROW-7731");
	});

	test("only a method the API knows is repeated, and a request with no execution context sends nothing", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const spy = posts().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		const broken = new Proxy(localBindings().DB, {
			get(target, prop): unknown {
				if (prop === "prepare" || prop === "batch") {
					return (): never => {
						throw new Error("boom");
					};
				}
				return Reflect.get(target, prop) as unknown;
			},
		});
		const bindings = { ...localBindings(), DB: broken, DISCORD_WEBHOOK_URL: HOOK };
		// No execution context: nothing is sent, and the 500 answer is the same.
		const bare = await app.fetch(new Request("http://localhost/api/me", { headers: auth() }), bindings);
		expect(bare.status).toBe(500);
		expect(spy).not.toHaveBeenCalled();
		// Eleven minutes later the earlier test's slot is free again (the throttle is per isolate, and spent there).
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 11 * 60_000);
		// A method the API has no route for is shown as "?" (a caller can send any token). (The ten-minute slot was not spent by the bare call above.)
		const ctx = createExecutionContext();
		const odd = await app.fetch(
			new Request("http://localhost/api/me", { method: "HEAD", headers: auth() }),
			bindings,
			ctx,
		);
		expect(odd.status).toBe(500);
		await waitOnExecutionContext(ctx);
		vi.useRealTimers();
		expect(contentOf(spy)).toMatch(/^🚨 A request crashed: \? \/api\/me /);
	});
});

describe("a tick that breaks before it has a result", () => {
	test("tells the channel the tick failed (the error's name only), and still fails as before", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const spy = posts().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		const broken = new Proxy(localBindings().DB, {
			get(target, prop): unknown {
				if (prop === "prepare" || prop === "batch") {
					return (): never => {
						throw new Error("SECRET-ROW-2201");
					};
				}
				return Reflect.get(target, prop) as unknown;
			},
		});
		await expect(
			tick("2027-04-01T14:00:00Z", { ...localBindings(), DB: broken, DISCORD_WEBHOOK_URL: HOOK }),
		).rejects.toThrow("SECRET-ROW-2201");
		expect(spy).toHaveBeenCalledTimes(1);
		expect(contentOf(spy)).toBe("🚨 The hourly tick itself failed (Error), so no job ran this hour.");
	});
});
