import { describe, expect, it } from "vitest";
import {
	addDays,
	instantInZone,
	momentInZone,
	OVERDUE_LOOKBACK_DAYS,
	parseIsoDate,
	PULL_GRACE_MINUTES,
	pullOverdue,
	type PullOverdue,
	type PullOverdueInput,
	type ReconcileMode,
} from "../src/index.ts";

const MINUTE = 60_000;
const NY = "America/New_York";
const HOURS = [3, 9, 15, 21];

/** New York in December is UTC-5: 09:00 local is 14:00Z. */
const base = (over: Partial<PullOverdueInput> = {}): PullOverdueInput => ({
	now: new Date("2026-12-03T15:30:00Z"),
	timeZone: NY,
	mode: "live",
	pullHours: HOURS,
	lastGoodPullAt: new Date("2026-12-03T08:00:00Z"),
	...over,
});

const slots = (result: PullOverdue): string[] => (result.overdue ? result.missed.map((m) => m.slot) : []);

describe("the grace period", () => {
	it("is 90 minutes: the next hourly tick, plus half an hour for the pull and the trigger's delay", () => {
		expect(PULL_GRACE_MINUTES).toBe(90);
	});

	it("a slot is missed only when it is MORE than the grace late (the 09:00 slot, last pull at 03:00)", () => {
		// 09:00 local = 14:00Z; the grace ends at 15:30:00Z.
		expect(pullOverdue(base({ now: new Date("2026-12-03T15:30:00.000Z") })).overdue).toBe(false);
		expect(pullOverdue(base({ now: new Date("2026-12-03T15:30:00.001Z") }))).toMatchObject({
			overdue: true,
			latest: { slot: "2026-12-03T09", slotDate: "2026-12-03", slotHour: 9 },
		});
	});

	it("is never reached before the slot's own hour", () => {
		expect(pullOverdue(base({ now: new Date("2026-12-03T13:59:00Z") })).overdue).toBe(false);
		expect(pullOverdue(base({ now: new Date("2026-12-03T14:00:00Z") })).overdue).toBe(false);
	});

	it("can be set (a 0 minute grace is late the moment after the slot)", () => {
		const at = (iso: string) => base({ now: new Date(iso), graceMinutes: 0 });
		expect(pullOverdue(at("2026-12-03T14:00:00.000Z")).overdue).toBe(false);
		expect(pullOverdue(at("2026-12-03T14:00:00.001Z")).overdue).toBe(true);
		expect(pullOverdue(base({ now: new Date("2026-12-03T16:00:00Z"), graceMinutes: 120 })).overdue).toBe(
			false,
		);
		expect(pullOverdue(base({ now: new Date("2026-12-03T16:00:01Z"), graceMinutes: 120 })).overdue).toBe(
			true,
		);
	});
});

describe("what counts as a pull that worked", () => {
	it("a pull stamped at the slot's own moment is not a miss, one a millisecond before is", () => {
		const now = new Date("2026-12-03T16:00:00Z");
		expect(pullOverdue(base({ now, lastGoodPullAt: new Date("2026-12-03T14:00:00.000Z") })).overdue).toBe(
			false,
		);
		expect(pullOverdue(base({ now, lastGoodPullAt: new Date("2026-12-03T13:59:59.999Z") })).overdue).toBe(
			true,
		);
	});

	it("a catch-up pull an hour late counts for its slot (the next one is what is looked at)", () => {
		const lastGoodPullAt = new Date("2026-12-03T15:00:00Z");
		expect(pullOverdue(base({ now: new Date("2026-12-03T21:30:00Z"), lastGoodPullAt })).overdue).toBe(false);
		// The 15:00 local slot (20:00Z) is the next: late after 21:30Z.
		expect(pullOverdue(base({ now: new Date("2026-12-03T21:31:00Z"), lastGoodPullAt }))).toMatchObject({
			overdue: true,
			latest: { slot: "2026-12-03T15" },
		});
	});

	it("a good pull after the newest slot clears everything before it, however many were missed", () => {
		const now = new Date("2026-12-10T12:00:00Z");
		expect(pullOverdue(base({ now, lastGoodPullAt: new Date("2026-12-10T08:00:00Z") })).overdue).toBe(false);
		expect(pullOverdue(base({ now, lastGoodPullAt: new Date("2026-12-03T08:00:00Z") })).overdue).toBe(true);
	});

	it("a last good pull in the future (a clock set ahead) is never overdue", () => {
		expect(pullOverdue(base({ lastGoodPullAt: new Date("2099-01-01T00:00:00Z") })).overdue).toBe(false);
	});
});

