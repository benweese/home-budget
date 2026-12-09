import { env } from "cloudflare:workers";
import { like } from "drizzle-orm";
import { z } from "zod";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import type { Bindings } from "../../src/api/env.ts";
import app from "../../src/index.ts";
import {
	BRIEF_FIRST_HOUR,
	BRIEF_LAST_HOUR,
	briefRecordId,
	inBriefWindow,
	postDailyBrief,
} from "../../src/jobs/brief.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { brokenDb } from "../discord/support.ts";
import { localBindings, seedApi, sql } from "../api/helpers.ts";
import { keepHealthFresh } from "./fresh-health.ts";

seedApi();
beforeAll(() => keepHealthFresh({ backup: true }));
afterEach(() => vi.restoreAllMocks());

const HOOK = `https://discord.com/api/webhooks/${"7".repeat(18)}/${"m".repeat(40)}`;
const WITH_HOOK = () => ({ ...localBindings(), DISCORD_WEBHOOK_URL: HOOK });
const tick = (iso: string, bindings: Bindings = WITH_HOOK()) =>
	app.scheduled({ scheduledTime: Date.parse(iso) }, bindings);
const NO_CONTENT = () => Promise.resolve(new Response(null, { status: 204 }));
const posts = (reply: () => Promise<Response> = NO_CONTENT) =>
	vi.spyOn(globalThis, "fetch").mockImplementation(reply);

const Sent = z.object({ username: z.string(), content: z.string(), allowed_mentions: z.unknown() });
const messages = (spy: ReturnType<typeof posts>) =>
	spy.mock.calls.map((call) => {
		const body = call[1]?.body;
		return Sent.parse(JSON.parse(typeof body === "string" ? body : "null"));
	});
const briefs = (spy: ReturnType<typeof posts>) =>
	messages(spy).filter((m) => m.content.startsWith("Good morning."));
/** The brief lines the audit log holds. */
const lines = async (): Promise<string[]> =>
	(
		await createDb(env.DB)
			.select({ id: t.auditLog.recordId })
			.from(t.auditLog)
			.where(like(t.auditLog.recordId, "daily-brief@%"))
	)
		.map((row) => row.id)
		.sort();

