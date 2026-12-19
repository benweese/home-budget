import { env } from "cloudflare:workers";
import { describe, expect, test, vi } from "vitest";
import {
	parseIsoDate,
	SETTING_STALE_WORDS,
	SETTING_STARTED_WORDS,
	type SettingsSnapshot,
} from "@home-budget/core";
import {
	settingEditResultSchema,
	settingRemoveResultSchema,
	settingSaveResultSchema,
	settingsSnapshotSchema,
	yearReviewViewSchema,
	type SettingEditResult,
	type SettingRemoveResult,
	type SettingSaveResult,
} from "@home-budget/core/wire";
import { editSetting, removeSetting } from "../../src/api/setting-actions.ts";
import { persistSettingEdit, persistSettingRemove, rowsText } from "../../src/api/setting-writes.ts";
import { createDb } from "../../src/db/index.ts";
import { householdSettings, type SettingRow } from "../../src/db/settings.ts";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 and every seeded setting starts 2026-01-01.
const TODAY = "2026-12-03";
const LATER = "2026-12-20";
let made = 0;
const requestId = (): string => `setting-action-${String(++made).padStart(4, "0")}`;

// Made-up numbers, built from parts so no number-shaped run sits in the source.
const PHONE_SEED = ["+1", "555", "010", "0199"].join("");
const PHONE_A = ["(555)", " 010-", "0177"].join("");
const PHONE_B = ["(555)", " 010-", "0166"].join("");

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
/** The settings rows as the reader the app uses takes them (a typed read, no cast). */
const settingRowsWhere = async (where = "1 = 1"): Promise<SettingRow[]> =>
	(
		await env.DB.prepare(
			`SELECT key, effective_from AS effectiveFrom, value, label, notes FROM settings WHERE ${where}`,
		).all<SettingRow>()
	).results;
const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;
const settingRows = (key: string) =>
	rows(`SELECT effective_from, value FROM settings WHERE key = '${key}' ORDER BY effective_from`);
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
const counts = async () => ({ settings: await count("settings"), audit: await count("audit_log") });
const auditFor = async (id: string) =>
	rows(
		`SELECT action, record_id, before, after FROM audit_log WHERE json_extract(after, '$.requestId') = '${id}'`,
	);

const snapshot = async (): Promise<SettingsSnapshot> => {
	const res = await call("/api/settings/snapshot", { as: "gomez" });
	expect(res.status).toBe(200);
	return settingsSnapshotSchema.parse(await res.json());
};
const versionOf = async (key: string): Promise<string> =>
	(await snapshot()).settings.find((s) => s.key === key)?.version ?? "";

const put = (as: Who, path: string, body: unknown) =>
	call(`/api/settings/${path}`, { as, method: "PUT", body });
const post = (as: Who, path: string, body: unknown) =>
	call(`/api/settings/${path}`, { as, method: "POST", body });

async function save(key: string, value: string, day: string): Promise<SettingSaveResult> {
	const res = await put("gomez", key, {
		requestId: requestId(),
		value,
		effectiveFrom: day,
		expected: await versionOf(key),
	});
	expect(res.status).toBe(200);
	return settingSaveResultSchema.parse(await res.json());
}

async function turnOff(
	key: string,
	day: string,
	over: { expected?: string; requestId?: string } = {},
): Promise<SettingSaveResult> {
	const res = await post("gomez", `${key}/off`, {
		requestId: over.requestId ?? requestId(),
		effectiveFrom: day,
		expected: over.expected ?? (await versionOf(key)),
	});
	expect(res.status).toBe(200);
	return settingSaveResultSchema.parse(await res.json());
}

async function edit(
	key: string,
	day: string,
	value: string,
	over: { expected?: string; requestId?: string; confirmed?: boolean } = {},
): Promise<SettingEditResult> {
	const res = await put("gomez", `${key}/${day}`, {
		requestId: over.requestId ?? requestId(),
		value,
		expected: over.expected ?? (await versionOf(key)),
		...(over.confirmed === undefined ? {} : { confirmed: over.confirmed }),
	});
	expect(res.status).toBe(200);
	return settingEditResultSchema.parse(await res.json());
}

