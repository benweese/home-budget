import { describe, expect, it } from "vitest";
import {
	PRIVATE_SUBSCRIPTION_NAME,
	parseIsoDate,
	recurringPage,
	subscriptionAudit,
	subscriptionRiseWords,
	type RecurringRecord,
	type RecurringSnapshot,
	type Schedule,
} from "../src/index.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-03");

const monthly = (start: string, end?: string, every = 1): Schedule => ({
	unit: "month",
	every,
	day: 3,
	start: d(start),
	...(end === undefined ? {} : { end: d(end) }),
	shift: "after",
});
const weekly = (start: string, every = 1, end?: string): Schedule => ({
	unit: "week",
	every,
	weekday: 1,
	start: d(start),
	...(end === undefined ? {} : { end: d(end) }),
	shift: "none",
});
const yearly = (start: string, end?: string): Schedule => ({
	unit: "year",
	every: 1,
	day: 1,
	start: d(start),
	...(end === undefined ? {} : { end: d(end) }),
	shift: "after",
});

const sub = (
	id: string,
	name: string,
	amountCents: number,
	schedule: Schedule,
	over: Partial<RecurringRecord> = {},
): RecurringRecord => ({ id, name, amountCents, kind: "subscription", entriesAhead: 0, schedule, ...over });

const snap = (items: RecurringRecord[], today = TODAY): RecurringSnapshot => ({ today, items });

