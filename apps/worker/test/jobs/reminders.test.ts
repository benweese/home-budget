import { env } from "cloudflare:workers";
import { z } from "zod";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { createDb } from "../../src/db/index.ts";
import type { Bindings } from "../../src/api/env.ts";
import app from "../../src/index.ts";
import { postDueReminders } from "../../src/jobs/reminders.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { brokenDb } from "../discord/support.ts";
import { localBindings, seedApi } from "../api/helpers.ts";
import { keepHealthFresh } from "./fresh-health.ts";

seedApi();
beforeAll(() => keepHealthFresh({ backup: true }));
afterEach(() => vi.restoreAllMocks());

const HOOK = `https://discord.com/api/webhooks/${"7".repeat(18)}/${"r".repeat(40)}`;
const WITH_HOOK = () => ({ ...localBindings(), DISCORD_WEBHOOK_URL: HOOK });
const tick = (iso: string, bindings: Bindings = WITH_HOOK()) =>
	app.scheduled({ scheduledTime: Date.parse(iso) }, bindings);
const NO_CONTENT = () => Promise.resolve(new Response(null, { status: 204 }));
const posts = (reply: () => Promise<Response> = NO_CONTENT) =>
	vi.spyOn(globalThis, "fetch").mockImplementation(reply);
const Sent = z.object({ content: z.string(), allowed_mentions: z.unknown() });
const pings = (spy: ReturnType<typeof posts>) =>
	spy.mock.calls
		.map((call) => {
			const body = call[1]?.body;
			return Sent.parse(JSON.parse(typeof body === "string" ? body : "null"));
		})
		.filter((m) => /^(Reminder for today|\d+ reminders for today):/.test(m.content));

const insert = (id: string, text: string, due: string, extra = "") =>
	env.DB.prepare(
		`INSERT INTO reminders (id, text, due_on, created_by, created_at) VALUES (?, ?, ?, 'gomez', '2026-11-20T12:00:00.000Z')${extra}`,
	)
		.bind(id, text, due)
		.run();
const notified = async (id: string): Promise<unknown> =>
	(
		await env.DB.prepare("SELECT notified_at AS v FROM reminders WHERE id = ?")
			.bind(id)
			.first<{ v: unknown }>()
	)?.v;

