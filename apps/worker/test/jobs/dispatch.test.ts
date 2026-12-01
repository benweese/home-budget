import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import app from "../../src/index.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import {
	JOB_RECORD_TABLE,
	JOB_SETTING_KEYS,
	jobScheduleFrom,
	loadLastRuns,
	runDueJobs,
} from "../../src/jobs/dispatch.ts";
import { call, localBindings, refused, seedApi } from "../api/helpers.ts";

seedApi();

// What the seed holds in the tables a real job would write; the stubs must leave all of it as it was.
const untouched = {
	pulls: [] as (typeof t.pullLog.$inferSelect)[],
	runs: [] as (typeof t.reconcileRuns.$inferSelect)[],
	health: [] as (typeof t.jobHealth.$inferSelect)[],
};
beforeAll(async () => {
	untouched.pulls = await createDb(env.DB).select().from(t.pullLog);
	untouched.runs = await createDb(env.DB).select().from(t.reconcileRuns);
	untouched.health = await createDb(env.DB).select().from(t.jobHealth);
});

const Tick = z.object({
	date: z.string(),
	hour: z.number(),
	timeZone: z.string(),
	ran: z.array(z.object({ job: z.string(), slot: z.string() })),
});

const db = () => createDb(env.DB);
// New York: 2026-12-03 is UTC−5, so 14:00Z is 09:00 local.
const at = (iso: string) => new Date(iso);
const jobs = (tick: Awaited<ReturnType<typeof runDueJobs>>) =>
	tick.ran.map((r) => `${r.job.job}@${r.job.slot}`);

const lines = () =>
	db().select().from(t.auditLog).where(eq(t.auditLog.tableName, JOB_RECORD_TABLE)).orderBy(t.auditLog.id);

async function setSetting(key: string, value: string, effectiveFrom: string): Promise<void> {
	await db().insert(t.settings).values({ key, value, label: key, effectiveFrom, notes: "" });
}

describe("one tick", () => {
	test("runs what is due at the household's local time and records it as a stub run in the audit log", async () => {
		// Seeded reconcile_mode is dry-run; 09:00 local on a Thursday: the 09:00 pull. Backup (04) and health (06) are 5 and 3
		// hours old, inside the window, so they catch up too.
		const tick = await runDueJobs(db(), at("2026-12-03T14:00:00Z"));
		expect(tick).toMatchObject({
			date: "2026-12-03",
			hour: 9,
			timeZone: "America/New_York",
			mode: "dry-run",
		});
		expect(jobs(tick)).toEqual(["pull@2026-12-03T09", "job-health@2026-12-03T06", "backup@2026-12-03T04"]);
		expect(tick.ran.map((r) => r.action)).toEqual(["dry-run", "would-run", "would-run"]);
		expect(tick.ran[0]?.message).toMatch(/Would pull the bank/);

		const rows = await lines();
		expect(rows.map((r) => [r.actorKind, r.actorId, r.action, r.recordId])).toEqual([
			["system", null, "dry-run", "pull@2026-12-03T09"],
			["system", null, "would-run", "job-health@2026-12-03T06"],
			["system", null, "would-run", "backup@2026-12-03T04"],
		]);
		expect(rows[0]?.at).toBe("2026-12-03T14:00:00.000Z");
		expect(JSON.parse(rows[0]?.after ?? "null")).toMatchObject({
			job: "pull",
			slot: "2026-12-03T09",
			mode: "dry-run",
			caughtUp: false,
			stub: true,
		});
		expect(JSON.parse(rows[1]?.after ?? "null")).toMatchObject({ caughtUp: true });
	});

	test("what ran is remembered: the same tick again, or one later in the hour, runs nothing", async () => {
		expect(await loadLastRuns(db())).toEqual({
			pull: "2026-12-03T09",
			"job-health": "2026-12-03T06",
			backup: "2026-12-03T04",
		});
		expect(jobs(await runDueJobs(db(), at("2026-12-03T14:00:00Z")))).toEqual([]);
		expect(jobs(await runDueJobs(db(), at("2026-12-03T14:40:00Z")))).toEqual([]);
		expect(await lines()).toHaveLength(3);
	});

	test("a missed 15:00 tick is caught up by the next one, marked as caught up", async () => {
		// The 20:00Z (15:00 local) tick never fired; the 21:00Z one is 16:00 local.
		const tick = await runDueJobs(db(), at("2026-12-03T21:00:00Z"));
		expect(jobs(tick)).toEqual(["pull@2026-12-03T15"]);
		expect(tick.ran[0]?.job.caughtUp).toBe(true);
		expect(jobs(await runDueJobs(db(), at("2026-12-03T22:00:00Z")))).toEqual([]);
		// The newest slot per job is what it last ran for, however many lines came before.
		expect((await loadLastRuns(db())).pull).toBe("2026-12-03T15");
	});
});

