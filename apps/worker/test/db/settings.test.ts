import { beforeAll, describe, expect, test } from "vitest";
import { bankLineWords, demoToday, ownerSettings, settings as mockSettings } from "@home-budget/mocks";
import { parseIsoDate } from "@home-budget/core";
import * as t from "../../src/db/schema.ts";
import { seedAddams } from "../../src/db/seed.ts";
import {
	householdSettings,
	settingCents,
	settingCount,
	settingList,
	settingOn,
	settingText,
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
			setAsideCents: mockSettings.setAsideCents,
			familyLoanOwedCents: mockSettings.familyLoanOwedCents,
			mortgageWords: mockSettings.mortgageWords,
			paycheckWords: mockSettings.paycheckWords,
			virtualCardOwner: ownerSettings.virtualCardOwner,
			reconcileMode: "dry-run",
			rollCapDays: 3,
			sanityCapCents: 10_000_000,
			bankLineWords,
		});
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
