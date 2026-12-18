import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { saleEventBasis, type SaleEventRow } from "@home-budget/core";
import {
	definedTagsListSchema,
	saleEventSaveResultSchema,
	saleEventsPageSchema,
	type SaleEventsPage,
} from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { saleEventStillAsRead } from "../../src/api/sale-event-writes.ts";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03.
let made = 0;
const requestId = (): string => `sale-request-${String(++made).padStart(4, "0")}`;

const sql = async (query: string): Promise<void> => {
	await env.DB.prepare(query).run();
};
const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;
const failure = async (run: () => Promise<unknown>): Promise<string> => {
	try {
		await run();
	} catch (error) {
		return error instanceof Error ? `${error.message} ${String(error.cause)}` : String(error);
	}
	return "";
};

const page = async (as: Who = "gomez", now?: string): Promise<SaleEventsPage> => {
	const res = await call("/api/sale-events", { as, ...(now === undefined ? {} : { now }) });
	expect(res.status).toBe(200);
	return saleEventsPageSchema.parse(await res.json());
};
const rowOf = async (id: string, as: Who = "gomez", now?: string): Promise<SaleEventRow> => {
	const found = (await page(as, now)).view.rows.find((r) => r.id === id);
	if (found === undefined) throw new Error(`no row ${id}`);
	return found;
};
const post = (as: Who, body: unknown) => call("/api/sale-events", { as, method: "POST", body });
const good = (over: object = {}) => ({
	requestId: requestId(),
	name: "Cyber Week",
	tag: "cyber-week",
	start: "2026-12-01",
	end: "2026-12-07",
	budgetCents: 15000,
	...over,
});
const save = async (body: object) => {
	const res = await post("gomez", body);
	expect(res.status).toBe(200);
	return saleEventSaveResultSchema.parse(await res.json());
};

let entryCount = 0;
/** A tagged line on the household's books (a private one when `privateBy` is given). */
const buy = async (
	date: string,
	cents: number,
	note: string,
	privateBy?: string,
	envelope?: { readonly id: string },
): Promise<void> => {
	entryCount += 1;
	const id = `sale-entry-${String(entryCount)}`;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, created_at, updated_at)
		 VALUES ('${id}', '${date}', ${String(cents)}, 'posted', 'typed', 0, '${note}', 'morticia', 'morticia', ${privateBy === undefined ? "NULL" : `'${privateBy}'`}, '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);
	if (envelope !== undefined) {
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelope.id}', ${String(Math.abs(cents))})`,
		);
	}
};

