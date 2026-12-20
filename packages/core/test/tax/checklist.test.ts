import { describe, expect, it } from "vitest";
import {
	buildChecklist,
	filingYear,
	holderText,
	isNewThisYear,
	itemKey,
	moveTaxStatus,
	parseIsoDate,
	statusCounts,
	SSN_WORDS,
	TAX_HOUSEHOLD,
	TAX_ITEMS_MAX,
	taxItemCheck,
	taxYearCheck,
	valuesFitItem,
	type TaxItem,
	type TaxItemInput,
	type TaxValues,
} from "../../src/index.ts";

const d = parseIsoDate;
const dashed = ["123", "45", "6789"].join("-");

const values: TaxValues = { kind: "nest-529", accountOwnerLabel: "Morticia", amountCents: 100 };
const item = (over: Partial<TaxItem> = {}): TaxItem => ({
	id: "i1",
	formKind: "nest-529",
	label: "NEST 529 Wednesday",
	holder: "household",
	status: "expected",
	whereItLives: "",
	carriedFrom: false,
	...over,
});

describe("taxYearCheck (MR-446)", () => {
	const today = d("2026-12-03");
	it("accepts a year that has happened and is new, with or without an appointment in the filing year", () => {
		expect(taxYearCheck({ taxYear: 2025 }, [], today)).toEqual({ ok: true, taxYear: 2025 });
		expect(taxYearCheck({ taxYear: 2026 }, [2025], today)).toEqual({ ok: true, taxYear: 2026 });
		expect(taxYearCheck({ taxYear: 2025, appointmentDate: "" }, [], today)).toEqual({
			ok: true,
			taxYear: 2025,
		});
		expect(taxYearCheck({ taxYear: 2025, appointmentDate: "2026-03-07" }, [], today)).toEqual({
			ok: true,
			taxYear: 2025,
			appointmentDate: "2026-03-07",
		});
		expect(taxYearCheck({ taxYear: 2025, appointmentDate: "2026-01-01" }, [], today).ok).toBe(true);
		expect(taxYearCheck({ taxYear: 2025, appointmentDate: "2026-12-31" }, [], today).ok).toBe(true);
		expect(taxYearCheck({ taxYear: 2000 }, [], today).ok).toBe(true);
	});

	it("refuses a future, repeated, out-of-range or fractional year", () => {
		expect(taxYearCheck({ taxYear: 2027 }, [], today)).toMatchObject({
			first: "taxYear",
			errors: { taxYear: "That tax year hasn't started yet." },
		});
		expect(taxYearCheck({ taxYear: 2025 }, [2025], today)).toMatchObject({
			errors: { taxYear: "Tax year 2025 is already on the list." },
		});
		expect(taxYearCheck({ taxYear: 1999 }, [], today)).toMatchObject({
			errors: { taxYear: "Pick a tax year from 2000 to 2100." },
		});
		expect(taxYearCheck({ taxYear: 2101 }, [], d("2999-01-01"))).toMatchObject({ first: "taxYear" });
		expect(taxYearCheck({ taxYear: 2100 }, [], d("2999-01-01")).ok).toBe(true);
		expect(taxYearCheck({ taxYear: 2025.5 }, [], today).ok).toBe(false);
		expect(taxYearCheck({ taxYear: Number.NaN }, [], today).ok).toBe(false);
	});

	it("refuses an appointment that is not a real day or not in the filing year", () => {
		expect(taxYearCheck({ taxYear: 2025, appointmentDate: "2026-02-30" }, [], today)).toMatchObject({
			first: "appointmentDate",
			errors: { appointmentDate: "Pick a real day." },
		});
		expect(taxYearCheck({ taxYear: 2025, appointmentDate: "2025-12-31" }, [], today).ok).toBe(false);
		expect(taxYearCheck({ taxYear: 2025, appointmentDate: "2027-01-01" }, [], today)).toMatchObject({
			errors: { appointmentDate: "Pick a day in 2026, the year the return is filed." },
		});
		expect(filingYear(2025)).toBe(2026);
	});

	it("reports both mistakes and the year first", () => {
		const result = taxYearCheck({ taxYear: 2030, appointmentDate: "nope" }, [], today);
		expect(result).toMatchObject({ ok: false, first: "taxYear" });
		expect(result.ok ? [] : Object.keys(result.errors)).toEqual(["taxYear", "appointmentDate"]);
	});
});

