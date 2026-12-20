import { describe, expect, it } from "vitest";
import {
	CHILDCARE_NO_TAX_ID_WARNING,
	SSN_WORDS,
	TAX_FORM_KINDS,
	TAX_FORM_WORDS,
	TAX_MAX_CENTS,
	taxValuesCheck,
	taxValuesWarning,
	taxValuesWarnings,
	W2_BOX12_MAX,
	type ChildcareValues,
	type Form1098Values,
	type Form1099IntValues,
	type Form1099RValues,
	type Form5498Values,
	type Nest529Values,
	type NeVehicleTaxValues,
	type TaxValues,
	type W2Values,
} from "../../src/index.ts";

const dashed = ["123", "45", "6789"].join("-");
const ein = ["12", "3456789"].join("-");

const w2: W2Values = {
	kind: "w2",
	employerName: "Example Works",
	employerEin: ein,
	wagesCents: 100,
	federalWithheldCents: 1,
	ssWagesCents: 2,
	ssWithheldCents: 3,
	medicareWagesCents: 4,
	medicareWithheldCents: 5,
	box12: [{ code: "D", cents: 600 }],
	stateWagesCents: 6,
	stateWithheldCents: 7,
};

const f1098: Form1098Values = {
	kind: "1098",
	lenderName: "Sample Mortgage Co",
	interestCents: 1,
	principalCents: 2,
	insurancePremiumsCents: 3,
	pointsCents: 4,
};
const f1099int: Form1099IntValues = {
	kind: "1099-int",
	payerName: "Example Savings",
	interestCents: 1,
	federalWithheldCents: 2,
};
const f1099r: Form1099RValues = {
	kind: "1099-r",
	payerName: "Sample Plan",
	grossCents: 3,
	taxableCents: 2,
	federalWithheldCents: 1,
	distributionCode: "7",
};
const f5498: Form5498Values = {
	kind: "5498",
	trusteeName: "Sample Trustee",
	iraContributionsCents: 1,
	fairMarketValueCents: 2,
};
const care: ChildcareValues = {
	kind: "childcare",
	providerName: "Sample Daycare",
	providerTaxId: ein,
	amountPaidCents: 5,
	childLabel: "Pugsley",
};
const nest: Nest529Values = { kind: "nest-529", accountOwnerLabel: "Morticia", amountCents: 9 };
const vehicle: NeVehicleTaxValues = { kind: "ne-vehicle-tax", totalPaidCents: 10, taxPortionCents: 4 };
const everyKind: readonly TaxValues[] = [w2, f1098, f1099int, f1099r, f5498, care, nest, vehicle];

function failure(values: TaxValues) {
	const result = taxValuesCheck(values);
	if (result.ok) throw new Error("expected a refusal");
	return result;
}

