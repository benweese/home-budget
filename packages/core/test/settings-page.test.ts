import { describe, expect, it } from "vitest";
import {
	MAX_ROLL_CAP_DAYS,
	MAX_SETTING_AHEAD_DAYS,
	MAX_SETTING_CENTS,
	maskSetting,
	parseIsoDate,
	SEALED_SETTING_KEYS,
	SETTING_SPECS,
	settingFormCheck,
	settingFormStart,
	settingOffCheck,
	settingInputText,
	settingRecordOf,
	settingSpec,
	settingValueCheck,
	settingValueText,
	settingVersion,
	settingsPage,
	settingsSnapshotOf,
	valueInForce,
	type SettingFormInput,
	type SettingRowFact,
	type SettingsSnapshot,
} from "../src/index.ts";
import { MAX_SETTING_JSON } from "../src/settings-page.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-03");
// A made-up number, built from parts so no number-shaped run sits in the source.
const PHONE = ["+1", "555", "010", "0199"].join("");
const PHONE_TYPED = ["(555)", " 010-", "0188"].join("");
const PEOPLE = [
	{ value: "gomez", label: "Gomez" },
	{ value: "morticia", label: "Morticia" },
];

type Raw = { key: string; effectiveFrom: string; value: string; label: string };
const raw = (key: string, effectiveFrom: string, value: string, label = ""): Raw => ({
	key,
	effectiveFrom,
	value,
	label: label === "" ? (settingSpec(key)?.label ?? key) : label,
});

const BASE: Raw[] = [
	raw("time_zone", "2026-01-01", "America/New_York"),
	raw("cushion", "2025-09-01", "40000", "Cushion"),
	raw("cushion", "2026-01-01", "50000", "Cushion"),
	raw("escrow", "2026-01-01", "150000"),
	raw("mortgage_words", "2026-01-01", JSON.stringify(["mortgage", "mortage"])),
	raw("paycheck_words", "2026-01-01", JSON.stringify(["payroll"])),
	raw("virtual_card_owner", "2026-01-01", "gomez"),
	raw("reconcile_mode", "2026-01-01", "dry-run"),
	raw("roll_cap_days", "2026-01-01", "3"),
	raw("admin_phone", "2026-01-01", PHONE),
	raw("bank_virtual_card_start", "2026-01-01", "VCX"),
	raw("bank_virtual_card_marker", "2026-01-01", "VCARDCO"),
	raw("bank_debit_leads", "2026-01-01", JSON.stringify(["Purchase authorized on"])),
	raw("bank_card_word", "2026-01-01", "Card"),
	raw("bank_place_codes", "2026-01-01", JSON.stringify(["NJ", "NY"])),
	raw("bank_transfer_words", "2026-01-01", JSON.stringify(["transfer"])),
	raw("simplefin_access", "2000-01-01", ""),
	raw("legacy_thing", "2026-01-01", "x"),
];

const snap = (rows: readonly Raw[] = BASE, today = TODAY): SettingsSnapshot =>
	settingsSnapshotOf({
		today,
		timeZone: "America/New_York",
		people: PEOPLE,
		rows: rows.map((r) => ({ ...r, effectiveFrom: d(r.effectiveFrom) })),
	});

const stampOf = (snapshot: SettingsSnapshot, key: string): string =>
	snapshot.settings.find((r) => r.key === key)?.version ?? "";

const startFor = (snapshot: SettingsSnapshot, key: string): SettingFormInput => {
	const start = settingFormStart(snapshot, key);
	if (start === undefined) throw new Error(`no form for ${key}`);
	return start;
};

const check = (key: string, value: string, over: Partial<SettingFormInput> = {}, snapshot = snap()) =>
	settingFormCheck(snapshot, { ...startFor(snapshot, key), value, ...over });

