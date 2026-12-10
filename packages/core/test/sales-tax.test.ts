import { describe, expect, it } from "vitest";
import {
	DEFAULT_SALES_TAX_BP,
	MAX_SALES_TAX_BP,
	priceWithTax,
	salesTaxCents,
	salesTaxLine,
	salesTaxRateFrom,
	salesTaxRateText,
} from "../src/index.ts";

describe("salesTaxCents (MR-182): whole cents, half a cent rounds up", () => {
	it.each([
		// price, rate in basis points, tax
		[1250, 725, 91], // 90.625 rounds up to 91
		[1000, 725, 73], // 72.5 is exactly half: up
		[1, 725, 0], // 0.0725 rounds down
		[7, 725, 1], // 0.5075 rounds up
		[6, 725, 0], // 0.435 rounds down
		[69, 725, 5], // 5.0025
		[200, 725, 15], // 14.5 exactly half: up
		[100, 725, 7], // 7.25 down
		[2000, 725, 145], // exact, no rounding
		[4000, 725, 290],
		[199, 500, 10], // 9.95 up
		[10, 500, 1], // 0.5 exactly half: up
		[9, 500, 0], // 0.45 down
		[1000, 0, 0],
		[0, 725, 0],
		[100_000_000, 725, 7_250_000], // $1,000,000.00
		[1_000_000_000, 2500, 250_000_000], // the biggest price and rate
	])("%i cents at %i bp is %i cents of tax", (price, rate, tax) => {
		expect(salesTaxCents(price, rate)).toBe(tax);
	});

	it("never rounds a half cent down: every exact half in a sweep goes up", () => {
		// 50 bp (0.5%) on 1 cent-steps: tax is exactly half a cent when price*50 % 10000 === 5000, i.e. price = 100, 300, ...
		for (let price = 100; price <= 2100; price += 200) {
			expect(salesTaxCents(price, 50)).toBe((price * 50 + 5000) / 10_000);
		}
	});

	it("is never negative and never more than the price at the biggest rate", () => {
		for (const price of [0, 1, 99, 100, 12_345]) {
			const tax = salesTaxCents(price, MAX_SALES_TAX_BP);
			expect(tax).toBeGreaterThanOrEqual(0);
			expect(tax).toBeLessThanOrEqual(price);
		}
	});

	it("refuses a price or rate that is not whole and in range", () => {
		expect(() => salesTaxCents(-1, 725)).toThrow(RangeError);
		expect(() => salesTaxCents(12.5, 725)).toThrow(RangeError);
		expect(() => salesTaxCents(Number.NaN, 725)).toThrow(RangeError);
		expect(() => salesTaxCents(100, -1)).toThrow(RangeError);
		expect(() => salesTaxCents(100, 7.25)).toThrow(RangeError);
		expect(() => salesTaxCents(100, MAX_SALES_TAX_BP + 1)).toThrow(RangeError);
		expect(() => salesTaxCents(Number.MAX_SAFE_INTEGER, 725)).toThrow(RangeError);
	});

	it("accepts the biggest rate and refuses one past it", () => {
		expect(salesTaxCents(100, MAX_SALES_TAX_BP)).toBe(25);
	});
});

describe("priceWithTax", () => {
	it("adds the tax to the price", () => {
		expect(priceWithTax(1250, DEFAULT_SALES_TAX_BP, false)).toEqual({
			kind: "taxed",
			priceCents: 1250,
			taxCents: 91,
			totalCents: 1341,
			rateBp: 725,
		});
	});

	it("no tax: the total is the price", () => {
		expect(priceWithTax(1250, 725, true)).toEqual({
			kind: "exempt",
			priceCents: 1250,
			taxCents: 0,
			totalCents: 1250,
			rateBp: 725,
		});
	});

	it("a rate of 0 is its own state, whatever is ticked", () => {
		expect(priceWithTax(1250, 0, false).kind).toBe("none");
		expect(priceWithTax(1250, 0, true).kind).toBe("none");
		expect(priceWithTax(1250, 0, false).totalCents).toBe(1250);
	});

	it("a price so small the tax rounds to nothing is still taxed (kind taxed, 0 cents)", () => {
		expect(priceWithTax(1, 725, false)).toMatchObject({ kind: "taxed", taxCents: 0, totalCents: 1 });
	});
});

describe("priceWithTax", () => {
	it("checks the price even when the tax is turned off, so a purchase too big to tax is too big either way", () => {
		expect(() => priceWithTax(2_000_000_000, 725, true)).toThrow(RangeError);
		expect(() => priceWithTax(-1, 725, true)).toThrow(RangeError);
		expect(priceWithTax(1_000_000_000, 725, true).kind).toBe("exempt");
	});
});

describe("salesTaxRateText and salesTaxRateFrom", () => {
	it.each([
		[725, "7.25%"],
		[700, "7%"],
		[750, "7.5%"],
		[5, "0.05%"],
		[0, "0%"],
		[2500, "25%"],
	])("%i bp reads %s", (bp, text) => {
		expect(salesTaxRateText(bp)).toBe(text);
	});

	it("reads a stored value, and falls back to the default for none or one it can't read", () => {
		expect(salesTaxRateFrom("700")).toEqual({ rateBp: 700 });
		expect(salesTaxRateFrom("0")).toEqual({ rateBp: 0 });
		// The top rate is a rate, and leading zeros don't change a number (five digits is as long as a stored rate gets).
		expect(salesTaxRateFrom("2500")).toEqual({ rateBp: 2500 });
		expect(salesTaxRateFrom("02500")).toEqual({ rateBp: 2500 });
		expect(salesTaxRateFrom(undefined)).toEqual({ rateBp: DEFAULT_SALES_TAX_BP });
		expect(salesTaxRateFrom("")).toEqual({ rateBp: DEFAULT_SALES_TAX_BP });
		for (const bad of ["7.25", "-5", "2501", "abc", " 725", "1e3", "99999999999999999999"]) {
			expect(salesTaxRateFrom(bad)).toEqual({ rateBp: DEFAULT_SALES_TAX_BP, bad: true });
		}
	});

	it("the default is the household's local combined rate", () => {
		expect(DEFAULT_SALES_TAX_BP).toBe(725);
	});
});

describe("salesTaxLine", () => {
	it("words each state", () => {
		expect(salesTaxLine(priceWithTax(1250, 725, false))).toBe(
			"$12.50 plus $0.91 sales tax (7.25%) is $13.41.",
		);
		expect(salesTaxLine(priceWithTax(1250, 725, true))).toBe("No sales tax on this, so it stays $12.50.");
		expect(salesTaxLine(priceWithTax(1250, 0, false))).toBe("");
	});
});
