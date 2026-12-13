import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { LEDGER_AUDIT_NOTES, parseIsoDate } from "@home-budget/core";
import { persistChange } from "../../src/api/ledger-writes.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { call, NOW, refused, seedApi, type Who } from "./helpers.ts";

// MR-141: the admin fixes the envelope and the note of a locked (bank-posted) line in one Save, with no unlock. The seed's locked
// Graveside Grocer (entry-001, -$87.40, Groceries) is moved to Wed Nov 25 for these tests: the Science fair envelope (Nov 10 to
// Nov 30, closed Dec 1, not archived yet) covered that day, Halloween (archived) did not matter, and the Train set is Gomez's private one.

seedApi();

const db = () => createDb(env.DB);
let counter = 0;
const requestId = (): string => `fix-request-${String((counter += 1)).padStart(4, "0")}`;

const Answer = z.looseObject({
	ok: z.boolean(),
	kind: z.string().optional(),
	message: z.string().optional(),
	undoId: z.string().optional(),
	problems: z.array(z.looseObject({ field: z.string(), message: z.string() })).optional(),
	plan: z.looseObject({ confirmation: z.string() }).optional(),
});
const read = async (res: Response) => {
	expect(res.status).toBe(200);
	return Answer.parse(await res.json());
};

const ID = "entry-001";
/** The Grocer as a locked bank line of Nov 25 in Groceries; each test starts from here. */
async function lockedOld(day = "2026-11-25"): Promise<string> {
	await db()
		.update(t.entries)
		.set({
			note: "Graveside Grocer",
			amountCents: -8_740,
			previousAmountCents: null,
			date: day,
			status: "posted",
			source: "bank",
			confirmed: true,
			unlocked: false,
			neededNote: false,
			privateBy: null,
			postedOn: day,
			updatedAt: "2026-11-25T12:00:00.000Z",
		})
		.where(eq(t.entries.id, ID));
	await db().delete(t.entryParts).where(eq(t.entryParts.entryId, ID));
	await db().insert(t.entryParts).values({ entryId: ID, position: 0, envelopeId: "groceries", cents: 8_740 });
	// The audit log is append-only: each test reads only the lines written after this point.
	auditBase = (await allLines()).length;
	return ID;
}

const fix = (as: Who, body: Record<string, unknown>, rid = requestId(), id = ID) =>
	call(`/api/ledger/transactions/${id}/private`, {
		as,
		method: "PATCH",
		now: NOW,
		body: { private: false, requestId: rid, ...body },
	});
const row = async () => (await db().select().from(t.entries).where(eq(t.entries.id, ID))).at(0);
const partsNow = async () =>
	(await db().select().from(t.entryParts).where(eq(t.entryParts.entryId, ID))).map((p) => [
		p.envelopeId,
		p.cents,
	]);
let auditBase = 0;
const allLines = async () =>
	db()
		.select()
		.from(t.auditLog)
		.where(and(eq(t.auditLog.tableName, "entries"), eq(t.auditLog.recordId, ID)))
		.orderBy(t.auditLog.id);
const lines = async () => (await allLines()).slice(auditBase);

