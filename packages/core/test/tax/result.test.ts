import { describe, expect, it } from "vitest";
import {
	TAX_MAX_CENTS,
	taxesPage,
	taxesSnapshotFor,
	taxResultCheck,
	taxResultView,
	parseIsoDate,
	type TaxesSnapshot,
	type TaxValues,
} from "../../src/index.ts";

const today = parseIsoDate("2026-12-03");
const people = [{ id: "gomez", name: "Gomez" }];

describe("taxResultCheck (MR-454)", () => {
	it("accepts a refund or owed in whole cents from zero to the limit", () => {
		expect(taxResultCheck({ kind: "refund", cents: 0 })).toEqual({
			ok: true,
			result: { kind: "refund", cents: 0 },
		});
		expect(taxResultCheck({ kind: "owed", cents: TAX_MAX_CENTS })).toEqual({
			ok: true,
			result: { kind: "owed", cents: TAX_MAX_CENTS },
		});
	});

	it("refuses another kind, a fraction, a negative and one over the limit, naming the field", () => {
		expect(taxResultCheck({ kind: "profit", cents: 5 })).toMatchObject({ ok: false, first: "resultKind" });
		expect(taxResultCheck({ kind: "", cents: 5 })).toMatchObject({ ok: false, first: "resultKind" });
		for (const cents of [1.5, -1, TAX_MAX_CENTS + 1, Number.NaN]) {
			expect(taxResultCheck({ kind: "refund", cents })).toMatchObject({ ok: false, first: "resultAmount" });
		}
		const both = taxResultCheck({ kind: "x", cents: -1 });
		expect(both).toMatchObject({ ok: false, first: "resultKind" });
		if (!both.ok) expect(Object.keys(both.errors).sort()).toEqual(["resultAmount", "resultKind"]);
	});
});

describe("taxResultView", () => {
	it("words a refund as money in and owed as money out", () => {
		expect(taxResultView({ kind: "refund", cents: 142_500 })).toEqual({
			kind: "refund",
			cents: 142_500,
			signedCents: 142_500,
			label: "Refund",
			text: "Refund: $1,425.00",
		});
		expect(taxResultView({ kind: "owed", cents: 38_000 })).toMatchObject({
			signedCents: -38_000,
			label: "Owed",
			text: "Owed: $380.00",
		});
	});

	it("never shows owed zero as negative zero", () => {
		const view = taxResultView({ kind: "owed", cents: 0 });
		expect(Object.is(view.signedCents, 0)).toBe(true);
		expect(view.text).toBe("Owed: $0.00");
	});
});

const w2: TaxValues = {
	kind: "w2",
	employerName: "Example Works",
	employerEin: "",
	wagesCents: 777_701,
	federalWithheldCents: 0,
	ssWagesCents: 0,
	ssWithheldCents: 0,
	medicareWagesCents: 0,
	medicareWithheldCents: 0,
	box12: [{ code: "D", cents: 888_802 }],
	stateWagesCents: 0,
	stateWithheldCents: 0,
};
const snapshot: TaxesSnapshot = {
	years: [2024, 2025],
	people,
	year: {
		taxYear: 2025,
		result: { kind: "owed", cents: 38_000 },
		items: [
			{
				id: "a",
				formKind: "w2",
				label: "Example Works",
				holder: "gomez",
				status: "entered",
				whereItLives: "Filen",
				carriedFrom: false,
				values: w2,
			},
		],
		priorItems: [
			{
				id: "p",
				formKind: "w2",
				label: "Example Works",
				holder: "gomez",
				status: "entered",
				whereItLives: "",
				carriedFrom: false,
				values: w2,
			},
		],
	},
};

describe("a member holds no box values", () => {
	it("strips values from the items and the prior items, and keeps the checklist and the result", () => {
		const masked = taxesSnapshotFor(snapshot, "member");
		expect(JSON.stringify(masked)).not.toMatch(/777701|888802|values|wagesCents/u);
		expect(masked.year?.items.at(0)).toEqual({
			id: "a",
			formKind: "w2",
			label: "Example Works",
			holder: "gomez",
			status: "entered",
			whereItLives: "Filen",
			carriedFrom: false,
		});
		expect(masked.year?.priorItems?.at(0)?.id).toBe("p");
		expect(masked.year?.result).toEqual({ kind: "owed", cents: 38_000 });
		expect(masked.years).toEqual([2024, 2025]);
	});

	it("hands an admin the snapshot whole, and passes a snapshot with no year through", () => {
		expect(taxesSnapshotFor(snapshot, "admin")).toBe(snapshot);
		const none: TaxesSnapshot = { years: [], people };
		expect(taxesSnapshotFor(none, "member")).toBe(none);
	});

	it("keeps no prior list out of existence: a year without prior items stays without", () => {
		const year = snapshot.year;
		if (year === undefined) throw new Error("fixture");
		const bare = { taxYear: year.taxYear, items: year.items };
		const masked = taxesSnapshotFor({ ...snapshot, year: bare }, "member");
		expect(masked.year && "priorItems" in masked.year).toBe(false);
	});

	it("gives a member a page with the checklist and result but no worksheet and no value anywhere", () => {
		const page = taxesPage(snapshot, "member", today);
		expect(page.worksheet).toBeNull();
		expect(JSON.stringify(page)).not.toMatch(/777701|7,777\.01|7777\.01|8,888\.02|8888\.02/u);
		expect(page.items.at(0)).toMatchObject({
			status: "entered",
			hasValues: true,
			whereText: "Kept in: Filen",
		});
		expect(page.result).toMatchObject({ kind: "owed", text: "Owed: $380.00" });
		expect(page.resultText).toBe("Owed: $380.00");
	});

	it("gives an admin the worksheet with the values of a form H&R Block can't read from a photo, and none of a W-2's", () => {
		const page = taxesPage(snapshot, "admin", today);
		expect(JSON.stringify(page.worksheet)).not.toContain("7777.01");
		const nest: TaxesSnapshot = {
			...snapshot,
			year: {
				taxYear: 2025,
				items: [
					{
						id: "n",
						formKind: "nest-529",
						label: "Sample 529",
						holder: "household",
						status: "entered",
						whereItLives: "",
						carriedFrom: false,
						values: { kind: "nest-529", accountOwnerLabel: "Gomez", amountCents: 777_701 },
					},
				],
			},
		};
		expect(JSON.stringify(taxesPage(nest, "admin", today).worksheet)).toContain("7777.01");
		expect(JSON.stringify(taxesPage(nest, "member", today))).not.toContain("7777.01");
	});
});

describe("the result on the page", () => {
	const noResult: TaxesSnapshot = {
		...snapshot,
		year: { taxYear: 2025, items: [] },
	};
	it("says it is not typed yet to the admin and not known yet to a member", () => {
		expect(taxesPage(noResult, "admin", today)).toMatchObject({
			result: null,
			resultText: "Result of the return: not typed yet.",
		});
		expect(taxesPage(noResult, "member", today)).toMatchObject({
			result: null,
			resultText: "Result of the return: not known yet.",
		});
	});

	it("has no result words on a page with no year", () => {
		expect(taxesPage({ years: [], people }, "admin", today)).toMatchObject({ result: null, resultText: "" });
	});

	it("words a refund for everyone", () => {
		const refund: TaxesSnapshot = {
			...noResult,
			year: { taxYear: 2025, items: [], result: { kind: "refund", cents: 1_200 } },
		};
		for (const viewer of ["admin", "member"] as const) {
			expect(taxesPage(refund, viewer, today).resultText).toBe("Refund: $12.00");
		}
	});
});
