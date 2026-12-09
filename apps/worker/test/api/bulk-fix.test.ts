import { env } from "cloudflare:workers";
import { and, eq, like } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
	bulkFixAnswerSchema,
	bulkUndoAnswerSchema,
	ledgerSearchAnswerSchema,
	type BulkFixAnswer,
} from "@home-budget/core/wire";
import { BULK_FIX_MAX, LEDGER_AUDIT_NOTES } from "@home-budget/core";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { call, NOW, seedApi, type Who } from "./helpers.ts";

// MR-180: Find and fix. The admin searches every line (old ones the Ledger's window doesn't carry) and puts many in one envelope
// with one press, each through the single-line fix. Old lines are inserted here, all in January 2026 (the demo's today is Dec 3).

seedApi();

const db = () => createDb(env.DB);
let counter = 0;
const requestId = (): string => `bulk-request-${String((counter += 1)).padStart(5, "0")}`;
const STAMP = "2026-01-20T12:00:00.000Z";

interface Line {
	readonly id: string;
	readonly date: string;
	readonly cents: number;
	readonly note: string;
	readonly envelope?: string;
	readonly merchant?: string;
	readonly privateBy?: string;
	readonly status?: "posted" | "charged";
}

/** A bank line the bank confirmed (locked), with at most one envelope. */
async function insert(line: Line): Promise<void> {
	const status = line.status ?? "posted";
	await db()
		.insert(t.entries)
		.values({
			id: line.id,
			date: line.date,
			amountCents: line.cents,
			status,
			source: "bank",
			confirmed: status === "posted",
			note: line.note,
			owner: "household",
			merchant: line.merchant ?? null,
			postedOn: line.date,
			privateBy: line.privateBy ?? null,
			createdAt: STAMP,
			updatedAt: STAMP,
		});
	if (line.envelope !== undefined) {
		await db()
			.insert(t.entryParts)
			.values({ entryId: line.id, position: 0, envelopeId: line.envelope, cents: Math.abs(line.cents) });
	}
}

