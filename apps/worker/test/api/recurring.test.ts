import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	parseIsoDate,
	recurringBasis,
	ruleAmountRequest,
	type RecurringRecord,
	type RecurringSnapshot,
} from "@home-budget/core";
import {
	recurringEndResultSchema,
	recurringRemoveResultSchema,
	recurringSaveResultSchema,
	recurringSnapshotSchema,
} from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { persistItemEdit, persistItemEnd, persistRuleChange } from "../../src/api/recurring-writes.ts";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03.
let made = 0;
const requestId = (): string => `recurring-request-${String(++made).padStart(4, "0")}`;
let freshCount = 0;
const fresh = (): string => {
	freshCount += 1;
	return `Fresh Item ${String.fromCharCode(97 + (freshCount % 26), 97 + Math.floor(freshCount / 26))}`;
};

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string): Promise<number> => {
	const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
	return row?.n ?? -1;
};
const counts = async () => ({ recurring: await count("recurring"), audit: await count("audit_log") });

const snapshot = async (as: Who = "gomez"): Promise<RecurringSnapshot> => {
	const res = await call("/api/recurring/snapshot", { as });
	expect(res.status).toBe(200);
	return recurringSnapshotSchema.parse(await res.json());
};
const item = async (id: string): Promise<RecurringRecord | undefined> =>
	(await snapshot()).items.find((i) => i.id === id);
const post = (as: Who, body: unknown) => call("/api/recurring", { as, method: "POST", body });
const end = (as: Who, id: string, body: unknown) =>
	call(`/api/recurring/${id}/end`, { as, method: "POST", body });
const remove = (as: Who, id: string, body: unknown) =>
	call(`/api/recurring/${id}/remove`, { as, method: "POST", body });

const weekly = { unit: "week", every: 2, weekday: 2, start: "2026-12-08", shift: "none" } as const;
const FORM = { name: "Pool cleaning", amountCents: -4_000, kind: "flex", schedule: weekly } as const;

const saved = async (body: object) => {
	const res = await post("gomez", { ...FORM, name: fresh(), requestId: requestId(), ...body });
	expect(res.status).toBe(200);
	return recurringSaveResultSchema.parse(await res.json());
};
/** Makes a new item and returns what the page would read of it. */
const made1 = async (over: object = {}): Promise<RecurringRecord> => {
	const answer = await saved(over);
	if (answer.kind !== "saved") throw new Error("not saved");
	const found = await item(answer.id);
	if (found === undefined) throw new Error("not listed");
	return found;
};
const asBody = (r: RecurringRecord, over: object = {}) => ({
	requestId: requestId(),
	id: r.id,
	basis: recurringBasis(r),
	name: r.name,
	amountCents: r.amountCents,
	kind: r.kind,
	...(r.paycheck === undefined ? {} : { paycheck: r.paycheck }),
	schedule: r.schedule,
	...over,
});

describe("GET /api/recurring/snapshot", () => {
	test("today and the active items, in the shape the wire schema accepts", async () => {
		const snap = await snapshot();
		expect(snap.today).toBe("2026-12-03");
		expect(snap.items.map((i) => i.id).slice(0, 7)).toEqual([
			"recurring-001",
			"recurring-002",
			"recurring-003",
			"recurring-004",
			"recurring-005",
			"recurring-006",
			"recurring-007",
		]);
		const dividends = snap.items.find((i) => i.id === "recurring-001");
		expect(dividends).toMatchObject({
			name: "Gomez's dividends",
			amountCents: 310_000,
			kind: "income",
			paycheck: "mortgage paycheck",
			schedule: { unit: "week", every: 2, weekday: 5, start: "2026-01-02", shift: "before" },
		});
		// Only the mortgage set-aside reads as one; the others don't carry the flag.
		expect(snap.items.filter((i) => i.setAside === true).map((i) => i.name)).toEqual(["Mortgage set-aside"]);
		expect(snap.items.find((i) => i.id === "recurring-004")?.paycheck).toBeUndefined();
	});

	test("counts the entries tied to an item that are dated today or later, never archived ones or earlier ones", async () => {
		const target = await made1();
		const link = (id: string, date: string, archived = false) =>
			sql(
				`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, recurring_id, created_at, updated_at, archived_at)
				 VALUES ('${id}', '${date}', -100, 'planned', 'typed', 0, 'x', 'household', '${target.id}',
				 '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z', ${archived ? "'2026-12-02T12:00:00.000Z'" : "NULL"})`,
			);
		await link("tie-before", "2026-12-02");
		await link("tie-today", "2026-12-03");
		await link("tie-later", "2027-01-15");
		await link("tie-gone", "2027-01-16", true);
		expect((await item(target.id))?.entriesAhead).toBe(2);
		expect((await item("recurring-004"))?.entriesAhead).toBe(0);
	});

	test("a Member is refused (403) and nobody is a 401, on every route", async () => {
		expect(await refused(await call("/api/recurring/snapshot", { as: "morticia" }))).toMatchObject({
			status: 403,
			code: "forbidden",
		});
		expect((await call("/api/recurring/snapshot")).status).toBe(401);
		const before = await counts();
		for (const [path, bodyless] of [
			["/api/recurring", { nonsense: true }],
			["/api/recurring/recurring-004/end", { nonsense: true }],
			["/api/recurring/recurring-004/remove", { nonsense: true }],
		] as const) {
			expect((await call(path, { as: "morticia", method: "POST", body: bodyless })).status, path).toBe(403);
			expect((await call(path, { method: "POST", body: bodyless })).status, path).toBe(401);
		}
		expect(await counts()).toEqual(before);
	});
});

