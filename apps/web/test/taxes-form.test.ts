import { TAX_FORM_KINDS, type TaxFormKind, type TaxItem, type TaxValues } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	blankTaxDraft,
	blankTaxItemForm,
	taxDraftOf,
	taxItemFormOf,
	taxItemRead,
	taxResultRead,
	taxValuesRead,
	TAX_FORM_FIELDS,
	type TaxDraft,
} from "../src/pages/taxes/taxes-form.ts";

/** Made-up numbers; the employer number is built from parts. */
const ein = ["12", "3450001"].join("-");
const ssn = ["123", "45", "6789"].join("-");
const nineDigits = ["123", "456", "789"].join("");

const GOOD: Readonly<Record<TaxFormKind, TaxValues>> = {
	w2: {
		kind: "w2",
		employerName: "Example Works",
		employerEin: ein,
		wagesCents: 9_100_000,
		federalWithheldCents: 910_000,
		ssWagesCents: 9_100_000,
		ssWithheldCents: 564_200,
		medicareWagesCents: 9_100_000,
		medicareWithheldCents: 131_950,
		box12: [{ code: "D", cents: 620_000 }],
		stateWagesCents: 9_100_000,
		stateWithheldCents: 330_000,
	},
	"1098": {
		kind: "1098",
		lenderName: "Sample Mortgage Co",
		interestCents: 1_120_000,
		principalCents: 21_000_000,
		insurancePremiumsCents: 12_345,
		pointsCents: 0,
	},
	"1099-int": {
		kind: "1099-int",
		payerName: "Example Savings",
		interestCents: 41_200,
		federalWithheldCents: 5,
	},
	"1099-r": {
		kind: "1099-r",
		payerName: "Sample Retirement Plan",
		grossCents: 300_000,
		taxableCents: 250_000,
		federalWithheldCents: 30_000,
		distributionCode: "7",
	},
	"5498": {
		kind: "5498",
		trusteeName: "Sample IRA Trustee",
		iraContributionsCents: 650_000,
		fairMarketValueCents: 5_600_000,
	},
	childcare: {
		kind: "childcare",
		providerName: "Sample Daycare",
		providerTaxId: ein,
		amountPaidCents: 640_000,
		childLabel: "Wednesday",
	},
	"nest-529": { kind: "nest-529", accountOwnerLabel: "Morticia", amountCents: 275_000 },
	"ne-vehicle-tax": { kind: "ne-vehicle-tax", totalPaidCents: 100_000, taxPortionCents: 60_000 },
};

describe("every form kind reads what it saved, so what is typed is exactly what is kept", () => {
	it.each(TAX_FORM_KINDS)("%s: saved values go to text and read back the same", (kind) => {
		const draft = taxDraftOf(kind, GOOD[kind]);
		expect(taxValuesRead(kind, draft)).toEqual({ ok: true, values: GOOD[kind] });
	});

	it.each(TAX_FORM_KINDS)("%s: a box left blank is $0.00 and the words still need typing", (kind) => {
		const read = taxValuesRead(kind, blankTaxDraft());
		// Every kind but the vehicle tax has a name to type.
		if (kind === "ne-vehicle-tax") expect(read.ok).toBe(true);
		else expect(read.ok).toBe(false);
	});

	it("shows dollars as typed text (1200.00), never cents", () => {
		expect(taxDraftOf("1098", GOOD["1098"]).texts["interestCents"]).toBe("11200.00");
		expect(taxDraftOf("1098", GOOD["1098"]).texts["insurancePremiumsCents"]).toBe("123.45");
		expect(taxDraftOf("1098", GOOD["1098"]).texts["pointsCents"]).toBe("0.00");
		expect(taxDraftOf("1098", GOOD["1098"]).texts["lenderName"]).toBe("Sample Mortgage Co");
	});

	it("a form with no saved numbers, or numbers of another kind, starts blank", () => {
		expect(taxDraftOf("w2", undefined)).toEqual(blankTaxDraft());
		expect(taxDraftOf("w2", GOOD["1098"])).toEqual(blankTaxDraft());
	});

	it("lists the boxes in the paper's order, with their box numbers", () => {
		expect(TAX_FORM_FIELDS.w2.map((f) => f.box)).toEqual([
			"",
			"",
			"Box 1",
			"Box 2",
			"Box 3",
			"Box 4",
			"Box 5",
			"Box 6",
			"Box 16",
			"Box 17",
		]);
		expect(TAX_FORM_FIELDS["1099-r"].map((f) => f.box)).toEqual(["", "Box 1", "Box 2a", "Box 4", "Box 7"]);
		expect(TAX_FORM_FIELDS["1098"].map((f) => f.box)).toEqual(["", "Box 1", "Box 2", "Box 5", "Box 6"]);
	});
});