async function remove(
	key: string,
	day: string,
	over: { expected?: string; requestId?: string } = {},
): Promise<SettingRemoveResult> {
	const res = await post("gomez", `${key}/${day}/remove`, {
		requestId: over.requestId ?? requestId(),
		expected: over.expected ?? (await versionOf(key)),
	});
	expect(res.status).toBe(200);
	return settingRemoveResultSchema.parse(await res.json());
}

describe("who may call them", () => {
	const routes: [string, string, string][] = [
		["turn off", "cushion/off", "POST"],
		["edit", `cushion/${LATER}`, "PUT"],
		["remove", `cushion/${LATER}/remove`, "POST"],
	];

	test.each(routes)(
		"%s: a Member is refused (403) before any body is read, and nobody gets 401",
		async (_n, path, method) => {
			const before = await counts();
			const member = await call(`/api/settings/${path}`, { as: "morticia", method, body: { not: "valid" } });
			expect(await refused(member)).toMatchObject({ status: 403, code: "forbidden" });
			const nobody = await call(`/api/settings/${path}`, { method, body: {} });
			expect(nobody.status).toBe(401);
			expect(await counts()).toEqual(before);
		},
	);

	test.each(routes)(
		"%s: a real route (a bad body is 400, not 501) and strict (a stray field is 400)",
		async (_n, path, method) => {
			const bad = await call(`/api/settings/${path}`, { as: "gomez", method, body: { value: "1" } });
			expect(await refused(bad)).toMatchObject({ status: 400, code: "invalid_request" });
			const stray = await call(`/api/settings/${path}`, {
				as: "gomez",
				method,
				body: { requestId: requestId(), effectiveFrom: LATER, value: "1", expected: "x", extra: 1 },
			});
			expect((await refused(stray)).status).toBe(400);
		},
	);

	test("a day that isn't a date is 400", async () => {
		const res = await put("gomez", "cushion/not-a-day", {
			requestId: requestId(),
			value: "1",
			expected: "x",
		});
		expect((await refused(res)).status).toBe(400);
	});
});

