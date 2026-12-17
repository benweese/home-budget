import { beforeAll, describe, expect, test } from "vitest";
import { bankLineWords, demoToday, ownerSettings, settings as mockSettings } from "@home-budget/mocks";
import { DEFAULT_TAX_PLACE_ID, MAX_SETTING_TEXT, parseIsoDate } from "@home-budget/core";
import * as t from "../../src/db/schema.ts";
import { seedAddams } from "../../src/db/seed.ts";
import {
	householdSettings,
	lowBalanceFloorOn,
	lowBalanceLevelOn,
	optionalSettingOn,
	settingCents,
	settingCount,
	settingList,
	settingOn,
	settingText,
	everyTagAlias,
	type SettingRow,
} from "../../src/db/settings.ts";
import { testDb } from "./helpers.ts";

const d = parseIsoDate;
const row = (key: string, effectiveFrom: string, value: string): SettingRow => ({
	key,
	effectiveFrom,
	value,
	label: key,
	notes: "",
});

describe("settingOn: the value in force on a day", () => {
	const rows = [
		row("cushion", "2026-06-01", "60000"),
		row("cushion", "2026-01-01", "50000"),
		row("cushion", "2027-01-01", "70000"),
		row("escrow", "2026-01-01", "150000"),
	];

	test("is the latest row that has started, whatever order the rows come in", () => {
		expect(settingOn(rows, "cushion", d("2026-03-15"))?.value).toBe("50000");
		expect(settingOn(rows, "cushion", d("2026-06-30"))?.value).toBe("60000");
		expect(settingOn(rows, "cushion", d("2030-01-01"))?.value).toBe("70000");
	});

	test("starts on its effective day, not the day after", () => {
		expect(settingOn(rows, "cushion", d("2026-05-31"))?.value).toBe("50000");
		expect(settingOn(rows, "cushion", d("2026-06-01"))?.value).toBe("60000");
		expect(settingOn(rows, "cushion", d("2026-01-01"))?.value).toBe("50000");
	});

	test("is nothing before the first row or for a key that isn't set", () => {
		expect(settingOn(rows, "cushion", d("2025-12-31"))).toBeUndefined();
		expect(settingOn(rows, "nothing", d("2026-12-31"))).toBeUndefined();
	});

	test("never mixes keys", () => {
		expect(settingOn(rows, "escrow", d("2026-12-31"))?.value).toBe("150000");
	});
});

describe("everyTagAlias: every spelling the rows ever listed", () => {
	test("joins the spellings of old and new rows for the same tag, and skips unreadable rows and other keys", () => {
		const rows = [
			row("tag_aliases", "2026-01-01", '{"groceries":["grocery"],"games":["fun"]}'),
			row("tag_aliases", "2026-06-01", '{"groceries":["grocer"]}'),
			row("tag_aliases", "2026-07-01", "nope"),
			row("cushion", "2026-01-01", '{"groceries":["nope"]}'),
		];
		expect(everyTagAlias(rows)).toEqual({ groceries: ["grocery", "grocer"], games: ["fun"] });
		expect(everyTagAlias([])).toEqual({});
	});
});