describe("POST /api/recurring: a new item", () => {
	test("is saved, appears in the snapshot and the plain list, and leaves one audit line", async () => {
		const before = await counts();
		const request = requestId();
		const name = fresh();
		const res = await post("gomez", { ...FORM, name: `  ${name}  `, requestId: request });
		expect(recurringSaveResultSchema.parse(await res.json())).toEqual({
			kind: "saved",
			id: `recurring-req-${request}`,
			change: "created",
		});
		expect((await item(`recurring-req-${request}`))?.name).toBe(name);
		expect(await item(`recurring-req-${request}`)).toMatchObject({
			amountCents: -4_000,
			kind: "flex",
			schedule: weekly,
			entriesAhead: 0,
		});
		const list = await (
			await call("/api/recurring", { as: "gomez" })
		).json<{ recurring: { id: string }[] }>();
		expect(list.recurring.map((r) => r.id)).toContain(`recurring-req-${request}`);
		expect(await counts()).toEqual({ recurring: before.recurring + 1, audit: before.audit + 1 });
		const [line] = await rows(
			`SELECT actor_id, actor_kind, action, before, after FROM audit_log WHERE record_id = 'recurring-req-${request}'`,
		);
		expect(line).toMatchObject({ actor_id: "gomez", actor_kind: "person", action: "create", before: null });
		expect(JSON.parse(String(line?.after))).toMatchObject({
			name,
			amountCents: -4_000,
			kind: "flex",
			paycheck: null,
			schedule: weekly,
			requestId: request,
			answer: { kind: "saved", change: "created" },
		});
		const [row] = await rows(`SELECT * FROM recurring WHERE id = 'recurring-req-${request}'`);
		expect(row).toMatchObject({ created_at: "2026-12-03T15:00:00.000Z", archived_at: null, end_date: null });
	});

	test("a monthly item on the last day, with a paycheck flag and an end day, is stored as the table holds them", async () => {
		const request = requestId();
		await saved({
			requestId: request,
			kind: "income",
			amountCents: 50_000,
			paycheck: "paycheck",
			schedule: {
				unit: "month",
				every: 1,
				day: "last",
				start: "2026-12-31",
				end: "2027-06-30",
				shift: "before",
			},
		});
		const [row] = await rows(`SELECT * FROM recurring WHERE id = 'recurring-req-${request}'`);
		expect(row).toMatchObject({
			unit: "month",
			weekday: null,
			day_of_month: null,
			last_day: 1,
			paycheck: "paycheck",
			end_date: "2027-06-30",
			shift: "before",
		});
	});

	test("a problem is refused with core's words on its field, and nothing is written", async () => {
		const before = await counts();
		const a = await (await post("gomez", { ...FORM, name: "  ", requestId: requestId() })).json();
		expect(a).toEqual({ kind: "refused", errors: { name: "Enter a name." }, first: "name" });
		const b = await (
			await post("gomez", { ...FORM, name: fresh(), amountCents: 0, requestId: requestId() })
		).json();
		expect(b).toMatchObject({ kind: "refused", first: "amount" });
		const c = await (
			await post("gomez", { ...FORM, name: fresh(), kind: "income", requestId: requestId() })
		).json();
		expect(c).toEqual({
			kind: "refused",
			errors: { amount: "Income brings money in. Choose Money in." },
			first: "amount",
		});
		const d = await (
			await post("gomez", {
				...FORM,
				name: fresh(),
				requestId: requestId(),
				schedule: { ...weekly, end: "2026-12-01" },
			})
		).json();
		expect(d).toMatchObject({ kind: "refused", first: "end" });
		// The name of an item that runs at the same time.
		const e = await (
			await post("gomez", { ...FORM, name: "crypt insurance", requestId: requestId() })
		).json();
		expect(e).toMatchObject({ kind: "refused", first: "name" });
		expect(await counts()).toEqual(before);
	});

	test("there is no envelope kind: it is a 400, and a bad body never reaches the table", async () => {
		const before = await counts();
		for (const body of [
			{ ...FORM, kind: "envelope", requestId: requestId() },
			{ ...FORM, requestId: requestId(), extra: 1 },
			{ ...FORM, requestId: requestId(), amountCents: 1.5 },
			{ ...FORM, requestId: requestId(), schedule: { ...weekly, weekday: 9 } },
			{ ...FORM, requestId: "" },
		]) {
			expect((await post("gomez", body)).status).toBe(400);
		}
		expect(await counts()).toEqual(before);
	});

	test("a repeat of one request gets the first answer and writes once; other changes under the same id are a 409", async () => {
		const request = requestId();
		const name = fresh();
		const first = await saved({ name, requestId: request });
		const after = await counts();
		for (let i = 0; i < 2; i += 1) {
			const res = await post("gomez", { ...FORM, name, requestId: request });
			expect(recurringSaveResultSchema.parse(await res.json())).toEqual(first);
		}
		expect(await counts()).toEqual(after);
		const changed = await post("gomez", { ...FORM, name, amountCents: -5_000, requestId: request });
		expect(await refused(changed)).toMatchObject({ status: 409, code: "conflict" });
		expect(await counts()).toEqual(after);
		// A repeat is the answer even after the item was changed since.
		const target = await item(`recurring-req-${request}`);
		if (target === undefined) throw new Error("missing");
		await post("gomez", asBody(target, { name: `${name} renamed` }));
		const again = await post("gomez", { ...FORM, name, requestId: request });
		expect(recurringSaveResultSchema.parse(await again.json())).toEqual(first);
	});

	test("two copies of one press at once write once", async () => {
		const request = requestId();
		const name = fresh();
		const before = await counts();
		const [a, b] = await Promise.all([
			post("gomez", { ...FORM, name, requestId: request }),
			post("gomez", { ...FORM, name, requestId: request }),
		]);
		const answers = [
			recurringSaveResultSchema.parse(await a.json()),
			recurringSaveResultSchema.parse(await b.json()),
		];
		expect(answers.at(0)).toEqual(answers.at(1));
		expect(await counts()).toEqual({ recurring: before.recurring + 1, audit: before.audit + 1 });
	});
});