describe("turning an optional key off", () => {
	test("from today: a blank row is added, the old one stays, the readers read none, one audit line", async () => {
		const id = requestId();
		const before = await counts();
		expect(await turnOff("add_sanity_cap", TODAY, { requestId: id })).toEqual({
			kind: "saved",
			key: "add_sanity_cap",
			effectiveFrom: TODAY,
		});
		const stored = await settingRows("add_sanity_cap");
		expect(stored.at(-1)).toEqual({ effective_from: TODAY, value: "" });
		expect(stored).toHaveLength(2);
		expect(await counts()).toEqual({ settings: before.settings + 1, audit: before.audit + 1 });
		const [line] = await auditFor(id);
		expect(line).toMatchObject({ action: "create", record_id: `add_sanity_cap@${TODAY}` });
		const all = await settingRowsWhere("key != 'simplefin_access'");
		expect(householdSettings(all, parseIsoDate(TODAY))).not.toHaveProperty("sanityCapCents");
		const row = (await snapshot()).settings.find((s) => s.key === "add_sanity_cap");
		expect(row?.rows.at(-1)).toMatchObject({ effectiveFrom: TODAY, value: "" });
	});

	test("the same press twice answers the same and writes once; the same id for another change is a 409", async () => {
		const id = requestId();
		const expected = await versionOf("backup_fund_target");
		const first = await turnOff("backup_fund_target", LATER, { requestId: id, expected });
		expect(first.kind).toBe("saved");
		const before = await counts();
		expect(await turnOff("backup_fund_target", LATER, { requestId: id, expected })).toEqual(first);
		expect(await counts()).toEqual(before);
		const other = await post("gomez", "backup_fund_target/off", {
			requestId: id,
			effectiveFrom: "2026-12-21",
			expected,
		});
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		expect(await counts()).toEqual(before);
	});

	test("a required key, a key already off from that day, a past day and no value at all are refused on the day", async () => {
		const before = await counts();
		for (const [key, day, words] of [
			["cushion", TODAY, "can't be turned off"],
			["add_sanity_cap", "2026-12-10", "already turned off"],
			["job_health_hour", TODAY, "nothing to turn off"],
			["admin_phone", "2026-12-02", "Pick today or a later day"],
		] as const) {
			const answer = await turnOff(key, day);
			expect(answer).toMatchObject({ kind: "refused", first: "effectiveFrom" });
			expect(JSON.stringify(answer)).toContain(words);
		}
		expect(await counts()).toEqual(before);
	});

	test("a stale stamp and an unknown key (the sealed row too) say so and write nothing", async () => {
		const before = await counts();
		expect(await turnOff("admin_phone", TODAY, { expected: "1@2026-01-01#00000000" })).toEqual({
			kind: "stale",
			message: SETTING_STALE_WORDS,
		});
		expect(await turnOff("nonsense", TODAY, { expected: "x" })).toMatchObject({ kind: "unknown" });
		expect(await turnOff("simplefin_access", TODAY, { expected: "x" })).toMatchObject({ kind: "unknown" });
		expect(await counts()).toEqual(before);
	});

	test("the admin's phone number: off from a day says only that it changed, never the digits", async () => {
		const id = requestId();
		expect((await turnOff("admin_phone", "2026-12-15", { requestId: id })).kind).toBe("saved");
		const [line] = await auditFor(id);
		expect(JSON.parse(String(line?.["before"]))).toEqual({ set: true });
		expect(JSON.stringify(await rows("SELECT * FROM audit_log"))).not.toContain(PHONE_SEED.slice(-6));
		const phone = (await snapshot()).settings.find((s) => s.key === "admin_phone");
		expect(phone?.rows.map((r) => r.value)).toEqual(["A number ending in 99", ""]);
		expect(JSON.stringify(phone)).not.toContain("0199");
	});

	test("a turned-off backup fund target leaves the dashboard and the forecast working", async () => {
		expect((await turnOff("backup_fund_target", "2026-12-04")).kind).toBe("saved");
		for (const path of ["/api/snapshot/dashboard", "/api/forecast", "/api/snapshot/partner"]) {
			const res = await call(path, { as: "gomez" });
			expect(res.status, path).toBe(200);
		}
	});
});

