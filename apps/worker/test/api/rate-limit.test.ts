import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { BOB_ASK_WINDOW, WRITE_WINDOWS, rateLimitWords } from "../../src/api/rate-limit.ts";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

const all = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;

/** A moment `ms` before `now`, as the ISO string the tables keep. */
const before = (now: string, ms: number): string => new Date(Date.parse(now) - ms).toISOString();

/** Runs `rows` as multi-row INSERTs of `columns` (the values are built here from the test's own numbers and ids, never typed by a person). */
async function insertRows(table: string, columns: string, rows: readonly string[]): Promise<void> {
	for (let from = 0; from < rows.length; from += 200) {
		await env.DB.exec(`INSERT INTO ${table} (${columns}) VALUES ${rows.slice(from, from + 200).join(", ")}`);
	}
}

/** `count` write requests by `who`, one every `everyMs`, the newest at `now` (one audit line each, like a note edit). */
async function writesBy(who: Who, now: string, count: number, everyMs: number): Promise<void> {
	const rows = Array.from(
		{ length: count },
		(_, i) => `('${before(now, i * everyMs)}', 'person', '${who}', 'update', 'entries', 'rate-${String(i)}')`,
	);
	await insertRows("audit_log", "at, actor_kind, actor_id, action, table_name, record_id", rows);
}

/** `count` Bob questions under `key` (a person's id, or `direct:` and an id), one every `everyMs`, the newest at `now`. */
async function asksBy(key: string, now: string, count: number, everyMs: number): Promise<void> {
	const rows = Array.from({ length: count }, (_, i) => {
		const at = before(now, i * everyMs);
		return `('rate-ask-${key}-${String(i)}-${now}', '${at.slice(0, 10)}', '${at}', '${key}', 'app', 'ask', 0, 0)`;
	});
	await insertRows(
		"bob_asks",
		"id, asked_on, asked_at, person_id, channel, kind, neurons, model_calls",
		rows,
	);
}

const newEntry = (id: string) => ({
	kind: "add",
	amountCents: 1_500,
	note: "socks",
	date: "2026-12-03",
	envelopeId: "shopping",
	requestId: id,
});
const write = (as: Who, now: string, id: string) =>
	call("/api/entries", { as, method: "POST", now, body: newEntry(id) });

describe("the numbers", () => {
	test("are the ones the docs give", () => {
		expect(WRITE_WINDOWS).toEqual([
			{ limit: 120, windowSeconds: 60 },
			{ limit: 1_500, windowSeconds: 3_600 },
		]);
		expect(BOB_ASK_WINDOW).toEqual({ limit: 15, windowSeconds: 60 });
	});
});

describe("normal use never meets the limit", () => {
	test("a busy minute of 100 write requests is all accepted, and each one landed", async () => {
		const now = "2026-12-03T15:00:00.000Z";
		await writesBy("morticia", now, 100, 500);
		const res = await write("morticia", now, "rl-normal-0001");
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ kind: "write" });
		expect(await all("SELECT id FROM entries WHERE id = 'entry-rl-normal-0001'")).toHaveLength(1);
	});

	test("one request that changes hundreds of entries counts once, not once per entry", async () => {
		const now = "2026-12-04T15:00:00.000Z";
		// 500 audit lines at one moment: what an alias apply over a long history leaves.
		await insertRows(
			"audit_log",
			"at, actor_kind, actor_id, action, table_name, record_id",
			Array.from(
				{ length: 500 },
				(_, i) => `('${now}', 'person', 'gomez', 'update', 'entries', 'bulk-${String(i)}')`,
			),
		);
		expect((await write("gomez", now, "rl-bulk-0001")).status).toBe(200);
	});

	test("a steady 20 writes a minute for an hour is accepted", async () => {
		const now = "2026-12-05T15:00:00.000Z";
		await writesBy("gomez", now, 1_200, 3_000);
		expect((await write("gomez", now, "rl-steady-0001")).status).toBe(200);
	});

	test("reads are never limited, however many writes came before", async () => {
		const now = "2026-12-06T15:00:00.000Z";
		await writesBy("morticia", now, 130, 100);
		expect((await call("/api/me", { as: "morticia", now })).status).toBe(200);
		expect((await call("/api/snapshot/partner", { as: "morticia", now })).status).toBe(200);
	});
});

