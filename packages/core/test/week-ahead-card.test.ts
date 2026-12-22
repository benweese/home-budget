import { describe, expect, it } from "vitest";
import {
	PRIVATE_BILL_NAME,
	WEEK_CARD_BILLS,
	dashboardHome,
	parseIsoDate,
	weekAhead,
	weekAheadCard,
	type DashboardSnapshot,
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
const planned = (id: string, date: string, amountCents: number, note = `note ${id}`): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "planned",
	note,
	parts: [],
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
const cardOf = (s: PartnerSnapshot) => weekAheadCard(weekAhead(s, NOW));

describe("the This week card", () => {
	it("is quiet when nothing is due, and still says where the balance is lowest", () => {
		const card = cardOf(snap());
		expect(card.state).toBe("quiet");
		expect(card.days).toEqual([]);
		expect(card.more).toBe(0);
		expect(card.dueCents).toBe(0);
		expect(card.lowest).toEqual({
			date: "2026-12-03",
			label: "Today",
			cents: 1_000_000,
			level: "ok",
			words: "Above the cushion",
		});
	});

	it("lists the days that have a bill, soonest first, with Today named as such", () => {
		const card = cardOf(
			snap({ recurring: [bill("a", 3, -1_000), bill("b", 5, -2_000), bill("c", 5, -300)] }),
		);
		expect(card.state).toBe("bills");
		expect(card.dueCents).toBe(3_300);
		expect(card.days.map((day) => [day.label, day.bills.map((b) => [b.name, b.amountCents])])).toEqual([
			["Today", [["Name a", -1_000]]],
			[
				"Sat, Dec 5",
				[
					["Name b", -2_000],
					["Name c", -300],
				],
			],
		]);
		expect(card.more).toBe(0);
	});

	it("keeps a bill's key unique and says the day an overdue bill was really due", () => {
		const card = cardOf(snap({ entries: [planned("late", "2026-12-01", -2_500, "Water")] }));
		const [day] = card.days;
		expect(day?.label).toBe("Today");
		expect(day?.bills).toEqual([
			{ key: day?.bills.at(0)?.key, name: "Water", amountCents: -2_500, wasDue: "was due Tue, Dec 1" },
		]);
		const keys = cardOf(snap({ recurring: [bill("a", 4, -1), bill("b", 4, -2)] })).days.flatMap((x) =>
			x.bills.map((b) => b.key),
		);
		expect(new Set(keys).size).toBe(2);
	});

	it("names a private bill as private and keeps its day and amount", () => {
		const hidden: Envelope = {
			id: "secret",
			name: "Private",
			tag: "secret",
			kind: "budget",
			cadence: { kind: "weekly", amounts: [{ from: d("2025-01-01"), cents: 1_000 }] },
			private: true,
			createdBy: "gomez",
			builtIn: false,
		};
		const card = cardOf(
			snap({
				envelopes: [hidden],
				entries: [
					{
						...planned("p", "2026-12-06", -4_000, "Gift for Wednesday"),
						parts: [{ envelopeId: "secret", cents: -4_000 }],
					},
				],
			}),
		);
		expect(card.days.at(0)?.bills.map((b) => [b.name, b.amountCents])).toEqual([[PRIVATE_BILL_NAME, -4_000]]);
		expect(JSON.stringify(card)).not.toContain("Wednesday");
	});

	it("lists at most six bills and says how many more there are", () => {
		expect(WEEK_CARD_BILLS).toBe(6);
		const many = (n: number) =>
			cardOf(
				snap({ recurring: Array.from({ length: n }, (_, i) => bill(`r${String(i)}`, 4 + (i % 3), -100)) }),
			);
		const six = many(6);
		expect(six.days.flatMap((x) => x.bills)).toHaveLength(6);
		expect(six.more).toBe(0);
		const nine = many(9);
		expect(nine.days.flatMap((x) => x.bills)).toHaveLength(6);
		expect(nine.more).toBe(3);
		// The total still counts every bill.
		expect(nine.dueCents).toBe(900);
		// A day cut in the middle keeps its first bills and drops the day after it.
		const seven = many(7);
		expect(seven.days.flatMap((x) => x.bills)).toHaveLength(6);
		expect(seven.more).toBe(1);
	});

	it("adds no empty day once the list is full", () => {
		const card = cardOf(
			snap({
				recurring: [
					...Array.from({ length: 6 }, (_, i) => bill(`r${String(i)}`, 4, -100)),
					bill("z", 8, -100),
				],
			}),
		);
		expect(card.days.map((day) => day.label)).toEqual(["Fri, Dec 4"]);
		expect(card.more).toBe(1);
	});

	it("calls a bill with no name of its own a bill", () => {
		const card = cardOf(snap({ entries: [planned("bare", "2026-12-05", -700, "")] }));
		expect(card.days.at(0)?.bills.at(0)?.name).toBe("A bill");
	});

	it("says when the balance dips under the cushion, and below zero, in words as well as figures", () => {
		const under = cardOf(snap({ openingCents: 60_000, recurring: [bill("a", 5, -20_000)] }));
		expect(under.lowest).toMatchObject({
			level: "under-cushion",
			words: "Under the cushion",
			label: "Sat, Dec 5",
		});
		const below = cardOf(snap({ openingCents: 10_000, recurring: [bill("a", 5, -20_000)] }));
		expect(below.lowest).toMatchObject({ level: "below-zero", words: "Below zero", cents: -10_000 });
	});

	it("makes no judgement about the balance when the dashboard has nothing to judge", () => {
		const base = snap({ recurring: [bill("a", 4, -30_000)] });
		expect(weekAheadCard(weekAhead(base, NOW), false).lowest).toBeUndefined();
		// No paycheck set up: the verdict says nothing to judge, so the card says nothing about the lowest balance either.
		const dash: DashboardSnapshot = { ...base, escrow: [], familyLoanOwed: [] };
		const home = dashboardHome(dash, NOW);
		expect(home.verdict.tone).toBe("neutral");
		expect(home.week.lowest).toBeUndefined();
		expect(home.week.days).toHaveLength(1);
	});

	it("is on the dashboard's home, for a member too, and reads the same forecast as the week ahead", () => {
		const base = snap({ recurring: [bill("a", 4, -30_000)] });
		const dash: DashboardSnapshot = { ...base, escrow: [], familyLoanOwed: [] };
		expect(dashboardHome(dash, NOW).week).toEqual(weekAheadCard(weekAhead(base, NOW), false));
	});
});