describe("the Sale events section (MR-440 to MR-443)", () => {
	test("starts empty, in words for each role, and only the admin gets the form's data", async () => {
		const admin = await page("gomez");
		expect(admin.view).toMatchObject({ state: "empty", canEdit: true, rows: [] });
		expect(admin.form?.events).toEqual([]);
		expect(admin.form?.words.map((w) => w.tag)).toContain("groceries");
		const member = await page("morticia");
		expect(member.view).toMatchObject({
			state: "empty",
			canEdit: false,
			emptyText: "No sale events yet. The admin adds them.",
		});
		expect(member.form).toBeUndefined();
	});

	test("nobody signed out reads it, and a Member can't save", async () => {
		expect((await call("/api/sale-events")).status).toBe(401);
		const before = await count("sale_events");
		const res = await post("morticia", good());
		expect(res.status).toBe(403);
		expect(await count("sale_events")).toBe(before);
	});

	test("the admin adds an event, and both people see it with the full budget left", async () => {
		const body = good();
		const answer = await save(body);
		expect(answer).toEqual({ kind: "saved", id: `sale-req-${body.requestId}`, change: "created" });
		const row = await rowOf(`sale-req-${body.requestId}`, "morticia");
		expect(row).toMatchObject({
			name: "Cyber Week",
			tagText: "#cyber-week",
			status: "active",
			figuresText: "$150.00 left of $150.00",
			spentText: "Nothing spent yet",
		});
		const audit = await rows(
			`SELECT action, table_name, actor_id, before FROM audit_log WHERE record_id = 'sale-req-${body.requestId}'`,
		);
		expect(audit).toEqual([{ action: "create", table_name: "sale_events", actor_id: "gomez", before: null }]);
	});

	test("a tagged purchase draws it down, a refund gives it back, a line outside the days doesn't count", async () => {
		const body = good({ name: "Draw Down", tag: "draw-down", start: "2026-12-02", end: "2026-12-05" });
		const answer = await save(body);
		if (answer.kind !== "saved") throw new Error("not saved");
		await buy("2026-12-02", -4500, "Candles #draw-down");
		await buy("2026-12-03", -3000, "Scarf #Draw_Down");
		await buy("2026-12-04", 1000, "Refund #draw-down");
		await buy("2026-12-01", -9999, "Day before #draw-down");
		await buy("2026-12-06", -9999, "Day after #draw-down");
		await buy("2026-12-03", -9999, "Not tagged");
		const row = await rowOf(answer.id, "morticia");
		expect(row).toMatchObject({
			spentCents: 6500,
			remainingCents: 8500,
			lineCount: 3,
			figuresText: "$85.00 left of $150.00",
		});
	});

	test("over the budget is a warning, and the purchase still goes in", async () => {
		const answer = await save(
			good({
				name: "Small Sale",
				tag: "small-sale",
				start: "2026-12-03",
				end: "2026-12-03",
				budgetCents: 1000,
			}),
		);
		if (answer.kind !== "saved") throw new Error("not saved");
		await buy("2026-12-03", -2500, "Kettle #small-sale");
		const row = await rowOf(answer.id);
		expect(row).toMatchObject({
			over: true,
			remainingCents: -1500,
			warningText: "Over budget by $15.00. Nothing is stopped; this is only a heads-up.",
		});
	});

	test("a line the viewer may not read isn't counted for them, and is for its maker", async () => {
		const answer = await save(
			good({
				name: "Quiet Sale",
				tag: "quiet-sale",
				start: "2026-12-03",
				end: "2026-12-04",
				budgetCents: 10000,
			}),
		);
		if (answer.kind !== "saved") throw new Error("not saved");
		await buy("2026-12-03", -2000, "Open #quiet-sale");
		await buy("2026-12-03", -7000, "Hidden #quiet-sale", "morticia");
		expect((await rowOf(answer.id, "gomez")).spentCents).toBe(2000);
		expect((await rowOf(answer.id, "morticia")).spentCents).toBe(9000);
	});

	test("a line on someone else's private envelope isn't counted either", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('sale-secret', 'Secret', 'sale-secret', 'budget', 'custom', '2026-12-01', '2026-12-31', 5000, 1, 0, 'morticia', '2026-12-01T10:00:00.000Z')`,
		);
		const answer = await save(
			good({ name: "Envelope Sale", tag: "envelope-sale", start: "2026-12-03", end: "2026-12-04" }),
		);
		if (answer.kind !== "saved") throw new Error("not saved");
		await buy("2026-12-03", -1200, "Gift #envelope-sale #sale-secret", undefined, { id: "sale-secret" });
		expect((await rowOf(answer.id, "gomez")).spentCents).toBe(0);
		expect((await rowOf(answer.id, "morticia")).spentCents).toBe(1200);
	});

	test("an event closes the day after its last day and reports what was left over", async () => {
		const answer = await save(
			good({
				name: "Short Sale",
				tag: "short-sale",
				start: "2026-12-03",
				end: "2026-12-04",
				budgetCents: 5000,
			}),
		);
		if (answer.kind !== "saved") throw new Error("not saved");
		await buy("2026-12-04", -1250, "Hat #short-sale");
		expect((await rowOf(answer.id, "gomez", "2026-12-04T15:00:00Z")).status).toBe("active");
		const closed = await rowOf(answer.id, "gomez", "2026-12-05T15:00:00Z");
		expect(closed).toMatchObject({
			status: "closed",
			leftoverText: "Closed with $37.50 left over.",
		});
	});

	test("refuses a word that already means something, with core's words, and writes nothing", async () => {
		const before = { events: await count("sale_events"), audit: await count("audit_log") };
		const taken = await save(good({ name: "Groceries", tag: "groceries" }));
		expect(taken).toEqual({
			kind: "refused",
			first: "tag",
			errors: { tag: "#groceries is already an envelope's tag, and that meaning stays. Pick another word." },
		});
		const listed = await save(good({ tag: "bill" }));
		expect(listed).toMatchObject({
			kind: "refused",
			errors: { tag: "#bill is already on the tag list. Pick another word." },
		});
		const bad = await save(good({ budgetCents: 0, end: "2026-11-01" }));
		expect(bad).toMatchObject({ kind: "refused", first: "end" });
		expect({ events: await count("sale_events"), audit: await count("audit_log") }).toEqual(before);
	});

	test("refuses another private envelope's word without saying whose it is", async () => {
		const res = await save(good({ tag: "sale-secret", name: "Peek" }));
		expect(res).toMatchObject({ kind: "refused", first: "tag" });
		expect(JSON.stringify(res)).toContain("can't be used as a tag");
		expect(JSON.stringify(res)).not.toContain("Secret");
	});

	test("a word can be used again once the days don't overlap, and not before", async () => {
		const first = await save(
			good({ name: "Winter One", tag: "winter-sale", start: "2026-12-10", end: "2026-12-12" }),
		);
		expect(first.kind).toBe("saved");
		const overlap = await save(
			good({ name: "Winter Two", tag: "winter-sale", start: "2026-12-12", end: "2026-12-14" }),
		);
		expect(overlap).toMatchObject({ kind: "refused", first: "tag" });
		const later = await save(
			good({ name: "Winter Two", tag: "winter-sale", start: "2026-12-13", end: "2026-12-14" }),
		);
		expect(later.kind).toBe("saved");
	});

	test("a repeat of a press writes once and answers the same; the same id for something else is a 409", async () => {
		const body = good({ name: "Repeat Sale", tag: "repeat-sale", start: "2027-01-02", end: "2027-01-03" });
		const first = await save(body);
		const events = await count("sale_events");
		expect(await save(body)).toEqual(first);
		expect(await count("sale_events")).toBe(events);
		const other = await post("gomez", { ...body, budgetCents: 99 });
		expect(other.status).toBe(409);
		const stranger = await post("morticia", body);
		expect(stranger.status).toBe(403);
	});

	test("an edit changes the name, days and budget in place, keeps the word, and writes an audit line", async () => {
		const answer = await save(
			good({ name: "Edit Me", tag: "edit-me", start: "2027-02-01", end: "2027-02-03" }),
		);
		if (answer.kind !== "saved") throw new Error("not saved");
		const row = await rowOf(answer.id);
		const edit = {
			requestId: requestId(),
			id: row.id,
			basis: row.basis,
			name: "Edited",
			tag: "edit-me",
			start: "2027-02-01",
			end: "2027-02-05",
			budgetCents: 22000,
		};
		expect(await save(edit)).toEqual({ kind: "saved", id: row.id, change: "edited" });
		expect(await rowOf(row.id)).toMatchObject({ name: "Edited", budgetCents: 22000, tagText: "#edit-me" });
		const audit = await rows(
			`SELECT action, before, after FROM audit_log WHERE record_id = '${row.id}' ORDER BY id`,
		);
		expect(audit.map((a) => a.action)).toEqual(["create", "update"]);
		expect(JSON.parse(String(audit.at(1)?.before))).toMatchObject({ name: "Edit Me", budgetCents: 15000 });
	});

	test("an edit from an old read is stale, a missing row is gone, the word can't change, and nothing changed says so", async () => {
		const answer = await save(
			good({ name: "Stale Me", tag: "stale-me", start: "2027-03-01", end: "2027-03-03" }),
		);
		if (answer.kind !== "saved") throw new Error("not saved");
		const row = await rowOf(answer.id);
		const edit = {
			requestId: requestId(),
			id: row.id,
			basis: row.basis,
			name: row.fields.name,
			tag: row.fields.tag,
			start: row.fields.start,
			end: row.fields.end,
			budgetCents: row.fields.budgetCents,
		};
		expect(await save({ ...edit })).toEqual({ kind: "saved", id: row.id, change: "same" });
		expect(await save({ ...edit, requestId: requestId(), basis: "old" })).toMatchObject({ kind: "stale" });
		expect(await save({ ...edit, requestId: requestId(), id: "sale-nope" })).toMatchObject({ kind: "gone" });
		expect(await save({ ...edit, requestId: requestId(), tag: "other-word" })).toMatchObject({
			kind: "refused",
			first: "tag",
		});
		const fresh = saleEventBasis(row.fields);
		expect(fresh).toBe(row.basis);
	});

	test("a refused edit is told apart from an old read: the row is either as it was read or it is not", async () => {
		const answer = await save(
			good({ name: "Race Me", tag: "race-me", start: "2027-04-01", end: "2027-04-03" }),
		);
		if (answer.kind !== "saved") throw new Error("not saved");
		const row = await rowOf(answer.id);
		const db = createDb(env.DB);
		expect(await saleEventStillAsRead(db, row.id, row.fields)).toBe(true);
		expect(
			await saleEventStillAsRead(db, row.id, { ...row.fields, budgetCents: row.fields.budgetCents + 1 }),
		).toBe(false);
		expect(await saleEventStillAsRead(db, "sale-nope", row.fields)).toBe(false);
		expect(await saleEventStillAsRead(db, row.id, { ...row.fields, end: row.fields.start })).toBe(false);
	});

	test("the pickers offer the events that are on or coming, and not the closed ones", async () => {
		const res = await call("/api/tags", { as: "morticia" });
		const list = definedTagsListSchema.parse(await res.json());
		const names = list.tags.map((t) => t.name);
		expect(names).toContain("cyber-week");
		expect(names).toContain("winter-sale");
		const later = await call("/api/tags", { as: "morticia", now: "2030-01-01T15:00:00Z" });
		expect(definedTagsListSchema.parse(await later.json()).tags.map((t) => t.name)).not.toContain(
			"cyber-week",
		);
	});

	test("rejects stray fields, a bad day and a budget past the limit before they reach core", async () => {
		expect((await post("gomez", { ...good(), extra: 1 })).status).toBe(400);
		expect((await post("gomez", { ...good(), budgetCents: 99_999_999_999 })).status).toBe(400);
		expect((await post("gomez", { ...good(), budgetCents: 1.5 })).status).toBe(400);
		const res = await save(good({ start: "not a day" }));
		expect(res).toMatchObject({ kind: "refused", first: "start" });
	});
});

describe("the sale_events table's own guards", () => {
	test("refuses DELETE, REPLACE, a new id, a new word and a new creation moment", async () => {
		await save(good({ name: "Guarded", tag: "guarded-sale", start: "2027-04-01", end: "2027-04-02" }));
		const before = await count("sale_events");
		expect(await failure(() => sql("DELETE FROM sale_events"))).toMatch(/never deleted/);
		expect(
			await failure(() => sql("INSERT OR REPLACE INTO sale_events SELECT * FROM sale_events LIMIT 1")),
		).toMatch(/never replaced/);
		expect(await failure(() => sql("UPDATE sale_events SET id = 'other'"))).toMatch(/never changes/);
		expect(await failure(() => sql("UPDATE sale_events SET tag = 'other-word'"))).toMatch(/never changes/);
		expect(await failure(() => sql("UPDATE sale_events SET created_at = '2020-01-01T00:00:00Z'"))).toMatch(
			/never changes/,
		);
		expect(await count("sale_events")).toBe(before);
	});

	test("refuses a row the checks refuse: bad word, last day before the first, 60 days or more, no budget, too big", async () => {
		const insert = (over: Record<string, string | number>) => {
			const row = {
				id: "sale-x",
				name: "X",
				tag: "xx",
				start_date: "2027-05-01",
				end_date: "2027-05-02",
				budget_cents: 100,
				created_at: "2026-12-01T10:00:00.000Z",
				...over,
			};
			const quoted = Object.values(row).map((v) => (typeof v === "number" ? String(v) : `'${v}'`));
			return sql(`INSERT INTO sale_events (${Object.keys(row).join(", ")}) VALUES (${quoted.join(", ")})`);
		};
		await insert({ id: "sale-ok" });
		for (const over of [
			{ tag: "Upper" },
			{ tag: "two--hyphens" },
			{ tag: "ends-" },
			{ tag: "has1digit" },
			{ name: "   " },
			{ end_date: "2027-04-30" },
			{ end_date: "2027-06-30" },
			{ start_date: "2027-02-30" },
			{ budget_cents: 0 },
			{ budget_cents: 10_000_001 },
		]) {
			expect(await failure(() => insert({ id: "sale-bad", ...over })), JSON.stringify(over)).toMatch(
				/CHECK|constraint/i,
			);
		}
		expect(await failure(() => insert({ id: "sale-edge", end_date: "2027-06-29" }))).toBe("");
	});
});
