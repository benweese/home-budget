import { parseIsoDate, type LowBalanceDip } from "@home-budget/core";
import { describe, expect, test } from "vitest";
import { LOW_BALANCE_MAX_CAUSES, lowBalanceText, whenWords } from "../../src/discord/low-balance.ts";

const dip = (over: Partial<LowBalanceDip> = {}): LowBalanceDip => ({
	date: parseIsoDate("2026-12-10"),
	balanceCents: 38_000,
	daysAway: 3,
	shortfallCents: 12_000,
	alreadyBelow: false,
	causes: [{ amountCents: -25_000, name: "Water bill" }],
	...over,
});

describe("the days", () => {
	test("today, tomorrow, then a count", () => {
		expect([0, 1, 2, 5, 14].map(whenWords)).toEqual([
			"today",
			"tomorrow",
			"in 2 days",
			"in 5 days",
			"in 14 days",
		]);
	});
});

describe("the alert's words", () => {
	test("one bill: the day, the balance, the cushion, the bill and what to do", () => {
		expect(lowBalanceText(dip(), 50_000)).toBe(
			[
				"⚠️ Balance dips to $380.00 on Thu, Dec 10 (in 3 days), under your $500.00 cushion.",
				"Behind it: Water bill −$250.00.",
				"Move money or push a bill.",
			].join("\n"),
		);
	});

	test("a balance below zero is red-minus, never a bare number", () => {
		expect(
			lowBalanceText(dip({ balanceCents: -1_250 }), 0)
				.split("\n")
				.at(0),
		).toBe("⚠️ Balance dips to −$12.50 on Thu, Dec 10 (in 3 days), under your $0.00 cushion.");
	});

	test("two bills read with 'and'; three with commas; more are counted, never listed", () => {
		const causes = [
			{ amountCents: -30_000, name: "Rent" },
			{ amountCents: -20_000, name: "Water bill" },
			{ amountCents: -10_000 },
			{ amountCents: -5_000, name: "Manicure" },
			{ amountCents: -1_000, name: "Allowance" },
		];
		const behind = (n: number) =>
			lowBalanceText(dip({ causes: causes.slice(0, n) }), 50_000)
				.split("\n")
				.at(1);
		expect(LOW_BALANCE_MAX_CAUSES).toBe(3);
		expect(behind(2)).toBe("Behind it: Rent −$300.00 and Water bill −$200.00.");
		expect(behind(3)).toBe("Behind it: Rent −$300.00, Water bill −$200.00 and a private bill −$100.00.");
		expect(behind(4)).toBe(
			"Behind it: Rent −$300.00, Water bill −$200.00, a private bill −$100.00 and 1 more.",
		);
		expect(behind(5)).toBe(
			"Behind it: Rent −$300.00, Water bill −$200.00, a private bill −$100.00 and 2 more.",
		);
	});

	test("a private bill shows its amount and the words 'a private bill', never a name", () => {
		const text = lowBalanceText(dip({ causes: [{ amountCents: -7_000 }] }), 50_000);
		expect(text).toContain("Behind it: a private bill −$70.00.");
		expect(text).not.toMatch(/undefined/);
	});

	test("a balance already under the cushion says so instead of blaming a bill", () => {
		const text = lowBalanceText(dip({ alreadyBelow: true, causes: [], daysAway: 0 }), 50_000);
		expect(text).toBe(
			[
				"⚠️ Balance dips to $380.00 on Thu, Dec 10 (today), under your $500.00 cushion.",
				"It is already under the cushion going into that day.",
				"Move money or push a bill.",
			].join("\n"),
		);
	});

	test("no bill named (only held-back money) leaves the middle line out", () => {
		expect(lowBalanceText(dip({ causes: [] }), 50_000).split("\n")).toHaveLength(2);
	});

	test("a name that Discord would turn into bold, a link or a ping is shown as written, and cut to one short line", () => {
		const text = lowBalanceText(
			dip({ causes: [{ amountCents: -25_000, name: "**@everyone** [x](http://e.example)\nsecond line" }] }),
			50_000,
		);
		expect(text.split("\n")).toHaveLength(3);
		expect(text).not.toMatch(/(^|[^\\])@everyone/);
		expect(text).not.toMatch(/(^|[^\\])\*\*/);
	});

	test("it stays far under Discord's limit", () => {
		const long = "x".repeat(500);
		const causes = Array.from({ length: 30 }, () => ({ amountCents: -100, name: long }));
		expect(lowBalanceText(dip({ causes }), 50_000).length).toBeLessThan(1_000);
	});
});
