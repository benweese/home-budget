import {
	DEBT_KINDS,
	debtCheck,
	parseIsoDate,
	type Debt,
	type DebtInput,
	type DebtKind,
} from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	blankDebtForm,
	centsText,
	debtFormOf,
	debtFormRead,
	DEBT_FORM_FIELDS,
	parseRateText,
	type DebtFormInput,
} from "../src/pages/debts/debts-form.ts";

const filled = (kind: DebtKind): DebtFormInput => ({
	name: "Test debt",
	kind,
	balanceText: "100",
	aprText: "10",
	minimumText: "20",
	endDate: "2030-01-31",
	promoDeadline: "2027-06-30",
	deferredText: "5",
	recurringId: "",
});

describe("parseRateText", () => {
	it.each([
		["24.99", 2499],
		["5", 500],
		["5%", 500],
		[" 2.5 % ", 250],
		["0", 0],
		["0.05", 5],
		["100", 10_000],
	])("reads %s as %i basis points", (text, bp) => {
		expect(parseRateText(text)).toEqual({ basisPoints: bp });
	});

	it("reads blank as no rate", () => {
		expect(parseRateText("")).toEqual({ basisPoints: undefined });
		expect(parseRateText("  ")).toEqual({ basisPoints: undefined });
	});

	it.each(["abc", "1.234", "-5", "1,5", "5.", ".5", "1e3", "1000"])("refuses %s in words", (text) => {
		expect(parseRateText(text)).toHaveProperty("problem");
	});
});

describe("centsText", () => {
	it.each([
		[0, "0.00"],
		[5, "0.05"],
		[100, "1.00"],
		[12_050, "120.50"],
		[100_000_000, "1000000.00"],
	])("%i is %s", (cents, text) => {
		expect(centsText(cents)).toBe(text);
	});
});

describe("the form shows exactly the fields core's check accepts for each kind", () => {
	it.each(DEBT_KINDS)("%s: what it shows passes, and each field it hides is refused", (kind) => {
		const shows = DEBT_FORM_FIELDS[kind];
		const read = debtFormRead({
			...filled(kind),
			aprText: shows.apr === "none" ? "" : "10",
			endDate: shows.endDate === "none" ? "" : "2030-01-31",
			promoDeadline: shows.promoDeadline ? "2027-06-30" : "",
			deferredText: shows.deferred ? "5" : "",
			minimumText: kind === "informal" ? "" : "20",
		});
		expect(read.ok, JSON.stringify(read)).toBe(true);
		// A field the kind hides is refused by core, so showing it would be a trap.
		if (!read.ok) throw new Error("the form didn't read");
		const base: DebtInput = read.input;
		if (shows.endDate === "none") expect(debtCheck({ ...base, endDate: "2030-01-31" }).ok).toBe(false);
		if (!shows.promoDeadline) expect(debtCheck({ ...base, promoDeadline: "2027-06-30" }).ok).toBe(false);
		if (!shows.deferred) expect(debtCheck({ ...base, deferredInterestCents: 500 }).ok).toBe(false);
		if (shows.apr === "none") expect(debtCheck({ ...base, aprBp: 1000 }).ok).toBe(false);
		// A field it requires is refused when left out.
		if (shows.apr === "required") expect(debtCheck({ ...base, aprBp: undefined }).ok).toBe(false);
		if (shows.endDate === "required") expect(debtCheck({ ...base, endDate: undefined }).ok).toBe(false);
		if (shows.promoDeadline) expect(debtCheck({ ...base, promoDeadline: undefined }).ok).toBe(false);
		if (shows.paymentRequired) expect(debtCheck({ ...base, minimumCents: 0 }).ok).toBe(false);
		else expect(debtCheck({ ...base, minimumCents: 0 }).ok).toBe(true);
	});
});

describe("debtFormRead", () => {
	it("never sends a field the kind hides, even when it was typed", () => {
		const read = debtFormRead({ ...filled("informal"), minimumText: "" });
		expect(read).toEqual({
			ok: true,
			input: { name: "Test debt", kind: "informal", balanceCents: 10_000, minimumCents: 0 },
		});
	});

	it("reads dollars and a rate into whole cents and basis points", () => {
		const read = debtFormRead({
			...filled("revolving"),
			balanceText: "$1,200.50",
			aprText: "24.99",
			minimumText: "35",
		});
		expect(read).toEqual({
			ok: true,
			input: { name: "Test debt", kind: "revolving", balanceCents: 120_050, aprBp: 2499, minimumCents: 3500 },
		});
	});

	it("keeps a typed problem on its field and adds core's words for the rest, first in the form's order", () => {
		const read = debtFormRead({
			...blankDebtForm(),
			name: "",
			balanceText: "lots",
			aprText: "x",
			minimumText: "y",
		});
		expect(read.ok).toBe(false);
		if (read.ok) return;
		expect(read.first).toBe("name");
		expect(read.errors.name).toBe("Type a name for this debt.");
		expect(read.errors.balance).toBe("Enter an amount in dollars and cents, like 12.50.");
		expect(read.errors.apr).toContain("yearly rate");
		expect(read.errors.minimum).toContain("dollars and cents");
	});

	it("points first at the first field that is wrong when the name is fine", () => {
		const read = debtFormRead({
			...blankDebtForm(),
			name: "Card",
			balanceText: "10",
			aprText: "10",
			minimumText: "",
		});
		expect(read).toMatchObject({ ok: false, first: "minimum" });
	});

	it("a store deal needs its deadline, and a refused day names its field", () => {
		const read = debtFormRead({ ...filled("promo_purchase"), promoDeadline: "" });
		expect(read).toMatchObject({ ok: false, first: "promoDeadline" });
	});

	it("refuses a balance over the limit in core's words", () => {
		const read = debtFormRead({ ...filled("revolving"), balanceText: "99999".concat("99999") });
		expect(read).toMatchObject({ ok: false, first: "balance" });
	});
});

describe("debtFormOf", () => {
	const saved: Debt = {
		id: "debt-x",
		name: "Sample Furniture Deal",
		kind: "promo_purchase",
		balanceCents: 96_000,
		aprBp: 2999,
		minimumCents: 8_000,
		promoDeadline: parseIsoDate("2027-01-31"),
		deferredInterestCents: 12_400,
		status: "active",
	};

	it("starts the form from what is saved, and reads back to the same debt", () => {
		const form = debtFormOf(saved, "recurring-1");
		expect(form).toEqual({
			name: "Sample Furniture Deal",
			kind: "promo_purchase",
			balanceText: "960.00",
			aprText: "29.99",
			minimumText: "80.00",
			endDate: "",
			promoDeadline: "2027-01-31",
			deferredText: "124.00",
			recurringId: "recurring-1",
		});
		expect(debtFormRead(form)).toEqual({
			ok: true,
			input: {
				name: "Sample Furniture Deal",
				kind: "promo_purchase",
				balanceCents: 96_000,
				aprBp: 2999,
				minimumCents: 8_000,
				promoDeadline: "2027-01-31",
				deferredInterestCents: 12_400,
			},
		});
	});

	it("leaves a rate of 0, no payment and no link blank", () => {
		const form = debtFormOf(
			{ ...saved, kind: "informal", aprBp: 0, minimumCents: 0, deferredInterestCents: 0 },
			null,
		);
		expect(form).toMatchObject({ aprText: "", minimumText: "", deferredText: "", recurringId: "" });
	});
});