const okOf = (result: ReturnType<typeof settingFormCheck>) => {
	if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`);
	return result;
};
const errorsOf = (result: ReturnType<typeof settingFormCheck>) => {
	if (result.ok || result.kind !== "refused")
		throw new Error(`expected a refusal, got ${JSON.stringify(result)}`);
	return result;
};

describe("the catalog", () => {
	it("names every key once, each with help, a field label and a hint", () => {
		const keys = SETTING_SPECS.map((s) => s.key);
		expect(new Set(keys).size).toBe(keys.length);
		for (const s of SETTING_SPECS) {
			expect(s.help.length).toBeGreaterThan(20);
			expect(s.fieldLabel).not.toBe("");
			expect(s.fieldHint).not.toBe("");
			if (!s.required) expect(s.fallback).toBeTruthy();
		}
	});

	it("has the keys the app reads, and the phone alone is sensitive", () => {
		const keys = SETTING_SPECS.map((s) => s.key);
		for (const key of [
			"cushion",
			"escrow",
			"reconcile_mode",
			"admin_phone",
			"job_pull_hours",
			"job_health_hour",
			"backup_hour",
			"time_zone",
			"add_sanity_cap",
			"roll_cap_days",
			"hours_per_week",
			"tag_aliases",
		]) {
			expect(keys).toContain(key);
		}
		expect(SETTING_SPECS.filter((s) => s.sensitive).map((s) => s.key)).toEqual(["admin_phone"]);
	});

	it("never offers the sealed SimpleFIN row", () => {
		expect(SEALED_SETTING_KEYS).toEqual(["simplefin_access"]);
		expect(settingSpec("simplefin_access")).toBeUndefined();
		expect(SETTING_SPECS.some((s) => SEALED_SETTING_KEYS.includes(s.key))).toBe(false);
	});

	it("gives a fixed list to reconcile_mode, the sales tax place and the envelope reminder, and none to the rest", () => {
		expect(settingSpec("reconcile_mode")?.choices?.map((c) => c.value)).toEqual(["live", "dry-run", "off"]);
		expect(SETTING_SPECS.filter((s) => s.choices !== undefined).map((s) => s.key)).toEqual([
			"sales_tax_place",
			"reconcile_mode",
			"setup_envelopes",
		]);
		expect(settingSpec("setup_envelopes")?.choices?.map((c) => c.value)).toEqual(["ask", "skip"]);
	});

	it("offers no Turn off for the envelope reminder, where a blank would mean asking again", () => {
		const saved = settingsSnapshotOf({
			today: parseIsoDate("2026-12-03"),
			timeZone: "America/New_York",
			people: [],
			rows: [
				{ key: "setup_envelopes", effectiveFrom: parseIsoDate("2026-01-01"), value: "skip", label: "x" },
			],
		});
		const expected = saved.settings.find((r) => r.key === "setup_envelopes")?.version ?? "";
		expect(
			settingOffCheck(saved, { key: "setup_envelopes", effectiveFrom: "2026-12-03", expected }),
		).toMatchObject({ ok: false, kind: "refused" });
		const view = settingsPage(saved);
		const rows = [...view.featured, ...view.groups.flatMap((g) => g.rows)];
		expect(rows.find((r) => r.key === "setup_envelopes")?.canTurnOff).toBe(false);
	});
});

describe("the snapshot", () => {
	it("has a record for every catalog key, in catalog order, and names unknown keys only", () => {
		const snapshot = snap();
		expect(snapshot.settings.map((r) => r.key)).toEqual(SETTING_SPECS.map((s) => s.key));
		expect(snapshot.other).toEqual(["legacy_thing"]);
		expect(JSON.stringify(snapshot)).not.toContain("simplefin_access");
		expect(snapshot.settings.find((r) => r.key === "set_aside")).toBeUndefined();
		// A leftover row of a retired key stays in the table but is not listed as "also in the table".
		const left = snap([
			...BASE,
			raw("set_aside", "2026-01-01", "72500"),
			raw("mortgage_monthly", "2026-01-01", "1"),
			raw("low_balance_floor", "2026-01-01", "30000"),
		]);
		expect(left.other).toEqual(["legacy_thing"]);
		expect(left.settings.some((r) => r.key === "set_aside")).toBe(false);
		expect(left.settings.some((r) => r.key === "low_balance_floor")).toBe(false);
	});

	it("drops a sealed row even when it is passed in", () => {
		expect(
			snap([raw("simplefin_access", "2000-01-01", "secret")]).settings.some(
				(r) => r.key === "simplefin_access",
			),
		).toBe(false);
		expect(snap([raw("simplefin_access", "2000-01-01", "secret")]).other).toEqual([]);
	});

	it("masks the phone number on the way in, so no digits but the last two are in the snapshot", () => {
		const snapshot = snap();
		const phone = snapshot.settings.find((r) => r.key === "admin_phone");
		expect(phone?.rows.map((r) => r.value)).toEqual(["A number ending in 99"]);
		expect(JSON.stringify(snapshot)).not.toContain("555");
		expect(JSON.stringify(snapshot)).not.toContain(PHONE);
	});

	it("masks a number with one or no digits as 'A number is saved'", () => {
		expect(maskSetting("5")).toBe("A number is saved");
		expect(maskSetting("")).toBe("A number is saved");
		expect(maskSetting("12")).toBe("A number ending in 12");
	});

	it("orders rows oldest first and stamps the count and the newest day", () => {
		const record = settingRecordOf("cushion", [
			{ effectiveFrom: d("2026-02-01"), value: "2", label: "Cushion" },
			{ effectiveFrom: d("2025-09-01"), value: "1", label: "Cushion" },
		]);
		expect(record.rows.map((r) => r.value)).toEqual(["1", "2"]);
		expect(record.version).toMatch(/^2@2026-02-01#[0-9a-f]{8}$/);
		expect(settingVersion([])).toBe("0@none");
		const one = { effectiveFrom: "2026-01-01", value: "5" };
		const two = { effectiveFrom: "2026-03-01", value: "6" };
		expect(settingVersion([one])).toMatch(/^1@2026-01-01#[0-9a-f]{8}$/);
		expect(settingVersion([two, one])).toMatch(/^2@2026-03-01#[0-9a-f]{8}$/);
		// The stamp is part of the wire contract: pinned, so a change to it is a decision.
		expect(settingVersion([one])).toBe("1@2026-01-01#b2abf7dd");
		expect(settingVersion([one, two])).toBe("2@2026-03-01#939fac86");
		// Any order gives the same stamp, and a changed value, day or count gives another one.
		expect(settingVersion([two, one])).toBe(settingVersion([one, two]));
		expect(settingVersion([one])).not.toBe(settingVersion([{ ...one, value: "7" }]));
		expect(settingVersion([one])).not.toBe(settingVersion([{ ...one, effectiveFrom: "2026-01-02" }]));
		expect(settingVersion([one, two])).not.toBe(settingVersion([one]));
	});

	it("finds the value in force: the latest row on or before the day", () => {
		const rows: SettingRowFact[] = [
			{ effectiveFrom: d("2026-01-01"), value: "a", label: "x" },
			{ effectiveFrom: d("2026-06-01"), value: "b", label: "x" },
			{ effectiveFrom: d("2026-03-01"), value: "c", label: "x" },
		];
		expect(valueInForce(rows, d("2025-12-31"))).toBeUndefined();
		expect(valueInForce(rows, d("2026-01-01"))?.value).toBe("a");
		expect(valueInForce(rows, d("2026-03-01"))?.value).toBe("c");
		expect(valueInForce(rows, d("2026-05-31"))?.value).toBe("c");
		expect(valueInForce(rows, d("2026-06-01"))?.value).toBe("b");
	});
});

describe("the page's words", () => {
	it("shows the value in force, its history and what is scheduled", () => {
		const rows = [
			...BASE,
			raw("cushion", "2026-12-20", "60000", "Cushion"),
			raw("cushion", "2026-12-03", "55000", "Cushion"),
		];
		const view = settingsPage(snap(rows));
		const cushion = view.featured.find((r) => r.key === "cushion");
		expect(cushion?.currentText).toBe("$550.00");
		expect(cushion?.sinceText).toBe("Since Thu, Dec 3, 2026.");
		expect(cushion?.scheduled).toEqual([
			{
				fromText: "Sun, Dec 20, 2026",
				valueText: "$600.00",
				day: "2026-12-20",
				off: false,
				editLabel: "Edit cushion change on Sun, Dec 20, 2026",
				removeLabel: "Remove cushion change on Sun, Dec 20, 2026",
			},
		]);
		expect(cushion?.history.map((h) => [h.fromText, h.valueText])).toEqual([
			["Thu, Dec 3, 2026", "$550.00"],
			["Thu, Jan 1, 2026", "$500.00"],
			["Mon, Sep 1, 2025", "$400.00"],
		]);
		expect(cushion?.changeLabel).toBe("Change cushion");
		expect(view.countText).toBe(
			`${String(SETTING_SPECS.length)} settings. 1 has a change waiting for a day.`,
		);
		expect(view.todayText).toBe("Today is Thu, Dec 3, 2026.");
		expect(view.today).toBe("2026-12-03");
		expect(view.lastDay).toBe("2027-12-04");
		expect(view.otherText).toBe("Also in the table, and not changed here: legacy_thing.");
	});

	it("says 'Not set' with what the app does for an optional key, and lists required keys with no value", () => {
		const view = settingsPage(snap());
		const limit = view.groups.flatMap((g) => g.rows).find((r) => r.key === "add_sanity_cap");
		expect(limit?.currentText).toBe("Not set");
		expect(limit?.inForce).toBe(false);
		expect(limit?.fallbackText).toContain("no spending limit");
		expect(view.missing).toEqual([]);
		const bare = settingsPage(snap([raw("cushion", "2026-01-01", "1")]));
		expect(bare.missing).toContain("Escrow");
		expect(bare.missing).not.toContain("Cushion");
		expect(bare.missing).not.toContain("Spending limit for Add it");
	});

	it("lists the featured keys first and each key once: the groups hold only the rest", () => {
		const view = settingsPage(snap());
		expect(view.featured.map((r) => r.key)).toEqual([
			"cushion",
			"escrow",
			"reconcile_mode",
			"job_pull_hours",
			"job_health_hour",
			"backup_hour",
			"admin_phone",
		]);
		const grouped = view.groups.flatMap((g) => g.rows.map((r) => r.key));
		expect(grouped.length + view.featured.length).toBe(SETTING_SPECS.length);
		expect(new Set([...grouped, ...view.featured.map((r) => r.key)]).size).toBe(SETTING_SPECS.length);
		expect(view.groups.map((g) => g.id)).toEqual([
			"money",
			"bank-jobs",
			"people",
			"words",
			"bank-words",
			"household",
		]);
		expect(view.groups.find((g) => g.id === "money")?.rows.map((r) => r.key)).toEqual([
			"backup_fund_target",
			"add_sanity_cap",
			"sales_tax_place",
		]);
	});

	it("never puts the digits of the phone in the page", () => {
		const view = settingsPage(snap());
		const text = JSON.stringify(view);
		expect(text).not.toContain(PHONE);
		expect(text).not.toContain("555");
		const phone = view.featured.find((r) => r.key === "admin_phone");
		expect(phone?.currentText).toBe("A number ending in 99");
		expect(phone?.sensitive).toBe(true);
	});

	it("words each type of value", () => {
		const t = (key: string, stored: string): string => {
			const s = settingSpec(key);
			if (s === undefined) throw new Error(key);
			return settingValueText(s, stored, PEOPLE);
		};
		expect(t("cushion", "123456")).toBe("$1,234.56");
		expect(t("roll_cap_days", "3")).toBe("3 business days");
		expect(t("roll_cap_days", "1")).toBe("1 business day");
		expect(t("hours_per_week", "40")).toBe("40 hours a week");
		expect(t("hours_per_week", "1")).toBe("1 hour a week");
		expect(t("hours_per_week", "80")).toBe("80 hours a week");
		expect(t("reconcile_mode", "live")).toBe("Live: the app writes what the bank shows");
		expect(t("virtual_card_owner", "morticia")).toBe("Morticia");
		expect(t("virtual_card_owner", "someone")).toBe("someone");
		expect(t("job_health_hour", "6")).toBe("6:00 AM");
		expect(t("job_pull_hours", "[3,15]")).toBe("3:00 AM, 3:00 PM");
		expect(t("mortgage_words", '["a","b"]')).toBe("a, b");
		expect(t("tag_aliases", '{"groceries":["grocery","grocer"],"x":["y"]}')).toBe(
			"groceries: grocery, grocer; x: y",
		);
		expect(t("tag_aliases", "{}")).toBe("No other spellings");
		expect(t("time_zone", "America/Chicago")).toBe("America/Chicago");
		expect(t("bank_card_word", "Card")).toBe("Card");
	});

	it("says a value it can't read, and cuts a long one", () => {
		const t = (key: string, stored: string): string => {
			const s = settingSpec(key);
			if (s === undefined) throw new Error(key);
			return settingValueText(s, stored);
		};
		expect(t("cushion", "abc")).toBe('Can\'t be read: "abc"');
		expect(t("roll_cap_days", "x")).toContain("Can't be read");
		expect(t("hours_per_week", "81")).toContain("Can't be read");
		expect(t("hours_per_week", "0")).toContain("Can't be read");
		expect(t("hours_per_week", "x")).toContain("Can't be read");
		expect(t("reconcile_mode", "maybe")).toContain("Can't be read");
		expect(t("job_health_hour", "99")).toContain("Can't be read");
		expect(t("job_health_hour", "x")).toContain("Can't be read");
		expect(t("job_pull_hours", "nope")).toContain("Can't be read");
		expect(t("mortgage_words", "nope")).toContain("Can't be read");
		expect(t("mortgage_words", '{"a":1}')).toContain("Can't be read");
		expect(t("cushion", "x".repeat(60))).toBe(`Can't be read: "${"x".repeat(40)}..."`);
	});

	it("writes a stored value the way it is typed, and starts a sensitive key empty", () => {
		const i = (key: string, stored: string): string => {
			const s = settingSpec(key);
			if (s === undefined) throw new Error(key);
			return settingInputText(s, stored);
		};
		expect(i("cushion", "50000")).toBe("500.00");
		expect(i("cushion", "50005")).toBe("500.05");
		expect(i("cushion", "7")).toBe("0.07");
		expect(i("cushion", "junk")).toBe("");
		expect(i("job_pull_hours", "[3,9,15,21]")).toBe("3, 9, 15, 21");
		expect(i("job_pull_hours", "junk")).toBe("");
		expect(i("mortgage_words", '["a","b"]')).toBe("a, b");
		expect(i("mortgage_words", "junk")).toBe("");
		expect(i("reconcile_mode", "live")).toBe("live");
		expect(i("admin_phone", PHONE)).toBe("");
	});
});

