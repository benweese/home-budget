import { describe, expect, it } from "vitest";
import {
	addDays,
	CATCH_UP_HOURS,
	DEFAULT_JOB_SCHEDULE,
	dueJobs,
	JOB_KINDS,
	jobScheduleProblems,
	MAX_PULLS_PER_DAY,
	momentInZone,
	parseHour,
	parsePullHours,
	slotKey,
	parseIsoDate,
	type DueJob,
	type JobSchedule,
	type LastRuns,
	type ReconcileMode,
} from "../src/index.ts";

const HOUR = 3_600_000;
const NY = "America/New_York";

interface Ran {
	readonly at: string; // the household's local moment of the tick, "2026-03-08 03:00"
	readonly job: DueJob;
}

interface Run {
	readonly start: string; // an ISO instant
	readonly ticks: number; // hourly ticks
	readonly zone: string;
	readonly schedule?: JobSchedule;
	readonly mode?: ReconcileMode;
	/** Tick numbers (0-based) that never fire. */
	readonly missed?: readonly number[];
	/** Tick numbers that fire twice in the same hour (a retry 10 minutes later). */
	readonly doubled?: readonly number[];
	/** Minutes past the hour the ticks land. */
	readonly minute?: number;
}

/** Fires the dispatcher on a run of hourly ticks and records each job the way the Worker will (its slot). */
function simulate(run: Run): Ran[] {
	const ran: Ran[] = [];
	// A household already running: yesterday's slots are done, so a start at midnight replays nothing.
	const first = Date.parse(run.start) + (run.minute ?? 0) * 60_000;
	const sched = run.schedule ?? DEFAULT_JOB_SCHEDULE;
	const yesterday = addDays(momentInZone(new Date(first), run.zone).date, -1);
	let lastRuns: LastRuns = {
		pull: slotKey(yesterday, Math.max(...sched.pullHours)),
		"job-health": slotKey(yesterday, sched.jobHealthHour),
		backup: slotKey(yesterday, sched.backupHour),
	};
	const fire = (instant: number): void => {
		const now = new Date(instant);
		const result = dueJobs({
			now,
			timeZone: run.zone,
			schedule: run.schedule ?? DEFAULT_JOB_SCHEDULE,
			mode: run.mode ?? "live",
			lastRuns,
		});
		const m = momentInZone(now, run.zone);
		for (const job of result.jobs) {
			ran.push({
				at: `${m.date} ${String(m.hour).padStart(2, "0")}:${String(m.minute).padStart(2, "0")}`,
				job,
			});
			lastRuns = { ...lastRuns, [job.job]: job.slot };
		}
	};
	for (let i = 0; i < run.ticks; i++) {
		if (run.missed?.includes(i)) continue;
		fire(first + i * HOUR);
		if (run.doubled?.includes(i)) fire(first + i * HOUR + 10 * 60_000);
	}
	return ran;
}

const slots = (ran: readonly Ran[], job: DueJob["job"]): string[] =>
	ran.filter((r) => r.job.job === job).map((r) => r.job.slot);
const dayOf = (slot: string): string => slot.slice(0, 10);

