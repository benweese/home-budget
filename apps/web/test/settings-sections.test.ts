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
	pickSection,
	planSections,
	rowMatches,
	sectionEntry,
	sectionHolding,
	sectionOf,
	SECTION_ORDER,
	type SectionId,
} from "../src/pages/settings/settings-sections.ts";

const snapshot = settingsSnapshotOf({
	today: parseIsoDate("2026-12-03"),
	timeZone: "America/New_York",
	people: [{ value: "gomez", label: "Gomez" }],
	rows: [
		{ key: "cushion", effectiveFrom: parseIsoDate("2026-01-01"), value: "50000", label: "Cushion" },
		{
			key: "add_sanity_cap",
			effectiveFrom: parseIsoDate("2026-01-01"),
			value: "1000000",
			label: "Spending limit for Add it",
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
		expect(SECTION_ORDER).toEqual([
			"money",
			"bank",
			"jobs",
			"people",
			"words",
			"household",
			"christmas",
			"risky",
		]);
		expect(planSections(view).map((p) => p.id)).toEqual(SECTION_ORDER);
		expect(planSections(view).map((p) => p.title)).toEqual([
			"Money",
			"Bank",
			"Jobs",
			"People",
			"Words the app looks for",
			"Household",
			"Christmas",
			"Risky changes",
		]);
	});

	it("put each key in its place: money, the pull hours in Bank, the other hours in Jobs, the phone with People", () => {
		expect(keysIn("money")).toEqual([
			"cushion",
			"escrow",
			"backup_fund_target",
			"add_sanity_cap",
			"sales_tax_place",
		]);
		expect(keysIn("bank")).toEqual(["job_pull_hours"]);
		expect(keysIn("jobs")).toEqual(["job_health_hour", "backup_hour", "roll_cap_days"]);
		expect(keysIn("people")).toEqual([
			"admin_phone",
			"discord_user_admin",
			"discord_user_member",
			"virtual_card_owner",
		]);
		expect(keysIn("household")).toEqual(["hours_per_week", "time_zone"]);
		expect(keysIn("christmas")).toEqual([
			"christmas_fund_name",
			"christmas_tag_santa",
			"christmas_tag_family",
			"christmas_tag_fund",
			"christmas_tag_secret_santa",
		]);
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
		expect(household?.rows.map((r) => r.key)).toEqual(["a_new_key"]);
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

describe("the list of sections", () => {
	const rows = allRows(view);
	const plan = (id: SectionId) => {
		const found = planSections(view).find((p) => p.id === id);
		if (found === undefined) throw new Error(`no ${id}`);
		return found;
	};
	const shownOf = (id: SectionId) => [...plan(id).rows, ...plan(id).bankWords];

	it("sums a section up as its first two settings with their values, and says how many more there are", () => {
		const money = sectionEntry({ plan: plan("money"), shown: shownOf("money"), missing: [] });
		expect(money.id).toBe("money");
		expect(money.title).toBe("Money");
		expect(money.summary).toBe("Cushion: $500.00, Escrow: Not set and 3 more");
		expect(money.flag).toBeUndefined();
	});

	it("sums up the people section as the first two and the rest", () => {
		const people = sectionEntry({ plan: plan("people"), shown: shownOf("people"), missing: [] });
		expect(people.summary).toBe("Admin's phone number: Not set, Admin's Discord user id: Not set and 2 more");
	});

	it("lists every setting when there are no more than two, with no 'and more'", () => {
		const household = sectionEntry({ plan: plan("household"), shown: shownOf("household"), missing: [] });
		expect(household.summary).toBe("Hours worked in a week: Not set, Household time zone: Not set");
	});

	it("counts the bank's own wording with the words, and says 'and 1 more' for one left over", () => {
		const words = sectionEntry({ plan: plan("words"), shown: shownOf("words"), missing: [] });
		expect(words.summary.startsWith("Mortgage words: ")).toBe(true);
		expect(words.summary).toMatch(/ and 7 more$/);
		const three = sectionEntry({ plan: plan("jobs"), shown: shownOf("jobs"), missing: [] });
		expect(three.summary).toMatch(/ and 1 more$/);
	});

	it("puts a fact the page knows (the bank connection) first, and it takes one of the two places", () => {
		const bank = sectionEntry({
			plan: plan("bank"),
			shown: shownOf("bank"),
			missing: [],
			fact: "Bank connection: Connected",
		});
		expect(bank.summary).toBe("Bank connection: Connected, Bank pull hours: Not set");
		const many = sectionEntry({
			plan: plan("money"),
			shown: shownOf("money"),
			missing: [],
			fact: "Fact: Yes",
		});
		expect(many.summary).toBe("Fact: Yes, Cushion: $500.00 and 4 more");
	});

	it("falls back to the section's own line when a search leaves it nothing to sum up", () => {
		const bank = sectionEntry({ plan: plan("bank"), shown: [], missing: [] });
		expect(bank.summary).toBe(plan("bank").intro);
	});

	it("flags a section that holds a required setting with no value, and one the page says needs a look", () => {
		const escrow = rows.filter((r) => r.key === "escrow");
		const flagged = sectionEntry({ plan: plan("money"), shown: shownOf("money"), missing: escrow });
		expect(flagged.flag).toBe("missing");
		const attention = sectionEntry({
			plan: plan("bank"),
			shown: shownOf("bank"),
			missing: [],
			attention: true,
		});
		expect(attention.flag).toBe("attention");
		// A missing value is the stronger news.
		const both = sectionEntry({
			plan: plan("money"),
			shown: shownOf("money"),
			missing: escrow,
			attention: true,
		});
		expect(both.flag).toBe("missing");
	});
});

describe("which section is open", () => {
	const ids: readonly SectionId[] = ["money", "bank", "risky"];

	it("is the one the person chose, if it is still in the list", () => {
		expect(pickSection({ available: ids, chosen: "bank", holding: undefined, wide: false })).toBe("bank");
		expect(pickSection({ available: ids, chosen: "bank", holding: undefined, wide: true })).toBe("bank");
	});

	it("is none on a phone until one is chosen: the list is the first thing it shows", () => {
		expect(
			pickSection({ available: ids, chosen: undefined, holding: undefined, wide: false }),
		).toBeUndefined();
	});

	it("is the first on a wide screen, where the list and a section sit side by side", () => {
		expect(pickSection({ available: ids, chosen: undefined, holding: undefined, wide: true })).toBe("money");
		expect(pickSection({ available: [], chosen: undefined, holding: undefined, wide: true })).toBeUndefined();
	});

	it("drops a chosen section a search has taken out of the list", () => {
		expect(
			pickSection({ available: ["money"], chosen: "bank", holding: undefined, wide: false }),
		).toBeUndefined();
		expect(pickSection({ available: ["money"], chosen: "bank", holding: undefined, wide: true })).toBe(
			"money",
		);
	});

	it("is always the one holding an open form or question, whatever was chosen", () => {
		expect(pickSection({ available: ids, chosen: "money", holding: "risky", wide: false })).toBe("risky");
		expect(pickSection({ available: ids, chosen: undefined, holding: "bank", wide: false })).toBe("bank");
		// A holder the list no longer has can't be shown: the choice rules.
		expect(pickSection({ available: ["money"], chosen: "money", holding: "risky", wide: false })).toBe(
			"money",
		);
	});
});

describe("which section holds a form", () => {
	const rows = allRows(view);

	it("is the section of the key a change or an edit is open on", () => {
		expect(sectionHolding(rows, { key: "cushion", mode: "change" }, undefined)).toBe("money");
		expect(sectionHolding(rows, { key: "time_zone", mode: "edit" }, undefined)).toBe("household");
		expect(sectionHolding(rows, { key: "bank_card_word", mode: "change" }, undefined)).toBe("words");
	});

	it("is the risky section for any turn-off form, whatever the key's own section", () => {
		expect(sectionHolding(rows, { key: "add_sanity_cap", mode: "off" }, undefined)).toBe("risky");
	});

	it("is the section of the key a removal question is open on", () => {
		expect(sectionHolding(rows, undefined, "add_sanity_cap")).toBe("money");
	});

	it("is none with nothing open, and none for a key the page doesn't have", () => {
		expect(sectionHolding(rows, undefined, undefined)).toBeUndefined();
		expect(sectionHolding(rows, { key: "nope", mode: "change" }, undefined)).toBeUndefined();
	});
});
