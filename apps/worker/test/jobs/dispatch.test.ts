import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { parseIsoDate } from "@home-budget/core";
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
import type { DueJob, JobKind } from "@home-budget/core";
import { BackupError } from "../../src/backup/crypto.ts";
import { problemText } from "../../src/backup/errors.ts";
import { HealthError } from "../../src/jobs/health.ts";
import { PullError } from "../../src/pull/run.ts";
import { call, localBindings, refused, seedApi } from "../api/helpers.ts";
import { keepHealthFresh } from "./fresh-health.ts";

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
		expect(await loadLastRuns(db(), "2026-12-03T23")).toEqual({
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
		expect((await loadLastRuns(db(), "2026-12-03T23")).pull).toBe("2026-12-03T15");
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
		expect(jobScheduleFrom(rows, parseIsoDate("2026-12-03"))).toEqual({
			pullHours: [3, 9, 15, 21],
			jobHealthHour: 6,
			backupHour: 4,
		});
		await setSetting(JOB_SETTING_KEYS.pullHours, "[22, 7]", "2026-12-10");
		await setSetting(JOB_SETTING_KEYS.backupHour, "23", "2026-12-10");
		const after = await db().select().from(t.settings);
		expect(jobScheduleFrom(after, parseIsoDate("2026-12-10"))).toEqual({
			pullHours: [7, 22],
			jobHealthHour: 6,
			backupHour: 23,
		});
		expect(jobScheduleFrom(after, parseIsoDate("2026-12-09")).pullHours).toEqual([3, 9, 15, 21]);
	});

	test("a turned-off (blank) row is the default again, and nothing is reported as bad", async () => {
		const blank = (key: string, from: string) => ({
			key,
			effectiveFrom: from,
			value: "",
			label: key,
			notes: "",
		});
		const rows = [
			...(await db().select().from(t.settings)),
			blank(JOB_SETTING_KEYS.pullHours, "2026-12-11"),
			blank(JOB_SETTING_KEYS.jobHealthHour, "2026-12-11"),
			blank(JOB_SETTING_KEYS.backupHour, "2026-12-11"),
		];
		const bad: string[] = [];
		expect(jobScheduleFrom(rows, parseIsoDate("2026-12-10"), (k) => bad.push(k)).pullHours).toEqual([7, 22]);
		expect(jobScheduleFrom(rows, parseIsoDate("2026-12-11"), (k) => bad.push(k))).toEqual({
			pullHours: [3, 9, 15, 21],
			jobHealthHour: 6,
			backupHour: 4,
		});
		expect(bad).toEqual([]);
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
	beforeAll(() => keepHealthFresh({ backup: true }));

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
	// The route only accepts a moment near the real time, so the real clock is pinned to the day these tests use.
	const REAL = "2027-01-09T13:00:00Z";
	beforeAll(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date(REAL));
	});
	afterAll(() => {
		vi.useRealTimers();
	});

	const post = (as: "gomez" | "morticia" | "nobody", now: string | null, bindings = {}) =>
		call("/api/dev/run-jobs", { as, method: "POST", now, bindings });
	const plus = (hours: number, extraSeconds = 0): string =>
		new Date(Date.parse(REAL) + hours * 3_600_000 + extraSeconds * 1000).toISOString();

	test("an Admin runs a tick at the X-Now moment and sees what ran", async () => {
		const res = await post("gomez", REAL); // 08:00 local
		expect(res.status).toBe(200);
		const body = Tick.parse(await res.json());
		expect(body).toMatchObject({ date: "2027-01-09", hour: 8, timeZone: "America/New_York" });
		expect(body.ran.map((r) => `${r.job}@${r.slot}`)).toContain("pull@2027-01-09T07");
		const again = Tick.parse(await (await post("gomez", REAL)).json());
		expect(again.ran).toEqual([]);
	});

	test("a moment more than 6 hours from the real time is refused (400) and writes nothing; exactly 6 hours is fine", async () => {
		const before = (await lines()).length;
		for (const now of [plus(6, 1), plus(-6, -1), "2030-01-01T12:00:00Z"]) {
			expect(await refused(await post("gomez", now)), now).toMatchObject({
				status: 400,
				code: "invalid_now",
			});
		}
		expect((await lines()).length).toBe(before);
		expect((await post("gomez", plus(6))).status).toBe(200);
		expect((await post("gomez", plus(-6))).status).toBe(200);
	});

	test("a Member is refused, nobody signed in is 401", async () => {
		expect((await post("morticia", REAL)).status).toBe(403);
		expect((await post("nobody", REAL)).status).toBe(401);
	});

	test("where the override is not allowed it is a 404 for everyone, a Member and an Admin alike, and nothing is written", async () => {
		const before = (await lines()).length;
		for (const as of ["gomez", "morticia"] as const) {
			expect(await refused(await post(as, null, { NOW_OVERRIDE: undefined })), as).toMatchObject({
				status: 404,
				code: "not_found",
			});
			expect((await post(as, null, { NOW_OVERRIDE: "denied" })).status, as).toBe(404);
		}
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
			// One of: a claim, a failure (a retried job's failure also names the tick), or a config error.
			expect(
				[
					/^(pull|job-health|backup)@\d{4}-\d{2}-\d{2}T\d{2}$/,
					/^failed@(pull|job-health|backup)@\d{4}-\d{2}-\d{2}T\d{2}$/,
					/^failed@backup@\d{4}-\d{2}-\d{2}T\d{2}@\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
					/^config-error@[a-z_]+@\d{4}-\d{2}-\d{2}$/,
				].some((shape) => shape.test(row.recordId)),
				row.recordId,
			).toBe(true);
			expect(row.actorKind).toBe("system");
			expect(["would-run", "dry-run", "run", "failed", "config-error"]).toContain(row.action);
		}
	});
});

