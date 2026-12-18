import { env } from "cloudflare:workers";
import { like } from "drizzle-orm";
import { z } from "zod";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import {
	inRecapWindow,
	postMonthlyRecap,
	RECAP_FIRST_HOUR,
	RECAP_LAST_HOUR,
	recapRecordId,
} from "../../src/jobs/recap.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { brokenDb } from "../discord/support.ts";
import app from "../../src/index.ts";
import { localBindings, seedApi, sql } from "../api/helpers.ts";
import { keepHealthFresh } from "./fresh-health.ts";

seedApi();
beforeAll(() => keepHealthFresh({ backup: true }));
afterEach(() => vi.restoreAllMocks());

const HOOK = `https://discord.com/api/webhooks/${"7".repeat(18)}/${"m".repeat(40)}`;
const Sent = z.object({ username: z.string(), content: z.string(), allowed_mentions: z.unknown() });

/** A webhook that takes every post (or refuses, when `ok` is false), remembering what it was sent. */
const hook = (ok = true) => {
	const sent: z.infer<typeof Sent>[] = [];
	const send: Fetch = (_url, init) => {
		const body = init.body;
		sent.push(Sent.parse(JSON.parse(typeof body === "string" ? body : "null")));
		return Promise.resolve(new Response(null, { status: ok ? 204 : 500 }));
	};
	return { sent, send };
};
const run = (iso: string, send: Fetch, webhook: string | null = HOOK) =>
	postMonthlyRecap(localBindings(), createDb(env.DB), webhook ?? undefined, new Date(iso), send);
const lines = async (): Promise<string[]> =>
	(
		await createDb(env.DB)
			.select({ id: t.auditLog.recordId })
			.from(t.auditLog)
			.where(like(t.auditLog.recordId, "monthly-recap@%"))
	)
		.map((row) => row.id)
		.sort();

let made = 0;
beforeAll(async () => {
	// November and December 2026 have spending, so the recaps of the first of December and of January have something to say.
	for (const [date, cents, owner] of [
		["2026-11-10", 8_000, "gomez"],
		["2026-12-01", 12_000, "gomez"],
		["2027-02-10", 6_000, "morticia"],
		["2026-12-02", 4_500, "morticia"],
	] as const) {
		made += 1;
		const id = `mrecap-${String(made)}`;
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('${id}', '${date}', -${String(cents)}, 'posted', 'typed', 0, 'Graveside Grocer', '${owner}', 'gomez', '${date}T12:00:00Z', '${date}T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, 'groceries', ${String(cents)})`,
		);
	}
});