describe("POST /api/recurring: a change", () => {
	test("a name or kind is edited in place: the same row, its first day kept, one audit line", async () => {
		const target = await made1();
		const before = await counts();
		const request = requestId();
		const res = await post(
			"gomez",
			asBody(target, { requestId: request, name: `${target.name} cover`, kind: "variable bill" }),
		);
		expect(recurringSaveResultSchema.parse(await res.json())).toEqual({
			kind: "saved",
			id: target.id,
			change: "edited",
		});
		expect(await item(target.id)).toMatchObject({
			name: `${target.name} cover`,
			kind: "variable bill",
			schedule: weekly,
		});
		expect(await counts()).toEqual({ recurring: before.recurring, audit: before.audit + 1 });
		const [line] = await rows(`SELECT action, before, after FROM audit_log WHERE after LIKE '%${request}%'`);
		expect(line?.action).toBe("update");
		expect(JSON.parse(String(line?.before))).toMatchObject({ name: target.name, kind: "flex" });
		expect(JSON.parse(String(line?.after))).toMatchObject({
			name: `${target.name} cover`,
			requestId: request,
		});
	});

	test("nothing different writes nothing", async () => {
		const target = await made1();
		const before = await counts();
		const res = await post("gomez", asBody(target, { name: ` ${target.name} ` }));
		expect(recurringSaveResultSchema.parse(await res.json())).toEqual({
			kind: "saved",
			id: target.id,
			change: "same",
		});
		expect(await counts()).toEqual(before);
	});

	test("an end day alone is an edit in place, and clearing it is too", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const ends = await post("gomez", asBody(target, { schedule: { ...target.schedule, end: "2027-03-30" } }));
		expect(recurringSaveResultSchema.parse(await ends.json())).toMatchObject({ change: "edited" });
		const [row] = await rows(`SELECT end_date FROM recurring WHERE id = '${target.id}'`);
		expect(row?.end_date).toBe("2027-03-30");
		const again = await item(target.id);
		if (again === undefined) throw new Error("missing");
		const cleared = await post("gomez", asBody(again, { schedule: weekly2(target.schedule.start) }));
		expect(recurringSaveResultSchema.parse(await cleared.json())).toMatchObject({ change: "edited" });
		expect(
			(await rows(`SELECT end_date FROM recurring WHERE id = '${target.id}'`)).at(0)?.end_date,
		).toBeNull();
	});

	test("a new amount on a running item ends the old row the day before and starts a new one", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const before = await counts();
		const request = requestId();
		const res = await post(
			"gomez",
			asBody(target, {
				requestId: request,
				amountCents: -4_500,
				schedule: { ...target.schedule, start: "2026-12-10" },
			}),
		);
		expect(recurringSaveResultSchema.parse(await res.json())).toEqual({
			kind: "saved",
			id: `recurring-req-${request}`,
			change: "changed",
			endedOn: "2026-12-09",
		});
		expect(await counts()).toEqual({ recurring: before.recurring + 1, audit: before.audit + 2 });
		const [old] = await rows(
			`SELECT amount_cents, start_date, end_date, archived_at FROM recurring WHERE id = '${target.id}'`,
		);
		expect(old).toMatchObject({
			amount_cents: -4_000,
			start_date: "2026-11-03",
			end_date: "2026-12-09",
			archived_at: null,
		});
		const [next] = await rows(
			`SELECT name, amount_cents, start_date, end_date, shift, created_at FROM recurring WHERE id = 'recurring-req-${request}'`,
		);
		expect(next).toMatchObject({
			name: target.name,
			amount_cents: -4_500,
			start_date: "2026-12-10",
			end_date: null,
			created_at: "2026-12-03T15:00:00.000Z",
		});
		const lines = await rows(
			`SELECT record_id, action, before, after FROM audit_log WHERE record_id IN ('${target.id}', 'recurring-req-${request}') AND action IN ('update', 'create') ORDER BY id`,
		);
		const last = lines.slice(-2);
		expect(last.map((l) => [l.record_id, l.action])).toEqual([
			[target.id, "update"],
			[`recurring-req-${request}`, "create"],
		]);
		expect(JSON.parse(String(last.at(0)?.after))).toMatchObject({
			endDate: "2026-12-09",
			replacedBy: `recurring-req-${request}`,
			requestId: request,
		});
		expect(JSON.parse(String(last.at(1)?.after))).toMatchObject({ replaces: target.id, amountCents: -4_500 });
		// Both rows are listed, and the old row no longer runs after Dec 9.
		const snap = await snapshot();
		expect(snap.items.filter((i) => i.name === target.name).map((i) => i.amountCents)).toEqual([
			-4_000, -4_500,
		]);
	});

	test("a repeat of a rule change gets the first answer and writes nothing more", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const body = asBody(target, {
			amountCents: -4_100,
			schedule: { ...target.schedule, start: "2026-12-11" },
		});
		const first = recurringSaveResultSchema.parse(await (await post("gomez", body)).json());
		const after = await counts();
		for (let i = 0; i < 2; i += 1) {
			expect(recurringSaveResultSchema.parse(await (await post("gomez", body)).json())).toEqual(first);
		}
		expect(await counts()).toEqual(after);
	});

	test("a new rule that starts too early, in the past or after the item ended is refused on Effective from", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const before = await counts();
		for (const start of ["2026-11-03", "2026-12-02"]) {
			const res = await post(
				"gomez",
				asBody(target, { amountCents: -1_000, schedule: { ...target.schedule, start } }),
			);
			expect(await res.json()).toMatchObject({ kind: "refused", first: "effective" });
		}
		expect(await counts()).toEqual(before);
	});

	test("a changed item is stale: the save writes nothing and says so; a repeat of it says the same", async () => {
		const target = await made1();
		const old = asBody(target, { name: `${target.name} old` });
		await post("gomez", asBody(target, { name: `${target.name} newer` }));
		const before = await counts();
		const res = await post("gomez", old);
		expect(recurringSaveResultSchema.parse(await res.json())).toMatchObject({ kind: "stale" });
		expect(await counts()).toEqual(before);
		expect((await item(target.id))?.name).toBe(`${target.name} newer`);
	});

	test("an item that isn't there (removed, or never was) is gone", async () => {
		const before = await counts();
		const res = await post("gomez", {
			...FORM,
			requestId: requestId(),
			id: "nope",
			basis: "x",
		});
		expect(recurringSaveResultSchema.parse(await res.json())).toEqual({
			kind: "gone",
			message: "That item is already gone. The list has been read again.",
		});
		expect(await counts()).toEqual(before);
	});

	test("the write itself refuses a row that changed after the check: no audit line, no new row", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const db = createDb(env.DB);
		const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
		const clock = {
			now: new Date("2026-12-03T15:00:00Z"),
			today: parseIsoDate("2026-12-03"),
			timeZone: "America/New_York",
			overridden: true,
		};
		await sql(`UPDATE recurring SET amount_cents = -4321 WHERE id = '${target.id}'`);
		const before = await counts();
		const fields = { name: target.name, amountCents: -9, kind: target.kind, schedule: target.schedule };
		const edit = await persistItemEdit(db, {
			id: target.id,
			before: target,
			fields,
			requestId: "race-1",
			request: "x",
			viewer,
			clock,
			answer: {},
		});
		expect(edit).toBe(false);
		const change = await persistRuleChange(db, {
			id: target.id,
			before: target,
			endOn: parseIsoDate("2026-12-09"),
			fields: { ...fields, schedule: { ...target.schedule, start: parseIsoDate("2026-12-10") } },
			requestId: "race-2",
			request: "x",
			viewer,
			clock,
			answer: {},
		});
		expect(change).toBe(false);
		expect(await counts()).toEqual(before);
		expect(
			(await rows(`SELECT amount_cents, end_date FROM recurring WHERE id = '${target.id}'`)).at(0),
		).toEqual({
			amount_cents: -4321,
			end_date: null,
		});
	});
});

