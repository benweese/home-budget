import { describe, expect, it } from "vitest";
import {
	BIG_BILL_CENTS,
	CUT_TRIM_BASIS_POINTS,
	isProtectedName,
	parseIsoDate,
	runwayClause,
	runwayPhrase,
	whatIf,
	whatIfCuts,
	WHAT_IF_CUTS_MAX,
	type Envelope,
	type ForecastInput,
	type ForecastRecurring,
	type Schedule,
	type WhatIfInput,
	type WhatIfScenario,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");
const monthly = (day: number): Schedule => ({
	unit: "month",
	every: 1,
	day,
	start: d("2026-01-01"),
	shift: "none",
});
/** Once, on this day (every 12 months from it). */
const once = (date: string): Schedule => ({
	unit: "month",
	every: 12,
	day: Number(date.slice(8, 10)),
	start: d(date),
	shift: "none",
});
const item = (
	id: string,
	name: string,
	amountCents: number,
	schedule: Schedule,
	over: Partial<ForecastRecurring> = {},
): ForecastRecurring => ({ id, name, amountCents, schedule, ...over });

const gomezPay = item("gp", "Gomez paycheck", 150_000, monthly(1), {
	paycheck: "paycheck",
	ownerId: "gomez",
	kind: "income",
});
const morticiaPay = item("mp", "Morticia paycheck", 150_000, monthly(15), {
	paycheck: "paycheck",
	ownerId: "morticia",
	kind: "income",
});
const lair = item("lair", "Lair upkeep", -90_000, monthly(10), { kind: "fixed" });
const stream = item("stream", "Streaming", -1_500, monthly(5), { kind: "subscription" });
const gym = item("gym", "Gym", -4_000, monthly(8), { kind: "subscription" });
const electric = item("elec", "Electric", -20_000, monthly(20), { kind: "variable bill" });
const mortgage = item("mort", "Mortgage", -100_000, monthly(3), { kind: "fixed" });
const loan = item("loan", "Loan payment", -50_000, monthly(4), { kind: "fixed" });
const household = [gomezPay, morticiaPay, lair, stream, gym, electric, mortgage, loan];

const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];
const input = (over: Partial<ForecastInput> = {}): WhatIfInput => ({
	forecast: {
		today,
		openingCents: 300_000,
		entries: [],
		recurring: household,
		envelopes: [],
		moves: [],
		...over,
	},
	people,
});
const lost: WhatIfScenario = { id: "a", kind: "job-loss", personId: "morticia", from: today };
const weekly = (id: string, name: string, cents: number, over: Partial<Envelope> = {}): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
	...over,
});

