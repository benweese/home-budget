import { describe, expect, it } from "vitest";
import {
	availableFor,
	buildForecast,
	ceilDiv,
	commitmentOf,
	committedBy,
	DEFAULT_PAY_GAP_DAYS,
	fitOf,
	futureSlots,
	headroomOver,
	householdPlanning,
	noHeadroomPlanning,
	parseIsoDate,
	payGapDays,
	paydaysBetween,
	planningFacts,
	planSavings,
	plannedFinishOn,
	reviewPlan,
	weekStartsBetween,
	type Forecast,
	type ForecastInput,
	type ForecastRecurring,
	type Plan,
	type PlanningFacts,
} from "../src/index.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-10");

/** Every other Friday (the Addams' kind of payday), a Friday-after-the-holiday shift, and a monthly bill. */
const PAY: ForecastRecurring = {
	id: "pay",
	name: "Pay",
	amountCents: 200_000,
	schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
	paycheck: "paycheck",
};
const RENT: ForecastRecurring = {
	id: "rent",
	name: "Rent",
	amountCents: -250_000,
	schedule: { unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "after" },
};
const BILLS: ForecastRecurring = {
	id: "bills",
	name: "Bills",
	amountCents: -60_000,
	schedule: { unit: "month", every: 1, day: 20, start: d("2026-01-01"), shift: "after" },
};

const forecastOf = (
	openingCents: number,
	recurring = [PAY, RENT, BILLS],
): { input: ForecastInput; forecast: Forecast } => {
	const input: ForecastInput = {
		today: TODAY,
		openingCents,
		entries: [],
		recurring,
		envelopes: [],
		moves: [],
		setAside: [],
	};
	return { input, forecast: buildForecast(input) };
};

/** Planning facts with chosen headroom, over the real payday list. */
const planning = (
	paycheckCents: number,
	weekCents = Math.floor(paycheckCents / 2),
	from = d("2026-11-01"),
): PlanningFacts => ({
	cushionCents: 50_000,
	paydays: paydaysBetween([PAY], from, d("2029-01-01")),
	from,
	headroom: { paycheckCents, weekCents },
	hiddenCommitted: { paycheckCents: 0, weekCents: 0 },
});

const plan = (over: Partial<Plan> = {}): Plan => ({
	id: "p1",
	name: "New kiln",
	costCents: 60_000,
	targetDate: null,
	openingCents: 0,
	planCents: 10_000,
	period: "paycheck",
	note: "",
	private: false,
	holder: "checking",
	ownerId: "morticia",
	startedOn: d("2026-12-01"),
	closedOn: null,
	deposits: [],
	...over,
});

