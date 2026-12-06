import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	cardBasis,
	cardFormCheck,
	cardLookup,
	parseIsoDate,
	type CardRecord,
	type CardsSnapshot,
} from "@home-budget/core";
import {
	cardEndResultSchema,
	cardRemoveResultSchema,
	cardSaveResultSchema,
	cardsSnapshotSchema,
} from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import {
	persistCardEdit,
	persistCardEnd,
	persistCardRemove,
	persistNewCard,
} from "../../src/api/card-writes.ts";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

/** A made-up terminal number on a bank line, built from parts. */
const TERMINAL = ["S", "0000", "5821"].join("");

seedApi();

// The seed's "today" is Thu 2026-12-03. Its cards: 1313 (Gomez, always), 0666 (Morticia, through Sep 30), 1031 (Morticia, from Oct 1).
let made = 0;
const requestId = (): string => `card-request-${String(++made).padStart(4, "0")}`;
/** A card number no other test has used (an always-open row would overlap a second one). */
let freshCount = 0;
const fresh = (): string => {
	freshCount += 1;
	return String(2000 + freshCount);
};

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string): Promise<number> => {
	const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
	return row?.n ?? -1;
};
const counts = async () => ({ cards: await count("cards"), audit: await count("audit_log") });

const snapshot = async (as: Who = "gomez"): Promise<CardsSnapshot> => {
	const res = await call("/api/cards/snapshot", { as });
	expect(res.status).toBe(200);
	return cardsSnapshotSchema.parse(await res.json());
};
const card = async (id: string): Promise<CardRecord | undefined> =>
	(await snapshot()).cards.find((c) => c.id === id);
const post = (as: Who, body: unknown) => call("/api/cards", { as, method: "POST", body });
const end = (as: Who, id: string, body: unknown) =>
	call(`/api/cards/${id}/end`, { as, method: "POST", body });
const remove = (as: Who, id: string, body: unknown) =>
	call(`/api/cards/${id}/remove`, { as, method: "POST", body });

const saved = async (body: object) => {
	const res = await post("gomez", {
		last4: fresh(),
		owner: "gomez",
		notes: "",
		requestId: requestId(),
		...body,
	});
	expect(res.status).toBe(200);
	return cardSaveResultSchema.parse(await res.json());
};
/** Makes a new row and returns what the page would read of it. */
const made1 = async (over: object = {}): Promise<CardRecord> => {
	const answer = await saved(over);
	if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
	const found = await card(answer.id);
	if (found === undefined) throw new Error("not listed");
	return found;
};
const asBody = (c: CardRecord, over: object = {}) => ({
	requestId: requestId(),
	id: c.id,
	basis: cardBasis(c),
	last4: c.last4,
	owner: c.owner,
	...(c.from === undefined ? {} : { from: c.from }),
	...(c.to === undefined ? {} : { to: c.to }),
	notes: c.notes,
	...over,
});

describe("GET /api/cards/snapshot", () => {
	test("is what the page needs and what its look-up reads a line with, and nothing of a bank line", async () => {
		const s = await snapshot();
		expect(s.today).toBe("2026-12-03");
		expect(s.cards.slice(0, 3)).toEqual([
			{ id: "card-001", last4: "1313", owner: "gomez", notes: "" },
			{ id: "card-002", last4: "0666", owner: "morticia", to: "2026-09-30", notes: "" },
			{ id: "card-003", last4: "1031", owner: "morticia", from: "2026-10-01", notes: "" },
		]);
		expect(s.people).toEqual([
			{ value: "gomez", label: "Gomez" },
			{ value: "morticia", label: "Morticia" },
		]);
		expect(s.virtualCardOwner).toBe("gomez");
		expect(s.aliases.length).toBeGreaterThan(0);
		expect(s.aliases.every((a) => !("envelopeId" in a))).toBe(true);
		expect(s.movements.length).toBeGreaterThan(0);
		expect(s.words.cardWord).not.toBe("");
	});

	test("the look-up reads a line from the Worker's own snapshot the way the page does", async () => {
		const s = await snapshot();
		const line = `Purchase authorized on 12/01 HEMLOCK & CO NY ${TERMINAL} Card 1031`;
		expect(cardLookup(s, { text: line, day: "", moneyIn: false })).toMatchObject({
			kind: "read",
			owner: "morticia",
			rule: "card",
		});
		expect(cardLookup(s, { text: line, day: "2026-09-30", moneyIn: false })).toMatchObject({
			owner: "household",
			rule: "default",
		});
	});

	test("a Member is refused (403) and nobody is a 401; an archived row is not in it", async () => {
		expect(await refused(await call("/api/cards/snapshot", { as: "morticia" }))).toMatchObject({
			status: 403,
			code: "forbidden",
		});
		expect((await call("/api/cards/snapshot")).status).toBe(401);
		const target = await made1();
		const removed = await remove("gomez", target.id, { requestId: requestId(), basis: cardBasis(target) });
		expect(cardRemoveResultSchema.parse(await removed.json())).toEqual({ kind: "removed" });
		expect((await snapshot()).cards.map((c) => c.id)).not.toContain(target.id);
	});

	test("a Member is refused (403) before the body is read, and nobody is a 401, on every write route", async () => {
		const before = await counts();
		for (const path of ["/api/cards", "/api/cards/card-001/end", "/api/cards/card-001/remove"]) {
			expect(
				(await call(path, { as: "morticia", method: "POST", body: { nonsense: true } })).status,
				path,
			).toBe(403);
			expect((await call(path, { method: "POST", body: { nonsense: true } })).status, path).toBe(401);
		}
		expect(await counts()).toEqual(before);
	});
});