describe("what can be cut, and what never can", () => {
	it("offers subscriptions, flexible bills, big fixed bills and weekly envelopes, and never the mortgage or the loan", () => {
		const view = whatIfCuts(input({ envelopes: [weekly("groceries", "Groceries", 20_000)] }), []);
		const names = view.cuts.map((c) => c.name).sort();
		expect(names).toEqual(["Electric", "Groceries", "Gym", "Lair upkeep", "Streaming"]);
		expect(view.cuts.map((c) => c.group).sort()).toEqual([
			"big bill",
			"envelope",
			"subscription",
			"subscription",
			"variable bill",
		]);
	});

	it("never a paycheck, a transfer, an item with no kind, a set-aside, or a small fixed bill", () => {
		const view = whatIfCuts(
			input({
				recurring: [
					gomezPay,
					item("tr", "Allowance", -5_000, monthly(9), { kind: "transfer" }),
					item("nok", "Mystery", -9_000, monthly(9)),
					item("sa", "Pot", -50_000, monthly(9), { kind: "fixed", setAside: true }),
					item("small", "Crypt insurance", -(BIG_BILL_CENTS - 1), monthly(9), { kind: "fixed" }),
					item("oth", "Other thing", -5_000, monthly(9), { kind: "other" }),
					item("flex", "Manicure", -3_500, monthly(9), { kind: "flex" }),
				],
			}),
			[],
		);
		expect(view.cuts.map((c) => c.name)).toEqual(["Manicure"]);
		const exact = whatIfCuts(
			input({
				recurring: [item("big", "Crypt insurance", -BIG_BILL_CENTS, monthly(9), { kind: "fixed" })],
			}),
			[],
		);
		expect(exact.cuts.map((c) => c.name)).toEqual(["Crypt insurance"]);
	});

	it("never money named mortgage, escrow, trust, loan, rent, fund, savings or set aside", () => {
		const names = [
			"Mortgage",
			"Mortage",
			"Escrow",
			"Mortgage to trust",
			"Family loan",
			"Car loans",
			"Rent",
			"The Fund",
			"Savings plan",
			"Set-aside",
			"Set aside for taxes",
			"MortgageEscrow",
			"RentPayment",
			"LoanPayment",
			"mortgage2",
			"Mortg\u00e1ge",
			"Mortga\u0301ge",
			"mortgages",
			"rental",
			"funding",
			"Student debt",
			"Car lease",
			"Loan payoff",
			"Card pay off",
			"Roth investing",
		];
		for (const name of names) expect(isProtectedName(name)).toBe(true);
		for (const name of ["Parent teacher", "Current events", "Streaming", "Apparent hat", "Different socks"]) {
			expect(isProtectedName(name)).toBe(false);
		}
		const view = whatIfCuts(
			input({
				recurring: names.map((name, i) =>
					item(`p${String(i)}`, name, -20_000, monthly(9), { kind: "subscription" }),
				),
			}),
			[],
		);
		expect(view.cuts).toEqual([]);
		expect(view.state).toBe("nothing");
	});

	it("a long run of odd characters in a name is read in one pass", () => {
		const name = `${"-".repeat(50_000)}Loan${" ".repeat(50_000)}`;
		expect(isProtectedName(name)).toBe(true);
		expect(isProtectedName("é".repeat(10_000))).toBe(false);
	});

	it("the set search looks at every candidate, not only the twelve shown", () => {
		const subs = Array.from({ length: 15 }, (_, i) =>
			item(`s${String(i)}`, `Club ${String(i)}`, -(1_000 + i * 100), monthly(5), { kind: "subscription" }),
		);
		const r = whatIfCuts(input({ openingCents: 0, recurring: subs }), []);
		expect(r.state).toBe("closed");
		expect(r.chosen).toHaveLength(15);
		expect(r.cuts).toHaveLength(15);
		for (const c of r.chosen) expect(r.cuts.map((x) => x.id)).toContain(c.id);
		const quiet = whatIfCuts(input({ openingCents: 1_000_000, recurring: subs }), []);
		expect(quiet.cuts).toHaveLength(WHAT_IF_CUTS_MAX);
	});

	it("envelopes: weekly budgets only, never private, closed, a plan, a fund or a dated one", () => {
		const view = whatIfCuts(
			input({
				recurring: [],
				envelopes: [
					weekly("groceries", "Groceries", 20_000),
					weekly("secret", "Secret", 20_000, { private: true }),
					weekly("old", "Old", 20_000, { closedOn: d("2026-11-30") }),
					weekly("plan", "A plan", 20_000, { plan: true }),
					weekly("fund", "Rainy day", 20_000, { kind: "fund" }),
					weekly("savings", "Savings", 20_000),
					weekly("trip", "Trip", 20_000, {
						cadence: { kind: "custom", start: today, end: d("2026-12-30"), cents: 50_000 },
					}),
				],
			}),
			[],
		);
		expect(view.cuts.map((c) => c.name)).toEqual(["Groceries"]);
		expect(JSON.stringify(view)).not.toContain("Secret");
	});
});