describe("MR-200: set-aside days", () => {
	it("paydays follow the schedule and its holiday shift (Jan 1 pays on Thu Dec 31; a Saturday pays Friday)", () => {
		const days = paydaysBetween([PAY], d("2026-12-10"), d("2027-02-01"));
		expect(days).toEqual(["2026-12-18", "2026-12-31", "2027-01-15", "2027-01-29"].map(d));
		const monthly: ForecastRecurring = {
			...PAY,
			schedule: { unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "before" },
		};
		// May 15, 2027 is a Saturday: paid Friday the 14th.
		expect(paydaysBetween([monthly], d("2027-05-01"), d("2027-05-31"))).toEqual([d("2027-05-14")]);
	});

	it("pays each day once when two paycheck items land together, and ignores items that aren't paychecks", () => {
		expect(paydaysBetween([PAY, { ...PAY, id: "pay2" }, RENT], d("2026-12-10"), d("2026-12-31"))).toEqual([
			d("2026-12-18"),
			d("2026-12-31"),
		]);
		expect(paydaysBetween([RENT], d("2026-12-10"), d("2027-03-01"))).toEqual([]);
	});

	it("week starts are the Tuesdays on or after the first day, seven days apart across a daylight-saving change", () => {
		expect(weekStartsBetween(d("2026-12-10"), d("2026-12-31"))).toEqual(
			["2026-12-15", "2026-12-22", "2026-12-29"].map(d),
		);
		// A Tuesday start is itself a set-aside day.
		expect(weekStartsBetween(d("2026-12-15"), d("2026-12-15"))).toEqual([d("2026-12-15")]);
		// The clocks changed on Sun Mar 14, 2027: the Tuesdays are still exactly seven days apart.
		expect(weekStartsBetween(d("2027-03-01"), d("2027-03-31"))).toEqual(
			["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23", "2027-03-30"].map(d),
		);
	});

	it("the pay gap is the span over the count less one, rounded down, and 14 with fewer than two paydays", () => {
		expect(payGapDays([])).toBe(DEFAULT_PAY_GAP_DAYS);
		expect(payGapDays([d("2026-12-18")])).toBe(14);
		expect(payGapDays([d("2026-12-18"), d("2026-12-31")])).toBe(13);
		expect(payGapDays([d("2026-12-18"), d("2026-12-31"), d("2027-01-15")])).toBe(14); // 28 / 2
		expect(payGapDays([d("2026-12-18"), d("2026-12-31"), d("2027-01-16")])).toBe(14); // 29 / 2 = 14.5, down
	});

	it("future slots run from today through two years", () => {
		const slots = futureSlots("paycheck", planning(1), TODAY);
		expect(slots.at(0)).toBe(d("2026-12-18"));
		expect(slots.every((s) => s <= d("2028-12-10"))).toBe(true);
		expect(slots.at(-1)).toBe(d("2028-12-01"));
		expect(futureSlots("week", planning(1), TODAY).at(0)).toBe(d("2026-12-15"));
	});
});

