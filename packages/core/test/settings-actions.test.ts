import { describe, expect, it } from "vitest";
import {
	maskedSettingValue,
	parseIsoDate,
	SETTING_GONE_WORDS,
	SETTING_SPECS,
	SETTING_STALE_WORDS,
	SETTING_STARTED_WORDS,
	SETTING_UNKNOWN_WORDS,
	settingEditCheck,
	settingEditStart,
	settingFormCheck,
	settingFormStart,
	settingOffCheck,
	settingRecordOf,
	settingRemoveCheck,
	settingSpec,
	settingValueText,
	settingsPage,
	settingsSnapshotOf,
	TURNED_OFF,
	type SettingFormInput,
	type SettingsSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-03");
// A made-up number, built from parts so no number-shaped run sits in the source.
const PHONE = ["+1", "555", "010", "0199"].join("");
const PHONE_NEW = ["(555)", " 010-", "0177"].join("");
const PEOPLE = [
	{ value: "gomez", label: "Gomez" },
	{ value: "morticia", label: "Morticia" },
];

type Raw = { key: string; effectiveFrom: string; value: string; label: string };
const raw = (key: string, effectiveFrom: string, value: string): Raw => ({
	key,
	effectiveFrom,
	value,
	label: settingSpec(key)?.label ?? key,
});

const BASE: Raw[] = [
	raw("time_zone", "2026-01-01", "America/New_York"),
	raw("cushion", "2026-01-01", "50000"),
	raw("cushion", "2026-12-20", "60000"),
	raw("reconcile_mode", "2026-01-01", "dry-run"),
	raw("reconcile_mode", "2027-01-04", "live"),
	raw("add_sanity_cap", "2026-01-01", "1000000"),
	raw("admin_phone", "2026-01-01", PHONE),
	raw("admin_phone", "2026-12-15", PHONE),
	raw("job_pull_hours", "2026-12-10", "[3,9]"),
	raw("backup_hour", "2026-01-01", "2"),
	raw("backup_hour", "2026-12-10", ""),
	raw("simplefin_access", "2000-01-01", ""),
];

const snap = (rows: readonly Raw[] = BASE, today = TODAY): SettingsSnapshot =>
	settingsSnapshotOf({
		today,
		timeZone: "America/New_York",
		people: PEOPLE,
		rows: rows.map((r) => ({ ...r, effectiveFrom: d(r.effectiveFrom) })),
	});

const versionOf = (snapshot: SettingsSnapshot, key: string): string =>
	snapshot.settings.find((r) => r.key === key)?.version ?? "";

const off = (key: string, day: string, over: { expected?: string } = {}, snapshot = snap()) =>
	settingOffCheck(snapshot, { key, effectiveFrom: day, expected: versionOf(snapshot, key), ...over });

const editInput = (key: string, day: string, value: string, snapshot = snap()): SettingFormInput => ({
	key,
	value,
	effectiveFrom: day,
	expected: versionOf(snapshot, key),
});

const remove = (key: string, day: string, over: { expected?: string } = {}, snapshot = snap()) =>
	settingRemoveCheck(snapshot, { key, effectiveFrom: day, expected: versionOf(snapshot, key), ...over });

const isFieldErrors = (value: unknown): value is Record<string, string> =>
	typeof value === "object" && value !== null && Object.values(value).every((v) => typeof v === "string");

const refusal = (result: { ok: boolean; kind?: string; errors?: unknown }) => {
	if (result.ok || result.kind !== "refused")
		throw new Error(`expected a refusal: ${JSON.stringify(result)}`);
	const errors = result.errors;
	if (!isFieldErrors(errors)) throw new Error(`the refusal has no field words: ${JSON.stringify(result)}`);
	return errors;
};

describe("a turned-off row in words", () => {
	it("masks a sensitive value but never a blank one", () => {
		expect(maskedSettingValue("admin_phone", PHONE)).toBe("A number ending in 99");
		expect(maskedSettingValue("admin_phone", "")).toBe("");
		expect(maskedSettingValue("cushion", "50000")).toBe("50000");
		expect(maskedSettingValue("cushion", "")).toBe("");
		expect(maskedSettingValue("legacy_thing", "x")).toBe("x");
		expect(maskedSettingValue("simplefin_access", "v1.x")).toBe("v1.x");
	});

	it("reads a blank as Turned off for an optional key, and as unreadable for a required one", () => {
		for (const s of SETTING_SPECS) {
			const text = settingValueText(s, "", PEOPLE);
			if (s.required) expect(text).not.toBe(TURNED_OFF);
			else expect(text).toBe("Turned off");
		}
		const cushion = SETTING_SPECS.find((s) => s.key === "cushion");
		if (cushion === undefined) throw new Error("no cushion");
		expect(settingValueText(cushion, "")).toContain("Can't be read");
	});

	it("keeps a turned-off phone row blank in the record, and the others masked", () => {
		const record = settingRecordOf("admin_phone", [
			{ effectiveFrom: d("2026-01-01"), value: PHONE, label: "Admin's phone number" },
			{ effectiveFrom: d("2026-12-20"), value: "", label: "Admin's phone number" },
		]);
		expect(record.rows.map((r) => r.value)).toEqual(["A number ending in 99", ""]);
		expect(record.version).not.toContain(PHONE.slice(-8));
		expect(JSON.stringify(record)).not.toContain(PHONE.slice(-6));
	});

	it("the stamp notices an edit of a waiting row, even though the count and newest day stay", () => {
		const edited = snap(
			BASE.map((r) =>
				r.key === "cushion" && r.effectiveFrom === "2026-12-20" ? { ...r, value: "70000" } : r,
			),
		);
		expect(versionOf(edited, "cushion")).not.toBe(versionOf(snap(), "cushion"));
		expect(versionOf(edited, "cushion").split("#")[0]).toBe(versionOf(snap(), "cushion").split("#")[0]);
	});
});

describe("a blank in a REQUIRED key is not 'turned off' (it is a broken value, said so)", () => {
	const broken = settingsPage(
		snap([
			...BASE.filter((r) => !(r.key === "cushion")),
			raw("cushion", "2026-01-01", ""),
			raw("cushion", "2026-12-20", ""),
		]),
	);
	const cushion = broken.featured.find((r) => r.key === "cushion");

	it("is not off, is in force, and is read as unreadable, today and in a waiting row", () => {
		expect(cushion).toMatchObject({ off: false, inForce: true, canTurnOff: false });
		expect(cushion?.currentText).toContain("Can't be read");
		expect(cushion?.history.map((h) => h.off)).toEqual([false]);
		expect(cushion?.scheduled.map((h) => h.off)).toEqual([false]);
	});
});

describe("the page's words for turn off, edit and remove", () => {
	const page = settingsPage(snap());
	const all = [...page.featured, ...page.groups.flatMap((g) => g.rows)];
	const row = (key: string) => {
		const found = all.find((r) => r.key === key);
		if (found === undefined) throw new Error(`no row ${key}`);
		return found;
	};

	it("offers Turn off to an optional key that has a value, never to a required one or one with none", () => {
		expect(row("add_sanity_cap").canTurnOff).toBe(true);
		expect(row("add_sanity_cap").turnOffLabel).toBe("Turn off spending limit for add it");
		expect(row("admin_phone").canTurnOff).toBe(true);
		expect(row("job_pull_hours").canTurnOff).toBe(true);
		expect(row("cushion").canTurnOff).toBe(false);
		expect(row("reconcile_mode").canTurnOff).toBe(false);
		// No row at all: nothing to turn off. Its newest row already blank: nothing more to turn off.
		expect(row("family_lender_name").canTurnOff).toBe(false);
		expect(row("backup_hour").canTurnOff).toBe(false);
		for (const view of all)
			if (SETTING_SPECS.find((s) => s.key === view.key)?.required) expect(view.canTurnOff).toBe(false);
	});

	it("the low-balance floor is read as money, can be turned off, and says what happens when it is", () => {
		const set = settingsPage(snap([...BASE, raw("low_balance_floor", "2026-01-01", "30000")]));
		const view = [...set.featured, ...set.groups.flatMap((g) => g.rows)].find(
			(r) => r.key === "low_balance_floor",
		);
		expect(view).toMatchObject({ currentText: "$300.00", inForce: true, canTurnOff: true });
		const off = settingsPage(
			snap([
				...BASE,
				raw("low_balance_floor", "2026-01-01", "30000"),
				raw("low_balance_floor", "2026-12-01", ""),
			]),
		);
		const offView = [...off.featured, ...off.groups.flatMap((g) => g.rows)].find(
			(r) => r.key === "low_balance_floor",
		);
		expect(offView).toMatchObject({
			off: true,
			currentText: "Turned off",
			fallbackText: "No low-balance alert is sent.",
			canTurnOff: false,
		});
	});

	it("says a key is off once its blank row is in force, and shows what the app does then", () => {
		const turnedOff = settingsPage(snap([...BASE, raw("add_sanity_cap", "2026-12-01", "")]));
		const view = [...turnedOff.featured, ...turnedOff.groups.flatMap((g) => g.rows)].find(
			(r) => r.key === "add_sanity_cap",
		);
		expect(view).toMatchObject({
			off: true,
			inForce: false,
			currentText: "Turned off",
			sinceText: "Since Tue, Dec 1, 2026.",
			fallbackText: "Add it has no spending limit.",
			canTurnOff: false,
		});
		expect(view?.history.map((h) => [h.valueText, h.off])).toEqual([
			["Turned off", true],
			["$10,000.00", false],
		]);
		// A value in force shows no fallback and is not off.
		expect(row("add_sanity_cap")).toMatchObject({ off: false, inForce: true, fallbackText: "" });
	});

	it("lists a waiting row with its day, whether it turns the key off, and what Edit and Remove are called", () => {
		expect(row("cushion").scheduled).toEqual([
			{
				fromText: "Sun, Dec 20, 2026",
				valueText: "$600.00",
				day: "2026-12-20",
				off: false,
				editLabel: "Edit cushion change on Sun, Dec 20, 2026",
				removeLabel: "Remove cushion change on Sun, Dec 20, 2026",
			},
		]);
		expect(row("backup_hour").scheduled.map((r) => [r.valueText, r.off])).toEqual([["Turned off", true]]);
		expect(row("admin_phone").scheduled.map((r) => r.valueText)).toEqual(["A number ending in 99"]);
	});
});

describe("turning an optional key off", () => {
	it("turns it off from today and says what the app does without it", () => {
		const result = off("add_sanity_cap", "2026-12-03");
		if (!result.ok) throw new Error(JSON.stringify(result));
		expect(result.request).toEqual({
			key: "add_sanity_cap",
			value: "",
			effectiveFrom: "2026-12-03",
			expected: versionOf(snap(), "add_sanity_cap"),
		});
		expect(result.stored).toBe("");
		expect(result.summary).toBe("Spending limit for Add it is now turned off.");
		expect(result.warnings).toEqual(["While it is off: Add it has no spending limit."]);
		expect(result.confirm).toBeUndefined();
	});

	it("turns it off from a later day, and until then it stays as it is", () => {
		const result = off("add_sanity_cap", "2026-12-20");
		expect(result.ok && result.summary).toBe(
			"Spending limit for Add it will be turned off from Sun, Dec 20, 2026. Until then it stays as it is.",
		);
	});

	it("never says the phone digits", () => {
		const result = off("admin_phone", "2026-12-04");
		expect(result.ok).toBe(true);
		expect(JSON.stringify(result)).not.toContain(PHONE.slice(-6));
	});

	it("refuses a required key, whatever the day", () => {
		for (const key of ["cushion", "reconcile_mode", "time_zone", "roll_cap_days"]) {
			expect(refusal(off(key, "2026-12-04"))["effectiveFrom"]).toContain("can't be turned off");
		}
	});

	it("refuses a day that has gone, is not a day or is over a year ahead", () => {
		expect(refusal(off("add_sanity_cap", "2026-12-02"))["effectiveFrom"]).toContain(
			"Pick today or a later day",
		);
		expect(refusal(off("add_sanity_cap", "soon"))["effectiveFrom"]).toBe("Pick the day this starts.");
		expect(refusal(off("add_sanity_cap", "2028-01-01"))["effectiveFrom"]).toBe(
			"Pick a day within the next year.",
		);
	});

	it("refuses a day that already has a row for the key", () => {
		expect(refusal(off("admin_phone", "2026-12-15"))["effectiveFrom"]).toContain("already has a value");
	});

	it("refuses when there is nothing to turn off on that day, or it is already off", () => {
		expect(refusal(off("family_lender_name", "2026-12-04"))["effectiveFrom"]).toBe(
			"Who the family loan is owed to has no value from that day, so there is nothing to turn off.",
		);
		// backup_hour is turned off from Dec 10: a later day is already off then.
		expect(refusal(off("backup_hour", "2026-12-12"))["effectiveFrom"]).toBe(
			"Backup hour is already turned off from that day.",
		);
		// Before that day it still has a value.
		expect(off("backup_hour", "2026-12-04").ok).toBe(true);
	});

	it("a value that only starts later is not in force on an earlier day", () => {
		// job_pull_hours has no row until Dec 10: today has nothing to turn off, Dec 11 has.
		expect(off("job_pull_hours", "2026-12-04").ok).toBe(false);
		expect(off("job_pull_hours", "2026-12-11").ok).toBe(true);
	});

	it("refuses a stale stamp, an unknown key and the sealed row, before anything else", () => {
		expect(off("add_sanity_cap", "2026-12-02", { expected: "1@2026-01-01#00000000" })).toEqual({
			ok: false,
			kind: "stale",
			message: SETTING_STALE_WORDS,
		});
		for (const key of ["nonsense", "simplefin_access", ""]) {
			expect(off(key, "2026-12-04")).toEqual({ ok: false, kind: "unknown", message: SETTING_UNKNOWN_WORDS });
		}
	});

	it("is the same stamp rule as a save: a row added since is stale", () => {
		const form = settingFormStart(snap(), "add_sanity_cap");
		if (form === undefined) throw new Error("no form");
		const later = snap([...BASE, raw("add_sanity_cap", "2026-12-30", "5")]);
		expect(
			settingOffCheck(later, { key: "add_sanity_cap", effectiveFrom: "2026-12-04", expected: form.expected })
				.ok,
		).toBe(false);
		// And a save with a blank is still refused: Turn off is the way.
		expect(refusal(settingFormCheck(snap(), { ...form, value: "" }))["value"]).toBe(
			"Enter a value. To have none, use Turn off.",
		);
	});
});

describe("editing a row that waits for a later day", () => {
	it("starts the form with the row's own value and day", () => {
		expect(settingEditStart(snap(), "cushion", "2026-12-20")).toEqual({
			key: "cushion",
			value: "600.00",
			effectiveFrom: "2026-12-20",
			expected: versionOf(snap(), "cushion"),
		});
		// A sensitive key starts empty; an off row starts empty too.
		expect(settingEditStart(snap(), "admin_phone", "2026-12-15")?.value).toBe("");
		expect(settingEditStart(snap(), "backup_hour", "2026-12-10")?.value).toBe("");
	});

	it("has no form for a row that isn't waiting, or a key that isn't here", () => {
		expect(settingEditStart(snap(), "cushion", "2026-01-01")).toBeUndefined();
		expect(settingEditStart(snap(), "cushion", "2026-12-03")).toBeUndefined();
		expect(settingEditStart(snap(), "cushion", "2026-12-21")).toBeUndefined();
		expect(settingEditStart(snap(), "nonsense", "2026-12-20")).toBeUndefined();
		expect(settingEditStart(snap(), "simplefin_access", "2000-01-01")).toBeUndefined();
	});

	it("changes the value and keeps the day, saying so", () => {
		const result = settingEditCheck(snap(), editInput("cushion", "2026-12-20", "$650"));
		if (!result.ok) throw new Error(JSON.stringify(result));
		expect(result.request).toEqual({
			key: "cushion",
			value: "$650",
			effectiveFrom: "2026-12-20",
			expected: versionOf(snap(), "cushion"),
		});
		expect(result.stored).toBe("65000");
		expect(result.summary).toBe(
			"Cushion will be $650.00 from Sun, Dec 20, 2026. Until then it stays as it is.",
		);
		expect(result.confirm).toBeUndefined();
	});

	it("refuses a bad value in the value field, and a blank in words that point to Turn off", () => {
		expect(
			refusal(settingEditCheck(snap(), editInput("cushion", "2026-12-20", "abc")))["value"],
		).toBeTruthy();
		expect(refusal(settingEditCheck(snap(), editInput("cushion", "2026-12-20", "")))["value"]).toBe(
			"Enter a value. A setting always needs one.",
		);
		expect(refusal(settingEditCheck(snap(), editInput("job_pull_hours", "2026-12-10", " ")))["value"]).toBe(
			"Enter a value. To have none, use Turn off.",
		);
		expect(
			refusal(settingEditCheck(snap(), editInput("admin_phone", "2026-12-15", "12")))["value"],
		).toContain("isn't a phone number");
	});

	it("refuses the value the row already has (a sensitive one is never compared)", () => {
		expect(refusal(settingEditCheck(snap(), editInput("cushion", "2026-12-20", "600")))["value"]).toBe(
			"That is the value this change already has. Change it, or cancel.",
		);
		expect(settingEditCheck(snap(), editInput("admin_phone", "2026-12-15", PHONE)).ok).toBe(true);
	});

	it("lets a turned-off row become a value", () => {
		const result = settingEditCheck(snap(), editInput("backup_hour", "2026-12-10", "4"));
		expect(result.ok && result.stored).toBe("4");
	});

	it("masks the phone in the summary and never repeats it", () => {
		const result = settingEditCheck(snap(), editInput("admin_phone", "2026-12-15", PHONE_NEW));
		if (!result.ok) throw new Error(JSON.stringify(result));
		expect(result.stored).toBe(["555", "010", "0177"].join(""));
		expect(result.summary).toBe(
			"Admin's phone number will be A number ending in 77 from Tue, Dec 15, 2026. Until then it stays as it is.",
		);
		expect(result.summary).not.toContain("0177");
	});

	it("asks the going-live question for a waiting row changed to live, but not for one that stays live", () => {
		const withDryRun = snap([...BASE, raw("reconcile_mode", "2026-12-12", "off")]);
		const asked = settingEditCheck(withDryRun, editInput("reconcile_mode", "2026-12-12", "live", withDryRun));
		expect(asked.ok && asked.confirm?.title).toBe("Turn on live bank writes?");
		// The row on Jan 4 is already live: dry-run before it, so editing something else about it still asks nothing wrong.
		const same = settingEditCheck(snap(), editInput("reconcile_mode", "2027-01-04", "off"));
		expect(same.ok && same.warnings.join(" ")).toContain("stops reading the bank from Mon, Jan 4, 2027");
		// Live before it: no question.
		const liveBefore = snap([
			raw("reconcile_mode", "2026-01-01", "live"),
			raw("reconcile_mode", "2026-12-12", "off"),
		]);
		const quiet = settingEditCheck(liveBefore, editInput("reconcile_mode", "2026-12-12", "live", liveBefore));
		expect(quiet.ok && quiet.confirm).toBeUndefined();
	});

	it("says gone for a row that is in force, today's, past, missing, or for a day with no row", () => {
		for (const day of ["2026-01-01", "2026-12-03", "2026-12-21"]) {
			const result = settingEditCheck(snap(), editInput("cushion", day, "700"));
			expect(result).toEqual({
				ok: false,
				kind: "gone",
				message: day === "2026-01-01" ? SETTING_STARTED_WORDS : SETTING_GONE_WORDS,
			});
		}
	});

	it("a row that starts today is in force, not waiting", () => {
		const startsToday = snap([...BASE, raw("cushion", "2026-12-03", "55000")]);
		const result = settingEditCheck(startsToday, editInput("cushion", "2026-12-03", "700", startsToday));
		expect(result).toMatchObject({ ok: false, kind: "gone", message: SETTING_STARTED_WORDS });
	});

	it("is stale when the key changed since the form, even by another edit of the same row", () => {
		const form = editInput("cushion", "2026-12-20", "700");
		const edited = snap(
			BASE.map((r) =>
				r.key === "cushion" && r.effectiveFrom === "2026-12-20" ? { ...r, value: "99000" } : r,
			),
		);
		expect(settingEditCheck(edited, form)).toEqual({
			ok: false,
			kind: "stale",
			message: SETTING_STALE_WORDS,
		});
	});

	it("refuses an unknown key and the sealed row", () => {
		for (const key of ["nonsense", "simplefin_access"]) {
			expect(settingEditCheck(snap(), editInput(key, "2026-12-20", "1"))).toEqual({
				ok: false,
				kind: "unknown",
				message: SETTING_UNKNOWN_WORDS,
			});
		}
	});
});

describe("removing a row that waits for a later day", () => {
	it("asks in words what goes and what stays", () => {
		const result = remove("cushion", "2026-12-20");
		if (!result.ok) throw new Error(JSON.stringify(result));
		expect(result.request).toEqual({
			key: "cushion",
			effectiveFrom: "2026-12-20",
			expected: versionOf(snap(), "cushion"),
		});
		expect(result.valueText).toBe("$600.00");
		expect(result.label).toBe("Cushion");
		expect(result.summary).toBe(
			"Remove the change to $600.00 on Sun, Dec 20, 2026? Cushion stays as it is now.",
		);
	});

	it("can remove a turn-off row, and masks a waiting phone", () => {
		const gone = remove("backup_hour", "2026-12-10");
		expect(gone.ok && gone.valueText).toBe("Turned off");
		const phone = remove("admin_phone", "2026-12-15");
		expect(phone.ok && phone.valueText).toBe("A number ending in 99");
		expect(JSON.stringify(phone)).not.toContain(PHONE.slice(-6));
	});

	it("refuses a row that is in force, started, today's or missing", () => {
		expect(remove("cushion", "2026-01-01")).toEqual({
			ok: false,
			kind: "gone",
			message: SETTING_STARTED_WORDS,
		});
		expect(remove("cushion", "2026-12-21")).toEqual({ ok: false, kind: "gone", message: SETTING_GONE_WORDS });
		const today = snap([...BASE, raw("cushion", "2026-12-03", "55000")]);
		expect(remove("cushion", "2026-12-03", {}, today)).toEqual({
			ok: false,
			kind: "gone",
			message: SETTING_STARTED_WORDS,
		});
		expect(remove("family_lender_name", "2026-12-20")).toEqual({
			ok: false,
			kind: "gone",
			message: SETTING_GONE_WORDS,
		});
	});

	it("is stale after any other change to the key, and refuses an unknown or sealed key", () => {
		expect(remove("cushion", "2026-12-20", { expected: "2@2026-12-20#00000000" })).toEqual({
			ok: false,
			kind: "stale",
			message: SETTING_STALE_WORDS,
		});
		for (const key of ["nonsense", "simplefin_access"]) {
			expect(remove(key, "2026-12-20", { expected: "x" })).toEqual({
				ok: false,
				kind: "unknown",
				message: SETTING_UNKNOWN_WORDS,
			});
		}
	});

	it("does not need a value check: a waiting row that holds a value the app can't read can still be removed", () => {
		const odd = snap([...BASE, raw("cushion", "2027-03-01", "not cents")]);
		const result = remove("cushion", "2027-03-01", {}, odd);
		expect(result.ok && result.valueText).toContain("Can't be read");
	});
});

describe("the newest row's name for the key is the one used in the words", () => {
	const renamed = snap([
		{ ...raw("cushion", "2026-01-01", "50000"), label: "Old cushion name" },
		{ ...raw("cushion", "2026-12-20", "60000"), label: "Cushion pot" },
		{ ...raw("add_sanity_cap", "2026-01-01", "1000000"), label: "Old limit name" },
		{ ...raw("add_sanity_cap", "2026-12-18", "2000000"), label: "Add it limit" },
		raw("time_zone", "2026-01-01", "America/New_York"),
	]);

	it("in a turn-off, an edit and a remove", () => {
		const turned = off("add_sanity_cap", "2026-12-03", {}, renamed);
		expect(turned.ok && turned.label).toBe("Add it limit");
		expect(turned.ok && turned.summary).toBe("Add it limit is now turned off.");
		const edited = settingEditCheck(renamed, editInput("cushion", "2026-12-20", "700", renamed));
		expect(edited.ok && edited.label).toBe("Cushion pot");
		const removed = remove("cushion", "2026-12-20", {}, renamed);
		expect(removed.ok && removed.label).toBe("Cushion pot");
		expect(removed.ok && removed.summary).toBe(
			"Remove the change to $600.00 on Sun, Dec 20, 2026? Cushion pot stays as it is now.",
		);
	});
});