describe("taxValuesCheck (MR-444)", () => {
	it("accepts one good form of every kind and hands it back unchanged", () => {
		expect(everyKind.map((v) => v.kind)).toEqual([...TAX_FORM_KINDS]);
		for (const values of everyKind) expect(taxValuesCheck(values)).toEqual({ ok: true, values });
		for (const kind of TAX_FORM_KINDS) expect(TAX_FORM_WORDS[kind].label).not.toBe("");
	});

	it("tidies words and codes", () => {
		const result = taxValuesCheck({
			...w2,
			employerName: "  Example   Works ",
			employerEin: ` ${ein} `,
			box12: [{ code: " dd ", cents: 5 }],
		});
		expect(result).toMatchObject({
			ok: true,
			values: { employerName: "Example Works", employerEin: ein, box12: [{ code: "DD", cents: 5 }] },
		});
		expect(taxValuesCheck({ ...f1099r, distributionCode: " 1b " })).toMatchObject({
			ok: true,
			values: { distributionCode: "1B" },
		});
	});

	it("bounds every money box: whole cents from $0.00 to the cap", () => {
		const keys = [
			["wagesCents", "box1"],
			["federalWithheldCents", "box2"],
			["ssWagesCents", "box3"],
			["ssWithheldCents", "box4"],
			["medicareWagesCents", "box5"],
			["medicareWithheldCents", "box6"],
			["stateWagesCents", "box16"],
			["stateWithheldCents", "box17"],
		] as const;
		for (const [key, field] of keys) {
			expect(taxValuesCheck({ ...w2, [key]: TAX_MAX_CENTS }).ok).toBe(true);
			expect(taxValuesCheck({ ...w2, [key]: 0 }).ok).toBe(true);
			for (const bad of [-1, TAX_MAX_CENTS + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
				const result = failure({ ...w2, [key]: bad });
				expect(result.first).toBe(field);
				expect(result.errors[field]).toBe("Enter an amount from $0.00 to $10,000,000.00.");
			}
		}
	});

	it("checks every other kind's boxes and says which box", () => {
		expect(failure({ ...f1098, interestCents: -1 }).first).toBe("box1");
		expect(failure({ ...f1098, principalCents: -1 }).first).toBe("box2");
		expect(failure({ ...f1098, insurancePremiumsCents: -1 }).first).toBe("box5");
		expect(failure({ ...f1098, pointsCents: -1 }).first).toBe("box6");
		expect(failure({ ...f1099int, interestCents: -1 }).first).toBe("box1");
		expect(failure({ ...f1099int, federalWithheldCents: -1 }).first).toBe("box4");
		expect(failure({ ...f1099r, grossCents: -1 }).first).toBe("box1");
		expect(failure({ ...f1099r, taxableCents: -1 }).first).toBe("box2a");
		expect(failure({ ...f1099r, federalWithheldCents: -1 }).first).toBe("box4");
		expect(failure({ ...f5498, iraContributionsCents: -1 }).first).toBe("box1");
		expect(failure({ ...f5498, fairMarketValueCents: -1 }).first).toBe("box5");
		expect(failure({ ...care, amountPaidCents: -1 }).first).toBe("amountPaid");
		expect(failure({ ...nest, amountCents: -1 }).first).toBe("amount");
	});

	it("refuses a blank name on every form that has one, with the form's own words", () => {
		const words: Record<string, string> = {
			w2: "Type the employer's name.",
			"1098": "Type the lender's name.",
			"1099-int": "Type the payer's name.",
			"1099-r": "Type the payer's name.",
			"5498": "Type the trustee's name.",
			childcare: "Type the provider's name.",
			"nest-529": "Say whose account it is.",
		};
		const blank = (values: TaxValues): TaxValues => {
			switch (values.kind) {
				case "w2":
					return { ...values, employerName: " " };
				case "1098":
					return { ...values, lenderName: " " };
				case "1099-int":
				case "1099-r":
					return { ...values, payerName: " " };
				case "5498":
					return { ...values, trusteeName: " " };
				case "childcare":
					return { ...values, providerName: " " };
				case "nest-529":
					return { ...values, accountOwnerLabel: " " };
				case "ne-vehicle-tax":
					return values;
			}
		};
		for (const values of everyKind) {
			if (values.kind === "ne-vehicle-tax") continue;
			const result = failure(blank(values));
			expect(Object.values(result.errors)).toEqual([words[values.kind]]);
		}
	});

	it("refuses Social Security shaped text in every text field", () => {
		const attempts: TaxValues[] = [
			{ ...w2, employerName: dashed },
			{ ...w2, employerName: `Works ${dashed.replaceAll("-", "")}` },
			{ ...f1098, lenderName: dashed },
			{ ...f1099int, payerName: dashed },
			{ ...f1099r, payerName: dashed },
			{ ...f5498, trusteeName: dashed },
			{ ...care, providerName: dashed },
			{ ...care, childLabel: dashed },
			{ ...nest, accountOwnerLabel: dashed },
		];
		for (const values of attempts) {
			const result = failure(values);
			expect(Object.values(result.errors)).toEqual([SSN_WORDS]);
		}
	});

	it("keeps employer and provider numbers to the employer shape and refuses a person's number", () => {
		expect(failure({ ...w2, employerEin: dashed })).toMatchObject({
			first: "employerEin",
			errors: { employerEin: SSN_WORDS },
		});
		expect(failure({ ...w2, employerEin: dashed.replaceAll("-", "") }).first).toBe("employerEin");
		expect(failure({ ...w2, employerEin: "12-34" }).errors.employerEin).toBe(
			"Type the 9-digit employer number like 12-3456789, or leave it blank.",
		);
		expect(taxValuesCheck({ ...w2, employerEin: "" }).ok).toBe(true);
		expect(failure({ ...care, providerTaxId: dashed })).toMatchObject({
			first: "providerTaxId",
			errors: { providerTaxId: SSN_WORDS },
		});
		expect(taxValuesCheck({ ...care, providerTaxId: "" }).ok).toBe(true);
	});

	it("checks box 12: a known code shape, a real amount, no repeats, and at most twelve lines", () => {
		expect(taxValuesCheck({ ...w2, box12: [] }).ok).toBe(true);
		expect(
			taxValuesCheck({
				...w2,
				box12: [
					{ code: "AA", cents: 0 },
					{ code: "W", cents: 1 },
				],
			}).ok,
		).toBe(true);
		expect(failure({ ...w2, box12: [{ code: "1", cents: 5 }] }).errors.box12).toBe(
			"A code is one or two letters, like D or DD.",
		);
		expect(failure({ ...w2, box12: [{ code: "DDD", cents: 5 }] }).first).toBe("box12");
		// A letter that capitalises to two is not a code.
		expect(failure({ ...w2, box12: [{ code: "\u00df", cents: 5 }] }).first).toBe("box12");
		expect(failure({ ...f1099r, distributionCode: "\u00df" }).first).toBe("box7");
		expect(failure({ ...w2, box12: [{ code: "", cents: 5 }] }).first).toBe("box12");
		expect(failure({ ...w2, box12: [{ code: "D", cents: -5 }] }).errors.box12).toBe(
			"Enter an amount from $0.00 to $10,000,000.00.",
		);
		expect(
			failure({
				...w2,
				box12: [
					{ code: "D", cents: 1 },
					{ code: "d", cents: 2 },
				],
			}).errors.box12,
		).toBe("The code D is listed twice. Add the amounts and list it once.");
		const letters = "ABCDEFGHIJKLM".split("");
		const many = (n: number) => letters.slice(0, n).map((code) => ({ code, cents: 1 }));
		expect(taxValuesCheck({ ...w2, box12: many(W2_BOX12_MAX) }).ok).toBe(true);
		expect(failure({ ...w2, box12: many(W2_BOX12_MAX + 1) }).errors.box12).toBe(
			"A W-2 has room for 12 codes at most.",
		);
	});

	it("checks the 1099-R distribution code", () => {
		const r = f1099r;
		for (const good of ["7", "G", "1B", "7D"])
			expect(taxValuesCheck({ ...r, distributionCode: good }).ok).toBe(true);
		for (const bad of ["", "123", "a-", "7 D", "ÿ"]) {
			expect(failure({ ...r, distributionCode: bad }).errors.box7).toBe(
				"A distribution code is one or two characters, like 7 or 1B.",
			);
		}
	});

	it("keeps the vehicle tax portion within the total paid", () => {
		const v = vehicle;
		expect(taxValuesCheck({ ...v, totalPaidCents: 100, taxPortionCents: 100 }).ok).toBe(true);
		expect(failure({ ...v, totalPaidCents: 100, taxPortionCents: 101 })).toMatchObject({
			first: "taxPortion",
			errors: { taxPortion: "The part that is tax can't be more than the total paid." },
		});
		expect(failure({ ...v, totalPaidCents: -1, taxPortionCents: 5 }).first).toBe("totalPaid");
		expect(failure({ ...v, totalPaidCents: 5, taxPortionCents: -1 }).first).toBe("taxPortion");
		expect(failure({ ...v, totalPaidCents: -1, taxPortionCents: -1 }).errors).toEqual({
			totalPaid: "Enter an amount from $0.00 to $10,000,000.00.",
			taxPortion: "Enter an amount from $0.00 to $10,000,000.00.",
		});
	});

	it("names the first field to fix in the form's order, and every mistake", () => {
		const result = failure({
			...w2,
			employerName: "",
			employerEin: "x",
			wagesCents: -1,
			stateWithheldCents: -1,
		});
		expect(result.first).toBe("employerName");
		expect(Object.keys(result.errors).sort()).toEqual(["box1", "box17", "employerEin", "employerName"]);
		expect(failure({ ...w2, wagesCents: -1, box12: [{ code: "1", cents: 1 }] }).first).toBe("box1");
		expect(failure({ ...w2, box12: [{ code: "1", cents: 1 }], stateWagesCents: -1 }).first).toBe("box12");
		expect(failure({ ...care, amountPaidCents: -1, childLabel: "" }).first).toBe("amountPaid");
		expect(failure({ ...care, providerTaxId: "x", amountPaidCents: -1 }).first).toBe("providerTaxId");
	});
});

describe("the childcare provider tax ID warning (MR-445)", () => {
	it("saves a childcare form with no provider tax ID and warns in words, not as a mistake", () => {
		const blank: ChildcareValues = { ...care, providerTaxId: "" };
		expect(taxValuesCheck(blank)).toEqual({ ok: true, values: blank });
		expect(taxValuesWarnings(blank)).toEqual({ providerTaxId: CHILDCARE_NO_TAX_ID_WARNING });
		expect(taxValuesWarning(blank)).toBe(CHILDCARE_NO_TAX_ID_WARNING);
		expect(CHILDCARE_NO_TAX_ID_WARNING).toContain("filing program will ask for it");
		expect(CHILDCARE_NO_TAX_ID_WARNING).toContain("isn't stored here");
		expect(CHILDCARE_NO_TAX_ID_WARNING).not.toMatch(/social|ssn/iu);
	});

	it("treats a tax ID of spaces as blank (the check tidies it to blank)", () => {
		expect(taxValuesWarning({ ...care, providerTaxId: "   " })).toBe(CHILDCARE_NO_TAX_ID_WARNING);
	});

	it("does not warn when the tax ID is there, on any other form, or when there are no values", () => {
		expect(taxValuesWarnings(care)).toEqual({});
		expect(taxValuesWarning(care)).toBe("");
		for (const values of everyKind) expect(taxValuesWarning(values)).toBe("");
		expect(taxValuesWarning({ ...care, providerTaxId: "" })).not.toBe("");
		expect(taxValuesWarning(undefined)).toBe("");
	});

	it("still refuses a tax ID shaped like a person's number", () => {
		const ssn = ["123", "45", "6789"].join("-");
		expect(taxValuesCheck({ ...care, providerTaxId: ssn })).toMatchObject({
			ok: false,
			first: "providerTaxId",
		});
	});
});