describe("taxItemCheck (MR-446)", () => {
	const input: TaxItemInput = {
		formKind: "w2",
		label: "  Example   Works ",
		holder: "gomez",
		whereItLives: " Filen,  Taxes 2025 ",
	};
	const none: TaxItem[] = [];
	const ctx = { peopleIds: ["gomez", "morticia"], existing: none };

	it("accepts and tidies", () => {
		expect(taxItemCheck(input, ctx)).toEqual({
			ok: true,
			item: { formKind: "w2", label: "Example Works", holder: "gomez", whereItLives: "Filen, Taxes 2025" },
		});
		expect(taxItemCheck({ ...input, holder: TAX_HOUSEHOLD, whereItLives: "" }, ctx)).toMatchObject({
			ok: true,
			item: { holder: "household", whereItLives: "" },
		});
	});

	it("refuses an unknown form, a blank label, a stranger and a bad note, naming the first", () => {
		const bad = taxItemCheck(
			{
				...input,
				formKind: Object.assign({}, input, { formKind: "1040" }).formKind,
				label: "",
				holder: "nobody",
				whereItLives: dashed,
			},
			ctx,
		);
		expect(bad).toMatchObject({ ok: false, first: "formKind" });
		expect(bad.ok ? [] : Object.keys(bad.errors)).toEqual(["formKind", "label", "holder", "whereItLives"]);
		expect(taxItemCheck({ ...input, label: dashed }, ctx)).toMatchObject({ errors: { label: SSN_WORDS } });
		expect(taxItemCheck({ ...input, holder: "nobody" }, ctx)).toMatchObject({
			first: "holder",
			errors: { holder: "Pick whose form this is, or the household." },
		});
		expect(taxItemCheck({ ...input, whereItLives: "https://u:p@x.example/a" }, ctx)).toMatchObject({
			first: "whereItLives",
		});
	});

	it("refuses the same form and label twice in a year, capitals and spaces ignored, except for the item being edited", () => {
		const existing = [item({ id: "a", formKind: "w2", label: "Example Works" })];
		expect(taxItemCheck({ ...input, label: "example  WORKS" }, { ...ctx, existing })).toMatchObject({
			first: "label",
			errors: { label: "This year already has that form with that name." },
		});
		expect(taxItemCheck({ ...input, label: "example  WORKS" }, { ...ctx, existing, exceptId: "a" }).ok).toBe(
			true,
		);
		expect(taxItemCheck({ ...input, formKind: "1099-int" }, { ...ctx, existing }).ok).toBe(true);
		expect(taxItemCheck({ ...input, label: "Other" }, { ...ctx, existing }).ok).toBe(true);
	});

	it("holds at most sixty items, and only an add is refused", () => {
		const full = Array.from({ length: TAX_ITEMS_MAX }, (_, n) =>
			item({ id: `i${String(n)}`, label: `Form ${String(n)}` }),
		);
		expect(taxItemCheck({ ...input, label: "One more" }, { ...ctx, existing: full })).toMatchObject({
			first: "formKind",
			errors: { formKind: "A year holds at most 60 forms." },
		});
		expect(taxItemCheck({ ...input, label: "Form 3" }, { ...ctx, existing: full, exceptId: "i3" }).ok).toBe(
			true,
		);
		expect(taxItemCheck({ ...input, label: "One more" }, { ...ctx, existing: full.slice(1) }).ok).toBe(true);
	});
});

