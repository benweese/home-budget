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
	debtFormOf,
	debtFormRead,
	DEBT_FORM_FIELDS,
	kindsFor,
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
	tracksFamilyLoan: false,
	inPlan: false,
	tag: "",
	last4: "",
	planName: "",
	agencyDayText: "",
	agencyPayoffDate: "",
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
			inPlan: false,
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
			inPlan: false,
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

const saved: Debt = {
	id: "debt-x",
	name: "Sample Furniture Deal",
	kind: "promo_purchase",
	balanceCents: 96_000,
	balanceAsOf: parseIsoDate("2026-12-01"),
	aprBp: 2999,
	minimumCents: 8_000,
	promoDeadline: parseIsoDate("2027-01-31"),
	deferredInterestCents: 12_400,
	status: "active",
};

describe("debtFormOf", () => {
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
			tracksFamilyLoan: false,
			inPlan: false,
			tag: "",
			last4: "",
			planName: "",
			agencyDayText: "",
			agencyPayoffDate: "",
		});
		expect(debtFormRead(form)).toEqual({
			ok: true,
			inPlan: false,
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

	it("reads the family-loan box only for money owed to a person, and starts it from what is saved", () => {
		const loan: Debt = {
			id: "debt-9",
			name: "Uncle Fester",
			kind: "informal",
			balanceCents: 1_300_000,
			balanceAsOf: parseIsoDate("2026-12-01"),
			aprBp: 0,
			minimumCents: 0,
			deferredInterestCents: 0,
			status: "active",
			tracksFamilyLoan: true,
		};
		const form = debtFormOf(loan, null);
		expect(form.tracksFamilyLoan).toBe(true);
		const read = debtFormRead(form);
		expect(read.ok && read.input.tracksFamilyLoan).toBe(true);
		const unticked = debtFormRead({ ...form, tracksFamilyLoan: false });
		expect(unticked.ok && unticked.input).not.toHaveProperty("tracksFamilyLoan");
		// A kind that isn't money owed to a person never sends it, even if the box was ticked before the kind changed.
		const card = debtFormRead({ ...filled("revolving"), tracksFamilyLoan: true });
		expect(card.ok).toBe(true);
		expect(card.ok && card.input).not.toHaveProperty("tracksFamilyLoan");
		expect(DEBT_FORM_FIELDS.informal.familyLoan).toBe(true);
		for (const kind of ["fixed_term", "installment", "revolving", "promo_purchase", "managed_plan"] as const)
			expect(DEBT_FORM_FIELDS[kind].familyLoan).toBe(false);
	});
});

describe("a debt in the debt management plan (MR-480)", () => {
	const card: Debt = {
		id: "debt-p",
		name: "Sample Store Card",
		kind: "revolving",
		balanceCents: 320_000,
		balanceAsOf: parseIsoDate("2026-12-01"),
		aprBp: 0,
		minimumCents: 12_000,
		deferredInterestCents: 0,
		status: "active",
		planId: "plan-1",
	};

	it("starts the box ticked for an enrolled debt, and a rate of 0 reads 0 (it is a rate in the plan)", () => {
		const form = debtFormOf(card, null);
		expect(form).toMatchObject({ inPlan: true, aprText: "0", minimumText: "120.00" });
		expect(debtFormOf({ ...card, planId: undefined }, null)).toMatchObject({ inPlan: false, aprText: "" });
		const read = debtFormRead(form);
		expect(read).toMatchObject({ ok: true, inPlan: true, input: { aprBp: 0, minimumCents: 12_000 } });
		// The plan is sent beside the debt, never inside it.
		expect(read.ok && read.input).not.toHaveProperty("inPlan");
	});

	it("a blank rate is still asked for: the plan's rate may be 0 but must be typed", () => {
		const read = debtFormRead({ ...debtFormOf(card, null), aprText: "" });
		expect(read.ok).toBe(false);
		if (!read.ok) expect(read.first).toBe("apr");
	});

	it("a kind the plan can't take is refused on the plan field, first after the name and kind", () => {
		const read = debtFormRead({ ...filled("promo_purchase"), inPlan: true });
		expect(read.ok).toBe(false);
		if (read.ok) return;
		expect(read.errors.plan).toBe(
			"Only a credit card or a loan with an end day can be in a debt management plan.",
		);
		expect(read.first).toBe("plan");
	});

	it("offers every kind, or only a card and a loan once the debt is in the plan", () => {
		expect(kindsFor(false)).toEqual([
			"fixed_term",
			"installment",
			"revolving",
			"promo_purchase",
			"managed_plan",
			"informal",
		]);
		expect(kindsFor(true)).toEqual(["installment", "revolving"]);
	});

	it("is not in the plan by default", () => {
		expect(blankDebtForm().inPlan).toBe(false);
		const read = debtFormRead(filled("revolving"));
		expect(read).toMatchObject({ ok: true, inPlan: false });
	});
});

