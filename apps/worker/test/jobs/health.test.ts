import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { liveBodies } from "../../src/jobs/bodies.ts";
import { runDueJobs } from "../../src/jobs/dispatch.ts";
import {
	HealthError,
	healthProblems,
	loadHealthFacts,
	runHealthCheck,
	type HealthFacts,
} from "../../src/jobs/health.ts";
import { keepHealthFresh } from "./fresh-health.ts";
import { localBindings, seedApi } from "../api/helpers.ts";

seedApi();

const NOW = new Date("2027-03-10T12:00:00Z");
const hoursAgo = (h: number): string => new Date(NOW.getTime() - h * 3_600_000).toISOString();

function facts(over: Partial<HealthFacts> = {}): HealthFacts {
	return {
		mode: "live",
		now: NOW,
		today: parseIsoDate("2027-03-10"),
		pull: {
			lastGoodPullAt: hoursAgo(2),
			lastGoodLiveRunAt: hoursAgo(2),
			lastError: null,
			lastErrorAt: null,
			needsRelogin: false,
		},
		checkingBankUpdatedOn: parseIsoDate("2027-03-10"),
		backup: { lastGoodAt: hoursAgo(8), lastFailedAt: undefined, firstJobLineAt: hoursAgo(500) },
		...over,
	};
}
const codes = (f: HealthFacts): string[] => healthProblems(f).map((p) => p.code);
const pullRow = (over: Partial<NonNullable<HealthFacts["pull"]>>): NonNullable<HealthFacts["pull"]> => ({
	lastGoodPullAt: hoursAgo(2),
	lastGoodLiveRunAt: hoursAgo(2),
	lastError: null,
	lastErrorAt: null,
	needsRelogin: false,
	...over,
});

