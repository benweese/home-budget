/**
 * Cross-feature consistency: every page and tool that shows a balance, a lowest day, a cushion dip or a spend answer for the
 * same household and the same day has to show the same number. Each household here is generated (a seeded generator, so a
 * failure replays), built from made-up Addams-style data, and every feature below is asked about it. The forecast
 * (`buildForecast`) is the one source; these tests catch a feature that starts rolling its own.
 */

import { describe, expect, it } from "vitest";
import {
	addDays,
	billCalendar,
	buildForecast,
	dashboardAddCharge,
	dashboardHome,
	daysUnder,
	ledgerView,
	lowBalanceWarning,
	parseIsoDate,
	partnerCheck,
	partnerHome,
	planBorrow,
	scariestDay,
	spendHorizon,
	upcomingBills,
	weekAhead,
	whatIf,
	type DashboardSnapshot,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type LedgerSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
const HOUR = 3_600_000;
// Thu Dec 3 2026, 10:00 in New York (UTC-5).
const now = new Date("2026-12-03T15:00:00Z");
const today = d("2026-12-03");

/** mulberry32: a tiny seeded generator, so a failing household replays from its seed. */
function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
}

const weeklyGroceries: Envelope = {
	id: "groceries",
	name: "Groceries",
	tag: "groceries",
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents: 22_500 }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
};

function household(seed: number, viewerId = "gomez"): DashboardSnapshot {
	const r = rng(seed);
	const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
	const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
	const entries: ForecastEntry[] = [];
	for (let i = 0; i < int(0, 8); i++) {
		const status = pick(["planned", "charged", "pending", "posted"] as const);
		const amountCents = -int(100, 40_000);
		entries.push({
			id: `e${String(i)}`,
			date: addDays(today, int(-6, 20)),
			amountCents,
			status,
			note: `Charge ${String(i)}`,
			parts: r() < 0.4 ? [{ envelopeId: "groceries", cents: amountCents }] : [],
		});
	}
	const recurring: ForecastRecurring[] = [
		{
			id: "pay",
			name: "Paycheck",
			amountCents: int(150_000, 400_000),
			paycheck: "paycheck",
			schedule: {
				unit: "week",
				every: 2,
				weekday: pick([1, 2, 3, 4, 5] as const),
				start: d("2026-01-02"),
				shift: "before",
			},
		},
	];
	for (let i = 0; i < int(1, 4); i++) {
		recurring.push({
			id: `bill${String(i)}`,
			name: `Bill ${String(i)}`,
			amountCents: -int(2_000, 120_000),
			schedule: { unit: "month", every: 1, day: int(1, 28), start: d("2026-01-01"), shift: "after" },
		});
	}
	return {
		viewerId,
		people: [
			{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
			{ id: "morticia", name: "Morticia", role: "member", avatar: null },
		],
		timeZone: "America/New_York",
		cushionCents: int(0, 200_000),
		freshness: { mode: "live", lastLiveOkAt: now.getTime() - 5 * HOUR, needsReauth: false },
		tagVocabulary: { envelopes: [], owners: [] },
		escrow: [],
		familyLoanOwed: [],
		ledger: {
			openingCents: int(-20_000, 600_000),
			entries,
			recurring,
			moves: [],
			envelopes: [weeklyGroceries],
		},
	} as unknown as DashboardSnapshot;
}

const seen = <T>(items: readonly T[]): readonly T[] => {
	expect(items.length).toBeGreaterThan(0);
	return items;
};

const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);

describe("one balance per day, whoever asks", () => {
	it.each(SEEDS)(
		"seed %i: dashboard, week ahead, bill calendar and upcoming bills agree with the forecast",
		(seed) => {
			const snap = household(seed);
			const forecast = buildForecast({ ...snap.ledger, today });
			const truth = new Map(forecast.days.map((day) => [day.date, day.endingCents]));
			const home = dashboardHome(snap, now);

			expect(home.numbers.checkingCents).toBe(forecast.days.at(0)?.endingCents);
			expect(home.numbers.scariest).toEqual(scariestDay(forecast));
			for (const point of seen(home.chart.points)) expect(point.cents).toBe(truth.get(point.date));

			const week = weekAhead(snap, now);
			for (const day of seen(week.days)) expect(day.endingCents).toBe(truth.get(day.date));
			expect(week.lowest.cents).toBe(Math.min(...week.days.map((day) => day.endingCents)));

			const month = billCalendar(snap, now);
			for (const day of seen(month.days)) {
				if (day.endingCents !== undefined) expect(day.endingCents).toBe(truth.get(day.date));
			}

			const bills = upcomingBills(forecast, today, addDays(today, 29), { cushionCents: snap.cushionCents });
			for (const day of seen(bills.days)) expect(day.endingCents).toBe(truth.get(day.date));
		},
	);

	it.each(SEEDS)("seed %i: Partner and Admin see the same checking balance", (seed) => {
		const admin = household(seed, "gomez");
		const member = household(seed, "morticia");
		const forecast = buildForecast({ ...admin.ledger, today });
		const adminHome = dashboardHome(admin, now);
		const memberHome = partnerHome(member, now);
		expect(adminHome.numbers.checkingCents).toBe(forecast.days.at(0)?.endingCents);
		expect(memberHome.checkingCents).toBe(forecast.days.at(0)?.endingCents);
	});

	it.each(SEEDS)("seed %i: a what-if with no changes is the forecast", (seed) => {
		const snap = household(seed);
		const forecast = buildForecast({ ...snap.ledger, today });
		const view = whatIf({ forecast: { ...snap.ledger, today }, people: [] }, []);
		seen(view.points).forEach((point, i) => {
			expect(point.baselineCents).toBe(forecast.days.at(i)?.endingCents);
			expect(point.scenarioCents).toBe(point.baselineCents);
		});
	});
});

