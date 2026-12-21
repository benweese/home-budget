import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();

beforeAll(async () => {
	await seedAddams(db);
});

const n = async (query: string): Promise<number> =>
	(await env.DB.prepare(query).first<{ n: number }>())?.n ?? -1;

const AT = "2026-12-04T09:00:00.000Z";

const insertYear = (id: string, year: number | string, appointment: string | null = null, at = AT) =>
	sqlRun(
		`INSERT INTO tax_years (id, year, appointment_date, created_by, created_at, updated_at) VALUES (?, ?, ?, 'gomez', ?, ?)`,
		id,
		year,
		appointment,
		at,
		at,
	);

interface Item {
	id: string;
	year_id: string;
	form_kind: string;
	label: string;
	holder: string;
	status: string;
	where_it_lives: string;
	values_json: string | null;
	carried_from: number;
	position: number;
}
const ITEM: Item = {
	id: "tax-guard",
	year_id: "tax-year-2025",
	form_kind: "nest-529",
	label: "Guard Plan",
	holder: "household",
	status: "expected",
	where_it_lives: "",
	values_json: null,
	carried_from: 0,
	position: 0,
};
const insertItem = (over: Partial<Item>) => {
	const r = { ...ITEM, ...over };
	return sqlRun(
		`INSERT INTO tax_items (id, year_id, form_kind, label, holder, status, where_it_lives, values_json, carried_from, position,
			created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'gomez', ?, ?)`,
		r.id,
		r.year_id,
		r.form_kind,
		r.label,
		r.holder,
		r.status,
		r.where_it_lives,
		r.values_json,
		r.carried_from,
		r.position,
		AT,
		AT,
	);
};
const NEST = JSON.stringify({ kind: "nest-529", accountOwnerLabel: "Guard", amountCents: 100 });

describe("tax_years: one row per year, never deleted or replaced", () => {
	test("a good year is saved and the seeded years are there", async () => {
		await insertYear("ty-ok", 2023, "2024-03-01");
		await insertYear("ty-ok-none", 2022);
		expect(await n(`SELECT count(*) AS n FROM tax_years WHERE year IN (2022, 2023, 2024, 2025)`)).toBe(4);
	});

	test.each([
		["a year before 2000", 1999, null],
		["a year after 2100", 2101, null],
		["a year that is text", "twenty", null],
		["a year with a fraction", 2020.5, null],
		["a year that is already there", 2025, null],
		["an appointment that is not a day", 2021, "2022-02-30"],
		["an appointment written another way", 2021, "3/1/2022"],
	])("refuses %s", async (_name, year, appointment) => {
		expect(await failure(() => insertYear("ty-bad", year, appointment))).toBeTruthy();
	});

	test("refuses a created time that is not a moment", async () => {
		expect(await failure(() => insertYear("ty-bad-at", 2019, null, "yesterday"))).toMatch(/CHECK/);
	});

	test("a year never changes, an id never changes and nothing is deleted or replaced", async () => {
		expect(
			await failure(() => sqlRun(`UPDATE tax_years SET year = 2030 WHERE id = 'tax-year-2025'`)),
		).toMatch(/never changes/);
		expect(await failure(() => sqlRun(`UPDATE tax_years SET id = 'x' WHERE id = 'tax-year-2025'`))).toMatch(
			/id never changes/,
		);
		expect(await failure(() => sqlRun(`DELETE FROM tax_years`))).toMatch(/archived, never deleted/);
		expect(
			await failure(() =>
				sqlRun(
					`INSERT OR REPLACE INTO tax_years (id, year, created_by, created_at, updated_at) VALUES ('tax-year-2025', 2025, 'gomez', '${AT}', '${AT}')`,
				),
			),
		).toMatch(/never replaced/);
	});
});