/** The draft with one box of `kind` typed as `text`. */
const typedBox = (kind: TaxFormKind, key: string, text: string): TaxDraft => {
	const draft = taxDraftOf(kind, GOOD[kind]);
	return { ...draft, texts: { ...draft.texts, [key]: text } };
};

describe("a mistake sits on the box it is about", () => {
	for (const kind of TAX_FORM_KINDS) {
		for (const field of TAX_FORM_FIELDS[kind].filter((f) => f.type === "money")) {
			it(`${kind}: "${field.label}" typed as words is named ${field.error}`, () => {
				const read = taxValuesRead(kind, typedBox(kind, field.key, "lots"));
				expect(read).toMatchObject({ ok: false, first: field.error });
				if (!read.ok)
					expect(read.errors[field.error]).toBe("Enter an amount in dollars and cents, like 12.50.");
			});
		}
	}

	it("a negative box, and a box over the most a box may hold, are core's words", () => {
		const negative = taxValuesRead("1099-int", typedBox("1099-int", "interestCents", "-5"));
		expect(negative).toMatchObject({ ok: false, first: "box1" });
		const big = taxValuesRead("1099-int", typedBox("1099-int", "interestCents", "10000001"));
		expect(big).toMatchObject({ ok: false, first: "box1" });
		if (!big.ok) expect(big.errors.box1).toBe("Enter an amount from $0.00 to $10,000,000.00.");
	});

	it("the vehicle tax part can't pass the total, and the first mistake is the one the form shows first", () => {
		const read = taxValuesRead("ne-vehicle-tax", {
			...blankTaxDraft(),
			texts: { totalPaidCents: "100", taxPortionCents: "200" },
		});
		expect(read).toMatchObject({ ok: false, first: "taxPortion" });
	});

	it("the first to fix is the earliest on the form: a name before a box, box 1 before box 2", () => {
		const read = taxValuesRead("1099-int", {
			...blankTaxDraft(),
			texts: { payerName: "", interestCents: "x", federalWithheldCents: "y" },
		});
		expect(read).toMatchObject({ ok: false, first: "name" });
		const boxes = taxValuesRead("1099-int", typedBox("1099-int", "federalWithheldCents", "y"));
		expect(boxes).toMatchObject({ ok: false, first: "box4" });
		const both = taxValuesRead("1099-int", {
			...taxDraftOf("1099-int", GOOD["1099-int"]),
			texts: { payerName: "Example Savings", interestCents: "x", federalWithheldCents: "y" },
		});
		expect(both).toMatchObject({ ok: false, first: "box1" });
	});
});