// The seeded household lives in New York: 08:00 on Jan 1 is 13:00Z (EST).
describe("when the recap goes", () => {
	test("the window is the 1st, 08:00 up to, not including, 12:00 local", () => {
		expect([RECAP_FIRST_HOUR, RECAP_LAST_HOUR]).toEqual([8, 12]);
		expect([6, 7, 8, 11, 12, 13].map((hour) => inRecapWindow(1, hour))).toEqual([
			false,
			false,
			true,
			true,
			false,
			false,
		]);
		expect([2, 3, 15, 31].map((day) => inRecapWindow(day, 9))).toEqual([false, false, false, false]);
		expect(recapRecordId("2026-12")).toBe("monthly-recap@2026-12");
	});

	test("with no webhook (or one that isn't a webhook) nothing is sent and nothing is remembered", async () => {
		const { sent, send } = hook();
		expect(await run("2027-01-01T13:00:00Z", send, null)).toBe("off");
		expect(await run("2027-01-01T13:00:00Z", send, "https://example.com/hook")).toBe("off");
		expect(sent).toEqual([]);
		expect(await lines()).toEqual([]);
	});

	test("not before 08:00, not from noon, and not on any other day", async () => {
		const { sent, send } = hook();
		for (const iso of [
			"2027-01-01T12:00:00Z",
			"2027-01-01T17:00:00Z",
			"2027-01-02T14:00:00Z",
			"2027-01-15T14:00:00Z",
			// 02:00Z on Jan 1 is still Dec 31 in New York.
			"2027-01-01T02:00:00Z",
		]) {
			expect(await run(iso, send), iso).toBe("not-now");
		}
		expect(sent).toEqual([]);
		expect(await lines()).toEqual([]);
	});

	test("the first tick from 08:00 on the 1st posts last month's recap once; later ticks that day don't", async () => {
		const { sent, send } = hook();
		expect(await run("2027-01-01T13:00:00Z", send)).toBe("sent");
		expect(await lines()).toEqual(["monthly-recap@2026-12"]);
		expect(await run("2027-01-01T14:00:00Z", send)).toBe("done");
		expect(await run("2027-01-01T16:00:00Z", send)).toBe("done");
		expect(sent).toHaveLength(1);
		const [post] = sent;
		expect(post?.username).toBe("Budget Bob");
		expect(post?.allowed_mentions).toEqual({ parse: [] });
		expect(post?.content.split("\n")[0]).toBe("Recap for December 2026, everyone.");
		expect(post?.content.length).toBeLessThanOrEqual(1800);
		expect(post?.content).toContain("• Gomez: ");
	});

	test("a post Discord refuses is remembered as nothing and tried again at the next tick that morning", async () => {
		// The first of December: November is the month to recap, and the clocks are on standard time (08:00 is 13:00Z; 12:00Z is 07:00).
		const failing = hook(false);
		expect(await run("2026-12-01T12:00:00Z", failing.send)).toBe("not-now");
		expect(await run("2026-12-01T13:00:00Z", failing.send)).toBe("failed");
		expect(failing.sent).toHaveLength(1);
		expect(await lines()).not.toContain("monthly-recap@2026-11");
		const working = hook();
		expect(await run("2026-12-01T14:00:00Z", working.send)).toBe("sent");
		expect(working.sent[0]?.content.split("\n")[0]).toBe("Recap for November 2026, everyone.");
		expect(await lines()).toContain("monthly-recap@2026-11");
		expect(await run("2026-12-01T15:00:00Z", working.send)).toBe("done");
		expect(working.sent).toHaveLength(1);
	});

	test("a month with nothing spent, or a database that won't answer, sends nothing and writes nothing", async () => {
		const { sent, send } = hook();
		// January 2027 has no spending, so the first of February has nothing to say.
		expect(await run("2027-02-01T15:00:00Z", send)).toBe("no-recap");
		const broken = await postMonthlyRecap(
			{ ...localBindings(), ...brokenDb("boom") },
			createDb(env.DB),
			HOOK,
			new Date("2027-03-01T14:00:00Z"),
			send,
		);
		expect(["no-recap", "failed"]).toContain(broken);
		expect(sent).toEqual([]);
		expect(await lines()).toContain("monthly-recap@2026-12");
	});
});

describe("on the hourly tick", () => {
	test("the tick that runs the brief also posts the recap on the 1st, after the brief's hour, and only once", async () => {
		const spy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
		const bindings = { ...localBindings(), DISCORD_WEBHOOK_URL: HOOK };
		const contents = (): string[] =>
			spy.mock.calls.map((call) => {
				const body = call[1]?.body;
				return Sent.parse(JSON.parse(typeof body === "string" ? body : "null")).content;
			});
		// 07:00 on March 1 (12:00Z): the brief's hour, not the recap's.
		await app.scheduled({ scheduledTime: Date.parse("2027-03-01T12:00:00Z") }, bindings);
		expect(contents().filter((c) => c.startsWith("Recap for"))).toEqual([]);
		await app.scheduled({ scheduledTime: Date.parse("2027-03-01T13:00:00Z") }, bindings);
		await app.scheduled({ scheduledTime: Date.parse("2027-03-01T14:00:00Z") }, bindings);
		const recaps = contents().filter((c) => c.startsWith("Recap for"));
		expect(recaps).toHaveLength(1);
		expect(recaps[0]?.split("\n")[0]).toBe("Recap for February 2027, everyone.");
		expect(await lines()).toContain("monthly-recap@2027-02");
	});
});
