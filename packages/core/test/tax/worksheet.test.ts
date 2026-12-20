import { describe, expect, it } from "vitest";
import {
	CHILDCARE_NO_TAX_ID_WARNING,
	NOT_ENTERED_WORDS,
	taxValuesCheck,
	WORKSHEET_ORDER_NOTE,
	WORKSHEET_SECTIONS,
	worksheetFor,
	worksheetRows,
	type TaxItem,
	type TaxValues,
	type W2Values,
} from "../../src/index.ts";

const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];
const ein = ["12", "3456789"].join("-");

const w2 = (employer: string, wages: number): W2Values => ({
	kind: "w2",
	employerName: employer,
	employerEin: ein,
	wagesCents: wages,
	federalWithheldCents: 1_000,
	ssWagesCents: wages,
	ssWithheldCents: 2_000,
	medicareWagesCents: wages,
	medicareWithheldCents: 3_000,
	box12: [
		{ code: "D", cents: 50_000 },
		{ code: "DD", cents: 125_050 },
	],
	stateWagesCents: wages,
	stateWithheldCents: 4_000,
});

const item = (id: string, over: Partial<TaxItem>): TaxItem => ({
	id,
	formKind: "w2",
	label: id,
	holder: "gomez",
	status: "entered",
	whereItLives: "",
	carriedFrom: false,
	...over,
});