describe("text that looks like a Social Security number is refused in every free-text box", () => {
	const wordBoxes = TAX_FORM_KINDS.flatMap((kind) =>
		TAX_FORM_FIELDS[kind].filter((f) => f.type === "text").map((f) => [kind, f.key, f.error] as const),
	);
	it.each(wordBoxes)("%s: %s", (kind, key, error) => {
		for (const typed of [ssn, nineDigits]) {
			const read = taxValuesRead(kind, typedBox(kind, key, typed));
			expect(read.ok).toBe(false);
			if (!read.ok) expect(read.errors[error]).toBeDefined();
		}
	});

	it("an employer number is a shape, never a Social Security number", () => {
		expect(taxValuesRead("w2", typedBox("w2", "employerEin", ssn))).toMatchObject({
			ok: false,
			first: "employerEin",
		});
		expect(taxValuesRead("childcare", typedBox("childcare", "providerTaxId", ssn))).toMatchObject({
			ok: false,
			first: "providerTaxId",
		});
		expect(taxValuesRead("w2", typedBox("w2", "employerEin", "")).ok).toBe(true);
	});

	it("the where-it-lives note refuses one too", () => {
		const read = taxItemRead({ ...blankTaxItemForm(), label: "Example Works", whereItLives: ssn }, [], []);
		expect(read).toMatchObject({ ok: false, first: "whereItLives" });
	});
});

describe("the 1099-R code and the W-2's box 12", () => {
	it("a code is one or two characters and is read in capitals", () => {
		const read = taxValuesRead("1099-r", typedBox("1099-r", "distributionCode", "1b"));
		expect(read).toMatchObject({ ok: true, values: { distributionCode: "1B" } });
		expect(taxValuesRead("1099-r", typedBox("1099-r", "distributionCode", "123"))).toMatchObject({
			ok: false,
			first: "box7",
		});
		expect(taxValuesRead("1099-r", typedBox("1099-r", "distributionCode", ""))).toMatchObject({
			ok: false,
			first: "box7",
		});
	});

	const withLines = (box12: TaxDraft["box12"]): TaxDraft => ({ ...taxDraftOf("w2", GOOD.w2), box12 });

	it("reads each line to cents, skips a line left wholly blank and capitalises the code", () => {
		const read = taxValuesRead(
			"w2",
			withLines([
				{ code: "d", amountText: "6200.00" },
				{ code: "", amountText: "" },
				{ code: "dd", amountText: "" },
			]),
		);
		expect(read).toMatchObject({
			ok: true,
			values: {
				box12: [
					{ code: "D", cents: 620_000 },
					{ code: "DD", cents: 0 },
				],
			},
		});
	});

	it("an amount that is not one, a bad code, a repeat and too many lines are each named box12", () => {
		const bad = taxValuesRead("w2", withLines([{ code: "D", amountText: "x" }]));
		expect(bad).toMatchObject({ ok: false, first: "box12" });
		if (!bad.ok) expect(bad.errors.box12).toBe("Enter an amount in dollars and cents, like 12.50.");
		expect(taxValuesRead("w2", withLines([{ code: "D1", amountText: "1" }]))).toMatchObject({
			ok: false,
			first: "box12",
		});
		expect(taxValuesRead("w2", withLines([{ code: "", amountText: "5" }]))).toMatchObject({
			ok: false,
			first: "box12",
		});
		expect(
			taxValuesRead(
				"w2",
				withLines([
					{ code: "D", amountText: "1" },
					{ code: "d", amountText: "2" },
				]),
			),
		).toMatchObject({ ok: false, first: "box12" });
		const many = Array.from({ length: 13 }, (_, n) => ({
			code: String.fromCharCode(65 + n),
			amountText: "1",
		}));
		expect(taxValuesRead("w2", withLines(many))).toMatchObject({ ok: false, first: "box12" });
	});

	it("the first mistake counts box 12 after box 6 and before box 16", () => {
		const draft: TaxDraft = {
			...taxDraftOf("w2", GOOD.w2),
			texts: { ...taxDraftOf("w2", GOOD.w2).texts, stateWagesCents: "x" },
			box12: [{ code: "D1", amountText: "1" }],
		};
		expect(taxValuesRead("w2", draft)).toMatchObject({ ok: false, first: "box12" });
		const early: TaxDraft = { ...draft, texts: { ...draft.texts, medicareWithheldCents: "x" } };
		expect(taxValuesRead("w2", early)).toMatchObject({ ok: false, first: "box6" });
	});

	it("a saved W-2's lines come back as typed dollars", () => {
		expect(taxDraftOf("w2", GOOD.w2).box12).toEqual([{ code: "D", amountText: "6200.00" }]);
		expect(taxDraftOf("1098", GOOD["1098"]).box12).toEqual([]);
	});
});