describe("what each cut saves", () => {
	it("a subscription is all of it, a variable bill a quarter, a big bill all of it; the figures are the what-if's own", () => {
		const view = whatIfCuts(input(), []);
		const by = Object.fromEntries(view.cuts.map((c) => [c.name, c]));
		// Three bills each in the 90 days (Dec to Feb).
		expect(by["Streaming"]?.savingsCents).toBe(3 * 1_500);
		expect(by["Gym"]?.savingsCents).toBe(3 * 4_000);
		expect(by["Lair upkeep"]?.savingsCents).toBe(3 * 90_000);
		expect(by["Electric"]?.savingsCents).toBe(3 * 5_000);
		expect(by["Electric"]?.basisPoints).toBe(CUT_TRIM_BASIS_POINTS);
		expect(by["Streaming"]?.basisPoints).toBe(10_000);
		expect(by["Streaming"]?.how).toBe("Cancel it");
		expect(by["Electric"]?.how).toBe("Trim a quarter");
		for (const cut of view.cuts) {
			const tried = whatIf(input(), [cut.scenario]);
			expect(tried.scenario.endCents - tried.baseline.endCents).toBe(cut.savingsCents);
			expect(tried.scenario.runway).toEqual(cut.runway);
		}
	});

	it("about a month is the 90-day saving over 3, to the nearest cent", () => {
		const view = whatIfCuts(
			input({ recurring: [item("a", "A", -100, once("2026-12-10"), { kind: "subscription" })] }),
			[],
		);
		// $1.00 over 90 days is 33.3 cents a 30 days: 33.
		expect(view.cuts.at(0)?.savingsCents).toBe(100);
		expect(view.cuts.at(0)?.monthlyCents).toBe(33);
		const half = whatIfCuts(
			input({ recurring: [item("a", "A", -101, once("2026-12-10"), { kind: "subscription" })] }),
			[],
		);
		expect(half.cuts.at(0)?.monthlyCents).toBe(34);
		const down = whatIfCuts(
			input({ recurring: [item("a", "A", -134, once("2026-12-10"), { kind: "subscription" })] }),
			[],
		);
		// 134 * 30 / 90 = 44.67: 45.
		expect(down.cuts.at(0)?.monthlyCents).toBe(45);
		const exactHalf = whatIfCuts(
			input({ recurring: [item("a", "A", -3, once("2026-12-10"), { kind: "subscription" })] }),
			[],
		);
		// 3 * 30 / 90 = 1 exactly.
		expect(exactHalf.cuts.at(0)?.monthlyCents).toBe(1);
	});

	it("a cut that saves nothing is left out (a bill not due in the 90 days)", () => {
		const view = whatIfCuts(
			input({
				recurring: [item("far", "Annual thing", -50_000, once("2027-09-10"), { kind: "subscription" })],
			}),
			[],
		);
		expect(view.cuts).toEqual([]);
	});

	it("is ranked biggest first, ties by name, and at most twelve are kept", () => {
		const subs = Array.from({ length: 15 }, (_, i) =>
			item(`s${String(i)}`, `Sub ${String.fromCharCode(97 + i)}`, -(1_000 + (i % 3) * 100), monthly(9), {
				kind: "subscription",
			}),
		);
		const view = whatIfCuts(input({ recurring: subs }), []);
		expect(view.cuts).toHaveLength(WHAT_IF_CUTS_MAX);
		const amounts = view.cuts.map((c) => c.savingsCents);
		expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
		const tied = view.cuts.filter((c) => c.savingsCents === amounts.at(0)).map((c) => c.name);
		expect(tied).toEqual([...tied].sort());
		expect(WHAT_IF_CUTS_MAX).toBe(12);
	});

	it("an item already skipped in the scenario has nothing left to cut; one already cut saves less", () => {
		const skipped = whatIfCuts(input(), [{ id: "s", kind: "skip-bill", itemId: "gym", which: "all" }]);
		expect(skipped.cuts.map((c) => c.name)).not.toContain("Gym");
		const trimmed = whatIfCuts(input(), [
			{ id: "t", kind: "cut", target: { kind: "item", id: "elec" }, basisPoints: 2_500 },
		]);
		expect(trimmed.cuts.find((c) => c.name === "Electric")?.savingsCents).toBe(3 * 3_750);
	});
});