describe("typed reads", () => {
	const day = d("2026-12-03");

	test("cents are whole numbers written as digits", () => {
		expect(settingCents([row("k", "2026-01-01", "50000")], "k", day)).toBe(50_000);
		expect(settingCents([row("k", "2026-01-01", "-250")], "k", day)).toBe(-250);
		expect(settingCents([row("k", "2026-01-01", "0")], "k", day)).toBe(0);
		for (const bad of ["12.5", "abc", "", "1e3", " 5", String(Number.MAX_SAFE_INTEGER + 2)]) {
			expect(() => settingCents([row("k", "2026-01-01", bad)], "k", day), bad).toThrow(/whole cents/);
		}
	});

	test("counts are whole numbers of 0 or more", () => {
		expect(settingCount([row("k", "2026-01-01", "3")], "k", day)).toBe(3);
		expect(settingCount([row("k", "2026-01-01", "0")], "k", day)).toBe(0);
		for (const bad of ["-1", "2.5", "three", "", String(Number.MAX_SAFE_INTEGER + 2)]) {
			expect(() => settingCount([row("k", "2026-01-01", bad)], "k", day), bad).toThrow(/whole number/);
		}
	});

	test("lists are JSON arrays of words", () => {
		expect(settingList([row("k", "2026-01-01", '["a","b c"]')], "k", day)).toEqual(["a", "b c"]);
		expect(settingList([row("k", "2026-01-01", "[]")], "k", day)).toEqual([]);
		for (const bad of ["a,b", '{"a":1}', "[1]", '["a",2]', "null"]) {
			expect(() => settingList([row("k", "2026-01-01", bad)], "k", day), bad).toThrow(/JSON list/);
		}
	});

	test("text comes back as written, and a key with no value in force is an error naming the key and the day", () => {
		expect(settingText([row("k", "2026-01-01", "America/New_York")], "k", day)).toBe("America/New_York");
		expect(() => settingText([], "time_zone", day)).toThrow(
			'Setting "time_zone" has no value in force on 2026-12-03',
		);
		expect(() => settingCents([row("k", "2027-01-01", "5")], "k", day)).toThrow(/no value in force/);
	});
});

describe("turned-off optional keys (a blank row)", () => {
	const rows = [
		row("set_aside", "2026-01-01", "20000"),
		row("set_aside", "2026-12-01", ""),
		row("set_aside", "2027-02-01", "30000"),
	];

	test("a blank row is none: optionalSettingOn skips it, until a later value starts", () => {
		expect(optionalSettingOn(rows, "set_aside", d("2026-11-30"))?.value).toBe("20000");
		expect(optionalSettingOn(rows, "set_aside", d("2026-12-01"))).toBeUndefined();
		expect(optionalSettingOn(rows, "set_aside", d("2027-02-01"))?.value).toBe("30000");
		expect(optionalSettingOn(rows, "nothing", d("2027-02-01"))).toBeUndefined();
	});
});

