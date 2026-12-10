import {
	buildForecast,
	checkCashFlow,
	mortgagePot,
	parseIsoDate,
	type ForecastEntry,
	type ForecastInput,
	type MortgageKind,
} from "@home-budget/core";
import {
	accountBalances,
	demoToday,
	entryRecords,
	envelopes,
	moves,
	recurring,
	settings,
} from "@home-budget/mocks";
import { describe, expect, test } from "vitest";
import { client, ok, seedApi } from "./helpers.ts";

seedApi();

// The expected forecast is built straight from the mock records (not through the database or `db/map.ts`): the
// ids the seed gives, the pot kinds, the opening balance and the set-aside setting, then core's `buildForecast`.
const pad = (n: number): string => String(n).padStart(3, "0");
const recurringId = (name: string): string => {
	const index = recurring.findIndex((r) => r.name === name);
	if (index < 0) throw new Error(`No recurring item ${name}`);
	return `recurring-${pad(index + 1)}`;
};
const potKind = (
	movementKind: string | undefined,
	recurringName: string | undefined,
): MortgageKind | undefined => {
	if (movementKind === "mortgage borrow") return "borrow";
	if (movementKind === "mortgage payback") return "payback";
	return recurringName === "Mortgage set-aside" ? "set-aside" : undefined;
};

const expectedInput: ForecastInput = {
	today: demoToday,
	openingCents: accountBalances.checking.balanceCents,
	entries: entryRecords.map((r): ForecastEntry => {
		const mortgage = potKind(r.movementKind, r.recurring);
		return {
			id: r.id,
			date: r.date,
			amountCents: r.amountCents,
			status: r.status,
			note: r.note,
			parts: r.parts,
			...(r.recurring === undefined
				? {}
				: { recurring: { itemId: recurringId(r.recurring), scheduled: r.scheduledDate ?? r.date } }),
			...(mortgage === undefined ? {} : { mortgage }),
		};
	}),
	recurring: recurring.map((r) => ({
		id: recurringId(r.name),
		name: r.name,
		amountCents: r.amountCents,
		schedule: r.schedule,
		...(r.paycheck === undefined ? {} : { paycheck: r.paycheck }),
		...(r.name === "Mortgage set-aside" ? { setAside: true } : {}),
	})),
	envelopes,
	moves,
	setAside: [{ from: parseIsoDate("2026-01-01"), cents: settings.setAsideCents }],
	// The Escrow is the mortgage for a month: the forecast splits it across the paychecks (MR-181).
	mortgageMonthly: [{ from: parseIsoDate("2026-01-01"), cents: settings.escrowCents }],
};
const expected = buildForecast(expectedInput);

describe("the API's forecast equals core's buildForecast over the seed", () => {
	test("every day: ending balance, change, flags and the lines that make it up", async () => {
		const res = await client("gomez").api.forecast.$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body.openingCents).toBe(expected.openingCents);
		expect(body.days.map((d) => [d.date, d.endingCents])).toEqual(
			expected.days.map((d) => [d.date, d.endingCents]),
		);
		expect(body.days.map((d) => d.changeCents)).toEqual(expected.days.map((d) => d.changeCents));
		for (const [i, day] of expected.days.entries()) {
			const got = body.days.at(i);
			expect(got?.flags, day.date).toEqual({
				today: day.flags.today,
				payday: day.flags.payday,
				mortgagePayday: day.flags.mortgagePayday,
				weekend: day.flags.weekend,
				holiday: day.flags.holiday ?? null,
			});
			// Lines of one kind come in the order the envelopes and entries were read: compare them as sets.
			const pairs = (lines: readonly { kind: string; amountCents: number }[] | undefined) =>
				(lines ?? []).map((l) => `${l.kind} ${String(l.amountCents)}`).sort();
			expect(pairs(got?.lines), day.date).toEqual(pairs(day.lines));
		}
	});

	test("matches the numbers worked by hand for today and the first payday", async () => {
		const res = await client("morticia").api.forecast.$get({ query: { days: "3" } });
		const [today, payday] = ok(res, await res.json()).days;
		// The bank's 4,821.50, less the Raven's Roost (pending) and the train set (charged), both past due and counted
		// today, less the custom envelope's reserve (train set 271.00). The gift fund holds nothing back: its money is in
		// savings. The weekly envelopes hold this week's money on its Friday, Dec 4, not today.
		expect(today?.endingCents).toBe(482_150 - 2_650 - 12_900 - 27_100);
		expect(today?.endingCents).toBe(439_500);
		// Dec 4: the dividends in (an entry), the set-aside out (an entry too: the schedule adds nothing twice), and the
		// weekly envelopes' money held on the Friday (Groceries 127.60, Shopping 58.00, Eating out 48.50).
		expect(payday?.endingCents).toBe(439_500 + 310_000 - 72_500 - 12_760 - 5_800 - 4_850);
		expect(payday?.endingCents).toBe(653_590);
	});

	test("a Member and an Admin get the same numbers (only a private envelope's tag in a note differs)", async () => {
		const [a, m] = await Promise.all([
			client("gomez").api.forecast.$get({ query: {} }),
			client("morticia").api.forecast.$get({ query: {} }),
		]);
		const admin = ok(a, await a.json());
		const member = ok(m, await m.json());
		const numbers = (days: typeof admin.days) =>
			days.map((d) => [d.date, d.endingCents, d.changeCents, d.lines.map((l) => l.amountCents)]);
		expect(numbers(member.days)).toEqual(numbers(admin.days));
		expect({ ...member, days: [] }).toEqual({ ...admin, days: [] });
		const label = (body: typeof admin) => body.days.at(0)?.lines.find((l) => l.refId === "entry-004")?.label;
		expect(label(admin)).toBe("Model Rail Emporium #trains");
		expect(label(member)).toBe("Model Rail Emporium #private");
	});

	test("the shifted January payday: the set-aside entry stands for it, so the schedule doesn't add another", async () => {
		const res = await client("gomez").api.forecast.$get({ query: {} });
		const days = ok(res, await res.json()).days;
		const dec31 = days.find((d) => d.date === "2026-12-31");
		expect(dec31?.flags).toMatchObject({ payday: true, mortgagePayday: true });
		expect(dec31?.lines.filter((l) => l.label === "Mortgage set-aside")).toHaveLength(1);
		expect(days.find((d) => d.date === "2027-01-01")?.flags.holiday).toBe("New Year's Day");
	});

	test("the pot and the spend check read the same facts the API's mortgage route does", async () => {
		const at = parseIsoDate("2026-12-18");
		const forecast = buildForecast({ ...expectedInput, today: at });
		const pot = mortgagePot(forecast.mortgage.entries, at, forecast.mortgage.shifts);
		const res = await client("morticia", { now: "2026-12-18T15:00:00Z" }).api.mortgage.$get({ query: {} });
		expect(ok(res, await res.json()).potCents).toBe(pot);
		// Sanity: the forecast supports the cash-flow check a Member's "Can I spend this?" page will run.
		expect(checkCashFlow(1_000, at, at, 50_000, forecast.balances, forecast.mortgage).status).toBeTypeOf(
			"string",
		);
	});
});