describe("the details of a form on the list", () => {
	const existing: TaxItem = {
		id: "t1",
		formKind: "w2",
		label: "Example Works",
		holder: "gomez",
		status: "expected",
		whereItLives: "Filen, Taxes folder",
		carriedFrom: false,
	};

	it("starts as a household W-2 with nothing typed, and an existing form starts as it is saved", () => {
		expect(blankTaxItemForm()).toEqual({ formKind: "w2", label: "", holder: "household", whereItLives: "" });
		expect(taxItemFormOf(existing)).toEqual({
			formKind: "w2",
			label: "Example Works",
			holder: "gomez",
			whereItLives: "Filen, Taxes folder",
		});
	});

	it("is read by core's check: tidied text back, or the first field to fix", () => {
		expect(
			taxItemRead({ ...taxItemFormOf(existing), label: "  Sample Bakery  " }, ["gomez"], [existing]),
		).toEqual({
			ok: true,
			input: { formKind: "w2", label: "Sample Bakery", holder: "gomez", whereItLives: "Filen, Taxes folder" },
		});
		expect(taxItemRead({ ...blankTaxItemForm(), label: "" }, ["gomez"], [])).toMatchObject({
			ok: false,
			first: "label",
		});
		expect(taxItemRead({ ...blankTaxItemForm(), label: "X", holder: "nobody" }, ["gomez"], [])).toMatchObject(
			{
				ok: false,
				first: "holder",
			},
		);
	});

	it("a repeat is refused, except by the form being changed itself", () => {
		const same = taxItemFormOf(existing);
		expect(taxItemRead(same, ["gomez"], [existing])).toMatchObject({ ok: false, first: "label" });
		expect(taxItemRead(same, ["gomez"], [existing], "t1").ok).toBe(true);
	});
});

describe("taxResultRead", () => {
	it("reads dollars into whole cents for a refund or owed", () => {
		expect(taxResultRead("refund", "1,425.50")).toEqual({
			ok: true,
			result: { kind: "refund", cents: 142_550 },
		});
		expect(taxResultRead("owed", "$380")).toEqual({ ok: true, result: { kind: "owed", cents: 38_000 } });
		expect(taxResultRead("owed", "0")).toEqual({ ok: true, result: { kind: "owed", cents: 0 } });
	});

	it("says a kind that isn't chosen and a mistyped amount, each on its own box, the kind first", () => {
		expect(taxResultRead("", "12")).toMatchObject({ ok: false, first: "resultKind" });
		expect(taxResultRead("refund", "")).toMatchObject({
			ok: false,
			first: "resultAmount",
			errors: { resultAmount: "Enter an amount in dollars and cents, like 12.50." },
		});
		expect(taxResultRead("refund", "1.234")).toMatchObject({ ok: false, first: "resultAmount" });
		const both = taxResultRead("", "x");
		expect(both).toMatchObject({ ok: false, first: "resultKind" });
		if (!both.ok) expect(Object.keys(both.errors).sort()).toEqual(["resultAmount", "resultKind"]);
	});

	it("refuses an amount over the limit with core's words", () => {
		expect(taxResultRead("owed", "10,000,000.01")).toMatchObject({
			ok: false,
			first: "resultAmount",
			errors: { resultAmount: "Enter an amount from $0.00 to $10,000,000.00." },
		});
		expect(taxResultRead("owed", "10,000,000.00").ok).toBe(true);
	});
});
