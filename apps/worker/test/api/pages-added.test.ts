import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	parseIsoDate,
	recentlyAdded,
	RECENT_ADDS_DAYS,
	RECENT_ADDS_LIMIT,
	type PartnerSnapshot,
} from "@home-budget/core";
import {
	dashboardSnapshotSchema,
	MAX_REQUEST_ID_LENGTH,
	partnerAddAnswerSchema,
	partnerAddResultSchema,
	partnerSnapshotSchema,
	undoResultSchema,
} from "@home-budget/core/wire";
import type { StoredEntry } from "../../src/db/map.ts";
import { addedFactsOf, addedSince } from "../../src/api/added.ts";
import { call, NOW, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The facts "Recently added" reads (`snapshot.added`): who added an entry, when, and whether it was touched since.
// These go through the real routes and a real D1: add, read, change, undo.

let counter = 0;
const requestId = (): string => `added-req-${String((counter += 1)).padStart(4, "0")}`;

/**
 * Every test lives in its own "era": a clock 20 days after the last one's, so the 16-day window of one test never holds
 * another's entries (the tests share one database, and the list keeps only the newest few).
 */
interface Era {
	/** The clock for the era (X-Now). */
	readonly at: string;
	readonly now: Date;
	/** The household's day at that moment. */
	readonly day: string;
}
const eraOf = (n: number): Era => {
	const now = new Date(Date.parse(NOW) + n * 20 * 24 * 60 * 60 * 1000);
	return { at: now.toISOString(), now, day: now.toISOString().slice(0, 10) };
};

const snapshotOf = async (as: Who, era: Era, path = "/api/snapshot/partner"): Promise<PartnerSnapshot> => {
	const res = await call(path, { as, now: era.at });
	expect(res.status).toBe(200);
	return partnerSnapshotSchema.parse(await res.json());
};
const factsOf = async (as: Who, era: Era) => (await snapshotOf(as, era)).added ?? [];
const factFor = async (as: Who, era: Era, entryId: string) =>
	(await factsOf(as, era)).find((f) => f.entryId === entryId);

const add = async (as: Who, era: Era, extra: Record<string, unknown> = {}) => {
	const id = requestId();
	const res = await call("/api/entries", {
		as,
		method: "POST",
		now: era.at,
		body: {
			kind: "add",
			amountCents: 1_500,
			note: "socks",
			date: era.day,
			envelopeId: "shopping",
			requestId: id,
			...extra,
		},
	});
	expect(res.status).toBe(200);
	const answer: unknown = await res.json();
	expect(answer).toMatchObject({ kind: "write" });
	return { id: `entry-${id}`, requestId: id, answer };
};
const undo = (as: Who, era: Era, entryId: string, id: string = requestId()) =>
	call(`/api/entries/${entryId}/undo`, { as, method: "POST", body: { requestId: id }, now: era.at });

const rowOf = (snapshot: PartnerSnapshot, era: Era, entryId: string) =>
	recentlyAdded(snapshot, era.now).rows.find((r) => r.entryId === entryId);

const audit = (id: string, at: string) =>
	sql(
		`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id) VALUES ('${at}', 'person', 'gomez', 'update', 'entries', '${id}')`,
	);

/** A typed entry with a creator, written straight into the table. */
let seeded = 0;
const insertTyped = async (
	at: string,
	options: { createdBy?: string | null; source?: string; archived?: boolean } = {},
) => {
	seeded += 1;
	const id = `entry-9${String(seeded).padStart(4, "0")}`;
	const { createdBy = "morticia", source = "typed", archived = false } = options;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at, archived_at)
		 VALUES ('${id}', '2026-12-03', -500, 'charged', '${source}', 0, 'fact probe', 'morticia', ${
				createdBy === null ? "NULL" : `'${createdBy}'`
			}, '${at}', '${at}', ${archived ? `'${at}'` : "NULL"})`,
	);
	return id;
};
const before = (era: Era, ms: number): string => new Date(era.now.getTime() - ms).toISOString();
const DAY = 24 * 60 * 60 * 1000;

describe("Add it answers with the entry's id", () => {
	test("the write answer carries entryId; a repeat of the request carries it too; the plan is unchanged", async () => {
		const era = eraOf(1);
		const first = await add("morticia", era);
		expect(first.answer).toMatchObject({ kind: "write", entryId: first.id });
		const again = await call("/api/entries", {
			as: "morticia",
			method: "POST",
			now: era.at,
			body: {
				kind: "add",
				amountCents: 9_999,
				note: "edited",
				date: era.day,
				requestId: first.requestId,
			},
		});
		expect(await again.json()).toEqual(first.answer);
		const rows = await env.DB.prepare(`SELECT created_by FROM entries WHERE id = '${first.id}'`).all();
		expect(rows.results).toEqual([{ created_by: "morticia" }]);
	});

	test("a problem answer has no entry id; a charge from the dashboard has one", async () => {
		const era = eraOf(2);
		const refused = await call("/api/entries", {
			as: "morticia",
			method: "POST",
			now: era.at,
			body: { kind: "add", amountCents: 0, note: "zero", date: era.day, requestId: requestId() },
		});
		const body = partnerAddResultSchema.parse(await refused.json());
		expect(body.kind).toBe("problem");
		expect(JSON.stringify(body)).not.toContain("entryId");
		const id = requestId();
		const charge = await call("/api/entries", {
			as: "gomez",
			method: "POST",
			now: era.at,
			body: { kind: "charge", amountCents: 700, note: "charge probe", date: era.day, requestId: id },
		});
		expect(await charge.json()).toMatchObject({ kind: "write", entryId: `entry-${id}` });
	});
});

describe("the longest request id", () => {
	const body = (era: Era, id: string) => ({
		kind: "add",
		amountCents: 400,
		note: "long id",
		date: era.day,
		requestId: id,
	});

	test("58 characters (the most that fits in an entry id) writes, reads back on both snapshots and answers in the wire's shape", async () => {
		const era = eraOf(17);
		const id = "a".repeat(58);
		const res = await call("/api/entries", {
			as: "morticia",
			method: "POST",
			now: era.at,
			body: body(era, id),
		});
		expect(res.status).toBe(200);
		const answer = partnerAddAnswerSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "write", entryId: `entry-${id}` });
		expect(id).toHaveLength(MAX_REQUEST_ID_LENGTH);
		expect(`entry-${id}`).toHaveLength(64);
		for (const as of ["morticia", "gomez"] as const) {
			expect((await factFor(as, era, `entry-${id}`))?.addedBy).toBe("morticia");
			const dashboard = await call("/api/snapshot/dashboard", { as, now: era.at });
			expect(dashboard.status).toBe(200);
		}
	});

	test("59 and 64 characters are refused as a bad request, and nothing is written", async () => {
		const era = eraOf(18);
		for (const length of [59, 64]) {
			const id = "b".repeat(length);
			const res = await call("/api/entries", {
				as: "morticia",
				method: "POST",
				now: era.at,
				body: body(era, id),
			});
			expect(res.status).toBe(400);
			expect(await env.DB.prepare(`SELECT id FROM entries WHERE id = 'entry-${id}'`).all()).toMatchObject({
				results: [],
			});
		}
		expect((await call("/api/snapshot/partner", { as: "gomez", now: era.at })).status).toBe(200);
	});

	test("the other write routes hold to the same limit (a move, an undo, a charge)", async () => {
		const era = eraOf(19);
		const long = "c".repeat(59);
		const move = await call("/api/envelope-moves", {
			as: "morticia",
			method: "POST",
			now: era.at,
			body: { fromEnvelopeId: "groceries", toEnvelopeId: "eatingout", cents: 100, requestId: long },
		});
		expect(move.status).toBe(400);
		const undone = await call("/api/entries/entry-x/undo", {
			as: "morticia",
			method: "POST",
			now: era.at,
			body: { requestId: long },
		});
		expect(undone.status).toBe(400);
		const charge = await call("/api/entries", {
			as: "gomez",
			method: "POST",
			now: era.at,
			body: { kind: "charge", amountCents: 100, note: "c", date: era.day, requestId: long },
		});
		expect(charge.status).toBe(400);
	});
});

describe("the snapshot's added facts", () => {
	test("an Add it shows as a fact in both snapshots: who, when, untouched, not confirmed", async () => {
		const era = eraOf(3);
		const { id } = await add("morticia", era);
		for (const as of ["morticia", "gomez"] as const) {
			expect(await factFor(as, era, id)).toEqual({
				entryId: id,
				addedBy: "morticia",
				addedAt: era.at,
				updatedAt: era.at,
				confirmed: false,
			});
		}
		for (const as of ["gomez", "morticia"] as const) {
			const dashboard = dashboardSnapshotSchema.parse(
				await (await call("/api/snapshot/dashboard", { as, now: era.at })).json(),
			);
			expect(dashboard.added?.some((f) => f.entryId === id)).toBe(true);
		}
	});

	test("the list is an array even when nothing was added lately, and the seed's typed entries are in it", async () => {
		expect(await factsOf("gomez", eraOf(40))).toEqual([]);
		const seededFacts = await factsOf("gomez", eraOf(0));
		expect(seededFacts.map((f) => f.entryId).sort()).toEqual(["entry-002", "entry-004", "entry-007"]);
	});

	test("recentlyAdded reads it: the person who added it may undo, the admin may, another Member may not", async () => {
		const era = eraOf(4);
		const { id } = await add("morticia", era, { note: "mine to take back" });
		const mine = rowOf(await snapshotOf("morticia", era), era, id);
		expect(mine).toMatchObject({
			entryId: id,
			label: "mine to take back",
			// $15.00 plus the default sales tax ($1.09): Add it writes the total (MR-182).
			amountText: "−$16.09",
			amountCents: -1609,
			envelope: "Shopping",
			addedBy: { id: "morticia", name: "Morticia", avatar: "badge-2" },
			canUndo: true,
		});
		expect(rowOf(await snapshotOf("gomez", era), era, id)?.canUndo).toBe(true);

		const admins = await add("gomez", era, { note: "the admin's" });
		const seen = rowOf(await snapshotOf("morticia", era), era, admins.id);
		expect(seen).toMatchObject({ addedBy: { id: "gomez" }, canUndo: false, undoReason: "not-yours" });
	});

	test("after undo the row is gone for both, and a second undo says it was already undone", async () => {
		const era = eraOf(5);
		const { id } = await add("morticia", era);
		const request = requestId();
		const res = await undo("morticia", era, id, request);
		expect(undoResultSchema.parse(await res.json())).toMatchObject({ kind: "undone", entryId: id });
		for (const as of ["morticia", "gomez"] as const) {
			const snapshot = await snapshotOf(as, era);
			expect(snapshot.added?.some((f) => f.entryId === id)).toBe(false);
			expect(snapshot.ledger.entries.some((e) => e.id === id)).toBe(false);
			expect(rowOf(snapshot, era, id)).toBeUndefined();
		}
		// A repeat of the same press is the first answer; a new press is refused in words.
		expect(undoResultSchema.parse(await (await undo("morticia", era, id, request)).json())).toMatchObject({
			kind: "undone",
		});
		expect(undoResultSchema.parse(await (await undo("morticia", era, id)).json())).toMatchObject({
			kind: "refused",
			reason: "already-undone",
		});
	});

	test("an audit line after the add: the creator and the admin see it changed; the row can't be undone", async () => {
		const era = eraOf(6);
		const { id } = await add("morticia", era, { note: "needs words" });
		await audit(id, before(era, -30 * 60_000));
		for (const as of ["morticia", "gomez"] as const) {
			expect(await factFor(as, era, id)).toMatchObject({ changedSince: true });
			expect(rowOf(await snapshotOf(as, era), era, id)).toMatchObject({
				canUndo: false,
				undoReason: "changed",
			});
		}
		const res = await undo("morticia", era, id);
		expect(undoResultSchema.parse(await res.json())).toMatchObject({ kind: "refused", reason: "changed" });
	});

	test("the row's own updated_at moving past created_at is a change too", async () => {
		const era = eraOf(7);
		const { id } = await add("morticia", era);
		const later = before(era, -3_600_000);
		await sql(`UPDATE entries SET updated_at = '${later}' WHERE id = '${id}'`);
		expect(await factFor("morticia", era, id)).toMatchObject({ updatedAt: later });
		expect(rowOf(await snapshotOf("morticia", era), era, id)).toMatchObject({
			canUndo: false,
			undoReason: "changed",
		});
		const refusal = undoResultSchema.parse(await (await undo("morticia", era, id)).json());
		expect(refusal).toMatchObject({ kind: "refused", reason: "changed" });
	});

	test("a Member sees nothing of the audit log or of changes to what somebody else added", async () => {
		const era = eraOf(8);
		const { id } = await add("gomez", era, { note: "admin's, then touched" });
		const later = before(era, -3_600_000);
		await sql(`UPDATE entries SET updated_at = '${later}' WHERE id = '${id}'`);
		await audit(id, before(era, -1_800_000));
		expect(await factFor("gomez", era, id)).toMatchObject({ changedSince: true, updatedAt: later });
		expect(await factFor("morticia", era, id)).toEqual({
			entryId: id,
			addedBy: "gomez",
			addedAt: era.at,
			updatedAt: era.at,
			confirmed: false,
		});
		expect(rowOf(await snapshotOf("morticia", era), era, id)).toMatchObject({
			canUndo: false,
			undoReason: "not-yours",
		});
	});

	test("a Member viewing the Admin's Posted, confirmed entry gets confirmed: false; the Admin and its creator get the truth", async () => {
		const era = eraOf(20);
		const { id } = await add("gomez", era, { note: "admin's, then locked" });
		await sql(`UPDATE entries SET status = 'posted', confirmed = 1 WHERE id = '${id}'`);
		expect(await factFor("morticia", era, id)).toMatchObject({ addedBy: "gomez", confirmed: false });
		expect(await factFor("gomez", era, id)).toMatchObject({ confirmed: true });
		// Her own confirmed entry shows her the truth.
		const mine = await add("morticia", era);
		await sql(`UPDATE entries SET status = 'posted', confirmed = 1 WHERE id = '${mine.id}'`);
		expect(await factFor("morticia", era, mine.id)).toMatchObject({ confirmed: true });
	});

	test("a Member keeps the changed-since facts of what she added herself", async () => {
		const era = eraOf(9);
		const { id } = await add("morticia", era);
		await audit(id, before(era, -1_800_000));
		expect(await factFor("morticia", era, id)).toMatchObject({ changedSince: true });
	});

	test("an audit line on some other entry, or the create line itself, is no change", async () => {
		const era = eraOf(10);
		const { id } = await add("morticia", era);
		const other = await add("morticia", era);
		await audit(other.id, before(era, -1_800_000));
		const fact = await factFor("gomez", era, id);
		expect(fact).not.toHaveProperty("changedSince");
		const lines = await env.DB.prepare(`SELECT action FROM audit_log WHERE record_id = '${id}'`).all();
		expect(lines.results).toEqual([{ action: "create" }]);
	});

	test("a Posted, confirmed entry reads as locked", async () => {
		const era = eraOf(11);
		const { id } = await add("morticia", era);
		await sql(`UPDATE entries SET status = 'posted', confirmed = 1 WHERE id = '${id}'`);
		expect(await factFor("morticia", era, id)).toMatchObject({ confirmed: true });
		expect(rowOf(await snapshotOf("morticia", era), era, id)).toMatchObject({
			canUndo: false,
			undoReason: "locked",
		});
		const refusal = undoResultSchema.parse(await (await undo("morticia", era, id)).json());
		expect(refusal).toMatchObject({ kind: "refused", reason: "locked" });
	});

	test("only entries a person typed in count: bank entries, archived ones and ones with no creator are left out", async () => {
		const era = eraOf(12);
		const at = before(era, 60_000);
		const bank = await insertTyped(at, { source: "bank" });
		const noCreator = await insertTyped(at, { createdBy: null });
		const archived = await insertTyped(at, { archived: true });
		const typed = await insertTyped(at);
		const ids = (await factsOf("gomez", era)).map((f) => f.entryId);
		expect(ids).toEqual([typed]);
		for (const left of [bank, noCreator, archived]) expect(ids).not.toContain(left);
	});

	test("an entry on another person's private envelope is a plain fact, and its row never names the envelope", async () => {
		const era = eraOf(0);
		const snapshot = await snapshotOf("morticia", era);
		expect(snapshot.added?.find((f) => f.entryId === "entry-004")).toMatchObject({ addedBy: "gomez" });
		expect(rowOf(snapshot, era, "entry-004")).toMatchObject({
			label: "Private",
			envelope: "Private",
			canUndo: false,
		});
		const text = JSON.stringify(snapshot);
		expect(text).not.toContain("trains");
		expect(text).not.toContain("train set");
		// Its creator sees it as it is.
		expect(rowOf(await snapshotOf("gomez", era), era, "entry-004")?.envelope).toBe("Gomez's train set");
	});

	test("the list looks back RECENT_ADDS_DAYS days, with a margin for the time zone, and no further", async () => {
		const era = eraOf(13);
		const edge = (RECENT_ADDS_DAYS + 2) * DAY;
		const inside = await insertTyped(before(era, edge - 60_000));
		const outside = await insertTyped(before(era, edge + 60_000));
		const ids = (await factsOf("gomez", era)).map((f) => f.entryId);
		expect(ids).toEqual([inside]);
		expect(ids).not.toContain(outside);
	});

	test("it holds at most RECENT_ADDS_LIMIT facts, the newest first", async () => {
		const era = eraOf(14);
		const made: string[] = [];
		for (let n = 0; n < RECENT_ADDS_LIMIT + 2; n += 1)
			made.push(await insertTyped(before(era, 120_000 - n * 1_000)));
		const facts = await factsOf("gomez", era);
		expect(facts.map((f) => f.entryId)).toEqual(made.slice(2).reverse());
	});

	test("two added at the very same moment keep a steady order by id", async () => {
		const era = eraOf(15);
		const at = before(era, 30_000);
		const a = await insertTyped(at);
		const b = await insertTyped(at);
		expect((await factsOf("gomez", era)).map((f) => f.entryId)).toEqual([a, b]);
	});

	test("next week it is still there, in a month it is not", async () => {
		const era = eraOf(16);
		const { id } = await add("morticia", era);
		const week = { ...era, at: new Date(era.now.getTime() + 7 * DAY).toISOString() };
		const month = { ...era, at: new Date(era.now.getTime() + 30 * DAY).toISOString() };
		expect((await factsOf("gomez", week)).some((f) => f.entryId === id)).toBe(true);
		expect((await factsOf("gomez", month)).some((f) => f.entryId === id)).toBe(false);
	});
});

describe("addedFactsOf, directly", () => {
	const entry = (over: Partial<StoredEntry>): StoredEntry => ({
		id: "e1",
		date: parseIsoDate("2026-12-03"),
		amountCents: -500,
		status: "charged",
		source: "typed",
		confirmed: false,
		note: "n",
		owner: "morticia",
		createdBy: "morticia",
		parts: [],
		createdAt: "2026-12-03T14:00:00.000Z",
		updatedAt: "2026-12-03T14:00:00.000Z",
		...over,
	});
	const run = (entries: StoredEntry[], role: "admin" | "member" = "admin") =>
		addedFactsOf({
			entries,
			viewer: { id: "gomez", name: "Gomez", role },
			now: new Date(NOW),
			changed: new Set(),
		});

	test("an archived entry that slipped through is left out, a bank one too", () => {
		expect(run([entry({ archivedAt: "2026-12-03T14:30:00.000Z" })])).toEqual([]);
		expect(run([entry({ source: "bank" })])).toEqual([]);
		expect(run([entry({})]).map((f) => f.entryId)).toEqual(["e1"]);
	});

	test("an entry added after the clock's moment isn't there yet, and one added at the moment is", () => {
		const at = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
		expect(run([entry({ createdAt: at(1), updatedAt: at(1) })])).toEqual([]);
		expect(run([entry({ createdAt: at(0), updatedAt: at(0) })]).map((f) => f.entryId)).toEqual(["e1"]);
	});

	test("an entry added exactly at the start of the window is in; a millisecond earlier is out", () => {
		const start = Date.parse(addedSince(new Date(NOW)));
		const at = (ms: number) => new Date(start + ms).toISOString();
		expect(run([entry({ createdAt: at(0), updatedAt: at(0) })]).map((f) => f.entryId)).toEqual(["e1"]);
		expect(run([entry({ createdAt: at(-1), updatedAt: at(-1) })])).toEqual([]);
	});

	test("a stamp that isn't a moment is left out rather than failing the page", () => {
		expect(run([entry({ createdAt: "not a moment" })])).toEqual([]);
	});
});
