import { describe, expect, it } from "vitest";
import {
	CHILDCARE_NO_TAX_ID_WARNING,
	parseIsoDate,
	taxesPage,
	type TaxesSnapshot,
	type TaxItem,
	type TaxValues,
} from "../../src/index.ts";

const d = parseIsoDate;
const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];
const w2Values: TaxValues = {
	kind: "w2",
	employerName: "Example Works",
	employerEin: "",
	wagesCents: 100,
	federalWithheldCents: 0,
	ssWagesCents: 0,
	ssWithheldCents: 0,
	medicareWagesCents: 0,
	medicareWithheldCents: 0,
	box12: [],
	stateWagesCents: 0,
	stateWithheldCents: 0,
};
const item = (id: string, over: Partial<TaxItem> = {}): TaxItem => ({
	id,
	formKind: "nest-529",
	label: id,
	holder: "household",
	status: "expected",
	whereItLives: "",
	carriedFrom: false,
	...over,
});

const base: TaxesSnapshot = {
	years: [2024, 2025],
	people,
	year: {
		taxYear: 2025,
		appointmentDate: d("2026-03-14"),
		priorItems: [item("Example Works", { formKind: "w2" })],
		items: [
			item("Sample County Notice", { formKind: "ne-vehicle-tax", holder: "morticia" }),
			item("Sample Daycare", {
				formKind: "childcare",
				status: "received",
				whereItLives: "Filen, Taxes 2025",
			}),
			item("Example Works", {
				formKind: "w2",
				holder: "gomez",
				status: "entered",
				values: w2Values,
				carriedFrom: true,
			}),
			item("Another Works", { formKind: "w2", holder: "gomez", status: "received", values: w2Values }),
		],
	},
};
const today = d("2026-03-01");