// The seeded household lives in New York: 07:00 is 12:00Z in December (EST), 11:00Z after the clocks change in March (EDT).
describe("when the brief goes", () => {
	test("the window is 07:00 up to, not including, 12:00 local", () => {
		expect([BRIEF_FIRST_HOUR, BRIEF_LAST_HOUR]).toEqual([7, 12]);
		expect([5, 6, 7, 8, 11, 12, 13, 23].map(inBriefWindow)).toEqual([
			false,
			false,
			true,
			true,
			true,
			false,
			false,
			false,
		]);
		expect(briefRecordId("2026-12-08")).toBe("daily-brief@2026-12-08");
	});

	test("with no webhook (or one that isn't a webhook) nothing is sent and nothing is remembered", async () => {
		const spy = posts();
		await tick("2026-12-07T13:00:00Z", { ...localBindings() });
		await tick("2026-12-07T14:00:00Z", {
			...localBindings(),
			DISCORD_WEBHOOK_URL: "https://example.com/hook",
		});
		expect(spy).not.toHaveBeenCalled();
		expect(await lines()).toEqual([]);
		const bare = await postDailyBrief(
			localBindings(),
			createDb(env.DB),
			undefined,
			new Date("2026-12-07T13:00:00Z"),
		);
		expect(bare).toBe("off");
	});

	test("one brief per household day: nothing before 07:00, the first tick from 07:00 posts, later ticks that day don't", async () => {
		const spy = posts();
		await tick("2026-12-08T11:00:00Z");
		expect(briefs(spy)).toHaveLength(0);
		expect(await lines()).toEqual([]);
		await tick("2026-12-08T12:00:00Z");
		expect(briefs(spy)).toHaveLength(1);
		expect(await lines()).toEqual(["daily-brief@2026-12-08"]);
		await tick("2026-12-08T13:00:00Z");
		await tick("2026-12-08T16:00:00Z");
		await tick("2026-12-08T17:00:00Z");
		expect(briefs(spy)).toHaveLength(1);
		// The next local day: its own brief, at the first tick from 07:00 (a half-hour tick counts).
		await tick("2026-12-09T12:30:00Z");
		expect(briefs(spy)).toHaveLength(2);
		expect(await lines()).toEqual(["daily-brief@2026-12-08", "daily-brief@2026-12-09"]);
	});

	test("the day is the household's, not UTC's: 02:00Z on the 10th is still the 9th, evening, and sends nothing", async () => {
		const spy = posts();
		await tick("2026-12-10T02:00:00Z");
		expect(briefs(spy)).toHaveLength(0);
		expect(await lines()).not.toContain("daily-brief@2026-12-10");
	});

	test("the clocks changing move 07:00 with them (07:00 EDT is 11:00Z)", async () => {
		const spy = posts();
		await tick("2027-03-14T10:00:00Z");
		expect(briefs(spy)).toHaveLength(0);
		await tick("2027-03-14T11:00:00Z");
		expect(briefs(spy)).toHaveLength(1);
		expect(await lines()).toContain("daily-brief@2027-03-14");
	});

	test("the message: Budget Bob, nobody mentioned, under 1800 characters, to the webhook, with no secret in it", async () => {
		const spy = posts();
		await tick("2026-12-11T12:00:00Z");
		const [brief] = briefs(spy);
		expect(brief?.username).toBe("Budget Bob");
		expect(brief?.allowed_mentions).toEqual({ parse: [] });
		expect(brief?.content.length).toBeLessThanOrEqual(1800);
		expect(brief?.content).toMatch(/^Good morning\. Today is \w{3}, Dec 11\.\nChecking today: /);
		expect(brief?.content).not.toContain("discord.com");
		expect(brief?.content).not.toContain("m".repeat(40));
		expect(spy.mock.calls.at(-1)?.[0]).toBe(HOOK);
	});
});