describe("a person writing faster than a household ever does", () => {
	const now = "2026-12-07T15:00:00.000Z";

	test("is told to wait: 429, Retry-After, the error shape and plain words", async () => {
		// 120 requests, one every 400 ms: the 120th newest is 47.6 s old, so a place frees up in 13 s.
		await writesBy("morticia", now, 120, 400);
		const res = await write("morticia", now, "rl-minute-0001");
		expect(res.status).toBe(429);
		expect(res.headers.get("retry-after")).toBe("13");
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(res.headers.get("strict-transport-security")).toContain("max-age=");
		const refusal = await refused(res);
		expect(refusal).toMatchObject({
			status: 429,
			code: "rate_limited",
			message: rateLimitWords("write", 13),
		});
		expect(refusal.message).toBe(
			"That's a lot of changes in a short time. Nothing was lost. Wait about 13 seconds and try again.",
		);
		expect(await all("SELECT id FROM entries WHERE id = 'entry-rl-minute-0001'")).toEqual([]);
	});

	test("every write method is stopped, before anything is read or checked", async () => {
		for (const [method, path] of [
			["POST", "/api/entries"],
			["PUT", "/api/dashboard/layout"],
			["PATCH", "/api/entries/anything/note"],
			["POST", "/api/bob/proposals/anything/cancel"],
		] as const) {
			const res = await call(path, { as: "morticia", method, now, body: { nonsense: true } });
			expect(res.status, `${method} ${path}`).toBe(429);
		}
	});

	test("the other person is not slowed down, and neither are reads or the public health check", async () => {
		expect((await write("gomez", now, "rl-other-0001")).status).toBe(200);
		expect((await call("/api/me", { as: "morticia", now })).status).toBe(200);
		expect((await call("/api/health", { now })).status).toBe(200);
	});

	test("a login that is not valid is still a 401, never a 429", async () => {
		const res = await call("/api/entries", { method: "POST", now, body: newEntry("rl-nobody-0001") });
		expect(res.status).toBe(401);
	});

	test("waits one second at the least, and the place frees as the window moves on", async () => {
		const later = "2026-12-08T15:00:00.000Z";
		// 120 requests, one every 495 ms: the 120th newest is 58.9 s old, so 1 s more.
		await writesBy("morticia", later, 120, 495);
		const res = await write("morticia", later, "rl-edge-0001");
		expect(res.status).toBe(429);
		expect(res.headers.get("retry-after")).toBe("2");
		// Two seconds on, the oldest request has left the minute: room again.
		const after = new Date(Date.parse(later) + 2_000).toISOString();
		expect((await write("morticia", after, "rl-edge-0002")).status).toBe(200);
	});

	test("an hour of steady writing over the hourly limit waits for the hour to free up", async () => {
		const hour = "2026-12-09T15:00:00.000Z";
		// 1,500 requests, one every 2 s: 30 a minute (under the minute limit), the oldest 2,998 s old.
		await writesBy("gomez", hour, 1_500, 2_000);
		const res = await write("gomez", hour, "rl-hour-0001");
		expect(res.status).toBe(429);
		expect(res.headers.get("retry-after")).toBe("602");
		expect((await refused(res)).message).toContain("Wait about 602 seconds");
	});
});

describe("when both limits are over", () => {
	test("the person waits for the longer one", async () => {
		const now = "2026-12-14T15:00:00.000Z";
		// 1,500 requests, one every 500 ms: 120 in the last minute (the minute is full: 1 s) and 1,500 in the last 750 s.
		await writesBy("gomez", now, 1_500, 500);
		const res = await write("gomez", now, "rl-both-0001");
		expect(res.status).toBe(429);
		// The 1,500th newest is 749.5 s old: it leaves the hour in 2,850.5 s.
		expect(res.headers.get("retry-after")).toBe("2851");
	});
});