describe("tax_items: the table says what core's checks say", () => {
	test("each good shape is saved", async () => {
		await insertItem({ id: "ti-ok-1" });
		await insertItem({ id: "ti-ok-2", label: "Other Plan", status: "received", values_json: null });
		await insertItem({
			id: "ti-ok-3",
			label: "Entered Plan",
			status: "entered",
			values_json: NEST,
		});
	});

	test.each([
		["a blank label", { label: "" }],
		["a label with spaces at the ends", { label: " Padded " }],
		["a label over 60 characters", { label: "x".repeat(61) }],
		["a kind the app does not have", { form_kind: "1040" }],
		["a status the app does not have", { status: "filed" }],
		["a note over 200 characters", { where_it_lives: "x".repeat(201) }],
		["an empty holder", { holder: "" }],
		["numbers that are not JSON", { values_json: "{nope" }],
		["numbers for another kind of form", { values_json: JSON.stringify({ kind: "w2" }) }],
		[
			"numbers over 4000 characters",
			{ values_json: JSON.stringify({ kind: "nest-529", pad: "x".repeat(4_000) }) },
		],
		["an entered form with no numbers", { status: "entered", values_json: null }],
		["a carried flag that is not 0 or 1", { carried_from: 2 }],
		["a negative place", { position: -1 }],
		["a year that is not there", { year_id: "tax-year-1900" }],
	] as [string, Partial<Item>][])("refuses %s", async (_name, over) => {
		expect(await failure(() => insertItem({ id: "ti-bad", label: "Bad Plan", ...over }))).toBeTruthy();
	});

	test("two live forms of one kind cannot share a label (capitals ignored), but a removed one frees it", async () => {
		await insertItem({ id: "ti-dup-1", label: "Twin Plan" });
		expect(await failure(() => insertItem({ id: "ti-dup-2", label: "TWIN plan" }))).toMatch(/UNIQUE/);
		await insertItem({ id: "ti-dup-3", label: "Twin Plan", form_kind: "childcare", values_json: null });
		await sqlRun(`UPDATE tax_items SET archived_at = '${AT}' WHERE id = 'ti-dup-1'`);
		await insertItem({ id: "ti-dup-4", label: "Twin Plan" });
	});

	test("a form never moves to another year or kind, a removal is final, and nothing is deleted or replaced", async () => {
		expect(
			await failure(() => sqlRun(`UPDATE tax_items SET year_id = 'tax-year-2024' WHERE id = 'ti-ok-1'`)),
		).toMatch(/never moves/);
		expect(
			await failure(() => sqlRun(`UPDATE tax_items SET form_kind = 'childcare' WHERE id = 'ti-ok-1'`)),
		).toMatch(/never moves/);
		expect(await failure(() => sqlRun(`UPDATE tax_items SET id = 'x' WHERE id = 'ti-ok-1'`))).toMatch(
			/id never changes/,
		);
		expect(await failure(() => sqlRun(`DELETE FROM tax_items`))).toMatch(/archived, never deleted/);
		await sqlRun(`UPDATE tax_items SET archived_at = '${AT}' WHERE id = 'ti-ok-2'`);
		expect(
			await failure(() => sqlRun(`UPDATE tax_items SET archived_at = NULL WHERE id = 'ti-ok-2'`)),
		).toMatch(/stays removed/);
		expect(
			await failure(() =>
				sqlRun(
					`INSERT OR REPLACE INTO tax_items (id, year_id, form_kind, label, holder, position, created_by, created_at, updated_at) VALUES ('ti-ok-1', 'tax-year-2025', 'w2', 'R', 'household', 0, 'gomez', '${AT}', '${AT}')`,
				),
			),
		).toMatch(/never replaced/);
	});

	test("the seed is the Addams years: eight forms in 2024, nine in 2025, none entered without its numbers", async () => {
		expect(await n(`SELECT count(*) AS n FROM tax_items WHERE id LIKE 'tax-item-1%'`)).toBe(8);
		expect(await n(`SELECT count(*) AS n FROM tax_items WHERE id LIKE 'tax-item-2%'`)).toBe(9);
		expect(
			await n(`SELECT count(*) AS n FROM tax_items WHERE status = 'entered' AND values_json IS NULL`),
		).toBe(0);
	});
});

describe("the one guarded delete: a tax year that is set aside, with its tombstone (MR-456)", () => {
	const tombstone = (yearId: string) =>
		sqlRun(
			`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, after) VALUES (?, 'person', 'gomez', 'delete', 'tax_years', ?, '{"taxYear":2001}')`,
			AT,
			yearId,
		);

	test("a year that is not set aside is never deleted, tombstone or not, and neither are its forms", async () => {
		await insertYear("ty-live", 2001);
		await insertItem({ id: "ti-live", year_id: "ty-live" });
		await tombstone("ty-live");
		expect(await failure(() => sqlRun(`DELETE FROM tax_items WHERE id = 'ti-live'`))).toMatch(
			/archived, never deleted/,
		);
		expect(await failure(() => sqlRun(`DELETE FROM tax_years WHERE id = 'ty-live'`))).toMatch(
			/archived, never deleted/,
		);
		expect(await n(`SELECT count(*) AS n FROM tax_years WHERE id = 'ty-live'`)).toBe(1);
	});

	test("a year that is set aside is not deleted without its tombstone line, and not while forms remain", async () => {
		await insertYear("ty-aside", 2002);
		await insertItem({ id: "ti-aside", year_id: "ty-aside" });
		await sqlRun(`UPDATE tax_years SET archived_at = '${AT}' WHERE id = 'ty-aside'`);
		expect(await failure(() => sqlRun(`DELETE FROM tax_items WHERE id = 'ti-aside'`))).toMatch(
			/archived, never deleted/,
		);
		expect(await failure(() => sqlRun(`DELETE FROM tax_years WHERE id = 'ty-aside'`))).toMatch(
			/archived, never deleted/,
		);
		// A tombstone for another year opens nothing.
		await tombstone("ty-live");
		expect(await failure(() => sqlRun(`DELETE FROM tax_items WHERE id = 'ti-aside'`))).toMatch(
			/archived, never deleted/,
		);
		await tombstone("ty-aside");
		// With the line, the year still can't go before its forms do.
		expect(await failure(() => sqlRun(`DELETE FROM tax_years WHERE id = 'ty-aside'`))).toMatch(
			/archived, never deleted/,
		);
		await sqlRun(`DELETE FROM tax_items WHERE year_id = 'ty-aside'`);
		await sqlRun(`DELETE FROM tax_years WHERE id = 'ty-aside'`);
		expect(await n(`SELECT count(*) AS n FROM tax_years WHERE id = 'ty-aside'`)).toBe(0);
		expect(await n(`SELECT count(*) AS n FROM tax_items WHERE year_id = 'ty-aside'`)).toBe(0);
		// Nothing else went, and the tombstone stays.
		expect(await n(`SELECT count(*) AS n FROM tax_years WHERE id = 'tax-year-2025'`)).toBe(1);
		expect(
			await n(`SELECT count(*) AS n FROM audit_log WHERE action = 'delete' AND record_id = 'ty-aside'`),
		).toBe(1);
	});

	test("bringing a year back (archived_at cleared) is allowed, and then it can't be deleted again", async () => {
		await insertYear("ty-back", 2003);
		await sqlRun(`UPDATE tax_years SET archived_at = '${AT}' WHERE id = 'ty-back'`);
		await sqlRun(`UPDATE tax_years SET archived_at = NULL WHERE id = 'ty-back'`);
		await tombstone("ty-back");
		expect(await failure(() => sqlRun(`DELETE FROM tax_years WHERE id = 'ty-back'`))).toMatch(
			/archived, never deleted/,
		);
	});
});