describe("the value checks", () => {
	const v = (key: string, typed: string) => {
		const s = settingSpec(key);
		if (s === undefined) throw new Error(key);
		return settingValueCheck(s, typed, PEOPLE);
	};
	const stored = (key: string, typed: string): string => {
		const r = v(key, typed);
		if (!r.ok) throw new Error(r.error);
		return r.stored;
	};
	const error = (key: string, typed: string): string => {
		const r = v(key, typed);
		if (r.ok) throw new Error(`expected an error for ${typed}`);
		return r.error;
	};

	it("money: dollars become cents, never a float", () => {
		expect(stored("cushion", "$1,234.56")).toBe("123456");
		expect(stored("cushion", "500")).toBe("50000");
		expect(stored("cushion", "0")).toBe("0");
		expect(stored("cushion", "0.07")).toBe("7");
		expect(stored("escrow", String(MAX_SETTING_CENTS / 100))).toBe(String(MAX_SETTING_CENTS));
		expect(error("cushion", "10000000.01")).toBe("That amount is too big.");
		expect(error("cushion", "-5")).toContain("dollars and cents");
		expect(error("cushion", "12.345")).toContain("dollars and cents");
		expect(error("cushion", "abc")).toContain("dollars and cents");
	});

	it("the spending limit has to be more than zero", () => {
		expect(error("add_sanity_cap", "0")).toContain("more than $0.00");
		expect(stored("add_sanity_cap", "0.01")).toBe("1");
		// The backup fund target (MR-400): from $0.01 to $1,000,000.00.
		expect(error("backup_fund_target", "0")).toContain("more than $0.00");
		expect(error("backup_fund_target", "1000000.01")).toContain("at most $1,000,000.00");
		expect(stored("backup_fund_target", "0.01")).toBe("1");
		expect(stored("backup_fund_target", "1000000")).toBe("100000000");
	});

	it("the sales tax place: one of the places or none, nothing else", () => {
		expect(stored("sales_tax_place", "lincoln-ne")).toBe("lincoln-ne");
		expect(stored("sales_tax_place", " sioux-falls-sd ")).toBe("sioux-falls-sd");
		expect(stored("sales_tax_place", "none")).toBe("none");
		expect(error("sales_tax_place", "7.25")).toBe("Pick one of the choices.");
		expect(error("sales_tax_place", "Omaha, NE")).toBe("Pick one of the choices.");
		expect(error("sales_tax_place", "atlantis")).toBe("Pick one of the choices.");
		expect(error("sales_tax_place", "")).toBe("Pick one.");
	});

	it("the sales tax place reads back as a place and its rate, and can be turned off", () => {
		const spec = settingSpec("sales_tax_place");
		if (spec === undefined) throw new Error("no spec");
		expect(spec.required).toBe(false);
		expect(spec.type).toBe("choice");
		expect(spec.fallback).toBe("The checks use the first place on the list.");
		expect(spec.choices?.map((c) => c.value)).toEqual([
			"lincoln-ne",
			"omaha-ne",
			"sioux-falls-sd",
			"council-bluffs-ia",
			"none",
		]);
		expect(settingValueText(spec, "omaha-ne")).toBe("Omaha, NE (7%)");
		expect(settingValueText(spec, "none")).toBe("No sales tax added");
		expect(settingValueText(spec, "")).toBe("Turned off");
		expect(settingValueText(spec, "725")).toContain("Can't be read");
		expect(settingInputText(spec, "council-bluffs-ia")).toBe("council-bluffs-ia");
	});

	it("a blank is refused for every type, in the words that fit", () => {
		for (const s of SETTING_SPECS) expect(error(s.key, "   ")).not.toBe("");
		expect(error("cushion", "")).toBe("Enter a value. A setting always needs one.");
		expect(error("add_sanity_cap", "")).toBe("Enter a value. To have none, use Turn off.");
		expect(error("reconcile_mode", "")).toBe("Pick one.");
		expect(error("virtual_card_owner", "")).toBe("Pick one.");
		expect(error("tag_aliases", "")).toBe("Type {} for no other spellings.");
	});

	it("count: whole numbers up to the cap", () => {
		expect(stored("roll_cap_days", " 5 ")).toBe("5");
		expect(stored("roll_cap_days", "007")).toBe("7");
		expect(stored("roll_cap_days", "0")).toBe("0");
		expect(stored("roll_cap_days", String(MAX_ROLL_CAP_DAYS))).toBe(String(MAX_ROLL_CAP_DAYS));
		expect(error("roll_cap_days", String(MAX_ROLL_CAP_DAYS + 1))).toContain("too many");
		expect(error("roll_cap_days", "1.5")).toContain("whole number");
		expect(error("roll_cap_days", "-1")).toContain("whole number");
		expect(error("roll_cap_days", "1234")).toContain("whole number");
	});

	it("hours a week: whole hours from 1 to 80", () => {
		expect(stored("hours_per_week", " 40 ")).toBe("40");
		expect(stored("hours_per_week", "040")).toBe("40");
		expect(stored("hours_per_week", "1")).toBe("1");
		expect(stored("hours_per_week", "80")).toBe("80");
		expect(error("hours_per_week", "0")).toContain("from 1 to 80");
		expect(error("hours_per_week", "81")).toContain("from 1 to 80");
		expect(error("hours_per_week", "37.5")).toContain("whole number");
		expect(error("hours_per_week", "-4")).toContain("whole number");
		expect(error("hours_per_week", "1234")).toContain("whole number");
		expect(error("hours_per_week", "forty")).toContain("whole number");
		expect(error("hours_per_week", "")).toBe("Enter a value. To have none, use Turn off.");
	});

	it("choices: only the fixed list, and only people with a login", () => {
		expect(stored("reconcile_mode", "live")).toBe("live");
		expect(stored("reconcile_mode", "dry-run")).toBe("dry-run");
		expect(stored("reconcile_mode", "off")).toBe("off");
		expect(error("reconcile_mode", "Live")).toBe("Pick one of the choices.");
		expect(error("reconcile_mode", "on")).toBe("Pick one of the choices.");
		expect(stored("virtual_card_owner", "morticia")).toBe("morticia");
		expect(error("virtual_card_owner", "wednesday")).toBe("Pick one of the people.");
	});

	it("one hour: 0 to 23", () => {
		expect(stored("backup_hour", "0")).toBe("0");
		expect(stored("backup_hour", "04")).toBe("4");
		expect(stored("backup_hour", "23")).toBe("23");
		expect(error("backup_hour", "24")).toContain("0 to 23");
		expect(error("backup_hour", "-1")).toContain("0 to 23");
		expect(error("backup_hour", "3.5")).toContain("0 to 23");
		expect(error("job_health_hour", "6am")).toContain("0 to 23");
	});

	it("pull hours: one to four different hours, sorted, as the dispatcher reads them", () => {
		expect(stored("job_pull_hours", "21, 3, 15 9")).toBe("[3,9,15,21]");
		expect(stored("job_pull_hours", "7")).toBe("[7]");
		expect(error("job_pull_hours", "1, 2, 3, 4, 5")).toContain("1 to 4 pull hours");
		expect(error("job_pull_hours", "3, 3")).toContain("all be different");
		expect(error("job_pull_hours", "3, 24")).toContain("0 to 23");
		expect(error("job_pull_hours", "3, x")).toContain("whole numbers");
		expect(error("job_pull_hours", "3, -1")).toContain("whole numbers");
		expect(error("job_pull_hours", ",")).toContain("1 to 4 pull hours");
	});

	it("words: a list without empties, repeats or oversize words", () => {
		expect(stored("mortgage_words", " mortgage ,mortage")).toBe('["mortgage","mortage"]');
		expect(stored("mortgage_words", "a,,b,")).toBe('["a","b"]');
		expect(error("mortgage_words", ",,")).toBe("Add at least one word to mortgage words.");
		expect(error("mortgage_words", "a, A")).toContain('"A" is in the list twice');
		expect(error("mortgage_words", "x".repeat(81))).toContain("too long");
		expect(stored("mortgage_words", "x".repeat(80))).toBe(JSON.stringify(["x".repeat(80)]));
		expect(
			error("mortgage_words", Array.from({ length: 101 }, (_, i) => `w${String(i)}`).join(",")),
		).toContain("too many");
		expect(
			stored("mortgage_words", Array.from({ length: 100 }, (_, i) => `w${String(i)}`).join(",")).length,
		).toBeGreaterThan(100);
		expect(error("mortgage_words", "a\nb")).toContain("no line breaks");
	});

	it("short text: trimmed, one line, not too long", () => {
		expect(stored("bank_card_word", "  Card ")).toBe("Card");
		expect(error("bank_card_word", "x".repeat(81))).toContain("too long");
		expect(stored("bank_card_word", "x".repeat(80))).toHaveLength(80);
		expect(error("bank_card_word", "a\tb")).toContain("no line breaks");
	});

	it("the phone: 7 to 15 digits, a leading + allowed, stored as digits alone", () => {
		expect(stored("admin_phone", PHONE_TYPED)).toBe(["555", "010", "0188"].join(""));
		expect(stored("admin_phone", PHONE)).toBe(PHONE);
		expect(stored("admin_phone", "7".repeat(7))).toBe("7".repeat(7));
		expect(stored("admin_phone", "1".repeat(15))).toBe("1".repeat(15));
		expect(error("admin_phone", "7".repeat(6))).toContain("isn't a phone number");
		expect(error("admin_phone", "1".repeat(16))).toContain("isn't a phone number");
		expect(error("admin_phone", "555 ext 12")).toContain("digits only");
		expect(error("admin_phone", "call me")).toContain("digits only");
		expect(error("admin_phone", ["12", "+", "34"].join(""))).toContain("isn't a phone number");
	});

	it("the phone's own words never repeat what was typed", () => {
		expect(error("admin_phone", ["555", "010"].join(""))).not.toContain("555");
		expect(error("admin_phone", `x${PHONE}`)).not.toContain("555");
	});

	it("the time zone: a name Intl knows", () => {
		expect(stored("time_zone", "America/Chicago")).toBe("America/Chicago");
		expect(stored("time_zone", "UTC")).toBe("UTC");
		expect(error("time_zone", "Mars/Olympus")).toContain("isn't a time zone");
		expect(error("time_zone", "Eastern time")).toContain("name like");
		expect(error("time_zone", "../x")).toContain("name like");
	});

	it("the tag spellings: JSON the app can read, with nothing skipped", () => {
		expect(stored("tag_aliases", '{ "groceries": ["grocery"] }')).toBe('{"groceries":["grocery"]}');
		expect(stored("tag_aliases", "{}")).toBe("{}");
		expect(error("tag_aliases", "nope")).toContain("isn't readable");
		expect(error("tag_aliases", "[1]")).toContain("list of tags");
		expect(error("tag_aliases", "null")).toContain("list of tags");
		expect(error("tag_aliases", '{"a": "b"}')).toContain("can't be read".slice(0, 5));
		expect(error("tag_aliases", '{"groceries": ["no good!"]}')).toContain("can't be a tag spelling");
		expect(error("tag_aliases", `{"a":["${"b".repeat(2000)}"]}`)).toBe("That is too long.");
	});
});