describe("MR-201: the headroom from the forecast", () => {
	it("is the most each payday can take with every day staying at or above the cushion (brute-forced both ways)", () => {
		for (const opening of [0, 100_000, 200_000, 450_000, 900_000, 5_000_000]) {
			const { forecast } = forecastOf(opening);
			const paydays = forecast.days.filter((x) => x.flags.payday).map((x) => x.date);
			const cushion = 50_000;
			const x = headroomOver(forecast, cushion, paydays);
			const stays = (each: number): boolean => {
				let taken = 0;
				for (const day of forecast.days) {
					if (paydays.includes(day.date)) taken += each;
					if (taken > 0 && day.endingCents - taken < cushion) return false;
				}
				return true;
			};
			if (x > 0) expect(stays(x)).toBe(true);
			expect(stays(x + 1)).toBe(false);
		}
	});

	it("a set-aside counts on its own day: for one on any day, the room is the least of that day and every later day", () => {
		const { forecast } = forecastOf(450_000);
		const cushion = 50_000;
		for (const [i, day] of forecast.days.entries()) {
			const later = forecast.days.slice(i).map((x) => x.endingCents - cushion);
			expect(headroomOver(forecast, cushion, [day.date])).toBe(Math.max(0, Math.min(...later)));
		}
		// Two on one day share the room, rounded down.
		const first = forecast.days.at(0);
		const room = Math.max(0, Math.min(...forecast.days.map((x) => x.endingCents - cushion)));
		if (first !== undefined)
			expect(headroomOver(forecast, cushion, [first.date, first.date, first.date])).toBe(
				Math.floor(room / 3),
			);
	});

	it("is 0 when a day is already under the cushion, and when no slot falls in the forecast", () => {
		const { forecast } = forecastOf(0);
		expect(
			headroomOver(
				forecast,
				10_000_000,
				forecast.days.filter((x) => x.flags.payday).map((x) => x.date),
			),
		).toBe(0);
		expect(headroomOver(forecast, 50_000, [])).toBe(0);
	});

	it("a plan's own saved money is already out of the balance, so it never counts twice", () => {
		const base = forecastOf(900_000).forecast;
		const held = buildForecast({
			today: TODAY,
			openingCents: 900_000,
			entries: [],
			recurring: [PAY, RENT, BILLS],
			envelopes: [
				{
					id: "kiln",
					name: "Kiln",
					tag: "kiln",
					kind: "budget",
					cadence: { kind: "custom", start: d("2026-12-01"), end: d("2027-03-01"), cents: 100_000 },
					private: false,
					createdBy: "morticia",
					builtIn: false,
					plan: true,
				},
			],
			moves: [],
			setAside: [],
		});
		const paydays = base.days.filter((x) => x.flags.payday).map((x) => x.date);
		expect(headroomOver(held, 50_000, paydays)).toBeLessThan(headroomOver(base, 50_000, paydays));
	});

	it("planningFacts reads both kinds from the forecast and lists the paydays from the earliest start", () => {
		const { input, forecast } = forecastOf(900_000);
		const facts = planningFacts({
			forecast,
			cushionCents: 50_000,
			recurring: input.recurring,
			from: d("2026-12-01"),
		});
		expect(facts.from).toBe(d("2026-12-01"));
		expect(facts.paydays.at(0)).toBe(d("2026-12-04"));
		expect(facts.headroom.paycheckCents).toBeGreaterThan(0);
		expect(facts.headroom.weekCents).toBeGreaterThan(0);
		expect(facts.hiddenCommitted).toEqual({ paycheckCents: 0, weekCents: 0 });
		// A start after today is read from today.
		expect(
			planningFacts({ forecast, cushionCents: 50_000, recurring: input.recurring, from: d("2027-01-01") })
				.from,
		).toBe(TODAY);
		// Other people's private plans take their planned amounts, in both units; a closed or saved-up one takes none.
		const hiddenPlans = [
			plan({ id: "h1", planCents: 5_000, private: true }),
			plan({ id: "h2", planCents: 2_000, period: "week", private: true }),
			plan({ id: "h3", planCents: 9_000, private: true, closedOn: d("2026-12-05") }),
		];
		const withHidden = planningFacts({
			forecast,
			cushionCents: 50_000,
			recurring: input.recurring,
			from: TODAY,
			hiddenPlans,
		});
		expect(withHidden.hiddenCommitted).toEqual({ paycheckCents: 5_000 + 4_000, weekCents: 2_500 + 2_000 });
	});

	it("householdPlanning builds the forecast; noHeadroomPlanning keeps the paydays and frees nothing", () => {
		const { input } = forecastOf(900_000);
		const facts = householdPlanning({
			forecastInput: input,
			cushionCents: 50_000,
			recurring: input.recurring,
			from: TODAY,
		});
		expect(facts.headroom.paycheckCents).toBeGreaterThan(0);
		const none = noHeadroomPlanning({
			today: TODAY,
			cushionCents: 50_000,
			recurring: input.recurring,
			from: TODAY,
		});
		expect(none.headroom).toEqual({ paycheckCents: 0, weekCents: 0 });
		expect(none.paydays).toEqual(facts.paydays);
	});
});