describe("a body that throws", () => {
	test("is recorded as failed, the rest of the tick still runs, and the slot is not retried", async () => {
		const throwing = (job: { job: string }): Promise<undefined> =>
			job.job === "pull" ? Promise.reject(new Error("bank said no")) : Promise.resolve(undefined);
		// 08:00 local on 2027-01-15: the 07:00 pull and the 06:00 health check are due.
		const tick = await runDueJobs(db(), at("2027-01-15T13:00:00Z"), throwing);
		expect(tick.ran.map((r) => [r.job.job, r.action])).toEqual([
			["pull", "failed"],
			["job-health", "would-run"],
		]);
		const rows = await lines();
		const failed = rows.filter((r) => r.action === "failed");
		expect(failed.map((r) => [r.recordId, r.actorKind])).toEqual([["failed@pull@2027-01-15T07", "system"]]);
		expect(JSON.parse(failed[0]?.after ?? "null")).toMatchObject({ job: "pull", error: "Error" });
		// The claim line stays (append-only): the slot is taken, so it isn't run again.
		expect(rows.some((r) => r.recordId === "pull@2027-01-15T07")).toBe(true);
		expect(jobs(await runDueJobs(db(), at("2027-01-15T13:30:00Z")))).toEqual([]);
		expect((await lines()).filter((r) => r.action === "failed")).toHaveLength(1);
	});

	test("only the error's class (and a short code) is kept, never its message, which could carry account details", async () => {
		class BankError extends Error {
			override readonly name = "BankError";
			readonly code = "login_required";
		}
		const secret = "the account on file was declined";
		const failing = (): Promise<undefined> => Promise.reject(new BankError(secret));
		const tick = await runDueJobs(db(), at("2027-01-16T13:00:00Z"), failing);
		expect(tick.ran.find((r) => r.action === "failed")?.message).toBe("BankError: login_required");
		const row = (await lines()).find((r) => r.recordId === "failed@pull@2027-01-16T07");
		expect(JSON.parse(row?.after ?? "null")).toMatchObject({ error: "BankError: login_required" });
		expect(row?.after).not.toContain("declined");
		// A name or code that isn't plain (it could hold text from the bank) is not kept, and a non-Error says nothing.
		const odd = Object.assign(new Error(secret), { name: "bad name: acct", code: "has spaces" });
		const oddTick = await runDueJobs(db(), at("2027-01-18T13:00:00Z"), () => Promise.reject(odd));
		expect(oddTick.ran.find((r) => r.action === "failed")?.message).toBe("Error");
		// eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the point: a body may throw a non-Error
		const thrown = (): Promise<undefined> => Promise.reject("just a string with an account in it");
		const other = await runDueJobs(db(), at("2027-01-17T13:00:00Z"), thrown);
		expect(other.ran.find((r) => r.action === "failed")?.message).toBe("unknown error");
		// None of those carries a `detail`: only our own plain-sentence errors do (below).
		for (const done of [tick, oddTick, other])
			expect(done.ran.every((r) => r.detail === undefined)).toBe(true);
	});

	test("our own plain-sentence errors (the pull's, the health check's, the backup's) also hand their sentence on, and nothing else does", async () => {
		const sentence = "The bank wants you to sign in again.";
		const pull = await runDueJobs(db(), at("2029-01-19T13:00:00Z"), () =>
			Promise.reject(new PullError("needs-relogin", sentence)),
		);
		expect(pull.ran.find((r) => r.action === "failed")).toMatchObject({
			message: "PullError: needs-relogin",
			detail: sentence,
		});
		const health = await runDueJobs(db(), at("2029-01-20T13:00:00Z"), () =>
			Promise.reject(
				new HealthError([{ code: "backup-late", message: "The last backup is over 25 hours old." }]),
			),
		);
		expect(health.ran.find((r) => r.action === "failed")?.detail).toBe(
			"The last backup is over 25 hours old.",
		);
		const backup = await runDueJobs(db(), at("2029-01-21T13:00:00Z"), () =>
			Promise.reject(new BackupError("key_missing")),
		);
		expect(backup.ran.find((r) => r.action === "failed")?.detail).toBe(problemText("key_missing"));
		// A long sentence is cut.
		const long = await runDueJobs(db(), at("2029-01-22T13:00:00Z"), () =>
			Promise.reject(new PullError("x", "w".repeat(1000))),
		);
		expect(long.ran.find((r) => r.action === "failed")?.detail?.length).toBe(400);
	});
});

