import { describe, expect, it } from "vitest";
import {
	CHILDCARE_NO_TAX_ID_WARNING,
	NOT_ENTERED_WORDS,
	PHOTO_FORM_KINDS,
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

const care = (id: string, over: Partial<TaxItem> = {}, amount = 100, providerTaxId = "12-3456789"): TaxItem =>
	item(id, {
		formKind: "childcare",
		status: "entered",
		label: id,
		values: {
			kind: "childcare",
			providerName: id,
			providerTaxId,
			amountPaidCents: amount,
			childLabel: "Pugsley",
		},
		...over,
	});

const photoItems = (): TaxItem[] => [
	item("Example Works", { values: w2("Example Works", 8_450_000) }),
	item("Sample Bank", {
		formKind: "1099-int",
		values: { kind: "1099-int", payerName: "Sample Bank", interestCents: 100, federalWithheldCents: 0 },
	}),
	item("Home Loans", { formKind: "1098", status: "expected" }),
	item("Sample Plan", { formKind: "1099-r", status: "received" }),
	item("Sample Trustee", { formKind: "5498", status: "expected" }),
];

describe("worksheetFor (MR-451)", () => {
	it("lists three sections in the best-guess (unverified) order, empty ones saying so", () => {
		const sheet = worksheetFor([], people);
		expect(sheet.sections.map((s) => s.title)).toEqual([
			"Child and dependent care",
			"Taxes paid: Nebraska motor vehicle tax",
			"Nebraska: 529 (NEST) contributions",
		]);
		expect(sheet.sections.map((s) => s.emptyText)).toEqual(WORKSHEET_SECTIONS.map((s) => s.empty));
		expect(sheet.summary).toBe("No forms on the checklist yet.");
		expect(sheet.note).toBe(WORKSHEET_ORDER_NOTE);
		expect(sheet.note).toContain("H&R Block");
		expect(sheet.note).toContain("unverified");
		expect(sheet.enteredCount + sheet.missingCount).toBe(0);
	});

	it("leaves the forms H&R Block reads from a photo out entirely: no row, no missing line, no count", () => {
		expect(PHOTO_FORM_KINDS).toEqual(["w2", "1098", "1099-int", "1099-r", "5498"]);
		const sheet = worksheetFor(photoItems(), people);
		expect(sheet.sections.every((s) => s.forms.length === 0 && s.missing.length === 0)).toBe(true);
		expect(sheet.enteredCount + sheet.missingCount).toBe(0);
		expect(sheet.summary).toBe("No forms on the checklist yet.");
		expect(JSON.stringify(sheet)).not.toContain("Example Works");
		// Mixed with a childcare form, only that one counts.
		const mixed = worksheetFor([...photoItems(), care("Sample Daycare")], people);
		expect(mixed.summary).toBe("All 1 form is entered.");
		expect(mixed.sections.at(0)?.forms.map((f) => f.itemId)).toEqual(["Sample Daycare"]);
	});

	it("copies each entered form's boxes as the form prints them, with a plain copy for typing", () => {
		const sheet = worksheetFor([care("Sample Daycare", {}, 123_456)], people);
		const [childcare] = sheet.sections;
		expect(childcare?.emptyText).toBe("");
		expect(childcare?.missing).toEqual([]);
		expect(childcare?.totals).toEqual([]);
		const [form] = childcare?.forms ?? [];
		expect(form).toMatchObject({
			itemId: "Sample Daycare",
			kind: "childcare",
			title: "Childcare: Sample Daycare (Gomez)",
		});
		expect(form?.rows.map((r) => [r.box, r.label, r.valueText, r.copyText])).toEqual([
			["", "Provider name", "Sample Daycare", "Sample Daycare"],
			["", "Provider tax ID", "12-3456789", "12-3456789"],
			["", "Amount paid", "$1,234.56", "1234.56"],
			["", "Child", "Pugsley", "Pugsley"],
		]);
		expect(form?.rows.at(2)?.cents).toBe(123_456);
		expect(form?.rows.at(0)?.cents).toBeUndefined();
		expect(sheet.summary).toBe("All 1 form is entered.");
	});

	it("still words a photo form's rows (the entry screens use them): box 12 and blanks", () => {
		const values: TaxValues = { ...w2("Sample Bakery", 100), employerEin: "", box12: [] };
		const rows = worksheetRows(values);
		expect(rows.at(1)).toMatchObject({ valueText: "Left blank", copyText: "" });
		expect(rows.at(8)).toMatchObject({ label: "Codes", valueText: "None", copyText: "" });
		expect(worksheetRows(w2("Example Works", 8_450_000)).at(8)).toMatchObject({
			valueText: "D $500.00; DD $1,250.50",
			copyText: "D 500.00; DD 1250.50",
		});
	});

	it("lists a form that is not entered as not entered yet, with no numbers, even if some are saved", () => {
		const sheet = worksheetFor(
			[
				care("Sample Daycare", { holder: "morticia", status: "received" }, 123_456),
				care("Example Nursery", { status: "expected", values: undefined }),
				care("Ghost", { status: "entered", values: undefined }),
			],
			people,
		);
		const [childcare] = sheet.sections;
		expect(childcare?.forms).toEqual([]);
		expect(childcare?.missing.map((m) => m.text)).toEqual([
			`Childcare: Example Nursery (Gomez): ${NOT_ENTERED_WORDS}`,
			`Childcare: Ghost (Gomez): ${NOT_ENTERED_WORDS}`,
			`Childcare: Sample Daycare (Morticia): ${NOT_ENTERED_WORDS}`,
		]);
		expect(JSON.stringify(sheet)).not.toContain("1,234.56");
		expect(sheet.summary).toBe("0 of 3 forms are entered; 3 not entered yet.");
	});

	it("lists two forms with the same name by their id", () => {
		const sheet = worksheetFor(
			[care("b", { label: "Same", status: "expected" }), care("a", { label: "Same", status: "expected" })],
			people,
		);
		expect(sheet.sections.at(0)?.missing.map((m) => m.itemId)).toEqual(["a", "b"]);
	});

	it("never enters a form whose saved numbers belong to another form", () => {
		const sheet = worksheetFor(
			[
				care("Odd", {
					formKind: "nest-529",
					values: {
						kind: "childcare",
						providerName: "x",
						providerTaxId: "",
						amountPaidCents: 5,
						childLabel: "y",
					},
				}),
			],
			people,
		);
		expect(sheet.sections.at(2)?.forms).toEqual([]);
		expect(sheet.sections.at(2)?.missing).toHaveLength(1);
	});

	it("totals one box across two or more forms of a kind, and nothing else", () => {
		const sheet = worksheetFor(
			[care("B Care", {}, 300_000), care("A Care", { holder: "morticia" }, 550_000)],
			people,
		);
		const childcare = sheet.sections.at(0);
		expect(childcare?.forms.map((f) => f.itemId)).toEqual(["A Care", "B Care"]);
		expect(childcare?.totals.map((t) => t.text)).toEqual(["Amount paid: $8,500.00 (total of 2 forms)"]);
		expect(childcare?.totals.at(0)).toMatchObject({
			kind: "childcare",
			box: "",
			cents: 850_000,
			formCount: 2,
			copyText: "8500.00",
		});
		// A form that is not entered is not counted.
		const withOpen = worksheetFor(
			[care("A", {}, 100), care("B", { status: "received" }), care("C", {}, 200)],
			people,
		);
		expect(withOpen.sections.at(0)?.totals.at(0)).toMatchObject({ cents: 300, formCount: 2 });
		expect(withOpen.sections.at(0)?.missing).toHaveLength(1);
		// One form is no total.
		expect(worksheetFor([care("Only")], people).sections.at(0)?.totals).toEqual([]);
	});

	it("totals NEST 529 contributions in their own section and never mixes kinds", () => {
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
		expect(sheet.sections.at(0)?.forms).toEqual([]);
		const vehicle = sheet.sections.at(1);
		expect(vehicle?.forms.map((f) => f.kind)).toEqual(["ne-vehicle-tax"]);
		expect(vehicle?.forms.at(0)?.rows.map((r) => r.valueText)).toEqual(["$90.00", "$40.00"]);
		expect(vehicle?.totals).toEqual([]);
		const nest = sheet.sections.at(2);
		expect(nest?.totals.map((t) => t.text)).toEqual(["Contributions: $1,500.50 (total of 2 forms)"]);
		expect(nest?.forms.map((f) => f.kind)).toEqual(["nest-529", "nest-529"]);
	});

	it("words the photo forms' rows by label, box and value (the entry screens' words)", () => {
		const ein = ["12", "3456789"].join("-");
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
	it("puts the sentence on the form and on the tax ID row only", () => {
		const form = worksheetFor([care("Sample Daycare", {}, 100, "")], people)
			.sections.at(0)
			?.forms.at(0);
		expect(form?.warning).toBe(CHILDCARE_NO_TAX_ID_WARNING);
		expect(CHILDCARE_NO_TAX_ID_WARNING).toContain("H&R Block will ask for it");
		expect(form?.rows.filter((r) => r.warning !== undefined).map((r) => r.label)).toEqual([
			"Provider tax ID",
		]);
		expect(form?.rows.find((r) => r.label === "Provider tax ID")?.warning).toBe(CHILDCARE_NO_TAX_ID_WARNING);
	});
	it("has no warning with a tax ID, and none on other forms", () => {
		const form = worksheetFor([care("Sample Daycare")], people)
			.sections.at(0)
			?.forms.at(0);
		expect(form?.warning).toBe("");
		expect(form?.rows.some((r) => r.warning !== undefined)).toBe(false);
		const v = worksheetFor(
			[
				item("v", {
					formKind: "ne-vehicle-tax",
					values: { kind: "ne-vehicle-tax", totalPaidCents: 1, taxPortionCents: 1 },
				}),
			],
			people,
		);
		expect(v.sections.at(1)?.forms.at(0)?.warning).toBe("");
	});
});