describe("taxesPage (MR-452)", () => {
	it("words the year: title, counts, appointment, rows in form order", () => {
		const page = taxesPage(base, "admin", today);
		expect(page).toMatchObject({
			empty: false,
			canEdit: true,
			years: [2025, 2024],
			taxYear: 2025,
			title: "Taxes 2025",
			counts: { expected: 1, received: 2, entered: 1, total: 4 },
			countText: "4 forms: 1 expected, 2 received, 1 entered.",
			appointmentText: "Appointment: Sat, Mar 14, 2026.",
		});
		expect(page.items.map((r) => [r.id, r.formKind, r.holderText, r.statusText])).toEqual([
			["Another Works", "w2", "Gomez", "Received, numbers saved"],
			["Example Works", "w2", "Gomez", "Entered"],
			["Sample Daycare", "childcare", "Household", "Received"],
			["Sample County Notice", "ne-vehicle-tax", "Morticia", "Expected"],
		]);
		expect(page.items.map((r) => r.formLabel)).toEqual([
			"W-2 wages",
			"W-2 wages",
			"Childcare statement",
			"Nebraska motor vehicle tax",
		]);
	});

	it("shows where each form lives and what is new this year", () => {
		const rows = taxesPage(base, "admin", today).items;
		const byId = (id: string) => rows.find((r) => r.id === id);
		expect(byId("Sample Daycare")).toMatchObject({
			whereText: "Kept in: Filen, Taxes 2025",
			newThisYear: true,
			carriedFrom: false,
		});
		expect(byId("Sample County Notice")).toMatchObject({
			whereText: "Where it lives: not noted",
			newThisYear: true,
		});
		expect(byId("Example Works")).toMatchObject({ newThisYear: false, carriedFrom: true });
		expect(byId("Another Works")?.newThisYear).toBe(true);
		const first = taxesPage(
			{ ...base, year: { ...(base.year ?? { taxYear: 2025, items: [] }), priorItems: undefined } },
			"admin",
			today,
		);
		expect(first.items.some((r) => r.newThisYear)).toBe(false);
	});

	it("offers one step forward and one back, and says why entering is blocked", () => {
		const rows = taxesPage(base, "admin", today).items;
		const byId = (id: string) => rows.find((r) => r.id === id);
		expect(byId("Sample County Notice")).toMatchObject({
			forward: { to: "received", label: "Mark received", blockedText: "" },
		});
		expect(byId("Sample County Notice")?.back).toBeUndefined();
		expect(byId("Another Works")).toMatchObject({
			forward: { to: "entered", label: "Mark entered", blockedText: "" },
			back: { to: "expected", label: "Back to expected", blockedText: "" },
		});
		expect(byId("Sample Daycare")?.forward).toEqual({
			to: "entered",
			label: "Mark entered",
			blockedText: "Save the numbers from the form before marking it entered.",
		});
		expect(byId("Example Works")?.forward).toBeUndefined();
		expect(byId("Example Works")?.back).toEqual({
			to: "received",
			label: "Back to received",
			blockedText: "",
		});
		expect(byId("Example Works")?.hasValues).toBe(true);
		expect(byId("Sample Daycare")?.hasValues).toBe(false);
	});

	it("gives the reminders and the worksheet", () => {
		const page = taxesPage(base, "admin", today);
		expect(taxesPage(base, "member", today).reminders).toEqual(page.reminders);
		expect(page.reminders.map((r) => [r.id, r.state])).toEqual([
			["missing_docs", "overdue"],
			["appointment", "upcoming"],
		]);
		// The W-2s are photo forms (not worksheet rows): only the childcare and vehicle forms count, and neither is entered.
		expect(page.worksheet?.enteredCount).toBe(0);
		expect(page.worksheet?.missingCount).toBe(2);
	});

	it("lets both people read the checklist, and only the admin see the numbers or change it", () => {
		const admin = taxesPage(base, "admin", today);
		const member = taxesPage(base, "member", today);
		expect(admin.canEdit).toBe(true);
		expect(member.canEdit).toBe(false);
		expect(member.worksheet).toBeNull();
		expect(admin.worksheet).not.toBeNull();
		expect({
			...member,
			canEdit: true,
			emptyText: "",
			startYear: undefined,
			resultText: "",
			worksheet: null,
			yearActions: undefined,
		}).toEqual({
			...admin,
			emptyText: "",
			startYear: undefined,
			resultText: "",
			worksheet: null,
			yearActions: undefined,
		});
		expect(member.startYear).toBeUndefined();
	});

	it("offers the admin the next year, carried from the newest, and never one that has not started", () => {
		expect(taxesPage(base, "admin", d("2026-12-03")).startYear).toEqual({
			taxYear: 2026,
			copyFromYear: 2025,
			text: "Start tax year 2026 with last year's forms carried forward.",
		});
		expect(taxesPage(base, "admin", d("2026-03-01")).startYear).toMatchObject({ taxYear: 2026 });
		expect(taxesPage(base, "admin", d("2025-12-31")).startYear).toBeUndefined();
		expect(taxesPage(base, "admin", d("2027-01-01")).startYear).toMatchObject({ taxYear: 2026 });
		expect(taxesPage({ ...base, years: [2026] }, "admin", d("2026-12-03")).startYear).toBeUndefined();
	});

	it("says so when no year is started", () => {
		const none: TaxesSnapshot = { years: [], people };
		const admin = taxesPage(none, "admin", today);
		expect(admin).toMatchObject({
			empty: true,
			title: "Taxes",
			counts: { expected: 0, received: 0, entered: 0, total: 0 },
			countText: "No tax year has been started.",
			emptyText: "No tax year yet. Start one to list the forms you expect.",
			worksheet: null,
			reminders: [],
			items: [],
			startYear: { taxYear: 2025, text: "Start tax year 2025." },
		});
		expect(admin.taxYear).toBeUndefined();
		expect(taxesPage(none, "member", today)).toMatchObject({
			emptyText: "No tax year has been started yet.",
			canEdit: false,
		});
		expect(taxesPage(none, "member", today).startYear).toBeUndefined();
	});

	it("says so when the year has no forms", () => {
		const empty: TaxesSnapshot = { years: [2025], people, year: { taxYear: 2025, items: [] } };
		expect(taxesPage(empty, "admin", today)).toMatchObject({
			empty: true,
			countText: "No forms on this year's list yet.",
			appointmentText: "No appointment set.",
			emptyText: "Nothing on this year's list yet. Add the forms you expect.",
		});
		expect(taxesPage(empty, "member", today).emptyText).toBe("Nothing is on this year's list yet.");
		expect(taxesPage(empty, "admin", today).worksheet?.summary).toBe("No forms on the checklist yet.");
		expect(taxesPage(empty, "member", today).worksheet).toBeNull();
	});

	it("lists two forms with the same name by their id", () => {
		const twins: TaxesSnapshot = {
			years: [2025],
			people,
			year: { taxYear: 2025, items: [item("b", { label: "Same" }), item("a", { label: "Same" })] },
		};
		expect(taxesPage(twins, "admin", today).items.map((r) => r.id)).toEqual(["a", "b"]);
	});

	it("counts one form in the singular", () => {
		const one: TaxesSnapshot = { years: [2025], people, year: { taxYear: 2025, items: [item("A")] } };
		expect(taxesPage(one, "admin", today).countText).toBe("1 form: 1 expected, 0 received, 0 entered.");
	});

	it("never carries a number from a form into the page's words, only the worksheet", () => {
		const page = taxesPage(base, "admin", today);
		const { worksheet, ...rest } = page;
		expect(JSON.stringify(rest)).not.toMatch(/\$|1\.00/);
		expect(worksheet).not.toBeNull();
	});
});

describe("the childcare warning on the checklist row", () => {
	const care = (providerTaxId: string): TaxValues => ({
		kind: "childcare",
		providerName: "Sample Daycare",
		providerTaxId,
		amountPaidCents: 100,
		childLabel: "Pugsley",
	});
	const snap = (values: TaxValues | undefined): TaxesSnapshot => ({
		years: [2025],
		people,
		year: {
			taxYear: 2025,
			items: [
				item("Sample Daycare", {
					formKind: "childcare",
					status: values === undefined ? "received" : "entered",
					values,
				}),
			],
		},
	});
	it("warns on the row of a childcare form saved with no tax ID, and the form can be marked entered", () => {
		const received: TaxesSnapshot = {
			...snap(care("")),
			year: {
				taxYear: 2025,
				items: [item("Sample Daycare", { formKind: "childcare", status: "received", values: care("") })],
			},
		};
		const row = taxesPage(received, "admin", today).items.at(0);
		expect(row?.warning).toBe(CHILDCARE_NO_TAX_ID_WARNING);
		expect(row?.forward).toEqual({ to: "entered", label: "Mark entered", blockedText: "" });
	});

	it("says nothing with a tax ID or with no numbers saved, and tells a member too", () => {
		expect(taxesPage(snap(care("12-3456789")), "admin", today).items.at(0)?.warning).toBe("");
		expect(taxesPage(snap(undefined), "admin", today).items.at(0)?.warning).toBe("");
		expect(taxesPage(snap(care("")), "member", today).items.at(0)?.warning).toBe(CHILDCARE_NO_TAX_ID_WARNING);
	});
});