describe("the form check", () => {
	it("starts on today with the current value as it is typed and the stamp the page was shown", () => {
		const snapshot = snap();
		expect(startFor(snapshot, "cushion")).toEqual({
			key: "cushion",
			value: "500.00",
			effectiveFrom: "2026-12-03",
			expected: stampOf(snap(), "cushion"),
		});
		expect(startFor(snapshot, "admin_phone").value).toBe("");
		expect(startFor(snapshot, "add_sanity_cap")).toEqual({
			key: "add_sanity_cap",
			value: "",
			effectiveFrom: "2026-12-03",
			expected: "0@none",
		});
		expect(settingFormStart(snapshot, "simplefin_access")).toBeUndefined();
		expect(settingFormStart(snapshot, "nonsense")).toBeUndefined();
	});

	it("a good change starts today and says so", () => {
		const ok = okOf(check("cushion", "$600"));
		expect(ok.stored).toBe("60000");
		expect(ok.request).toEqual({
			key: "cushion",
			value: "$600",
			effectiveFrom: "2026-12-03",
			expected: stampOf(snap(), "cushion"),
		});
		expect(ok.summary).toBe("Cushion is now $600.00.");
		expect(ok.label).toBe("Cushion");
		expect(ok.warnings).toEqual([]);
		expect(ok.confirm).toBeUndefined();
	});

	it("a change from a later day says until then it stays as it is", () => {
		const ok = okOf(check("cushion", "600", { effectiveFrom: "2026-12-20" }));
		expect(ok.summary).toBe("Cushion will be $600.00 from Sun, Dec 20, 2026. Until then it stays as it is.");
	});

	it("keeps the label the key already has", () => {
		const rows = [
			raw("cushion", "2026-01-01", "50000", "Buffer"),
			...BASE.filter((r) => r.key !== "cushion"),
		];
		expect(okOf(check("cushion", "600", {}, snap(rows))).label).toBe("Buffer");
		expect(okOf(check("add_sanity_cap", "725")).label).toBe("Spending limit for Add it");
	});

	it("refuses a day that has gone by, and a day too far ahead; allows the first and last good day", () => {
		expect(errorsOf(check("cushion", "600", { effectiveFrom: "2026-12-02" })).errors.effectiveFrom).toContain(
			"Pick today or a later day",
		);
		expect(errorsOf(check("cushion", "600", { effectiveFrom: "2025-01-01" })).first).toBe("effectiveFrom");
		const last = "2027-12-04";
		expect(okOf(check("cushion", "600", { effectiveFrom: last })).request.effectiveFrom).toBe(last);
		expect(errorsOf(check("cushion", "600", { effectiveFrom: "2027-12-05" })).errors.effectiveFrom).toBe(
			"Pick a day within the next year.",
		);
		expect(MAX_SETTING_AHEAD_DAYS).toBe(366);
	});

	it("refuses a day that isn't a day", () => {
		for (const bad of ["", "tomorrow", "2026-02-30", "12/20/2026"]) {
			expect(errorsOf(check("cushion", "600", { effectiveFrom: bad })).errors.effectiveFrom).toBe(
				"Pick the day this starts.",
			);
		}
	});

	it("refuses a day the key already has a row for, and never edits an old row", () => {
		const rows = [...BASE, raw("cushion", "2026-12-03", "55000")];
		const again = settingFormCheck(snap(rows), { ...startFor(snap(rows), "cushion"), value: "600" });
		expect(errorsOf(again).errors.effectiveFrom).toContain("already has a value");
	});

	it("refuses a change that would leave a required key with no value", () => {
		const only = [raw("cushion", "2027-01-15", "1", "Cushion")];
		const snapshot = snap(only);
		// No value in force today: the first one has to start today.
		const later = settingFormCheck(snapshot, {
			...startFor(snapshot, "cushion"),
			value: "5",
			effectiveFrom: "2027-01-01",
		});
		expect(errorsOf(later).errors.effectiveFrom).toBe(
			"This setting has no value yet, so the first one has to start today.",
		);
		const today = settingFormCheck(snapshot, { ...startFor(snapshot, "cushion"), value: "5" });
		expect(okOf(today).stored).toBe("500");
		// An optional key may start later.
		const optional = settingFormCheck(snap([]), {
			...startFor(snap([]), "add_sanity_cap"),
			value: "5",
			effectiveFrom: "2027-01-01",
		});
		expect(okOf(optional).stored).toBe("500");
	});

	it("refuses a blank value, an invalid value and an unchanged value, naming the value first", () => {
		expect(errorsOf(check("cushion", "")).first).toBe("value");
		expect(errorsOf(check("cushion", "abc")).errors.value).toContain("dollars and cents");
		const both = errorsOf(check("cushion", "abc", { effectiveFrom: "2020-01-01" }));
		expect(Object.keys(both.errors).sort()).toEqual(["effectiveFrom", "value"]);
		expect(both.first).toBe("value");
		expect(errorsOf(check("cushion", "500.00")).errors.value).toBe(
			"That is the value already in force from that day. Change it, or cancel.",
		);
		// The same value as the one that is already in force on a LATER day counts only if it is in force that day.
		const rows = [...BASE, raw("cushion", "2026-12-20", "70000")];
		const snapshot = snap(rows);
		expect(okOf(settingFormCheck(snapshot, { ...startFor(snapshot, "cushion"), value: "700" })).stored).toBe(
			"70000",
		);
		expect(
			errorsOf(
				settingFormCheck(snapshot, {
					...startFor(snapshot, "cushion"),
					value: "700",
					effectiveFrom: "2026-12-21",
				}),
			).first,
		).toBe("value");
	});

	it("refuses a stale save before anything else", () => {
		const result = settingFormCheck(snap(), {
			...startFor(snap(), "cushion"),
			value: "abc",
			expected: "1@2026-01-01",
		});
		expect(result).toMatchObject({ ok: false, kind: "stale" });
		const withNewRow = snap([...BASE, raw("cushion", "2026-12-01", "1")]);
		const old = { ...startFor(snap(), "cushion"), value: "600" };
		expect(settingFormCheck(withNewRow, old)).toMatchObject({ ok: false, kind: "stale" });
		// A key with no rows has its own stamp.
		expect(
			settingFormCheck(snap(), {
				...startFor(snap(), "add_sanity_cap"),
				value: "1",
				expected: "1@2026-01-01",
			}),
		).toMatchObject({
			kind: "stale",
		});
	});

	it("refuses an unknown key and the sealed one, writing nothing", () => {
		for (const key of ["nonsense", "simplefin_access", "legacy_thing", ""]) {
			const result = settingFormCheck(snap(), {
				key,
				value: "x",
				effectiveFrom: "2026-12-03",
				expected: "0@none",
			});
			expect(result).toEqual({
				ok: false,
				kind: "unknown",
				message: "That isn't a setting you can change here.",
			});
		}
	});

	it("going live needs a confirm, in plain words; any other mode does not", () => {
		const live = okOf(check("reconcile_mode", "live"));
		expect(live.confirm?.title).toBe("Turn on live bank writes?");
		expect(live.confirm?.lines.at(0)).toContain("changes the record from the bank");
		expect(live.confirm?.lines.at(-1)).toBe("It starts at the next bank pull.");
		expect(okOf(check("reconcile_mode", "off")).confirm).toBeUndefined();
		const later = okOf(check("reconcile_mode", "live", { effectiveFrom: "2026-12-10" }));
		expect(later.confirm?.lines.at(-1)).toBe("It starts on Thu, Dec 10, 2026.");
	});

	it("no confirm when live is already in force that day", () => {
		const rows = [
			...BASE.filter((r) => r.key !== "reconcile_mode"),
			raw("reconcile_mode", "2026-01-01", "live"),
		];
		const snapshot = snap([...rows, raw("reconcile_mode", "2026-12-10", "off")]);
		// Live is in force today; setting it live again on the 11th (after "off" starts) does need a confirm.
		const after = settingFormCheck(snapshot, {
			...startFor(snapshot, "reconcile_mode"),
			value: "live",
			effectiveFrom: "2026-12-11",
		});
		expect(okOf(after).confirm).toBeDefined();
		// Live is in force on the 5th: nothing to confirm (and nothing to change, so it is refused as the same value).
		const same = settingFormCheck(snapshot, {
			...startFor(snapshot, "reconcile_mode"),
			value: "live",
			effectiveFrom: "2026-12-05",
		});
		expect(errorsOf(same).first).toBe("value");
	});

	it("warns, without blocking, about going off, dry-run and the time zone", () => {
		expect(okOf(check("reconcile_mode", "off")).warnings.at(0)).toContain("stops reading the bank now");
		expect(okOf(check("reconcile_mode", "off", { effectiveFrom: "2026-12-10" })).warnings.at(0)).toContain(
			"from Thu, Dec 10, 2026",
		);
		const live = [
			...BASE.filter((r) => r.key !== "reconcile_mode"),
			raw("reconcile_mode", "2026-01-01", "live"),
		];
		expect(okOf(check("reconcile_mode", "dry-run", {}, snap(live))).warnings.at(0)).toContain(
			"writes nothing",
		);
		expect(okOf(check("time_zone", "America/Chicago")).warnings.at(0)).toContain("day boundary");
		expect(okOf(check("escrow", "1")).warnings).toEqual([]);
	});

	it("the phone's summary never holds its digits", () => {
		const ok = okOf(check("admin_phone", PHONE_TYPED));
		expect(ok.stored).toBe(["555", "010", "0188"].join(""));
		expect(ok.summary).toBe("Admin's phone number is now A number ending in 88.");
		expect(ok.summary).not.toContain("555");
		// A sensitive value is never compared with the mask: the same number again is a change the Worker decides.
		expect(okOf(check("admin_phone", PHONE)).stored).toBe(PHONE);
	});

	it("trims the typed value in the request and checks the person for virtual_card_owner", () => {
		expect(okOf(check("cushion", "  600  ")).request.value).toBe("600");
		expect(okOf(check("virtual_card_owner", "morticia")).stored).toBe("morticia");
		expect(errorsOf(check("virtual_card_owner", "wednesday")).first).toBe("value");
	});
});