describe("commitments and what is free", () => {
	const facts = planning(70_000);
	it("a paycheck plan takes its amount each paycheck and the week equivalent, rounded up; a week plan the other way", () => {
		expect(commitmentOf(plan({ planCents: 10_000 }), 14)).toEqual({
			paycheckCents: 10_000,
			weekCents: 5_000,
		});
		expect(commitmentOf(plan({ planCents: 10_001 }), 14)).toEqual({
			paycheckCents: 10_001,
			weekCents: 5_001,
		});
		expect(commitmentOf(plan({ period: "week", planCents: 5_000 }), 14)).toEqual({
			paycheckCents: 10_000,
			weekCents: 5_000,
		});
		expect(commitmentOf(plan({ period: "week", planCents: 5_001 }), 14)).toEqual({
			paycheckCents: 10_002,
			weekCents: 5_001,
		});
	});

	it("a closed or fully saved plan takes nothing", () => {
		expect(commitmentOf(plan({ closedOn: d("2026-12-05") }), 14)).toEqual({ paycheckCents: 0, weekCents: 0 });
		expect(commitmentOf(plan({ openingCents: 60_000 }), 14)).toEqual({ paycheckCents: 0, weekCents: 0 });
		expect(commitmentOf(plan({ openingCents: 59_999 }), 14).paycheckCents).toBe(10_000);
	});

	it("sums every plan, the hidden ones' amounts too, and leaves one out by id", () => {
		const withHidden: PlanningFacts = {
			...facts,
			hiddenCommitted: { paycheckCents: 3_000, weekCents: 1_500 },
		};
		const plans = [plan({ id: "a", planCents: 10_000 }), plan({ id: "b", planCents: 20_000 })];
		expect(committedBy(plans, withHidden)).toEqual({ paycheckCents: 33_000, weekCents: 16_500 });
		expect(committedBy(plans, withHidden, "b")).toEqual({ paycheckCents: 13_000, weekCents: 6_500 });
		expect(availableFor(withHidden, committedBy(plans, withHidden), "paycheck")).toBe(37_000);
		expect(availableFor(withHidden, committedBy(plans, withHidden), "week")).toBe(35_000 - 16_500);
		expect(availableFor(facts, { paycheckCents: 99_999, weekCents: 99_999 }, "paycheck")).toBe(0);
	});

	it("fit: comfortable up to 60% of what is free, tight up to all of it, none beyond", () => {
		expect(fitOf(60, 100)).toBe("comfortable");
		expect(fitOf(61, 100)).toBe("tight");
		expect(fitOf(100, 100)).toBe("tight");
		expect(fitOf(101, 100)).toBe("none");
		expect(fitOf(1, 0)).toBe("none");
	});

	it("ceilDiv rounds up", () => {
		expect(ceilDiv(10, 5)).toBe(2);
		expect(ceilDiv(11, 5)).toBe(3);
		expect(ceilDiv(1, 5)).toBe(1);
	});
});