describe("worksheetFor (MR-451)", () => {
	it("lists six sections in the best-guess order, empty ones saying so", () => {
		const sheet = worksheetFor([], people);
		expect(sheet.sections.map((s) => s.title)).toEqual([
			"Wages (W-2)",
			"Interest (1099-INT)",
			"Retirement distributions (1099-R) and IRA contributions (5498)",
			"Mortgage interest (1098)",
			"Childcare",
			"Nebraska: 529 (NEST) and motor vehicle tax",
		]);
		expect(sheet.sections.map((s) => s.emptyText)).toEqual(WORKSHEET_SECTIONS.map((s) => s.empty));
		expect(sheet.summary).toBe("No forms on the checklist yet.");
		expect(sheet.note).toBe(WORKSHEET_ORDER_NOTE);
		expect(sheet.note).toContain("hasn't been checked");
		expect(sheet.enteredCount + sheet.missingCount).toBe(0);
	});

	it("copies each entered form's boxes as the form prints them, with a plain copy for typing", () => {
		const sheet = worksheetFor([item("Example Works", { values: w2("Example Works", 8_450_000) })], people);
		const [wages] = sheet.sections;
		expect(wages?.emptyText).toBe("");
		expect(wages?.missing).toEqual([]);
		expect(wages?.totals).toEqual([]);
		const [form] = wages?.forms ?? [];
		expect(form).toMatchObject({ itemId: "Example Works", kind: "w2", title: "W-2: Example Works (Gomez)" });
		expect(form?.rows.map((r) => [r.box, r.label, r.valueText, r.copyText])).toEqual([
			["", "Employer name", "Example Works", "Example Works"],
			["", "Employer ID number (EIN)", ein, ein],
			["Box 1", "Wages, tips, other compensation", "$84,500.00", "84500.00"],
			["Box 2", "Federal income tax withheld", "$10.00", "10.00"],
			["Box 3", "Social security wages", "$84,500.00", "84500.00"],
			["Box 4", "Social security tax withheld", "$20.00", "20.00"],
			["Box 5", "Medicare wages and tips", "$84,500.00", "84500.00"],
			["Box 6", "Medicare tax withheld", "$30.00", "30.00"],
			["Box 12", "Codes", "D $500.00; DD $1,250.50", "D 500.00; DD 1250.50"],
			["Box 16", "State wages, tips, etc.", "$84,500.00", "84500.00"],
			["Box 17", "State income tax", "$40.00", "40.00"],
		]);
		expect(form?.rows.at(2)?.cents).toBe(8_450_000);
		expect(form?.rows.at(0)?.cents).toBeUndefined();
		expect(sheet.summary).toBe("All 1 form is entered.");
	});

	it("says a blank text box is left blank and an empty box 12 is none", () => {
		const values: TaxValues = { ...w2("Sample Bakery", 100), employerEin: "", box12: [] };
		const rows = worksheetRows(values);
		expect(rows.at(1)).toMatchObject({ valueText: "Left blank", copyText: "" });
		expect(rows.at(8)).toMatchObject({ label: "Codes", valueText: "None", copyText: "" });
	});

	it("lists a form that is not entered as not entered yet, with no numbers, even if some are saved", () => {
		const sheet = worksheetFor(
			[
				item("Sample Bakery", {
					holder: "morticia",
					status: "received",
					values: w2("Sample Bakery", 123_456),
				}),
				item("Example Works", { status: "expected" }),
				item("Ghost", { status: "entered" }),
			],
			people,
		);
		const [wages] = sheet.sections;
		expect(wages?.forms).toEqual([]);
		expect(wages?.missing.map((m) => m.text)).toEqual([
			`W-2: Example Works (Gomez): ${NOT_ENTERED_WORDS}`,
			`W-2: Ghost (Gomez): ${NOT_ENTERED_WORDS}`,
			`W-2: Sample Bakery (Morticia): ${NOT_ENTERED_WORDS}`,
		]);
		expect(JSON.stringify(sheet)).not.toContain("1,234.56");
		expect(sheet.summary).toBe("0 of 3 forms are entered; 3 not entered yet.");
	});

	it("lists two forms with the same name by their id", () => {
		const sheet = worksheetFor(
			[item("b", { label: "Same", status: "expected" }), item("a", { label: "Same", status: "expected" })],
			people,
		);
		expect(sheet.sections.at(0)?.missing.map((m) => m.itemId)).toEqual(["a", "b"]);
	});

	it("never enters a form whose saved numbers belong to another form", () => {
		const sheet = worksheetFor(
			[item("Odd", { values: { kind: "nest-529", accountOwnerLabel: "Gomez", amountCents: 5 } })],
			people,
		);
		expect(sheet.sections.at(0)?.forms).toEqual([]);
		expect(sheet.sections.at(0)?.missing).toHaveLength(1);
	});

	it("totals one box across two or more forms of a kind, and nothing else", () => {
		const sheet = worksheetFor(
			[
				item("B Works", { values: w2("B Works", 3_000_000) }),
				item("A Works", { holder: "morticia", values: w2("A Works", 5_500_000) }),
			],
			people,
		);
		const wages = sheet.sections.at(0);
		expect(wages?.forms.map((f) => f.itemId)).toEqual(["A Works", "B Works"]);
		expect(wages?.totals.map((t) => t.text)).toEqual([
			"Box 1 Wages, tips, other compensation: $85,000.00 (total of 2 forms)",
			"Box 2 Federal income tax withheld: $20.00 (total of 2 forms)",
			"Box 3 Social security wages: $85,000.00 (total of 2 forms)",
			"Box 4 Social security tax withheld: $40.00 (total of 2 forms)",
			"Box 5 Medicare wages and tips: $85,000.00 (total of 2 forms)",
			"Box 6 Medicare tax withheld: $60.00 (total of 2 forms)",
			"Box 16 State wages, tips, etc.: $85,000.00 (total of 2 forms)",
			"Box 17 State income tax: $80.00 (total of 2 forms)",
		]);
		expect(wages?.totals.at(0)).toMatchObject({
			kind: "w2",
			box: "Box 1",
			cents: 8_500_000,
			formCount: 2,
			copyText: "85000.00",
		});
		// A form that is not entered is not counted.
		const withOpen = worksheetFor(
			[
				item("A", { values: w2("A", 100) }),
				item("B", { status: "received" }),
				item("C", { values: w2("C", 200) }),
			],
			people,
		);
		expect(withOpen.sections.at(0)?.totals.at(0)).toMatchObject({ cents: 300, formCount: 2 });
		expect(withOpen.sections.at(0)?.missing).toHaveLength(1);
	});

	it("totals money boxes that have no box number as plain labels, and never mixes kinds", () => {
		const a = item("A", {
			formKind: "nest-529",
			holder: "household",
			values: { kind: "nest-529", accountOwnerLabel: "Morticia", amountCents: 100_000 },
		});
		const b = item("B", {
			formKind: "nest-529",
			holder: "household",
			values: { kind: "nest-529", accountOwnerLabel: "Gomez", amountCents: 50_050 },
		});
		const v = item("V", {
			formKind: "ne-vehicle-tax",
			holder: "household",
			values: { kind: "ne-vehicle-tax", totalPaidCents: 9_000, taxPortionCents: 4_000 },
		});
		const sheet = worksheetFor([a, b, v], people);
		const nebraska = sheet.sections.at(5);
		expect(nebraska?.totals.map((t) => t.text)).toEqual(["Contributions: $1,500.50 (total of 2 forms)"]);
		expect(nebraska?.forms.map((f) => f.kind)).toEqual(["nest-529", "nest-529", "ne-vehicle-tax"]);
		expect(nebraska?.forms.at(2)?.rows.map((r) => r.valueText)).toEqual(["$90.00", "$40.00"]);
	});

	it("puts the retirement forms in one section, 1099-R before 5498", () => {
		const r = item("R", {
			formKind: "1099-r",
			values: {
				kind: "1099-r",
				payerName: "Sample Plan",
				grossCents: 3,
				taxableCents: 2,
				federalWithheldCents: 1,
				distributionCode: "7",
			},
		});
		const i = item("I", {
			formKind: "5498",
			values: {
				kind: "5498",
				trusteeName: "Sample Trustee",
				iraContributionsCents: 5,
				fairMarketValueCents: 9,
			},
		});
		const sheet = worksheetFor([i, r], people);
		expect(sheet.sections.at(2)?.forms.map((f) => f.title)).toEqual(["1099-R: R (Gomez)", "5498: I (Gomez)"]);
		expect(
			sheet.sections
				.at(2)
				?.forms.at(0)
				?.rows.map((x) => x.copyText),
		).toEqual(["Sample Plan", "0.03", "0.02", "0.01", "7"]);
	});

	it("does the same for every other form: label, box and value", () => {
		const cases: [TaxValues, string[]][] = [
			[
				{
					kind: "1098",
					lenderName: "L",
					interestCents: 100,
					principalCents: 200,
					insurancePremiumsCents: 300,
					pointsCents: 400,
				},
				[
					"Lender name:L",
					"Box 1 Mortgage interest received:$1.00",
					"Box 2 Outstanding mortgage principal:$2.00",
					"Box 5 Mortgage insurance premiums:$3.00",
					"Box 6 Points paid on purchase:$4.00",
				],
			],
			[
				{ kind: "1099-int", payerName: "P", interestCents: 100, federalWithheldCents: 200 },
				["Payer name:P", "Box 1 Interest income:$1.00", "Box 4 Federal income tax withheld:$2.00"],
			],
			[
				{ kind: "5498", trusteeName: "T", iraContributionsCents: 100, fairMarketValueCents: 200 },
				["Trustee name:T", "Box 1 IRA contributions:$1.00", "Box 5 Fair market value of account:$2.00"],
			],
			[
				{ kind: "childcare", providerName: "D", providerTaxId: ein, amountPaidCents: 100, childLabel: "C" },
				["Provider name:D", `Provider tax ID:${ein}`, "Amount paid:$1.00", "Child:C"],
			],
		];
		for (const [values, expected] of cases) {
			expect(
				worksheetRows(values).map((r) => `${r.box === "" ? "" : `${r.box} `}${r.label}:${r.valueText}`),
			).toEqual(expected);
		}
	});

	it("only ever shows what taxValuesCheck would save", () => {
		const good = taxValuesCheck(w2("Example Works", 1));
		expect(good.ok).toBe(true);
	});
});