describe("the edges", () => {
	const spec = (key: string) => {
		const found = settingSpec(key);
		if (found === undefined) throw new Error(key);
		return found;
	};
	const check_ = (key: string, typed: string) => settingValueCheck(spec(key), typed, PEOPLE);

	it("the limits are the ones written in the help", () => {
		expect(MAX_ROLL_CAP_DAYS).toBe(30);
		expect(MAX_SETTING_JSON).toBe(2000);
		expect(MAX_SETTING_AHEAD_DAYS).toBe(366);
	});

	it("a Discord user id is 17 to 20 digits and nothing else (an id is only an address)", () => {
		for (const key of ["discord_user_admin", "discord_user_member"]) {
			expect(spec(key).required).toBe(false);
			for (const id of ["1".repeat(17), "1".repeat(20), `  ${"7".repeat(18)}  `]) {
				const ok = check_(key, id);
				expect(ok.ok ? ok.stored : "no").toBe(id.trim());
			}
			for (const bad of [
				"1".repeat(16),
				"1".repeat(21),
				`${"1".repeat(17)}a`,
				`<@${"1".repeat(18)}>`,
				"gomez",
				"1 2",
			]) {
				expect(check_(key, bad).ok, bad).toBe(false);
			}
		}
	});

	it("a tag list of exactly the longest length reads; one character more is too long", () => {
		const at = (n: number): string => `{"a":["${"x".repeat(n - 10)}"]}`;
		expect(at(MAX_SETTING_JSON)).toHaveLength(MAX_SETTING_JSON);
		const ok = check_("tag_aliases", at(MAX_SETTING_JSON));
		expect(ok.ok || ok.error).not.toBe("That is too long.");
		const over = check_("tag_aliases", at(MAX_SETTING_JSON + 1));
		expect(over.ok ? "" : over.error).toBe("That is too long.");
	});

	it("a control character is never part of a value, the delete character included", () => {
		const del = String.fromCharCode(127);
		const bell = String.fromCharCode(7);
		const space = String.fromCharCode(32);
		expect(check_("bank_card_word", `Car${del}d`).ok).toBe(false);
		expect(check_("bank_card_word", `Car${bell}d`).ok).toBe(false);
		expect(check_("bank_card_word", `Car${space}d`).ok).toBe(true);
	});

	it("a time zone must start with a letter AND be made of plain name parts AND be one the app knows", () => {
		expect(check_("time_zone", "9merica/New_York").ok).toBe(false);
		expect(check_("time_zone", "America/New York").ok).toBe(false);
		expect(check_("time_zone", "America//New_York").ok).toBe(false);
		expect(check_("time_zone", "Nowhere/Land").ok).toBe(false);
		expect(check_("time_zone", "America/Chicago").ok).toBe(true);
	});

	it("values the app can't read are said so, never guessed", () => {
		const text = (key: string, stored: string) => settingValueText(spec(key), stored);
		expect(text("cushion", "12.5")).toContain("Can't be read");
		expect(text("cushion", "99999999999999999999")).toContain("Can't be read");
		expect(text("cushion", "-500")).toBe("-$5.00");
		expect(text("roll_cap_days", "x")).toContain("Can't be read");
		expect(text("backup_hour", "23")).toBe("11:00 PM");
		expect(text("backup_hour", "24")).toContain("Can't be read");
		expect(text("backup_hour", "123")).toContain("Can't be read");
		expect(text("job_pull_hours", "[3,9]")).toBe("3:00 AM, 9:00 AM");
		expect(text("job_pull_hours", '[3,"9"]')).toContain("Can't be read");
		expect(text("job_pull_hours", "not json")).toContain("Can't be read");
	});

	it("what a form starts with is typed the way a person would: an unreadable amount starts empty", () => {
		const input = (key: string, stored: string) => settingInputText(spec(key), stored);
		expect(input("cushion", "50000")).toBe("500.00");
		expect(input("cushion", "12.5")).toBe("");
		expect(input("cushion", "99999999999999999999")).toBe("");
		expect(input("cushion", "-5")).toBe("");
	});

	it("a key whose rows are all still to come is labelled by its first row", () => {
		const rows = [
			...BASE.filter((r) => r.key !== "add_sanity_cap"),
			raw("add_sanity_cap", "2027-02-01", "100", "Limit A"),
			raw("add_sanity_cap", "2027-03-01", "200", "Limit B"),
		];
		const view = settingsPage(snap(rows));
		const found = [...view.featured, ...view.groups.flatMap((g) => g.rows)].find(
			(r) => r.key === "add_sanity_cap",
		);
		expect(found?.label).toBe("Limit A");
	});

	it("only the person-type key offers the people; every other key offers its own fixed list", () => {
		const view = settingsPage(snap());
		const all = [...view.featured, ...view.groups.flatMap((g) => g.rows)];
		const choices = (key: string) => all.find((r) => r.key === key)?.choices.map((c) => c.value);
		expect(choices("virtual_card_owner")).toEqual(["gomez", "morticia"]);
		expect(choices("reconcile_mode")).toEqual(["live", "dry-run", "off"]);
		expect(choices("cushion")).toEqual([]);
	});

	it("a form can't be opened for a key whose rows the snapshot lacks", () => {
		const empty: SettingsSnapshot = { ...snap(), settings: [] };
		expect(settingFormStart(empty, "cushion")).toBeUndefined();
		expect(settingFormStart(snap(), "nope")).toBeUndefined();
		expect(settingFormStart(snap(), "simplefin_access")).toBeUndefined();
	});

	it("going to live carries no warning about dry run, and dry run's warning is about dry run", () => {
		expect(okOf(check("reconcile_mode", "live")).warnings).toEqual([]);
		const dry = okOf(
			check(
				"reconcile_mode",
				"dry-run",
				{},
				snap([
					...BASE.filter((r) => r.key !== "reconcile_mode"),
					raw("reconcile_mode", "2026-01-01", "live"),
				]),
			),
		);
		expect(dry.warnings.join(" ")).toContain("writes nothing");
	});
});