describe("MR-202: planSavings goldens", () => {
	const run = (over: Partial<Parameters<typeof planSavings>[0]> = {}, headroom = 70_000) =>
		planSavings({
			today: TODAY,
			costCents: 60_000,
			savedCents: 0,
			period: "paycheck",
			planning: planning(headroom),
			...over,
		});
	const shape = (c: ReturnType<typeof planSavings>) =>
		c.options.map((o) => [o.key, o.amountCents, o.count, o.finishOn, o.fit]);

	it("ordinary: a $600.00 item with $700.00 free each paycheck", () => {
		const c = run();
		expect(c.state).toBe("options");
		expect(c.remainingCents).toBe(60_000);
		expect(c.availableCents).toBe(70_000);
		expect(shape(c)).toEqual([
			["faster", 60_000, 1, d("2026-12-18"), "tight"],
			["steady", 30_000, 2, d("2026-12-31"), "comfortable"],
			["gentler", 20_000, 3, d("2027-01-15"), "comfortable"],
		]);
		const [faster, steady] = c.options;
		expect(faster?.words).toBe("Set aside $600.00 once, on Fri, Dec 18, 2026.");
		expect(steady?.words).toBe(
			"Set aside $300.00 each paycheck for 2 paychecks. Paid for by Thu, Dec 31, 2026.",
		);
		expect(steady?.fitWords).toBe("Fits comfortably. You would still have $400.00 free each paycheck.");
		expect(faster?.fitWords).toBe(
			"Tight. It takes most of what is free, $100.00 would be left each paycheck.",
		);
		expect(steady?.headroomLeftCents).toBe(40_000);
		// Both units: $300.00 every 14 days is $150.00 a week; two paychecks reach three week starts.
		expect([steady?.perPaycheckCents, steady?.perWeekCents, steady?.paychecks, steady?.weeks]).toEqual([
			30_000, 15_000, 2, 3,
		]);
		expect(c.words).toBe("$600.00 is left to save. $700.00 is free each paycheck for a new plan.");
	});

	it("rounds the amount up so the count always covers it, and the last set-aside is what remains", () => {
		const c = run({ costCents: 100_000 }, 40_000);
		// Faster: load 40000 -> 3 paychecks of $333.34 (100000/3 up), the last one $333.32.
		const faster = c.options.at(0);
		expect([faster?.amountCents, faster?.count, faster?.lastCents]).toEqual([33_334, 3, 33_332]);
		expect(faster?.words).toBe(
			"Set aside $333.34 each paycheck for 3 paychecks (the last one is $333.32). Paid for by Fri, Jan 15, 2027.",
		);
		// Every option's set-asides add up to the cost to the cent.
		for (const o of c.options) expect(o.amountCents * (o.count - 1) + o.lastCents).toBe(100_000);
	});

	it("a small item with huge headroom: one, two and three paychecks", () => {
		const c = run({}, 1_000_000);
		expect(shape(c)).toEqual([
			["faster", 60_000, 1, d("2026-12-18"), "comfortable"],
			["steady", 30_000, 2, d("2026-12-31"), "comfortable"],
			["gentler", 20_000, 3, d("2027-01-15"), "comfortable"],
		]);
	});

	it("no headroom: says so and gives the gentlest plan with how much more would have to be free", () => {
		const c = run({}, 0);
		expect(c.state).toBe("nothing-fits");
		const slots = futureSlots("paycheck", planning(0), TODAY);
		const each = ceilDiv(60_000, slots.length);
		expect(c.options).toHaveLength(1);
		expect(c.options.at(0)?.key).toBe("gentlest");
		expect(c.options.at(0)?.amountCents).toBe(each);
		expect(c.options.at(0)?.fit).toBe("none");
		expect(c.options.at(0)?.fitWords).toBe("Does not fit. Nothing is free each paycheck for a new plan.");
		expect(c.needMoreCents).toBe(each);
		expect(c.words).toContain("This does not fit yet.");
		expect(c.words).toContain(`About $${(each / 100).toFixed(2)} more would have to be free each paycheck.`);
	});

	it("a little headroom but too much to buy: the long plan, and the gap to close", () => {
		const c = run({ costCents: 5_000_000 }, 10_000);
		expect(c.state).toBe("nothing-fits");
		const slots = futureSlots("paycheck", planning(0), TODAY).length;
		const each = ceilDiv(5_000_000, slots);
		expect(c.needMoreCents).toBe(each - 10_000);
		expect(c.options.at(0)?.finishOn).toBe(futureSlots("paycheck", planning(0), TODAY).at(-1));
	});

	it("a date that is too soon: nothing comes before it, so the soonest is the next paycheck, all at once", () => {
		const c = run({ targetDate: d("2026-12-15") });
		const date = c.options.find((o) => o.key === "date");
		expect([date?.amountCents, date?.count, date?.finishOn, date?.meetsDate]).toEqual([
			60_000,
			1,
			d("2026-12-18"),
			false,
		]);
		expect(c.dateWords).toBe(
			"No paycheck comes before Tue, Dec 15, 2026. The soonest it can be paid for is Fri, Dec 18, 2026, with all $600.00 set aside at once.",
		);
	});

	it("a date that fits: 'By your date' joins two of the standard options, in the order they finish", () => {
		const c = run({ targetDate: d("2027-01-31") });
		expect(shape(c)).toEqual([
			["steady", 30_000, 2, d("2026-12-31"), "comfortable"],
			["gentler", 20_000, 3, d("2027-01-15"), "comfortable"],
			["date", 15_000, 4, d("2027-01-29"), "comfortable"],
		]);
		const date = c.options.find((o) => o.key === "date");
		expect(date?.meetsDate).toBe(true);
		expect(date?.label).toBe("By your date");
		expect(c.dateWords).toBe("To be paid for by Sun, Jan 31, 2027, set aside $150.00 each paycheck.");
	});

	it("a date on a payday counts that payday, and the same plan as Steady is listed once", () => {
		const c = run({ targetDate: d("2026-12-31") });
		expect(shape(c)).toEqual([
			["faster", 60_000, 1, d("2026-12-18"), "tight"],
			["date", 30_000, 2, d("2026-12-31"), "comfortable"],
			["gentler", 20_000, 3, d("2027-01-15"), "comfortable"],
		]);
		const date = c.options.find((o) => o.key === "date");
		expect(date?.meetsDate).toBe(true);
		// Faster and Gentler finish on or after the date: only the one that is on time says so.
		expect(c.options.map((o) => o.meetsDate)).toEqual([true, true, false]);
		expect(c.dateWords).toBe("To be paid for by Thu, Dec 31, 2026, set aside $300.00 each paycheck.");
	});

	it("nothing fits and there is a date: the date's plan is listed with the long one, with its own words", () => {
		const c = run({ costCents: 5_000_000, targetDate: d("2027-03-31") }, 10_000);
		expect(c.state).toBe("nothing-fits");
		expect(c.options.map((o) => o.key)).toEqual(["date", "gentlest"]);
		expect(c.dateWords).toContain("To be paid for by Wed, Mar 31, 2027");
		expect(c.dateWords).toContain("which does not fit.");
	});

	it("one cent free: a plan of one cent each time, and the longest plan that still has slots", () => {
		const c = run({ costCents: 3 }, 1);
		expect(shape(c)).toEqual([["faster", 1, 3, d("2027-01-15"), "tight"]]);
		const slots = futureSlots("paycheck", planning(1), TODAY).length;
		const longest = run({ costCents: slots }, 1);
		expect(longest.options.at(0)?.count).toBe(slots);
		// One more cent than there are slots cannot be met one cent at a time.
		expect(run({ costCents: slots + 1 }, 1).state).toBe("nothing-fits");
	});

	it("a date that does not fit says so, and what it would take", () => {
		const c = run({ costCents: 600_000, targetDate: d("2027-01-31") }, 70_000);
		const date = c.options.find((o) => o.key === "date");
		expect([date?.amountCents, date?.fit]).toEqual([150_000, "none"]);
		expect(c.dateWords).toBe(
			"To be paid for by Sun, Jan 31, 2027 you would set aside $1,500.00 each paycheck, which does not fit.",
		);
		// The other options still fit, so this is a list, not a dead end.
		expect(c.state).toBe("options");
	});

	it("already partly saved: only what is left is planned", () => {
		const c = run({ savedCents: 45_000 });
		expect(c.remainingCents).toBe(15_000);
		expect(shape(c)).toEqual([
			["faster", 15_000, 1, d("2026-12-18"), "comfortable"],
			["steady", 7_500, 2, d("2026-12-31"), "comfortable"],
			["gentler", 5_000, 3, d("2027-01-15"), "comfortable"],
		]);
	});

	it("fully saved (or more): nothing to plan", () => {
		for (const saved of [60_000, 75_000]) {
			const c = run({ savedCents: saved });
			expect(c.state).toBe("done");
			expect(c.options).toEqual([]);
			expect(c.remainingCents).toBe(0);
			expect(c.words).toBe("It is already saved: there is nothing left to set aside.");
		}
	});

	it("two competing plans: the second sees only what the first leaves", () => {
		const first = plan({ id: "first", planCents: 30_000 });
		const c = run({ plans: [first] }, 70_000);
		expect([c.headroomCents, c.committedCents, c.availableCents]).toEqual([70_000, 30_000, 40_000]);
		expect(shape(c)).toEqual([
			["faster", 30_000, 2, d("2026-12-31"), "tight"],
			["steady", 20_000, 3, d("2027-01-15"), "comfortable"],
			["gentler", 12_000, 5, d("2027-02-12"), "comfortable"],
		]);
		// Editing the first plan leaves it out of what is taken.
		expect(run({ plans: [first], exceptPlanId: "first" }).availableCents).toBe(70_000);
	});

	it("other people's private plans take their amounts without being named", () => {
		const hidden: PlanningFacts = {
			...planning(70_000),
			hiddenCommitted: { paycheckCents: 20_000, weekCents: 10_000 },
		};
		expect(
			planSavings({ today: TODAY, costCents: 60_000, savedCents: 0, period: "paycheck", planning: hidden })
				.availableCents,
		).toBe(50_000);
	});

	it("a week plan sets aside on each Tuesday and reads the week headroom", () => {
		const c = run({ period: "week" }, 70_000);
		expect(c.availableCents).toBe(35_000);
		const faster = c.options.at(0);
		expect([faster?.amountCents, faster?.count, faster?.firstOn, faster?.finishOn]).toEqual([
			30_000,
			2,
			d("2026-12-15"),
			d("2026-12-22"),
		]);
		expect(faster?.words).toBe("Set aside $300.00 each week for 2 weeks. Paid for by Tue, Dec 22, 2026.");
		expect([faster?.perWeekCents, faster?.perPaycheckCents, faster?.weeks, faster?.paychecks]).toEqual([
			30_000, 60_000, 2, 1,
		]);
	});

	it("no paycheck known: says to ask the admin", () => {
		const none: PlanningFacts = { ...planning(70_000), paydays: [] };
		const c = planSavings({
			today: TODAY,
			costCents: 60_000,
			savedCents: 0,
			period: "paycheck",
			planning: none,
		});
		expect(c.state).toBe("no-slots");
		expect(c.words).toBe(
			"No paycheck is set up yet, so there is nothing to plan around. Ask the admin to add the paychecks.",
		);
	});

	it("refuses an amount that is not whole cents", () => {
		expect(() => run({ costCents: 10.5 })).toThrow(RangeError);
		expect(() => run({ savedCents: -1 })).toThrow(RangeError);
	});
});

