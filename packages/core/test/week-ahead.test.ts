import { describe, expect, it } from "vitest";
import {
	WEEK_AHEAD_DAYS,
	parseIsoDate,
	weekAhead,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type PartnerSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3 2026, 10:00 in New York.
const NOW = new Date("2026-12-03T15:00:00Z");

const bill = (id: string, day: number, amountCents: number): ForecastRecurring => ({
	id,
	name: `Name ${id}`,
	amountCents,
	schedule: { unit: "month", every: 1, day, start: d("2026-01-01"), shift: "none" },
});
const planned = (
	id: string,
	date: string,
	amountCents: number,
	over: Partial<ForecastEntry> = {},
): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "planned",
	note: `note ${id}`,
	parts: [],
	...over,
});
const snap = (
	ledger: Partial<PartnerSnapshot["ledger"]> = {},
	extra: Partial<PartnerSnapshot> = {},
): PartnerSnapshot => ({
	viewerId: "morticia",
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	freshness: { trouble: false, lastLiveOkAt: NOW.getTime() },
	tagVocabulary: { envelopes: [], owners: [] },
	ledger: { openingCents: 1_000_000, entries: [], recurring: [], moves: [], envelopes: [], ...ledger },
	...extra,
});

describe("the week ahead", () => {
	it("covers today and the six days after, in the household's day", () => {
		expect(WEEK_AHEAD_DAYS).toBe(7);
		const week = weekAhead(snap(), NOW);
		expect(week.from).toBe("2026-12-03");
		expect(week.to).toBe("2026-12-09");
		expect(week.days).toHaveLength(7);
		// 02:00 UTC on Dec 4 is still Dec 3 evening in New York.
		expect(weekAhead(snap(), new Date("2026-12-04T02:00:00Z")).from).toBe("2026-12-03");
	});

	it("counts and totals the bills of the week and files them by day", () => {
		const week = weekAhead(
			snap({
				recurring: [bill("a", 4, -30_000), bill("b", 4, -11_200), bill("c", 10, -9_999)],
				entries: [planned("p", "2026-12-08", -500)],
			}),
			NOW,
		);
		expect(week.count).toBe(3);
		expect(week.totalCents).toBe(-41_700);
		expect(week.billDays.map((day) => [day.date, day.bills.length])).toEqual([
			["2026-12-04", 2],
			["2026-12-08", 1],
		]);
		expect(week.dips).toBe(false);
	});

	it("says one line: bills, total and the lowest balance", () => {
		const quiet = weekAhead(snap(), NOW);
		expect(quiet.sentence).toBe(
			"No bills due this week; lowest balance is $10,000.00 on Thu, Dec 3, above the $500.00 cushion.",
		);
		const one = weekAhead(snap({ recurring: [bill("a", 4, -30_000)] }), NOW);
		expect(one.sentence).toBe(
			"1 bill due on Fri, Dec 4, $300.00 in all; lowest balance is $9,700.00 on Fri, Dec 4, above the $500.00 cushion.",
		);
		const many = weekAhead(snap({ recurring: [bill("a", 4, -30_000), bill("b", 6, -11_200)] }), NOW);
		expect(many.sentence.startsWith("2 bills due this week, $412.00 in all; ")).toBe(true);
		const today = weekAhead(snap({ recurring: [bill("a", 3, -30_000), bill("b", 3, -100)] }), NOW);
		expect(today.sentence.startsWith("2 bills due today, $301.00 in all; ")).toBe(true);
	});

	it("rolls an overdue bill into today and words it as due today, with the day it was due", () => {
		const week = weekAhead(snap({ entries: [planned("late", "2026-12-01", -2_500)] }), NOW);
		expect(week.count).toBe(1);
		expect(week.sentence.startsWith("1 bill due today, $25.00 in all; ")).toBe(true);
		expect(week.billDays.map((day) => [day.date, day.bills.map((b) => [b.amountCents, b.wasDue])])).toEqual([
			["2026-12-03", [[-2_500, "2026-12-01"]]],
		]);
	});

	it("says when the balance dips under the cushion, and below zero", () => {
		const under = weekAhead(snap({ openingCents: 60_000, recurring: [bill("a", 5, -20_000)] }), NOW);
		expect(under.dips).toBe(true);
		expect(under.lowest).toEqual({ date: "2026-12-05", cents: 40_000, level: "under-cushion" });
		expect(under.sentence).toBe(
			"1 bill due on Sat, Dec 5, $200.00 in all; balance dips to $400.00 on Sat, Dec 5, under the $500.00 cushion.",
		);
		const below = weekAhead(snap({ openingCents: 10_000, recurring: [bill("a", 5, -20_000)] }), NOW);
		expect(below.lowest.level).toBe("below-zero");
		expect(below.sentence).toBe(
			"1 bill due on Sat, Dec 5, $200.00 in all; balance dips below zero to −$100.00 on Sat, Dec 5.",
		);
	});

	it("keeps a private bill's amount and day and drops its name, for a Member too", () => {
		const hiddenEnvelope: Envelope = {
			id: "private-1",
			name: "Private",
			tag: "private-1",
			kind: "budget",
			cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents: 1_000 }] },
			private: true,
			createdBy: "gomez",
			builtIn: false,
		};
		const week = weekAhead(
			snap({
				envelopes: [hiddenEnvelope],
				entries: [
					planned("secret", "2026-12-05", -7_700, { parts: [{ envelopeId: "private-1", cents: -7_700 }] }),
					planned("ticked", "2026-12-06", -800, { note: "Private transaction" }),
					planned("tagged", "2026-12-07", -900, { note: "dentist #private" }),
					planned("plain", "2026-12-08", -100),
				],
			}),
			NOW,
		);
		expect(
			week.billDays.flatMap((day) => day.bills).map((b) => [b.date, b.amountCents, b.private, b.name]),
		).toEqual([
			["2026-12-05", -7_700, true, undefined],
			["2026-12-06", -800, true, undefined],
			["2026-12-07", -900, true, undefined],
			["2026-12-08", -100, false, "note plain"],
		]);
		const text = JSON.stringify(week);
		for (const word of ["secret", "ticked", "tagged", "dentist"]) expect(text).not.toContain(word);
		expect(week.totalCents).toBe(-9_500);
	});

	it("reads the forecast's own balances: reserves lower the lowest day without being bills", () => {
		const groceries: Envelope = {
			id: "groceries",
			name: "Groceries",
			tag: "groceries",
			kind: "budget",
			cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents: 20_000 }] },
			private: false,
			createdBy: "gomez",
			builtIn: true,
		};
		const week = weekAhead(snap({ openingCents: 100_000, envelopes: [groceries] }), NOW);
		expect(week.count).toBe(0);
		// The reserve is held on Friday, Dec 4.
		expect(week.lowest).toEqual({ date: "2026-12-04", cents: 80_000, level: "ok" });
	});
});