describe("the admin fixes a locked line directly", () => {
	test("the envelope and the note in one save: only they change, the lock and the bank's facts stay", async () => {
		await lockedOld();
		const before = await row();
		const res = await read(await fix("gomez", { envelopeId: "science", note: "Graveside Grocer - project" }));
		expect(res.ok).toBe(true);
		expect(res.plan?.confirmation).toBe("Saved. Graveside Grocer - project, in Science fair.");
		const after = await row();
		expect(after).toMatchObject({
			note: "Graveside Grocer - project",
			date: "2026-11-25",
			amountCents: -8_740,
			status: "posted",
			source: "bank",
			confirmed: true,
			unlocked: false,
			postedOn: "2026-11-25",
			neededNote: false,
		});
		expect(after?.updatedAt).not.toBe(before?.updatedAt);
		expect(await partsNow()).toEqual([["science", 8_740]]);
	});

	test("writes one audit line: who, when, the envelope's tag before and after and that the note changed, never the words", async () => {
		await lockedOld();
		await read(await fix("gomez", { envelopeId: "science", note: "Graveside Grocer - project" }));
		const audit = await lines();
		expect(audit).toHaveLength(1);
		const line = audit[0];
		expect(line).toMatchObject({ action: "update", actorId: "gomez", tableName: "entries", recordId: ID });
		expect(JSON.parse(line?.before ?? "{}")).toEqual({ envelope: "groceries" });
		expect(JSON.parse(line?.after ?? "{}")).toEqual({
			envelope: "science",
			note: "changed",
			what: LEDGER_AUDIT_NOTES.fix,
		});
		expect(line?.at).toBe("2026-12-03T15:00:00.000Z");
		expect(`${line?.before ?? ""}${line?.after ?? ""}`).not.toMatch(/\d|\$|project|Grocer/);
	});

	test("an envelope alone says the note is the same; a note alone leaves the envelope as it was", async () => {
		await lockedOld();
		await read(await fix("gomez", { envelopeId: "shopping" }));
		expect(JSON.parse((await lines())[0]?.after ?? "{}")).toMatchObject({
			envelope: "shopping",
			note: "same",
		});
		await lockedOld();
		await read(await fix("gomez", { note: "Graveside Grocer again" }));
		const only = (await lines())[0];
		expect(JSON.parse(only?.before ?? "{}")).toEqual({ envelope: "groceries" });
		expect(JSON.parse(only?.after ?? "{}")).toMatchObject({ envelope: "groceries", note: "changed" });
	});

	test("names a private envelope as private and a taken-off one as none", async () => {
		await lockedOld("2026-12-02");
		await read(await fix("gomez", { envelopeId: "trains" }));
		expect(JSON.parse((await lines())[0]?.after ?? "{}")).toMatchObject({ envelope: "private" });
		await lockedOld();
		await read(await fix("gomez", { envelopeId: "" }));
		expect(JSON.parse((await lines())[0]?.after ?? "{}")).toMatchObject({ envelope: "none" });
		expect(await partsNow()).toEqual([]);
	});

	test("tags with amounts in the note split the charge across envelopes, a fund included", async () => {
		await lockedOld();
		const res = await read(await fix("gomez", { note: "Graveside Grocer #fester #science:20" }));
		expect(res.ok).toBe(true);
		expect(res.plan?.confirmation).toBe(
			"Saved. Graveside Grocer #fester #science:20, split across 2 envelopes.",
		);
		const parts = [...(await partsNow())].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
		expect(parts).toEqual([
			["fester", 6_740],
			["science", 2_000],
		]);
		expect(await row()).toMatchObject({
			amountCents: -8_740,
			status: "posted",
			confirmed: true,
			unlocked: false,
		});
		const line = (await lines())[0];
		expect(JSON.parse(line?.before ?? "{}")).toEqual({ envelope: "groceries" });
		expect(JSON.parse(line?.after ?? "{}")).toMatchObject({ envelope: "split", note: "changed" });
	});

	test("a split that doesn't add up is refused on the note and writes nothing", async () => {
		await lockedOld();
		const audit = (await lines()).length;
		const res = await read(await fix("gomez", { note: "Graveside Grocer #fester:50 #science:50" }));
		expect(res).toMatchObject({ ok: false, kind: "fields" });
		expect(res.problems?.[0]?.field).toBe("note");
		expect(await partsNow()).toEqual([["groceries", 8_740]]);
		expect((await lines()).length).toBe(audit);
	});

	test("a split line says so on both sides when only its note is fixed", async () => {
		await lockedOld();
		await db().delete(t.entryParts).where(eq(t.entryParts.entryId, ID));
		await db()
			.insert(t.entryParts)
			.values([
				{ entryId: ID, position: 0, envelopeId: "groceries", cents: 4_000 },
				{ entryId: ID, position: 1, envelopeId: "shopping", cents: 4_740 },
			]);
		await read(await fix("gomez", { note: "Graveside Grocer, two baskets" }));
		const line = (await lines())[0];
		expect(JSON.parse(line?.before ?? "{}")).toEqual({ envelope: "split" });
		expect(JSON.parse(line?.after ?? "{}")).toMatchObject({ envelope: "split", note: "changed" });
		expect(await partsNow()).toEqual([
			["groceries", 4_000],
			["shopping", 4_740],
		]);
	});

	test("an edit of an unlocked line keeps the edit's own audit words, not the fix's", async () => {
		await lockedOld();
		await call(`/api/entries/${ID}/unlock`, {
			as: "gomez",
			method: "POST",
			now: NOW,
			body: { requestId: requestId() },
		});
		const edited = await call(`/api/ledger/transactions/${ID}`, {
			as: "gomez",
			method: "PATCH",
			now: NOW,
			body: {
				amountText: "87.40",
				note: "Graveside Grocer - edited",
				date: "2026-11-25",
				envelopeId: "science",
				status: "posted",
				private: false,
				requestId: requestId(),
			},
		});
		expect((await read(edited)).ok).toBe(true);
		const last = (await lines()).at(-1);
		expect(JSON.parse(last?.after ?? "{}")).toEqual({ what: LEDGER_AUDIT_NOTES.edit });
		expect(await partsNow()).toEqual([["science", 8_740]]);
	});

	test("a Private tick alone keeps its own words and no fix states", async () => {
		await lockedOld();
		await read(await fix("gomez", { private: true }));
		const line = (await lines())[0];
		expect(JSON.parse(line?.after ?? "{}")).toEqual({ what: LEDGER_AUDIT_NOTES.private });
		expect(line?.before).toBeNull();
	});

	test("a repeat of the same request id gives the first answer and writes once", async () => {
		await lockedOld();
		const rid = requestId();
		const first = await read(await fix("gomez", { envelopeId: "science" }, rid));
		const again = await read(await fix("gomez", { envelopeId: "science", note: "Other words" }, rid));
		expect(again).toEqual(first);
		expect(await lines()).toHaveLength(1);
		expect((await row())?.note).toBe("Graveside Grocer");
	});

	test("a request id used for another kind of change is a 409", async () => {
		await lockedOld();
		const rid = requestId();
		await read(await fix("gomez", { envelopeId: "science" }, rid));
		const reused = await call(`/api/entries/${ID}/unlock`, {
			as: "gomez",
			method: "POST",
			now: NOW,
			body: { requestId: rid },
		});
		expect((await refused(reused)).status).toBe(409);
	});

	test("Undo puts the envelope and the note back, for the person who saved", async () => {
		await lockedOld();
		const saved = await read(await fix("gomez", { envelopeId: "science", note: "Changed words" }));
		const undone = await call(`/api/ledger/undo/${String(saved.undoId)}`, {
			as: "gomez",
			method: "POST",
			now: NOW,
			body: { requestId: requestId() },
		});
		expect(z.looseObject({ kind: z.string() }).parse(await undone.json()).kind).toBe("undone");
		expect(await row()).toMatchObject({ note: "Graveside Grocer", confirmed: true });
		expect(await partsNow()).toEqual([["groceries", 8_740]]);
	});

	test("Undo puts a split back to the one envelope the line had", async () => {
		await lockedOld();
		const saved = await read(await fix("gomez", { note: "Graveside Grocer #fester #science:20" }));
		expect(await partsNow()).toHaveLength(2);
		const undone = await call(`/api/ledger/undo/${String(saved.undoId)}`, {
			as: "gomez",
			method: "POST",
			now: NOW,
			body: { requestId: requestId() },
		});
		expect(z.looseObject({ kind: z.string() }).parse(await undone.json()).kind).toBe("undone");
		expect(await row()).toMatchObject({ note: "Graveside Grocer", confirmed: true });
		expect(await partsNow()).toEqual([["groceries", 8_740]]);
	});

	test("refuses an envelope that was archived, one that did not cover the day, and one that does not exist, writing nothing", async () => {
		await lockedOld();
		const audit = (await lines()).length;
		// Halloween is archived; Uncle Fester's fund started Oct 30 and covers the day (so it is fine); the train set starts Dec 1.
		for (const envelopeId of ["halloween", "nope"]) {
			const res = await read(await fix("gomez", { envelopeId }));
			expect(res).toMatchObject({ ok: false, kind: "fields" });
			expect(res.problems?.[0]?.field).toBe("envelope");
		}
		const early = await read(await fix("gomez", { envelopeId: "trains" }));
		expect(early.ok).toBe(false);
		expect(await partsNow()).toEqual([["groceries", 8_740]]);
		expect((await lines()).length).toBe(audit);
	});

	test("a note's #tag has to agree with the envelope", async () => {
		await lockedOld();
		const mismatch = await read(
			await fix("gomez", { note: "Graveside Grocer #science", envelopeId: "shopping" }),
		);
		expect(mismatch).toMatchObject({ ok: false, kind: "fields" });
		const agrees = await read(
			await fix("gomez", { note: "Graveside Grocer #science", envelopeId: "science" }),
		);
		expect(agrees.ok).toBe(true);
		expect(await partsNow()).toEqual([["science", 8_740]]);
	});

	test("the amount, day and status are never taken, whatever is sent", async () => {
		await lockedOld();
		const res = await call(`/api/ledger/transactions/${ID}/private`, {
			as: "gomez",
			method: "PATCH",
			now: NOW,
			body: {
				private: false,
				requestId: requestId(),
				amountText: "1.00",
				date: "2026-11-26",
				status: "charged",
			},
		});
		expect((await refused(res)).status).toBe(400);
		expect(await row()).toMatchObject({ amountCents: -8_740, date: "2026-11-25", status: "posted" });
	});
});