describe("editing a change that waits for a later day", () => {
	test("changes only its value; the key, the day and the other rows stay; one audit line", async () => {
		expect(await save("escrow", "$1,700", LATER)).toMatchObject({ kind: "saved" });
		const id = requestId();
		const before = await counts();
		expect(await edit("escrow", LATER, "$1,750", { requestId: id })).toEqual({
			kind: "saved",
			key: "escrow",
			effectiveFrom: LATER,
		});
		const stored = await settingRows("escrow");
		expect(stored.map((r) => r["effective_from"])).toEqual(["2026-01-01", LATER]);
		expect(stored.at(-1)?.["value"]).toBe("175000");
		expect(stored.at(0)?.["value"]).not.toBe("175000");
		expect(await counts()).toEqual({ settings: before.settings, audit: before.audit + 1 });
		const [line] = await auditFor(id);
		expect(line).toMatchObject({ action: "update", record_id: `escrow@${LATER}` });
		expect(JSON.parse(String(line?.["before"]))).toEqual({ value: "170000" });
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({ value: "175000", effectiveFrom: LATER });
		// Today's value is untouched.
		const page = (await snapshot()).settings.find((s) => s.key === "escrow");
		expect(page?.rows.at(0)?.value).not.toBe("175000");
	});

	test("the old stamp is stale after an edit (an edit moves neither the count nor the newest day)", async () => {
		const stamp = await versionOf("escrow");
		expect((await edit("escrow", LATER, "$1,800")).kind).toBe("saved");
		const before = await counts();
		expect(await edit("escrow", LATER, "$1,900", { expected: stamp })).toEqual({
			kind: "stale",
			message: SETTING_STALE_WORDS,
		});
		expect(await counts()).toEqual(before);
		expect((await settingRows("escrow")).at(-1)?.["value"]).toBe("180000");
	});

	test("a row in force, one that starts today, and a day with no row are 'gone' and nothing is written", async () => {
		await save("backup_fund_target", "$100", TODAY);
		const before = await counts();
		const started = await edit("backup_fund_target", TODAY, "$200");
		expect(started).toEqual({ kind: "gone", message: SETTING_STARTED_WORDS });
		expect(await edit("backup_fund_target", "2026-01-01", "$200")).toMatchObject({ kind: "gone" });
		expect(await edit("backup_fund_target", "2027-01-01", "$200")).toMatchObject({ kind: "gone" });
		expect(await counts()).toEqual(before);
	});

	test("a bad value or the same value is refused on the value; an unknown key and the sealed row are 'unknown'", async () => {
		await save("roll_cap_days", "5", LATER);
		const before = await counts();
		expect(await edit("roll_cap_days", LATER, "40")).toMatchObject({ kind: "refused", first: "value" });
		expect(await edit("roll_cap_days", LATER, "")).toMatchObject({ kind: "refused", first: "value" });
		expect(await edit("roll_cap_days", LATER, "5")).toMatchObject({ kind: "refused", first: "value" });
		expect(await edit("nonsense", LATER, "5", { expected: "x" })).toMatchObject({ kind: "unknown" });
		expect(await edit("simplefin_access", LATER, "5", { expected: "x" })).toMatchObject({ kind: "unknown" });
		expect(await counts()).toEqual(before);
	});

	test("a repeat gets the first answer and writes once; the same id with another value is a 409", async () => {
		const id = requestId();
		const expected = await versionOf("roll_cap_days");
		const first = await edit("roll_cap_days", LATER, "6", { requestId: id, expected });
		const before = await counts();
		expect(await edit("roll_cap_days", LATER, "6", { requestId: id, expected })).toEqual(first);
		expect(await counts()).toEqual(before);
		const other = await put("gomez", `roll_cap_days/${LATER}`, { requestId: id, value: "7", expected });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		expect((await settingRows("roll_cap_days")).at(-1)?.["value"]).toBe("6");
	});

	test("going live is asked first on an edit too, and the server holds to it", async () => {
		await save("reconcile_mode", "off", "2026-12-18");
		const before = await counts();
		const asked = await edit("reconcile_mode", "2026-12-18", "live");
		expect(asked.kind).toBe("confirm");
		expect(await counts()).toEqual(before);
		expect((await edit("reconcile_mode", "2026-12-18", "live", { confirmed: true })).kind).toBe("saved");
		expect((await settingRows("reconcile_mode")).at(-1)?.["value"]).toBe("live");
	});

	test("the admin's phone number: an edit never puts digits in an answer or the audit log; a repeat is checked against the row", async () => {
		await save("admin_phone", PHONE_A, "2026-12-22");
		const id = requestId();
		const expected = await versionOf("admin_phone");
		const res = await put("gomez", "admin_phone/2026-12-22", { requestId: id, value: PHONE_B, expected });
		const text = await res.text();
		expect(settingEditResultSchema.parse(JSON.parse(text)).kind).toBe("saved");
		expect(text).not.toContain("0166");
		const [line] = await auditFor(id);
		expect(JSON.parse(String(line?.["before"]))).toEqual({ set: true });
		const everything = JSON.stringify(await rows("SELECT * FROM audit_log"));
		for (const digits of ["0166", "0177", "0199"]) expect(everything).not.toContain(digits);
		expect((await settingRows("admin_phone")).at(-1)?.["value"]).toBe(["555", "010", "0166"].join(""));
		// A repeat with the same number: the first answer; with another number: a 409.
		const again = await put("gomez", "admin_phone/2026-12-22", { requestId: id, value: PHONE_B, expected });
		expect(settingEditResultSchema.parse(await again.json()).kind).toBe("saved");
		const other = await put("gomez", "admin_phone/2026-12-22", { requestId: id, value: PHONE_A, expected });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
	});
});