describe("when nothing is expected", () => {
	const dead = { now: new Date("2026-12-20T12:00:00Z"), lastGoodPullAt: new Date("2026-12-03T08:00:00Z") };

	it("mode off expects no pulls; live and dry-run both do", () => {
		expect(pullOverdue(base({ ...dead, mode: "off" })).overdue).toBe(false);
		for (const mode of ["live", "dry-run"] satisfies ReconcileMode[]) {
			expect(pullOverdue(base({ ...dead, mode })).overdue).toBe(true);
		}
	});

	it("no pull has ever worked: a household that never connected the bank has nothing to be late", () => {
		expect(pullOverdue(base({ ...dead, lastGoodPullAt: undefined })).overdue).toBe(false);
	});
});

describe("which slots are missed", () => {
	it("lists every slot since the last good pull, oldest first, with the newest as `latest`", () => {
		const result = pullOverdue(base({ now: new Date("2026-12-04T05:00:00Z") })); // 00:00 local Friday
		expect(slots(result)).toEqual(["2026-12-03T09", "2026-12-03T15", "2026-12-03T21"]);
		expect(result).toMatchObject({ overdue: true, latest: { slot: "2026-12-03T21" } });
		if (result.overdue) {
			expect(result.missed.map((m) => m.dueAt.toISOString())).toEqual([
				"2026-12-03T14:00:00.000Z",
				"2026-12-03T20:00:00.000Z",
				"2026-12-04T02:00:00.000Z",
			]);
		}
	});

	it("the last slot waits out its own grace: at 21:00 local the 21:00 slot is not yet missed", () => {
		const result = pullOverdue(base({ now: new Date("2026-12-04T03:00:00Z") })); // 22:00 local
		expect(slots(result)).toEqual(["2026-12-03T09", "2026-12-03T15"]);
	});

	it("reads the hours in any order, and each day's own", () => {
		const result = pullOverdue(
			base({ pullHours: [21, 3, 15, 9], now: new Date("2026-12-04T10:00:00Z"), mode: "dry-run" }),
		);
		expect(slots(result)).toEqual(["2026-12-03T09", "2026-12-03T15", "2026-12-03T21", "2026-12-04T03"]);
	});

	it("one pull hour a day is fine", () => {
		const result = pullOverdue(base({ pullHours: [9], now: new Date("2026-12-05T20:00:00Z") }));
		expect(slots(result)).toEqual(["2026-12-03T09", "2026-12-04T09", "2026-12-05T09"]);
	});

	it("follows the household's clock, not UTC (Sydney is a day ahead, UTC+11 in December)", () => {
		// 09:00 on Sat Dec 5 in Sydney is 22:00Z on Fri Dec 4.
		const lastGoodPullAt = new Date("2026-12-04T10:00:00Z"); // 21:00 Fri local
		const at = (iso: string) =>
			pullOverdue({
				now: new Date(iso),
				timeZone: "Australia/Sydney",
				mode: "live",
				pullHours: [3, 9],
				lastGoodPullAt,
			});
		// 03:00 Sat local is 16:00Z Fri (late after 17:30Z); 09:00 is 22:00Z (late after 23:30Z).
		expect(slots(at("2026-12-04T17:30:00Z"))).toEqual([]);
		expect(slots(at("2026-12-04T17:30:01Z"))).toEqual(["2026-12-05T03"]);
		expect(slots(at("2026-12-04T23:30:00Z"))).toEqual(["2026-12-05T03"]);
		expect(slots(at("2026-12-04T23:30:01Z"))).toEqual(["2026-12-05T03", "2026-12-05T09"]);
	});

	it("follows a half-hour zone (Kolkata is UTC+5:30: 09:00 local is 03:30Z)", () => {
		const input = (iso: string): PullOverdueInput => ({
			now: new Date(iso),
			timeZone: "Asia/Kolkata",
			mode: "live",
			pullHours: [9],
			lastGoodPullAt: new Date("2026-12-02T03:30:00Z"),
		});
		expect(pullOverdue(input("2026-12-03T05:00:00Z")).overdue).toBe(false);
		expect(slots(pullOverdue(input("2026-12-03T05:00:01Z")))).toEqual(["2026-12-03T09"]);
	});
});