describe("householdSettings, read from the seeded database", () => {
	const db = testDb();
	beforeAll(async () => {
		await seedAddams(db);
	});

	test("gives back the household's settings as the Addams mocks have them", async () => {
		const read = householdSettings(await db.select().from(t.settings), demoToday);
		expect(read).toEqual({
			timeZone: mockSettings.timeZone,
			cushionCents: mockSettings.cushionCents,
			escrowCents: mockSettings.escrowCents,
			familyLenderName: mockSettings.familyLenderName,
			familyLoanOwedCents: mockSettings.familyLoanOwedCents,
			mortgageWords: mockSettings.mortgageWords,
			paycheckWords: mockSettings.paycheckWords,
			virtualCardOwner: ownerSettings.virtualCardOwner,
			reconcileMode: "dry-run",
			rollCapDays: 3,
			sanityCapCents: 10_000_000,
			salesTaxPlace: DEFAULT_TAX_PLACE_ID,
			adminSmsLink: `sms:${mockSettings.adminPhone}?&body=`,
			tagAliases: mockSettings.tagAliases,
			settingsProblems: [],
			bankLineWords,
		});
	});

	test("every optional reader reads a blank as none: no cap, no Text link, no problem, no aliases, and a leftover set_aside row is ignored", async () => {
		const all = await db.select().from(t.settings);
		const blank = (key: string): SettingRow => row(key, "2026-12-03", "");
		const off = householdSettings(
			[
				...all,
				blank("add_sanity_cap"),
				blank("admin_phone"),
				blank("tag_aliases"),
				blank("set_aside"),
				row("set_aside", "2026-01-01", "72500"),
			],
			demoToday,
		);
		expect(off).not.toHaveProperty("sanityCapCents");
		expect(off).not.toHaveProperty("adminSmsLink");
		expect(off).not.toHaveProperty("setAsideCents");
		expect(off.tagAliases).toEqual({});
		expect(off.settingsProblems).toEqual([]);
	});

	test("the sales tax place (MR-182): no row, a blank row, a place and an explicit none are different things", async () => {
		const all = await db.select().from(t.settings);
		const place = (value: string, on = "2026-12-03") =>
			householdSettings([...all, row("sales_tax_place", on, value)], demoToday);
		// No row, or a turned-off (blank) one: the app's default place, and nothing to report.
		expect(householdSettings(all, demoToday).salesTaxPlace).toBe("lincoln-ne");
		expect(place("").salesTaxPlace).toBe("lincoln-ne");
		expect(place("").settingsProblems).toEqual([]);
		for (const id of ["lincoln-ne", "omaha-ne", "sioux-falls-sd", "council-bluffs-ia"]) {
			expect(place(id).salesTaxPlace).toBe(id);
			expect(place(id).settingsProblems).toEqual([]);
		}
		expect(place("none").salesTaxPlace).toBe("none");
		expect(place("none").settingsProblems).toEqual([]);
		// It is effective-dated like every Setting: a row that starts later changes nothing yet.
		expect(place("omaha-ne", "2027-01-01").salesTaxPlace).toBe("lincoln-ne");
	});

	test("a sales tax place that is none of the places uses the default and says so in plain words, never the value", async () => {
		const all = await db.select().from(t.settings);
		for (const value of ["seven", "725", "Omaha, NE", "atlantis", "NONE"]) {
			const read = householdSettings([...all, row("sales_tax_place", "2026-12-03", value)], demoToday);
			expect(read.salesTaxPlace).toBe("lincoln-ne");
			expect(read.settingsProblems).toEqual([
				"The sales tax place in Settings isn't one of the places, so the checks use Lincoln, NE.",
			]);
			expect(JSON.stringify(read.settingsProblems)).not.toContain(value);
		}
	});

	test("the lender's name is trimmed, and one over the editor's cap is left out and said so (it can't break the snapshot)", async () => {
		const all = await db.select().from(t.settings);
		const named = (value: string) =>
			householdSettings([...all, row("family_lender_name", "2026-12-03", value)], demoToday);
		const atCap = "A".repeat(MAX_SETTING_TEXT);
		expect(named(`  ${atCap}  `).familyLenderName).toBe(atCap);
		expect(named(`  ${atCap}  `).settingsProblems).toEqual([]);
		const over = named("A".repeat(MAX_SETTING_TEXT + 1));
		expect(over).not.toHaveProperty("familyLenderName");
		expect(over.settingsProblems).toEqual([expect.stringContaining("longer than 80 characters")]);
	});

	test("hours a week is optional, whole hours from 1 to 80, and an unreadable one is left out and said so", async () => {
		const all = await db.select().from(t.settings);
		const hours = (value: string) =>
			householdSettings([...all, row("hours_per_week", "2026-12-03", value)], demoToday);
		expect(householdSettings(all, demoToday)).not.toHaveProperty("hoursPerWeek");
		expect(hours(" 40 ").hoursPerWeek).toBe(40);
		expect(hours("1").hoursPerWeek).toBe(1);
		expect(hours("80").hoursPerWeek).toBe(80);
		expect(hours("").settingsProblems).toEqual([]);
		expect(hours("")).not.toHaveProperty("hoursPerWeek");
		for (const bad of ["0", "81", "37.5", "-4", "forty", "100"]) {
			const read = hours(bad);
			expect(read).not.toHaveProperty("hoursPerWeek");
			expect(read.settingsProblems).toEqual([expect.stringContaining("from 1 to 80")]);
		}
	});

	test("admin_phone is optional and only ever becomes the ready-made link, never a field of its own", async () => {
		const rows = await db.select().from(t.settings);
		const phone = rows.find((r) => r.key === "admin_phone");
		expect(phone?.value).toBe(mockSettings.adminPhone);
		const read = householdSettings(rows, demoToday);
		expect(read).not.toHaveProperty("adminPhone");
		const without = householdSettings(
			rows.filter((r) => r.key !== "admin_phone"),
			demoToday,
		);
		expect(without).not.toHaveProperty("adminSmsLink");
		expect(without.settingsProblems).toEqual([]);
	});

	test("an admin_phone that isn't a phone number gives no link and a plain-words problem", async () => {
		const rows = (await db.select().from(t.settings)).map((r) =>
			r.key === "admin_phone" ? { ...r, value: "call me maybe" } : r,
		);
		const read = householdSettings(rows, demoToday);
		expect(read).not.toHaveProperty("adminSmsLink");
		expect(read.settingsProblems).toEqual([
			"The admin's phone number in Settings isn't a phone number, so there is no Text link.",
		]);
	});

	test("admin_phone changes take effect on their day, like every setting", async () => {
		const rows = await db.select().from(t.settings);
		const later = [...rows, row("admin_phone", "2027-03-01", ["+1", "555", "010", "0123"].join(""))];
		expect(householdSettings(later, d("2027-02-28")).adminSmsLink).toBe(
			`sms:${mockSettings.adminPhone}?&body=`,
		);
		expect(householdSettings(later, d("2027-03-01")).adminSmsLink).toBe(
			`sms:${["+1", "555", "010", "0123"].join("")}?&body=`,
		);
	});

	test("tag_aliases is optional JSON of tag -> other spellings; unreadable text means none, with a problem", async () => {
		const rows = await db.select().from(t.settings);
		const aliases = (value: string) =>
			householdSettings(
				rows.map((r) => (r.key === "tag_aliases" ? { ...r, value } : r)),
				demoToday,
			);
		expect(aliases('{"groceries":["grocery"]}').tagAliases).toEqual({ groceries: ["grocery"] });
		const none = householdSettings(
			rows.filter((r) => r.key !== "tag_aliases"),
			demoToday,
		);
		expect(none.tagAliases).toEqual({});
		expect(none.settingsProblems).toEqual([]);
		const broken = aliases("nope");
		expect(broken.tagAliases).toEqual({});
		expect(broken.settingsProblems).toEqual([
			'The tag spellings in Settings can\'t be read. Use a JSON list like {"tag": ["spelling"]}.',
		]);
	});

	test("add_sanity_cap is optional: without the row there is no cap", async () => {
		const rows = await db.select().from(t.settings);
		const without = rows.filter((r) => r.key !== "add_sanity_cap");
		expect(rows.some((r) => r.key === "add_sanity_cap")).toBe(true);
		expect(householdSettings(without, demoToday)).not.toHaveProperty("sanityCapCents");
	});

	test("a settings change takes effect on its day and leaves the past as it was", async () => {
		await db
			.insert(t.settings)
			.values({ key: "cushion", effectiveFrom: "2027-01-01", value: "60000", label: "Cushion" });
		const rows = await db.select().from(t.settings);
		expect(householdSettings(rows, d("2026-12-31")).cushionCents).toBe(50_000);
		expect(householdSettings(rows, d("2027-01-01")).cushionCents).toBe(60_000);
	});

	test("nothing is in force before the seeded settings start", async () => {
		const rows = await db.select().from(t.settings);
		expect(() => householdSettings([], demoToday)).toThrow(/no value in force/);
		expect(() => householdSettings(rows, d("2025-12-31"))).toThrow(/no value in force/);
	});

	test("a reconcile mode that isn't live, dry-run or off is refused", async () => {
		const rows = (await db.select().from(t.settings)).map((r) =>
			r.key === "reconcile_mode" ? { ...r, value: "sometimes" } : r,
		);
		expect(() => householdSettings(rows, demoToday)).toThrow(/live, dry-run or off/);
		for (const mode of ["live", "dry-run", "off"]) {
			const ok = rows.map((r) => (r.key === "reconcile_mode" ? { ...r, value: mode } : r));
			expect(householdSettings(ok, demoToday).reconcileMode).toBe(mode);
		}
	});
});

