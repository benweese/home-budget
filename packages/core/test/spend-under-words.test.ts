import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../src/index.ts";
import { underWords } from "../src/partner.ts";
import type { CashFlowResult } from "../src/spend.ts";

const ask = (shortfall: number, alreadyUnder: number): Extract<CashFlowResult, { status: "ask" }> => ({
	status: "ask",
	horizon: parseIsoDate("2027-01-15"),
	lowest: { date: parseIsoDate("2026-12-21"), cents: 10_000 - shortfall },
	shortfall,
	alreadyUnder,
	needBy: parseIsoDate("2026-12-21"),
	pot: 400_000,
});

describe("underWords: why an ask needs what it does", () => {
	it("says the day is already under the cushion and the purchase comes on top", () => {
		// A day that ends $25.94 with a $100.00 cushion is $74.06 under; a $182.33 purchase on top is $256.39.
		expect(underWords(ask(25_639, 7_406), 10_000)).toBe(
			" Mon, Dec 21 is already $74.06 under the $100.00 cushion, plus $182.33 for this.",
		);
	});

	it("says nothing when the day was at or above the cushion before the purchase", () => {
		expect(underWords(ask(18_233, 0), 10_000)).toBe("");
	});
});