describe("a plain day (no clock change)", () => {
	// Midnight 2026-12-03 in New York is 05:00Z.
	const ran = simulate({ start: "2026-12-03T05:00:00Z", ticks: 24, zone: NY });

	it("runs the four pulls, the backup and the job-health check once each, on time", () => {
		expect(slots(ran, "pull")).toEqual(["2026-12-03T03", "2026-12-03T09", "2026-12-03T15", "2026-12-03T21"]);
		expect(slots(ran, "backup")).toEqual(["2026-12-03T04"]);
		expect(slots(ran, "job-health")).toEqual(["2026-12-03T06"]);
		expect(ran.every((r) => !r.job.caughtUp)).toBe(true);
		expect(ran.map((r) => r.at)).toEqual([
			"2026-12-03 03:00",
			"2026-12-03 04:00",
			"2026-12-03 06:00",
			"2026-12-03 09:00",
			"2026-12-03 15:00",
			"2026-12-03 21:00",
		]);
	});

	it("returns the date and hour of the tick and orders jobs pull, job-health, backup", () => {
		const schedule: JobSchedule = { pullHours: [5], jobHealthHour: 5, backupHour: 5 };
		const at = dueJobs({
			now: new Date("2026-12-03T10:00:00Z"),
			timeZone: NY,
			schedule,
			mode: "live",
			lastRuns: {},
		});
		expect(at.date).toBe("2026-12-03");
		expect(at.hour).toBe(5);
		expect(at.jobs.map((j) => j.job)).toEqual(["pull", "job-health", "backup"]);
		expect(JOB_KINDS).toEqual(["pull", "job-health", "backup"]);
	});

	it("is quiet in an hour with nothing scheduled", () => {
		const idle = dueJobs({
			now: new Date("2026-12-03T17:00:00Z"), // 12:00 local
			timeZone: NY,
			schedule: DEFAULT_JOB_SCHEDULE,
			mode: "live",
			lastRuns: { pull: "2026-12-03T09", backup: "2026-12-03T04", "job-health": "2026-12-03T06" },
		});
		expect(idle.jobs).toEqual([]);
	});

	it("runs on a first-ever tick (nothing has run) at the latest slot only", () => {
		const first = dueJobs({
			now: new Date("2026-12-03T20:00:00Z"), // 15:00 local
			timeZone: NY,
			schedule: DEFAULT_JOB_SCHEDULE,
			mode: "live",
			lastRuns: {},
		});
		// The 15:00 pull is on time; the earlier slots are not replayed; the backup (04) and health (06) are past the window.
		expect(first.jobs.map((j) => [j.job, j.slot, j.caughtUp])).toEqual([["pull", "2026-12-03T15", false]]);
	});
});

describe("spring forward (America/New_York, 2026-03-08: 02:00 does not exist)", () => {
	// Midnight local 2026-03-08 = 05:00Z; 24 hourly ticks cover 23 local hours; run 48 to cover the next day too.
	const start = "2026-03-08T05:00:00Z";

	it("the default schedule is unaffected: the 03:00 pull runs at 03:00, once", () => {
		const ran = simulate({ start, ticks: 24, zone: NY });
		expect(slots(ran, "pull").filter((s) => dayOf(s) === "2026-03-08")).toEqual([
			"2026-03-08T03",
			"2026-03-08T09",
			"2026-03-08T15",
			"2026-03-08T21",
		]);
		expect(ran.find((r) => r.job.slot === "2026-03-08T03")?.job.caughtUp).toBe(false);
	});

	it("a pull scheduled in the skipped hour runs once, at the first hour after", () => {
		const schedule: JobSchedule = { pullHours: [2, 9, 15, 21], jobHealthHour: 6, backupHour: 4 };
		const ran = simulate({ start, ticks: 30, zone: NY, schedule });
		const two = ran.filter((r) => r.job.slot === "2026-03-08T02");
		expect(two.map((r) => [r.at, r.job.caughtUp])).toEqual([["2026-03-08 03:00", true]]);
		expect(slots(ran, "pull").filter((s) => dayOf(s) === "2026-03-08")).toHaveLength(4);
	});

	it("a daily job in the skipped hour also runs once, at 03:00", () => {
		const schedule: JobSchedule = { pullHours: [9], jobHealthHour: 6, backupHour: 2 };
		const ran = simulate({ start, ticks: 30, zone: NY, schedule });
		expect(
			ran
				.filter((r) => r.job.job === "backup" && dayOf(r.job.slot) === "2026-03-08")
				.map((r) => [r.job.slot, r.at]),
		).toEqual([["2026-03-08T02", "2026-03-08 03:00"]]);
	});

	it("when the hour after is also a slot, the skipped slot is dropped (never two pulls in one hour)", () => {
		const schedule: JobSchedule = { pullHours: [2, 3, 15, 21], jobHealthHour: 6, backupHour: 4 };
		const ran = simulate({ start, ticks: 30, zone: NY, schedule });
		expect(slots(ran, "pull").filter((s) => dayOf(s) === "2026-03-08")).toEqual([
			"2026-03-08T03",
			"2026-03-08T15",
			"2026-03-08T21",
		]);
	});
});