describe("MR-204: reviewPlan", () => {
	const facts = planning(70_000);
	const TODAY2 = d("2027-01-02"); // Dec 4, Dec 18 and Dec 31 are due; the next is Jan 15.
	const deposit = (cents: number, id = "x1") => ({
		id,
		day: d("2026-12-05"),
		cents,
		note: "",
		by: "morticia",
	});

	it("on track: what was expected by now is set aside", () => {
		const r = reviewPlan(plan({ deposits: [deposit(30_000)] }), TODAY2, facts);
		expect([r.status, r.expectedCents, r.differenceCents, r.dueCount]).toEqual(["on-track", 30_000, 0, 3]);
		expect(r.words).toBe("On track. $300.00 is set aside and the plan expected $300.00 by now.");
		expect(r.recalc).not.toBeNull();
		expect(r.nextOn).toBe(d("2027-01-15"));
	});

	it("behind: says by how much and works the plan out again, both ways", () => {
		const r = reviewPlan(plan({ deposits: [deposit(10_000)] }), TODAY2, facts);
		expect([r.status, r.differenceCents]).toEqual(["behind", -20_000]);
		expect(r.plannedFinishOn).toBe(d("2027-02-12"));
		// $500.00 to go over the 3 paychecks left up to Feb 12.
		expect(r.recalc?.keepFinish?.amountCents).toBe(16_667);
		expect(r.recalc?.keepFinish?.count).toBe(3);
		expect(r.recalc?.keepAmount).toEqual({ finishOn: d("2027-03-12"), count: 5 });
		expect(r.words).toBe(
			"$200.00 behind: $100.00 is set aside and the plan expected $300.00 by now. To be paid for by Fri, Feb 12, 2027, set aside $166.67 each paycheck from now (it was $100.00). Or keep $100.00 each paycheck and it is paid for by Fri, Mar 12, 2027.",
		);
	});

	it("ahead: the same, pointing the other way", () => {
		const r = reviewPlan(plan({ deposits: [deposit(55_000)] }), TODAY2, facts);
		expect([r.status, r.differenceCents]).toEqual(["ahead", 25_000]);
		expect(r.recalc?.keepFinish?.amountCents).toBe(1_667); // $50.00 over 3 paychecks, up
		expect(r.recalc?.keepAmount).toEqual({ finishOn: d("2027-01-15"), count: 1 });
		expect(r.words.startsWith("$250.00 ahead: $550.00 is set aside")).toBe(true);
	});

	it("within half a planned amount either way is still on track", () => {
		expect(reviewPlan(plan({ deposits: [deposit(25_000)] }), TODAY2, facts).status).toBe("on-track"); // 50.00 short = half
		expect(reviewPlan(plan({ deposits: [deposit(24_999)] }), TODAY2, facts).status).toBe("behind");
		expect(reviewPlan(plan({ deposits: [deposit(35_000)] }), TODAY2, facts).status).toBe("on-track");
		expect(reviewPlan(plan({ deposits: [deposit(35_001)] }), TODAY2, facts).status).toBe("ahead");
	});

	it("half a planned amount is rounded down, so an odd amount is behind one cent sooner", () => {
		const odd = (cents: number) => plan({ planCents: 10_001, deposits: [deposit(cents)] });
		// Three set-asides are due: $300.03 expected, half of $100.01 is $50.00 (down).
		expect(reviewPlan(odd(25_003), TODAY2, facts).status).toBe("on-track");
		expect(reviewPlan(odd(25_002), TODAY2, facts).status).toBe("behind");
		expect(reviewPlan(odd(35_003), TODAY2, facts).status).toBe("on-track");
		expect(reviewPlan(odd(35_004), TODAY2, facts).status).toBe("ahead");
	});

	it("a plan saved past its cost is done, and says by how much", () => {
		const r = reviewPlan(plan({ deposits: [deposit(70_000)] }), TODAY2, facts);
		expect([r.status, r.differenceCents, r.expectedCents]).toEqual(["done", 10_000, 60_000]);
	});

	it("a set-aside due today is not due yet: payday morning is not behind", () => {
		const r = reviewPlan(plan({ startedOn: d("2026-12-04") }), d("2026-12-04"), facts);
		expect([r.status, r.dueCount]).toEqual(["waiting", 0]);
		expect(r.words).toBe("The first set-aside is on Fri, Dec 4, 2026. $100.00 each paycheck.");
		expect(reviewPlan(plan({ startedOn: d("2026-12-04") }), d("2026-12-05"), facts).dueCount).toBe(1);
	});

	it("what was saved at the start counts toward what is expected", () => {
		const r = reviewPlan(plan({ openingCents: 20_000, deposits: [deposit(30_000)] }), TODAY2, facts);
		expect([r.expectedCents, r.status]).toEqual([50_000, "on-track"]);
		// The cost is the ceiling.
		expect(
			reviewPlan(plan({ planCents: 30_000, deposits: [deposit(10_000)] }), TODAY2, facts).expectedCents,
		).toBe(60_000);
	});

	it("done and closed plans say so and plan nothing", () => {
		const all = reviewPlan(plan({ deposits: [deposit(60_000)] }), TODAY2, facts);
		expect([all.status, all.words, all.recalc, all.nextOn]).toEqual([
			"done",
			"All saved. Nothing more to set aside.",
			null,
			null,
		]);
		const closed = reviewPlan(
			plan({ closedOn: d("2026-12-20"), deposits: [deposit(10_000)] }),
			TODAY2,
			facts,
		);
		expect([closed.status, closed.words]).toEqual([
			"closed",
			"Closed on Sun, Dec 20, 2026 with $100.00 set aside.",
		]);
	});

	it("a plan with a date recomputes toward that date; fit is judged against what the other plans leave", () => {
		const target = plan({ targetDate: d("2027-01-29"), deposits: [deposit(10_000)] });
		const r = reviewPlan(target, TODAY2, facts);
		expect(r.plannedFinishOn).toBe(d("2027-01-29"));
		// $500.00 over Jan 15 and Jan 29.
		expect(r.recalc?.keepFinish).toMatchObject({ amountCents: 25_000, count: 2, fit: "comfortable" });
		const crowded = reviewPlan(target, TODAY2, facts, [plan({ id: "other", planCents: 60_000 })]);
		expect(crowded.recalc?.keepFinish?.fit).toBe("none");
	});

	it("a finish that has gone by asks for all of it now", () => {
		const late = plan({ targetDate: d("2026-12-20"), deposits: [deposit(10_000)] });
		const r = reviewPlan(late, TODAY2, facts);
		expect(r.recalc?.keepFinish?.count).toBe(1);
		expect(r.recalc?.keepFinish?.amountCents).toBe(50_000);
	});

	it("plannedFinishOn counts the planned amounts from the start, and is null past two years", () => {
		expect(plannedFinishOn(plan(), facts)).toBe(d("2027-02-12"));
		expect(plannedFinishOn(plan({ openingCents: 60_000 }), facts)).toBe(d("2026-12-01"));
		expect(plannedFinishOn(plan({ costCents: 100_000_000, planCents: 1 }), facts)).toBeNull();
	});
});
