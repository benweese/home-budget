import { describe, expect, it } from "vitest";
import {
	isMemberFreshness,
	judgeFreshness,
	memberFreshness,
	momentInZone,
	parseIsoDate,
	updatedAtOf,
	type FreshnessFacts,
	type FreshnessInput,
	type MemberFreshnessFacts,
} from "../src/index.ts";

const zone = "America/New_York";
const HOUR = 3_600_000;
// Thu Dec 3 2026, 10:00 in New York (UTC−5).
const now = new Date("2026-12-03T15:00:00Z");
const today = parseIsoDate("2026-12-03");
const fresh: FreshnessFacts = {
	mode: "live",
	lastLiveOkAt: now.getTime() - 5 * HOUR,
	needsReauth: false,
	bankDate: parseIsoDate("2026-12-02"),
};
const judge = (facts: FreshnessInput, at = now) => judgeFreshness(facts, at, today, zone);

describe("momentInZone", () => {
	it("reads the clock in the household zone, with midnight as 0", () => {
		expect(momentInZone(new Date("2026-12-03T15:09:00Z"), zone)).toEqual({
			date: "2026-12-03",
			hour: 10,
			minute: 9,
		});
		expect(momentInZone(new Date("2026-12-04T05:30:00Z"), zone)).toEqual({
			date: "2026-12-04",
			hour: 0,
			minute: 30,
		});
		expect(momentInZone(new Date("2026-12-04T04:59:00Z"), zone)).toEqual({
			date: "2026-12-03",
			hour: 23,
			minute: 59,
		});
	});
	it("refuses an invalid instant", () => {
		expect(() => momentInZone(new Date("nope"), zone)).toThrow(RangeError);
	});
});

describe("judgeFreshness", () => {
	it("is fresh, with the last live run as structured data", () => {
		expect(judge(fresh)).toEqual({
			stale: false,
			reasons: [],
			asOf: "2026-12-03",
			updated: { date: "2026-12-03", weekday: 4, hour: 5, minute: 0, daysAgo: 0 },
		});
	});

	it("goes stale at exactly 36 hours, not before", () => {
		expect(judge({ ...fresh, lastLiveOkAt: now.getTime() - 36 * HOUR + 1 }).stale).toBe(false);
		expect(judge({ ...fresh, lastLiveOkAt: now.getTime() - 36 * HOUR })).toMatchObject({
			stale: true,
			reasons: ["live reconcile too old"],
		});
	});

	it("is stale when reconcile is off, the bank needs a login, or there has never been a live run", () => {
		expect(judge({ ...fresh, mode: "off" }).reasons).toEqual(["reconcile off"]);
		expect(judge({ ...fresh, needsReauth: true }).reasons).toEqual(["needs re-login"]);
		const never: FreshnessFacts = { mode: "live", needsReauth: false };
		expect(judge(never)).toEqual({ stale: true, reasons: ["no live reconcile yet"] });
	});

	it("doesn't count a dry run as fresh, and takes As of from the last good pull when there's no live run", () => {
		const dry: FreshnessFacts = {
			mode: "dry-run",
			lastGoodPullAt: now.getTime() - 2 * HOUR,
			needsReauth: false,
		};
		expect(judge(dry)).toEqual({ stale: true, reasons: ["no live reconcile yet"], asOf: "2026-12-03" });
	});

	it("is stale when checking's bank date is before the previous business day", () => {
		// Today is Thu: the previous business day is Wed Dec 2.
		expect(judge({ ...fresh, bankDate: parseIsoDate("2026-12-01") }).reasons).toEqual(["bank date too old"]);
		expect(judge({ ...fresh, bankDate: parseIsoDate("2026-12-02") }).stale).toBe(false);
	});

	it("doesn't raise a false alarm over a weekend or a bank holiday", () => {
		// Mon Dec 7 at 10:00: the previous business day is Fri Dec 4, so a Friday bank date is fine.
		const monday = new Date("2026-12-07T15:00:00Z");
		const facts: FreshnessFacts = {
			...fresh,
			lastLiveOkAt: monday.getTime() - HOUR,
			bankDate: parseIsoDate("2026-12-04"),
		};
		expect(judgeFreshness(facts, monday, parseIsoDate("2026-12-07"), zone).stale).toBe(false);
		expect(
			judgeFreshness(
				{ ...facts, bankDate: parseIsoDate("2026-12-03") },
				monday,
				parseIsoDate("2026-12-07"),
				zone,
			).stale,
		).toBe(true);
	});

	it("lists every reason that applies", () => {
		const bad: FreshnessFacts = { mode: "off", needsReauth: true, bankDate: parseIsoDate("2026-11-01") };
		expect(judge(bad).reasons).toEqual([
			"reconcile off",
			"needs re-login",
			"no live reconcile yet",
			"bank date too old",
		]);
	});

	it("counts days since the last live run", () => {
		const old = judge({ ...fresh, lastLiveOkAt: now.getTime() - 50 * HOUR });
		expect(old.updated).toMatchObject({ date: "2026-12-01", daysAgo: 2, weekday: 2 });
		expect(old.asOf).toBe("2026-12-01");
	});
});