describe("fall back (America/New_York, 2026-11-01: 01:00 happens twice)", () => {
	// Midnight local 2026-11-01 = 04:00Z (still EDT). 26 ticks cover the 25-hour day.
	const start = "2026-11-01T04:00:00Z";

	it("a pull in the repeated hour runs once, not twice", () => {
		const schedule: JobSchedule = { pullHours: [1, 9, 15, 21], jobHealthHour: 6, backupHour: 4 };
		const ran = simulate({ start, ticks: 26, zone: NY, schedule });
		expect(ran.filter((r) => r.job.slot === "2026-11-01T01").map((r) => r.at)).toEqual(["2026-11-01 01:00"]);
		expect(slots(ran, "pull").filter((s) => dayOf(s) === "2026-11-01")).toHaveLength(4);
	});

	it("sees the same local hour twice, and the second pass finds nothing due", () => {
		const schedule: JobSchedule = { pullHours: [1], jobHealthHour: 6, backupHour: 4 };
		const firstPass = new Date("2026-11-01T05:00:00Z"); // 01:00 EDT
		const secondPass = new Date("2026-11-01T06:00:00Z"); // 01:00 EST
		expect(momentInZone(firstPass, NY)).toEqual(momentInZone(secondPass, NY));
		const a = dueJobs({ now: firstPass, timeZone: NY, schedule, mode: "live", lastRuns: {} });
		expect(a.jobs.map((j) => j.slot)).toEqual(["2026-11-01T01"]);
		const b = dueJobs({
			now: secondPass,
			timeZone: NY,
			schedule,
			mode: "live",
			lastRuns: { pull: "2026-11-01T01" },
		});
		expect(b.jobs).toEqual([]);
	});

	it("the default schedule gives each job one run on the long day", () => {
		const ran = simulate({ start, ticks: 26, zone: NY });
		expect(slots(ran, "pull").filter((s) => dayOf(s) === "2026-11-01")).toHaveLength(4);
		expect(slots(ran, "backup")).toEqual(["2026-11-01T04"]);
		expect(slots(ran, "job-health")).toEqual(["2026-11-01T06"]);
	});
});

describe("other zones", () => {
	it("a half-hour zone (ticks land at :30 local) runs everything once", () => {
		const ran = simulate({ start: "2026-12-02T18:00:00Z", ticks: 48, zone: "Asia/Kolkata" });
		const day = (d: string) => slots(ran, "pull").filter((s) => dayOf(s) === d);
		expect(day("2026-12-03")).toEqual(["2026-12-03T03", "2026-12-03T09", "2026-12-03T15", "2026-12-03T21"]);
		expect(slots(ran, "backup").filter((s) => dayOf(s) === "2026-12-03")).toEqual(["2026-12-03T04"]);
		expect(ran.find((r) => r.job.slot === "2026-12-03T03")?.at).toBe("2026-12-03 03:30");
	});

	it("a zone with a half-hour clock change (Lord Howe, 30 minutes) still runs each slot once, spring and fall", () => {
		const schedule: JobSchedule = { pullHours: [1, 2, 9, 15], jobHealthHour: 6, backupHour: 4 };
		const spring = simulate({
			start: "2026-10-03T12:00:00Z",
			ticks: 48,
			zone: "Australia/Lord_Howe",
			schedule,
		});
		const fall = simulate({
			start: "2026-04-04T12:00:00Z",
			ticks: 48,
			zone: "Australia/Lord_Howe",
			schedule,
		});
		for (const ran of [spring, fall]) {
			const pulls = slots(ran, "pull");
			expect(new Set(pulls).size).toBe(pulls.length);
			for (const day of new Set(pulls.map(dayOf))) {
				expect(pulls.filter((s) => dayOf(s) === day).length).toBeLessThanOrEqual(MAX_PULLS_PER_DAY);
			}
		}
		expect(slots(fall, "pull").filter((s) => s.startsWith("2026-04-05"))).toContain("2026-04-05T01");
	});

	it("southern-hemisphere spring forward (Sydney, 2026-10-04) runs a 02:00 job once at 03:00", () => {
		const schedule: JobSchedule = { pullHours: [2], jobHealthHour: 6, backupHour: 4 };
		// Midnight local 2026-10-04 in Sydney (AEST, +10) = 2026-10-03T14:00Z.
		const ran = simulate({ start: "2026-10-03T14:00:00Z", ticks: 30, zone: "Australia/Sydney", schedule });
		expect(
			ran
				.filter((r) => r.job.job === "pull" && dayOf(r.job.slot) === "2026-10-04")
				.map((r) => [r.job.slot, r.at, r.job.caughtUp]),
		).toEqual([["2026-10-04T02", "2026-10-04 03:00", true]]);
	});

	it("west-coast zones: both clock changes, a pull a day each, never twice", () => {
		const zone = "America/Los_Angeles";
		const schedule: JobSchedule = { pullHours: [1, 2, 3, 21], jobHealthHour: 2, backupHour: 1 };
		for (const start of ["2026-03-07T08:00:00Z", "2026-10-31T07:00:00Z"]) {
			const ran = simulate({ start, ticks: 72, zone, schedule });
			for (const job of JOB_KINDS) {
				const s = slots(ran, job);
				expect(new Set(s).size, `${job} ${start}`).toBe(s.length);
			}
			const pulls = slots(ran, "pull");
			for (const day of new Set(pulls.map(dayOf))) {
				expect(pulls.filter((s) => dayOf(s) === day).length).toBeLessThanOrEqual(MAX_PULLS_PER_DAY);
			}
		}
	});

	it("a year of ticks in New York: every slot runs exactly once, 4 pulls a day, one backup and one check a day", () => {
		const ran = simulate({ start: "2026-01-01T05:00:00Z", ticks: 24 * 365, zone: NY });
		const pulls = slots(ran, "pull");
		expect(new Set(pulls).size).toBe(pulls.length);
		const perDay = new Map<string, number>();
		for (const s of pulls) perDay.set(dayOf(s), (perDay.get(dayOf(s)) ?? 0) + 1);
		expect([...perDay.values()].every((n) => n === 4)).toBe(true);
		expect(perDay.size).toBeGreaterThanOrEqual(364);
		expect(new Set(slots(ran, "backup")).size).toBe(slots(ran, "backup").length);
		expect(new Set(slots(ran, "job-health")).size).toBe(slots(ran, "job-health").length);
		expect(slots(ran, "backup").length).toBeGreaterThanOrEqual(364);
	});
});