const ids = (n: number, prefix: string): string[] =>
	Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(3, "0")}`);

const search = async (as: Who, params: Record<string, string> = {}) => {
	const res = await call(`/api/ledger/search?${new URLSearchParams(params).toString()}`, { as, now: NOW });
	return { status: res.status, body: await res.json() };
};
const found = async (params: Record<string, string> = {}) => {
	const { status, body } = await search("gomez", params);
	expect(status).toBe(200);
	return ledgerSearchAnswerSchema.parse(body);
};
const fixCall = (as: Who, body: unknown) =>
	call("/api/ledger/bulk-fix", { as, method: "POST", now: NOW, body });
const fix = async (
	envelopeId: string,
	lines: readonly string[],
	over: Record<string, string> = {},
	rid = requestId(),
): Promise<BulkFixAnswer> => {
	const stamps = new Map((await db().select().from(t.entries)).map((e) => [e.id, e.updatedAt]));
	const stamp = (id: string): string => over[id] ?? stamps.get(id) ?? "";
	const res = await fixCall("gomez", {
		requestId: rid,
		envelopeId,
		lines: lines.map((id) => ({ id, updatedAt: stamp(id) })),
	});
	expect(res.status).toBe(200);
	return bulkFixAnswerSchema.parse(await res.json());
};
const rowOf = async (id: string) => (await db().select().from(t.entries).where(eq(t.entries.id, id))).at(0);
const envelopeOf = async (id: string) =>
	(await db().select().from(t.entryParts).where(eq(t.entryParts.entryId, id))).map((p) => p.envelopeId);
const auditOf = async (id: string) =>
	db()
		.select()
		.from(t.auditLog)
		.where(and(eq(t.auditLog.tableName, "entries"), eq(t.auditLog.recordId, id)))
		.orderBy(t.auditLog.id);

describe("Find and fix: search (MR-180)", () => {
	test("seeds some old lines", async () => {
		await insert({ id: "old-a", date: "2026-01-05", cents: -1_250, note: "Gift card #xmas" });
		await insert({
			id: "old-b",
			date: "2026-01-09",
			cents: -2_000,
			note: "Gift card #bfund",
			merchant: "GIFT SHOP LLC",
		});
		await insert({ id: "old-c", date: "2026-01-12", cents: -300, note: "Coffee", envelope: "groceries" });
		await insert({ id: "old-d", date: "2026-01-14", cents: 7_500, note: "Refund #xmas" });
		await insert({
			id: "old-e",
			date: "2026-01-15",
			cents: -900,
			note: "Her gift #xmas",
			privateBy: "morticia",
		});
		await db().insert(t.envelopes).values({
			id: "her-surprise",
			name: "Her surprise",
			tag: "surprise",
			kind: "budget",
			cadence: "custom",
			customStart: "2026-01-01",
			customEnd: "2026-12-31",
			customCents: 10_000,
			private: true,
			builtIn: false,
			createdBy: "morticia",
			createdAt: STAMP,
		});
		await insert({
			id: "old-f",
			date: "2026-01-16",
			cents: -800,
			note: "Surprise #surprise",
			envelope: "her-surprise",
		});
		expect(await rowOf("old-a")).toBeDefined();
	});

	test("the admin finds lines older than the Ledger's window, newest first", async () => {
		const answer = await found({ tag: "#xmas #bfund" });
		expect(answer.rows.map((r) => r.id)).toEqual(["old-d", "old-b", "old-a"]);
		expect(answer.rows.at(0)).toMatchObject({
			dayText: "Wed, Jan 14, 2026",
			name: "Refund #xmas",
			amountCents: 7_500,
			envelopeLabel: "No envelope",
		});
		expect(answer.total).toBe(3);
		expect(answer.envelopes.map((e) => e.value)).toContain("groceries");
	});

	test("searches words in the note and the bank's merchant, a day range, an envelope and a direction", async () => {
		expect((await found({ q: "gift shop" })).rows.map((r) => r.id)).toEqual(["old-b"]);
		expect(
			(await found({ q: "gift card", from: "2026-01-06", to: "2026-01-31" })).rows.map((r) => r.id),
		).toEqual(["old-b"]);
		expect(
			(await found({ envelope: "groceries", from: "2026-01-01", to: "2026-01-31" })).rows.map((r) => r.id),
		).toEqual(["old-c"]);
		expect(
			(await found({ envelope: "none", from: "2026-01-01", to: "2026-01-31", direction: "in" })).rows.map(
				(r) => r.id,
			),
		).toEqual(["old-d"]);
	});

	test("pages of at most 200, with the total and where the next page starts", async () => {
		const first = await found({ from: "2026-01-01", to: "2026-01-31", limit: "2" });
		expect(first.rows.map((r) => r.id)).toEqual(["old-d", "old-c"]);
		expect(first).toMatchObject({ total: 4, offset: 0, limit: 2, nextOffset: 2 });
		const second = await found({ from: "2026-01-01", to: "2026-01-31", limit: "2", offset: "2" });
		expect(second.rows.map((r) => r.id)).toEqual(["old-b", "old-a"]);
		expect(second.nextOffset).toBeUndefined();
		expect((await search("gomez", { limit: "201" })).status).toBe(400);
		expect((await search("gomez", { limit: "0" })).status).toBe(400);
	});

	test("refuses a bad day, an unknown parameter and a bad direction in the one error shape", async () => {
		expect((await search("gomez", { from: "2026-13-40" })).status).toBe(400);
		expect((await search("gomez", { sort: "oldest" })).status).toBe(400);
		expect((await search("gomez", { direction: "sideways" })).status).toBe(400);
	});

	test("a member gets 403 and nobody signed in gets 401", async () => {
		expect(await search("morticia", {})).toMatchObject({
			status: 403,
			body: { error: { code: "forbidden" } },
		});
		expect((await search("nobody", {})).status).toBe(401);
	});

	test("never returns another person's Private line or a line in her private envelope", async () => {
		const everything = await found({ from: "2026-01-01", to: "2026-01-31", limit: "200" });
		expect(everything.rows.map((r) => r.id)).not.toContain("old-e");
		expect(everything.rows.map((r) => r.id)).not.toContain("old-f");
		const text = JSON.stringify(await found({ q: "her" }));
		expect(text).not.toContain("old-e");
		expect(text).not.toContain("Her gift");
		expect((await found({ tag: "surprise" })).rows).toEqual([]);
		expect((await found({ envelope: "her-surprise" })).rows).toEqual([]);
		// The search never offers her envelope by name either.
		expect(JSON.stringify(everything.envelopes)).not.toContain("Her surprise");
	});

	test("says which lines can be fixed and offers the envelopes that covered each one's day", async () => {
		const row = (await found({ q: "coffee" })).rows.at(0);
		expect(row?.fix).toMatchObject({ ok: true });
		expect(row?.fix.ok && row.fix.envelopeIds).toContain("");
		expect(row?.fix.ok && row.fix.envelopeIds).toContain("groceries");
		const income = (await found({ q: "refund" })).rows.at(0);
		expect(income?.fix).toEqual({ ok: false, reason: "Money in can only go to a fund, on the Ledger." });
	});
});

describe("Find and fix: the press (MR-180)", () => {
	test("puts the lines in the envelope: only the envelope changes, one audit line each, no amounts or words in it", async () => {
		const before = await rowOf("old-a");
		const answer = await fix("shopping", ["old-a", "old-b", "old-c"]);
		expect(answer).toMatchObject({
			ok: true,
			fixed: 3,
			same: 0,
			stale: 0,
			summary: "3 fixed.",
			envelopeLabel: "Shopping",
			skipped: [],
		});
		for (const id of ["old-a", "old-b", "old-c"]) expect(await envelopeOf(id)).toEqual(["shopping"]);
		const after = await rowOf("old-a");
		expect(after).toMatchObject({
			date: before?.date,
			amountCents: before?.amountCents,
			note: before?.note,
			status: "posted",
			confirmed: true,
			source: "bank",
			unlocked: false,
		});
		expect(after?.updatedAt).not.toBe(before?.updatedAt);
		const lines = await auditOf("old-c");
		expect(lines).toHaveLength(1);
		expect(lines.at(0)).toMatchObject({ action: "update", actorId: "gomez", tableName: "entries" });
		expect(JSON.parse(lines.at(0)?.before ?? "{}")).toEqual({ envelope: "groceries" });
		expect(JSON.parse(lines.at(0)?.after ?? "{}")).toEqual({
			envelope: "shopping",
			note: "same",
			what: LEDGER_AUDIT_NOTES.bulkFix,
		});
		const text = `${lines.at(0)?.before ?? ""}${lines.at(0)?.after ?? ""}`;
		expect(text).not.toMatch(/\d|\$|Coffee/);
		expect(JSON.stringify(await auditOf("old-a"))).not.toMatch(/Gift card|1250/);
	});

	test("a line that changed since it was listed is skipped and counted, the others are fixed", async () => {
		const answer = await fix("", ["old-a", "old-b", "old-c"], { "old-b": "2020-01-01T00:00:00.000Z" });
		expect(answer).toMatchObject({
			ok: true,
			fixed: 2,
			stale: 1,
			summary: "2 fixed, 1 changed meanwhile and was skipped.",
		});
		expect(answer.ok && answer.skipped).toEqual([
			{ id: "old-b", name: "Gift card #bfund", why: "stale", message: "It changed meanwhile." },
		]);
		expect(await envelopeOf("old-b")).toEqual(["shopping"]);
		expect(await envelopeOf("old-a")).toEqual([]);
	});

	test("a line that changes between the read and the write is skipped too (the write is guarded by its version)", async () => {
		const listed = await found({ q: "gift card" });
		await db()
			.update(t.entries)
			.set({ updatedAt: "2026-01-21T00:00:00.000Z" })
			.where(eq(t.entries.id, "old-a"));
		const res = await fixCall("gomez", {
			requestId: requestId(),
			envelopeId: "groceries",
			lines: listed.rows.map((r) => ({ id: r.id, updatedAt: r.updatedAt })),
		});
		const answer = bulkFixAnswerSchema.parse(await res.json());
		expect(answer).toMatchObject({ ok: true, fixed: 1, stale: 1 });
		expect(await envelopeOf("old-a")).toEqual([]);
		expect(await envelopeOf("old-b")).toEqual(["groceries"]);
	});

	test("a press sent again with the same request id answers the same and writes once", async () => {
		const rid = requestId();
		const first = await fix("groceries", ["old-c"], {}, rid);
		const lines = (await auditOf("old-c")).length;
		const again = await fixCall("gomez", {
			requestId: rid,
			envelopeId: "groceries",
			lines: [{ id: "old-c", updatedAt: "x" }],
		});
		expect(bulkFixAnswerSchema.parse(await again.json())).toEqual(first);
		expect((await auditOf("old-c")).length).toBe(lines);
		// Another person can't use it.
		const stolen = await call("/api/ledger/bulk-fix", {
			as: "morticia",
			method: "POST",
			now: NOW,
			body: { requestId: rid, envelopeId: "", lines: [{ id: "old-c", updatedAt: "x" }] },
		});
		expect(stolen.status).toBe(403);
	});

	test("a press cut off half way and sent again counts the lines it already fixed as fixed, writing nothing twice", async () => {
		for (const id of ["resume-a", "resume-b"]) {
			await insert({ id, date: "2026-04-01", cents: -700, note: `Resume ${id} #bfund` });
		}
		const rid = requestId();
		expect(await fix("shopping", ["resume-a", "resume-b"], {}, rid)).toMatchObject({ fixed: 2 });
		const written = (await auditOf("resume-a")).length;
		// The answer was lost (the batch's row is gone) but each line's own row is there.
		await db()
			.delete(t.ledgerWork)
			.where(eq(t.ledgerWork.key, `request:${rid}`));
		const again = await fix("shopping", ["resume-a", "resume-b"], {}, rid);
		expect(again).toMatchObject({ ok: true, fixed: 2, stale: 0, summary: "2 fixed." });
		expect((await auditOf("resume-a")).length).toBe(written);
	});

	test("a press sent again with the list's ORIGINAL versions still counts the lines it already fixed as fixed, with their Undo", async () => {
		const made = ["orig-a", "orig-b", "orig-c"];
		for (const id of made) await insert({ id, date: "2026-04-02", cents: -650, note: `Orig ${id} #xmas` });
		// What the page listed: the lines' versions before the press.
		const listed = Object.fromEntries(
			(await db().select().from(t.entries))
				.filter((e) => made.includes(e.id))
				.map((e) => [e.id, e.updatedAt]),
		);
		const rid = requestId();
		expect(await fix("shopping", made, listed, rid)).toMatchObject({ fixed: 3, stale: 0 });
		const written = (await auditOf("orig-a")).length;
		// The answer was lost; the retry carries the versions the page listed, which the press itself has moved on.
		await db()
			.delete(t.ledgerWork)
			.where(eq(t.ledgerWork.key, `request:${rid}`));
		const again = await fix("shopping", made, listed, rid);
		expect(again).toMatchObject({ ok: true, fixed: 3, stale: 0, summary: "3 fixed.", skipped: [] });
		expect((await auditOf("orig-a")).length).toBe(written);
		// ... and the batch's Undo still has every line.
		const undone = await call("/api/ledger/bulk-fix/undo", {
			as: "gomez",
			method: "POST",
			now: NOW,
			body: { requestId: requestId(), batchId: rid },
		});
		expect(bulkUndoAnswerSchema.parse(await undone.json())).toMatchObject({ kind: "undone", undone: 3 });
		for (const id of made) expect(await envelopeOf(id)).toEqual([]);
	});

	test("a line that really changed before the press, in a resumed press, is still skipped as changed meanwhile", async () => {
		const made = ["orig2-a", "orig2-b"];
		for (const id of made) await insert({ id, date: "2026-04-03", cents: -650, note: `Orig ${id} #xmas` });
		const listed = Object.fromEntries(
			(await db().select().from(t.entries))
				.filter((e) => made.includes(e.id))
				.map((e) => [e.id, e.updatedAt]),
		);
		const rid = requestId();
		// The first press fixed only the first line (the second was cut off); then the second changed by hand.
		await fix("shopping", ["orig2-a"], listed, rid);
		await db()
			.update(t.entries)
			.set({ updatedAt: "2026-04-04T00:00:00.000Z" })
			.where(eq(t.entries.id, "orig2-b"));
		await db()
			.delete(t.ledgerWork)
			.where(eq(t.ledgerWork.key, `request:${rid}`));
		const again = await fix("shopping", made, listed, rid);
		expect(again).toMatchObject({ ok: true, fixed: 1, stale: 1 });
		expect(await envelopeOf("orig2-b")).toEqual([]);
	});

	test("a line already in the envelope is left alone and counted; a line it can't take is refused in words", async () => {
		await fix("shopping", ["old-a"]);
		const answer = await fix("shopping", ["old-a", "old-d"]);
		expect(answer).toMatchObject({
			fixed: 0,
			same: 1,
			refused: 1,
			summary: "Nothing was fixed: 1 already in Shopping, 1 can't be fixed this way and was skipped.",
		});
		expect(answer.ok && answer.skipped).toEqual([
			{
				id: "old-d",
				name: "Refund #xmas",
				why: "refused",
				message: "Money in can only go to a fund, on the Ledger.",
			},
		]);
		expect(await envelopeOf("old-d")).toEqual([]);
	});

	test("an open (unlocked-by-bank) line is left for the Ledger, and the money stays where it was", async () => {
		await insert({ id: "open-1", date: "2026-12-01", cents: -400, note: "Open charge", status: "charged" });
		const answer = await fix("groceries", ["open-1"]);
		expect(answer).toMatchObject({ fixed: 0, refused: 1 });
		expect(answer.ok && answer.skipped.at(0)?.message).toBe("Not locked yet. Change it on the Ledger.");
		expect(await envelopeOf("open-1")).toEqual([]);
	});

	test("never touches another person's Private line or one in her private envelope: they are not there", async () => {
		const listed = (await found({ limit: "200" })).rows.at(0)?.updatedAt ?? STAMP;
		const res = await fixCall("gomez", {
			requestId: requestId(),
			envelopeId: "groceries",
			lines: [
				{ id: "old-e", updatedAt: STAMP },
				{ id: "old-f", updatedAt: STAMP },
				{ id: "no-such-line", updatedAt: listed },
			],
		});
		const answer = bulkFixAnswerSchema.parse(await res.json());
		expect(answer).toMatchObject({
			fixed: 0,
			gone: 3,
			summary: "Nothing was fixed: 3 are gone and were skipped.",
		});
		expect(JSON.stringify(answer)).not.toMatch(/Her gift|Surprise/);
		expect(await envelopeOf("old-e")).toEqual([]);
		expect(await envelopeOf("old-f")).toEqual(["her-surprise"]);
		expect(await auditOf("old-e")).toEqual([]);
	});

	test("refuses an envelope that isn't there, in words, and her private envelope as not there", async () => {
		expect(await fix("nope-envelope", ["old-a"])).toEqual({
			ok: false,
			message: "That envelope isn't available. Search again.",
		});
		expect(await fix("her-surprise", ["old-a"])).toMatchObject({ ok: false });
	});

	test("takes a line out of its envelope with an empty envelope", async () => {
		await fix("groceries", ["old-c"]);
		const answer = await fix("", ["old-c"]);
		expect(answer).toMatchObject({ fixed: 1, envelopeLabel: "No envelope" });
		expect(await envelopeOf("old-c")).toEqual([]);
		expect(JSON.parse((await auditOf("old-c")).at(-1)?.after ?? "{}")).toMatchObject({ envelope: "none" });
	});

	test("a member gets 403 and nothing is read or written", async () => {
		const res = await fixCall("morticia", {
			requestId: requestId(),
			envelopeId: "",
			lines: [{ id: "old-a", updatedAt: STAMP }],
		});
		expect(res.status).toBe(403);
		expect(
			(
				await call("/api/ledger/bulk-fix/undo", {
					as: "morticia",
					method: "POST",
					now: NOW,
					body: { requestId: requestId(), batchId: "x".repeat(10) },
				})
			).status,
		).toBe(403);
	});

	test("refuses nothing picked, a body that names more than the cap, and extra fields (400)", async () => {
		const none = await fixCall("gomez", { requestId: requestId(), envelopeId: "", lines: [] });
		expect(none.status).toBe(400);
		const over = Array.from({ length: BULK_FIX_MAX + 1 }, (_, i) => ({
			id: `n${String(i)}`,
			updatedAt: STAMP,
		}));
		const tooMany = await fixCall("gomez", { requestId: requestId(), envelopeId: "", lines: over });
		expect(tooMany.status).toBe(400);
		const extra = await fixCall("gomez", {
			requestId: requestId(),
			envelopeId: "",
			lines: [{ id: "old-a", updatedAt: STAMP }],
			note: "x",
		});
		expect(extra.status).toBe(400);
	});

	test("fixes the most it takes in one press (100 lines), each with its own audit line", async () => {
		const many = ids(BULK_FIX_MAX, "cap-");
		for (const [i, id] of many.entries()) {
			await insert({
				id,
				date: `2026-02-${String((i % 27) + 1).padStart(2, "0")}`,
				cents: -100 - i,
				note: `Cap line ${String(i)} #bfund`,
			});
		}
		const answer = await fix("shopping", many);
		expect(answer).toMatchObject({
			ok: true,
			fixed: BULK_FIX_MAX,
			summary: `${String(BULK_FIX_MAX)} fixed.`,
		});
		const logged = await db()
			.select()
			.from(t.auditLog)
			.where(and(eq(t.auditLog.tableName, "entries"), like(t.auditLog.recordId, "cap-%")));
		expect(logged).toHaveLength(BULK_FIX_MAX);
		expect(new Set(logged.map((l) => l.recordId)).size).toBe(BULK_FIX_MAX);
	});
});