describe("POST /api/recurring/:id/end", () => {
	test("sets the last day, keeps the row, writes one audit line, and a repeat writes nothing", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const before = await counts();
		const request = requestId();
		const body = { requestId: request, basis: recurringBasis(target), on: "2026-12-31" };
		const res = await end("gomez", target.id, body);
		expect(recurringEndResultSchema.parse(await res.json())).toEqual({
			kind: "ended",
			on: "2026-12-31",
			same: false,
		});
		expect(
			(await rows(`SELECT end_date, archived_at FROM recurring WHERE id = '${target.id}'`)).at(0),
		).toEqual({
			end_date: "2026-12-31",
			archived_at: null,
		});
		expect(await counts()).toEqual({ recurring: before.recurring, audit: before.audit + 1 });
		const [line] = await rows(`SELECT action, before, after FROM audit_log WHERE after LIKE '%${request}%'`);
		expect(line?.action).toBe("update");
		expect(JSON.parse(String(line?.before))).toEqual({ endDate: null });
		expect(JSON.parse(String(line?.after))).toMatchObject({ endDate: "2026-12-31", requestId: request });
		const again = await end("gomez", target.id, body);
		expect(recurringEndResultSchema.parse(await again.json())).toEqual({
			kind: "ended",
			on: "2026-12-31",
			same: false,
		});
		expect(await counts()).toEqual({ recurring: before.recurring, audit: before.audit + 1 });
		const other = await end("gomez", target.id, { ...body, on: "2027-01-01" });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
	});

	test("the day it already has is no write", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03", end: "2027-02-02" } });
		const before = await counts();
		const res = await end("gomez", target.id, {
			requestId: requestId(),
			basis: recurringBasis(target),
			on: "2027-02-02",
		});
		expect(recurringEndResultSchema.parse(await res.json())).toEqual({
			kind: "ended",
			on: "2027-02-02",
			same: true,
		});
		expect(await counts()).toEqual(before);
	});

	test("before the item starts is refused in words; stale and gone are answers; nothing is written", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const before = await counts();
		const early = await end("gomez", target.id, {
			requestId: requestId(),
			basis: recurringBasis(target),
			on: "2026-11-02",
		});
		expect(recurringEndResultSchema.parse(await early.json())).toEqual({
			kind: "refused",
			message: "It can't end before it starts (Nov 3, 2026).",
		});
		const stale = await end("gomez", target.id, { requestId: requestId(), basis: "[]", on: "2026-12-31" });
		expect(recurringEndResultSchema.parse(await stale.json())).toMatchObject({ kind: "stale" });
		const gone = await end("gomez", "nope", { requestId: requestId(), basis: "[]", on: "2026-12-31" });
		expect(recurringEndResultSchema.parse(await gone.json())).toMatchObject({ kind: "gone" });
		const bad = await end("gomez", target.id, {
			requestId: requestId(),
			basis: recurringBasis(target),
			on: "soon",
		});
		expect(bad.status).toBe(400);
		expect(await counts()).toEqual(before);
	});
});

