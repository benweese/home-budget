import { describe, expect, it } from "vitest";
import {
	mortgageSetAsideEnds,
	parseIsoDate,
	type MovementRow,
	type RetireInput,
	type RetireItem,
	type Schedule,
} from "../src/index.ts";

const d = parseIsoDate;
const friday: Schedule = { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" };
const item = (id: string, name: string, amountCents: number, over: Partial<RetireItem> = {}): RetireItem => ({
	id,
	name,
	amountCents,
	schedule: friday,
	...over,
});
const pay = item("pay", "Gomez's dividends", 310_000, { paycheck: "mortgage paycheck" });
const input = (over: Partial<RetireInput> = {}): RetireInput => ({
	today: d("2026-12-10"),
	items: [pay, item("a", "Mortgage set-aside", -72_500), item("b", "Mortage to trust", -72_500)],
	escrow: [{ from: d("2026-01-01"), cents: 150_000 }],
	movements: [],
	mortgageWords: ["mortgage", "mortage"],
	...over,
});

describe("mortgageSetAsideEnds", () => {
	it("ends each set-aside item the day before today, and leaves the paycheck and other bills alone", () => {
		const out = mortgageSetAsideEnds(input({ items: [...input().items, item("c", "Water bill", -4_000)] }));
		expect(out).toEqual([
			{ id: "a", endOn: "2026-12-09" },
			{ id: "b", endOn: "2026-12-09" },
		]);
	});

	it("does nothing while the Escrow isn't in force today (not set, $0, off, or starting later)", () => {
		expect(mortgageSetAsideEnds(input({ escrow: [] }))).toEqual([]);
		expect(mortgageSetAsideEnds(input({ escrow: [{ from: d("2026-01-01"), cents: 0 }] }))).toEqual([]);
		expect(mortgageSetAsideEnds(input({ escrow: [{ from: d("2026-12-11"), cents: 150_000 }] }))).toEqual([]);
		expect(
			mortgageSetAsideEnds(
				input({
					escrow: [
						{ from: d("2026-01-01"), cents: 150_000 },
						{ from: d("2026-12-01"), cents: 0, off: true },
					],
				}),
			),
		).toEqual([]);
	});

	it("keeps the set-asides when no paycheck of $2,000 or more is still running", () => {
		const small = item("pay", "Side job", 199_999, { paycheck: "paycheck" });
		expect(mortgageSetAsideEnds(input({ items: [small, ...input().items.slice(1)] }))).toEqual([]);
		const ended = item("pay", "Gomez's dividends", 310_000, {
			paycheck: "paycheck",
			schedule: { ...friday, end: d("2026-12-09") },
		});
		expect(mortgageSetAsideEnds(input({ items: [ended, ...input().items.slice(1)] }))).toEqual([]);
		const lastDay = { ...ended, schedule: { ...friday, end: d("2026-12-10") } };
		expect(mortgageSetAsideEnds(input({ items: [lastDay, ...input().items.slice(1)] }))).toEqual([]);
		const notPay = item("pay", "Gomez's dividends", 310_000);
		expect(mortgageSetAsideEnds(input({ items: [notPay, ...input().items.slice(1)] }))).toEqual([]);
		const exact = item("pay", "Gomez's dividends", 200_000, { paycheck: "paycheck" });
		expect(mortgageSetAsideEnds(input({ items: [exact, ...input().items.slice(1)] }))).toHaveLength(2);
	});

	it("counts on a paycheck only if it falls in the next 62 days and runs at least that long", () => {
		const items = (over: Partial<RetireItem>) => [{ ...pay, ...over }, ...input().items.slice(1)];
		// Ends in a few days, or only just past the horizon's start: later months would have neither.
		expect(
			mortgageSetAsideEnds(input({ items: items({ schedule: { ...friday, end: d("2026-12-14") } }) })),
		).toEqual([]);
		expect(
			mortgageSetAsideEnds(input({ items: items({ schedule: { ...friday, end: d("2027-02-09") } }) })),
		).toEqual([]);
		expect(
			mortgageSetAsideEnds(input({ items: items({ schedule: { ...friday, end: d("2027-02-10") } }) })),
		).toHaveLength(2);
		// Starts months out: nothing falls in the horizon yet.
		expect(
			mortgageSetAsideEnds(input({ items: items({ schedule: { ...friday, start: d("2027-06-04") } }) })),
		).toEqual([]);
		// One that falls once a year, outside the window.
		const yearly: Schedule = { unit: "month", every: 12, day: 1, start: d("2020-06-01"), shift: "before" };
		expect(mortgageSetAsideEnds(input({ items: items({ schedule: yearly }) }))).toEqual([]);
	});

	it("leaves an item that already ends on or before that day, and shortens one that ends later", () => {
		const items = [
			pay,
			item("past", "Mortgage set-aside", -1, { schedule: { ...friday, end: d("2026-12-09") } }),
			item("older", "Mortgage set-aside", -1, { schedule: { ...friday, end: d("2026-06-30") } }),
			item("later", "Mortgage set-aside", -1, { schedule: { ...friday, end: d("2027-06-30") } }),
			item("today", "Mortgage set-aside", -1, { schedule: { ...friday, end: d("2026-12-10") } }),
		];
		expect(mortgageSetAsideEnds(input({ items }))).toEqual([
			{ id: "later", endOn: "2026-12-09", was: "2027-06-30" },
			{ id: "today", endOn: "2026-12-09", was: "2026-12-10" },
		]);
	});

	it("never ends an item before it starts: one that starts later ends on its first day", () => {
		const soon = item("soon", "Mortgage set-aside", -1, { schedule: { ...friday, start: d("2026-12-20") } });
		expect(mortgageSetAsideEnds(input({ items: [pay, soon] }))).toEqual([
			{ id: "soon", endOn: "2026-12-20" },
		]);
		const sameDay = item("same", "Mortgage set-aside", -1, {
			schedule: { ...friday, start: d("2026-12-10") },
		});
		expect(mortgageSetAsideEnds(input({ items: [pay, sameDay] }))).toEqual([
			{ id: "same", endOn: "2026-12-10" },
		]);
		const yesterdayStart = item("y", "Mortgage set-aside", -1, {
			schedule: { ...friday, start: d("2026-12-09") },
		});
		expect(mortgageSetAsideEnds(input({ items: [pay, yesterdayStart] }))).toEqual([
			{ id: "y", endOn: "2026-12-09" },
		]);
	});

	it("reads an item the way the pot does: money in, and a borrow or payback movement, are not set-asides", () => {
		const movements: MovementRow[] = [{ match: "payment to mortgage", moneyOut: "mortgage payback" }];
		const items = [
			pay,
			item("in", "Mortgage refund", 5_000),
			item("payback", "Payment to mortgage", -2_000),
			item("a", "Mortgage set-aside", -72_500),
		];
		expect(mortgageSetAsideEnds(input({ items, movements })).map((e) => e.id)).toEqual(["a"]);
	});

	it("is done once ended: asking again finds nothing", () => {
		const first = mortgageSetAsideEnds(input());
		const ended = input().items.map((i) => {
			const e = first.find((x) => x.id === i.id);
			return e === undefined ? i : { ...i, schedule: { ...i.schedule, end: e.endOn } };
		});
		expect(mortgageSetAsideEnds(input({ items: ended }))).toEqual([]);
	});
});