describe("a member cannot do the admin's fix", () => {
	test("a line with an envelope is refused a new envelope in words, writing nothing", async () => {
		await lockedOld();
		const audit = (await lines()).length;
		const envelope = await read(await fix("morticia", { envelopeId: "shopping" }));
		expect(envelope).toMatchObject({ ok: false, kind: "refused" });
		expect(await row()).toMatchObject({ note: "Graveside Grocer", confirmed: true });
		expect(await partsNow()).toEqual([["groceries", 8_740]]);
		expect((await lines()).length).toBe(audit);
	});

	test("a member fixes the note of a locked line that never needed one (MR-290): only the words change, the lock stays", async () => {
		await lockedOld();
		const res = await read(await fix("morticia", { note: "Graveside Grocer - birthday cake" }));
		expect(res.ok).toBe(true);
		expect(await row()).toMatchObject({
			note: "Graveside Grocer - birthday cake",
			date: "2026-11-25",
			amountCents: -8_740,
			status: "posted",
			confirmed: true,
			unlocked: false,
			neededNote: false,
		});
		expect(await partsNow()).toEqual([["groceries", 8_740]]);
		const audit = await lines();
		expect(audit).toHaveLength(1);
		expect(JSON.parse(audit[0]?.after ?? "{}")).toEqual({
			envelope: "groceries",
			note: "changed",
			what: LEDGER_AUDIT_NOTES.lockedNote,
		});
		expect(`${audit[0]?.before ?? ""}${audit[0]?.after ?? ""}`).not.toMatch(/\d|\$|cake|Grocer/);
	});

	test("a member's note keeps the rules: no blank, no bare Venmo, no new tag, no dropped tag", async () => {
		await lockedOld();
		const before = (await lines()).length;
		for (const note of ["  ", "Venmo", "Graveside Grocer #shopping"]) {
			expect(await read(await fix("morticia", { note }))).toMatchObject({ ok: false, kind: "fields" });
		}
		expect(await row()).toMatchObject({ note: "Graveside Grocer" });
		await db().update(t.entries).set({ note: "Graveside Grocer #groceries" }).where(eq(t.entries.id, ID));
		expect(await read(await fix("morticia", { note: "Graveside Grocer" }))).toMatchObject({
			ok: false,
			kind: "fields",
		});
		const ok = await read(await fix("morticia", { note: "Graveside Grocer, cake #groceries" }));
		expect(ok.ok).toBe(true);
		expect(await row()).toMatchObject({ note: "Graveside Grocer, cake #groceries", confirmed: true });
		expect((await lines()).length).toBe(before + 1);
	});

	test("the admin and a member can each fix a bank line's Venmo note, whether or not it was flagged", async () => {
		await lockedOld();
		await db()
			.update(t.entries)
			.set({ note: "Venmo - dinner", neededNote: false })
			.where(eq(t.entries.id, ID));
		expect((await read(await fix("morticia", { note: "Venmo - dinner at the Raven" }))).ok).toBe(true);
		expect((await read(await fix("gomez", { note: "Venmo - dinner at the Raven, split" }))).ok).toBe(true);
		expect(await row()).toMatchObject({ note: "Venmo - dinner at the Raven, split", confirmed: true });
	});

	test("someone else's Private line and a line in someone else's private envelope stay closed to a member", async () => {
		await lockedOld();
		await db().update(t.entries).set({ privateBy: "gomez" }).where(eq(t.entries.id, ID));
		const hidden = await read(await fix("morticia", { note: "Peeking" }));
		expect(hidden).toMatchObject({ ok: false, kind: "refused" });
		expect(hidden.message).toContain("Private");
		await lockedOld();
		await db().delete(t.entryParts).where(eq(t.entryParts.entryId, ID));
		await db().insert(t.entryParts).values({ entryId: ID, position: 0, envelopeId: "trains", cents: 8_740 });
		const before = (await lines()).length;
		expect(await read(await fix("morticia", { note: "Peeking" }))).toMatchObject({ ok: false });
		expect(await row()).toMatchObject({ note: "Graveside Grocer" });
		expect((await lines()).length).toBe(before);
	});

	test("a line that has none still lets a member give it one, and then it stays open to fix again", async () => {
		await lockedOld();
		await db().delete(t.entryParts).where(eq(t.entryParts.entryId, ID));
		const res = await read(await fix("morticia", { envelopeId: "shopping" }));
		expect(res.ok).toBe(true);
		expect(await row()).toMatchObject({ neededNote: true, confirmed: true });
		expect(JSON.parse((await lines())[0]?.after ?? "{}")).toMatchObject({ envelope: "shopping" });
		// A member's save is logged as the ordinary change it is, not as the admin's "fixed" (MR-141).
		const memberLine: unknown = JSON.parse((await lines())[0]?.after ?? "{}");
		expect(memberLine).toMatchObject({ what: LEDGER_AUDIT_NOTES.private });
	});

	test("a Member cannot open anyone's line through the admin's lock routes either", async () => {
		await lockedOld();
		const res = await call(`/api/entries/${ID}/unlock`, {
			as: "morticia",
			method: "POST",
			now: NOW,
			body: { requestId: requestId() },
		});
		expect((await refused(res)).status).toBe(403);
	});
});