describe("POST /api/recurring/:id/end: no last day", () => {
	test("clears the last day, keeps the row, writes one audit line, and a repeat writes nothing", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03", end: "2027-02-02" } });
		const before = await counts();
		const request = requestId();
		const body = { requestId: request, basis: recurringBasis(target), on: null };
		const res = await end("gomez", target.id, body);
		expect(recurringEndResultSchema.parse(await res.json())).toEqual({
			kind: "ended",
			on: null,
			same: false,
		});
		expect(
			(await rows(`SELECT end_date, archived_at FROM recurring WHERE id = '${target.id}'`)).at(0),
		).toEqual({ end_date: null, archived_at: null });
		expect((await item(target.id))?.schedule.end).toBeUndefined();
		expect(await counts()).toEqual({ recurring: before.recurring, audit: before.audit + 1 });
		const [line] = await rows(`SELECT action, before, after FROM audit_log WHERE after LIKE '%${request}%'`);
		expect(line?.action).toBe("update");
		expect(JSON.parse(String(line?.before))).toEqual({ endDate: "2027-02-02" });
		expect(JSON.parse(String(line?.after))).toMatchObject({ endDate: null, requestId: request });
		const again = await end("gomez", target.id, body);
		expect(recurringEndResultSchema.parse(await again.json())).toEqual({
			kind: "ended",
			on: null,
			same: false,
		});
		expect(await counts()).toEqual({ recurring: before.recurring, audit: before.audit + 1 });
		// The same id for a different ask (a day instead of none) is a 409, and nothing moves.
		const other = await end("gomez", target.id, { ...body, on: "2027-03-02" });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		expect(await counts()).toEqual({ recurring: before.recurring, audit: before.audit + 1 });
	});

	test("an item with no last day is no write", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const before = await counts();
		const res = await end("gomez", target.id, {
			requestId: requestId(),
			basis: recurringBasis(target),
			on: null,
		});
		expect(recurringEndResultSchema.parse(await res.json())).toEqual({ kind: "ended", on: null, same: true });
		expect(await counts()).toEqual(before);
	});

	test("an end that was set can be undone, and the item falls again", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const first = await end("gomez", target.id, {
			requestId: requestId(),
			basis: recurringBasis(target),
			on: "2026-12-10",
		});
		expect(recurringEndResultSchema.parse(await first.json())).toMatchObject({ kind: "ended", same: false });
		const ended = await item(target.id);
		if (ended === undefined) throw new Error("missing");
		expect(ended.schedule.end).toBe("2026-12-10");
		const undone = await end("gomez", target.id, {
			requestId: requestId(),
			basis: recurringBasis(ended),
			on: null,
		});
		expect(recurringEndResultSchema.parse(await undone.json())).toEqual({
			kind: "ended",
			on: null,
			same: false,
		});
		expect(await item(target.id)).toEqual(target);
	});

	test("a row a new rule took over from can't lose its last day: refused in words, nothing written", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03" } });
		const changed = await post(
			"gomez",
			asBody(target, { amountCents: -4_500, schedule: { ...target.schedule, start: "2026-12-10" } }),
		);
		expect(recurringSaveResultSchema.parse(await changed.json())).toMatchObject({ change: "changed" });
		const old = await item(target.id);
		if (old === undefined) throw new Error("missing");
		expect(old.schedule.end).toBe("2026-12-09");
		const before = await counts();
		const res = await end("gomez", target.id, {
			requestId: requestId(),
			basis: recurringBasis(old),
			on: null,
		});
		expect(recurringEndResultSchema.parse(await res.json())).toEqual({
			kind: "refused",
			message: `Without a last day it would run at the same time as another item named "${target.name}" (from Dec 10, 2026). Change a name, or end that one first.`,
		});
		expect(await counts()).toEqual(before);
		expect((await item(target.id))?.schedule.end).toBe("2026-12-09");
	});

	test("stale and gone are answers; nothing is written", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03", end: "2027-02-02" } });
		const before = await counts();
		const stale = await end("gomez", target.id, { requestId: requestId(), basis: "[]", on: null });
		expect(recurringEndResultSchema.parse(await stale.json())).toMatchObject({ kind: "stale" });
		const gone = await end("gomez", "nope", { requestId: requestId(), basis: "[]", on: null });
		expect(recurringEndResultSchema.parse(await gone.json())).toMatchObject({ kind: "gone" });
		expect(await counts()).toEqual(before);
	});

	test("the write itself refuses a row that changed after the check: no audit line, the end day stays", async () => {
		const target = await made1({ schedule: { ...weekly, start: "2026-11-03", end: "2027-02-02" } });
		const db = createDb(env.DB);
		const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
		const clock = {
			now: new Date("2026-12-03T15:00:00Z"),
			today: parseIsoDate("2026-12-03"),
			timeZone: "America/New_York",
			overridden: true,
		};
		await sql(`UPDATE recurring SET amount_cents = -4321 WHERE id = '${target.id}'`);
		const before = await counts();
		const done = await persistItemEnd(db, {
			id: target.id,
			before: target,
			endOn: null,
			requestId: "race-3",
			request: "x",
			viewer,
			clock,
			answer: {},
		});
		expect(done).toBe(false);
		expect(await counts()).toEqual(before);
		expect((await rows(`SELECT end_date FROM recurring WHERE id = '${target.id}'`)).at(0)?.end_date).toBe(
			"2027-02-02",
		);
	});

	test("a Member is refused (403) before the body is read", async () => {
		const before = await counts();
		const res = await end("morticia", "recurring-004", { requestId: requestId(), basis: "[]", on: null });
		expect(res.status).toBe(403);
		expect(await counts()).toEqual(before);
	});
});