describe("removing a change that waits for a later day", () => {
	test("the row goes, its content is kept in the audit log, and the day is free again", async () => {
		await save("bank_virtual_card_marker", "ZZ", "2026-12-24");
		const id = requestId();
		const before = await counts();
		expect(await remove("bank_virtual_card_marker", "2026-12-24", { requestId: id })).toEqual({
			kind: "removed",
			key: "bank_virtual_card_marker",
			effectiveFrom: "2026-12-24",
		});
		expect((await settingRows("bank_virtual_card_marker")).map((r) => r["effective_from"])).toEqual([
			"2026-01-01",
		]);
		expect(await counts()).toEqual({ settings: before.settings - 1, audit: before.audit + 1 });
		const [line] = await auditFor(id);
		expect(line).toMatchObject({ action: "archive", record_id: "bank_virtual_card_marker@2026-12-24" });
		expect(JSON.parse(String(line?.["before"]))).toMatchObject({
			key: "bank_virtual_card_marker",
			effectiveFrom: "2026-12-24",
			value: "ZZ",
		});
		// The day is free again.
		expect(await save("bank_virtual_card_marker", "YY", "2026-12-24")).toMatchObject({ kind: "saved" });
	});

	test("a repeat answers the same and removes nothing more; the same id for another day is a 409", async () => {
		await save("bank_card_word", "Zed", "2026-12-26");
		await save("bank_card_word", "Zee", "2026-12-27");
		const id = requestId();
		const expected = await versionOf("bank_card_word");
		const first = await remove("bank_card_word", "2026-12-26", { requestId: id, expected });
		const before = await counts();
		expect(await remove("bank_card_word", "2026-12-26", { requestId: id, expected })).toEqual(first);
		expect(await counts()).toEqual(before);
		const other = await post("gomez", "bank_card_word/2026-12-27/remove", { requestId: id, expected });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		expect((await settingRows("bank_card_word")).map((r) => r["effective_from"])).toEqual([
			"2026-01-01",
			"2026-12-27",
		]);
	});

	test("a stale stamp, a row in force, a row that starts today, a missing day and an unknown key write nothing", async () => {
		await save("bank_place_codes", '["ZZ"]', LATER);
		const stale = await versionOf("bank_place_codes");
		await save("bank_place_codes", '["ZZ","YY"]', "2026-12-21");
		await save("bank_debit_leads", '["Zed"]', TODAY);
		const before = await counts();
		expect(await remove("bank_place_codes", LATER, { expected: stale })).toEqual({
			kind: "stale",
			message: SETTING_STALE_WORDS,
		});
		expect(await remove("bank_debit_leads", TODAY)).toEqual({ kind: "gone", message: SETTING_STARTED_WORDS });
		expect(await remove("bank_debit_leads", "2026-01-01")).toMatchObject({ kind: "gone" });
		expect(await remove("bank_debit_leads", "2027-02-02")).toMatchObject({ kind: "gone" });
		expect(await remove("nonsense", LATER, { expected: "x" })).toMatchObject({ kind: "unknown" });
		expect(await remove("simplefin_access", "2026-12-25", { expected: "x" })).toMatchObject({
			kind: "unknown",
		});
		expect(await counts()).toEqual(before);
	});

	test("the admin's phone number: its audit line says only that a number was set", async () => {
		await save("admin_phone", PHONE_A, "2026-12-28");
		const id = requestId();
		expect((await remove("admin_phone", "2026-12-28", { requestId: id })).kind).toBe("removed");
		const [line] = await auditFor(id);
		expect(JSON.parse(String(line?.["before"]))).toEqual({
			key: "admin_phone",
			effectiveFrom: "2026-12-28",
			set: true,
		});
		expect(JSON.stringify(await rows("SELECT * FROM audit_log"))).not.toContain("0177");
	});

	test("a turned-off row waiting for a later day can be removed too: the key carries on as it was", async () => {
		expect(await save("job_pull_hours", "3, 9", "2026-12-12")).toMatchObject({ kind: "saved" });
		expect((await turnOff("job_pull_hours", "2026-12-29")).kind).toBe("saved");
		expect((await remove("job_pull_hours", "2026-12-29")).kind).toBe("removed");
		const page = (await snapshot()).settings.find((s) => s.key === "job_pull_hours");
		expect(page?.rows.map((r) => r.effectiveFrom)).toEqual(["2026-12-12"]);
	});
});