describe("lowBalanceFloorOn: the optional low-balance alert floor", () => {
	const floor = (value: string, from = "2026-01-01") => row("low_balance_floor", from, value);

	test("is the whole cents in force, zero included", () => {
		expect(lowBalanceFloorOn([floor("30000")], d("2026-12-03"))).toBe(30_000);
		expect(lowBalanceFloorOn([floor("0")], d("2026-12-03"))).toBe(0);
	});

	test("is none with no row, a row that hasn't started, or a turned-off (blank) row", () => {
		expect(lowBalanceFloorOn([], d("2026-12-03"))).toBeUndefined();
		expect(lowBalanceFloorOn([floor("30000", "2026-12-04")], d("2026-12-03"))).toBeUndefined();
		expect(lowBalanceFloorOn([floor("30000"), floor("", "2026-12-01")], d("2026-12-03"))).toBeUndefined();
		expect(lowBalanceFloorOn([floor("30000"), floor("", "2026-12-04")], d("2026-12-03"))).toBe(30_000);
	});

	test("never throws: a value that isn't whole cents of zero or more is no floor", () => {
		for (const value of ["abc", "-5", "1.5", " 5", "1e3", "99999999999999999999"]) {
			expect(lowBalanceFloorOn([floor(value)], d("2026-12-03")), value).toBeUndefined();
		}
	});

	test("the newest row wins", () => {
		expect(lowBalanceFloorOn([floor("30000"), floor("45000", "2026-12-01")], d("2026-12-03"))).toBe(45_000);
	});
});