describe("a fix that lost a race", () => {
	test("writes nothing when the line changed since it was read: no row, parts or audit line", async () => {
		await lockedOld();
		const found = await row();
		if (found === undefined) throw new Error("no row");
		const auditBefore = (await lines()).length;
		const done = await persistChange(db(), {
			requestId: requestId(),
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock: {
				now: new Date(NOW),
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/New_York",
				overridden: true,
			},
			before: {
				row: { ...found, updatedAt: "2026-11-01T00:00:00.000Z" },
				parts: await db().select().from(t.entryParts).where(eq(t.entryParts.entryId, ID)),
			},
			write: {
				entryId: ID,
				date: parseIsoDate("2026-11-25"),
				amountCents: -8_740,
				note: "Stale words",
				status: "posted",
				parts: [{ envelopeId: "science", cents: 8_740 }],
				confirmed: true,
				unlocked: false,
				neededNote: false,
			},
			auditWords: LEDGER_AUDIT_NOTES.fix,
			auditStates: { before: { envelope: "groceries" }, after: { envelope: "science", note: "changed" } },
			undone: "Undone.",
			answer: { ok: true },
			kind: "private",
			undoId: "undo-stale",
			auditBefore: auditBefore,
		});
		expect(done).toBe(false);
		expect(await row()).toEqual(found);
		expect(await partsNow()).toEqual([["groceries", 8_740]]);
		expect((await lines()).length).toBe(auditBefore);
	});
});

describe("the Ledger snapshot, after a fix", () => {
	test("both people read the new envelope on the same locked line", async () => {
		await lockedOld();
		await read(await fix("gomez", { envelopeId: "science" }));
		for (const as of ["gomez", "morticia"] as const) {
			const res = await call("/api/snapshot/ledger", { as, now: NOW });
			const body = z
				.looseObject({
					ledger: z.looseObject({
						entries: z.array(
							z.looseObject({
								id: z.string(),
								parts: z.array(z.looseObject({ envelopeId: z.string() })),
							}),
						),
					}),
				})
				.parse(await res.json());
			expect(body.ledger.entries.find((e) => e.id === ID)?.parts.map((p) => p.envelopeId)).toEqual([
				"science",
			]);
		}
	});
});