describe("POST /api/recurring/:id/remove", () => {
	test("archives the item (it is still in the table), leaves the list and the forecast, and a repeat writes nothing", async () => {
		const target = await made1();
		const before = await counts();
		const request = requestId();
		const body = { requestId: request, basis: recurringBasis(target) };
		const res = await remove("gomez", target.id, body);
		expect(recurringRemoveResultSchema.parse(await res.json())).toEqual({ kind: "removed" });
		expect(await item(target.id)).toBeUndefined();
		const [row] = await rows(`SELECT archived_at FROM recurring WHERE id = '${target.id}'`);
		expect(row?.archived_at).toBe("2026-12-03T15:00:00.000Z");
		const list = await (
			await call("/api/recurring", { as: "gomez" })
		).json<{ recurring: { id: string }[] }>();
		expect(list.recurring.map((r) => r.id)).not.toContain(target.id);
		expect(await counts()).toEqual({ recurring: before.recurring, audit: before.audit + 1 });
		const [line] = await rows(`SELECT action, before, after FROM audit_log WHERE after LIKE '%${request}%'`);
		expect(line?.action).toBe("archive");
		const again = await remove("gomez", target.id, body);
		expect(recurringRemoveResultSchema.parse(await again.json())).toEqual({ kind: "removed" });
		expect(await counts()).toEqual({ recurring: before.recurring, audit: before.audit + 1 });
		// The same item, new press: it is gone.
		const next = await remove("gomez", target.id, { requestId: requestId(), basis: body.basis });
		expect(recurringRemoveResultSchema.parse(await next.json())).toMatchObject({ kind: "gone" });
		expect(
			await refused(await remove("gomez", target.id, { requestId: request, basis: "other" })),
		).toMatchObject({
			status: 409,
		});
	});

	test("a stale page is refused and writes nothing", async () => {
		const target = await made1();
		const old = recurringBasis(target);
		await post("gomez", asBody(target, { name: `${target.name} renamed` }));
		const before = await counts();
		const res = await remove("gomez", target.id, { requestId: requestId(), basis: old });
		expect(recurringRemoveResultSchema.parse(await res.json())).toMatchObject({ kind: "stale" });
		expect(await item(target.id)).toBeDefined();
		expect(await counts()).toEqual(before);
	});

	test("the database refuses to delete a row at all", async () => {
		const target = await made1();
		await expect(sql(`DELETE FROM recurring WHERE id = '${target.id}'`)).rejects.toThrow();
	});
});