/** The same household with its cushion set to exactly one forecast day's balance, so "at the cushion" is tested too. */
function cushionOnADay(seed: number): DashboardSnapshot {
	const snap = household(seed);
	const forecast = buildForecast({ ...snap.ledger, today });
	const day = forecast.days.at(1 + (seed % 10));
	return { ...snap, cushionCents: Math.max(0, day?.endingCents ?? 0) };
}

describe("the cushion means one thing", () => {
	it.each(SEEDS.flatMap((seed) => [[seed, false] as const, [seed, true] as const]))(
		"seed %i (cushion on a day: %s): the low-balance warning, the chart and the danger count name the same first dip",
		(seed, onADay) => {
			const snap = onADay ? cushionOnADay(seed) : household(seed);
			const forecast = buildForecast({ ...snap.ledger, today });
			const home = dashboardHome(snap, now);
			if (home.freshness.stale || home.verdict.noVerdict !== undefined) {
				return;
			}
			const result = lowBalanceWarning(snap, now, { cushionCents: snap.cushionCents, lookAheadDays: 14 });
			const firstUnder = forecast.days.slice(0, 15).find((day) => day.endingCents < snap.cushionCents);
			if (firstUnder === undefined) {
				expect(result.kind).toBe("clear");
			} else {
				if (result.kind !== "dip") throw new Error(`expected a dip on ${firstUnder.date}`);
				expect(result.dip.date).toBe(firstUnder.date);
				expect(result.dip.balanceCents).toBe(firstUnder.endingCents);
				expect(result.dip.shortfallCents).toBe(snap.cushionCents - firstUnder.endingCents);
			}
			expect(home.chart.points.filter((p) => p.underCushion).map((p) => p.date)).toEqual(
				daysUnder(forecast, snap.cushionCents).map((b) => b.date),
			);
		},
	);
});

describe("Can I spend agrees with the forecast", () => {
	const roomOf = (snap: DashboardSnapshot): number => {
		const forecast = buildForecast({ ...snap.ledger, today });
		const horizon = spendHorizon(today);
		const lowest = Math.min(...forecast.balances.filter((b) => b.date <= horizon).map((b) => b.cents));
		return Math.max(0, lowest - snap.cushionCents);
	};
	const answerFor = (snap: DashboardSnapshot, cents: number): string => {
		const result = partnerCheck(snap, { amountCents: cents, note: "Test", date: today, noTax: true }, now);
		if (!("ok" in result) || !result.ok) throw new Error("expected an answer");
		return result.answer;
	};

	it.each(SEEDS)("seed %i: the most you can spend is exactly the room above the cushion", (seed) => {
		const snap = household(seed);
		const home = dashboardHome(snap, now);
		if (home.freshness.stale) return;
		const room = roomOf(snap);
		if (room > 0) expect(answerFor(snap, room)).toBe("yes");
		expect(answerFor(snap, room + 1)).not.toBe("yes");
	});

	it.each(SEEDS)("seed %i: the dashboard's add form and the borrow plan read the same room", (seed) => {
		const snap = household(seed);
		const room = roomOf(snap);
		const plan = planBorrow(snap.ledger, today, snap.cushionCents, { date: today, cents: 100 });
		expect(plan.spendRoomBeforeCents).toBe(room);
		if (room > 0) {
			const added = dashboardAddCharge(snap, { amountCents: room, note: "Test", date: today }, now);
			expect(added.kind).toBe("write");
		}
	});
});

describe("the Lynx Ledger shows the forecast's balances", () => {
	it.each(SEEDS)("seed %i: every column's end of day is the forecast's for that day", (seed) => {
		const snap = household(seed);
		const forecast = buildForecast({ ...snap.ledger, today });
		const truth = new Map(forecast.days.map((day) => [day.date, day.endingCents]));
		const ledger = { ...snap, entryFacts: [] } as unknown as LedgerSnapshot;
		for (const offset of [0, 3, 9, 20]) {
			const view = ledgerView(ledger, now, addDays(today, offset));
			for (const column of seen(view.columns)) {
				if (column.end === undefined || column.key < today) continue;
				expect(column.end.cents).toBe(truth.get(column.key));
			}
		}
	});
});