describe("when Discord says no", () => {
	test("a post that fails is remembered as nothing and tried again at each later tick that morning", async () => {
		const spy = posts(() => Promise.reject(new TypeError("offline")));
		await expect(tick("2026-12-14T12:00:00Z")).resolves.toBeUndefined();
		await tick("2026-12-14T13:00:00Z");
		expect(briefs(spy)).toHaveLength(2);
		expect(await lines()).not.toContain("daily-brief@2026-12-14");
		spy.mockImplementation(() => Promise.resolve(new Response("slow down", { status: 429 })));
		await tick("2026-12-14T14:00:00Z");
		expect(await lines()).not.toContain("daily-brief@2026-12-14");
		spy.mockImplementation(NO_CONTENT);
		await tick("2026-12-14T15:00:00Z");
		expect(await lines()).toContain("daily-brief@2026-12-14");
		const count = briefs(spy).length;
		await tick("2026-12-14T16:00:00Z");
		expect(briefs(spy)).toHaveLength(count);
	});

	test("from noon it is given up for the day (no more tries), and the next morning starts fresh", async () => {
		const spy = posts(() => Promise.reject(new TypeError("offline")));
		for (const hour of ["12", "13", "14", "15", "16"]) await tick(`2026-12-15T${hour}:00:00Z`);
		expect(briefs(spy)).toHaveLength(5);
		spy.mockClear();
		await tick("2026-12-15T17:00:00Z");
		await tick("2026-12-15T21:00:00Z");
		expect(briefs(spy)).toHaveLength(0);
		expect(await lines()).not.toContain("daily-brief@2026-12-15");
		spy.mockImplementation(NO_CONTENT);
		await tick("2026-12-16T12:00:00Z");
		expect(briefs(spy)).toHaveLength(1);
		expect(await lines()).toContain("daily-brief@2026-12-16");
	});

	test("the numbers not being readable (the bank hasn't reported) sends nothing and leaves the day open", async () => {
		const spy = posts();
		await sql(`UPDATE accounts SET balance_cents = NULL WHERE role = 'checking'`);
		await tick("2026-12-17T12:00:00Z");
		expect(briefs(spy)).toHaveLength(0);
		expect(await lines()).not.toContain("daily-brief@2026-12-17");
		await sql(`UPDATE accounts SET balance_cents = 439500 WHERE role = 'checking'`);
		await tick("2026-12-17T13:00:00Z");
		expect(briefs(spy)).toHaveLength(1);
	});

	test("the outcome says what happened", async () => {
		const db = createDb(env.DB);
		const at = (iso: string) => new Date(iso);
		const send = vi.fn<Fetch>(NO_CONTENT);
		const broken = { ...localBindings(), ...brokenDb("boom") };
		// No usable webhook: answered before the database is touched (a broken one would otherwise say "failed").
		expect(
			await postDailyBrief(broken, createDb(broken.DB), undefined, at("2026-12-19T12:00:00Z"), send),
		).toBe("off");
		expect(
			await postDailyBrief(localBindings(), db, "https://example.com/x", at("2026-12-19T12:00:00Z"), send),
		).toBe("off");
		expect(await postDailyBrief(localBindings(), db, HOOK, at("2026-12-19T11:00:00Z"), send)).toBe("not-now");
		expect(await postDailyBrief(localBindings(), db, HOOK, at("2026-12-19T17:00:00Z"), send)).toBe("not-now");
		expect(send).not.toHaveBeenCalled();
		await sql(`UPDATE accounts SET balance_cents = NULL WHERE role = 'checking'`);
		expect(await postDailyBrief(localBindings(), db, HOOK, at("2026-12-19T12:00:00Z"), send)).toBe(
			"no-brief",
		);
		await sql(`UPDATE accounts SET balance_cents = 439500 WHERE role = 'checking'`);
		const down = vi.fn<Fetch>(() => Promise.reject(new TypeError("offline")));
		expect(await postDailyBrief(localBindings(), db, HOOK, at("2026-12-19T12:00:00Z"), down)).toBe("failed");
		expect(await postDailyBrief(localBindings(), db, HOOK, at("2026-12-19T12:00:00Z"), send)).toBe("sent");
		expect(await postDailyBrief(localBindings(), db, HOOK, at("2026-12-19T13:00:00Z"), send)).toBe("done");
		expect(send).toHaveBeenCalledTimes(1);
	});

	test("a brief that can't even be looked up never fails the tick", async () => {
		posts();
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
		const outcome = await postDailyBrief(
			{ ...localBindings(), DB: broken },
			createDb(broken),
			HOOK,
			new Date("2026-12-18T12:00:00Z"),
		);
		expect(outcome).toBe("failed");
	});
});

describe("next to the tick's own notice", () => {
	test("a tick that fails a job throws at once and leaves the brief to the next tick", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const spy = posts();
		const noKey = { ...WITH_HOOK(), BACKUP_KEY: undefined };
		await expect(tick("2026-12-21T12:00:00Z", noKey)).rejects.toThrow("Scheduled job failed: backup");
		expect(briefs(spy)).toHaveLength(0);
		expect(messages(spy).map((m) => m.content.slice(0, 2))).toEqual(["🚨"]);
		expect(await lines()).not.toContain("daily-brief@2026-12-21");
		// The next tick (the backup is tried again and works) posts its notice first, then the brief.
		await tick("2026-12-21T13:00:00Z");
		const sent = messages(spy);
		const notice = sent.findIndex((m) => m.content.startsWith("ℹ️ ") && m.content.includes("Backup"));
		const brief = sent.findIndex((m) => m.content.startsWith("Good morning."));
		expect(notice).toBeGreaterThan(0);
		expect(brief).toBeGreaterThan(notice);
		expect(await lines()).toContain("daily-brief@2026-12-21");
	});
});