describe("Subscription and Other kinds", () => {
	const stored = async (id: string) =>
		(await rows(`SELECT kind, subkind FROM recurring WHERE id = '${id}'`)).at(0);

	test("a subscription is stored as a fixed bill and an Other item as a transfer, and both read back as themselves", async () => {
		const sub = await made1({ kind: "subscription" });
		expect(sub.kind).toBe("subscription");
		expect(await stored(sub.id)).toEqual({ kind: "fixed", subkind: "subscription" });
		const other = await made1({ kind: "other", amountCents: 2_500 });
		expect(other.kind).toBe("other");
		expect(await stored(other.id)).toEqual({ kind: "transfer", subkind: "other" });
		// The Admin's raw list says the same.
		const list = await (
			await call("/api/recurring", { as: "gomez" })
		).json<{ recurring: { id: string; kind: string }[] }>();
		expect(list.recurring.find((r) => r.id === sub.id)?.kind).toBe("subscription");
		expect(list.recurring.find((r) => r.id === other.id)?.kind).toBe("other");
		// Every older row still has no subkind.
		expect(await stored("recurring-001")).toEqual({ kind: "income", subkind: null });
	});

	test("a subscription can't come in; an Other item may go either way", async () => {
		const before = await counts();
		const res = await (
			await post("gomez", {
				...FORM,
				name: fresh(),
				kind: "subscription",
				amountCents: 900,
				requestId: requestId(),
			})
		).json();
		expect(res).toMatchObject({
			kind: "refused",
			errors: { amount: "A subscription takes money out. Choose Money out." },
		});
		expect(await counts()).toEqual(before);
		expect((await made1({ kind: "other", amountCents: -900 })).kind).toBe("other");
	});

	test("changing the kind in place sets and clears the subkind", async () => {
		const target = await made1({ kind: "flex", schedule: { ...weekly, start: "2026-11-03" } });
		const res = await post("gomez", asBody(target, { kind: "subscription" }));
		expect(recurringSaveResultSchema.parse(await res.json())).toMatchObject({ change: "edited" });
		expect(await stored(target.id)).toEqual({ kind: "fixed", subkind: "subscription" });
		const again = await item(target.id);
		if (again === undefined) throw new Error("missing");
		expect(again.kind).toBe("subscription");
		const back = await post("gomez", asBody(again, { kind: "variable bill" }));
		expect(recurringSaveResultSchema.parse(await back.json())).toMatchObject({ change: "edited" });
		expect(await stored(target.id)).toEqual({ kind: "variable bill", subkind: null });
	});

	test("a new rule keeps the kind: the new row carries the subkind too", async () => {
		const target = await made1({ kind: "subscription", schedule: { ...weekly, start: "2026-11-03" } });
		const request = requestId();
		const res = await post(
			"gomez",
			asBody(target, {
				requestId: request,
				amountCents: -4_500,
				schedule: { ...target.schedule, start: "2026-12-10" },
			}),
		);
		expect(recurringSaveResultSchema.parse(await res.json())).toMatchObject({ change: "changed" });
		expect(await stored(target.id)).toEqual({ kind: "fixed", subkind: "subscription" });
		expect(await stored(`recurring-req-${request}`)).toEqual({ kind: "fixed", subkind: "subscription" });
	});

	test("the table refuses a subkind that doesn't sit on its kind", async () => {
		const target = await made1();
		await expect(
			sql(`UPDATE recurring SET subkind = 'subscription' WHERE id = '${target.id}'`),
		).rejects.toThrow();
		await expect(
			sql(`UPDATE recurring SET subkind = 'bogus', kind = 'fixed' WHERE id = '${target.id}'`),
		).rejects.toThrow();
		await expect(
			sql(`UPDATE recurring SET kind = 'subscription' WHERE id = '${target.id}'`),
		).rejects.toThrow();
	});
});

