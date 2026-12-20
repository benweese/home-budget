import { looksLikeSsn, taxValuesCheck } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	taxItemFixtures,
	taxItems2024,
	taxItems2025,
	taxYearFixtures,
	taxYearId,
	taxYears,
} from "../src/index.ts";

describe("the tax rows the Worker's seed loads", () => {
	it("holds the two years oldest first, each with its own id, the appointment only on 2025 and the result only on 2024", () => {
		expect(taxYearFixtures()).toEqual([
			{ id: "tax-year-2024", taxYear: 2024, result: { kind: "refund", cents: 96_000 } },
			{ id: "tax-year-2025", taxYear: 2025, appointmentDate: "2026-12-12" },
		]);
		expect(taxYearFixtures().map((y) => y.taxYear)).toEqual([...taxYears].reverse());
		expect(taxYearId(2031)).toBe("tax-year-2031");
	});

	it("lists every form of both years, in order, with its year's id and its place in that year's list", () => {
		const rows = taxItemFixtures();
		expect(rows.map((r) => r.item)).toEqual([...taxItems2024(), ...taxItems2025()]);
		for (const [year, items] of [
			["tax-year-2024", taxItems2024()],
			["tax-year-2025", taxItems2025()],
		] as const) {
			const own = rows.filter((r) => r.yearId === year);
			expect(own.map((r) => r.position)).toEqual(items.map((_, i) => i));
			expect(own.map((r) => r.item.id)).toEqual(items.map((i) => i.id));
		}
		expect(new Set(rows.map((r) => r.item.id)).size).toBe(rows.length);
	});

	it("every saved number fits its form and passes core's check, an entered form has its numbers, and no word looks like a Social Security number", () => {
		for (const { item } of taxItemFixtures()) {
			if (item.status === "entered") expect(item.values, item.id).toBeDefined();
			if (item.values !== undefined) {
				expect(item.values.kind, item.id).toBe(item.formKind);
				expect(taxValuesCheck(item.values).ok, item.id).toBe(true);
			}
			expect(looksLikeSsn(item.label), item.id).toBe(false);
			expect(looksLikeSsn(item.whereItLives), item.id).toBe(false);
			expect(looksLikeSsn(JSON.stringify(item.values ?? {})), item.id).toBe(false);
		}
	});

	it("each call builds a fresh copy", () => {
		expect(taxItemFixtures()).not.toBe(taxItemFixtures());
		expect(taxYearFixtures()).not.toBe(taxYearFixtures());
	});
});
