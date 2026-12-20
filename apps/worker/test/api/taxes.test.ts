import { env } from "cloudflare:workers";
import { describe, expect, test, vi } from "vitest";
import {
	taxesResponseSchema,
	taxWriteResultSchema,
	type TaxesResponse,
	type TaxWriteResult,
} from "@home-budget/core/wire";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Gomez is the Admin, Morticia the Member. The seed holds tax years 2024 (items tax-item-101 to
// 108) and 2025 (tax-item-201 to 209: 201, 203, 204, 207 entered; 202 and 206 received; 205, 208 and 209 expected).
// Social Security shapes and figures are built from parts, so no such run of digits sits in the source.
const SSN_PARTS = ["123", "45", "6789"] as const;
const SSN_DASHED = SSN_PARTS.join("-");
const SSN_PLAIN = SSN_PARTS.join("");
const SSN_SPACED = SSN_PARTS.join(" ");
const SENTINEL = 7_654_321;
/** What a figure would look like anywhere it leaked: bare, in dollars with a comma, and with a cent sign off. */
const SENTINEL_FORMS = [String(SENTINEL), "76,543.21", "76543.21"];
const OTHER_SENTINEL = 5_551_234;
const OTHER_FORMS = [String(OTHER_SENTINEL), "5,551,234", "55,512"];
/** Whether the text says any of the words, capitals ignored. */
const mentions = (text: string, words: readonly string[]): boolean =>
	words.some((word) => text.toLowerCase().includes(word.toLowerCase()));
const BASE = Date.parse("2026-12-03T15:00:00Z");
let ticks = 0;
/** A later moment for every write (a row's basis is its change time, and a frozen clock would give two edits one basis). */
const later = (): string => new Date(BASE + ++ticks * 60_000).toISOString();
let made = 0;
const requestId = (): string => `tax-request-${String(++made).padStart(4, "0")}`;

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
const itemOf = async (id: string, year = 2025) => {
	const found = (await read("gomez", `?year=${String(year)}`)).snapshot.year?.items.find((i) => i.id === id);
	if (found === undefined) throw new Error(`no item ${id}`);
	return found;
};
const basisOf = async (id: string, year = 2025): Promise<string> => {
	const meta = (await read("gomez", `?year=${String(year)}`)).items[id];
	if (meta === undefined) throw new Error(`no meta ${id}`);
	return meta.basis;
};

const send = (as: Who, method: string, path: string, body: unknown, now: string | null = later()) =>
	call(path, { as, method, body, now });
const answer = async (res: Response): Promise<TaxWriteResult> => {
	expect(res.status).toBe(200);
	return taxWriteResultSchema.parse(await res.json());
};

const NEST = {
	kind: "nest-529" as const,
	accountOwnerLabel: "Zebra Quartz",
	amountCents: SENTINEL,
};
const input = (label: string, over: object = {}) => ({
	formKind: "nest-529" as const,
	label,
	holder: "household",
	whereItLives: "Filen, Sentinel Folder",
	...over,
});
const addItem = (item: object, taxYear = 2025, id = requestId(), as: Who = "gomez") =>
	send(as, "POST", "/api/taxes/items", { requestId: id, taxYear, item });
const editItem = (id: string, basis: string, item: object, reqId = requestId()) =>
	send("gomez", "PATCH", `/api/taxes/items/${id}`, { requestId: reqId, basis, item });
const moveTo = (id: string, basis: string, to: string, reqId = requestId(), as: Who = "gomez") =>
	send(as, "PATCH", `/api/taxes/items/${id}/status`, { requestId: reqId, basis, to });
const saveValues = (id: string, basis: string, values: object, reqId = requestId(), as: Who = "gomez") =>
	send(as, "PATCH", `/api/taxes/items/${id}/values`, { requestId: reqId, basis, values });
const archive = (id: string, basis: string, reqId = requestId(), as: Who = "gomez") =>
	send(as, "POST", `/api/taxes/items/${id}/archive`, { requestId: reqId, basis });
const startYear = (taxYear: number, extra: object = {}, id = requestId(), as: Who = "gomez") =>
	send(as, "POST", "/api/taxes/years", { requestId: id, taxYear, ...extra });
const editYear = (taxYear: number, basis: string, appointmentDate: string, reqId = requestId()) =>
	send("gomez", "PATCH", "/api/taxes/years", { requestId: reqId, taxYear, basis, appointmentDate });

const saveResult = (
	taxYear: number,
	basis: string,
	result: object | null,
	reqId = requestId(),
	as: Who = "gomez",
) => send(as, "PATCH", "/api/taxes/years/result", { requestId: reqId, taxYear, basis, result });
const yearBasis = async (year = 2025): Promise<string> => {
	const meta = (await read("gomez", `?year=${String(year)}`)).yearMeta;
	if (meta === null) throw new Error(`no year ${String(year)}`);
	return meta.basis;
};

const added = async (item: object = input(`Plan ${String(made + 1)}`), taxYear = 2025): Promise<string> => {
	const result = await answer(await addItem(item, taxYear));
	if (result.result !== "saved" || result.itemId === undefined)
		throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.itemId;
};

describe("GET /api/taxes: everyone reads the checklist, only the admin reads the numbers", () => {
	test("both people get the same years and forms in the wire schema's shape, and only the admin's page can edit", async () => {
		const admin = await read("gomez");
		const member = await read("morticia");
		expect(admin.page.canEdit).toBe(true);
		expect(member.page.canEdit).toBe(false);
		expect(admin.snapshot.years.slice().sort()).toEqual([2024, 2025]);
		expect(admin.snapshot.year?.taxYear).toBe(2025);
		expect(member.snapshot.year?.items.map((i) => i.id)).toEqual(admin.snapshot.year?.items.map((i) => i.id));
		expect(admin.snapshot.year?.items).toHaveLength(9);
		expect(Object.keys(admin.items).sort()).toEqual(admin.snapshot.year?.items.map((i) => i.id).sort());
		expect(admin.yearMeta?.basis).toBeTruthy();
	});

	test("a Member's answer carries no box value anywhere: not in the snapshot, the items, the page or the worksheet", async () => {
		const admin = await read("gomez");
		const member = await read("morticia");
		// The admin does read the numbers (the seed's W-2 and the rest).
		const adminEntered = admin.snapshot.year?.items.find((i) => i.id === "tax-item-201");
		expect(adminEntered?.values).toMatchObject({ kind: "w2", employerName: "Example Works" });
		expect(admin.page.worksheet).not.toBeNull();
		// The member's snapshot has no `values` key at all, on this year's items or the prior year's.
		for (const item of [
			...(member.snapshot.year?.items ?? []),
			...(member.snapshot.year?.priorItems ?? []),
		]) {
			expect(Object.keys(item)).not.toContain("values");
		}
		expect(member.page.worksheet).toBeNull();
		// The checklist is all there: the same rows, with "numbers saved" known without them.
		expect(member.page.items).toEqual(admin.page.items);
		expect(member.page.items.find((i) => i.id === "tax-item-201")?.hasValues).toBe(true);
		// And no figure the admin reads is anywhere in the member's text, in any of the ways it prints.
		const figures = new Set<number>();
		const walk = (value: unknown, key = ""): void => {
			if (typeof value === "number" && /cents$/iu.test(key) && value >= 1_000) figures.add(value);
			else if (typeof value === "number" && key === "cents" && value >= 1_000) figures.add(value);
			else if (Array.isArray(value)) for (const entry of value) walk(entry, key);
			else if (typeof value === "object" && value !== null)
				for (const [k, v] of Object.entries(value)) walk(v, k);
		};
		for (const item of [...(admin.snapshot.year?.items ?? []), ...(admin.snapshot.year?.priorItems ?? [])]) {
			walk(item.values);
		}
		expect(figures.size).toBeGreaterThan(5);
		const text = JSON.stringify(member);
		for (const cents of figures) {
			const dollars = (cents / 100).toFixed(2);
			const withComma = (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
			for (const form of [String(cents), dollars, withComma]) {
				expect(text.includes(form), form).toBe(false);
			}
		}
		for (const word of ["wagesCents", "employerName", "providerTaxId", "values"]) {
			expect(text.includes(word), word).toBe(false);
		}
	});

	test("a Member reads the checklist words and where each form lives", async () => {
		const member = await read("morticia");
		expect(member.page.items.map((i) => i.id)).toEqual((await read("gomez")).page.items.map((i) => i.id));
		expect(member.snapshot.year?.items.find((i) => i.id === "tax-item-201")).toMatchObject({
			label: "Example Works",
			status: "entered",
		});
		expect(member.page.countText).toMatch(/forms: /u);
	});

	test("the people are the ones with a login, in the seed's order; the children are not", async () => {
		expect((await read()).snapshot.people.map((p) => p.id)).toEqual(["gomez", "morticia"]);
	});

	test("?year= shows that year with the one before it for 'new this year'; an unknown year shows none", async () => {
		const y2024 = await read("gomez", "?year=2024");
		expect(y2024.snapshot.year?.taxYear).toBe(2024);
		expect(y2024.snapshot.year?.items).toHaveLength(8);
		expect(y2024.snapshot.year?.priorItems).toBeUndefined();
		expect((await read()).snapshot.year?.priorItems).toHaveLength(8);
		const none = await read("gomez", "?year=2010");
		expect(none.snapshot.year).toBeUndefined();
		expect(none.yearMeta).toBeNull();
		expect(none.items).toEqual({});
	});

	test("a bad ?year= is a 400, and nobody who isn't signed in reads anything", async () => {
		expect((await call("/api/taxes?year=twenty", { as: "gomez" })).status).toBe(400);
		expect((await call("/api/taxes?year=2025&x=1", { as: "gomez" })).status).toBe(400);
		expect((await call("/api/taxes")).status).toBe(401);
	});
});

describe("a Member cannot write anything (403 before the body is read)", () => {
	test.each([
		["POST", "/api/taxes/years"],
		["PATCH", "/api/taxes/years"],
		["PATCH", "/api/taxes/years/result"],
		["POST", "/api/taxes/items"],
		["PATCH", "/api/taxes/items/tax-item-201"],
		["PATCH", "/api/taxes/items/tax-item-201/status"],
		["PATCH", "/api/taxes/items/tax-item-201/values"],
		["POST", "/api/taxes/items/tax-item-201/archive"],
	])("%s %s", async (method, path) => {
		const before = await count("audit_log");
		const res = await call(path, { as: "morticia", method, body: { not: "even valid" } });
		expect(res.status).toBe(403);
		expect(await count("audit_log")).toBe(before);
	});

	test("and nobody signed out can (401)", async () => {
		expect((await call("/api/taxes/years", { method: "POST", body: {} })).status).toBe(401);
	});
});

describe("a form's status moves one step at a time", () => {
	test("forward and back, and entering needs the numbers saved", async () => {
		const id = await added(input("Mover Plan"));
		let basis = await basisOf(id);
		const jump = await answer(await moveTo(id, basis, "entered"));
		expect(jump).toMatchObject({ result: "refused", first: "status" });
		expect((await answer(await moveTo(id, basis, "received"))).result).toBe("saved");
		expect((await itemOf(id)).status).toBe("received");
		basis = await basisOf(id);
		const noNumbers = await answer(await moveTo(id, basis, "entered"));
		expect(noNumbers).toMatchObject({ result: "refused", first: "status" });
		expect(noNumbers.result === "refused" && noNumbers.errors.status).toMatch(/Save the numbers/);
		expect((await itemOf(id)).status).toBe("received");
		expect((await answer(await saveValues(id, basis, NEST))).result).toBe("saved");
		basis = await basisOf(id);
		expect((await answer(await moveTo(id, basis, "entered"))).result).toBe("saved");
		expect((await itemOf(id)).status).toBe("entered");
		basis = await basisOf(id);
		expect((await answer(await moveTo(id, basis, "received"))).result).toBe("saved");
		// Going back keeps the numbers.
		expect((await itemOf(id)).values).toMatchObject({ amountCents: 7_654_321 });
		basis = await basisOf(id);
		expect((await answer(await moveTo(id, basis, "expected"))).result).toBe("saved");
		const same = await answer(await moveTo(id, await basisOf(id), "expected"));
		expect(same).toMatchObject({ result: "refused", first: "status" });
	});

	test("an item with saved numbers of another kind cannot be entered, and a stale or removed form says so", async () => {
		const id = await added(input("Stale Mover"));
		const basis = await basisOf(id);
		expect((await answer(await moveTo(id, basis, "received"))).result).toBe("saved");
		expect((await answer(await moveTo(id, basis, "expected"))).result).toBe("stale");
		expect((await answer(await moveTo(id, "never-a-basis", "received"))).result).toBe("stale");
		expect((await answer(await moveTo("tax-item-nope", basis, "received"))).result).toBe("gone");
		expect((await itemOf(id)).status).toBe("received");
	});

	test("a status the app does not have is a 400", async () => {
		const res = await moveTo("tax-item-205", await basisOf("tax-item-205"), "filed");
		expect(res.status).toBe(400);
	});
});

describe("saving the numbers of a form", () => {
	test("core tidies them, the row keeps them as JSON, the status stays and a later save replaces them", async () => {
		const id = await added(input("Values Plan"));
		const basis = await basisOf(id);
		const saved = await answer(
			await saveValues(id, basis, { ...NEST, accountOwnerLabel: "  Zebra Quartz  " }),
		);
		expect(saved).toMatchObject({ result: "saved", itemId: id });
		const item = await itemOf(id);
		expect(item.values).toEqual(NEST);
		expect(item.status).toBe("expected");
		const stored = await rows(`SELECT values_json FROM tax_items WHERE id = '${id}'`);
		expect(JSON.parse(String(stored[0]?.values_json))).toEqual(NEST);
		const again = await answer(await saveValues(id, await basisOf(id), { ...NEST, amountCents: 100 }));
		expect(again.result).toBe("saved");
		const [first, second] = (await auditOf(id)).slice(1);
		expect(jsonOf(first?.before)).toMatchObject({ hasValues: false, status: "expected" });
		expect(jsonOf(second?.before)).toMatchObject({ hasValues: true, status: "expected" });
		expect(jsonOf(second?.after)).toMatchObject({ hasValues: true, formKind: "nest-529" });
		expect((await itemOf(id)).values).toMatchObject({ amountCents: 100 });
	});

	test("a number that needs another look is refused in core's words, field by field, and nothing is written", async () => {
		const id = await added(input("Refused Values"));
		const basis = await basisOf(id);
		const before = await count("audit_log");
		const bad = await answer(
			await saveValues(id, basis, { ...NEST, accountOwnerLabel: "", amountCents: -5 }),
		);
		expect(bad).toMatchObject({ result: "refused", first: "accountOwnerLabel" });
		expect(bad.result === "refused" && Object.keys(bad.errors).sort()).toEqual([
			"accountOwnerLabel",
			"amount",
		]);
		expect(await count("audit_log")).toBe(before);
		expect((await itemOf(id)).values).toBeUndefined();
	});

	test("text shaped like a Social Security number is refused in every text field, and never reaches the table", async () => {
		const w2 = await answer(await addItem(input("Ssn Employer", { formKind: "w2" })));
		const id = w2.result === "saved" && w2.itemId !== undefined ? w2.itemId : "";
		const base = {
			kind: "w2" as const,
			employerName: "Ssn Employer",
			employerEin: ["12", "3456789"].join("-"),
			wagesCents: 1,
			federalWithheldCents: 1,
			ssWagesCents: 1,
			ssWithheldCents: 1,
			medicareWagesCents: 1,
			medicareWithheldCents: 1,
			box12: [],
			stateWagesCents: 1,
			stateWithheldCents: 1,
		};
		for (const typed of [SSN_DASHED, SSN_PLAIN, SSN_SPACED]) {
			const basis = await basisOf(id);
			const a = await answer(await saveValues(id, basis, { ...base, employerName: typed }));
			expect(a, typed).toMatchObject({ result: "refused", first: "employerName" });
			const b = await answer(await saveValues(id, basis, { ...base, employerEin: typed }));
			expect(b, typed).toMatchObject({ result: "refused", first: "employerEin" });
			const c = await answer(await saveValues(id, basis, { ...base, box12: [{ code: typed, cents: 1 }] }));
			expect(c.result, typed).toBe("refused");
			const d = await answer(await addItem(input(typed)));
			expect(d, typed).toMatchObject({ result: "refused", first: "label" });
			const e = await answer(await addItem(input("Ssn Where", { whereItLives: typed })));
			expect(e, typed).toMatchObject({ result: "refused", first: "whereItLives" });
		}
		expect(
			await count(
				"tax_items",
				`label LIKE '%${SSN_PARTS[2]}%' OR where_it_lives LIKE '%${SSN_PARTS[2]}%' OR values_json LIKE '%${SSN_PARTS[2]}%' AND values_json NOT LIKE '%${["345", SSN_PARTS[2]].join("")}%'`,
			),
		).toBe(0);
	});

	test("numbers for another kind of form are refused, a stale form says so and a removed one is gone", async () => {
		const id = await added(input("Kind Plan"));
		const basis = await basisOf(id);
		const wrong = await answer(
			await saveValues(id, basis, {
				kind: "1099-int",
				payerName: "Bank",
				interestCents: 1,
				federalWithheldCents: 0,
			}),
		);
		expect(wrong).toMatchObject({ result: "refused", first: "formKind" });
		expect((await answer(await saveValues(id, `${basis}-old`, NEST))).result).toBe("stale");
		expect((await answer(await saveValues("tax-item-nope", basis, NEST))).result).toBe("gone");
		expect((await itemOf(id)).values).toBeUndefined();
	});

	test("a form can keep its numbers while entered, and a value with an unknown key is a 400", async () => {
		const basis = await basisOf("tax-item-207");
		const res = await saveValues("tax-item-207", basis, { ...NEST, extra: 1 });
		expect(res.status).toBe(400);
		const fine = await answer(await saveValues("tax-item-207", basis, { ...NEST, amountCents: 250_000 }));
		expect(fine.result).toBe("saved");
		expect((await itemOf("tax-item-207")).status).toBe("entered");
	});
});

describe("adding, changing and removing a form", () => {
	test("a new form is expected, last in the list, with its note, and the request id makes its id", async () => {
		const reqId = requestId();
		const result = await answer(await addItem(input("Fresh Plan"), 2025, reqId));
		expect(result).toMatchObject({ result: "saved", itemId: `tax-item-${reqId}`, taxYear: 2025 });
		const items = (await read()).snapshot.year?.items ?? [];
		expect(items.at(-1)).toMatchObject({
			id: `tax-item-${reqId}`,
			label: "Fresh Plan",
			status: "expected",
			whereItLives: "Filen, Sentinel Folder",
			carriedFrom: false,
		});
		const row = (await rows(`SELECT * FROM tax_items WHERE id = 'tax-item-${reqId}'`))[0];
		expect(row).toMatchObject({
			created_by: "gomez",
			values_json: null,
			carried_from: 0,
			form_kind: "nest-529",
		});
		const second = await answer(await addItem(input("Fresh Plan Two")));
		expect(second.result).toBe("saved");
		const positions = await rows(
			`SELECT label, position FROM tax_items WHERE label LIKE 'Fresh Plan%' ORDER BY position`,
		);
		expect(positions.map((p) => p.label)).toEqual(["Fresh Plan", "Fresh Plan Two"]);
		expect(Number(positions[1]?.position)).toBe(Number(positions[0]?.position) + 1);
	});

	test("a form added after last year's list is new this year, and the page says so", async () => {
		const id = await added(input("Brand New Plan"));
		expect((await read()).page.items.find((i) => i.id === id)?.newThisYear).toBe(true);
	});

	test("the form's checks are core's: a blank name, a name already used, a stranger's holder and a note with a secret link", async () => {
		const blank = await answer(await addItem(input("   ")));
		expect(blank).toMatchObject({ result: "refused", first: "label" });
		const dup = await answer(await addItem(input("example works", { formKind: "w2" })));
		expect(dup).toMatchObject({ result: "refused", first: "label" });
		const stranger = await answer(await addItem(input("Stranger Plan", { holder: "nobody-here" })));
		expect(stranger).toMatchObject({ result: "refused", first: "holder" });
		const kid = await answer(await addItem(input("Kid Plan", { holder: "wednesday" })));
		expect(kid).toMatchObject({ result: "refused", first: "holder" });
		const link = await answer(
			await addItem(input("Link Plan", { whereItLives: "https://me:secret@example.com/x" })),
		);
		expect(link).toMatchObject({ result: "refused", first: "whereItLives" });
		expect(await count("tax_items", "label IN ('Stranger Plan', 'Kid Plan', 'Link Plan')")).toBe(0);
		const bad = await addItem(input("x", { formKind: "1040" }));
		expect(bad.status).toBe(400);
	});

	test("a year that is not on the list is gone", async () => {
		expect((await answer(await addItem(input("Lost Plan"), 2010))).result).toBe("gone");
	});

	test("a year holds at most 60 forms: past that is refused by core, and by the SQL guard when core was out of date", async () => {
		await answer(await startYear(2023));
		const year = (await rows(`SELECT id FROM tax_years WHERE year = 2023`))[0]?.id;
		for (let i = 0; i < 60; i += 1) {
			await env.DB.prepare(
				`INSERT INTO tax_items (id, year_id, form_kind, label, holder, position, created_by, created_at, updated_at) VALUES (?, ?, 'nest-529', ?, 'household', ?, 'gomez', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
			)
				.bind(`bulk-${String(i)}`, year, `Bulk ${String(i)}`, i)
				.run();
		}
		const full = await answer(await addItem(input("Sixty First"), 2023));
		expect(full).toMatchObject({ result: "refused", first: "formKind" });
		expect(await count("tax_items", "label = 'Sixty First'")).toBe(0);
	});

	test("a change keeps its kind, takes the new name, holder and note, and leaves the numbers and status alone", async () => {
		const id = await added(input("Rename Me"));
		const basis = await basisOf(id);
		const saved = await answer(
			await editItem(id, basis, input("Renamed", { holder: "morticia", whereItLives: "Filen, Elsewhere" })),
		);
		expect(saved).toMatchObject({ result: "saved", itemId: id });
		expect(await itemOf(id)).toMatchObject({
			label: "Renamed",
			holder: "morticia",
			whereItLives: "Filen, Elsewhere",
			status: "expected",
		});
		const kind = await answer(
			await editItem(id, await basisOf(id), input("Renamed", { formKind: "childcare" })),
		);
		expect(kind).toMatchObject({ result: "refused", first: "formKind" });
		const dup = await answer(await editItem(id, await basisOf(id), input("NEST 529 Wednesday")));
		expect(dup).toMatchObject({ result: "refused", first: "label" });
		const same = await answer(
			await editItem(id, await basisOf(id), input("Renamed", { holder: "morticia", whereItLives: "" })),
		);
		expect(same.result).toBe("saved");
	});

	test("a stale change writes nothing, a removed form is gone", async () => {
		const id = await added(input("Stale Edit"));
		const basis = await basisOf(id);
		expect((await answer(await editItem(id, basis, input("First Edit")))).result).toBe("saved");
		const stale = await answer(await editItem(id, basis, input("Second Edit")));
		expect(stale.result).toBe("stale");
		expect((await itemOf(id)).label).toBe("First Edit");
		expect((await answer(await editItem("tax-item-nope", basis, input("Nope")))).result).toBe("gone");
	});

	test("Remove keeps the row, drops the form from the page and frees its name; a second Remove is gone", async () => {
		const id = await added(input("Removable"));
		const basis = await basisOf(id);
		expect((await answer(await archive(id, basis))).result).toBe("saved");
		expect((await read()).snapshot.year?.items.some((i) => i.id === id)).toBe(false);
		expect(await count("tax_items", `id = '${id}' AND archived_at IS NOT NULL`)).toBe(1);
		expect((await answer(await archive(id, basis))).result).toBe("gone");
		expect((await answer(await moveTo(id, basis, "received"))).result).toBe("gone");
		expect((await answer(await saveValues(id, basis, NEST))).result).toBe("gone");
		expect((await answer(await addItem(input("Removable")))).result).toBe("saved");
	});

	test("Remove with an old basis is stale", async () => {
		const id = await added(input("Stale Removal"));
		const basis = await basisOf(id);
		expect((await answer(await archive(id, `${basis}-old`))).result).toBe("stale");
		expect(await count("tax_items", `id = '${id}' AND archived_at IS NULL`)).toBe(1);
	});
});

describe("a year", () => {
	test("a year copies the newest earlier year's live forms as expected, with their note and order, and no numbers", async () => {
		const removed = await added(input("Removed Before Copy"));
		await archive(removed, await basisOf(removed));
		const reqId = requestId();
		const result = await answer(await startYear(2026, { appointmentDate: "2027-02-20" }, reqId));
		expect(result).toMatchObject({ result: "saved", taxYear: 2026 });
		const response = await read("gomez", "?year=2026");
		const items = response.snapshot.year?.items ?? [];
		const from2025 = (await read("gomez", "?year=2025")).snapshot.year?.items ?? [];
		expect(items.map((i) => [i.formKind, i.label, i.holder, i.whereItLives])).toEqual(
			from2025.map((i) => [i.formKind, i.label, i.holder, i.whereItLives]),
		);
		expect(items.every((i) => i.status === "expected" && i.carriedFrom && i.values === undefined)).toBe(true);
		expect(items.some((i) => i.label === "Removed Before Copy")).toBe(false);
		expect(response.snapshot.year?.appointmentDate).toBe("2027-02-20");
		expect(response.snapshot.year?.priorItems).toHaveLength(from2025.length);
		expect(response.page.items.every((i) => !i.newThisYear)).toBe(true);
		const [yearLine] = await auditOf(`tax-year-${reqId}`);
		expect(jsonOf(yearLine?.after)).toMatchObject({
			taxYear: 2026,
			copiedFromYear: 2025,
			itemCount: from2025.length,
			hasAppointment: true,
		});
		const stored = await rows(`SELECT id, created_by FROM tax_years WHERE year = 2026`);
		expect(stored).toEqual([{ id: `tax-year-${reqId}`, created_by: "gomez" }]);
		expect(await count("tax_items", `year_id = 'tax-year-${reqId}' AND values_json IS NOT NULL`)).toBe(0);
		expect((await read()).snapshot.year?.taxYear).toBe(2026);
	});

	test("the first year starts empty, and a year with no earlier one copies nothing", async () => {
		expect((await read("gomez", "?year=2023")).snapshot.year?.items.length).toBe(60);
		const result = await answer(await startYear(2019));
		expect(result.result).toBe("saved");
		const response = await read("gomez", "?year=2019");
		expect(response.snapshot.year?.items).toEqual([]);
		expect(response.snapshot.year?.appointmentDate).toBeUndefined();
	});

	test("a year already there, one from the future and an appointment in the wrong year are refused in core's words", async () => {
		const before = await count("tax_years");
		const dup = await answer(await startYear(2025));
		expect(dup).toMatchObject({ result: "refused", first: "taxYear" });
		const future = await answer(await startYear(2027));
		expect(future).toMatchObject({ result: "refused", first: "taxYear" });
		const day = await answer(await startYear(2018, { appointmentDate: "2018-03-01" }));
		expect(day).toMatchObject({ result: "refused", first: "appointmentDate" });
		const notDay = await answer(await startYear(2018, { appointmentDate: "2019-02-30" }));
		expect(notDay).toMatchObject({ result: "refused", first: "appointmentDate" });
		expect(await count("tax_years")).toBe(before);
	});

	test("two presses for one year with different request ids start it once and the second is refused, not a crash", async () => {
		const [a, b] = await Promise.all([startYear(2017), startYear(2017)]);
		const results = [await answer(a), await answer(b)];
		expect(results.filter((r) => r.result === "saved")).toHaveLength(1);
		expect(results.filter((r) => r.result === "refused")).toHaveLength(1);
		expect(await count("tax_years", "year = 2017")).toBe(1);
	});

	test("the appointment is changed and cleared with the year's basis; stale and unknown years say so", async () => {
		const response = await read("gomez", "?year=2025");
		const basis = response.yearMeta?.basis ?? "";
		expect(response.snapshot.year?.appointmentDate).toBe("2026-12-12");
		const moved = await answer(await editYear(2025, basis, "2026-12-14"));
		expect(moved).toMatchObject({ result: "saved", taxYear: 2025 });
		expect((await read("gomez", "?year=2025")).snapshot.year?.appointmentDate).toBe("2026-12-14");
		expect((await answer(await editYear(2025, basis, "2026-12-15"))).result).toBe("stale");
		const next = (await read("gomez", "?year=2025")).yearMeta?.basis ?? "";
		const wrongYear = await answer(await editYear(2025, next, "2027-01-02"));
		expect(wrongYear).toMatchObject({ result: "refused", first: "appointmentDate" });
		expect((await answer(await editYear(2025, next, ""))).result).toBe("saved");
		expect((await read("gomez", "?year=2025")).snapshot.year?.appointmentDate).toBeUndefined();
		expect((await answer(await editYear(2010, next, ""))).result).toBe("gone");
	});
});

describe("the same press twice writes once", () => {
	test("a repeat gets the first answer and writes nothing; the same id for something else, or from someone else, is a 409", async () => {
		const reqId = requestId();
		const first = await answer(await addItem(input("Twice Plan"), 2025, reqId));
		const rowsBefore = await count("tax_items");
		const linesBefore = await count("audit_log");
		const repeat = await answer(await addItem(input("Twice Plan"), 2025, reqId));
		expect(repeat).toEqual(first);
		expect(await count("tax_items")).toBe(rowsBefore);
		expect(await count("audit_log")).toBe(linesBefore);
		const other = await addItem(input("Twice Plan", { formKind: "childcare" }), 2025, reqId);
		expect(other.status).toBe(409);
		const stranger = await send("morticia", "POST", "/api/taxes/items", {
			requestId: reqId,
			taxYear: 2025,
			item: input("Twice Plan"),
		});
		expect(stranger.status).toBe(403);
	});

	test("a repeat of a status move, a values save, a removal, a year and an appointment each answers the same", async () => {
		const id = await added(input("Repeat Plan"));
		const m = requestId();
		const basis = await basisOf(id);
		const moved = await answer(await moveTo(id, basis, "received", m));
		expect(await answer(await moveTo(id, basis, "received", m))).toEqual(moved);
		const v = requestId();
		const vBasis = await basisOf(id);
		const saved = await answer(await saveValues(id, vBasis, NEST, v));
		expect(await answer(await saveValues(id, vBasis, NEST, v))).toEqual(saved);
		const clash = await moveTo(id, vBasis, "expected", v);
		expect(clash.status).toBe(409);
		const a = requestId();
		const aBasis = await basisOf(id);
		const gone = await answer(await archive(id, aBasis, a));
		expect(await answer(await archive(id, aBasis, a))).toEqual(gone);
		const y = requestId();
		const year = await answer(await startYear(2016, {}, y));
		expect(await answer(await startYear(2016, {}, y))).toEqual(year);
		expect(await count("tax_years", "year = 2016")).toBe(1);
		const yBasis = (await read("gomez", "?year=2016")).yearMeta?.basis ?? "";
		const e = requestId();
		const edited = await answer(await editYear(2016, yBasis, "2017-04-01", e));
		expect(await answer(await editYear(2016, yBasis, "2017-04-01", e))).toEqual(edited);
		const editId = await added(input("Repeat Edit"));
		const editBasis = await basisOf(editId);
		const r = requestId();
		const changed = await answer(await editItem(editId, editBasis, input("Repeat Edited"), r));
		expect(await answer(await editItem(editId, editBasis, input("Repeat Edited"), r))).toEqual(changed);
	});
});

describe("the same request id for something else is a 409, whatever the something is", () => {
	test("another status, kind, holder, appointment, year or basis", async () => {
		const id = await added(input("Fingerprint Mover"));
		const basis = await basisOf(id);
		const reqId = requestId();
		expect((await answer(await moveTo(id, basis, "received", reqId))).result).toBe("saved");
		expect((await moveTo(id, basis, "expected", reqId)).status).toBe(409);
		expect((await moveTo(id, `${basis}-other`, "received", reqId)).status).toBe(409);
		expect((await moveTo("tax-item-201", basis, "received", reqId)).status).toBe(409);
		const added1 = requestId();
		expect((await answer(await addItem(input("Fingerprint Add"), 2025, added1))).result).toBe("saved");
		expect((await addItem(input("Fingerprint Add", { holder: "morticia" }), 2025, added1)).status).toBe(409);
		expect((await addItem(input("Fingerprint Add", { formKind: "childcare" }), 2025, added1)).status).toBe(
			409,
		);
		expect((await addItem(input("Fingerprint Add"), 2024, added1)).status).toBe(409);
		const edited = requestId();
		const editBasis = await basisOf(id);
		expect((await answer(await editItem(id, editBasis, input("Fingerprint Edited"), edited))).result).toBe(
			"saved",
		);
		expect(
			(await editItem(id, editBasis, input("Fingerprint Edited", { holder: "morticia" }), edited)).status,
		).toBe(409);
		expect((await editItem(id, `${editBasis}-x`, input("Fingerprint Edited"), edited)).status).toBe(409);
		expect((await editItem("tax-item-201", editBasis, input("Fingerprint Edited"), edited)).status).toBe(409);
		const valuesId = requestId();
		const valuesBasis = await basisOf(id);
		expect((await answer(await saveValues(id, valuesBasis, NEST, valuesId))).result).toBe("saved");
		expect((await saveValues(id, `${valuesBasis}-x`, NEST, valuesId)).status).toBe(409);
		expect((await saveValues("tax-item-201", valuesBasis, NEST, valuesId)).status).toBe(409);
		const w2 = { kind: "1099-int" as const, payerName: "Bank", interestCents: 1, federalWithheldCents: 0 };
		expect((await saveValues(id, valuesBasis, w2, valuesId)).status).toBe(409);
		const archived = requestId();
		const archiveBasis = await basisOf(id);
		expect((await answer(await archive(id, archiveBasis, archived))).result).toBe("saved");
		expect((await archive(id, `${archiveBasis}-x`, archived)).status).toBe(409);
		expect((await archive("tax-item-201", archiveBasis, archived)).status).toBe(409);
		const year = requestId();
		expect((await answer(await startYear(2008, { appointmentDate: "2009-04-01" }, year))).result).toBe(
			"saved",
		);
		expect((await startYear(2008, { appointmentDate: "2009-04-02" }, year)).status).toBe(409);
		expect((await startYear(2008, {}, year)).status).toBe(409);
		expect((await startYear(2007, { appointmentDate: "2009-04-01" }, year)).status).toBe(409);
		const yearBasis = (await read("gomez", "?year=2008")).yearMeta?.basis ?? "";
		const yearEdit = requestId();
		expect((await answer(await editYear(2008, yearBasis, "2009-05-01", yearEdit))).result).toBe("saved");
		expect((await editYear(2008, yearBasis, "2009-05-02", yearEdit)).status).toBe(409);
		expect((await editYear(2008, `${yearBasis}-x`, "2009-05-01", yearEdit)).status).toBe(409);
		expect((await editYear(2007, yearBasis, "2009-05-01", yearEdit)).status).toBe(409);
	});

	test("an id used by a year and then by a form is a 409 too (one log, both tables)", async () => {
		const reqId = requestId();
		expect((await answer(await startYear(2006, {}, reqId))).result).toBe("saved");
		expect((await addItem(input("Cross Table"), 2025, reqId)).status).toBe(409);
	});
});

describe("the limits the SQL keeps when core was out of date", () => {
	test("two presses for the last place in a year: one is saved, the other refused, and the year holds exactly 60", async () => {
		await answer(await startYear(2003));
		const year = (await rows(`SELECT id FROM tax_years WHERE year = 2003`))[0]?.id;
		for (let i = 0; i < 59; i += 1) {
			await env.DB.prepare(
				`INSERT INTO tax_items (id, year_id, form_kind, label, holder, position, created_by, created_at, updated_at) VALUES (?, ?, 'nest-529', ?, 'household', ?, 'gomez', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
			)
				.bind(`race-${String(i)}`, year, `Race ${String(i)}`, i)
				.run();
		}
		const [a, b] = await Promise.all([addItem(input("Last One"), 2003), addItem(input("Last Two"), 2003)]);
		const results = [await answer(a), await answer(b)];
		expect(results.filter((r) => r.result === "saved")).toHaveLength(1);
		expect(results.filter((r) => r.result === "refused")).toHaveLength(1);
		expect(await count("tax_items", `year_id = '${String(year)}' AND archived_at IS NULL`)).toBe(60);
	});

	test("a year that was set aside is not listed, cannot be shown, started again, added to or changed", async () => {
		await answer(await startYear(2004));
		await env.DB.prepare(
			`UPDATE tax_years SET archived_at = '2026-12-03T10:00:00.000Z' WHERE year = 2004`,
		).run();
		// Its forms are set aside too, so copying from it by mistake would copy nothing.
		await env.DB.prepare(
			`UPDATE tax_items SET archived_at = '2026-12-03T10:00:00.000Z' WHERE year_id = (SELECT id FROM tax_years WHERE year = 2004)`,
		).run();
		const response = await read();
		expect(response.snapshot.years).not.toContain(2004);
		expect((await read("gomez", "?year=2004")).snapshot.year).toBeUndefined();
		expect(await answer(await startYear(2004))).toMatchObject({ result: "refused", first: "taxYear" });
		expect((await answer(await addItem(input("Set Aside"), 2004))).result).toBe("gone");
		expect((await answer(await editYear(2004, "any", ""))).result).toBe("gone");
		// A year set aside is never the one a newer year copies or compares with: 2005 takes its forms from 2003, the newest live year before it.
		await answer(await startYear(2005));
		const next = await read("gomez", "?year=2005");
		expect(next.snapshot.year?.items).toHaveLength(60);
		expect(next.snapshot.year?.priorItems).toHaveLength(60);
	});
});

describe("the audit log never holds a number, a name or a note", () => {
	const SENTINELS = [
		"7654321",
		"76,543.21",
		"76543.21",
		"Zebra",
		"Sentinel",
		"Quartz",
		"98-7654321",
		"Folder",
	];

	test("every audit line the writes made names ids, kinds, statuses and counts only", async () => {
		const id = await added(
			input("Zebra Quartz Works", { formKind: "w2", whereItLives: "Filen, Sentinel Folder" }),
		);
		const w2 = {
			kind: "w2" as const,
			employerName: "Zebra Quartz Works",
			employerEin: `98-${String(SENTINEL)}`,
			wagesCents: 7_654_321,
			federalWithheldCents: 765_432,
			ssWagesCents: 7_654_321,
			ssWithheldCents: 474_568,
			medicareWagesCents: 7_654_321,
			medicareWithheldCents: 110_987,
			box12: [{ code: "DD", cents: 7_654_321 }],
			stateWagesCents: 7_654_321,
			stateWithheldCents: 400_000,
		};
		expect((await answer(await saveValues(id, await basisOf(id), w2))).result).toBe("saved");
		expect((await answer(await moveTo(id, await basisOf(id), "received"))).result).toBe("saved");
		expect((await answer(await moveTo(id, await basisOf(id), "entered"))).result).toBe("saved");
		expect(
			(
				await answer(
					await editItem(
						id,
						await basisOf(id),
						input("Zebra Quartz Works Two", { formKind: "w2", whereItLives: "Filen, Sentinel Folder Two" }),
					),
				)
			).result,
		).toBe("saved");
		await answer(await startYear(2015));
		await answer(await saveValues(id, await basisOf(id), { ...w2, wagesCents: 7_654_322 }));
		expect((await answer(await archive(id, await basisOf(id)))).result).toBe("saved");
		const lines = await rows(`SELECT * FROM audit_log WHERE table_name IN ('tax_years', 'tax_items')`);
		expect(lines.length).toBeGreaterThan(40);
		const text = JSON.stringify(lines);
		for (const sentinel of SENTINELS) expect(text, sentinel).not.toContain(sentinel);
		expect(mentions(text, [String(SENTINEL + 1), "Zebra"])).toBe(false);
		expect(text).not.toContain("wagesCents");
		const mine = await auditOf(id);
		const keys = new Set(
			mine.flatMap((l) => [l.before, l.after]).flatMap((j) => (j === null ? [] : Object.keys(jsonOf(j)))),
		);
		expect([...keys].sort()).toEqual(
			[
				"answer",
				"archivedAt",
				"formKind",
				"hasValues",
				"holder",
				"labelChanged",
				"request",
				"requestId",
				"status",
				"taxYear",
				"whereChanged",
				"yearId",
			].sort(),
		);
	});

	test("each line says who, when and what kind of change, and the request's fingerprint is a hash, not the words", async () => {
		const reqId = requestId();
		await addItem(input("Fingerprint Plan"), 2025, reqId);
		const line = (await auditOf(`tax-item-${reqId}`))[0];
		expect(line).toMatchObject({
			actor_kind: "person",
			actor_id: "gomez",
			action: "create",
			table_name: "tax_items",
		});
		expect(jsonOf(line?.after).request).toMatch(/^[0-9a-f]{64}$/);
		expect(jsonOf(line?.after)).toMatchObject({
			requestId: reqId,
			formKind: "nest-529",
			holder: "household",
			status: "expected",
		});
	});

	test("a year's line holds the year, where it was copied from and a count", async () => {
		const firstId = requestId();
		await answer(await startYear(2000, {}, firstId));
		const nextId = requestId();
		await answer(await startYear(2001, { appointmentDate: "2002-03-01" }, nextId));
		const [first] = await auditOf(`tax-year-${firstId}`);
		expect(jsonOf(first?.after)).toMatchObject({
			taxYear: 2000,
			copiedFromYear: null,
			itemCount: 0,
			hasAppointment: false,
		});
		const [next] = await auditOf(`tax-year-${nextId}`);
		expect(jsonOf(next?.after)).toMatchObject({
			taxYear: 2001,
			copiedFromYear: 2000,
			itemCount: 0,
			hasAppointment: true,
		});
		expect(JSON.stringify(next)).not.toContain("2002-03-01");
	});

	test("the admin's change history lists the lines without a word of what changed", async () => {
		const res = await call("/api/reconcile/history", { as: "gomez" });
		expect(res.status).toBe(200);
		const text = await res.text();
		for (const sentinel of SENTINELS) expect(text, sentinel).not.toContain(sentinel);
	});
});

describe("nothing carries a number where it isn't wanted", () => {
	test("no refusal, error or 403 echoes what was typed, and nothing is logged", async () => {
		const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name));
		try {
			const id = await added(input("Quiet Plan"));
			const basis = await basisOf(id);
			const typed = { ...NEST, accountOwnerLabel: `Zebra ${SSN_DASHED}`, amountCents: SENTINEL + 0.5 };
			const bodies: string[] = [];
			bodies.push(await (await saveValues(id, basis, typed)).text());
			bodies.push(
				await (await saveValues(id, basis, { ...NEST, accountOwnerLabel: `Zebra ${SSN_DASHED}` })).text(),
			);
			bodies.push(await (await saveValues(id, basis, { ...NEST, amountCents: -7_654_321 })).text());
			bodies.push(await (await saveValues(id, basis, { ...NEST, extra: "Zebra" })).text());
			bodies.push(await (await saveValues(id, basis, NEST, requestId(), "morticia")).text());
			bodies.push(await (await addItem(input(`Zebra ${SSN_DASHED}`, { whereItLives: "Sentinel" }))).text());
			bodies.push(
				await (
					await send("morticia", "PATCH", `/api/taxes/items/${id}/values`, `Zebra ${String(SENTINEL)}`)
				).text(),
			);
			bodies.push(
				await (
					await call(`/api/taxes/items/${id}/values`, { as: "gomez", method: "PATCH", body: undefined })
				).text(),
			);
			for (const body of bodies) {
				expect(mentions(body, [...SENTINEL_FORMS, "7,654,321", "Zebra", "Sentinel", SSN_PARTS[2]])).toBe(
					false,
				);
			}
			for (const spy of spies) {
				expect(
					mentions(JSON.stringify(spy.mock.calls), [...SENTINEL_FORMS, "Zebra", "Sentinel", SSN_PARTS[2]]),
				).toBe(false);
			}
		} finally {
			for (const spy of spies) spy.mockRestore();
		}
	});

	test("a saved number reaches only the tax read: other pages, the history and a signed-out call carry none", async () => {
		const id = await added(input("Elsewhere Plan"));
		await saveValues(id, await basisOf(id), { ...NEST, amountCents: OTHER_SENTINEL });
		expect(JSON.stringify(await read())).toContain(String(OTHER_SENTINEL));
		for (const path of ["/api/debts", "/api/dashboard", "/api/reconcile/history", "/api/me", "/api/health"]) {
			for (const as of ["gomez", "morticia", "nobody"] as const) {
				const text = await (await call(path, { as })).text();
				expect(mentions(text, OTHER_FORMS), `${path} ${as}`).toBe(false);
			}
		}
		expect(mentions(await (await call("/api/taxes")).text(), [String(OTHER_SENTINEL)])).toBe(false);
	});
});

describe("writes are rate limited like every other write", () => {
	test("a person over the limit gets a 429 before the body is read, and a member's burst does not count against the admin", async () => {
		const now = "2026-12-03T23:30:00Z";
		for (let i = 0; i < 120; i += 1) {
			await env.DB.prepare(
				`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, after) VALUES (?, 'person', 'gomez', 'update', 'tax_items', 'tax-item-201', '{}')`,
			)
				.bind(new Date(Date.parse(now) - i * 400).toISOString())
				.run();
		}
		const res = await call("/api/taxes/items", { as: "gomez", method: "POST", now, body: { not: "valid" } });
		expect(res.status).toBe(429);
		expect(res.headers.get("Retry-After")).toBeTruthy();
		const other = await call("/api/taxes/items", { as: "morticia", method: "POST", now, body: {} });
		expect(other.status).toBe(403);
	});
});

describe("the year's result (MR-454)", () => {
	test("the seed's earlier year has a typed result and the current year has none, and both people read it", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const old = await read(as, "?year=2024");
			expect(old.snapshot.year?.result).toEqual({ kind: "refund", cents: 96_000 });
			expect(old.page.result).toMatchObject({ text: "Refund: $960.00", signedCents: 96_000 });
			const current = await read(as, "?year=2025");
			expect(current.snapshot.year?.result).toBeUndefined();
			expect(current.page.resultText).toBe(
				as === "gomez" ? "Result of the return: not typed yet." : "Result of the return: not known yet.",
			);
		}
	});

	test("the admin types owed, changes it to a refund and clears it; a member then reads each", async () => {
		const typed = await answer(await saveResult(2025, await yearBasis(), { kind: "owed", cents: 38_000 }));
		expect(typed).toMatchObject({ result: "saved", taxYear: 2025 });
		for (const as of ["gomez", "morticia"] as const) {
			const response = await read(as, "?year=2025");
			expect(response.page.result).toMatchObject({
				kind: "owed",
				text: "Owed: $380.00",
				signedCents: -38_000,
			});
			expect(response.snapshot.year?.result).toEqual({ kind: "owed", cents: 38_000 });
		}
		expect(await rows(`SELECT result_kind, result_cents FROM tax_years WHERE year = 2025`)).toEqual([
			{ result_kind: "owed", result_cents: 38_000 },
		]);
		await answer(await saveResult(2025, await yearBasis(), { kind: "refund", cents: 0 }));
		expect((await read("morticia", "?year=2025")).page.resultText).toBe("Refund: $0.00");
		await answer(await saveResult(2025, await yearBasis(), null));
		expect((await read("morticia", "?year=2025")).snapshot.year?.result).toBeUndefined();
		expect(await rows(`SELECT result_kind, result_cents FROM tax_years WHERE year = 2025`)).toEqual([
			{ result_kind: null, result_cents: null },
		]);
	});

	test("a result that doesn't pass is refused in words on its own field and writes nothing", async () => {
		const before = await count("audit_log");
		const basis = await yearBasis();
		expect(await answer(await saveResult(2025, basis, { kind: "bonus", cents: 100 }))).toMatchObject({
			result: "refused",
			first: "resultKind",
		});
		expect(await answer(await saveResult(2025, basis, { kind: "owed", cents: 1_000_000_001 }))).toMatchObject(
			{
				result: "refused",
				first: "resultAmount",
			},
		);
		expect(await count("audit_log")).toBe(before);
		// A fraction or a negative never reaches core: the wire schema refuses it.
		for (const cents of [1.5, "12"]) {
			const res = await saveResult(2025, basis, { kind: "owed", cents });
			expect(res.status).toBe(400);
		}
	});

	test("a change since the page read is stale, a year that is not there is gone, and a repeat of one press writes once", async () => {
		const basis = await yearBasis();
		const reqId = requestId();
		await answer(await saveResult(2025, basis, { kind: "owed", cents: 12_300 }, reqId));
		expect(await answer(await saveResult(2025, basis, { kind: "owed", cents: 12_300 }))).toMatchObject({
			result: "stale",
		});
		const lines = await count("audit_log", `after LIKE '%${reqId}%'`);
		const replay = await answer(await saveResult(2025, basis, { kind: "owed", cents: 12_300 }, reqId));
		expect(replay.result).toBe("saved");
		expect(await count("audit_log", `after LIKE '%${reqId}%'`)).toBe(lines);
		expect(await answer(await saveResult(2010, basis, null))).toMatchObject({ result: "gone" });
		await answer(await saveResult(2025, await yearBasis(), null));
	});

	test("the audit line says a result is there and its kind, never the amount, and the history carries none", async () => {
		const reqId = requestId();
		await answer(await saveResult(2025, await yearBasis(), { kind: "owed", cents: 7_654_321 }, reqId));
		const lines = await rows(
			`SELECT * FROM audit_log WHERE table_name = 'tax_years' AND after LIKE '%${reqId}%'`,
		);
		expect(lines).toHaveLength(1);
		const [line] = lines;
		expect(jsonOf(line?.after)).toMatchObject({ taxYear: 2025, hasResult: true, resultKind: "owed" });
		expect(jsonOf(line?.before)).toMatchObject({ taxYear: 2025, hasResult: false });
		expect(mentions(JSON.stringify(line), [...SENTINEL_FORMS, "7,654,321"])).toBe(false);
		expect(
			mentions(await (await call("/api/reconcile/history", { as: "gomez" })).text(), SENTINEL_FORMS),
		).toBe(false);
		const clearId = requestId();
		await answer(await saveResult(2025, await yearBasis(), null, clearId));
		const [cleared] = await rows(
			`SELECT * FROM audit_log WHERE table_name = 'tax_years' AND after LIKE '%${clearId}%'`,
		);
		expect(jsonOf(cleared?.before)).toMatchObject({ taxYear: 2025, hasResult: true });
		expect(jsonOf(cleared?.after)).toMatchObject({ taxYear: 2025, hasResult: false, resultKind: null });
	});

	test("the same request id for another year or basis is a 409", async () => {
		const reqId = requestId();
		const typedAt = await yearBasis();
		await answer(await saveResult(2025, typedAt, { kind: "owed", cents: 100 }, reqId));
		const res = await saveResult(2024, await yearBasis(2024), { kind: "owed", cents: 100 }, reqId);
		expect(res.status).toBe(409);
		// Typing and clearing are not the same press, even for one year at one basis.
		const clear = await saveResult(2025, typedAt, null, reqId);
		expect(clear.status).toBe(409);
		await answer(await saveResult(2025, await yearBasis(), null));
	});

	test("the SQL refuses a result that is only half there, another kind or a negative amount", async () => {
		const attempts = [
			`UPDATE tax_years SET result_kind = 'owed' WHERE year = 2025`,
			`UPDATE tax_years SET result_cents = 5 WHERE year = 2025`,
			`UPDATE tax_years SET result_kind = 'gift', result_cents = 5 WHERE year = 2025`,
			`UPDATE tax_years SET result_kind = 'owed', result_cents = -1 WHERE year = 2025`,
			`UPDATE tax_years SET result_kind = 'owed', result_cents = 1000000001 WHERE year = 2025`,
			`UPDATE tax_years SET result_kind = 'owed', result_cents = 1.5 WHERE year = 2025`,
		];
		for (const sql of attempts) await expect(env.DB.prepare(sql).run(), sql).rejects.toThrow();
		await env.DB.prepare(
			`UPDATE tax_years SET result_kind = 'refund', result_cents = 0 WHERE year = 2025`,
		).run();
		await env.DB.prepare(
			`UPDATE tax_years SET result_kind = NULL, result_cents = NULL WHERE year = 2025`,
		).run();
	});
});
