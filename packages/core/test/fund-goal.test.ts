import { describe, expect, it } from "vitest";
import {
	FUND_GOAL_MAX_CENTS,
	fundGoal,
	fundGoalCheck,
	fundGoalDone,
	fundGoalText,
	parseIsoDate,
	type FundGoalFund,
} from "../src/index.ts";

const d = parseIsoDate;
// Christmas: began Dec 1 (day 0), holds $100.00; goal $600.00 by Dec 21 (20 days), so the pace line is $30.00 a day.
const base: FundGoalFund = {
	name: "Christmas",
	balanceCents: 10_000,
	startDay: d("2026-12-01"),
	target: { cents: 60_000, date: d("2026-12-21") },
};
const on = (today: string, over: Partial<FundGoalFund> = {}) => fundGoal({ ...base, ...over }, d(today));

describe("fundGoal (MR-320)", () => {
	it("no goal says nothing", () => {
		const v = fundGoal({ ...base, target: undefined }, d("2026-12-10"));
		expect(v).toMatchObject({ state: "none", line: "", short: "", label: "" });
	});

	it("is on the pace line halfway: $300.00 expected on day 10", () => {
		const v = on("2026-12-11", { balanceCents: 30_000 });
		expect(v.state).toBe("on-track");
		expect(v.short).toBe("$600.00 by Dec 21, you're on track.");
		expect(v.line).toBe("Christmas: $600.00 by Dec 21, you're on track.");
		expect(v.remainingCents).toBe(30_000);
		expect(v.daysLeft).toBe(10);
		expect(v.perWeekCents).toBe(21_000);
		expect(v.pace).toBe("Set aside $210.00 a week to get there (2 weeks left).");
	});

	it("the slack is exactly a dollar either way", () => {
		expect(on("2026-12-11", { balanceCents: 29_900 }).state).toBe("on-track");
		expect(on("2026-12-11", { balanceCents: 29_899 }).state).toBe("behind");
		expect(on("2026-12-11", { balanceCents: 30_100 }).state).toBe("on-track");
		expect(on("2026-12-11", { balanceCents: 30_101 }).state).toBe("ahead");
	});

	it("behind says by how much, in words and with a label", () => {
		const v = on("2026-12-11", { balanceCents: 26_000 });
		expect(v).toMatchObject({ state: "behind", gapCents: 4_000, label: "Behind" });
		expect(v.line).toBe("Christmas: $600.00 by Dec 21, you're $40.00 behind.");
	});

	it("ahead says by how much", () => {
		const v = on("2026-12-11", { balanceCents: 45_000 });
		expect(v).toMatchObject({ state: "ahead", gapCents: 15_000, label: "Ahead" });
		expect(v.short).toBe("$600.00 by Dec 21, you're $150.00 ahead.");
	});

	it("before the fund's first day the pace line sits at nothing", () => {
		expect(on("2026-11-20", { balanceCents: 100 }).state).toBe("on-track");
		expect(on("2026-11-20", { balanceCents: 101 }).state).toBe("ahead");
		expect(on("2026-11-20", { balanceCents: -101 }).state).toBe("behind");
	});

	it("a goal day on or before the first day wants all of it now", () => {
		const v = on("2026-12-01", { target: { cents: 60_000, date: d("2026-12-01") } });
		expect(v.state).toBe("behind");
		expect(v.gapCents).toBe(50_000);
		expect(v.daysLeft).toBe(0);
		expect(v.perWeekCents).toBe(50_000);
	});

	it("a week or less left asks for all of what is left; more rounds the week up", () => {
		expect(on("2026-12-14", { balanceCents: 30_000 }).perWeekCents).toBe(30_000);
		expect(on("2026-12-13", { balanceCents: 30_000 }).perWeekCents).toBe(26_250);
		expect(on("2026-12-12", { balanceCents: 30_001 }).perWeekCents).toBe(Math.ceil((29_999 * 7) / 9));
		expect(on("2026-12-14", { balanceCents: 30_000 }).pace).toBe("Set aside $300.00 a week to get there.");
	});

	it("the weeks left round up and read singular", () => {
		expect(on("2026-12-06", { balanceCents: 30_000 }).pace).toContain("(3 weeks left)");
		expect(on("2026-12-13", { balanceCents: 30_000 }).pace).toContain("(2 weeks left)");
		expect(on("2026-12-13", { balanceCents: 30_000 }).daysLeft).toBe(8);
		const one = on("2026-12-07", { target: { cents: 60_000, date: d("2026-12-14") }, balanceCents: 0 });
		expect(one.pace).toBe("Set aside $600.00 a week to get there.");
		const wk = on("2026-12-06", { target: { cents: 60_000, date: d("2026-12-14") }, balanceCents: 0 });
		expect(wk.pace).toContain("(2 weeks left)");
		const w1 = on("2026-12-06", { target: { cents: 60_000, date: d("2026-12-14") }, balanceCents: 0 });
		expect(w1.daysLeft).toBe(8);
	});

	it("a one-day run, and a fraction of a cent on the pace line is cut, never rounded up", () => {
		const oneDay = on("2026-12-01", {
			target: { cents: 60_000, date: d("2026-12-02") },
			balanceCents: 0,
		});
		expect(oneDay.state).toBe("on-track");
		const third = fundGoal(
			{
				name: "Trip",
				balanceCents: 0,
				startDay: d("2026-12-01"),
				target: { cents: 10_000, date: d("2026-12-04") },
			},
			d("2026-12-03"),
		);
		// 2 of 3 days gone: the line is 6,666.67 cents, cut to 6,666.
		expect(third).toMatchObject({ state: "behind", gapCents: 6_666 });
	});

	it("done: reached exactly, or past it", () => {
		expect(on("2026-12-11", { balanceCents: 60_000 })).toMatchObject({
			state: "done",
			remainingCents: 0,
			short: "Goal of $600.00 reached.",
			label: "Done",
		});
		const over = on("2026-12-11", { balanceCents: 65_000 });
		expect(over.state).toBe("done");
		expect(over.short).toBe("Goal of $600.00 reached, with $50.00 to spare.");
		expect(on("2026-12-11", { balanceCents: 59_999 }).state).not.toBe("done");
	});

	it("done wins over a passed day", () => {
		expect(on("2027-01-05", { balanceCents: 60_000 }).state).toBe("done");
	});

	it("the day has passed with the goal missed", () => {
		const v = on("2026-12-22", { balanceCents: 55_000 });
		expect(v).toMatchObject({ state: "passed", gapCents: 5_000, label: "Day passed" });
		expect(v.short).toBe("Dec 21 has passed and the fund is $50.00 short of $600.00.");
		expect(on("2026-12-21", { balanceCents: 55_000 }).state).toBe("behind");
	});

	it("names the year when it is not this one's", () => {
		const v = on("2026-12-11", { target: { cents: 60_000, date: d("2027-03-05") }, balanceCents: 0 });
		expect(v.short).toContain("by Mar 5, 2027");
	});

	it("a goal with no day shows what is to go and asks for a day", () => {
		const v = on("2026-12-11", { target: { cents: 60_000 } });
		expect(v).toMatchObject({ state: "no-date", label: "No day set", remainingCents: 50_000 });
		expect(v.short).toBe("$600.00 goal, $500.00 to go. Add a day to see if you're on track.");
		expect(v.daysLeft).toBeUndefined();
	});

	it("a fund that is over still counts what is to go", () => {
		const v = on("2026-12-11", { balanceCents: -2_000 });
		expect(v.remainingCents).toBe(62_000);
		expect(v.state).toBe("behind");
	});

	it("a fund that began with money is ahead early on and behind later if nothing is added", () => {
		// Day 1: $30.00 expected, $100.00 held.
		expect(on("2026-12-02")).toMatchObject({ state: "ahead", gapCents: 7_000 });
		// Day 10: $300.00 expected.
		expect(on("2026-12-11")).toMatchObject({ state: "behind", gapCents: 20_000 });
	});

	describe("a weekly amount, when the fund has one", () => {
		it("lands on the goal: on track", () => {
			// 10 days left at $210.00 a week lands on 30,000 + 30,000 = 60,000.
			const v = on("2026-12-11", { balanceCents: 30_000, weeklyCents: 21_000 });
			expect(v.state).toBe("on-track");
			expect(v.pace).toBe("At $210.00 a week it gets there.");
		});
		it("lands short: behind by the shortfall, and says what would do", () => {
			const v = on("2026-12-11", { balanceCents: 30_000, weeklyCents: 7_000 });
			// landing = 30,000 + 7,000 x 10 / 7 = 40,000, short 20,000
			expect(v).toMatchObject({ state: "behind", gapCents: 20_000 });
			expect(v.pace).toBe(
				"At $70.00 a week it ends $200.00 short. Set aside $210.00 a week to get there (2 weeks left).",
			);
		});
		it("lands past it: ahead; the slack is a dollar", () => {
			expect(on("2026-12-11", { balanceCents: 30_000, weeklyCents: 28_000 }).state).toBe("ahead");
			expect(on("2026-12-11", { balanceCents: 30_000, weeklyCents: 28_000 }).gapCents).toBe(10_000);
			// landing 60,100 and 59,900 are on track; 60,101 ahead; 59,899 behind.
			expect(on("2026-12-11", { balanceCents: 50_100, weeklyCents: 7_000 }).state).toBe("on-track");
			expect(on("2026-12-11", { balanceCents: 50_101, weeklyCents: 7_000 }).state).toBe("ahead");
			expect(on("2026-12-11", { balanceCents: 49_900, weeklyCents: 7_000 }).state).toBe("on-track");
			expect(on("2026-12-11", { balanceCents: 49_899, weeklyCents: 7_000 }).state).toBe("behind");
		});
		it("a zero weekly amount falls back to the pace line; one cent a week is a weekly amount", () => {
			const zero = on("2026-12-11", { balanceCents: 30_000, weeklyCents: 0 });
			expect(zero.state).toBe("on-track");
			expect(zero.pace).toContain("Set aside");
			const cent = on("2026-12-11", { balanceCents: 30_000, weeklyCents: 1 });
			expect(cent.state).toBe("behind");
			expect(cent.pace).toMatch(/^At \$0\.01 a week it ends/);
		});
	});
});