describe("subscriptionAudit: what they cost", () => {
	it("is empty when nothing is a subscription", () => {
		const bill = sub("b", "Rent", -100_000, monthly("2026-01-01"), { kind: "fixed" });
		const audit = subscriptionAudit(snap([bill]));
		expect(audit).toMatchObject({
			count: 0,
			monthlyCents: 0,
			yearlyCents: 0,
			endedCount: 0,
			startsLaterCount: 0,
		});
		expect(audit.sentence).toBe("No subscriptions are running.");
		expect(audit.risesSentence).toBe("No subscription went up in the last 12 months.");
		expect(audit.lines).toEqual([]);
	});

	it("normalises weekly, every-two-weeks, monthly and yearly to a month and a year", () => {
		const items = [
			sub("a", "Cobweb TV", -1_599, monthly("2026-01-01")),
			sub("b", "Spider times", -2_000, yearly("2026-03-01")),
			sub("c", "Raven feed", -100, weekly("2026-01-05")),
			sub("e", "Bat box", -1_200, monthly("2026-01-01", undefined, 2)),
		];
		const audit = subscriptionAudit(snap(items));
		// 191.88 + 20.00 + 52.00 + 72.00 = 335.88 a year; /12 = 27.99.
		expect(audit.count).toBe(4);
		expect(audit.yearlyCents).toBe(33_588);
		expect(audit.monthlyCents).toBe(2_799);
		expect(audit.sentence).toBe("4 subscriptions cost about $27.99 a month ($335.88 a year).");
		expect(audit.lines.map((l) => [l.name, l.monthlyCents, l.yearlyCents, l.cadenceText])).toEqual([
			["Cobweb TV", 1_599, 19_188, "each month"],
			["Bat box", 600, 7_200, "every 2 months"],
			["Raven feed", 433, 5_200, "each week"],
			["Spider times", 167, 2_000, "each year"],
		]);
	});

	it("says '1 subscription costs' for one", () => {
		const audit = subscriptionAudit(snap([sub("a", "Solo", -1_599, monthly("2026-01-01"))]));
		expect(audit.sentence).toBe("1 subscription costs about $15.99 a month ($191.88 a year).");
	});

	it("says every 2 weeks and every 3 years", () => {
		const audit = subscriptionAudit(
			snap([
				sub("a", "Biweekly", -500, weekly("2026-01-05", 2)),
				sub("b", "Triennial", -3_000, { ...yearly("2026-01-01"), every: 3 }),
			]),
		);
		expect(audit.lines.map((l) => l.cadenceText).sort()).toEqual(["every 2 weeks", "every 3 years"]);
	});

	it("rounds the year and the month to the cent, half up, and the total is not the sum of the rounded lines", () => {
		// $2.00 every 3 weeks: 52/3 x 200 = 3466.67 -> 3467 a year.
		const every3 = sub("w", "Every third", -200, weekly("2026-01-05", 3));
		expect(subscriptionAudit(snap([every3]))).toMatchObject({ yearlyCents: 3_467, monthlyCents: 289 });
		// $12.07 a year = 1.0058 a month -> 1.01.
		expect(subscriptionAudit(snap([sub("y", "Odd", -1_207, yearly("2026-01-01"))])).monthlyCents).toBe(101);
		// Three yearly $0.50 items: each 4.17 -> 4c a month; together $1.50 a year = 12.5 -> 13c, not 12c.
		const three = ["x", "y", "z"].map((id) => sub(id, id, -50, yearly("2026-01-01")));
		const audit = subscriptionAudit(snap(three));
		expect(audit.lines.map((l) => l.monthlyCents)).toEqual([4, 4, 4]);
		expect(audit.monthlyCents).toBe(13);
	});

	it("matches the Recurring page's own subscriptions line", () => {
		const items = [
			sub("a", "Cobweb TV", -1_599, monthly("2026-01-01")),
			sub("b", "Spider times", -2_000, yearly("2026-03-01")),
			sub("c", "Raven feed", -100, weekly("2026-01-05")),
			sub("e", "Every third", -200, weekly("2026-01-05", 3)),
		];
		expect(subscriptionAudit(snap(items)).sentence).toBe(recurringPage(snap(items)).subscriptionText);
	});

	it("counts only a running subscription that takes money out", () => {
		const items = [
			sub("free", "Free", 0, monthly("2026-01-01")),
			sub("in", "Refund", 500, monthly("2026-01-01")),
			sub("run", "Runs", -500, monthly("2026-01-01")),
			sub("last", "Last day today", -500, monthly("2026-01-01", "2026-12-03")),
			sub("started", "Starts today", -500, monthly("2026-12-03")),
		];
		expect(
			subscriptionAudit(snap(items))
				.lines.map((l) => l.id)
				.sort(),
		).toEqual(["last", "run", "started"]);
	});

	it("leaves out ended and not-yet-started ones and counts them apart", () => {
		const items = [
			sub("run", "Runs", -500, monthly("2026-01-01")),
			sub("gone", "Gone", -500, monthly("2026-01-01", "2026-12-02")),
			sub("gone2", "Gone too", -700, monthly("2026-01-01", "2026-06-30")),
			sub("later", "Later", -900, monthly("2026-12-04")),
		];
		const audit = subscriptionAudit(snap(items));
		expect(audit).toMatchObject({ count: 1, endedCount: 2, startsLaterCount: 1, monthlyCents: 500 });
	});

	it("counts a changed subscription once, by the row in force today", () => {
		const items = [
			sub("old", "Ghoulflix", -1_299, monthly("2026-01-01", "2026-09-30")),
			sub("new", "Ghoulflix", -1_599, monthly("2026-10-01")),
		];
		const audit = subscriptionAudit(snap(items));
		expect(audit.count).toBe(1);
		expect(audit.lines.at(0)).toMatchObject({ id: "new", amountCents: 1_599 });
		expect(audit.endedCount).toBe(0);
	});

	it("counts a scheduled change (the new row not started) as running at the old amount, and not as starting later", () => {
		const items = [
			sub("old", "Ghoulflix", -1_299, monthly("2026-01-01", "2026-12-31")),
			sub("new", "Ghoulflix", -1_599, monthly("2027-01-01")),
		];
		const audit = subscriptionAudit(snap(items));
		expect(audit).toMatchObject({ count: 1, startsLaterCount: 0, rises: [] });
		expect(audit.lines.at(0)?.amountCents).toBe(1_299);
	});

	it("keeps same-named subscriptions apart when there is a gap between them", () => {
		const items = [
			sub("a", "Cobweb TV", -1_000, monthly("2025-01-01", "2025-06-30")),
			sub("b", "Cobweb TV", -1_500, monthly("2025-09-01")),
		];
		const audit = subscriptionAudit(snap(items));
		expect(audit.count).toBe(1);
		expect(audit.endedCount).toBe(1);
		expect(audit.rises).toEqual([]);
	});

	it("sorts the biggest month first, then by name", () => {
		const items = [
			sub("a", "Beta", -500, monthly("2026-01-01")),
			sub("b", "Alpha", -500, monthly("2026-01-01")),
			sub("c", "Zed", -900, monthly("2026-01-01")),
		];
		expect(subscriptionAudit(snap(items)).lines.map((l) => l.name)).toEqual(["Zed", "Alpha", "Beta"]);
	});

	it("names a private subscription 'A private subscription' and still counts its amount", () => {
		const items = [
			sub("a", "Secret club", -2_500, monthly("2026-01-01")),
			sub("b", "Open", -500, monthly("2026-01-01")),
		];
		const audit = subscriptionAudit(snap(items), { hiddenIds: new Set(["a"]) });
		expect(audit.monthlyCents).toBe(3_000);
		expect(audit.lines.map((l) => [l.name, l.private])).toEqual([
			[PRIVATE_SUBSCRIPTION_NAME, true],
			["Open", false],
		]);
		expect(JSON.stringify(audit)).not.toContain("Secret");
	});
});

