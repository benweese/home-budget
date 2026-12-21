import { describe, expect, it } from "vitest";
import {
	parseIsoDate,
	TAX_DELETE_AFTER_YEARS,
	taxesPage,
	taxesSnapshotFor,
	taxYearActionsFor,
	taxYearAsideCheck,
	taxYearDeletableFrom,
	taxYearDeleteCheck,
	type TaxesSnapshot,
} from "../../src/index.ts";

const d = parseIsoDate;

describe("taxYearAsideCheck (MR-455)", () => {
	it("sets a live year aside and brings a set-aside year back, and refuses the other way round", () => {
		expect(taxYearAsideCheck("set-aside", false)).toEqual({ ok: true });
		expect(taxYearAsideCheck("bring-back", true)).toEqual({ ok: true });
		expect(taxYearAsideCheck("set-aside", true)).toEqual({
			ok: false,
			message: "That tax year is already set aside.",
		});
		expect(taxYearAsideCheck("bring-back", false)).toEqual({
			ok: false,
			message: "That tax year isn't set aside.",
		});
	});
});

describe("taxYearDeleteCheck (MR-456)", () => {
	it("keeps a year for more than 4 tax years: 4 is refused, 5 is allowed", () => {
		expect(TAX_DELETE_AFTER_YEARS).toBe(4);
		// today is in 2030: tax year 2026 is exactly 4 years old, 2025 is 5.
		expect(taxYearDeleteCheck(2026, true, d("2030-06-01"))).toMatchObject({ ok: false });
		expect(taxYearDeleteCheck(2025, true, d("2030-06-01"))).toEqual({ ok: true });
		expect(taxYearDeleteCheck(2020, true, d("2030-06-01"))).toEqual({ ok: true });
		// The clock's year counts, not the day: Jan 1 and Dec 31 of one year agree.
		expect(taxYearDeleteCheck(2025, true, d("2030-01-01"))).toEqual({ ok: true });
		expect(taxYearDeleteCheck(2025, true, d("2029-12-31"))).toMatchObject({ ok: false });
	});

	it("refuses a year that is not set aside, whatever its age, and says what to do", () => {
		const check = taxYearDeleteCheck(2010, false, d("2030-06-01"));
		expect(check).toEqual({
			ok: false,
			message: "Set tax year 2010 aside first. Only a year that is set aside can be deleted.",
		});
	});

	it("says when a young year can go", () => {
		expect(taxYearDeletableFrom(2026)).toBe(2031);
		expect(taxYearDeleteCheck(2026, true, d("2030-06-01"))).toEqual({
			ok: false,
			message:
				"A tax year is kept until it is more than 4 tax years old. Tax year 2026 can be deleted from 2031 on.",
		});
	});
});

describe("taxYearActionsFor", () => {
	it("offers a live year only Set this year aside", () => {
		const actions = taxYearActionsFor(2025, false, d("2026-03-01"));
		expect(Object.keys(actions)).toEqual(["setAside"]);
		expect(actions.setAside).toMatchObject({ label: "Set this year aside", blockedText: "" });
	});

	it("offers a set-aside year Bring it back and Delete, blocked with its reason while it is too young", () => {
		const young = taxYearActionsFor(2025, true, d("2026-03-01"));
		expect(Object.keys(young).sort()).toEqual(["bringBack", "delete"]);
		expect(young.bringBack).toMatchObject({ label: "Bring it back", blockedText: "" });
		expect(young.delete?.blockedText).toContain("can be deleted from 2030 on");
		const old = taxYearActionsFor(2020, true, d("2026-03-01"));
		expect(old.delete).toMatchObject({ label: "Delete this year for good", blockedText: "" });
		expect(old.delete?.confirmText).toBe(
			"Delete tax year 2020 for good? Its forms, notes and numbers are removed and can't be brought back. Only the year, who deleted it and when is kept.",
		);
	});
});

describe("the page for a set-aside year (MR-455)", () => {
	const people = [{ id: "gomez", name: "Gomez" }];
	const snapshot: TaxesSnapshot = {
		years: [2025],
		archivedYears: [2019, 2021],
		people,
		year: {
			taxYear: 2021,
			archived: true,
			appointmentDate: d("2022-03-14"),
			items: [
				{
					id: "n",
					formKind: "nest-529",
					label: "Sample 529",
					holder: "household",
					status: "expected",
					whereItLives: "",
					carriedFrom: false,
				},
			],
		},
	};
	const today = d("2026-02-20");

	it("lists the set-aside years apart, newest first, and makes the year read-only for the admin", () => {
		const admin = taxesPage(snapshot, "admin", today);
		expect(admin).toMatchObject({
			years: [2025],
			archivedYears: [2021, 2019],
			archived: true,
			canEdit: false,
		});
		expect(admin.reminders).toEqual([]);
		expect(admin.startYear).toBeUndefined();
		expect(Object.keys(admin.yearActions ?? {}).sort()).toEqual(["bringBack", "delete"]);
		expect(admin.worksheet).not.toBeNull();
	});

	it("gives a member the read-only year and no buttons", () => {
		const member = taxesPage(snapshot, "member", today);
		expect(member).toMatchObject({ archivedYears: [2021, 2019], archived: true, canEdit: false });
		expect(member.yearActions).toBeUndefined();
		expect(member.worksheet).toBeNull();
		expect(taxesSnapshotFor(snapshot, "member").archivedYears).toEqual([2019, 2021]);
		expect(taxesSnapshotFor(snapshot, "member").year?.archived).toBe(true);
	});

	it("starts the next year after the newest of the live and set-aside years", () => {
		const live = { ...snapshot, years: [2024], archivedYears: [2025], year: undefined };
		expect(taxesPage(live, "admin", d("2027-01-05")).startYear).toMatchObject({
			taxYear: 2026,
			copyFromYear: 2025,
		});
	});

	it("shows the set-aside group even when every year is set aside (no year shown)", () => {
		const page = taxesPage({ years: [], archivedYears: [2020], people }, "admin", today);
		expect(page).toMatchObject({ empty: true, archived: false, archivedYears: [2020] });
		expect(page.yearActions).toBeUndefined();
	});

	it("works out no reminder for a year that is set aside, though the same live year has one", () => {
		const item = {
			id: "n",
			formKind: "nest-529" as const,
			label: "Sample 529",
			holder: "household",
			status: "expected" as const,
			whereItLives: "",
			carriedFrom: false,
		};
		const live: TaxesSnapshot = { years: [2025], people, year: { taxYear: 2025, items: [item] } };
		const aside: TaxesSnapshot = {
			years: [],
			archivedYears: [2025],
			people,
			year: { taxYear: 2025, archived: true, items: [item] },
		};
		expect(taxesPage(live, "admin", d("2026-02-20")).reminders.length).toBeGreaterThan(0);
		expect(taxesPage(aside, "admin", d("2026-02-20")).reminders).toEqual([]);
	});

	it("a live year offers the admin Set this year aside", () => {
		const live: TaxesSnapshot = { years: [2025], people, year: { taxYear: 2025, items: [] } };
		const page = taxesPage(live, "admin", today);
		expect(page).toMatchObject({ archived: false, canEdit: true, archivedYears: [] });
		expect(Object.keys(page.yearActions ?? {})).toEqual(["setAside"]);
		expect(taxesPage(live, "member", today).yearActions).toBeUndefined();
	});
});