describe("POST /api/cards: a new row", () => {
	test("adds it, writes one audit line, and a repeat of the press writes nothing", async () => {
		const before = await counts();
		const request = requestId();
		const body = {
			requestId: request,
			last4: fresh(),
			owner: "morticia",
			from: "2026-12-04",
			notes: "New card.",
		};
		const res = await post("gomez", body);
		expect(res.status).toBe(200);
		const answer = cardSaveResultSchema.parse(await res.json());
		expect(answer).toEqual({ kind: "saved", id: `card-req-${request}`, change: "created" });
		expect(await counts()).toEqual({ cards: before.cards + 1, audit: before.audit + 1 });
		const [row] = await rows(`SELECT * FROM cards WHERE id = 'card-req-${request}'`);
		expect(row).toMatchObject({
			last4: body.last4,
			owner: "morticia",
			from_date: "2026-12-04",
			to_date: null,
			notes: "New card.",
			created_at: "2026-12-03T15:00:00.000Z",
			archived_at: null,
		});
		const [line] = await rows(
			`SELECT action, table_name, actor_id, before, after FROM audit_log WHERE after LIKE '%${request}%'`,
		);
		expect(line).toMatchObject({ action: "create", table_name: "cards", actor_id: "gomez", before: null });
		expect(JSON.parse(String(line?.after))).toMatchObject({
			last4: body.last4,
			owner: "morticia",
			requestId: request,
		});
		const again = await post("gomez", body);
		expect(cardSaveResultSchema.parse(await again.json())).toEqual(answer);
		expect(await counts()).toEqual({ cards: before.cards + 1, audit: before.audit + 1 });
		const other = await post("gomez", { ...body, owner: "gomez" });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		expect(await counts()).toEqual({ cards: before.cards + 1, audit: before.audit + 1 });
	});

	test("refuses a form core refuses, in core's words, and writes nothing", async () => {
		const before = await counts();
		const form = { last4: "12", owner: "", from: "2026-12-04", to: "2026-12-01", notes: "n".repeat(250) };
		const res = await post("gomez", { requestId: requestId(), ...form });
		const answer = cardSaveResultSchema.parse(await res.json());
		const s = await snapshot();
		const core = cardFormCheck(s, {
			last4: form.last4,
			owner: form.owner,
			from: form.from,
			to: form.to,
			notes: form.notes,
		});
		expect(answer.kind).toBe("refused");
		if (answer.kind === "refused" && !core.ok) {
			expect(answer.errors).toEqual(core.errors);
			expect(answer.first).toBe(core.first);
			expect(Object.keys(answer.errors)).toEqual(["last4", "owner", "to", "notes"]);
		}
		expect(await counts()).toEqual(before);
	});

	test("refuses days that overlap another row for the same card", async () => {
		const before = await counts();
		const res = await post("gomez", {
			requestId: requestId(),
			last4: "1313",
			owner: "morticia",
			from: "2026-12-10",
			notes: "",
		});
		const answer = cardSaveResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "refused", first: "last4" });
		expect(await counts()).toEqual(before);
	});

	test("replacing a card: end the old row, then add the new card from the next day", async () => {
		const old = await made1({ from: "2026-06-01" });
		const done = await end("gomez", old.id, {
			requestId: requestId(),
			basis: cardBasis(old),
			on: "2026-12-10",
		});
		expect(cardEndResultSchema.parse(await done.json())).toMatchObject({ kind: "ended", same: false });
		const next = await saved({ last4: old.last4, owner: "morticia", from: "2026-12-11" });
		expect(next).toMatchObject({ kind: "saved", change: "created" });
		const s = await snapshot();
		const line = (day: string) =>
			cardLookup(s, {
				text: `Purchase authorized on 12/01 HEMLOCK & CO NY ${TERMINAL} Card ${old.last4}`,
				day,
				moneyIn: false,
			});
		expect(line("2026-12-10")).toMatchObject({ owner: "gomez" });
		expect(line("2026-12-11")).toMatchObject({ owner: "morticia" });
	});
});