describe("subscriptionAudit: what went up", () => {
	const only = <T>(list: readonly T[]): T => {
		const first = list.at(0);
		if (first === undefined) throw new Error("nothing listed");
		return first;
	};
	const rise = (items: RecurringRecord[], today = TODAY) => subscriptionAudit(snap(items, today)).rises;

	it("reports a rise with the old and new amount, the cents, the percent and the day", () => {
		const items = [
			sub("old", "Ghoulflix", -1_299, monthly("2026-01-01", "2026-09-30")),
			sub("new", "Ghoulflix", -1_599, monthly("2026-10-01")),
		];
		expect(rise(items)).toEqual([
			{
				id: "new",
				name: "Ghoulflix",
				private: false,
				oldCents: 1_299,
				newCents: 1_599,
				diffCents: 300,
				percent: 23,
				since: d("2026-10-01"),
			},
		]);
		expect(subscriptionAudit(snap(items)).risesSentence).toBe(
			"1 subscription went up in the last 12 months.",
		);
		expect(subscriptionRiseWords(only(rise(items)))).toBe(
			"Ghoulflix went up from −$12.99 to −$15.99, by $3.00 (23%), on Oct 1, 2026.",
		);
	});

	it("rounds the percent to a whole number, half up", () => {
		// 3 on 200 = 1.5% -> 2; 3 on 201 = 1.49% -> 1.
		const pair = (old: number) => [
			sub("o", "X", -old, monthly("2026-01-01", "2026-09-30")),
			sub("n", "X", -(old + 3), monthly("2026-10-01")),
		];
		expect(rise(pair(200)).at(0)?.percent).toBe(2);
		expect(rise(pair(201)).at(0)?.percent).toBe(1);
	});

	it("does not report a price cut, no change, or a rise older than 12 months", () => {
		const cut = [
			sub("o", "Cut", -1_599, monthly("2026-01-01", "2026-09-30")),
			sub("n", "Cut", -1_299, monthly("2026-10-01")),
		];
		const same = [
			sub("o", "Same", -1_299, monthly("2026-01-01", "2026-09-30")),
			sub("n", "Same", -1_299, monthly("2026-10-01")),
		];
		const old = [
			sub("o", "Old", -1_000, monthly("2024-01-01", "2025-11-30")),
			sub("n", "Old", -1_500, monthly("2025-12-01")),
		];
		expect(rise([...cut, ...same, ...old])).toEqual([]);
	});

	it("takes the 12 months as the days after the same date a year ago", () => {
		const at = (start: string, end: string) => [
			sub("o", "Edge", -1_000, monthly("2024-01-01", end)),
			sub("n", "Edge", -1_500, monthly(start)),
		];
		// Today is Dec 3, 2026: a rise that began on Dec 3, 2025 is exactly a year ago (not in the window), Dec 4 is.
		expect(rise(at("2025-12-03", "2025-12-02"))).toEqual([]);
		expect(rise(at("2025-12-04", "2025-12-03")).map((r) => r.since)).toEqual([d("2025-12-04")]);
	});

	it("reports a rise that began today, and not one that begins tomorrow", () => {
		const at = (start: string, end: string) => [
			sub("o", "Edge", -1_000, monthly("2025-01-01", end)),
			sub("n", "Edge", -1_500, monthly(start)),
		];
		expect(rise(at("2026-12-03", "2026-12-02")).map((r) => r.since)).toEqual([d("2026-12-03")]);
		expect(rise(at("2026-12-04", "2026-12-03"))).toEqual([]);
	});

	it("handles Feb 29 as today", () => {
		const items = [
			sub("o", "Leap", -1_000, monthly("2027-01-01", "2027-06-30")),
			sub("n", "Leap", -1_100, monthly("2027-07-01")),
		];
		// 2028-02-29: a year before is Feb 28, 2027; the rise on Jul 1, 2027 counts.
		expect(rise(items, d("2028-02-29")).map((r) => r.percent)).toEqual([10]);
	});

	it("on Feb 29 the year before is Feb 28: a rise that began on Feb 28 is a year old, one on Mar 1 is not", () => {
		const at = (start: string, end: string) => [
			sub("o", "Leap", -1_000, monthly("2025-01-01", end)),
			sub("n", "Leap", -1_100, monthly(start)),
		];
		expect(rise(at("2027-02-28", "2027-02-27"), d("2028-02-29"))).toEqual([]);
		expect(rise(at("2027-03-01", "2027-02-28"), d("2028-02-29")).map((r) => r.since)).toEqual([
			d("2027-03-01"),
		]);
	});

	it("dates the latest step that raised the price, not a later change that kept it", () => {
		const items = [
			sub("a", "Same", -1_000, monthly("2025-01-01", "2026-02-28")),
			sub("b", "Same", -1_500, monthly("2026-03-01", "2026-08-31")),
			sub("c", "Same", -1_500, { unit: "month", every: 1, day: 20, start: d("2026-09-01"), shift: "after" }),
		];
		expect(rise(items)).toMatchObject([{ oldCents: 1_000, newCents: 1_500, since: d("2026-03-01") }]);
	});

	it("treats every-2-months after every month as a plan change too", () => {
		const items = [
			sub("a", "Slower", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("b", "Slower", -1_500, monthly("2026-06-01", undefined, 2)),
		];
		expect(rise(items)).toEqual([]);
	});

	it("compares with the amount a year ago across two steps, and dates the latest step up", () => {
		const items = [
			sub("a", "Steps", -1_000, monthly("2025-01-01", "2026-02-28")),
			sub("b", "Steps", -1_200, monthly("2026-03-01", "2026-08-31")),
			sub("c", "Steps", -1_500, monthly("2026-09-01")),
		];
		expect(rise(items)).toMatchObject([
			{ oldCents: 1_000, newCents: 1_500, diffCents: 500, percent: 50, since: d("2026-09-01") },
		]);
	});

	it("does not report a rise that was undone", () => {
		const items = [
			sub("a", "Back", -1_000, monthly("2025-01-01", "2026-02-28")),
			sub("b", "Back", -1_200, monthly("2026-03-01", "2026-08-31")),
			sub("c", "Back", -1_000, monthly("2026-09-01")),
		];
		expect(rise(items)).toEqual([]);
		// Up then partly back down is still up on a year ago.
		const partly = [
			sub("a", "Part", -1_000, monthly("2025-01-01", "2026-02-28")),
			sub("b", "Part", -1_500, monthly("2026-03-01", "2026-08-31")),
			sub("c", "Part", -1_200, monthly("2026-09-01")),
		];
		expect(rise(partly)).toMatchObject([{ oldCents: 1_000, newCents: 1_200, since: d("2026-03-01") }]);
	});

	it("decrease then increase compares with the amount a year ago: 15 to 10 to 12 is not a rise, 10 to 15 to 12 is", () => {
		const down = [
			sub("a", "Dip", -1_500, monthly("2025-01-01", "2026-02-28")),
			sub("b", "Dip", -1_000, monthly("2026-03-01", "2026-08-31")),
			sub("c", "Dip", -1_200, monthly("2026-09-01")),
		];
		// Now $12.00 is still under the $15.00 in force a year ago, so the bounce back up is not listed.
		expect(rise(down)).toEqual([]);
		// The cut is not a baseline: a year ago it was $10.00, so $12.00 is up, dated by the latest step up.
		const up = [
			sub("a", "Bump", -1_000, monthly("2025-01-01", "2026-02-28")),
			sub("b", "Bump", -1_500, monthly("2026-03-01", "2026-08-31")),
			sub("c", "Bump", -1_200, monthly("2026-09-01")),
		];
		expect(rise(up)).toMatchObject([{ oldCents: 1_000, newCents: 1_200, since: d("2026-03-01") }]);
		// A cut that began a year ago is the amount in force a year ago, so what it rose to since is up.
		const cutThenUp = [
			sub("a", "Late", -1_500, monthly("2025-01-01", "2025-12-02")),
			sub("b", "Late", -1_000, monthly("2025-12-03", "2026-08-31")),
			sub("c", "Late", -1_200, monthly("2026-09-01")),
		];
		expect(rise(cutThenUp)).toMatchObject([{ oldCents: 1_000, newCents: 1_200, since: d("2026-09-01") }]);
	});

	it("treats a rename as a new subscription: two chains, no rise, the old one counted as ended", () => {
		const items = [
			sub("a", "Ghoulflix", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("b", "Ghoulflix Plus", -1_500, monthly("2026-06-01")),
		];
		const audit = subscriptionAudit(snap(items));
		expect(audit.rises).toEqual([]);
		expect(audit.count).toBe(1);
		expect(audit.endedCount).toBe(1);
		expect(audit.lines.map((l) => l.name)).toEqual(["Ghoulflix Plus"]);
	});

	it("keeps two chains of different names apart, each with its own history", () => {
		const items = [
			sub("a1", "Alpha", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("a2", "Alpha", -1_100, monthly("2026-06-01")),
			sub("b1", "Beta", -2_000, monthly("2025-01-01", "2026-05-31")),
			sub("b2", "Beta", -2_000, monthly("2026-06-01")),
		];
		expect(rise(items).map((r) => [r.id, r.oldCents, r.newCents])).toEqual([["a2", 1_000, 1_100]]);
	});

	it("hides the name of a chain when any of its rows is marked, even if only an older row is", () => {
		const items = [
			sub("o", "Secret club", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("n", "Secret club", -1_500, monthly("2026-06-01")),
		];
		const audit = subscriptionAudit(snap(items), { hiddenIds: new Set(["o"]) });
		expect(audit.lines.map((l) => [l.name, l.private])).toEqual([["A private subscription", true]]);
		expect(audit.rises.map((r) => [r.name, r.private])).toEqual([["A private subscription", true]]);
		expect(JSON.stringify(audit)).not.toContain("Secret");
	});

	it("reads weekly and yearly rows in a chain the same way", () => {
		const items = [
			sub("w1", "Raven feed", -100, weekly("2025-01-06", 1, "2026-06-30")),
			sub("w2", "Raven feed", -125, weekly("2026-07-01")),
			sub("y1", "Spider times", -2_000, yearly("2025-03-01", "2026-02-28")),
			sub("y2", "Spider times", -2_400, yearly("2026-03-01")),
		];
		expect(rise(items)).toMatchObject([
			{ id: "w2", oldCents: 100, newCents: 125, percent: 25, since: d("2026-07-01") },
			{ id: "y2", oldCents: 2_000, newCents: 2_400, percent: 20, since: d("2026-03-01") },
		]);
	});

	it("does not join same-name rows that overlap: each is its own running subscription", () => {
		const items = [
			sub("a", "Twin", -1_000, monthly("2025-01-01")),
			sub("b", "Twin", -1_500, monthly("2026-06-01")),
		];
		const audit = subscriptionAudit(snap(items));
		expect(audit.count).toBe(2);
		expect(audit.rises).toEqual([]);
		expect(audit.yearlyCents).toBe(12_000 + 18_000);
	});

	it("compares a subscription that began this year with its first amount", () => {
		const items = [
			sub("a", "Fresh", -1_000, monthly("2026-05-01", "2026-08-31")),
			sub("b", "Fresh", -1_100, monthly("2026-09-01")),
		];
		expect(rise(items)).toMatchObject([{ oldCents: 1_000, newCents: 1_100, percent: 10 }]);
		// One row alone never went up.
		expect(rise([sub("a", "Solo", -1_000, monthly("2026-05-01"))])).toEqual([]);
	});

	it("treats a change of how often it falls as a plan change, not a price rise", () => {
		const items = [
			sub("a", "Plan", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("b", "Plan", -9_900, yearly("2026-06-01")),
		];
		expect(rise(items)).toEqual([]);
		// A rise after the plan change counts from the new plan.
		const then = [
			sub("a", "Plan", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("b", "Plan", -9_000, yearly("2026-06-01", "2026-09-30")),
			sub("c", "Plan", -9_900, yearly("2026-10-01")),
		];
		expect(rise(then)).toMatchObject([
			{ oldCents: 9_000, newCents: 9_900, percent: 10, since: d("2026-10-01") },
		]);
	});

	it("starts again from the LAST plan change when there were two", () => {
		const items = [
			sub("a", "Plans", -1_000, monthly("2025-01-01", "2026-03-31")),
			sub("b", "Plans", -9_000, yearly("2026-04-01", "2026-08-31")),
			sub("c", "Plans", -9_900, { ...yearly("2026-09-01"), every: 2 }),
		];
		expect(rise(items)).toEqual([]);
	});

	it("does not report an ended subscription, and hides the name of a private one", () => {
		const ended = [
			sub("o", "Gone", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("n", "Gone", -1_500, monthly("2026-06-01", "2026-11-30")),
		];
		expect(rise(ended)).toEqual([]);
		const secret = [
			sub("o", "Secret club", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("n", "Secret club", -1_500, monthly("2026-06-01")),
		];
		const audit = subscriptionAudit(snap(secret), { hiddenIds: new Set(["n"]) });
		expect(audit.rises).toMatchObject([
			{ name: PRIVATE_SUBSCRIPTION_NAME, private: true, oldCents: 1_000, newCents: 1_500 },
		]);
		expect(JSON.stringify(audit)).not.toContain("Secret");
	});

	it("matches names the way the app does (case and spacing), and sorts the latest rise first", () => {
		const items = [
			sub("o1", "ghoulflix", -1_000, monthly("2025-01-01", "2026-05-31")),
			sub("n1", "Ghoulflix ", -1_100, monthly("2026-06-01")),
			sub("o2", "Zeta", -1_000, monthly("2025-01-01", "2026-07-31")),
			sub("n2", "Zeta", -1_200, monthly("2026-08-01")),
			sub("o3", "Alpha", -1_000, monthly("2025-01-01", "2026-07-31")),
			sub("n3", "Alpha", -1_200, monthly("2026-08-01")),
		];
		expect(rise(items).map((r) => [r.id, r.since])).toEqual([
			["n3", d("2026-08-01")],
			["n2", d("2026-08-01")],
			["n1", d("2026-06-01")],
		]);
		expect(subscriptionAudit(snap(items)).risesSentence).toBe(
			"3 subscriptions went up in the last 12 months.",
		);
	});
});