describe("the database holds the line (migration 0009)", () => {
	const del = (where: string) => env.DB.prepare(`DELETE FROM settings WHERE ${where}`).run();
	const archiveLine = (recordId: string) =>
		env.DB.prepare(
			`INSERT INTO audit_log (at, actor_kind, action, table_name, record_id) VALUES ('2026-12-03T15:00:00.000Z', 'system', 'archive', 'settings', ?)`,
		)
			.bind(recordId)
			.run();

	test("a plain DELETE, and one with an archive line that isn't the newest, are still refused", async () => {
		await save("bank_transfer_words", '["ZZ"]', "2026-12-30");
		await expect(del("key = 'bank_transfer_words' AND effective_from = '2026-12-30'")).rejects.toThrow(
			/archived, never deleted/,
		);
		await archiveLine("bank_transfer_words@2026-12-30");
		await archiveLine("something@else");
		await expect(del("key = 'bank_transfer_words' AND effective_from = '2026-12-30'")).rejects.toThrow(
			/archived, never deleted/,
		);
		expect(await settingRows("bank_transfer_words")).toHaveLength(2);
	});

	test("only the newest archive line for THAT row opens it, once", async () => {
		await archiveLine("bank_transfer_words@2026-12-30");
		await del("key = 'bank_transfer_words' AND effective_from = '2026-12-30'");
		expect(await settingRows("bank_transfer_words")).toHaveLength(1);
	});

	test("the sealed SimpleFIN row can never be deleted, archive line or not", async () => {
		await archiveLine("simplefin_access@2000-01-01");
		await expect(del("key = 'simplefin_access'")).rejects.toThrow(/archived, never deleted/);
		expect(await settingRows("simplefin_access")).toHaveLength(1);
	});
});

describe("the old list at GET /api/settings", () => {
	test("masks the admin's phone number, leaves a blank (turned off) row blank, and the shape is unchanged", async () => {
		const res = await call("/api/settings", { as: "gomez" });
		const text = await res.text();
		expect(res.status).toBe(200);
		expect(text).not.toContain("0199");
		expect(text).not.toContain(PHONE_SEED);
		const body = JSON.parse(text) as {
			today: string;
			settings: {
				key: string;
				current: { value: string; effectiveFrom: string } | null;
				history: { value: string; effectiveFrom: string; label: string }[];
			}[];
		};
		expect(body.today).toBe(TODAY);
		const phone = body.settings.find((s) => s.key === "admin_phone");
		expect(phone?.current).toEqual({ value: "A number ending in 99", effectiveFrom: "2026-01-01" });
		expect(phone?.history.map((h) => h.value)).toEqual([
			"A number ending in 99",
			"",
			"A number ending in 66",
		]);
		const cap = body.settings.find((s) => s.key === "add_sanity_cap");
		expect(cap?.current).toEqual({ value: "", effectiveFrom: TODAY });
		// Everything else is as stored.
		expect(body.settings.find((s) => s.key === "cushion")?.current?.value).toBe("50000");
		expect(body.settings.some((s) => s.key === "simplefin_access")).toBe(false);
	});

	test("a Member still gets 403", async () => {
		expect((await refused(await call("/api/settings", { as: "morticia" }))).status).toBe(403);
	});
});