describe("a missed hour (the earlier trigger never fired)", () => {
	it("the next tick catches up the pull, marked as caught up", () => {
		// Ticks start at local midnight; tick 9 is the 09:00 one.
		const ran = simulate({ start: "2026-12-03T05:00:00Z", ticks: 24, zone: NY, missed: [9] });
		const nine = ran.filter((r) => r.job.slot === "2026-12-03T09");
		expect(nine.map((r) => [r.at, r.job.caughtUp])).toEqual([["2026-12-03 10:00", true]]);
		expect(slots(ran, "pull")).toHaveLength(4);
	});

	it("a longer gap skips the old slot: the next slot is the one that runs, never both", () => {
		const gap = Array.from({ length: CATCH_UP_HOURS }, (_, i) => 9 + i); // ticks 09..14
		const ran = simulate({ start: "2026-12-03T05:00:00Z", ticks: 24, zone: NY, missed: gap });
		// The 15:00 tick runs the 15:00 slot; the 09:00 one is never replayed.
		expect(slots(ran, "pull")).toEqual(["2026-12-03T03", "2026-12-03T15", "2026-12-03T21"]);
	});

	it("the window edge: a daily job still runs CATCH_UP_HOURS late, not one hour more", () => {
		const backupAt4 = (missedUntil: number) =>
			simulate({
				start: "2026-12-03T05:00:00Z",
				ticks: 24,
				zone: NY,
				missed: Array.from({ length: missedUntil - 3 }, (_, i) => 4 + i),
			}).filter((r) => r.job.job === "backup");
		const late = backupAt4(4 + CATCH_UP_HOURS - 1); // misses 04..09, back at 10:00 = 6 hours late
		expect(late.map((r) => r.at)).toEqual(["2026-12-03 10:00"]);
		const tooLate = backupAt4(4 + CATCH_UP_HOURS); // misses 04..10, back at 11:00 = 7 hours late
		expect(tooLate).toEqual([]);
	});

	it("a slot that crosses midnight is caught up: yesterday's 21:00 pull, first seen at 00:00", () => {
		const ran = simulate({ start: "2026-12-03T05:00:00Z", ticks: 24 + 4, zone: NY, missed: [21, 22, 23] });
		const nine = ran.filter((r) => r.job.slot === "2026-12-03T21");
		expect(nine.map((r) => [r.at, r.job.caughtUp])).toEqual([["2026-12-04 00:00", true]]);
	});

	it("the window counts across midnight: a 22:00 job is still caught up at 04:00 and not at 05:00", () => {
		const schedule: JobSchedule = { pullHours: [12], jobHealthHour: 12, backupHour: 22 };
		const backupAt = (iso: string) =>
			dueJobs({
				now: new Date(iso),
				timeZone: NY,
				schedule,
				mode: "live",
				lastRuns: { pull: "2026-12-04T12" },
			}).jobs.filter((j) => j.job === "backup");
		expect(backupAt("2026-12-04T09:00:00Z")).toHaveLength(1); // 04:00 local, 6 hours after 22:00
		expect(backupAt("2026-12-04T10:00:00Z")).toHaveLength(0); // 05:00 local, 7 hours
	});

	it("before the day's first slot, the latest slot is yesterday's last one (not run twice when already run)", () => {
		const done = dueJobs({
			now: new Date("2026-12-03T06:30:00Z"), // 01:30 local
			timeZone: NY,
			schedule: DEFAULT_JOB_SCHEDULE,
			mode: "live",
			lastRuns: { pull: "2026-12-02T21", backup: "2026-12-02T04", "job-health": "2026-12-02T06" },
		});
		expect(done.jobs).toEqual([]);
	});
});