describe("a real backup that fails is tried again on a later tick, inside its catch-up window", () => {
	const REAL: ReadonlySet<JobKind> = new Set<JobKind>(["backup"]);
	// The backup hour is 04:00 from here on (an earlier test moved it); these tests use days in 2028.
	beforeAll(() => setSetting(JOB_SETTING_KEYS.backupHour, "4", "2028-02-01"));
	/** A body that throws for `failing` jobs and says what it did for the rest. */
	const body =
		(failing: readonly string[], calls: string[] = []) =>
		(job: DueJob): Promise<string | undefined> => {
			calls.push(job.job);
			return failing.includes(job.job)
				? Promise.reject(new Error("boom"))
				: Promise.resolve(job.job === "backup" ? "Backup written (counts)." : undefined);
		};
	// New York is UTC-5 in March before the 14th: 14:00Z is 09:00 local, so the 04:00 backup slot is 5 hours old; 15:00Z is
	// 10:00 local, exactly 6 hours late (the last tick it can still run); 16:00Z is 11:00, too late.
	const backupLines = async (day: string) =>
		(await lines()).filter((r) => r.recordId.includes(`backup@${day}T04`));

	test("a failed backup does not claim its slot: the failure is recorded, the next hour's tick runs it, and that claims it", async () => {
		const first = await runDueJobs(db(), at("2028-03-01T14:00:00Z"), body(["backup"]), REAL);
		expect(first.ran.map((r) => [r.job.job, r.action])).toEqual([
			["pull", "would-run"],
			["job-health", "would-run"],
			["backup", "failed"],
		]);
		expect((await backupLines("2028-03-01")).map((r) => [r.recordId, r.action])).toEqual([
			["failed@backup@2028-03-01T04@2028-03-01T14:00:00.000Z", "failed"],
		]);

		const second = await runDueJobs(db(), at("2028-03-01T15:00:00Z"), body([]), REAL);
		expect(second.ran.map((r) => [r.job.job, r.action, r.message])).toEqual([
			["backup", "run", "Backup written (counts)."],
		]);
		expect(second.taken).toEqual([]); // it ran and claimed: nothing was "already taken"
		expect((await backupLines("2028-03-01")).map((r) => [r.recordId, r.action])).toEqual([
			["failed@backup@2028-03-01T04@2028-03-01T14:00:00.000Z", "failed"],
			["backup@2028-03-01T04", "run"],
		]);
		// The claim says what the body reported, and that it was a real run.
		const claim = (await backupLines("2028-03-01")).find((r) => r.recordId === "backup@2028-03-01T04");
		expect(JSON.parse(claim?.after ?? "null")).toMatchObject({
			job: "backup",
			stub: false,
			caughtUp: true,
			message: "Backup written (counts).",
		});

		// Done for the day: later ticks run nothing.
		const calls: string[] = [];
		await runDueJobs(db(), at("2028-03-01T15:30:00Z"), body([], calls), REAL);
		expect(calls).toEqual([]);
	});

	test("every failed try is recorded, once; the window ends 6 hours after the slot's hour, and a failure is not retried after it", async () => {
		await runDueJobs(db(), at("2028-03-02T14:00:00Z"), body(["backup"]), REAL);
		await runDueJobs(db(), at("2028-03-02T14:20:00Z"), body(["backup"]), REAL);
		await runDueJobs(db(), at("2028-03-02T14:20:00Z"), body(["backup"]), REAL); // the same moment twice: one line
		const last = await runDueJobs(db(), at("2028-03-02T15:00:00Z"), body(["backup"]), REAL);
		expect(last.ran.map((r) => [r.job.job, r.action])).toEqual([["backup", "failed"]]);
		const calls: string[] = [];
		await runDueJobs(db(), at("2028-03-02T16:00:00Z"), body(["backup"], calls), REAL);
		expect(calls).toEqual([]); // 11:00 local: 7 hours after the slot, out of the window
		const rows = await backupLines("2028-03-02");
		expect(rows.map((r) => r.recordId)).toEqual([
			"failed@backup@2028-03-02T04@2028-03-02T14:00:00.000Z",
			"failed@backup@2028-03-02T04@2028-03-02T14:20:00.000Z",
			"failed@backup@2028-03-02T04@2028-03-02T15:00:00.000Z",
		]);
		expect(rows.every((r) => r.action === "failed")).toBe(true);
		// The next day's slot is new and runs as usual.
		const next = await runDueJobs(db(), at("2028-03-03T14:00:00Z"), body([]), REAL);
		expect(next.ran.find((r) => r.job.job === "backup")?.action).toBe("run");
	});

	test("the failure line keeps only the error's class and code, like every other failure", async () => {
		class KeyError extends Error {
			override readonly name = "KeyError";
			readonly code = "key_missing";
		}
		const result = await runDueJobs(
			db(),
			at("2028-03-04T14:00:00Z"),
			() => Promise.reject(new KeyError("the key hunter2 is wrong")),
			REAL,
		);
		expect(result.ran.find((r) => r.job.job === "backup")?.message).toBe("KeyError: key_missing");
		const rows = JSON.stringify(await backupLines("2028-03-04"));
		expect(rows).toContain("KeyError: key_missing");
		expect(rows).not.toContain("hunter2");
	});

	test("nothing is claimed while the body runs, so a tick that dies mid-run leaves the slot free", async () => {
		let during: string[] = [];
		await runDueJobs(
			db(),
			at("2028-03-05T14:00:00Z"),
			async (job) => {
				if (job.job === "backup") during = (await backupLines("2028-03-05")).map((r) => r.recordId);
				return undefined;
			},
			REAL,
		);
		expect(during).toEqual([]);
		expect((await backupLines("2028-03-05")).map((r) => r.recordId)).toEqual(["backup@2028-03-05T04"]);
	});

	test("two ticks at once may both run the (idempotent) body, but the day is claimed once", async () => {
		const calls: string[] = [];
		const results = await Promise.all([
			runDueJobs(db(), at("2028-03-08T13:00:00Z"), body([], calls), REAL), // 08:00 local (EST until the 14th)
			runDueJobs(db(), at("2028-03-08T13:00:00Z"), body([], calls), REAL),
		]);
		expect(results.flatMap((r) => r.ran).filter((r) => r.job.job === "backup").length).toBeGreaterThanOrEqual(
			1,
		);
		expect((await backupLines("2028-03-08")).map((r) => r.recordId)).toEqual(["backup@2028-03-08T04"]);
	});

	test("the other jobs keep claiming first: a failed pull is not retried, even when the backup is real", async () => {
		const first = await runDueJobs(db(), at("2028-03-09T14:00:00Z"), body(["pull", "backup"]), REAL);
		expect(first.ran.map((r) => [r.job.job, r.action])).toEqual([
			["pull", "failed"],
			["job-health", "would-run"],
			["backup", "failed"],
		]);
		const calls: string[] = [];
		const again = await runDueJobs(db(), at("2028-03-09T14:30:00Z"), body([], calls), REAL);
		expect(again.ran.map((r) => r.job.job)).toEqual(["backup"]); // the pull's slot is taken (claim line + failure)
		expect(calls).toEqual(["backup"]);
	});

	test("only the backup is retried, even when the pull is real too: a real pull still claims first", async () => {
		const both: ReadonlySet<JobKind> = new Set<JobKind>(["pull", "backup"]);
		await runDueJobs(db(), at("2028-03-06T14:00:00Z"), body(["pull", "backup"]), both);
		const calls: string[] = [];
		const again = await runDueJobs(db(), at("2028-03-06T14:30:00Z"), body([], calls), both);
		expect(calls).toEqual(["backup"]); // the pull's slot stays taken; the backup's is free
		expect(again.ran.map((r) => [r.job.job, r.action])).toEqual([["backup", "run"]]);
	});

	test("a stub backup (not real) is claimed first and never retried, as before", async () => {
		const first = await runDueJobs(db(), at("2028-03-10T14:00:00Z"), body(["backup"]));
		expect(first.ran.find((r) => r.job.job === "backup")?.action).toBe("failed");
		const calls: string[] = [];
		await runDueJobs(db(), at("2028-03-10T15:00:00Z"), body([], calls));
		expect(calls).toEqual([]);
	});
});