describe("the gap and the smallest set", () => {
	const run = (opening: number, scenarios: readonly WhatIfScenario[] = [lost]) =>
		whatIfCuts(input({ openingCents: opening }), scenarios);

	it("closed: the smallest set found brings the lowest balance to zero or more", () => {
		const r = run(300_000);
		expect(r.state).toBe("closed");
		expect(r.shortfallCents).toBe(196_500);
		expect(r.chosen.map((c) => c.name)).toEqual(["Lair upkeep"]);
		expect(r.chosenSavingsCents).toBe(270_000);
		expect(r.after?.lowest.cents).toBe(73_500);
		expect(r.leftCents).toBe(0);
		expect(r.base.scenario.lowest.cents).toBe(-196_500);
	});

	it("not closable: every cut that helps still leaves a shortfall, and it says by how much", () => {
		const r = run(100_000);
		expect(r.state).toBe("not-closable");
		expect(r.shortfallCents).toBe(396_500);
		expect(r.chosen.map((c) => c.name)).toEqual(["Lair upkeep", "Electric", "Gym", "Streaming"]);
		expect(r.chosenSavingsCents).toBe(301_500);
		expect(r.leftCents).toBe(95_000);
		expect(r.lines.map((l) => l.text).join("\n")).toContain("you would still be short by $950.00");
	});

	it("a set that brings the lowest balance to exactly zero closes the gap", () => {
		const r = run(226_500);
		expect(r.state).toBe("closed");
		expect(r.chosen.map((c) => c.name)).toEqual(["Lair upkeep"]);
		expect(r.after?.lowest.cents).toBe(0);
		expect(r.leftCents).toBe(0);
	});

	it("no shortfall: nothing has to be cut, the biggest cuts are still ranked", () => {
		const r = run(500_000);
		expect(r.state).toBe("no-shortfall");
		expect(r.shortfallCents).toBe(0);
		expect(r.chosen).toEqual([]);
		expect(r.after).toBeUndefined();
		expect(r.cuts.length).toBeGreaterThan(0);
		expect(r.lines.at(0)?.text).toMatch(/^Nothing has to be cut: you stay above zero for all 90 days/);
	});

	it("a lowest balance of exactly zero is no shortfall; one cent under is a shortfall of one cent", () => {
		const low = run(500_000).base.scenario.lowest.cents;
		expect(low).toBe(3_500);
		expect(run(500_000 - low).state).toBe("no-shortfall");
		const one = run(500_000 - low - 1);
		expect(one.shortfallCents).toBe(1);
		expect(one.state).toBe("closed");
		expect(one.chosen).toHaveLength(1);
	});

	it("nothing to cut: the household has only protected money", () => {
		const r = whatIfCuts(input({ recurring: [gomezPay, mortgage, loan], openingCents: 0 }), []);
		expect(r.state).toBe("nothing");
		expect(r.chosen).toEqual([]);
		expect(r.lines.map((l) => l.text)).toEqual([
			"I can't find anything to cut: no subscriptions, flexible bills or weekly envelopes that are not the mortgage, Escrow, a loan or savings.",
		]);
	});

	it("a shortfall that falls before any cut saves anything: none helps, and it says so", () => {
		const r = whatIfCuts(
			input({
				openingCents: 10_000,
				recurring: [
					item("m", "Mortgage", -60_000, once("2026-12-04"), { kind: "fixed" }),
					item("pay", "Paycheck", 200_000, once("2026-12-10"), { paycheck: "paycheck", kind: "income" }),
					item("sub", "Streaming", -1_500, monthly(20), { kind: "subscription" }),
				],
			}),
			[],
		);
		expect(r.state).toBe("not-closable");
		expect(r.chosen).toEqual([]);
		expect(r.leftCents).toBe(r.shortfallCents);
		expect(r.cuts.map((c) => c.name)).toEqual(["Streaming"]);
		expect(r.lines.map((l) => l.text)).toContain(
			"None of these cuts lifts your lowest balance: the money runs short before they would save anything.",
		);
	});

	it("every cut in a closing set is needed: take any one away and it no longer closes", () => {
		for (const opening of [150_000, 200_000, 250_000, 300_000, 350_000, 400_000, 450_000]) {
			const r = run(opening);
			if (r.state !== "closed") continue;
			for (const cut of r.chosen) {
				const rest = r.chosen.filter((c) => c.id !== cut.id);
				const view = whatIf(
					input({ openingCents: opening }),
					[lost, ...rest.map((c) => c.scenario)],
					WHAT_IF_CUTS_MAX + 12,
				);
				expect(view.scenario.lowest.cents).toBeLessThan(0);
			}
		}
	});

	it("the chosen set is applied on top of the scenario the question carries", () => {
		const r = whatIfCuts(input({ openingCents: 300_000 }), []);
		// With nobody losing a job there is no shortfall at all.
		expect(r.state).toBe("no-shortfall");
		const both = run(300_000, [lost, { id: "b", kind: "job-loss", personId: "gomez", from: today }]);
		expect(both.shortfallCents).toBeGreaterThan(run(300_000).shortfallCents);
	});

	it("the scenario list is capped at twelve and the cuts are added on top of those twelve", () => {
		const many: WhatIfScenario[] = Array.from({ length: 14 }, (_, i) => ({
			id: `o${String(i)}`,
			kind: "one-off",
			label: "Thing",
			amountCents: -100,
			on: d("2026-12-10"),
		}));
		const r = whatIfCuts(input(), many);
		expect(r.base.items).toHaveLength(12);
		expect(r.cuts.length).toBeGreaterThan(0);
		for (const cut of r.cuts) expect(cut.savingsCents).toBeGreaterThan(0);
	});

	it("does not change what it is given", () => {
		const given = input({ openingCents: 300_000 });
		const before = JSON.stringify([given, [lost]]);
		whatIfCuts(given, [lost]);
		expect(JSON.stringify([given, [lost]])).toBe(before);
	});

	it("says what the chosen set does in sentences with the figures as parts", () => {
		const r = run(300_000);
		const text = r.lines.map((l) => l.text);
		expect(text.at(0)).toBe("You would be short by $1,965.00 at the lowest point, on Sat, Feb 20.");
		expect(text.at(1)).toBe(
			"The smallest set I found is Lair upkeep: together they save $2,700.00 over the 90 days, and your lowest balance becomes $735.00 on Sat, Feb 20, and the money would last about 50 weeks.",
		);
		expect(text.at(2)).toBe("Biggest cuts first:");
		expect(text.at(3)).toBe(
			"1. Lair upkeep (big bill): cancel it, saving $2,700.00 over the 90 days (about $900.00 a month). Runway: about 50 weeks.",
		);
		expect(r.lines.at(0)?.parts.some((p) => typeof p !== "string")).toBe(true);
		const two = run(200_000);
		expect(two.chosen.length).toBeGreaterThan(0);
	});

	it("names two chosen cuts with 'and', three with commas", () => {
		const r = run(100_000);
		expect(r.lines.map((l) => l.text).join("\n")).toContain("(Lair upkeep, Electric, Gym and Streaming)");
		const only = whatIfCuts(
			input({
				openingCents: 0,
				recurring: [
					gomezPay,
					item("a", "Alpha", -60_000, monthly(9), { kind: "subscription" }),
					item("b", "Beta", -50_000, monthly(11), { kind: "subscription" }),
				],
			}),
			[],
		);
		expect(only.lines.map((l) => l.text).join("\n")).toMatch(
			/The smallest set I found is (Alpha and Beta|Alpha|Beta)/,
		);
	});
});

describe("runwayClause", () => {
	it("says the money would not run out, or how long it would last", () => {
		expect(runwayClause({ kind: "no-end" })).toBe("the money would not run out");
		expect(runwayClause({ kind: "weeks", weeks: 0 })).toBe("the money would last less than 1 week");
		expect(runwayClause({ kind: "weeks", weeks: 1 })).toBe("the money would last about 1 week");
		expect(runwayClause({ kind: "weeks", weeks: 9 })).toBe("the money would last about 9 weeks");
	});
});

describe("runwayPhrase", () => {
	it("says no end, less than a week, a week and weeks", () => {
		expect(runwayPhrase({ kind: "no-end" })).toBe("no end");
		expect(runwayPhrase({ kind: "weeks", weeks: 0 })).toBe("less than 1 week");
		expect(runwayPhrase({ kind: "weeks", weeks: 1 })).toBe("about 1 week");
		expect(runwayPhrase({ kind: "weeks", weeks: 2 })).toBe("about 2 weeks");
	});
});