describe("POST /api/cards: a change", () => {
	test("changes the row where it is, with a before and an after in the audit line; a repeat writes nothing", async () => {
		const target = await made1({ from: "2026-11-03" });
		const before = await counts();
		const body = asBody(target, { owner: "morticia", notes: "Hers now." });
		const res = await post("gomez", body);
		expect(cardSaveResultSchema.parse(await res.json())).toEqual({
			kind: "saved",
			id: target.id,
			change: "edited",
		});
		expect(await counts()).toEqual({ cards: before.cards, audit: before.audit + 1 });
		expect(await card(target.id)).toEqual({ ...target, owner: "morticia", notes: "Hers now." });
		const [line] = await rows(
			`SELECT action, before, after FROM audit_log WHERE after LIKE '%${body.requestId}%'`,
		);
		expect(line?.action).toBe("update");
		expect(JSON.parse(String(line?.before))).toMatchObject({ owner: "gomez", notes: "" });
		expect(JSON.parse(String(line?.after))).toMatchObject({
			owner: "morticia",
			notes: "Hers now.",
			requestId: body.requestId,
		});
		const again = await post("gomez", body);
		expect(cardSaveResultSchema.parse(await again.json())).toMatchObject({ change: "edited" });
		expect(await counts()).toEqual({ cards: before.cards, audit: before.audit + 1 });
		expect(await refused(await post("gomez", { ...body, notes: "Other." }))).toMatchObject({ status: 409 });
	});

	test("a form with nothing different writes nothing", async () => {
		const target = await made1();
		const before = await counts();
		const res = await post("gomez", asBody(target));
		expect(cardSaveResultSchema.parse(await res.json())).toEqual({
			kind: "saved",
			id: target.id,
			change: "same",
		});
		expect(await counts()).toEqual(before);
	});

	test("a page that is out of date is stale; a row that is gone is gone; nothing is written", async () => {
		const target = await made1();
		const old = cardBasis(target);
		await post("gomez", asBody(target, { notes: "Changed first." }));
		const before = await counts();
		const stale = await post("gomez", asBody(target, { basis: old, owner: "morticia" }));
		expect(cardSaveResultSchema.parse(await stale.json())).toMatchObject({ kind: "stale" });
		const gone = await post("gomez", asBody(target, { id: "nope" }));
		expect(cardSaveResultSchema.parse(await gone.json())).toMatchObject({ kind: "gone" });
		const none = await post("gomez", { ...asBody(target), basis: undefined });
		expect(cardSaveResultSchema.parse(await none.json())).toMatchObject({ kind: "stale" });
		expect(await counts()).toEqual(before);
		expect((await card(target.id))?.notes).toBe("Changed first.");
	});

	test("the write itself refuses a row that changed after the check: no audit line, nothing changed", async () => {
		const target = await made1();
		const db = createDb(env.DB);
		const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
		const clock = {
			now: new Date("2026-12-03T15:00:00Z"),
			today: parseIsoDate("2026-12-03"),
			timeZone: "America/New_York",
			overridden: true,
		};
		await sql(`UPDATE cards SET notes = 'Someone got here first.' WHERE id = '${target.id}'`);
		const before = await counts();
		const fields = { last4: target.last4, owner: "morticia", notes: "" };
		const common = { requestId: "race-1", request: "x", viewer, clock, answer: {} };
		expect(await persistCardEdit(db, { ...common, id: target.id, before: target, fields })).toBe(false);
		expect(
			await persistCardEnd(db, {
				...common,
				requestId: "race-2",
				id: target.id,
				before: target,
				endOn: null,
			}),
		).toBe(false);
		expect(
			await persistCardRemove(db, { ...common, requestId: "race-3", id: target.id, before: target }),
		).toBe(false);
		expect(await counts()).toEqual(before);
		expect(
			(await rows(`SELECT owner, notes, archived_at, to_date FROM cards WHERE id = '${target.id}'`)).at(0),
		).toEqual({ owner: "gomez", notes: "Someone got here first.", archived_at: null, to_date: null });
	});
});