describe("claiming a slot", () => {
	test("two ticks at once run each job once: the second finds the slot taken", async () => {
		const [a, b] = await Promise.all([
			runDueJobs(db(), at("2026-12-04T08:00:00Z")), // 03:00 local, Friday
			runDueJobs(db(), at("2026-12-04T08:00:00Z")),
		]);
		const all = [...a.ran, ...b.ran].map((r) => `${r.job.job}@${r.job.slot}`).sort();
		expect(all).toEqual(["pull@2026-12-04T03"]);
		const rows = await lines();
		const ids = rows.map((r) => r.recordId);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toContain("pull@2026-12-04T03");
	});
});

describe("Settings drive the schedule and the mode", () => {
	test("defaults when no row exists; a row overrides one key at a time", async () => {
		const rows = await db().select().from(t.settings);
		expect(jobScheduleFrom(rows, "2026-12-03" as never)).toEqual({
			pullHours: [3, 9, 15, 21],
			jobHealthHour: 6,
			backupHour: 4,
		});
		await setSetting(JOB_SETTING_KEYS.pullHours, "[22, 7]", "2026-12-10");
		await setSetting(JOB_SETTING_KEYS.backupHour, "23", "2026-12-10");
		const after = await db().select().from(t.settings);
		expect(jobScheduleFrom(after, "2026-12-10" as never)).toEqual({
			pullHours: [7, 22],
			jobHealthHour: 6,
			backupHour: 23,
		});
		expect(jobScheduleFrom(after, "2026-12-09" as never).pullHours).toEqual([3, 9, 15, 21]);
	});

	test("the configured hours are the ones that run, in the household's zone", async () => {
		// 2026-12-10 12:00Z = 07:00 local: the 07:00 pull (dry-run), health 06 caught up; backup at 23 not yet.
		const tick = await runDueJobs(db(), at("2026-12-10T12:00:00Z"));
		expect(jobs(tick)).toEqual(["pull@2026-12-10T07", "job-health@2026-12-10T06"]);
		const late = await runDueJobs(db(), at("2026-12-11T04:00:00Z")); // 23:00 local on the 10th
		expect(jobs(late)).toEqual(["pull@2026-12-10T22", "backup@2026-12-10T23"]);
	});

	test("reconcile_mode off: no pulls, still the health check and backup; live is recorded as would-run", async () => {
		await setSetting("reconcile_mode", "off", "2027-01-05");
		const off = await runDueJobs(db(), at("2027-01-05T15:00:00Z")); // 10:00 local
		expect(off.mode).toBe("off");
		expect(jobs(off)).toEqual(["job-health@2027-01-05T06"]); // the backup is at 23 (the Setting above);
		await setSetting("reconcile_mode", "live", "2027-01-06");
		const live = await runDueJobs(db(), at("2027-01-06T15:00:00Z"));
		expect(live.mode).toBe("live");
		const pull = live.ran.find((r) => r.job.job === "pull");
		expect(pull?.action).toBe("would-run");
		expect(pull?.message).toMatch(/\(live\)/);
	});
});