describe("lowBalanceLevelOn: the floor, or the cushion when none is set", () => {
	const floor = (value: string, from = "2026-01-01") => row("low_balance_floor", from, value);
	const cushion = (value: string, from = "2026-01-01") => row("cushion", from, value);

	test("a floor wins over the cushion, zero included", () => {
		expect(lowBalanceLevelOn([cushion("50000"), floor("30000")], d("2026-12-03"))).toBe(30_000);
		expect(lowBalanceLevelOn([cushion("50000"), floor("0")], d("2026-12-03"))).toBe(0);
	});

	test("with no floor row in force the cushion is the level", () => {
		expect(lowBalanceLevelOn([cushion("50000")], d("2026-12-03"))).toBe(50_000);
		expect(lowBalanceLevelOn([cushion("50000"), floor("30000", "2026-12-04")], d("2026-12-03"))).toBe(50_000);
		expect(lowBalanceLevelOn([cushion("40000"), cushion("50000", "2026-12-01")], d("2026-12-03"))).toBe(
			50_000,
		);
	});

	test("a floor that was turned off (blank) or is unreadable counts as not set: the cushion", () => {
		expect(lowBalanceLevelOn([cushion("50000"), floor("")], d("2026-12-03"))).toBe(50_000);
		expect(lowBalanceLevelOn([cushion("50000"), floor("abc")], d("2026-12-03"))).toBe(50_000);
	});

	test("never throws: no cushion, or one that isn't whole cents of zero or more, is no alert", () => {
		expect(lowBalanceLevelOn([], d("2026-12-03"))).toBeUndefined();
		expect(lowBalanceLevelOn([cushion("abc")], d("2026-12-03"))).toBeUndefined();
		expect(lowBalanceLevelOn([cushion("-100")], d("2026-12-03"))).toBeUndefined();
		expect(
			lowBalanceLevelOn([cushion("2026-12-04"), cushion("50000", "2026-12-04")], d("2026-12-03")),
		).toBeUndefined();
	});
});