describe("the writes keep one card's days from overlapping (two admin tabs saving at once)", () => {
	const db = createDb(env.DB);
	const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
	const clock = {
		now: new Date("2026-12-03T15:00:00Z"),
		today: parseIsoDate("2026-12-03"),
		timeZone: "America/New_York",
		overridden: true,
	};
	const common = (id: string) => ({ requestId: id, request: id, viewer, clock, answer: { kind: "saved" } });
	/** Another tab's row, put straight into the table. */
	const otherTab = (id: string, last4: string, from: string | null, to: string | null) =>
		sql(
			`INSERT INTO cards (id, last4, owner, from_date, to_date, notes, created_at) VALUES ('${id}', '${last4}', 'morticia', ${from === null ? "NULL" : `'${from}'`}, ${to === null ? "NULL" : `'${to}'`}, '', '2026-12-03T14:00:00.000Z')`,
		);

	test("a new row that overlaps a row another tab just added is not written, and neither is its audit line", async () => {
		const last4 = fresh();
		await otherTab("tab-a", last4, "2026-01-01", null);
		const before = await counts();
		const written = await persistNewCard(db, {
			...common("clash-new-1"),
			fields: { last4, owner: "gomez", from: parseIsoDate("2026-06-01"), notes: "" },
		});
		expect(written).toBeUndefined();
		expect(await counts()).toEqual(before);
	});

	test("the days touch at one day: overlap; the next day: no overlap; an archived row or another card doesn't count", async () => {
		const last4 = fresh();
		await otherTab("tab-b", last4, "2026-01-01", "2026-03-31");
		const fields = (from: string, to?: string) => ({
			last4,
			owner: "gomez",
			from: parseIsoDate(from),
			...(to === undefined ? {} : { to: parseIsoDate(to) }),
			notes: "",
		});
		const before = await counts();
		// Starts on the last day of the other row: they share that day.
		expect(
			await persistNewCard(db, { ...common("touch-1"), fields: fields("2026-03-31", "2026-04-30") }),
		).toBeUndefined();
		// Ends on the day before the other starts: no shared day.
		expect(
			await persistNewCard(db, { ...common("touch-2"), fields: fields("2025-12-01", "2025-12-31") }),
		).toBe("card-req-touch-2");
		// Starts the day after the other ends.
		expect(
			await persistNewCard(db, { ...common("touch-3"), fields: fields("2026-04-01", "2026-04-30") }),
		).toBe("card-req-touch-3");
		expect(await counts()).toEqual({ cards: before.cards + 2, audit: before.audit + 2 });
		await sql("UPDATE cards SET archived_at = '2026-12-03T14:30:00.000Z' WHERE id = 'tab-b'");
		expect(
			await persistNewCard(db, { ...common("touch-4"), fields: fields("2026-02-01", "2026-02-28") }),
		).toBe("card-req-touch-4");
		const elsewhere = fresh();
		expect(
			await persistNewCard(db, {
				...common("touch-5"),
				fields: { ...fields("2026-02-01"), last4: elsewhere },
			}),
		).toBe("card-req-touch-5");
	});

	test("ending on the day another row starts shares that day: overlap", async () => {
		const last4 = fresh();
		await otherTab("tab-d", last4, "2026-06-15", null);
		const before = await counts();
		const fields = (to: string) => ({
			last4,
			owner: "gomez",
			from: parseIsoDate("2026-05-01"),
			to: parseIsoDate(to),
			notes: "",
		});
		expect(await persistNewCard(db, { ...common("share-1"), fields: fields("2026-06-15") })).toBeUndefined();
		expect(await persistNewCard(db, { ...common("share-2"), fields: fields("2026-06-14") })).toBe(
			"card-req-share-2",
		);
		expect(await counts()).toEqual({ cards: before.cards + 1, audit: before.audit + 1 });
	});

	test("a copy of the same press writes once and answers undefined the second time, with one audit line", async () => {
		const last4 = fresh();
		const write = { ...common("same-press-1"), fields: { last4, owner: "gomez", notes: "" } };
		const before = await counts();
		expect(await persistNewCard(db, write)).toBe("card-req-same-press-1");
		expect(await persistNewCard(db, write)).toBeUndefined();
		expect(await counts()).toEqual({ cards: before.cards + 1, audit: before.audit + 1 });
	});

	test("an edit or an end day that another tab's row now blocks writes nothing", async () => {
		const target = await made1({ from: "2026-05-01", to: "2026-05-31" });
		await otherTab("tab-c", target.last4, "2026-07-01", "2026-07-31");
		const before = await counts();
		// Edit: stretching to the other row's days.
		const edit = await persistCardEdit(db, {
			...common("clash-edit-1"),
			id: target.id,
			before: target,
			fields: {
				last4: target.last4,
				owner: "gomez",
				from: parseIsoDate("2026-05-01"),
				to: parseIsoDate("2026-07-15"),
				notes: "",
			},
		});
		expect(edit).toBe(false);
		// End: clearing the last day makes it open-ended, over the other row.
		const cleared = await persistCardEnd(db, {
			...common("clash-end-1"),
			id: target.id,
			before: target,
			endOn: null,
		});
		expect(cleared).toBe(false);
		expect(await counts()).toEqual(before);
		expect((await card(target.id))?.to).toBe("2026-05-31");
		// Moving the last day inside the gap is fine.
		const ok = await persistCardEnd(db, {
			...common("clash-end-2"),
			id: target.id,
			before: target,
			endOn: parseIsoDate("2026-06-15"),
		});
		expect(ok).toBe(true);
	});
});