describe("stubs touch nothing else", () => {
	test("no pull log, no reconcile run, no job-health change", async () => {
		expect(await db().select().from(t.pullLog)).toEqual(untouched.pulls);
		expect(await db().select().from(t.reconcileRuns)).toEqual(untouched.runs);
		expect(await db().select().from(t.jobHealth)).toEqual(untouched.health);
	});
});

describe("the scheduled handler", () => {
	test("is the default export's `scheduled`, and runs a tick at the trigger's scheduled time", async () => {
		await app.scheduled({ scheduledTime: Date.parse("2027-01-08T14:00:00Z") }, localBindings());
		const ids = (await lines()).map((r) => r.recordId);
		expect(ids).toContain("pull@2027-01-08T07");
		await app.scheduled({ scheduledTime: Date.parse("2027-01-08T14:00:00Z") }, localBindings());
		expect((await lines()).filter((r) => r.recordId === "pull@2027-01-08T07")).toHaveLength(1);
	});

	test("the app still answers fetch", async () => {
		expect((await call("/api/health")).status).toBe(200);
	});
});

describe("POST /api/dev/run-jobs (local only)", () => {
	const post = (as: "gomez" | "morticia" | "nobody", now: string | null, bindings = {}) =>
		call("/api/dev/run-jobs", { as, method: "POST", now, bindings });

	test("an Admin runs a tick at the X-Now moment and sees what ran", async () => {
		const res = await post("gomez", "2027-01-09T13:00:00Z"); // 08:00 local
		expect(res.status).toBe(200);
		const body = Tick.parse(await res.json());
		expect(body).toMatchObject({ date: "2027-01-09", hour: 8, timeZone: "America/New_York" });
		expect(body.ran.map((r) => `${r.job}@${r.slot}`)).toContain("pull@2027-01-09T07");
		const again = Tick.parse(await (await post("gomez", "2027-01-09T13:00:00Z")).json());
		expect(again.ran).toEqual([]);
	});

	test("a Member is refused, nobody signed in is 401", async () => {
		expect((await post("morticia", "2027-01-09T13:00:00Z")).status).toBe(403);
		expect((await post("nobody", "2027-01-09T13:00:00Z")).status).toBe(401);
	});

	test("where the override is not allowed it is a 404 for everyone, an Admin included, and nothing is written", async () => {
		const before = (await lines()).length;
		const res = await post("gomez", null, { NOW_OVERRIDE: undefined });
		expect(await refused(res)).toMatchObject({ status: 404, code: "not_found" });
		const other = await post("gomez", null, { NOW_OVERRIDE: "denied" });
		expect(other.status).toBe(404);
		expect((await lines()).length).toBe(before);
	});
});

describe("record shape", () => {
	test("every line is a system line keyed job@slot with a valid slot", async () => {
		const rows = await db()
			.select()
			.from(t.auditLog)
			.where(and(eq(t.auditLog.tableName, JOB_RECORD_TABLE)));
		expect(rows.length).toBeGreaterThan(5);
		for (const row of rows) {
			expect(row.recordId).toMatch(/^(pull|job-health|backup)@\d{4}-\d{2}-\d{2}T\d{2}$/);
			expect(row.actorKind).toBe("system");
			expect(["would-run", "dry-run"]).toContain(row.action);
		}
	});
});

// Last: these Settings rows would break every tick after them.
describe("a bad Setting", () => {
	test("a bad Setting fails loudly, and so does a household with nothing set yet", async () => {
		await setSetting(JOB_SETTING_KEYS.jobHealthHour, "late", "2027-02-01");
		await expect(runDueJobs(db(), at("2027-02-01T15:00:00Z"))).rejects.toThrow(
			/job_health_hour must be a whole hour/,
		);
		await setSetting("reconcile_mode", "sometimes", "2027-03-01");
		await expect(runDueJobs(db(), at("2027-03-01T15:00:00Z"))).rejects.toThrow(
			/must be live, dry-run or off/,
		);
		await expect(runDueJobs(db(), at("2020-01-01T15:00:00Z"))).rejects.toThrow(/time zone isn't set/);
	});
});