describe("healthProblems", () => {
	test("a fresh live pull and a recent backup: nothing is wrong", () => {
		expect(codes(facts())).toEqual([]);
	});

	test("live: a good run older than 26 hours is late, older than 36 is stale", () => {
		expect(codes(facts({ pull: pullRow({ lastGoodLiveRunAt: hoursAgo(27) }) }))).toEqual(["pull-late"]);
		expect(codes(facts({ pull: pullRow({ lastGoodLiveRunAt: hoursAgo(26) }) }))).toEqual([]);
		expect(codes(facts({ pull: pullRow({ lastGoodLiveRunAt: hoursAgo(37) }) }))).toEqual(["pull-stale"]);
		expect(codes(facts({ pull: pullRow({ lastGoodLiveRunAt: hoursAgo(36) }) }))).toEqual(["pull-late"]);
	});

	test("live with no pull at all is stale; dry-run with none raises nothing", () => {
		expect(codes(facts({ pull: undefined }))).toEqual(["pull-stale"]);
		expect(codes(facts({ pull: undefined, mode: "dry-run" }))).toEqual([]);
	});

	test("live: the bank's own day being old is stale even when the pull is fresh", () => {
		expect(codes(facts({ checkingBankUpdatedOn: parseIsoDate("2027-03-05") }))).toEqual(["pull-stale"]);
	});

	test("dry-run: the last good pull is held to 26 hours; live runs don't count", () => {
		const dry = (h: number) =>
			facts({ mode: "dry-run", pull: pullRow({ lastGoodPullAt: hoursAgo(h), lastGoodLiveRunAt: null }) });
		expect(codes(dry(3))).toEqual([]);
		expect(codes(dry(26))).toEqual([]);
		expect(codes(dry(27))).toEqual(["pull-late"]);
	});

	test("a login the bank wants again comes first", () => {
		const f = facts({ pull: pullRow({ needsRelogin: true, lastError: "x", lastErrorAt: hoursAgo(1) }) });
		expect(codes(f)).toEqual(["needs-relogin"]);
	});

	test("a failure newer than the last good pull is a problem; a note on a good pull is not", () => {
		const good = hoursAgo(13);
		expect(
			codes(facts({ pull: pullRow({ lastGoodPullAt: good, lastErrorAt: hoursAgo(1), lastError: "x" }) })),
		).toEqual(["pull-failed"]);
		expect(
			codes(
				facts({
					pull: pullRow({
						lastGoodPullAt: good,
						lastGoodLiveRunAt: good,
						lastErrorAt: good,
						lastError: "note",
					}),
				}),
			),
		).toEqual([]);
		expect(
			codes(
				facts({ pull: pullRow({ lastGoodPullAt: hoursAgo(1), lastErrorAt: hoursAgo(5), lastError: "old" }) }),
			),
		).toEqual([]);
		expect(
			codes(
				facts({
					mode: "dry-run",
					pull: pullRow({
						lastGoodPullAt: null,
						lastGoodLiveRunAt: null,
						lastErrorAt: hoursAgo(1),
						lastError: "x",
					}),
				}),
			),
		).toEqual(["pull-failed"]);
	});

	test("mode off skips the bank checks but never the backup", () => {
		const f = facts({
			mode: "off",
			pull: pullRow({
				needsRelogin: true,
				lastErrorAt: hoursAgo(1),
				lastError: "x",
				lastGoodLiveRunAt: hoursAgo(90),
			}),
			backup: { lastGoodAt: hoursAgo(40), lastFailedAt: undefined, firstJobLineAt: hoursAgo(500) },
		});
		expect(codes(f)).toEqual(["backup-late"]);
	});

	test("backup: failed after the last good one, late, or never worked on an old install", () => {
		const base = { firstJobLineAt: hoursAgo(500) };
		expect(
			codes(facts({ backup: { ...base, lastGoodAt: hoursAgo(30), lastFailedAt: hoursAgo(2) } })),
		).toEqual(["backup-failed"]);
		expect(codes(facts({ backup: { ...base, lastGoodAt: undefined, lastFailedAt: hoursAgo(2) } }))).toEqual([
			"backup-failed",
		]);
		// Recorded at the same moment, the backup that worked wins (a failure is only newer when it is strictly later).
		expect(codes(facts({ backup: { ...base, lastGoodAt: hoursAgo(3), lastFailedAt: hoursAgo(3) } }))).toEqual(
			[],
		);
		// A retry that worked after the failure clears it.
		expect(codes(facts({ backup: { ...base, lastGoodAt: hoursAgo(1), lastFailedAt: hoursAgo(3) } }))).toEqual(
			[],
		);
		expect(codes(facts({ backup: { ...base, lastGoodAt: hoursAgo(26), lastFailedAt: undefined } }))).toEqual([
			"backup-late",
		]);
		expect(codes(facts({ backup: { ...base, lastGoodAt: hoursAgo(25), lastFailedAt: undefined } }))).toEqual(
			[],
		);
		expect(codes(facts({ backup: { ...base, lastGoodAt: undefined, lastFailedAt: undefined } }))).toEqual([
			"backup-missing",
		]);
		// A young install hasn't had its first night yet.
		expect(
			codes(
				facts({ backup: { lastGoodAt: undefined, lastFailedAt: undefined, firstJobLineAt: hoursAgo(26) } }),
			),
		).toEqual([]);
		expect(
			codes(facts({ backup: { lastGoodAt: undefined, lastFailedAt: undefined, firstJobLineAt: undefined } })),
		).toEqual([]);
	});

	test("moments are compared as moments, not as text: with and without fractional seconds", () => {
		const base = { firstJobLineAt: hoursAgo(500) };
		const good = "2027-03-10T09:00:00Z";
		// As text "…09:00:00.500Z" sorts BEFORE "…09:00:00Z", but it is half a second later: the failure is newer.
		expect(
			codes(facts({ backup: { ...base, lastGoodAt: good, lastFailedAt: "2027-03-10T09:00:00.500Z" } })),
		).toEqual(["backup-failed"]);
		expect(
			codes(facts({ backup: { ...base, lastGoodAt: "2027-03-10T09:00:00.500Z", lastFailedAt: good } })),
		).toEqual([]);
	});

	test("a moment that can't be read is a problem, never a pass", () => {
		const base = { firstJobLineAt: hoursAgo(500) };
		expect(codes(facts({ backup: { ...base, lastGoodAt: "garbage", lastFailedAt: undefined } }))).toEqual([
			"backup-late",
		]);
		expect(codes(facts({ backup: { ...base, lastGoodAt: hoursAgo(1), lastFailedAt: "garbage" } }))).toEqual([
			"backup-failed",
		]);
		expect(codes(facts({ pull: pullRow({ lastGoodLiveRunAt: "garbage" }) }))).toEqual(["pull-stale"]);
		expect(codes(facts({ mode: "dry-run", pull: pullRow({ lastGoodPullAt: "garbage" }) }))).toEqual([
			"pull-late",
		]);
	});

	test("a failed pull is only raised once no pull has worked for over 12 hours (one missed slot is not raised again)", () => {
		const failed = (goodHoursAgo: number) =>
			facts({
				pull: pullRow({
					lastGoodPullAt: hoursAgo(goodHoursAgo),
					lastGoodLiveRunAt: hoursAgo(goodHoursAgo),
					lastError: "x",
					lastErrorAt: hoursAgo(1),
				}),
			});
		expect(codes(failed(12))).toEqual([]);
		expect(codes(failed(13))).toEqual(["pull-failed"]);
	});

	test("the 3 AM pull failing alone does not raise health at 6 AM, but two in a row do (3 PM good, then 9 PM and 3 AM failed)", () => {
		// 9 PM good, 3 AM failed: at 6 AM the last good pull is 9 hours old.
		const oneMissed = facts({
			pull: pullRow({
				lastGoodPullAt: hoursAgo(9),
				lastGoodLiveRunAt: hoursAgo(9),
				lastError: "x",
				lastErrorAt: hoursAgo(3),
			}),
		});
		expect(codes(oneMissed)).toEqual([]);
		// 3 PM good, 9 PM and 3 AM failed: at 6 AM the last good pull is 15 hours old.
		const twoMissed = facts({
			pull: pullRow({
				lastGoodPullAt: hoursAgo(15),
				lastGoodLiveRunAt: hoursAgo(15),
				lastError: "x",
				lastErrorAt: hoursAgo(3),
			}),
		});
		expect(codes(twoMissed)).toEqual(["pull-failed"]);
	});

	test("the messages are exactly our own sentences", () => {
		const f = facts({
			pull: pullRow({
				needsRelogin: true,
				lastGoodLiveRunAt: hoursAgo(90),
				lastError: "x",
				lastErrorAt: hoursAgo(1),
				lastGoodPullAt: hoursAgo(90),
			}),
			backup: { lastGoodAt: hoursAgo(40), lastFailedAt: undefined, firstJobLineAt: undefined },
		});
		expect(healthProblems(f).map((p) => p.message)).toEqual([
			"The bank connection needs a new login in SimpleFIN Bridge.",
			"The newest bank pull failed.",
			"No live bank pull has worked in over 36 hours (or the bank's own data is old): the numbers may be out of date.",
			"The last nightly backup that worked is over 25 hours old.",
		]);
	});
});