describe("POST /api/cards/:id/end", () => {
	test("sets the last day, keeps the row, writes one audit line, and a repeat writes nothing", async () => {
		const target = await made1({ from: "2026-11-03" });
		const before = await counts();
		const request = requestId();
		const body = { requestId: request, basis: cardBasis(target), on: "2026-12-31" };
		const res = await end("gomez", target.id, body);
		expect(cardEndResultSchema.parse(await res.json())).toEqual({
			kind: "ended",
			on: "2026-12-31",
			same: false,
		});
		expect((await rows(`SELECT to_date, archived_at FROM cards WHERE id = '${target.id}'`)).at(0)).toEqual({
			to_date: "2026-12-31",
			archived_at: null,
		});
		expect(await counts()).toEqual({ cards: before.cards, audit: before.audit + 1 });
		const [line] = await rows(`SELECT action, before, after FROM audit_log WHERE after LIKE '%${request}%'`);
		expect(line?.action).toBe("update");
		expect(JSON.parse(String(line?.before))).toEqual({ to: null });
		expect(JSON.parse(String(line?.after))).toMatchObject({ to: "2026-12-31", requestId: request });
		const again = await end("gomez", target.id, body);
		expect(cardEndResultSchema.parse(await again.json())).toMatchObject({ kind: "ended", on: "2026-12-31" });
		expect(await counts()).toEqual({ cards: before.cards, audit: before.audit + 1 });
		expect(await refused(await end("gomez", target.id, { ...body, on: "2027-01-01" }))).toMatchObject({
			status: 409,
		});
	});

	test("No end clears the last day, writes one audit line, and a card with none is no write", async () => {
		const target = await made1({ from: "2026-11-03", to: "2027-02-02" });
		const before = await counts();
		const request = requestId();
		const body = { requestId: request, basis: cardBasis(target), on: null };
		const res = await end("gomez", target.id, body);
		expect(cardEndResultSchema.parse(await res.json())).toEqual({ kind: "ended", on: null, same: false });
		expect((await card(target.id))?.to).toBeUndefined();
		expect(await counts()).toEqual({ cards: before.cards, audit: before.audit + 1 });
		const [line] = await rows(`SELECT before, after FROM audit_log WHERE after LIKE '%${request}%'`);
		expect(JSON.parse(String(line?.before))).toEqual({ to: "2027-02-02" });
		expect(JSON.parse(String(line?.after))).toMatchObject({ to: null, requestId: request });
		const open = await card(target.id);
		if (open === undefined) throw new Error("missing");
		const same = await end("gomez", target.id, { requestId: requestId(), basis: cardBasis(open), on: null });
		expect(cardEndResultSchema.parse(await same.json())).toEqual({ kind: "ended", on: null, same: true });
		expect(await counts()).toEqual({ cards: before.cards, audit: before.audit + 1 });
	});

	test("the day it already has is no write", async () => {
		const target = await made1({ from: "2026-11-03", to: "2027-02-02" });
		const before = await counts();
		const res = await end("gomez", target.id, {
			requestId: requestId(),
			basis: cardBasis(target),
			on: "2027-02-02",
		});
		expect(cardEndResultSchema.parse(await res.json())).toEqual({
			kind: "ended",
			on: "2027-02-02",
			same: true,
		});
		expect(await counts()).toEqual(before);
	});

	test("before the row starts is refused in words; stale and gone are answers; a day that isn't a day is a 400", async () => {
		const target = await made1({ from: "2026-11-03" });
		const before = await counts();
		const early = await end("gomez", target.id, {
			requestId: requestId(),
			basis: cardBasis(target),
			on: "2026-11-02",
		});
		expect(cardEndResultSchema.parse(await early.json())).toEqual({
			kind: "refused",
			message: "It can't end before it starts (Nov 3, 2026).",
		});
		const stale = await end("gomez", target.id, { requestId: requestId(), basis: "[]", on: "2026-12-31" });
		expect(cardEndResultSchema.parse(await stale.json())).toMatchObject({ kind: "stale" });
		const gone = await end("gomez", "nope", { requestId: requestId(), basis: "[]", on: "2026-12-31" });
		expect(cardEndResultSchema.parse(await gone.json())).toMatchObject({ kind: "gone" });
		const bad = await end("gomez", target.id, {
			requestId: requestId(),
			basis: cardBasis(target),
			on: "soon",
		});
		expect(bad.status).toBe(400);
		expect(await counts()).toEqual(before);
	});

	test("an end that would leave the days overlapping another row for the card is refused", async () => {
		const first = await made1({ from: "2026-05-01", to: "2026-06-30" });
		await saved({ last4: first.last4, from: "2026-07-01" });
		const before = await counts();
		const res = await end("gomez", first.id, { requestId: requestId(), basis: cardBasis(first), on: null });
		expect(cardEndResultSchema.parse(await res.json())).toMatchObject({ kind: "refused" });
		expect(await counts()).toEqual(before);
		expect((await card(first.id))?.to).toBe("2026-06-30");
	});
});