describe("a slot recorded in the future", () => {
	test("is ignored, so a far-future tick can't switch a job off until then", async () => {
		await runDueJobs(db(), at("2027-06-01T14:00:00Z")); // plants pull@2027-06-01T07 and the rest
		expect((await lines()).some((r) => r.recordId === "pull@2027-06-01T07")).toBe(true);
		expect(await loadLastRuns(db(), "2027-01-20T10")).not.toHaveProperty("pull", "2027-06-01T07");
		const tick = await runDueJobs(db(), at("2027-01-20T13:00:00Z")); // 08:00 local
		expect(jobs(tick)).toContain("pull@2027-01-20T07");
		expect(await loadLastRuns(db(), "2027-01-20T10")).toMatchObject({ pull: "2027-01-20T07" });
		// ...and it counts again once its own moment comes.
		expect((await loadLastRuns(db(), "2027-06-01T10")).pull).toBe("2027-06-01T07");
	});
});

// Last: these Settings rows would break every tick after them (the keys' fallbacks apply, but the ticks above
// expect the values they set).
describe("a bad Setting", () => {
	const configLines = async () => (await lines()).filter((r) => r.action === "config-error");

	test("a bad job_pull_hours falls back to the default hours; the backup and the health check still run", async () => {
		await setSetting(JOB_SETTING_KEYS.pullHours, "[9,9]", "2027-02-01");
		await setSetting(JOB_SETTING_KEYS.backupHour, "9", "2027-02-01");
		const tick = await runDueJobs(db(), at("2027-02-01T15:00:00Z")); // 10:00 local
		expect(tick.configErrors).toEqual(["job_pull_hours"]);
		expect(tick.newConfigErrors).toEqual(["job_pull_hours"]);
		expect(jobs(tick)).toEqual(["pull@2027-02-01T09", "job-health@2027-02-01T06", "backup@2027-02-01T09"]);
		const [line] = await configLines();
		expect([line?.recordId, line?.action, line?.actorKind]).toEqual([
			"config-error@job_pull_hours@2027-02-01",
			"config-error",
			"system",
		]);
		expect(line?.after).not.toContain("[9,9]"); // the key is named, never the value
		expect(JSON.parse(line?.after ?? "null")).toEqual({ key: "job_pull_hours", fallback: "default" });
	});

	test("one config error line a day per key, however many ticks", async () => {
		const again = await runDueJobs(db(), at("2027-02-01T15:30:00Z"));
		await runDueJobs(db(), at("2027-02-01T16:00:00Z"));
		expect(await configLines()).toHaveLength(1);
		// Still bad, but already recorded today: it is not new, so nothing is announced again.
		expect(again.configErrors).toEqual(["job_pull_hours"]);
		expect(again.newConfigErrors).toEqual([]);
		await runDueJobs(db(), at("2027-02-02T15:00:00Z"));
		expect((await configLines()).map((r) => r.recordId)).toEqual([
			"config-error@job_pull_hours@2027-02-01",
			"config-error@job_pull_hours@2027-02-02",
		]);
	});

	test("a bad job_health_hour only costs the health check its own hour (the default applies)", async () => {
		await setSetting(JOB_SETTING_KEYS.jobHealthHour, "late", "2027-04-01");
		const tick = await runDueJobs(db(), at("2027-04-01T15:00:00Z")); // 11:00 local
		// (job_pull_hours is still the bad row from the first test.)
		expect([...tick.configErrors].sort()).toEqual(["job_health_hour", "job_pull_hours"]);
		expect(jobs(tick)).toEqual(["pull@2027-04-01T09", "job-health@2027-04-01T06", "backup@2027-04-01T09"]);
	});

	test("a bad reconcile_mode means no pulls, while the health check and the backup still run", async () => {
		await setSetting("reconcile_mode", "sometimes", "2027-03-01");
		const tick = await runDueJobs(db(), at("2027-03-01T15:00:00Z")); // 10:00 local
		expect(tick.mode).toBe("off");
		expect([...tick.configErrors].sort()).toEqual(["job_pull_hours", "reconcile_mode"]);
		expect(jobs(tick)).toEqual(["job-health@2027-03-01T06", "backup@2027-03-01T09"]);
		const row = (await configLines()).find((r) => r.recordId === "config-error@reconcile_mode@2027-03-01");
		expect(JSON.parse(row?.after ?? "null")).toEqual({ key: "reconcile_mode", fallback: "off" });
		expect(row?.after).not.toContain("sometimes");
	});

	test("a sales tax rate the checks can't read is said once a day, by key only, and costs no job anything", async () => {
		await setSetting("sales_tax_rate_bp", "seven percent", "2027-05-01");
		const tick = await runDueJobs(db(), at("2027-05-01T15:00:00Z")); // 10:00 local
		expect(tick.configErrors).toContain("sales_tax_rate_bp");
		expect(tick.newConfigErrors).toContain("sales_tax_rate_bp");
		expect(jobs(tick)).toEqual(["job-health@2027-05-01T06", "backup@2027-05-01T09"]);
		const row = (await configLines()).find((r) => r.recordId === "config-error@sales_tax_rate_bp@2027-05-01");
		expect(JSON.parse(row?.after ?? "null")).toEqual({ key: "sales_tax_rate_bp", fallback: "default" });
		expect(row?.after).not.toContain("seven");
		const again = await runDueJobs(db(), at("2027-05-01T16:00:00Z"));
		expect(again.newConfigErrors).toEqual([]);
	});

	test("a household with no time zone in force still throws: nothing can be scheduled without one", async () => {
		await expect(runDueJobs(db(), at("2020-01-01T15:00:00Z"))).rejects.toThrow(/time zone isn't set/);
	});
});