describe("moveTaxStatus (MR-447)", () => {
	it("moves one step forward or back", () => {
		expect(moveTaxStatus(item({ status: "expected" }), "received")).toEqual({ ok: true, status: "received" });
		expect(moveTaxStatus(item({ status: "received", values }), "entered")).toEqual({
			ok: true,
			status: "entered",
		});
		expect(moveTaxStatus(item({ status: "received" }), "expected")).toEqual({ ok: true, status: "expected" });
		expect(moveTaxStatus(item({ status: "entered", values }), "received")).toEqual({
			ok: true,
			status: "received",
		});
	});

	it("refuses two steps, staying put and a made-up status", () => {
		const jump = "Move a form one step at a time: expected, received, entered.";
		expect(moveTaxStatus(item({ status: "expected", values }), "entered")).toEqual({
			ok: false,
			message: jump,
		});
		expect(moveTaxStatus(item({ status: "entered", values }), "expected")).toEqual({
			ok: false,
			message: jump,
		});
		expect(moveTaxStatus(item({ status: "received" }), "received")).toEqual({
			ok: false,
			message: "This form is already received.",
		});
		expect(moveTaxStatus(item({ status: "expected" }), "expected").ok).toBe(false);
		expect(moveTaxStatus(item(), Object.assign({}, item(), { status: "done" }).status)).toEqual({
			ok: false,
			message: "That isn't a status.",
		});
	});

	it("enters only with saved, matching, valid numbers", () => {
		expect(moveTaxStatus(item({ status: "received" }), "entered")).toEqual({
			ok: false,
			message: "Save the numbers from the form before marking it entered.",
		});
		const wrong: TaxValues = { kind: "ne-vehicle-tax", totalPaidCents: 1, taxPortionCents: 1 };
		const needLook = "The saved numbers need a look before this form can be marked entered.";
		expect(moveTaxStatus(item({ status: "received", values: wrong }), "entered")).toEqual({
			ok: false,
			message: needLook,
		});
		const broken: TaxValues = { kind: "nest-529", accountOwnerLabel: "", amountCents: 1 };
		expect(moveTaxStatus(item({ status: "received", values: broken }), "entered")).toEqual({
			ok: false,
			message: needLook,
		});
	});

	it("knows whether values fit the item's form", () => {
		expect(valuesFitItem(item(), values)).toBe(true);
		expect(valuesFitItem(item({ formKind: "w2" }), values)).toBe(false);
	});
});

describe("buildChecklist and isNewThisYear (MR-448, MR-449)", () => {
	const last = [
		item({
			id: "a",
			formKind: "w2",
			label: "Example Works",
			holder: "gomez",
			status: "entered",
			whereItLives: "Filen",
			values,
		}),
		item({ id: "b", formKind: "1098", label: "Sample Mortgage Co", status: "received", carriedFrom: true }),
	];

	it("carries kind, label, holder and note forward as expected, and nothing else", () => {
		expect(buildChecklist(last)).toEqual([
			{
				formKind: "w2",
				label: "Example Works",
				holder: "gomez",
				whereItLives: "Filen",
				status: "expected",
				carriedFrom: true,
			},
			{
				formKind: "1098",
				label: "Sample Mortgage Co",
				holder: "household",
				whereItLives: "",
				status: "expected",
				carriedFrom: true,
			},
		]);
		expect(buildChecklist([])).toEqual([]);
	});

	it("calls an item new when last year's list has no such form and label", () => {
		const candidate = { formKind: "w2", label: "Sample Bakery", carriedFrom: false } as const;
		expect(isNewThisYear(candidate, last)).toBe(true);
		expect(isNewThisYear({ ...candidate, label: "example  works" }, last)).toBe(false);
		expect(isNewThisYear({ ...candidate, label: "Example Works", formKind: "1099-int" }, last)).toBe(true);
		expect(isNewThisYear({ ...candidate, carriedFrom: true }, last)).toBe(false);
		expect(isNewThisYear(candidate, undefined)).toBe(false);
		expect(isNewThisYear(candidate, [])).toBe(true);
		expect(itemKey("w2", " A  b ")).toBe(itemKey("w2", "a b"));
		expect(itemKey("w2", "a")).not.toBe(itemKey("1098", "a"));
	});
});

describe("words and counts", () => {
	it("words a holder, and counts statuses", () => {
		const people = [{ id: "gomez", name: "Gomez" }];
		expect(holderText("household", people)).toBe("Household");
		expect(holderText("gomez", people)).toBe("Gomez");
		expect(holderText("gone", people)).toBe("Someone no longer listed");
		expect(statusCounts([])).toEqual({ expected: 0, received: 0, entered: 0 });
		expect(
			statusCounts([
				item(),
				item({ status: "entered" }),
				item({ status: "entered" }),
				item({ status: "received" }),
			]),
		).toEqual({
			expected: 1,
			received: 1,
			entered: 2,
		});
	});
});
