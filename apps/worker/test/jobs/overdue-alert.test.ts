import { env } from "cloudflare:workers";
import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { Bindings } from "../../src/api/env.ts";
import app from "../../src/index.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { JOB_RECORD_TABLE, record } from "../../src/jobs/dispatch.ts";
import { overdueRecordId, pendingOverdueAlert } from "../../src/jobs/overdue.ts";
import { loadSettingsKey, sealText } from "../../src/simplefin/sealed.ts";
import { SIMPLEFIN_KEY, saveSealed } from "../../src/simplefin/store.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { localBindings, seedApi } from "../api/helpers.ts";

seedApi();

const db = () => createDb(env.DB);
const HOOK = `https://discord.com/api/webhooks/${"3".repeat(18)}/${"m".repeat(40)}`;
const WITH_HOOK = (): Bindings => ({ ...localBindings(), DISCORD_WEBHOOK_URL: HOOK });
const tick = (iso: string, bindings = WITH_HOOK()) =>
	app.scheduled({ scheduledTime: Date.parse(iso) }, bindings);

// One pull hour, 03:00, so no tick after about 09:00 local has a pull, a health check or a backup due: the only thing such a
// tick can say is the missed-run alert. New York in December is UTC-5: 03:00 local is 08:00Z, 13:00 local is 18:00Z.
const FRIDAY_GOOD = "2026-12-04T08:00:00.000Z";

beforeAll(async () => {
	const key = await loadSettingsKey(TEST_KEY);
	if (!key.ok) throw new Error("test key");
	await saveSealed(
		db(),
		await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY),
		"gomez",
		FRIDAY_GOOD,
	);
	await db().insert(t.settings).values({
		key: "job_pull_hours",
		value: "[3]",
		label: "job_pull_hours",
		effectiveFrom: "2026-12-01",
		notes: "",
	});
	await setLastGood(FRIDAY_GOOD);
});

const setLastGood = (iso: string) =>
	db().update(t.jobHealth).set({ lastGoodPullAt: iso }).where(eq(t.jobHealth.id, 1));

const lines = () =>
	db()
		.select()
		.from(t.auditLog)
		.where(and(eq(t.auditLog.tableName, JOB_RECORD_TABLE), like(t.auditLog.recordId, "pull-overdue@%")))
		.orderBy(t.auditLog.id);

const posts = () =>
	vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
