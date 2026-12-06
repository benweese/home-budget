import {
	SETTING_SPECS,
	settingsPage,
	settingsSnapshotOf,
	parseIsoDate,
	type SettingRowView,
} from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	allRows,
	planSections,
	rowMatches,
	sectionOf,
	SECTION_ORDER,
} from "../src/pages/settings/settings-sections.ts";

const snapshot = settingsSnapshotOf({
	today: parseIsoDate("2026-12-03"),
	timeZone: "America/New_York",
	people: [{ value: "gomez", label: "Gomez" }],
	rows: [
		{ key: "cushion", effectiveFrom: parseIsoDate("2026-01-01"), value: "50000", label: "Cushion" },
		{
			key: "set_aside",
			effectiveFrom: parseIsoDate("2026-01-01"),
			value: "20000",
			label: "Mortgage set-aside",
		},
	],
});
const view = settingsPage(snapshot);
const keysIn = (id: string): string[] =>
	planSections(view)
		.filter((plan) => plan.id === id)
		.flatMap((plan) => [...plan.rows, ...plan.bankWords].map((r) => r.key));

describe("the sections", () => {
	it("come in the order people look for them, the risky changes last", () => {
		expect(SECTION_ORDER).toEqual(["money", "bank", "jobs", "people", "words", "household", "risky"]);
		expect(planSections(view).map((p) => p.id)).toEqual(SECTION_ORDER);
		expect(planSections(view).map((p) => p.title)).toEqual([
			"Money",
			"Bank",
			"Jobs",
			"People",
			"Words the app looks for",
			"Household",
			"Risky changes",
		]);
	});

	it("put each key in its place: money, the pull hours in Bank, the other hours in Jobs, the phone with People", () => {
		expect(keysIn("money")).toEqual([
			"cushion",
			"escrow",
			"set_aside",
			"family_loan_owed",
			"family_lender_name",
			"add_sanity_cap",
		]);
		expect(keysIn("bank")).toEqual(["job_pull_hours"]);
		expect(keysIn("jobs")).toEqual(["job_health_hour", "backup_hour", "roll_cap_days"]);
		expect(keysIn("people")).toEqual(["admin_phone", "virtual_card_owner"]);
		expect(keysIn("household")).toEqual(["family_lender_name", "time_zone"]);
	});

	it("keep going live with the risky changes, and the bank's own wording under the words", () => {
		expect(keysIn("risky")).toEqual(["reconcile_mode"]);
		const words = planSections(view).find((p) => p.id === "words");
		expect(words?.rows.map((r) => r.key)).toEqual(["mortgage_words", "paycheck_words", "tag_aliases"]);
		expect(words?.bankWords.map((r) => r.key)).toEqual([
			"bank_virtual_card_start",
			"bank_virtual_card_marker",
			"bank_debit_leads",
			"bank_card_word",
			"bank_place_codes",
			"bank_transfer_words",
		]);
		expect(words?.bankIntro).toContain("how every bank line is read");
	});

	it("show every setting of the catalog exactly once", () => {
		const shown = planSections(view).flatMap((p) => [...p.rows, ...p.bankWords].map((r) => r.key));
		expect([...shown].sort()).toEqual(SETTING_SPECS.map((s) => s.key).sort());
		expect(new Set(shown).size).toBe(shown.length);
	});

	it("send a key nobody has placed to Household", () => {
		expect(sectionOf({ key: "a_new_key", group: "household" })).toBe("household");
		expect(sectionOf({ key: "another_new_key", group: "money" })).toBe("household");
		expect(sectionOf({ key: "bank_something_new", group: "bank-words" })).toBe("words");
	});

	it("show a key the catalog doesn't know last, in Household, so a new setting never disappears", () => {
		const first = view.groups.at(0);
		if (first === undefined) throw new Error("no group");
		const cushion = allRows(view).find((r) => r.key === "cushion");
		if (cushion === undefined) throw new Error("no cushion");
		const extended = {
			...view,
			groups: [{ ...first, rows: [{ ...cushion, key: "a_new_key", label: "A new key" }, ...first.rows] }],
		};
		expect(allRows(extended).at(-1)?.key).toBe("a_new_key");
		const household = planSections(extended).find((p) => p.id === "household");
		expect(household?.rows.map((r) => r.key)).toEqual(["family_lender_name", "a_new_key"]);
	});

	it("list the settings in the catalog's order, not featured first", () => {
		expect(allRows(view).map((r) => r.key)).toEqual(SETTING_SPECS.map((s) => s.key));
	});
});

describe("searching", () => {
	const cushion = allRows(view).find((r) => r.key === "cushion");
	if (cushion === undefined) throw new Error("no cushion");
	const row = (over: Partial<SettingRowView>): SettingRowView => ({ ...cushion, ...over });

	it("matches the name, what it does, the value and what the app does meanwhile, in any case", () => {
		expect(rowMatches(cushion, "CUSH")).toBe(true);
		expect(rowMatches(cushion, "danger zone")).toBe(true);
		expect(rowMatches(cushion, "$500")).toBe(true);
		expect(rowMatches(row({ fallbackText: "Add it has no limit." }), "no limit")).toBe(true);
		expect(rowMatches(cushion, "reconcile")).toBe(false);
	});

	it("an empty search, or only spaces, matches everything", () => {
		for (const r of allRows(view)) {
			expect(rowMatches(r, "")).toBe(true);
			expect(rowMatches(r, "   ")).toBe(true);
		}
	});
});
