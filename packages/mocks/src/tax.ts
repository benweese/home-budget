/**
 * What the Addams household keeps for its taxes (MR-446 to MR-453): the forms of tax year 2025 (the year being filed in the demo's
 * 2026) and of 2024, every employer, lender and amount made up. Employer numbers are built from parts so no digit run sits in the
 * source. Each call builds a fresh copy; the Worker's seed loads the same rows into the tax tables so the demo and the local
 * database show them.
 */

import {
	parseIsoDate,
	type IsoDate,
	type TaxesSnapshot,
	type TaxItem,
	type TaxResult,
	type TaxPerson,
	type TaxYearData,
} from "@home-budget/core";
import { people } from "./addams.ts";

const d = parseIsoDate;

/** A made-up employer number, `NN-NNNNNNN`, from its two parts. */
const ein = (head: string, tail: string): string => `${head}-${tail}`;

/** The tax years the demo has, newest first. */
export const taxYears: readonly number[] = [2025, 2024];

/** The day of the Addams' tax appointment for tax year 2025 (a Saturday in the demo's December). */
export const taxAppointment2025 = d("2026-12-12");

/** Tax year 2024's checklist: every form the household expected then, all entered. */
export function taxItems2024(): readonly TaxItem[] {
	const base = { whereItLives: "Filen, Taxes 2024 folder", carriedFrom: false } as const;
	return [
		{
			...base,
			id: "tax-item-101",
			formKind: "w2",
			label: "Example Works",
			holder: "gomez",
			status: "entered",
			values: {
				kind: "w2",
				employerName: "Example Works",
				employerEin: ein("12", "3450001"),
				wagesCents: 8_200_000,
				federalWithheldCents: 820_000,
				ssWagesCents: 8_200_000,
				ssWithheldCents: 508_400,
				medicareWagesCents: 8_200_000,
				medicareWithheldCents: 118_900,
				box12: [{ code: "D", cents: 600_000 }],
				stateWagesCents: 8_200_000,
				stateWithheldCents: 310_000,
			},
		},
		{
			...base,
			id: "tax-item-102",
			formKind: "w2",
			label: "Sample Bakery",
			holder: "morticia",
			status: "entered",
			values: {
				kind: "w2",
				employerName: "Sample Bakery",
				employerEin: ein("12", "3450002"),
				wagesCents: 1_900_000,
				federalWithheldCents: 120_000,
				ssWagesCents: 1_900_000,
				ssWithheldCents: 117_800,
				medicareWagesCents: 1_900_000,
				medicareWithheldCents: 27_550,
				box12: [],
				stateWagesCents: 1_900_000,
				stateWithheldCents: 70_000,
			},
		},
		{
			...base,
			id: "tax-item-103",
			formKind: "1099-int",
			label: "Example Savings",
			holder: "household",
			status: "entered",
			values: {
				kind: "1099-int",
				payerName: "Example Savings",
				interestCents: 41_200,
				federalWithheldCents: 0,
			},
		},
		{
			...base,
			id: "tax-item-104",
			formKind: "1098",
			label: "Sample Mortgage Co",
			holder: "household",
			status: "entered",
			values: {
				kind: "1098",
				lenderName: "Sample Mortgage Co",
				interestCents: 1_120_000,
				principalCents: 21_000_000,
				insurancePremiumsCents: 0,
				pointsCents: 0,
			},
		},
		{
			...base,
			id: "tax-item-105",
			formKind: "1099-r",
			label: "Sample Retirement Plan",
			holder: "gomez",
			status: "entered",
			values: {
				kind: "1099-r",
				payerName: "Sample Retirement Plan",
				grossCents: 300_000,
				taxableCents: 300_000,
				federalWithheldCents: 30_000,
				distributionCode: "7",
			},
		},
		{
			...base,
			id: "tax-item-106",
			formKind: "5498",
			label: "Sample IRA Trustee",
			holder: "gomez",
			status: "entered",
			values: {
				kind: "5498",
				trusteeName: "Sample IRA Trustee",
				iraContributionsCents: 600_000,
				fairMarketValueCents: 4_800_000,
			},
		},
		{
			...base,
			id: "tax-item-107",
			formKind: "nest-529",
			label: "NEST 529 Wednesday",
			holder: "household",
			status: "entered",
			values: { kind: "nest-529", accountOwnerLabel: "Morticia", amountCents: 250_000 },
		},
		{
			...base,
			id: "tax-item-108",
			formKind: "ne-vehicle-tax",
			label: "Sample County Notice",
			holder: "household",
			status: "entered",
			values: { kind: "ne-vehicle-tax", totalPaidCents: 184_000, taxPortionCents: 61_000 },
		},
	];
}