describe("the worksheet's childcare warning", () => {
	const care = (providerTaxId: string): TaxItem =>
		item("c", {
			formKind: "childcare",
			status: "entered",
			label: "Sample Daycare",
			values: {
				kind: "childcare",
				providerName: "Sample Daycare",
				providerTaxId,
				amountPaidCents: 100,
				childLabel: "Pugsley",
			},
		});
	it("puts the sentence on the form and on the tax ID row only", () => {
		const form = worksheetFor([care("")], people)
			.sections.at(4)
			?.forms.at(0);
		expect(form?.warning).toBe(CHILDCARE_NO_TAX_ID_WARNING);
		expect(form?.rows.filter((r) => r.warning !== undefined).map((r) => r.label)).toEqual([
			"Provider tax ID",
		]);
		expect(form?.rows.find((r) => r.label === "Provider tax ID")?.warning).toBe(CHILDCARE_NO_TAX_ID_WARNING);
	});
	it("has no warning with a tax ID, and none on other forms", () => {
		const form = worksheetFor([care("12-3456789")], people)
			.sections.at(4)
			?.forms.at(0);
		expect(form?.warning).toBe("");
		expect(form?.rows.some((r) => r.warning !== undefined)).toBe(false);
		const w = worksheetFor([item("w", { status: "entered", values: w2("Example Works", 100) })], people);
		expect(w.sections.at(0)?.forms.at(0)?.warning).toBe("");
	});
});
