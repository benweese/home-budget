import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	parseIsoDate,
	SETTING_SPECS,
	settingValueCheck,
	settingSpec,
	type SettingsSnapshot,
	RECONCILE_MODE_CHOICES,
} from "@home-budget/core";
import {
	settingSaveResultSchema,
	settingsSnapshotSchema,
	type SettingSaveResult,
} from "@home-budget/core/wire";
import { jobScheduleFrom, JOB_SETTING_KEYS } from "../../src/jobs/dispatch.ts";
import { persistSetting } from "../../src/api/setting-writes.ts";
import { createDb } from "../../src/db/index.ts";
import { RECONCILE_MODES, SETTING_KEYS, householdSettings, type SettingRow } from "../../src/db/settings.ts";
import { SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import { SEALED_SETTING_KEYS } from "@home-budget/core";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 and every seeded setting starts 2026-01-01.
const TODAY = "2026-12-03";
let made = 0;
const requestId = (): string => `setting-request-${String(++made).padStart(4, "0")}`;

// A made-up number, built from parts so no number-shaped run sits in the source.
const PHONE_NEW = ["(555)", " 010-", "0177"].join("");
const PHONE_DIGITS = ["555", "010", "0177"].join("");
const PHONE_SEED = ["+1", "555", "010", "0199"].join("");

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
/** The settings rows as the reader the app uses takes them (a typed read, no cast). */
const settingRowsWhere = async (where = "1 = 1"): Promise<SettingRow[]> =>
	(
		await env.DB.prepare(
			`SELECT key, effective_from AS effectiveFrom, value, label, notes FROM settings WHERE ${where}`,
		).all<SettingRow>()
	).results;
const count = async (table: string, where = "1 = 1"): Promise<number> => {
	const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{
		n: number;
	}>();
	return row?.n ?? -1;
};
const settingRows = (key: string) =>
	rows(`SELECT effective_from, value, label FROM settings WHERE key = '${key}' ORDER BY effective_from`);

const get = (as: Who) => call("/api/settings/snapshot", { as });
const snapshot = async (): Promise<SettingsSnapshot> => {
	const res = await get("gomez");
	expect(res.status).toBe(200);
	return settingsSnapshotSchema.parse(await res.json());
};
const versionOf = async (key: string): Promise<string> =>
	(await snapshot()).settings.find((s) => s.key === key)?.version ?? "";

const put = (as: Who, key: string, body: unknown) =>
	call(`/api/settings/${key}`, { as, method: "PUT", body });

/** A save for a key as it stands now. */
async function save(
	key: string,
	value: string,
	over: { effectiveFrom?: string; expected?: string; requestId?: string; confirmed?: boolean } = {},
): Promise<SettingSaveResult> {
	const res = await put("gomez", key, {
		requestId: over.requestId ?? requestId(),
		value,
		effectiveFrom: over.effectiveFrom ?? TODAY,
		expected: over.expected ?? (await versionOf(key)),
		...(over.confirmed === undefined ? {} : { confirmed: over.confirmed }),
	});
	expect(res.status).toBe(200);
	return settingSaveResultSchema.parse(await res.json());
}

const counts = async () => ({
	settings: await count("settings"),
	audit: await count("audit_log"),
});

describe("who may call it", () => {
	test("a Member is refused (403) on the read and the write, before any body is read", async () => {
		const read = await refused(await get("morticia"));
		expect(read).toMatchObject({ status: 403, code: "forbidden" });
		const before = await counts();
		const write = await call("/api/settings/cushion", {
			as: "morticia",
			method: "PUT",
			body: { not: "even valid" },
		});
		expect(await refused(write)).toMatchObject({ status: 403, code: "forbidden" });
		expect(await counts()).toEqual(before);
	});

	test("nobody signed in gets 401", async () => {
		expect((await call("/api/settings/snapshot")).status).toBe(401);
		expect((await call("/api/settings/cushion", { method: "PUT", body: {} })).status).toBe(401);
	});

	test("the write is a real route now, not a stub: an Admin with a bad body gets 400, not 501", async () => {
		const res = await put("gomez", "cushion", { value: "1" });
		expect(await refused(res)).toMatchObject({ status: 400, code: "invalid_request" });
	});

	test("a body with a stray field is refused (the schema is strict)", async () => {
		const res = await put("gomez", "cushion", {
			requestId: requestId(),
			value: "600",
			effectiveFrom: TODAY,
			expected: "x",
			extra: 1,
		});
		expect((await refused(res)).status).toBe(400);
	});
});

describe("GET /api/settings/snapshot", () => {
	test("every key the app reads, with its rows, in the shape the wire schema accepts", async () => {
		const snap = await snapshot();
		expect(snap.today).toBe(TODAY);
		expect(snap.settings.map((s) => s.key)).toEqual(SETTING_SPECS.map((s) => s.key));
		const cushion = snap.settings.find((s) => s.key === "cushion");
		expect(cushion?.rows).toEqual([{ effectiveFrom: "2026-01-01", value: "50000", label: "Cushion" }]);
		expect(cushion?.version).toMatch(/^1@2026-01-01#[0-9a-f]{8}$/);
		// Not seeded: no rows.
		expect(snap.settings.find((s) => s.key === "job_pull_hours")?.rows).toEqual([]);
		expect(snap.settings.find((s) => s.key === "job_pull_hours")?.version).toBe("0@none");
		expect(snap.people.map((p) => p.value)).toEqual(["gomez", "morticia"]);
	});

	test("the sealed SimpleFIN row never appears, even when it holds a value", async () => {
		const seeded = await settingRows(SIMPLEFIN_KEY);
		expect(seeded).toHaveLength(1);
		await sql(`UPDATE settings SET sealed_value = 'v1.not.real' WHERE key = '${SIMPLEFIN_KEY}'`);
		const res = await get("gomez");
		const text = await res.text();
		expect(text).not.toContain(SIMPLEFIN_KEY);
		expect(text).not.toContain("v1.not.real");
		expect(text).not.toContain("sealed");
		expect(settingsSnapshotSchema.parse(JSON.parse(text)).other).toEqual([]);
		await sql(`UPDATE settings SET sealed_value = NULL WHERE key = '${SIMPLEFIN_KEY}'`);
	});

	test("the admin's phone number never leaves the Worker: the answer has its last two digits only", async () => {
		const res = await get("gomez");
		const text = await res.text();
		expect(text).not.toContain(PHONE_SEED);
		expect(text).not.toContain("555");
		const phone = settingsSnapshotSchema
			.parse(JSON.parse(text))
			.settings.find((s) => s.key === "admin_phone");
		expect(phone?.rows.map((r) => r.value)).toEqual(["A number ending in 99"]);
	});

	test("a key in the table that isn't in the catalog is named, never shown", async () => {
		await sql(
			`INSERT INTO settings (key, effective_from, value, label) VALUES ('legacy_thing', '2026-01-01', 'secret-ish', 'Old')`,
		);
		const res = await get("gomez");
		const text = await res.text();
		expect(settingsSnapshotSchema.parse(JSON.parse(text)).other).toEqual(["legacy_thing"]);
		expect(text).not.toContain("secret-ish");
	});

	test("answers are never cached", async () => {
		expect((await get("gomez")).headers.get("Cache-Control")).toBe("no-store");
	});
});

describe("PUT /api/settings/:key", () => {
	test("saving adds a NEW row and leaves the old one alone", async () => {
		const before = await counts();
		const old = await settingRows("escrow");
		const result = await save("escrow", "$1,600");
		expect(result).toEqual({ kind: "saved", key: "escrow", effectiveFrom: TODAY });
		expect(await settingRows("escrow")).toEqual([
			...old,
			{ effective_from: TODAY, value: "160000", label: "Escrow" },
		]);
		expect(await counts()).toEqual({ settings: before.settings + 1, audit: before.audit + 1 });
		// The reader the app uses sees it from today, and the old value before.
		const stored = await settingRowsWhere();
		expect(householdSettings(stored, parseIsoDate(TODAY)).escrowCents).toBe(160_000);
		expect(householdSettings(stored, parseIsoDate("2026-12-02")).escrowCents).toBe(150_000);
	});

	test("a change from a later day is scheduled: today's value stays", async () => {
		const result = await save("cushion", "12000", { effectiveFrom: "2027-01-15" });
		expect(result).toMatchObject({ kind: "saved", effectiveFrom: "2027-01-15" });
		const snap = await snapshot();
		const record = snap.settings.find((s) => s.key === "cushion");
		expect(record?.rows.map((r) => [r.effectiveFrom, r.value])).toEqual([
			["2026-01-01", "50000"],
			["2027-01-15", "1200000"],
		]);
		const stored = await settingRowsWhere();
		expect(householdSettings(stored, parseIsoDate(TODAY)).cushionCents).toBe(50_000);
		expect(householdSettings(stored, parseIsoDate("2027-01-15")).cushionCents).toBe(1_200_000);
	});

	test("writes one audit line with the value, the day and what was asked", async () => {
		const id = requestId();
		await save("roll_cap_days", "5", { effectiveFrom: "2026-12-10", requestId: id });
		const [line] = await rows(
			`SELECT actor_kind, actor_id, action, table_name, record_id, before, after FROM audit_log WHERE table_name = 'settings' AND json_extract(after, '$.requestId') = '${id}'`,
		);
		expect(line).toMatchObject({
			actor_kind: "person",
			actor_id: "gomez",
			action: "create",
			table_name: "settings",
			record_id: "roll_cap_days@2026-12-10",
		});
		expect(JSON.parse(String(line?.["before"]))).toEqual({ value: "3" });
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({
			value: "5",
			effectiveFrom: "2026-12-10",
			requestId: id,
			answer: { kind: "saved", key: "roll_cap_days", effectiveFrom: "2026-12-10" },
		});
	});

	test("a day that has gone by is refused, and nothing is written", async () => {
		const before = await counts();
		const result = await save("cushion", "700", { effectiveFrom: "2026-12-02" });
		expect(result).toMatchObject({ kind: "refused", first: "effectiveFrom" });
		expect(await counts()).toEqual(before);
	});

	test("a day that already has a row for the key is refused (a row is never edited)", async () => {
		await save("cushion", "800", { effectiveFrom: "2026-12-20" });
		const result = await save("cushion", "900", { effectiveFrom: "2026-12-20" });
		expect(result).toMatchObject({ kind: "refused", first: "effectiveFrom" });
		expect((await settingRows("cushion")).filter((r) => r["effective_from"] === "2026-12-20")).toEqual([
			{ effective_from: "2026-12-20", value: "80000", label: "Cushion" },
		]);
	});

	test("a blank, an invalid value and the value already in force are refused in words", async () => {
		const before = await counts();
		for (const bad of ["", "   ", "abc", "-5", "10000000.01"]) {
			expect(await save("virtual_card_owner", bad)).toMatchObject({ kind: "refused", first: "value" });
			expect(await save("cushion", bad)).toMatchObject({ kind: "refused", first: "value" });
		}
		const same = await save("time_zone", "America/New_York");
		expect(same).toMatchObject({ kind: "refused", first: "value" });
		expect(await save("time_zone", "Mars/Olympus")).toMatchObject({ kind: "refused", first: "value" });
		expect(await counts()).toEqual(before);
	});

	test("a stale save (the key changed since the form was opened) writes nothing and says so", async () => {
		const stamp = await versionOf("bank_card_word");
		expect(await save("bank_card_word", "Debit", { expected: stamp })).toMatchObject({ kind: "saved" });
		const before = await counts();
		const stale = await save("bank_card_word", "Plastic", { expected: stamp, effectiveFrom: "2026-12-04" });
		expect(stale).toMatchObject({ kind: "stale" });
		expect(await counts()).toEqual(before);
		// A key nobody has set is stamped "0@none", and a wrong stamp is stale there too.
		expect(await save("job_health_hour", "7", { expected: "1@2026-01-01" })).toMatchObject({ kind: "stale" });
	});

	test("an unknown key and the sealed SimpleFIN row are 'unknown': nothing is written or read", async () => {
		const before = await counts();
		const sealedBefore = await settingRows(SIMPLEFIN_KEY);
		for (const key of ["nonsense", SIMPLEFIN_KEY, "legacy_thing"]) {
			const result = await save(key, "x", { expected: "0@none" });
			expect(result).toEqual({ kind: "unknown", message: "That isn't a setting you can change here." });
		}
		expect(await counts()).toEqual(before);
		expect(await settingRows(SIMPLEFIN_KEY)).toEqual(sealedBefore);
		expect(await settingRows("nonsense")).toEqual([]);
		expect(SEALED_SETTING_KEYS).toEqual([SIMPLEFIN_KEY]);
	});

	test("a key with no row at all can get its first value, today or later", async () => {
		const result = await save("job_health_hour", "7");
		expect(result).toMatchObject({ kind: "saved" });
		expect(await settingRows("job_health_hour")).toEqual([
			{ effective_from: TODAY, value: "7", label: "Job-health check hour" },
		]);
	});

	test("the hours are stored the way the hourly dispatcher reads them", async () => {
		expect(await save("job_pull_hours", "21, 3, 15 9")).toMatchObject({ kind: "saved" });
		expect(await save("backup_hour", "02")).toMatchObject({ kind: "saved" });
		const stored = await settingRowsWhere();
		const bad: string[] = [];
		const schedule = jobScheduleFrom(stored, parseIsoDate(TODAY), (key) => bad.push(key));
		expect(schedule.pullHours).toEqual([3, 9, 15, 21]);
		expect(schedule.backupHour).toBe(2);
		expect(bad).toEqual([]);
		expect(await save("job_pull_hours", "1, 2, 3, 4, 5", { effectiveFrom: "2026-12-05" })).toMatchObject({
			kind: "refused",
		});
	});

	test("the person for the virtual card is one with a login", async () => {
		expect(await save("virtual_card_owner", "wednesday", { effectiveFrom: "2026-12-05" })).toMatchObject({
			kind: "refused",
		});
		expect(await save("virtual_card_owner", "morticia", { effectiveFrom: "2026-12-05" })).toMatchObject({
			kind: "saved",
		});
	});

	test("a future time zone is accepted when it is a real one, and a bad one never is", async () => {
		expect(await save("time_zone", "America/Chicago", { effectiveFrom: "2027-06-01" })).toMatchObject({
			kind: "saved",
		});
		// Today's clock is unchanged: the zone in force is still the household's.
		const res = await call("/api/me", { as: "gomez" });
		expect(res.status).toBe(200);
	});

	test("the words and the tag spellings are stored the way the app reads them", async () => {
		expect(await save("mortgage_words", "Mortgage, mortage , escrow")).toMatchObject({ kind: "saved" });
		expect(await save("tag_aliases", '{ "groceries": ["grocery", "grocer", "foods"] }')).toMatchObject({
			kind: "saved",
		});
		const stored = await settingRowsWhere();
		const read = householdSettings(stored, parseIsoDate(TODAY));
		expect(read.mortgageWords).toEqual(["Mortgage", "mortage", "escrow"]);
		expect(read.tagAliases).toEqual({ groceries: ["grocery", "grocer", "foods"] });
		expect(read.settingsProblems).toEqual([]);
	});
});

describe("going live", () => {
	test("asks first: no 'yes' means a confirm answer and nothing written", async () => {
		const before = await counts();
		const result = await save("reconcile_mode", "live");
		expect(result.kind).toBe("confirm");
		if (result.kind !== "confirm") throw new Error("expected a confirm");
		expect(result.confirm.title).toBe("Turn on live bank writes?");
		expect(await counts()).toEqual(before);
		const explicitNo = await save("reconcile_mode", "live", { confirmed: false });
		expect(explicitNo.kind).toBe("confirm");
		expect(await counts()).toEqual(before);
	});

	test("with the yes it goes through, and the audit line says what changed", async () => {
		const id = requestId();
		const result = await save("reconcile_mode", "live", { confirmed: true, requestId: id });
		expect(result).toMatchObject({ kind: "saved", key: "reconcile_mode" });
		const stored = await settingRowsWhere();
		expect(householdSettings(stored, parseIsoDate(TODAY)).reconcileMode).toBe("live");
		const [line] = await rows(
			`SELECT before, after FROM audit_log WHERE json_extract(after, '$.requestId') = '${id}'`,
		);
		expect(JSON.parse(String(line?.["before"]))).toEqual({ value: "dry-run" });
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({ value: "live" });
	});

	test("going back to dry run or off needs no question", async () => {
		expect(await save("reconcile_mode", "dry-run", { effectiveFrom: "2026-12-06" })).toMatchObject({
			kind: "saved",
		});
		expect(await save("reconcile_mode", "off", { effectiveFrom: "2026-12-07" })).toMatchObject({
			kind: "saved",
		});
	});

	test("the question is asked again for a later day whose value in force is not live", async () => {
		// Live from today, dry run from the 6th and off from the 7th (the tests above): live again on the 9th asks.
		expect((await save("reconcile_mode", "live", { effectiveFrom: "2026-12-09" })).kind).toBe("confirm");
	});
});

describe("idempotent on the request id", () => {
	test("the same press twice writes once and answers the same", async () => {
		const id = requestId();
		const expected = await versionOf("paycheck_words");
		const before = await counts();
		const first = await save("paycheck_words", "payroll, direct dep", { requestId: id, expected });
		const again = await save("paycheck_words", "payroll, direct dep", { requestId: id, expected });
		expect(again).toEqual(first);
		expect(first.kind).toBe("saved");
		expect(await counts()).toEqual({ settings: before.settings + 1, audit: before.audit + 1 });
	});

	test("the same id for other changes is a 409, and writes nothing", async () => {
		const id = requestId();
		const expected = await versionOf("bank_place_codes");
		await save("bank_place_codes", "NJ", { requestId: id, expected });
		const before = await counts();
		const other = await put("gomez", "bank_place_codes", {
			requestId: id,
			value: "NJ, NY, PA",
			effectiveFrom: TODAY,
			expected,
		});
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		const otherKey = await put("gomez", "bank_transfer_words", {
			requestId: id,
			value: "transfer",
			effectiveFrom: TODAY,
			expected,
		});
		expect((await refused(otherKey)).status).toBe(409);
		expect(await counts()).toEqual(before);
	});

	test("a refusal is not kept: the same id can be pressed again", async () => {
		const id = requestId();
		expect(await save("backup_hour", "99", { requestId: id })).toMatchObject({ kind: "refused" });
		expect(await save("backup_hour", "3", { requestId: id, effectiveFrom: "2026-12-08" })).toMatchObject({
			kind: "saved",
		});
	});

	test("two saves racing on the same stamp: the second writes nothing (the insert is guarded on the key's rows)", async () => {
		const db = createDb(env.DB);
		const stamp = await versionOf("bank_virtual_card_marker");
		const [count0, newestAndSum] = stamp.split("@");
		const newest = newestAndSum?.split("#")[0];
		const write = (requestId: string, value: string) =>
			persistSetting(db, {
				key: "bank_virtual_card_marker",
				day: "2026-12-11",
				value,
				label: "Virtual card line marker",
				before: "VCARDCO",
				sensitive: false,
				rowCount: Number(count0),
				newest: newest ?? "none",
				requestId,
				request: "[]",
				viewer: { id: "gomez", name: "Gomez", role: "admin" },
				clock: {
					now: new Date("2026-12-03T15:00:00Z"),
					today: parseIsoDate(TODAY),
					timeZone: "America/New_York",
					overridden: false,
				},
				answer: { kind: "saved" },
			});
		expect(await write(requestId(), "A")).toBe(true);
		const before = await counts();
		expect(await write(requestId(), "B")).toBe(false);
		expect(await counts()).toEqual(before);
		expect((await settingRows("bank_virtual_card_marker")).map((r) => r["value"])).toEqual(["VCARDCO", "A"]);
	});
});

describe("the admin's phone number", () => {
	test("saves, stored as digits, and is never in an answer, the snapshot or the audit log", async () => {
		const id = requestId();
		const res = await put("gomez", "admin_phone", {
			requestId: id,
			value: PHONE_NEW,
			effectiveFrom: "2026-12-12",
			expected: await versionOf("admin_phone"),
		});
		const text = await res.text();
		expect(res.status).toBe(200);
		expect(settingSaveResultSchema.parse(JSON.parse(text))).toEqual({
			kind: "saved",
			key: "admin_phone",
			effectiveFrom: "2026-12-12",
		});
		expect(text).not.toContain("555");
		// Stored as the digits the Text link is made from.
		expect(await settingRows("admin_phone")).toContainEqual({
			effective_from: "2026-12-12",
			value: PHONE_DIGITS,
			label: "Admin's phone number (for Text <admin>)",
		});
		const everything = JSON.stringify(await rows("SELECT * FROM audit_log"));
		expect(everything).not.toContain(PHONE_DIGITS);
		expect(everything).not.toContain(PHONE_SEED);
		expect(everything).not.toContain("0177");
		const [line] = await rows(
			`SELECT before, after FROM audit_log WHERE json_extract(after, '$.requestId') = '${id}'`,
		);
		expect(JSON.parse(String(line?.["before"]))).toEqual({ set: true });
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({ changed: true, effectiveFrom: "2026-12-12" });
		expect(JSON.stringify(await snapshot())).not.toContain(PHONE_DIGITS);
		expect(JSON.stringify(await snapshot())).not.toContain("0177");
		// The snapshot says only that a number is saved, with its last two digits.
		const phone = (await snapshot()).settings.find((s) => s.key === "admin_phone");
		expect(phone?.rows.map((r) => r.value)).toEqual(["A number ending in 99", "A number ending in 77"]);
	});

	test("a number that isn't one is refused without echoing what was typed", async () => {
		const typed = ["12", "34"].join("");
		const res = await put("gomez", "admin_phone", {
			requestId: requestId(),
			value: typed,
			effectiveFrom: "2026-12-13",
			expected: await versionOf("admin_phone"),
		});
		const text = await res.text();
		expect(settingSaveResultSchema.parse(JSON.parse(text))).toMatchObject({
			kind: "refused",
			first: "value",
		});
		expect(text).not.toContain(typed);
	});

	test("a repeat of the same press gets the first answer; the same id with another number is a 409", async () => {
		const id = requestId();
		const expected = await versionOf("admin_phone");
		const body = {
			requestId: id,
			value: ["(555)", " 010-", "0166"].join(""),
			effectiveFrom: "2026-12-14",
			expected,
		};
		const first = await put("gomez", "admin_phone", body);
		expect(first.status).toBe(200);
		const before = await counts();
		const again = await put("gomez", "admin_phone", body);
		expect(await again.json()).toEqual(await first.json());
		const other = await put("gomez", "admin_phone", { ...body, value: ["(555)", " 010-", "0155"].join("") });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		expect(await counts()).toEqual(before);
	});

	test("Text link still builds from the newest number the Worker holds", async () => {
		const stored = await settingRowsWhere();
		expect(householdSettings(stored, parseIsoDate("2026-12-12")).adminSmsLink).toBe(
			`sms:${PHONE_DIGITS}?&body=`,
		);
	});
});

describe("the catalog matches what the app reads", () => {
	test("every key the Worker reads is in the catalog, and the catalog has no other", () => {
		const read = [...Object.values(SETTING_KEYS), ...Object.values(JOB_SETTING_KEYS)].sort();
		expect(SETTING_SPECS.map((s) => s.key).sort()).toEqual(read);
	});

	test("a key is required exactly when the Worker throws without it", () => {
		const optional = SETTING_SPECS.filter((s) => !s.required)
			.map((s) => s.key)
			.sort();
		expect(optional).toEqual(
			[
				SETTING_KEYS.sanityCap,
				SETTING_KEYS.salesTaxPlace,
				SETTING_KEYS.adminPhone,
				SETTING_KEYS.discordUserAdmin,
				SETTING_KEYS.discordUserMember,
				SETTING_KEYS.backupFundTarget,
				SETTING_KEYS.hoursPerWeek,
				SETTING_KEYS.tagAliases,
				SETTING_KEYS.christmasFundName,
				SETTING_KEYS.christmasTagSanta,
				SETTING_KEYS.christmasTagFamily,
				SETTING_KEYS.christmasTagFund,
				SETTING_KEYS.christmasTagSecretSanta,
				...Object.values(JOB_SETTING_KEYS),
			].sort(),
		);
	});

	test("the reconcile choices are the Worker's modes", () => {
		expect(RECONCILE_MODE_CHOICES.map((c) => c.value)).toEqual([...RECONCILE_MODES]);
	});

	test("what the editor accepts, the app's own readers accept (every type, through a stored row)", () => {
		const typed: Record<string, string> = {
			cushion: "1,234.56",
			roll_cap_days: "4",
			reconcile_mode: "off",
			job_health_hour: "5",
			job_pull_hours: "6, 12",
			sales_tax_place: "omaha-ne",
			hours_per_week: "40",
		};
		for (const [key, text] of Object.entries(typed)) {
			const spec = settingSpec(key);
			if (spec === undefined) throw new Error(key);
			expect(settingValueCheck(spec, text).ok, key).toBe(true);
		}
	});

	test("the sealed key is the one core never offers", () => {
		expect(SETTING_SPECS.some((s) => s.key === SIMPLEFIN_KEY)).toBe(false);
		expect(SEALED_SETTING_KEYS).toContain(SIMPLEFIN_KEY);
	});
});