describe("fundGoalCheck", () => {
	const facts = { today: d("2026-12-10") };
	it("both blank clears the goal", () => {
		expect(fundGoalCheck(facts, { targetText: " ", dateText: "" })).toEqual({
			ok: true,
			request: { goal: null },
		});
	});
	it("an amount alone is a goal with no day; with a day it carries the day", () => {
		expect(fundGoalCheck(facts, { targetText: "$600", dateText: "" })).toEqual({
			ok: true,
			request: { goal: { cents: 60_000 } },
		});
		expect(fundGoalCheck(facts, { targetText: "600.50", dateText: "2026-12-10" })).toEqual({
			ok: true,
			request: { goal: { cents: 60_050, date: "2026-12-10" } },
		});
	});
	it("refuses bad amounts on the amount field", () => {
		const bad = (text: string) => fundGoalCheck(facts, { targetText: text, dateText: "" });
		expect(bad("abc")).toMatchObject({ ok: false, first: "target" });
		expect(bad("0")).toMatchObject({ ok: false, errors: { target: "Enter an amount more than $0." } });
		expect(bad("-5")).toMatchObject({ ok: false, first: "target" });
		expect(bad("1000000.01")).toMatchObject({
			ok: false,
			errors: { target: "Keep it to $1,000,000.00 or less." },
		});
		expect(bad("1000000")).toMatchObject({ ok: true });
		expect(FUND_GOAL_MAX_CENTS).toBe(100_000_000);
	});
	it("refuses a day that is past, not real, too far, or alone", () => {
		const day = (text: string) => fundGoalCheck(facts, { targetText: "10", dateText: text });
		expect(day("2026-12-09")).toMatchObject({ ok: false, errors: { date: "Pick today or a later day." } });
		expect(day("2026-12-10")).toMatchObject({ ok: true });
		expect(day("2026-02-31")).toMatchObject({ ok: false, errors: { date: "Pick a real day." } });
		expect(day("soon")).toMatchObject({ ok: false, first: "date" });
		expect(day("2100-12-31")).toMatchObject({ ok: true });
		expect(day("2101-01-01")).toMatchObject({ ok: false, errors: { date: "Pick a day before 2101." } });
		expect(fundGoalCheck(facts, { targetText: "", dateText: "2026-12-20" })).toMatchObject({
			ok: false,
			first: "target",
			errors: { target: "Type the amount to reach, or clear the day." },
		});
	});
	it("an amount error comes first when both are wrong", () => {
		expect(fundGoalCheck(facts, { targetText: "x", dateText: "nope" })).toMatchObject({
			ok: false,
			first: "target",
		});
	});
	it("words the result and the field text", () => {
		expect(fundGoalDone({ goal: null })).toBe("The goal is cleared.");
		expect(fundGoalDone({ goal: { cents: 60_000 } })).toBe("The goal is $600.00.");
		expect(fundGoalDone({ goal: { cents: 60_000, date: d("2026-12-20") } })).toBe(
			"The goal is $600.00 by 2026-12-20.",
		);
		expect(fundGoalText(undefined)).toBe("");
		expect(fundGoalText({ cents: 60_005 })).toBe("600.05");
	});
});