describe("runHealthCheck against the database", () => {
	beforeAll(() => keepHealthFresh());
	const db = () => createDb(env.DB);
	const system = (recordId: string, at: string, action = "run") =>
		db()
			.insert(t.auditLog)
			.values({ at, actorKind: "system", action, tableName: "scheduled_job", recordId, after: "{}" });

	test("a young install in dry-run with nothing yet is fine", async () => {
		expect(await runHealthCheck(db(), NOW)).toBe(
			"Job health is fine: dry-run pulls are fresh, backup is current.",
		);
	});

	test("a backup claimed by a stub is not a backup: only the real body's run counts", async () => {
		await system("backup@2027-03-08T04", hoursAgo(56), "would-run");
		expect((await loadHealthFacts(db(), NOW)).backup).toMatchObject({ lastGoodAt: undefined });
		const error = await runHealthCheck(db(), NOW).catch((e: unknown) => e);
		expect(error).toMatchObject({ code: "backup-missing" });
		await system("backup@2027-03-09T04", hoursAgo(32));
		expect((await loadHealthFacts(db(), NOW)).backup.lastGoodAt).toBe(hoursAgo(32));
	});

	test("the newest line is the newest moment, with or without fractional seconds", async () => {
		// Two backup lines a moment apart: as text "…:00Z" sorts after "…:00.500Z", but the second one is later.
		await system("backup@2027-03-09T05", "2027-03-09T10:00:00.500Z");
		await system("backup@2027-03-09T06", "2027-03-09T10:00:00Z");
		const { backup } = await loadHealthFacts(db(), NOW);
		expect(backup.lastGoodAt).toBe("2027-03-09T10:00:00.500Z");
	});

	test("a failed backup throws a HealthError with its code, and the message holds only our words", async () => {
		await system(`failed@backup@2027-03-10T04@${hoursAgo(8)}`, hoursAgo(8), "failed");
		const error = await runHealthCheck(db(), NOW).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(HealthError);
		expect(error).toMatchObject({ code: "backup-failed", name: "HealthError" });
		expect(error instanceof HealthError ? error.message : "").toBe(
			"The newest nightly backup failed and none has worked since.",
		);
	});

	test("the job-health body is real in the live bodies: it fails the run and logs the sentence", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const bodies = liveBodies(localBindings(), db());
		expect(bodies.real.has("job-health")).toBe(true);
		// 2027-03-10 12:00Z is 07:00 in New York: the health hour (06) has passed, its slot is due.
		const result = await runDueJobs(db(), NOW, bodies.run, bodies.real);
		const health = result.ran.find((r) => r.job.job === "job-health");
		expect(health).toMatchObject({ action: "failed", message: "HealthError: backup-failed" });
		expect(spy.mock.calls.flat().join(" ")).toContain("Job health: The newest nightly backup failed");
		spy.mockRestore();
	});
});
