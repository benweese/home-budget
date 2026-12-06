import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import app from "../../src/index.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { loadSettingsKey, sealText } from "../../src/simplefin/sealed.ts";
import { SIMPLEFIN_KEY, saveSealed } from "../../src/simplefin/store.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { localBindings, seedApi } from "./helpers.ts";

seedApi();

const db = () => createDb(env.DB);
const GOOD = "2026-12-03T08:00:00.000Z"; // 03:00 local (New York, UTC-5): the last pull that worked

beforeAll(async () => {
	const key = await loadSettingsKey(TEST_KEY);
	if (!key.ok) throw new Error("test key");
	await saveSealed(
		db(),
		await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY),
		"gomez",
		GOOD,
	);
	await db().update(t.jobHealth).set({ lastGoodPullAt: GOOD }).where(eq(t.jobHealth.id, 1));
});

afterEach(() => vi.useRealTimers());

/** Asks the real route at a pretended real time (the route reads the machine's clock, never a header). */
async function ask(query: string, at: string, headers: Record<string, string> = {}): Promise<Response> {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(at));
	return app.fetch(new Request(`http://localhost/api/health${query}`, { headers }), localBindings());
}

describe("GET /api/health?check=pull, for an outside uptime monitor", () => {
	test("plain /api/health is untouched: ok, with no database read, whatever the time", async () => {
		const res = await ask("", "2026-12-20T12:00:00Z");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: "ok" });
	});

	test("answers 200 ok while no pull is overdue (90 minutes of grace after the 09:00 slot)", async () => {
		const res = await ask("?check=pull", "2026-12-03T15:30:00Z");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: "ok" });
	});

	test("answers 503 pull-overdue when one is: the newest missed slot and how many, nothing else", async () => {
		const res = await ask("?check=pull", "2026-12-04T05:00:00Z"); // midnight Fri local: 09, 15 and 21 on Thu are missed
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ status: "pull-overdue", slot: "2026-12-03T21", missed: 3 });
	});

	test("works with no hourly tick ever having run: it reads the clock, so it sees a dead trigger", async () => {
		expect(await db().select().from(t.auditLog).where(eq(t.auditLog.tableName, "scheduled_job"))).toEqual([]);
		expect((await ask("?check=pull", "2026-12-10T12:00:00Z")).status).toBe(503);
	});

	test("needs no login and ignores X-Now, like the plain check", async () => {
		const res = await ask("?check=pull", "2026-12-10T12:00:00Z", { "X-Now": "2026-12-03T15:00:00Z" });
		expect(res.status).toBe(503);
	});

	test("carries the API's security headers on the 503 as on every answer", async () => {
		const res = await ask("?check=pull", "2026-12-10T12:00:00Z");
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	});

	test("a check it doesn't know is a 400 in the API's error shape, never a quiet ok", async () => {
		const res = await ask("?check=pul", "2026-12-10T12:00:00Z");
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({
			error: { code: "invalid_request", message: "The check must be pull, or left out." },
		});
	});

	test("goes back to ok once a pull has worked", async () => {
		await db()
			.update(t.jobHealth)
			.set({ lastGoodPullAt: "2026-12-10T08:00:00.000Z" })
			.where(eq(t.jobHealth.id, 1));
		const res = await ask("?check=pull", "2026-12-10T12:00:00Z");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: "ok" });
	});
});