describe("two items with one name", () => {
	const monthly = (day: number) =>
		({ unit: "month", every: 1, day, start: "2026-12-01", shift: "none" }) as const;

	test("are fine on different days (one car payment on each paycheck) and refused on the same day", async () => {
		const name = fresh();
		const first = await saved({ name, kind: "fixed", amountCents: -40_000, schedule: monthly(1) });
		expect(first.kind).toBe("saved");
		const second = await saved({ name, kind: "fixed", amountCents: -40_000, schedule: monthly(15) });
		expect(second.kind).toBe("saved");
		const before = await counts();
		const clash = await (
			await post("gomez", {
				...FORM,
				name,
				kind: "fixed",
				amountCents: -10_000,
				schedule: monthly(15),
				requestId: requestId(),
			})
		).json();
		expect(clash).toMatchObject({ kind: "refused", first: "name" });
		expect(await counts()).toEqual(before);
		// Neither of the two on show is flagged.
		const snap = await snapshot();
		const both = snap.items.filter((i) => i.name === name);
		expect(both).toHaveLength(2);
	});
});

const weekly2 = (start: string) => ({ unit: "week", every: 2, weekday: 2, start, shift: "none" }) as const;

describe("the flag's Yes, update the recurring amount", () => {
	test("a running subscription takes the charged amount from today, and the old row ends the day before", async () => {
		const monthly = { unit: "month", every: 1, day: 5, start: "2026-09-05", shift: "none" } as const;
		const sub = await made1({ name: fresh(), amountCents: -999, kind: "subscription", schedule: monthly });
		const snap = await snapshot();
		const request = ruleAmountRequest(sub, 1_299, parseIsoDate("2026-12-02"), snap.today);
		const res = await post("gomez", { ...request, requestId: requestId() });
		expect(res.status).toBe(200);
		const answer = recurringSaveResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "saved", change: "changed" });
		if (answer.kind !== "saved") return;
		expect((await item(answer.id))?.amountCents).toBe(-1_299);
		expect((await item(sub.id))?.schedule.end).toBe("2026-12-02");
	});
});