describe("Find and fix: Undo of the whole batch (MR-180)", () => {
	const undo = (as: Who, batchId: string, rid = requestId()) =>
		call("/api/ledger/bulk-fix/undo", { as, method: "POST", now: NOW, body: { requestId: rid, batchId } });

	const own = async (prefix: string): Promise<string[]> => {
		const made = ids(3, prefix);
		for (const [i, id] of made.entries()) {
			await insert({
				id,
				date: `2026-03-0${String(i + 1)}`,
				cents: -500 - i,
				note: `Undo line ${String(i)} #xmas`,
			});
		}
		return made;
	};

	test("puts every line back as it was and says so", async () => {
		const [a, b, c] = await own("undo1-");
		const rid = requestId();
		const answer = await fix("groceries", [a ?? "", b ?? "", c ?? ""], {}, rid);
		expect(answer).toMatchObject({ fixed: 3, batchId: rid });
		const res = await undo("gomez", rid);
		expect(res.status).toBe(200);
		expect(bulkUndoAnswerSchema.parse(await res.json())).toEqual({
			kind: "undone",
			undone: 3,
			refused: 0,
			message: "Undone. 3 lines are back as they were.",
		});
		for (const id of [a ?? "", b ?? "", c ?? ""]) expect(await envelopeOf(id)).toEqual([]);
		const last = (await auditOf(a ?? "")).at(-1);
		expect(last?.action).toBe("restore");
	});

	test("a line that changed after the fix is counted and left, the rest go back", async () => {
		const [a, b, c] = await own("undo2-");
		const rid = requestId();
		await fix("groceries", [a ?? "", b ?? "", c ?? ""], {}, rid);
		// Someone fixes its note by hand after the batch: Undo is only good right after.
		const edited = await call(`/api/ledger/transactions/${b ?? ""}/private`, {
			as: "gomez",
			method: "PATCH",
			now: NOW,
			body: { private: false, note: "Undo line 1 reworded #xmas", requestId: requestId() },
		});
		expect(edited.status).toBe(200);
		const body = bulkUndoAnswerSchema.parse(await (await undo("gomez", rid)).json());
		expect(body).toMatchObject({ kind: "undone", undone: 2, refused: 1 });
		expect(body.kind === "undone" && body.message).toBe(
			"Undone. 2 lines are back as they were. 1 line couldn't be put back because it changed after the fix, or it is too late.",
		);
		expect(await envelopeOf(b ?? "")).toEqual(["groceries"]);
		expect(await envelopeOf(a ?? "")).toEqual([]);
	});

	test("an Undo sent again after it was cut off replays each line's own answer: what went back still counts as undone", async () => {
		const [a, b, c] = await own("undo4-");
		const rid = requestId();
		await fix("groceries", [a ?? "", b ?? "", c ?? ""], {}, rid);
		const undoId = requestId();
		const first = bulkUndoAnswerSchema.parse(await (await undo("gomez", rid, undoId)).json());
		expect(first).toMatchObject({ kind: "undone", undone: 3, refused: 0 });
		// The batch's answer was lost, but each line's own request row is kept: the retry says the same thing.
		await db()
			.delete(t.ledgerWork)
			.where(eq(t.ledgerWork.key, `request:${undoId}`));
		const lines = (await auditOf(a ?? "")).length;
		const again = bulkUndoAnswerSchema.parse(await (await undo("gomez", rid, undoId)).json());
		expect(again).toEqual(first);
		expect((await auditOf(a ?? "")).length).toBe(lines);
		// A line this press had refused is replayed as refused too (it is not undone behind the person's back).
		const [d, e] = await own("undo5-");
		const batch = requestId();
		await fix("groceries", [d ?? "", e ?? ""], {}, batch);
		await call(`/api/ledger/transactions/${e ?? ""}/private`, {
			as: "gomez",
			method: "PATCH",
			now: NOW,
			body: { private: false, note: "Undo line 1 reworded again #xmas", requestId: requestId() },
		});
		const cut = requestId();
		const one = bulkUndoAnswerSchema.parse(await (await undo("gomez", batch, cut)).json());
		expect(one).toMatchObject({ undone: 1, refused: 1 });
		await db()
			.delete(t.ledgerWork)
			.where(eq(t.ledgerWork.key, `request:${cut}`));
		expect(bulkUndoAnswerSchema.parse(await (await undo("gomez", batch, cut)).json())).toEqual(one);
	});

	test("is idempotent on its request id, can't be used twice, and is refused for a batch that isn't there", async () => {
		const [a] = await own("undo3-");
		const rid = requestId();
		await fix("shopping", [a ?? ""], {}, rid);
		const undoId = requestId();
		const first = await (await undo("gomez", rid, undoId)).json();
		const again = await (await undo("gomez", rid, undoId)).json();
		expect(again).toEqual(first);
		const second = bulkUndoAnswerSchema.parse(await (await undo("gomez", rid)).json());
		expect(second).toMatchObject({ kind: "undone", undone: 0, refused: 1 });
		expect(bulkUndoAnswerSchema.parse(await (await undo("gomez", "no-such-batch")).json())).toEqual({
			kind: "refused",
			message: "That can't be undone any more.",
		});
	});
});