describe("the tag field (MR-484)", () => {
	const card = (tag: string): DebtFormInput => ({ ...filled("revolving"), tag });

	it("starts blank, and a saved debt starts from its own tag", () => {
		expect(blankDebtForm().tag).toBe("");
		const saved: Debt = {
			id: "d",
			name: "Example Card",
			kind: "revolving",
			balanceCents: 10_000,
			balanceAsOf: parseIsoDate("2026-12-01"),
			aprBp: 2400,
			minimumCents: 500,
			deferredInterestCents: 0,
			status: "active",
			tag: "examplecard",
		};
		expect(debtFormOf(saved, null).tag).toBe("examplecard");
		expect(debtFormOf({ ...saved, tag: undefined }, null).tag).toBe("");
	});

	it("sends the tag as typed for core to tidy, and none when blank or only spaces", () => {
		const read = debtFormRead(card(" #ExampleCard "));
		expect(read.ok && read.input.tag).toBe(" #ExampleCard ");
		const none = debtFormRead(card("  "));
		expect(none.ok && "tag" in none.input).toBe(false);
		expect(debtFormRead(card("")).ok).toBe(true);
	});

	it("shows core's words under the tag field for a word a note can't read", () => {
		const read = debtFormRead(card("card2"));
		expect(read).toMatchObject({ ok: false, first: "tag" });
		expect(!read.ok && read.errors.tag).toContain("lowercase letters and hyphens");
	});

	it("takes a tag on the family loan", () => {
		const read = debtFormRead({
			...filled("informal"),
			aprText: "",
			endDate: "",
			promoDeadline: "",
			deferredText: "",
			minimumText: "",
			tracksFamilyLoan: true,
			tag: "family",
		});
		expect(read).toMatchObject({ ok: true, input: { tag: "family", tracksFamilyLoan: true } });
	});

	it("takes a tag on every kind", () => {
		for (const kind of DEBT_KINDS) {
			const shows = DEBT_FORM_FIELDS[kind];
			const read = debtFormRead({
				...filled(kind),
				aprText: shows.apr === "none" ? "" : "10",
				endDate: shows.endDate === "none" ? "" : "2030-01-31",
				promoDeadline: shows.promoDeadline ? "2027-06-30" : "",
				deferredText: shows.deferred ? "5" : "",
				minimumText: kind === "informal" ? "" : "20",
				tag: "somecard",
			});
			expect(read.ok, kind).toBe(true);
		}
	});
});

describe("the last 4 at the bank (MR-551)", () => {
	it("is read and sent for a card, starts from what the admin was sent, and is never sent for money owed to a person", () => {
		expect(debtFormRead({ ...filled("revolving"), last4: "0042" })).toMatchObject({
			ok: true,
			input: { last4: "0042" },
		});
		expect(debtFormOf(saved, null, "0042").last4).toBe("0042");
		const person = debtFormRead({
			...filled("informal"),
			aprText: "",
			endDate: "",
			deferredText: "",
			last4: "0042",
		});
		expect(person.ok && "last4" in person.input).toBe(false);
	});

	it("says it under its own box when it isn't four digits", () => {
		const read = debtFormRead({
			...filled("revolving"),
			endDate: "",
			promoDeadline: "",
			deferredText: "",
			last4: "42",
		});
		expect(read).toMatchObject({ ok: false, first: "last4" });
	});
});

describe("a plan named with the debt, and what the agency lists (MR-508, MR-509)", () => {
	const card = { ...filled("revolving"), endDate: "", promoDeadline: "", deferredText: "", inPlan: true };

	it("asks for the plan's name only while there is no plan", () => {
		expect(debtFormRead(card)).toMatchObject({ ok: true, inPlan: true });
		expect(debtFormRead(card, true)).toMatchObject({
			ok: false,
			first: "planName",
			errors: { planName: "Type a name for this plan." },
		});
		expect(debtFormRead({ ...card, planName: "Example Credit Counseling" }, true)).toMatchObject({
			ok: true,
		});
	});

	it("sends the agency's day and date only for a debt in the plan", () => {
		const typed = { ...card, agencyDayText: " 12 ", agencyPayoffDate: "2029-03-12" };
		expect(debtFormRead(typed)).toMatchObject({
			ok: true,
			input: { agencyDay: 12, agencyPayoffDate: "2029-03-12" },
		});
		const out = debtFormRead({ ...typed, inPlan: false });
		expect(out.ok && ["agencyDay", "agencyPayoffDate"].filter((key) => key in out.input)).toEqual([]);
		const blank = debtFormRead({ ...card, agencyDayText: "", agencyPayoffDate: "" });
		expect(blank.ok && ["agencyDay", "agencyPayoffDate"].filter((key) => key in blank.input)).toEqual([]);
	});

	it("refuses a day that isn't a day of a month", () => {
		for (const agencyDayText of ["0", "32", "1.5", "soon", "100"]) {
			expect(debtFormRead({ ...card, agencyDayText }), agencyDayText).toMatchObject({
				ok: false,
				first: "agencyDay",
			});
		}
	});

	it("starts the fields from the saved debt", () => {
		expect(
			debtFormOf({ ...saved, planId: "plan1", agencyDay: 3, agencyPayoffDate: saved.balanceAsOf }, null),
		).toMatchObject({ agencyDayText: "3", agencyPayoffDate: saved.balanceAsOf });
	});
});