describe("updatedAtOf", () => {
	it("shows a moment on the household's clock, counted back from today", () => {
		expect(updatedAtOf(now.getTime() - 5 * HOUR, today, zone)).toEqual({
			date: "2026-12-03",
			weekday: 4,
			hour: 5,
			minute: 0,
			daysAgo: 0,
		});
		expect(updatedAtOf(now.getTime() - 40 * HOUR, today, zone)).toEqual({
			date: "2026-12-01",
			weekday: 2,
			hour: 18,
			minute: 0,
			daysAgo: 2,
		});
	});
});

describe("what a Member's snapshot carries", () => {
	const withoutLiveRun: FreshnessFacts = {
		mode: "live",
		needsReauth: false,
		bankDate: parseIsoDate("2026-12-02"),
	};
	const member = (facts: FreshnessFacts, at = now) => memberFreshness(facts, at, today, zone);

	it("keeps only the last live run and one flag, never the mode, the login state or the bank's day", () => {
		const facts = member(fresh);
		expect(facts).toEqual({ trouble: false, lastLiveOkAt: fresh.lastLiveOkAt });
		expect(Object.keys(facts).sort()).toEqual(["lastLiveOkAt", "trouble"]);
	});
	it("flags trouble for reconcile off, a needed re-login or a bank day that is too old, and for nothing else", () => {
		expect(member({ ...fresh, mode: "off" }).trouble).toBe(true);
		expect(member({ ...fresh, needsReauth: true }).trouble).toBe(true);
		expect(member({ ...fresh, bankDate: parseIsoDate("2026-12-01") }).trouble).toBe(true);
		// A dry run is not trouble: the Member's rule never looked at the mode apart from off.
		expect(member({ ...fresh, mode: "dry-run" }).trouble).toBe(false);
		// Age alone is not trouble: the page judges age itself, from the time it keeps.
		expect(member({ ...fresh, lastLiveOkAt: now.getTime() - 40 * HOUR }).trouble).toBe(false);
		expect(member(withoutLiveRun).trouble).toBe(false);
	});
	it("leaves the time out when there never was a live run", () => {
		expect(member(withoutLiveRun)).toEqual({ trouble: false });
	});
	it("tells the two shapes apart", () => {
		expect(isMemberFreshness(member(fresh))).toBe(true);
		expect(isMemberFreshness(fresh)).toBe(false);
	});

	it("judges the same as the full facts for every case a Member can see", () => {
		const cases: FreshnessFacts[] = [
			fresh,
			{ ...fresh, mode: "off" },
			{ ...fresh, needsReauth: true },
			{ ...fresh, bankDate: parseIsoDate("2026-12-01") },
			{ ...fresh, lastLiveOkAt: now.getTime() - 36 * HOUR },
			{ ...fresh, lastLiveOkAt: now.getTime() - 36 * HOUR + 1 },
			{ ...withoutLiveRun, mode: "dry-run", lastGoodPullAt: now.getTime() - HOUR },
		];
		for (const facts of cases) {
			const full = judge(facts);
			const small = judge(member(facts));
			expect(small.stale).toBe(full.stale);
			expect(small.asOf).toBe(facts.lastLiveOkAt === undefined ? undefined : full.asOf);
			expect(small.updated).toEqual(full.updated);
		}
	});
	it("says only that the bank is in trouble, not why", () => {
		const trouble: MemberFreshnessFacts = { trouble: true, lastLiveOkAt: now.getTime() - HOUR };
		expect(judge(trouble)).toMatchObject({ stale: true, reasons: ["bank trouble"] });
		expect(judge({ trouble: false })).toMatchObject({ stale: true, reasons: ["no live reconcile yet"] });
	});
});