describe("only the window that ends now counts", () => {
	test("requests dated after the request's own moment are not counted", async () => {
		const now = "2026-12-16T15:00:00.000Z";
		await writesBy("gomez", new Date(Date.parse(now) + 300_000).toISOString(), 120, 100);
		await asksBy("gomez", new Date(Date.parse(now) + 300_000).toISOString(), 15, 100);
		expect((await write("gomez", now, "rl-ahead-0001")).status).toBe(200);
		const asked = await call("/api/bob", {
			as: "gomez",
			method: "POST",
			now,
			body: { question: "Can I spend $5?" },
		});
		expect(asked.status).toBe(200);
	});
});

describe("the window is exactly a minute", () => {
	test("a request that is exactly 60 seconds old has left it (writes and questions)", async () => {
		const now = "2026-12-17T15:00:00.000Z";
		const edge = before(now, 60_000);
		await writesBy("gomez", now, 119, 100);
		await insertRows("audit_log", "at, actor_kind, actor_id, action, table_name, record_id", [
			`('${edge}', 'person', 'gomez', 'update', 'entries', 'edge-write')`,
		]);
		expect((await write("gomez", now, "rl-edge-0003")).status).toBe(200);
		await asksBy("gomez", now, 14, 100);
		await insertRows("bob_asks", "id, asked_on, asked_at, person_id, channel, kind, neurons, model_calls", [
			`('rate-edge-ask', '${edge.slice(0, 10)}', '${edge}', 'gomez', 'app', 'ask', 0, 0)`,
		]);
		const asked = await call("/api/bob", {
			as: "gomez",
			method: "POST",
			now,
			body: { question: "Can I spend $5?" },
		});
		expect(asked.status).toBe(200);
	});
});

describe("a write that never landed is not counted", () => {
	test("130 refused requests in a row leave the person free to write", async () => {
		const now = "2026-12-10T15:00:00.000Z";
		for (let i = 0; i < 130; i += 1) {
			const res = await call("/api/entries", {
				as: "morticia",
				method: "POST",
				now,
				body: { nonsense: true },
			});
			expect(res.status).toBe(400);
		}
		expect((await write("morticia", now, "rl-refused-0001")).status).toBe(200);
	});
});

describe("Bob's questions", () => {
	const now = "2026-12-11T15:00:00.000Z";
	const ask = (as: Who, at = now) =>
		call("/api/bob", { as, method: "POST", now: at, body: { question: "Can I spend $5?" } });

	test("14 in the last minute still get an answer", async () => {
		await asksBy("morticia", now, 14, 1_000);
		expect((await ask("morticia")).status).toBe(200);
	});

	test("15 in the last minute are told to wait, and nothing is booked", async () => {
		await asksBy("gomez", now, 15, 1_000);
		const booked = await all("SELECT id FROM bob_asks WHERE person_id LIKE '%gomez'");
		const res = await ask("gomez");
		expect(res.status).toBe(429);
		// The 15th newest is 14 s old: 46 s more.
		expect(res.headers.get("retry-after")).toBe("46");
		expect(await refused(res)).toMatchObject({
			status: 429,
			code: "rate_limited",
			message:
				"That's a lot of questions in a short time. Nothing was lost. Wait about 46 seconds and try again.",
		});
		expect(await all("SELECT id FROM bob_asks WHERE person_id LIKE '%gomez'")).toEqual(booked);
	});

	test("a question's settling line does not count a second time", async () => {
		const settled = "2026-12-13T15:00:00.000Z";
		await asksBy("morticia", settled, 14, 1_000);
		// Each question that reached the model also left an `adjust` line: 14 questions, 28 lines.
		const lines = Array.from({ length: 14 }, (_, i) => {
			const at = before(settled, i * 1_000);
			return `('rate-adjust-${String(i)}', '${at.slice(0, 10)}', '${at}', 'morticia', 'app', 'adjust', -3, 1)`;
		});
		await insertRows(
			"bob_asks",
			"id, asked_on, asked_at, person_id, channel, kind, neurons, model_calls",
			lines,
		);
		expect((await ask("morticia", settled)).status).toBe(200);
	});

	test("questions answered without the model count too", async () => {
		const later = "2026-12-12T15:00:00.000Z";
		await asksBy("direct:morticia", later, 15, 1_000);
		expect((await ask("morticia", later)).status).toBe(429);
	});

	test("a minute later there is room again", async () => {
		const after = new Date(Date.parse(now) + 47_000).toISOString();
		expect((await ask("gomez", after)).status).toBe(200);
	});
});