/**
 * Tax year 2025's checklist: last year's eight forms carried forward, plus one new this year (a childcare statement). Some are
 * entered, one is received with its numbers saved, one is received only, and the rest are still expected.
 */
export function taxItems2025(): readonly TaxItem[] {
	const carried = { whereItLives: "Filen, Taxes 2025 folder", carriedFrom: true } as const;
	return [
		{
			...carried,
			id: "tax-item-201",
			formKind: "w2",
			label: "Example Works",
			holder: "gomez",
			status: "entered",
			values: {
				kind: "w2",
				employerName: "Example Works",
				employerEin: ein("12", "3450001"),
				wagesCents: 8_450_000,
				federalWithheldCents: 845_000,
				ssWagesCents: 8_450_000,
				ssWithheldCents: 523_900,
				medicareWagesCents: 8_450_000,
				medicareWithheldCents: 122_500,
				box12: [{ code: "D", cents: 620_000 }],
				stateWagesCents: 8_450_000,
				stateWithheldCents: 320_000,
			},
		},
		{
			...carried,
			id: "tax-item-202",
			formKind: "w2",
			label: "Sample Bakery",
			holder: "morticia",
			status: "received",
		},
		{
			...carried,
			id: "tax-item-203",
			formKind: "1099-int",
			label: "Example Savings",
			holder: "household",
			status: "entered",
			values: {
				kind: "1099-int",
				payerName: "Example Savings",
				interestCents: 52_900,
				federalWithheldCents: 0,
			},
		},
		{
			...carried,
			id: "tax-item-204",
			formKind: "1098",
			label: "Sample Mortgage Co",
			holder: "household",
			status: "entered",
			values: {
				kind: "1098",
				lenderName: "Sample Mortgage Co",
				interestCents: 1_095_000,
				principalCents: 20_400_000,
				insurancePremiumsCents: 0,
				pointsCents: 0,
			},
		},
		{
			...carried,
			id: "tax-item-205",
			formKind: "1099-r",
			label: "Sample Retirement Plan",
			holder: "gomez",
			status: "expected",
		},
		{
			...carried,
			id: "tax-item-206",
			formKind: "5498",
			label: "Sample IRA Trustee",
			holder: "gomez",
			status: "received",
			values: {
				kind: "5498",
				trusteeName: "Sample IRA Trustee",
				iraContributionsCents: 650_000,
				fairMarketValueCents: 5_600_000,
			},
		},
		{
			...carried,
			id: "tax-item-207",
			formKind: "nest-529",
			label: "NEST 529 Wednesday",
			holder: "household",
			status: "entered",
			values: { kind: "nest-529", accountOwnerLabel: "Morticia", amountCents: 275_000 },
		},
		{
			...carried,
			id: "tax-item-208",
			formKind: "ne-vehicle-tax",
			label: "Sample County Notice",
			holder: "household",
			status: "expected",
		},
		{
			id: "tax-item-209",
			formKind: "childcare",
			label: "Sample Daycare",
			holder: "household",
			status: "expected",
			whereItLives: "",
			carriedFrom: false,
		},
	];
}

/** The people the checklist names: the household's active people. */
export function taxPeople(): readonly TaxPerson[] {
	return people
		.filter((person) => person.role !== "kid")
		.map((person) => ({ id: person.id, name: person.name }));
}