describe("a double fire in the same hour", () => {
	it("runs each job once when the trigger fires twice", () => {
		const ran = simulate({
			start: "2026-12-03T05:00:00Z",
			ticks: 24,
			zone: NY,
			doubled: Array.from({ length: 24 }, (_, i) => i),
		});
		expect(slots(ran, "pull")).toHaveLength(4);
		expect(slots(ran, "backup")).toHaveLength(1);
		expect(slots(ran, "job-health")).toHaveLength(1);
	});

	it("the same input twice is the same answer, and a recorded run ends it", () => {
		const base = {
			now: new Date("2026-12-03T14:00:00Z"), // 09:00 local
			timeZone: NY,
			schedule: DEFAULT_JOB_SCHEDULE,
			mode: "live" as const,
		};
		const a = dueJobs({ ...base, lastRuns: {} });
		expect(dueJobs({ ...base, lastRuns: {} })).toEqual(a);
		expect(a.jobs.map((j) => j.slot)).toContain("2026-12-03T09");
		expect(dueJobs({ ...base, lastRuns: { pull: "2026-12-03T09" } }).jobs.map((j) => j.job)).not.toContain(
			"pull",
		);
	});

	it("a recorded run for a LATER slot also blocks (a clock that stepped back never replays)", () => {
		const result = dueJobs({
			now: new Date("2026-12-03T14:00:00Z"),
			timeZone: NY,
			schedule: { pullHours: [9], jobHealthHour: 9, backupHour: 9 },
			mode: "live",
			lastRuns: { pull: "2026-12-03T15" },
		});
		expect(result.jobs.map((j) => j.job)).toEqual(["job-health", "backup"]);
	});
});

describe("reconcile mode gating", () => {
	const at = (mode: ReconcileMode) =>
		dueJobs({
			now: new Date("2026-12-03T14:00:00Z"), // 09:00 local
			timeZone: NY,
			schedule: { pullHours: [9], jobHealthHour: 9, backupHour: 9 },
			mode,
			lastRuns: {},
		}).jobs;

	it("live: pulls run live", () => {
		expect(at("live")).toContainEqual(expect.objectContaining({ job: "pull", mode: "live" }));
	});

	it("dry-run: pulls come back marked dry-run", () => {
		expect(at("dry-run")).toContainEqual(expect.objectContaining({ job: "pull", mode: "dry-run" }));
	});

	it("off: no pulls, but the health check and the backup still run", () => {
		expect(at("off").map((j) => j.job)).toEqual(["job-health", "backup"]);
	});

	it("turning reconcile back on later does not replay what was skipped while off", () => {
		const ticks = simulate({ start: "2026-12-03T05:00:00Z", ticks: 24, zone: NY, mode: "off" });
		expect(slots(ticks, "pull")).toEqual([]);
		const back = dueJobs({
			now: new Date("2026-12-03T22:00:00Z"), // 17:00 local: the 03:00 slot is outside the window
			timeZone: NY,
			schedule: { ...DEFAULT_JOB_SCHEDULE, pullHours: [3] },
			mode: "live",
			lastRuns: {},
		});
		expect(back.jobs.filter((j) => j.job === "pull")).toEqual([]);
	});
});