describe("the writes guard themselves (a race the check could not see)", () => {
	const write = async (day: string, over: { stamp?: string; today?: string; requestId?: string } = {}) => {
		const stored = await settingRows("mortgage_words");
		const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
		return {
			key: "mortgage_words",
			day,
			label: "Mortgage words",
			before: textOf(stored.find((r) => r["effective_from"] === day)?.["value"]),
			sensitive: false,
			stamp:
				over.stamp ??
				rowsText(
					stored.map((r) => ({ effectiveFrom: String(r["effective_from"]), value: String(r["value"]) })),
				),
			today: over.today ?? TODAY,
			requestId: over.requestId ?? requestId(),
			request: "guard",
			viewer,
			clock: {
				now: new Date(`${TODAY}T15:00:00Z`),
				today: parseIsoDate(TODAY),
				timeZone: "America/New_York",
				overridden: true,
			},
			answer: { kind: "saved" },
		};
	};

	test("a key that changed since the check, or a row that has started, is not edited or removed", async () => {
		const db = createDb(env.DB);
		expect((await save("mortgage_words", "a", "2026-12-29")).kind).toBe("saved");
		const before = await counts();
		const stale = await write("2026-12-29", { stamp: "2026-01-01=[]" });
		expect(await persistSettingEdit(db, { ...stale, value: '["b"]' })).toBe(false);
		expect(await persistSettingRemove(db, stale)).toBe(false);
		// Today has reached the row's day: it is history now.
		const started = await write("2026-12-29", { today: "2026-12-29" });
		expect(await persistSettingEdit(db, { ...started, value: '["b"]' })).toBe(false);
		expect(await persistSettingRemove(db, started)).toBe(false);
		expect(await counts()).toEqual(before);
		expect((await settingRows("mortgage_words")).at(-1)?.["value"]).toBe('["a"]');
		// The same write with what the check saw goes through, once (the request id is used up by then).
		const good = await write("2026-12-29");
		expect(await persistSettingEdit(db, { ...good, value: '["b"]' })).toBe(true);
		expect(await persistSettingEdit(db, { ...good, value: '["c"]' })).toBe(false);
		expect((await settingRows("mortgage_words")).at(-1)?.["value"]).toBe('["b"]');
		const removal = await write("2026-12-29");
		expect(await persistSettingRemove(db, removal)).toBe(true);
		expect(await persistSettingRemove(db, removal)).toBe(false);
		expect((await settingRows("mortgage_words")).map((r) => r["effective_from"])).toEqual(["2026-01-01"]);
	});

	/** The database, except that `before` runs once just before the next batch is sent: another admin's write landing in the gap. */
	const raced = (before: () => Promise<unknown>) => {
		const db = createDb(env.DB);
		const send = db.batch.bind(db);
		vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
			await before();
			return send(statements);
		});
		return {
			db,
			viewer: { id: "gomez", name: "Gomez", role: "admin" } as const,
			clock: {
				now: new Date(`${TODAY}T15:00:00Z`),
				today: parseIsoDate(TODAY),
				timeZone: "America/New_York",
				overridden: true,
			},
		};
	};

	test("a Remove that loses a race (the key changed after the check) answers stale, not an error, and writes nothing", async () => {
		expect((await save("escrow", "170000", "2026-12-26")).kind).toBe("saved");
		const expected = await versionOf("escrow");
		const before = await counts();
		const answer = await removeSetting(
			// Another admin adds a later change to the key between the check and the write.
			raced(() =>
				env.DB.prepare(
					"INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('escrow', '2026-12-28', '180000', 'Escrow', '')",
				).run(),
			),
			"escrow",
			parseIsoDate("2026-12-26"),
			{ requestId: requestId(), expected },
		);
		expect(answer).toEqual({ kind: "stale", message: SETTING_STALE_WORDS });
		// Only the racing row was added: the row asked about is still there, and no audit line was written for the Remove.
		expect(await counts()).toEqual({ settings: before.settings + 1, audit: before.audit });
		expect((await settingRows("escrow")).map((r) => r["effective_from"])).toContain("2026-12-26");
	});

	test("an Edit that loses the same race answers stale too", async () => {
		expect((await save("cushion", "60000", "2026-12-27")).kind).toBe("saved");
		const expected = await versionOf("cushion");
		const before = await counts();
		const answer = await editSetting(
			raced(() =>
				env.DB.prepare(
					"UPDATE settings SET value = '65000' WHERE key = 'cushion' AND effective_from = '2026-12-27'",
				).run(),
			),
			"cushion",
			parseIsoDate("2026-12-27"),
			{ requestId: requestId(), value: "70000", expected },
		);
		expect(answer).toEqual({ kind: "stale", message: SETTING_STALE_WORDS });
		expect(await counts()).toEqual(before);
		expect((await settingRows("cushion")).at(-1)?.["value"]).toBe("65000");
	});

	test("an old request id repeated after the row was edited again still gets its first answer, not a 409", async () => {
		expect((await save("paycheck_words", "a", "2026-12-30")).kind).toBe("saved");
		const idA = requestId();
		const expectedA = await versionOf("paycheck_words");
		const first = await edit("paycheck_words", "2026-12-30", "b", { requestId: idA });
		expect((await edit("paycheck_words", "2026-12-30", "c")).kind).toBe("saved");
		const again = await put("gomez", "paycheck_words/2026-12-30", {
			requestId: idA,
			value: "b",
			expected: expectedA,
		});
		expect(await again.json()).toEqual(first);
	});
});

