import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	taxesResponseSchema,
	taxWriteResultSchema,
	type TaxesResponse,
	type TaxWriteResult,
} from "@home-budget/core/wire";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

// Setting a tax year aside, bringing it back and deleting it (MR-455, MR-456). The seed's "today" is Thu 2026-12-03; Gomez is the
// Admin, Morticia the Member. The seed holds tax years 2024 and 2025 only, so any earlier year starts empty. The tests in a file share one
// database, so each test uses its own tax years. Figures are made up and built so no Social Security shape sits in the source.
const SENTINEL = 7_654_321;
const SENTINEL_FORMS = [String(SENTINEL), "76,543.21", "76543.21"];
const UNIQUE = 3_141_592;
const UNIQUE_FORMS = [String(UNIQUE), "31,415.92", "31415.92"];
const mentions = (text: string, words: readonly string[]): boolean =>
	words.some((word) => text.toLowerCase().includes(word.toLowerCase()));
const BASE = Date.parse("2026-12-03T15:00:00Z");
let ticks = 0;
/** A later moment for every write (a row's basis is its change time, and a frozen clock would give two edits one basis). */
const later = (): string => new Date(BASE + ++ticks * 60_000).toISOString();
let made = 0;
const requestId = (): string => `year-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string, where = "1 = 1"): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())?.n ?? -1;
const jsonOf = (value: unknown): Record<string, unknown> => {
	const parsed: unknown = JSON.parse(String(value));
	if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
	return Object.fromEntries(Object.entries(parsed));
};
const auditOf = (id: string) =>
	rows(
		`SELECT * FROM audit_log WHERE table_name IN ('tax_years', 'tax_items') AND record_id = '${id}' ORDER BY id`,
	);

const read = async (as: Who = "gomez", query = ""): Promise<TaxesResponse> => {
	const res = await call(`/api/taxes${query}`, { as });
	expect(res.status).toBe(200);
	return taxesResponseSchema.parse(await res.json());
};
const basisOf = async (id: string, year: number): Promise<string> => {
	const meta = (await read("gomez", `?year=${String(year)}`)).items[id];
	if (meta === undefined) throw new Error(`no meta ${id}`);
	return meta.basis;
};
const yearBasis = async (year: number): Promise<string> => {
	const meta = (await read("gomez", `?year=${String(year)}`)).yearMeta;
	if (meta === null) throw new Error(`no year ${String(year)}`);
	return meta.basis;
};

const send = (as: Who, method: string, path: string, body: unknown, now: string | null = later()) =>
	call(path, { as, method, body, now });
const answer = async (res: Response): Promise<TaxWriteResult> => {
	expect(res.status).toBe(200);
	return taxWriteResultSchema.parse(await res.json());
};

const NEST = { kind: "nest-529" as const, accountOwnerLabel: "Zebra Quartz", amountCents: SENTINEL };
const input = (label: string) => ({
	formKind: "nest-529" as const,
	label,
	holder: "household",
	whereItLives: "Filen, Sentinel Folder",
});
const addItem = (item: object, taxYear: number) =>
	send("gomez", "POST", "/api/taxes/items", { requestId: requestId(), taxYear, item });
const editItem = (id: string, basis: string, item: object) =>
	send("gomez", "PATCH", `/api/taxes/items/${id}`, { requestId: requestId(), basis, item });
const moveTo = (id: string, basis: string, to: string) =>
	send("gomez", "PATCH", `/api/taxes/items/${id}/status`, { requestId: requestId(), basis, to });
const saveValues = (id: string, basis: string, values: object) =>
	send("gomez", "PATCH", `/api/taxes/items/${id}/values`, { requestId: requestId(), basis, values });
const archive = (id: string, basis: string) =>
	send("gomez", "POST", `/api/taxes/items/${id}/archive`, { requestId: requestId(), basis });
const startYear = (taxYear: number) =>
	send("gomez", "POST", "/api/taxes/years", { requestId: requestId(), taxYear });
const editYear = (taxYear: number, basis: string, appointmentDate: string) =>
	send("gomez", "PATCH", "/api/taxes/years", { requestId: requestId(), taxYear, basis, appointmentDate });
const saveResult = (taxYear: number, basis: string, result: object | null) =>
	send("gomez", "PATCH", "/api/taxes/years/result", { requestId: requestId(), taxYear, basis, result });
const added = async (item: object, taxYear: number): Promise<string> => {
	const result = await answer(await addItem(item, taxYear));
	if (result.result !== "saved" || result.itemId === undefined)
		throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.itemId;
};

const setAside = (taxYear: number, basis: string, reqId = requestId(), as: Who = "gomez") =>
	send(as, "POST", "/api/taxes/years/set-aside", { requestId: reqId, taxYear, basis });
const bringBack = (taxYear: number, basis: string, reqId = requestId(), as: Who = "gomez") =>
	send(as, "POST", "/api/taxes/years/bring-back", { requestId: reqId, taxYear, basis });
const deleteYear = (taxYear: number, basis: string, reqId = requestId(), as: Who = "gomez") =>
	send(as, "POST", "/api/taxes/years/delete", { requestId: reqId, taxYear, basis });
const idOfYear = async (year: number): Promise<string> =>
	String((await rows(`SELECT id FROM tax_years WHERE year = ${String(year)}`)).at(0)?.id);

/** Starts a year (empty: the seed's years are 2024 and 2025) and puts two forms in it. Returns the year's id and its forms' ids. */
async function yearWithForms(year: number): Promise<{ id: string; itemIds: string[] }> {
	expect(await answer(await startYear(year))).toMatchObject({ result: "saved", taxYear: year });
	const itemIds = [
		await added(input(`Alpha ${String(year)}`), year),
		await added(input(`Beta ${String(year)}`), year),
	];
	return { id: await idOfYear(year), itemIds };
}
const asideWords = "This tax year is set aside. Bring it back to change it.";

describe("setting a year aside and bringing it back (MR-455)", () => {
	test("the admin sets a year aside: it leaves the list, is read-only for both people, and its forms stay", async () => {
		const { id, itemIds } = await yearWithForms(2020);
		const done = await answer(await setAside(2020, await yearBasis(2020)));
		expect(done).toEqual({ result: "saved", message: "Saved.", taxYear: 2020 });
		expect(await count("tax_items", `year_id = '${id}' AND archived_at IS NULL`)).toBe(itemIds.length);
		const admin = await read("gomez", "?year=2020");
		const member = await read("morticia", "?year=2020");
		expect(admin.snapshot.years).not.toContain(2020);
		expect(admin.snapshot.archivedYears).toContain(2020);
		expect(admin.page).toMatchObject({ archived: true, canEdit: false });
		expect(Object.keys(admin.page.yearActions ?? {}).sort()).toEqual(["bringBack", "delete"]);
		expect(member.page).toMatchObject({ archived: true, canEdit: false });
		expect(member.page.yearActions).toBeUndefined();
		expect(member.page.reminders).toEqual([]);
		// The newest live year is still the one shown by default, and both people read the set-aside group.
		expect((await read()).snapshot.year?.taxYear).toBe(2025);
		expect((await read("morticia")).page.archivedYears).toContain(2020);
	});

	test("a year set aside is still the one a newer year copies, and is never started again", async () => {
		const { itemIds } = await yearWithForms(2013);
		await answer(await setAside(2013, await yearBasis(2013)));
		expect(await answer(await startYear(2013))).toMatchObject({ result: "refused", first: "taxYear" });
		// 2014 takes its forms from 2013 (the newest year before it), set aside or not.
		await answer(await startYear(2014));
		const next = await read("gomez", "?year=2014");
		expect(next.snapshot.year?.items).toHaveLength(itemIds.length);
		expect(next.snapshot.year?.priorItems).toHaveLength(itemIds.length);
	});

	test("every change to a year that is set aside is refused in words and writes nothing", async () => {
		const { id, itemIds } = await yearWithForms(2019);
		const itemId = itemIds[0] ?? "";
		await answer(await setAside(2019, await yearBasis(2019)));
		const stamp = async () =>
			JSON.stringify(
				await rows(`SELECT id, updated_at, status, archived_at FROM tax_items WHERE year_id = '${id}'`),
			) +
			JSON.stringify(
				await rows(`SELECT updated_at, result_kind, appointment_date FROM tax_years WHERE id = '${id}'`),
			);
		const before = await stamp();
		const auditBefore = await count("audit_log");
		const itemBasis = String(
			(await rows(`SELECT updated_at FROM tax_items WHERE id = '${itemId}'`)).at(0)?.updated_at,
		);
		const yBasis = await yearBasis(2019);
		const refusals = [
			await answer(await addItem(input("Late Plan"), 2019)),
			await answer(await editItem(itemId, itemBasis, input("Renamed"))),
			await answer(await moveTo(itemId, itemBasis, "received")),
			await answer(await saveValues(itemId, itemBasis, NEST)),
			await answer(await archive(itemId, itemBasis)),
			await answer(await editYear(2019, yBasis, "2023-03-01")),
			await answer(await saveResult(2019, yBasis, { kind: "refund", cents: 100 })),
		];
		for (const r of refusals)
			expect(r).toMatchObject({ result: "refused", message: asideWords, first: null });
		expect(await stamp()).toBe(before);
		expect(await count("audit_log")).toBe(auditBefore);
	});

	test("a year set aside behind the route's back (by SQL) refuses the form write too, and the form is not changed", async () => {
		const { id, itemIds } = await yearWithForms(2018);
		const itemId = itemIds[0] ?? "";
		const basis = await basisOf(itemId, 2018);
		// The year is set aside after the check but before the write: the page read it live, the write meets it set aside.
		await env.DB.prepare(
			`UPDATE tax_years SET archived_at = '2026-12-03T10:00:00.000Z' WHERE id = '${id}'`,
		).run();
		const raced = await answer(await moveTo(itemId, basis, "received"));
		expect(raced.result).toBe("refused");
		expect((await rows(`SELECT status FROM tax_items WHERE id = '${itemId}'`)).at(0)?.status).toBe(
			"expected",
		);
	});

	test("setting aside twice, bringing back a year that is not aside, a stale basis and an unknown year each say so", async () => {
		await yearWithForms(2017);
		const basis = await yearBasis(2017);
		expect(await answer(await setAside(2017, "1999-01-01T00:00:00.000Z"))).toMatchObject({ result: "stale" });
		expect(await answer(await bringBack(2017, basis))).toMatchObject({
			result: "refused",
			errors: { taxYear: "That tax year isn't set aside." },
		});
		await answer(await setAside(2017, basis));
		expect(await answer(await setAside(2017, await yearBasis(2017)))).toMatchObject({
			result: "refused",
			first: "taxYear",
			errors: { taxYear: "That tax year is already set aside." },
		});
		expect(await answer(await setAside(2099, "x"))).toEqual({
			result: "gone",
			message: "That tax year is not on the list any more.",
		});
		expect(await answer(await bringBack(2099, "x"))).toMatchObject({ result: "gone" });
	});

	test("bringing it back puts it on the list and it can be changed again; the audit lines hold the year number and nothing else", async () => {
		const { id, itemIds } = await yearWithForms(2016);
		await answer(await saveValues(itemIds[0] ?? "", await basisOf(itemIds[0] ?? "", 2016), NEST));
		const asideAt = later();
		await answer(
			await send(
				"gomez",
				"POST",
				"/api/taxes/years/set-aside",
				{
					requestId: requestId(),
					taxYear: 2016,
					basis: await yearBasis(2016),
				},
				asideAt,
			),
		);
		expect(await answer(await bringBack(2016, await yearBasis(2016)))).toMatchObject({ result: "saved" });
		const response = await read("gomez", "?year=2016");
		expect(response.snapshot.years).toContain(2016);
		expect(response.snapshot.archivedYears ?? []).not.toContain(2016);
		expect(response.page).toMatchObject({ archived: false, canEdit: true });
		expect((await answer(await addItem(input("Back Again"), 2016))).result).toBe("saved");
		const lines = await auditOf(id);
		const aside = lines.find((l) => l.action === "archive");
		const restore = lines.find((l) => l.action === "restore");
		expect(aside).toMatchObject({ actor_id: "gomez", table_name: "tax_years", at: asideAt });
		expect(jsonOf(aside?.before)).toEqual({ taxYear: 2016, archivedAt: null });
		expect(Object.keys(jsonOf(aside?.after)).sort()).toEqual(
			["answer", "archivedAt", "request", "requestId", "taxYear"].sort(),
		);
		expect(jsonOf(restore?.after)).toMatchObject({ taxYear: 2016, archivedAt: null });
		for (const line of lines) {
			expect(
				mentions(JSON.stringify(line), [...SENTINEL_FORMS, "Back Again", "Filen", "Alpha", "Zebra"]),
			).toBe(false);
		}
	});

	test("a repeat of one press answers as the first did and writes once; the same id for something else is a 409", async () => {
		await yearWithForms(2015);
		const req = requestId();
		const basis = await yearBasis(2015);
		const first = await answer(await setAside(2015, basis, req));
		expect(first.result).toBe("saved");
		const where = `table_name = 'tax_years' AND json_extract(after, '$.requestId') = '${req}'`;
		const lines = await count("audit_log", where);
		expect(lines).toBe(1);
		expect(await answer(await setAside(2015, basis, req))).toEqual(first);
		expect(await count("audit_log", where)).toBe(1);
		expect((await bringBack(2015, basis, req)).status).toBe(409);
		expect((await setAside(2015, basis, req, "morticia")).status).toBe(403);
	});

	test("a Member gets 403 on every year route, and nobody signed out can (401)", async () => {
		const basis = await yearBasis(2025);
		for (const path of ["set-aside", "bring-back", "delete"]) {
			const body = { requestId: requestId(), taxYear: 2025, basis };
			expect((await send("morticia", "POST", `/api/taxes/years/${path}`, body)).status).toBe(403);
			expect((await send("nobody", "POST", `/api/taxes/years/${path}`, body)).status).toBe(401);
		}
		expect(await count("tax_years", "year = 2025 AND archived_at IS NULL")).toBe(1);
	});

	test("a body with a surprise key, no year or no request id is a 400", async () => {
		const basis = await yearBasis(2025);
		for (const body of [
			{ requestId: requestId(), taxYear: 2025, basis, extra: 1 },
			{ requestId: requestId(), basis },
			{ taxYear: 2025, basis },
		]) {
			expect((await send("gomez", "POST", "/api/taxes/years/set-aside", body)).status).toBe(400);
		}
	});
});

describe("deleting a tax year (MR-456)", () => {
	// Today in the seed is 2026-12-03: tax year 2021 is 5 years old (allowed), 2022 exactly 4 (refused).
	const tombstoneOf = (id: string) =>
		rows(
			`SELECT * FROM audit_log WHERE table_name = 'tax_years' AND record_id = '${id}' AND action = 'delete'`,
		);
	const asideYear = async (year: number) => {
		const made = await yearWithForms(year);
		await answer(await setAside(year, await yearBasis(year)));
		return made;
	};

	test("a year that is not set aside is refused, however old, and nothing is removed", async () => {
		const { id, itemIds } = await yearWithForms(2012);
		const refused = await answer(await deleteYear(2012, await yearBasis(2012)));
		expect(refused).toMatchObject({
			result: "refused",
			first: "taxYear",
			errors: { taxYear: "Set tax year 2012 aside first. Only a year that is set aside can be deleted." },
		});
		expect(await count("tax_years", `id = '${id}'`)).toBe(1);
		expect(await count("tax_items", `year_id = '${id}'`)).toBe(itemIds.length);
		expect(await tombstoneOf(id)).toEqual([]);
	});

	test("a set-aside year exactly 4 tax years old is refused, and one 5 years old is allowed", async () => {
		const four = await asideYear(2022);
		const five = await asideYear(2021);
		const refused = await answer(await deleteYear(2022, await yearBasis(2022)));
		expect(refused).toMatchObject({ result: "refused", first: "taxYear" });
		expect(refused.result === "refused" ? refused.errors.taxYear : "").toBe(
			"A tax year is kept until it is more than 4 tax years old. Tax year 2022 can be deleted from 2027 on.",
		);
		expect(await count("tax_years", `id = '${four.id}'`)).toBe(1);
		expect(await count("tax_items", `year_id = '${four.id}'`)).toBeGreaterThan(1);
		expect(await answer(await deleteYear(2021, await yearBasis(2021)))).toEqual({
			result: "saved",
			message: "Saved.",
			taxYear: 2021,
		});
		expect(await count("tax_years", `id = '${five.id}'`)).toBe(0);
	});

	test("the clock decides the age: the same set-aside year is refused in 2026 and allowed in 2027", async () => {
		// Tax year 2022 (set aside above) is exactly 4 years old on the last day of 2026 and 5 on the first of 2027.
		const basis = await yearBasis(2022);
		const body = (id: string) => ({ requestId: id, taxYear: 2022, basis });
		const lastDay = await send(
			"gomez",
			"POST",
			"/api/taxes/years/delete",
			body(requestId()),
			"2026-12-31T12:00:00.000Z",
		);
		expect(await answer(lastDay)).toMatchObject({ result: "refused", first: "taxYear" });
		expect(await count("tax_years", "year = 2022")).toBe(1);
		const nextDay = await send(
			"gomez",
			"POST",
			"/api/taxes/years/delete",
			body(requestId()),
			"2027-01-02T12:00:00.000Z",
		);
		expect(await answer(nextDay)).toMatchObject({ result: "saved", taxYear: 2022 });
		expect(await count("tax_years", "year = 2022")).toBe(0);
	});

	test("the year's forms are gone with it and the tombstone holds who, when and the year number only", async () => {
		const { id, itemIds } = await yearWithForms(2011);
		await answer(
			await saveValues(itemIds[0] ?? "", await basisOf(itemIds[0] ?? "", 2011), {
				...NEST,
				amountCents: UNIQUE,
			}),
		);
		// One form removed (set aside) before the year goes: it goes too.
		await answer(await archive(itemIds[1] ?? "", await basisOf(itemIds[1] ?? "", 2011)));
		const formCount = itemIds.length;
		expect(await count("tax_items", `year_id = '${id}'`)).toBe(formCount);
		expect(await count("tax_items", `year_id = '${id}' AND archived_at IS NOT NULL`)).toBe(1);
		await answer(await setAside(2011, await yearBasis(2011)));
		const req = requestId();
		const at = later();
		const res = await send(
			"gomez",
			"POST",
			"/api/taxes/years/delete",
			{ requestId: req, taxYear: 2011, basis: await yearBasis(2011) },
			at,
		);
		expect(await answer(res)).toMatchObject({ result: "saved", taxYear: 2011 });
		expect(await count("tax_years", `id = '${id}'`)).toBe(0);
		expect(await count("tax_items", `year_id = '${id}'`)).toBe(0);
		expect((await read()).snapshot.archivedYears ?? []).not.toContain(2011);
		expect((await read("gomez", "?year=2011")).snapshot.year).toBeUndefined();
		const [tomb] = await tombstoneOf(id);
		expect(tomb).toMatchObject({ actor_kind: "person", actor_id: "gomez", at, table_name: "tax_years" });
		expect(Object.keys(jsonOf(tomb?.after)).sort()).toEqual(
			["answer", "request", "requestId", "taxYear"].sort(),
		);
		expect(jsonOf(tomb?.after).taxYear).toBe(2011);
		// Nothing of the year's rows is kept before or after: the "before" side of the line is empty.
		expect(JSON.parse(String(tomb?.before))).toBeNull();
		expect(mentions(JSON.stringify(tomb), [...UNIQUE_FORMS, "Zebra", "Filen", "nest-529"])).toBe(false);
		// No line anywhere in the log, for the year or any of its forms, carries a figure, a label or a note.
		const every = JSON.stringify(await rows(`SELECT * FROM audit_log`));
		expect(
			mentions(every, [...SENTINEL_FORMS, "Alpha 2011", "Beta 2011", "Zebra Quartz", "Filen, Sentinel"]),
		).toBe(false);
		// The saved figure is gone from every table.
		expect(mentions(JSON.stringify(await rows(`SELECT * FROM tax_items`)), UNIQUE_FORMS)).toBe(false);
	});

	test("a year changed since the page read it is stale and nothing is removed; an unknown year is gone", async () => {
		const { id } = await asideYear(2010);
		const old = await yearBasis(2010);
		await answer(await bringBack(2010, old));
		await answer(await setAside(2010, await yearBasis(2010)));
		expect(await answer(await deleteYear(2010, old))).toMatchObject({ result: "stale" });
		expect(await count("tax_years", `id = '${id}'`)).toBe(1);
		expect(await count("tax_items", `year_id = '${id}'`)).toBeGreaterThan(1);
		expect(await tombstoneOf(id)).toEqual([]);
		expect(await answer(await deleteYear(1999, "x"))).toMatchObject({ result: "gone" });
	});

	test("a Member's delete is a 403 and removes nothing; a repeat of one delete answers as the first, and the same id for another year is a 409", async () => {
		const { id } = await asideYear(2009);
		const basis = await yearBasis(2009);
		expect((await deleteYear(2009, basis, requestId(), "morticia")).status).toBe(403);
		expect(await count("tax_years", `id = '${id}'`)).toBe(1);
		const req = requestId();
		const first = await answer(await deleteYear(2009, basis, req));
		expect(first.result).toBe("saved");
		expect(await count("tax_years", `id = '${id}'`)).toBe(0);
		expect(await answer(await deleteYear(2009, basis, req))).toEqual(first);
		expect(await count("audit_log", `action = 'delete' AND record_id = '${id}'`)).toBe(1);
		expect((await deleteYear(2008, basis, req)).status).toBe(409);
	});

	test("a deleted year can be started again from nothing, and the years around it are untouched", async () => {
		await asideYear(2008);
		await answer(await deleteYear(2008, await yearBasis(2008)));
		expect(await answer(await startYear(2008))).toMatchObject({ result: "saved", taxYear: 2008 });
		expect(await count("tax_years", "year IN (2024, 2025)")).toBe(2);
		expect(await count("tax_items", "year_id = 'tax-year-2025'")).toBe(9);
		expect(await count("tax_items", "year_id = 'tax-year-2024'")).toBe(8);
	});

	test("the SQL alone cannot delete a year or its forms: no tombstone, not set aside, or forms left", async () => {
		await expect(
			env.DB.prepare(`DELETE FROM tax_items WHERE year_id = 'tax-year-2025'`).run(),
		).rejects.toThrow(/archived, never deleted/);
		await expect(env.DB.prepare(`DELETE FROM tax_years WHERE id = 'tax-year-2025'`).run()).rejects.toThrow(
			/archived, never deleted/,
		);
	});
});