describe("clock changes", () => {
	it("spring forward: the 02:00 slot that doesn't exist is due at 03:00, where the dispatcher runs it", () => {
		// New York, Sun 2026-03-08: 02:00 does not exist; clocks jump from 02:00 EST to 03:00 EDT (07:00Z).
		const at = (iso: string) =>
			pullOverdue({
				now: new Date(iso),
				timeZone: NY,
				mode: "live",
				pullHours: [2, 9],
				lastGoodPullAt: new Date("2026-03-07T22:00:00Z"),
			});
		// 03:00 EDT + 90 minutes = 04:30 EDT = 08:30Z.
		expect(at("2026-03-08T08:30:00Z").overdue).toBe(false);
		expect(slots(at("2026-03-08T08:30:01Z"))).toEqual(["2026-03-08T02"]);
	});

	it("spring forward: when 03:00 is a slot too, the two are one moment and the later hour is the one that counts", () => {
		const result = pullOverdue({
			now: new Date("2026-03-08T09:00:00Z"),
			timeZone: NY,
			mode: "live",
			pullHours: [2, 3],
			lastGoodPullAt: new Date("2026-03-07T22:00:00Z"),
		});
		expect(slots(result)).toEqual(["2026-03-08T03"]);
	});

	it("fall back: the repeated 01:00 is one slot, due at its first pass", () => {
		// New York, Sun 2026-11-01: 01:00 happens at 05:00Z (EDT) and again at 06:00Z (EST).
		const at = (iso: string, lastGood: string) =>
			pullOverdue({
				now: new Date(iso),
				timeZone: NY,
				mode: "live",
				pullHours: [1, 9],
				lastGoodPullAt: new Date(lastGood),
			});
		expect(slots(at("2026-11-01T06:31:00Z", "2026-10-31T13:00:00Z"))).toEqual(["2026-11-01T01"]);
		// A pull in the second pass of the hour (06:10Z) is after the slot's first moment: it counts.
		expect(slots(at("2026-11-01T08:00:00Z", "2026-11-01T06:10:00Z"))).toEqual([]);
	});

	it("a pull that always works at its slot is never overdue, hour by hour through a week around each clock change", () => {
		for (const [zone, start] of [
			[NY, "2026-03-04T00:00:00Z"],
			[NY, "2026-10-28T00:00:00Z"],
			["Australia/Lord_Howe", "2026-04-01T00:00:00Z"],
			["Australia/Lord_Howe", "2026-10-01T00:00:00Z"],
			["Asia/Kolkata", "2026-06-01T00:00:00Z"],
		] as const) {
			const hours = [1, 2, 3, 9].sort((a, b) => a - b);
			let lastGood = new Date(start);
			for (let tick = 0; tick < 24 * 8; tick++) {
				const now = new Date(Date.parse(start) + tick * 60 * MINUTE);
				// The pull runs at the tick that is at or after each slot's moment, the way the dispatcher does.
				const here = momentInZone(now, zone);
				for (const hour of hours) {
					const due = instantInZone(here.date, hour, 0, zone);
					if (due.getTime() <= now.getTime() && due.getTime() > lastGood.getTime()) lastGood = now;
				}
				expect(
					pullOverdue({ now, timeZone: zone, mode: "live", pullHours: hours, lastGoodPullAt: lastGood })
						.overdue,
					`${zone} ${now.toISOString()}`,
				).toBe(false);
			}
		}
		// About 60,000 time-zone conversions: under 1 s alone, past the 5 s default on a busy runner with coverage on.
	}, 30_000);
});

describe("old and odd timestamps", () => {
	it("looks back at most 14 days, so a very old good pull gives a bounded list (4 a day, today's included)", () => {
		expect(OVERDUE_LOOKBACK_DAYS).toBe(14);
		const now = new Date("2026-12-20T12:00:00Z"); // 07:00 local
		const result = pullOverdue(base({ now, lastGoodPullAt: new Date("2000-01-01T00:00:00Z") }));
		expect(result.overdue && result.missed.length).toBe(14 * 4 + 1);
		expect(slots(result).at(0)).toBe("2026-12-06T03");
		expect(slots(result).at(-1)).toBe("2026-12-20T03");
	});

	it("an unreadable last good pull counts as the oldest there is", () => {
		const now = new Date("2026-12-20T12:00:00Z");
		const result = pullOverdue(base({ now, lastGoodPullAt: new Date("not a moment") }));
		expect(result.overdue && result.missed.length).toBe(14 * 4 + 1);
	});

	it("the first day looked at is exactly 14 days before today", () => {
		const today = parseIsoDate("2026-12-20");
		const first = pullOverdue(
			base({ now: new Date("2026-12-20T12:00:00Z"), lastGoodPullAt: new Date("2000-01-01T00:00:00Z") }),
		);
		expect(first.overdue && first.missed.at(0)?.slotDate).toBe(addDays(today, -14));
	});
});

describe("refusals", () => {
	it("a bad pull-hour list, a bad moment and an unknown time zone are loud, like the dispatcher's", () => {
		expect(() => pullOverdue(base({ pullHours: [] }))).toThrow(RangeError);
		expect(() => pullOverdue(base({ pullHours: [9, 9] }))).toThrow(/different/);
		expect(() => pullOverdue(base({ pullHours: [1, 2, 3, 4, 5] }))).toThrow(/1 to 4/);
		expect(() => pullOverdue(base({ pullHours: [24] }))).toThrow(/0 to 23/);
		expect(() => pullOverdue(base({ now: new Date("nope") }))).toThrow(RangeError);
		expect(() => pullOverdue(base({ timeZone: "Mars/Olympus" }))).toThrow(RangeError);
		expect(() => pullOverdue(base({ mode: "off", pullHours: [] }))).toThrow(RangeError);
	});
});