describe("the sales tax place (MR-182) is a choice from the places and is kept as its id", () => {
	test("Omaha is stored by id, the household's reader takes it from its day, and turning it off puts the default back", async () => {
		const day = "2027-06-01";
		expect((await save("sales_tax_place", "omaha-ne", day)).kind).toBe("saved");
		expect((await settingRows("sales_tax_place")).map((r) => [r["effective_from"], r["value"]])).toEqual([
			[day, "omaha-ne"],
		]);
		const rows = await settingRowsWhere();
		expect(householdSettings(rows, parseIsoDate("2027-05-31")).salesTaxPlace).toBe("lincoln-ne");
		expect(householdSettings(rows, parseIsoDate(day)).salesTaxPlace).toBe("omaha-ne");
		expect((await turnOff("sales_tax_place", "2027-07-01")).kind).toBe("saved");
		expect(householdSettings(await settingRowsWhere(), parseIsoDate("2027-07-01")).salesTaxPlace).toBe(
			"lincoln-ne",
		);
	});

	test("none is a real value (no tax), and anything that is not a place is refused in words", async () => {
		expect((await save("sales_tax_place", "none", "2027-08-01")).kind).toBe("saved");
		expect(householdSettings(await settingRowsWhere(), parseIsoDate("2027-08-01")).salesTaxPlace).toBe(
			"none",
		);
		const before = await counts();
		for (const typed of ["7.25", "Omaha, NE", "atlantis"]) {
			expect((await save("sales_tax_place", typed, "2027-09-01")).kind).toBe("refused");
		}
		expect(await counts()).toEqual(before);
	});
});

describe("the hours a week the year in review reads", () => {
	test("the Admin sets whole hours from 1 to 80, and the review stops asking for them", async () => {
		const stateOf = async (): Promise<string | undefined> => {
			const res = await call("/api/year-review", { as: "morticia" });
			const body = yearReviewViewSchema.parse(await res.json());
			return body.insights.find((i) => i.id === "true-hourly-cost")?.state;
		};
		expect(await stateOf()).toBe("needs-setting");
		for (const bad of ["0", "81", "37.5", "forty"]) {
			expect(await save("hours_per_week", bad, TODAY), bad).toMatchObject({ kind: "refused" });
		}
		expect(await stateOf()).toBe("needs-setting");
		expect(await save("hours_per_week", "40", TODAY)).toMatchObject({ kind: "saved" });
		expect(await stateOf()).not.toBe("needs-setting");
		// A change from a later day is waiting: the review still reads today's value.
		expect(await save("hours_per_week", "1", LATER)).toMatchObject({ kind: "saved" });
		expect(await stateOf()).not.toBe("needs-setting");
	});

	test("a Member may read the review but never changes the hours", async () => {
		const res = await put("morticia", "hours_per_week", {
			requestId: requestId(),
			value: "40",
			effectiveFrom: TODAY,
			expected: "x",
		});
		expect(await refused(res)).toMatchObject({ status: 403, code: "forbidden" });
	});
});