const Sent = z.object({ content: z.string() });
const contentOf = (spy: ReturnType<typeof posts>, n = 0): string => {
	const body = spy.mock.calls.at(n)?.[1]?.body;
	return Sent.parse(JSON.parse(typeof body === "string" ? body : "null")).content;
};

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("a pull that never ran, seen from the hourly tick", () => {
	test("with no webhook secret, or one that isn't a webhook, nothing is sent and nothing is remembered", async () => {
		const spy = posts();
		await tick("2026-12-05T18:00:00Z", { ...localBindings() });
		await tick("2026-12-05T18:00:00Z", {
			...localBindings(),
			DISCORD_WEBHOOK_URL: "https://example.com/hook",
		});
		expect(spy).not.toHaveBeenCalled();
		expect(await lines()).toEqual([]);
	});

	test("posts ONE overdue notice to the webhook (a slot and a count, nothing else) and remembers it", async () => {
		const spy = posts();
		// 13:00 local on Sat Dec 5: the 03:00 slot (08:00Z) never ran and is 10 hours late.
		await tick("2026-12-05T18:00:00Z");
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0]?.[0]).toBe(HOOK);
		const content = contentOf(spy);
		expect(content).toMatch(/^🚨 The bank pull is overdue: the 03:00 pull on 2026-12-05 hasn't worked\. /);
		expect(content).toContain("hourly trigger has stopped");
		expect(content).not.toContain("pulls in a row");
		expect(content).not.toContain("discord.com");
		const written = await lines();
		expect(written.map((l) => [l.recordId, l.actorKind, l.action, l.at])).toEqual([
			["pull-overdue@2026-12-05T03", "system", "alert", "2026-12-05T18:00:00.000Z"],
		]);
		expect(JSON.parse(written[0]?.after ?? "null")).toEqual({
			job: "pull",
			slot: "2026-12-05T03",
			missed: 1,
		});
	});

	test("the next hourly ticks say nothing more about the same slot", async () => {
		const spy = posts();
		await tick("2026-12-05T19:00:00Z");
		await tick("2026-12-05T20:00:00Z");
		await tick("2026-12-06T02:00:00Z"); // 21:00 local: no pull hour, still the same missed slot
		expect(spy).not.toHaveBeenCalled();
		expect(await lines()).toHaveLength(1);
	});

	test("the next missed slot is a new alert, and says how many in a row", async () => {
		const spy = posts();
		await tick("2026-12-06T18:00:00Z");
		expect(spy).toHaveBeenCalledTimes(1);
		expect(contentOf(spy)).toMatch(
			/the 03:00 pull on 2026-12-06 hasn't worked\. 2 pulls in a row have been missed\./,
		);
		expect((await lines()).map((l) => l.recordId)).toEqual([
			"pull-overdue@2026-12-05T03",
			"pull-overdue@2026-12-06T03",
		]);
	});

	test("a post Discord refused is not remembered, so the next tick tries again", async () => {
		const down = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(() => Promise.reject(new TypeError("offline")));
		await expect(tick("2026-12-07T18:00:00Z")).resolves.toBeUndefined();
		expect(down).toHaveBeenCalledTimes(1);
		expect((await lines()).map((l) => l.recordId)).not.toContain("pull-overdue@2026-12-07T03");
		down.mockRestore();
		const spy = posts();
		await tick("2026-12-07T19:00:00Z");
		expect(spy).toHaveBeenCalledTimes(1);
		expect(contentOf(spy)).toContain("the 03:00 pull on 2026-12-07 hasn't worked");
		expect((await lines()).map((l) => l.recordId)).toContain("pull-overdue@2026-12-07T03");
	});

	test("a slot whose pull ran and failed was already reported by its own tick: no second alert for it", async () => {
		await record(db(), "failed@pull@2026-12-08T03", "failed", "{}", "2026-12-08T08:00:00.000Z");
		const spy = posts();
		await tick("2026-12-08T18:00:00Z");
		expect(spy).not.toHaveBeenCalled();
		// The slot after it never ran at all: that one is news.
		await tick("2026-12-09T18:00:00Z");
		expect(spy).toHaveBeenCalledTimes(1);
		expect(contentOf(spy)).toMatch(/the 03:00 pull on 2026-12-09 hasn't worked\. 5 pulls in a row/);
	});

	test("a pull that was claimed and then cut off (a claim line, no failure, no good pull) is overdue too", async () => {
		await record(db(), "pull@2026-12-10T03", "dry-run", "{}", "2026-12-10T08:00:00.000Z");
		const spy = posts();
		await tick("2026-12-10T18:00:00Z");
		expect(spy).toHaveBeenCalledTimes(1);
		expect(contentOf(spy)).toContain("the 03:00 pull on 2026-12-10 hasn't worked");
	});

	test("a pull that worked since clears it: the tick is silent again", async () => {
		await setLastGood("2026-12-11T08:00:00.000Z");
		const spy = posts();
		await tick("2026-12-11T18:00:00Z");
		expect(spy).not.toHaveBeenCalled();
	});

	test("the alert rides in the tick's own message when a job ran, one post at the worse level", async () => {
		// 10:00 local Sat Dec 12: the health check (06:00) and the backup (04:00) are inside their catch-up window; the pull's
		// 03:00 slot is not (7 hours), and it never ran. The health check finds the last good pull old and fails the tick.
		const spy = posts();
		await expect(tick("2026-12-12T15:00:00Z")).rejects.toThrow(/Scheduled job failed: job-health/);
		// The tick's one notice (the alert rides in it), then the morning brief (10:00 is inside its window), then the throw.
		expect(spy).toHaveBeenCalledTimes(2);
		expect(contentOf(spy, 1)).toMatch(/^Good morning\./);
		const content = contentOf(spy);
		expect(content).toMatch(/^🚨 /);
		expect(content).toMatch(/Backup: /);
		expect(content).toMatch(/Job health failed/);
		expect(content).toMatch(/The bank pull is overdue: the 03:00 pull on 2026-12-12 hasn't worked/);
		expect((await lines()).map((l) => l.recordId)).toContain("pull-overdue@2026-12-12T03");
	});

	test("a check that can't run never changes the tick: the post and the jobs go on as before", async () => {
		await setLastGood("2026-12-13T08:00:00.000Z");
		const broken = new Proxy(localBindings().DB, {
			get(target, prop): unknown {
				if (prop !== "prepare") return Reflect.get(target, prop) as unknown;
				return (sql: string) => {
					// Only the check's own read of the job-health row (one column) fails; everything else is the real database.
					if (sql.includes('"last_good_pull_at" from "job_health"')) throw new Error("SECRET-ROW-5150");
					return target.prepare(sql);
				};
			},
		});
		const spy = posts();
		await expect(tick("2026-12-14T18:00:00Z", { ...WITH_HOOK(), DB: broken })).resolves.toBeUndefined();
		expect(spy).not.toHaveBeenCalled();
	});
});

describe("what is remembered", () => {
	test("the id of a slot's line is pull-overdue@<slot>, which no job's last-run lookup can mistake for a job line", () => {
		expect(overdueRecordId("2026-12-05T03")).toBe("pull-overdue@2026-12-05T03");
		expect("pull-overdue@2026-12-05T03".startsWith("pull@")).toBe(false);
	});

	test("when nothing is overdue there is no alert, and asking doesn't throw", async () => {
		await setLastGood(FRIDAY_GOOD);
		await expect(pendingOverdueAlert(db(), new Date("2026-12-04T09:00:00Z"))).resolves.toBeUndefined();
	});

	test("asking again for a slot that is remembered gives no alert", async () => {
		await setLastGood(FRIDAY_GOOD);
		// 2026-12-05T03 was posted above: nothing new at that moment, and nothing for a moment with no later slot.
		expect(await pendingOverdueAlert(db(), new Date("2026-12-05T18:00:00Z"))).toBeUndefined();
	});
});