describe("POST /api/cards/:id/remove", () => {
	test("archives the row (it is still in the table), leaves the list, and a repeat writes nothing", async () => {
		const target = await made1();
		const before = await counts();
		const request = requestId();
		const body = { requestId: request, basis: cardBasis(target) };
		const res = await remove("gomez", target.id, body);
		expect(cardRemoveResultSchema.parse(await res.json())).toEqual({ kind: "removed" });
		expect(await card(target.id)).toBeUndefined();
		const [row] = await rows(`SELECT archived_at FROM cards WHERE id = '${target.id}'`);
		expect(row?.archived_at).toBe("2026-12-03T15:00:00.000Z");
		const list = await (await call("/api/cards", { as: "gomez" })).json<{ cards: { id: string }[] }>();
		expect(list.cards.map((c) => c.id)).not.toContain(target.id);
		expect(await counts()).toEqual({ cards: before.cards, audit: before.audit + 1 });
		const [line] = await rows(`SELECT action FROM audit_log WHERE after LIKE '%${request}%'`);
		expect(line?.action).toBe("archive");
		const again = await remove("gomez", target.id, body);
		expect(cardRemoveResultSchema.parse(await again.json())).toEqual({ kind: "removed" });
		expect(await counts()).toEqual({ cards: before.cards, audit: before.audit + 1 });
		const next = await remove("gomez", target.id, { requestId: requestId(), basis: body.basis });
		expect(cardRemoveResultSchema.parse(await next.json())).toMatchObject({ kind: "gone" });
		expect(
			await refused(await remove("gomez", target.id, { requestId: request, basis: "other" })),
		).toMatchObject({
			status: 409,
		});
	});

	test("a stale page is refused and writes nothing", async () => {
		const target = await made1();
		const old = cardBasis(target);
		await post("gomez", asBody(target, { notes: "Changed first." }));
		const before = await counts();
		const res = await remove("gomez", target.id, { requestId: requestId(), basis: old });
		expect(cardRemoveResultSchema.parse(await res.json())).toMatchObject({ kind: "stale" });
		expect(await card(target.id)).toBeDefined();
		expect(await counts()).toEqual(before);
	});

	test("the database refuses to delete a row at all", async () => {
		const target = await made1();
		await expect(sql(`DELETE FROM cards WHERE id = '${target.id}'`)).rejects.toThrow();
	});
});