describe("the schedule", () => {
	const ok: JobSchedule = DEFAULT_JOB_SCHEDULE;

	it("the default is valid, with four pulls", () => {
		expect(jobScheduleProblems(ok)).toEqual([]);
		expect(ok.pullHours).toHaveLength(MAX_PULLS_PER_DAY);
		expect(MAX_PULLS_PER_DAY).toBe(4);
	});

	it("names every problem in words", () => {
		expect(jobScheduleProblems({ ...ok, pullHours: [] })).toEqual([
			"There must be 1 to 4 pull hours, not 0.",
		]);
		expect(jobScheduleProblems({ ...ok, pullHours: [1, 2, 3, 4, 5] })).toEqual([
			"There must be 1 to 4 pull hours, not 5.",
		]);
		expect(jobScheduleProblems({ ...ok, pullHours: [3, 3] })).toEqual([
			"The pull hours must all be different.",
		]);
		expect(jobScheduleProblems({ ...ok, pullHours: [24] })).toEqual([
			"Every pull hour must be a whole number from 0 to 23.",
		]);
		expect(jobScheduleProblems({ ...ok, pullHours: [-1] })).toHaveLength(1);
		expect(jobScheduleProblems({ ...ok, pullHours: [1.5] })).toHaveLength(1);
		expect(jobScheduleProblems({ ...ok, jobHealthHour: 24 })).toEqual([
			"The job-health hour must be a whole number from 0 to 23.",
		]);
		expect(jobScheduleProblems({ ...ok, backupHour: -1 })).toEqual([
			"The backup hour must be a whole number from 0 to 23.",
		]);
		expect(jobScheduleProblems({ ...ok, pullHours: [0, 23], jobHealthHour: 0, backupHour: 23 })).toEqual([]);
	});

	it("dueJobs refuses a bad schedule, a bad moment and an unknown zone loudly", () => {
		const base = {
			now: new Date("2026-12-03T14:00:00Z"),
			timeZone: NY,
			schedule: ok,
			mode: "live",
			lastRuns: {},
		} as const;
		expect(() => dueJobs({ ...base, schedule: { ...ok, pullHours: [] } })).toThrow(/Bad job schedule/);
		expect(() => dueJobs({ ...base, now: new Date(Number.NaN) })).toThrow(RangeError);
		expect(() => dueJobs({ ...base, timeZone: "Mars/Olympus" })).toThrow(RangeError);
	});

	it("pull hours in any order work the same as sorted", () => {
		const a = dueJobs({
			now: new Date("2026-12-03T20:00:00Z"),
			timeZone: NY,
			schedule: { ...ok, pullHours: [21, 3, 15, 9] },
			mode: "live",
			lastRuns: {},
		});
		expect(a.jobs.map((j) => j.slot)).toEqual(["2026-12-03T15"]);
	});

	it("parseHour and parsePullHours read Settings text", () => {
		expect(parseHour("4", "backup_hour")).toBe(4);
		expect(parseHour(" 23 ", "backup_hour")).toBe(23);
		expect(parseHour("0", "backup_hour")).toBe(0);
		for (const bad of ["24", "-1", "4.5", "", "four", "004"]) {
			expect(() => parseHour(bad, "backup_hour"), bad).toThrow(/backup_hour must be a whole hour/);
		}
		expect(parsePullHours("[21, 3, 15, 9]", "pull_hours")).toEqual([3, 9, 15, 21]);
		expect(parsePullHours("[12]", "pull_hours")).toEqual([12]);
		expect(() => parsePullHours("not json", "pull_hours")).toThrow(/JSON list of hours/);
		expect(() => parsePullHours('{"a":1}', "pull_hours")).toThrow(/JSON list of hours/);
		expect(() => parsePullHours('["3"]', "pull_hours")).toThrow(/JSON list of hours/);
		expect(() => parsePullHours("[1,2,3,4,5]", "pull_hours")).toThrow(/pull_hours: There must be 1 to 4/);
		expect(() => parsePullHours("[3,3]", "pull_hours")).toThrow(/different/);
	});

	it("slotKey pads the hour so keys sort as time", () => {
		expect(slotKey(parseIsoDate("2026-03-08"), 3)).toBe("2026-03-08T03");
		expect(slotKey(parseIsoDate("2026-03-08"), 21)).toBe("2026-03-08T21");
		expect(slotKey(parseIsoDate("2026-03-08"), 9) < slotKey(parseIsoDate("2026-03-08"), 15)).toBe(true);
	});
});