// The seeded household lives in New York: 07:00 is 12:00Z in December.
describe("the reminders' Discord ping", () => {
	test("with no webhook (or one that isn't a webhook) nothing is read, sent or marked", async () => {
		await insert("rem-off", "Off one", "2026-12-07");
		const spy = posts();
		await tick("2026-12-07T13:00:00Z", { ...localBindings() });
		await tick("2026-12-07T14:00:00Z", {
			...localBindings(),
			DISCORD_WEBHOOK_URL: "https://example.com/hook",
		});
		expect(pings(spy)).toHaveLength(0);
		expect(await notified("rem-off")).toBeNull();
		expect(await postDueReminders(createDb(env.DB), undefined, new Date("2026-12-07T13:00:00Z"))).toBe("off");
		await env.DB.prepare(
			"UPDATE reminders SET archived_at = '2026-12-07T15:00:00.000Z' WHERE id = 'rem-off'",
		).run();
	});

	test("nothing goes before 07:00 or from 21:00 local; the first tick in the window posts once, later ticks don't", async () => {
		await insert("rem-a", "Call the insurance guy", "2026-12-08");
		await insert("rem-future", "Not yet", "2026-12-09");
		const spy = posts();
		await tick("2026-12-08T11:00:00Z"); // 06:00 local
		await tick("2026-12-09T02:00:00Z"); // 21:00 local the evening before
		expect(pings(spy)).toHaveLength(0);
		expect(await notified("rem-a")).toBeNull();
		await tick("2026-12-08T12:00:00Z"); // 07:00 local
		const sent = pings(spy);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.content).toBe("Reminder for today:\n• Call the insurance guy");
		expect(sent[0]?.allowed_mentions).toEqual({ parse: [] });
		expect(await notified("rem-a")).toBe("2026-12-08T12:00:00.000Z");
		expect(await notified("rem-future")).toBeNull();
		await tick("2026-12-08T13:00:00Z");
		await tick("2026-12-08T20:00:00Z");
		expect(pings(spy)).toHaveLength(1);
	});

	test("the next day's reminder pings on its day, and the old one is not listed again", async () => {
		const spy = posts();
		await tick("2026-12-09T12:00:00Z");
		const sent = pings(spy);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.content).toBe("Reminder for today:\n• Not yet");
	});

	test("a failed post marks nothing and is tried again at the next tick", async () => {
		await insert("rem-fail", "Flaky one", "2026-12-10");
		const bad = posts(() => Promise.resolve(new Response("no", { status: 500 })));
		await tick("2026-12-10T12:00:00Z");
		expect(pings(bad)).toHaveLength(1);
		expect(await notified("rem-fail")).toBeNull();
		bad.mockRestore();
		const good = posts();
		await tick("2026-12-10T13:00:00Z");
		expect(pings(good)).toHaveLength(1);
		expect(await notified("rem-fail")).not.toBeNull();
	});

	test("a reminder ticked off or removed before its day is never pinged; an overdue one is, with its day", async () => {
		await insert("rem-done", "Done one", "2026-12-11");
		await insert("rem-gone", "Removed one", "2026-12-11");
		await insert("rem-late", "Missed one", "2026-12-01");
		await env.DB.prepare(
			"UPDATE reminders SET done_at = '2026-12-10T12:00:00.000Z' WHERE id = 'rem-done'",
		).run();
		await env.DB.prepare(
			"UPDATE reminders SET archived_at = '2026-12-10T12:00:00.000Z' WHERE id = 'rem-gone'",
		).run();
		const spy = posts();
		await tick("2026-12-11T12:00:00Z");
		const sent = pings(spy);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.content).toBe("Reminder for today:\n• Missed one (was Tue, Dec 1)");
		expect(await notified("rem-done")).toBeNull();
		expect(await notified("rem-gone")).toBeNull();
	});

	test("a reminder moved to another day while its ping was posting is not marked, so it pings on its new day", async () => {
		await insert("rem-moved", "Moved one", "2026-12-11");
		let moved = false;
		const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
			if (!moved && typeof init?.body === "string" && init.body.includes("Moved one")) {
				moved = true;
				await env.DB.prepare("UPDATE reminders SET due_on = '2026-12-12' WHERE id = 'rem-moved'").run();
			}
			return new Response(null, { status: 204 });
		});
		await tick("2026-12-11T12:00:00Z");
		expect(pings(spy)).toHaveLength(1);
		expect(await notified("rem-moved")).toBeNull();
		await env.DB.prepare(
			"UPDATE reminders SET archived_at = '2026-12-11T13:00:00.000Z' WHERE id = 'rem-moved'",
		).run();
	});

	test("several reminders go in one message, and a mention in the text mentions no one", async () => {
		await insert("rem-m1", "@everyone look", "2026-12-14");
		await insert("rem-m2", "Second", "2026-12-14");
		const spy = posts();
		await tick("2026-12-14T12:00:00Z");
		const sent = pings(spy);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.content.split("\n")[0]).toBe("2 reminders for today:");
		expect(sent[0]?.allowed_mentions).toEqual({ parse: [] });
	});

	test("a database that won't answer never throws", async () => {
		const outcome = await postDueReminders(
			createDb(brokenDb("boom").DB ?? env.DB),
			HOOK,
			new Date("2026-12-15T12:00:00Z"),
		);
		expect(outcome).toBe("failed");
	});

	test("outcomes: none when nothing is due, not-now outside the window", async () => {
		const db = createDb(env.DB);
		const send: Fetch = () => Promise.resolve(new Response(null, { status: 204 }));
		expect(await postDueReminders(db, HOOK, new Date("2026-12-20T12:00:00Z"), send)).toBe("none");
		await insert("rem-late-night", "Late", "2026-12-21");
		expect(await postDueReminders(db, HOOK, new Date("2026-12-21T03:00:00Z"), send)).toBe("not-now");
		expect(await postDueReminders(db, HOOK, new Date("2026-12-21T12:00:00Z"), send)).toBe("sent");
		expect(await postDueReminders(db, HOOK, new Date("2026-12-21T13:00:00Z"), send)).toBe("none");
	});
});