/** Which household the demo's Taxes page starts with (`?taxes=...`): the usual year, none started, an empty year, every form entered (with a refund typed), or the usual year with an amount owed typed. */
/** The years set aside in the demo: 2024 (too young to delete) and 2019 (old enough). */
export const taxArchivedYears: readonly number[] = [2024, 2019];

export type TaxesScenario = "list" | "none" | "empty" | "done" | "owed" | "aside" | "old";

/** The page's snapshot for one scenario. Each call builds a fresh copy. */
export function taxesSnapshot(scenario: TaxesScenario = "list"): TaxesSnapshot {
	const people = taxPeople();
	const year = (data: Partial<TaxYearData>): TaxYearData => ({
		taxYear: 2025,
		appointmentDate: taxAppointment2025,
		items: taxItems2025(),
		priorItems: taxItems2024(),
		...data,
	});
	switch (scenario) {
		case "list":
			return { years: [...taxYears], year: year({}), people };
		case "none":
			return { years: [], people };
		case "empty":
			return { years: [2025], year: year({ items: [], priorItems: undefined }), people };
		case "done": {
			// Every form entered: the 2024 forms carried into 2025 with their numbers, plus the daycare.
			const items = taxItems2024().map((item, index) => ({
				...item,
				id: `tax-item-3${String(index + 1).padStart(2, "0")}`,
				carriedFrom: true,
			}));
			return {
				years: [2025],
				year: year({ items, appointmentDate: undefined, result: { kind: "refund", cents: 142_500 } }),
				people,
			};
		}
		case "aside":
			// 2024 is shown, set aside: read-only, with its forms.
			return {
				years: [2025],
				archivedYears: [...taxArchivedYears],
				year: { taxYear: 2024, archived: true, items: taxItems2024() },
				people,
			};
		case "old":
			// 2019 is shown, set aside and more than 4 tax years old: it can be deleted.
			return {
				years: [2025],
				archivedYears: [...taxArchivedYears],
				year: {
					taxYear: 2019,
					archived: true,
					items: taxItems2024()
						.slice(0, 3)
						.map((item, index) => ({ ...item, id: `tax-item-4${String(index + 1).padStart(2, "0")}` })),
				},
				people,
			};
		case "owed":
			return { years: [...taxYears], year: year({ result: { kind: "owed", cents: 38_000 } }), people };
	}
}

/** A tax year as the Worker's `tax_years` table holds it (the seed and the demo load these rows). */
export interface TaxYearFixture {
	readonly id: string;
	readonly taxYear: number;
	readonly appointmentDate?: IsoDate | undefined;
	/** What the year's return came to, when it has been typed. */
	readonly result?: TaxResult | undefined;
}

/** A form as the Worker's `tax_items` table holds it: the item, the year it is on and its place in that year's list. */
export interface TaxItemFixture {
	readonly yearId: string;
	readonly position: number;
	readonly item: TaxItem;
}

/** The id of a year's row: `tax-year-<year>` (a year made in the app takes its id from the request). */
export const taxYearId = (taxYear: number): string => `tax-year-${String(taxYear)}`;

/** The tax years the seed holds, oldest first (the order the table's rows were made in). */
export function taxYearFixtures(): readonly TaxYearFixture[] {
	return [
		{ id: taxYearId(2024), taxYear: 2024, result: { kind: "refund", cents: 96_000 } },
		{ id: taxYearId(2025), taxYear: 2025, appointmentDate: taxAppointment2025 },
	];
}

/** Every form of both years in the order the table's rows were made in, each with its year's id and its place in that year's list. */
export function taxItemFixtures(): readonly TaxItemFixture[] {
	const rows = (taxYear: number, items: readonly TaxItem[]): TaxItemFixture[] =>
		items.map((item, position) => ({ yearId: taxYearId(taxYear), position, item }));
	return [...rows(2024, taxItems2024()), ...rows(2025, taxItems2025())];
}
