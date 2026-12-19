import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { LEDGER_AUDIT_NOTES, parseIsoDate } from "@home-budget/core";
import { persistLock } from "../../src/api/ledger-writes.ts";
import { lockedDays } from "../../src/api/model.ts";
import type { StoredEntry } from "../../src/db/map.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { runPull } from "../../src/pull/run.ts";
import { loadSettingsKey, sealText } from "../../src/simplefin/sealed.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { call, NOW, refused, seedApi, type Who } from "./helpers.ts";

// MR-140: the admin unlocks one locked line and locks it again. The seed's locked lines are the bank's: Tue Dec 1's
// Graveside Grocer (-$87.40, Groceries) is one of them.

seedApi();

const db = () => createDb(env.DB);
const clock = new Date(NOW);

let counter = 0;
const requestId = (): string => `unlock-request-${String((counter += 1)).padStart(4, "0")}`;

const Answer = z.looseObject({
	ok: z.boolean(),
	message: z.string().optional(),
	kind: z.string().optional(),
	plan: z
		.looseObject({
			kind: z.string(),
			confirmation: z.string(),
			write: z.looseObject({ confirmed: z.boolean(), unlocked: z.boolean() }),
		})
		.optional(),
});
const answer = async (res: Response) => {
	expect(res.status).toBe(200);
	return Answer.parse(await res.json());
};

const send = (path: string, as: Who, body: unknown, now = NOW) =>
	call(path, { as, method: "POST", body, now });
const unlock = (id: string, as: Who = "gomez", rid = requestId()) =>
	send(`/api/entries/${id}/unlock`, as, { requestId: rid });
const relock = (id: string, as: Who = "gomez", rid = requestId()) =>
	send(`/api/entries/${id}/relock`, as, { requestId: rid });
const edit = (id: string, over: Record<string, unknown> = {}, as: Who = "gomez") =>
	call(`/api/ledger/transactions/${id}`, {
		as,
		method: "PATCH",
		now: NOW,
		body: {
			amountText: "87.40",
			note: "Graveside Grocer",
			date: "2026-12-01",
			envelopeId: "groceries",
			status: "posted",
			private: false,
			requestId: requestId(),
			...over,
		},
	});

const row = async (id: string) => (await db().select().from(t.entries).where(eq(t.entries.id, id))).at(0);
const parts = async (id: string) => db().select().from(t.entryParts).where(eq(t.entryParts.entryId, id));
const lines = async (id: string) =>
	db()
		.select()
		.from(t.auditLog)
		.where(and(eq(t.auditLog.tableName, "entries"), eq(t.auditLog.recordId, id)));
const count = async (): Promise<number> => (await db().select().from(t.entries)).length;

/** The seed's locked Graveside Grocer of Tue Dec 1 (the bank's, −$87.40, in Groceries), and an open (Charged) line. */
const grocer = (): Promise<string> => Promise.resolve("entry-001");
/** The Grocer as the seed has it: locked, the bank's. Each test starts from here, whatever the one before did. */
async function lockedGrocer(): Promise<string> {
	const id = await grocer();
	await db()
		.update(t.entries)
		.set({
			note: "Graveside Grocer",
			amountCents: -8_740,
			previousAmountCents: null,
			date: "2026-12-01",
			status: "posted",
			confirmed: true,
			unlocked: false,
			postedOn: "2026-12-01",
			updatedAt: "2026-12-01T12:00:00.000Z",
		})
		.where(eq(t.entries.id, id));
	return id;
}
const open = async (): Promise<string> => {
	const found = (await db().select().from(t.entries)).find(
		(e) => e.status === "charged" && e.source === "typed",
	);
	if (found === undefined) throw new Error("the seed has no open line");
	return found.id;
};

describe("who may unlock", () => {
	test("a Member is refused (403) on both routes, and nothing is written", async () => {
		const id = await lockedGrocer();
		const before = await row(id);
		const audit = (await lines(id)).length;
		for (const path of ["unlock", "relock"]) {
			const res = await send(`/api/entries/${id}/${path}`, "morticia", { requestId: requestId() });
			expect(await refused(res)).toMatchObject({ status: 403, code: "forbidden" });
		}
		expect(await row(id)).toEqual(before);
		expect((await lines(id)).length).toBe(audit);
	});

	test("nobody signed in is 401", async () => {
		const id = await lockedGrocer();
		const res = await call(`/api/entries/${id}/unlock`, { method: "POST", body: { requestId: requestId() } });
		expect((await refused(res)).status).toBe(401);
	});

	test("a bad body or a bad id is a 400 for the Admin", async () => {
		const id = await lockedGrocer();
		expect((await refused(await send(`/api/entries/${id}/unlock`, "gomez", {}))).status).toBe(400);
		expect(
			(await refused(await send(`/api/entries/${id}/unlock`, "gomez", { requestId: requestId(), x: 1 })))
				.status,
		).toBe(400);
	});
});

describe("unlock one locked line", () => {
	test("changes only the lock, keeps the bank's facts, and writes one audit line with no amount or name", async () => {
		const id = await lockedGrocer();
		const before = await row(id);
		const partsBefore = await parts(id);
		const total = await count();
		const rid = requestId();
		const body = await answer(await unlock(id, "gomez", rid));
		expect(body).toMatchObject({
			ok: true,
			plan: { kind: "unlock", write: { confirmed: false, unlocked: true } },
		});
		expect(body.plan?.confirmation).toBe(
			"Unlocked. Graveside Grocer, −$87.40 is open to edit. Its amount and day stay the bank's. A bank check locks it again if it still sees this line; an older line stays open until you lock it again.",
		);
		const after = await row(id);
		expect(after).toMatchObject({ status: "posted", confirmed: false, unlocked: true, source: "bank" });
		// Only the lock (and the change stamp) differ: the amount, day, note, envelope, owner and the bank's posted day stay.
		expect({
			...after,
			confirmed: before?.confirmed,
			unlocked: before?.unlocked,
			updatedAt: before?.updatedAt,
		}).toEqual(before);
		expect(await parts(id)).toEqual(partsBefore);
		expect(await count()).toBe(total);
		const audit = (await lines(id)).filter((l) => l.action === "unlock");
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({
			actorKind: "person",
			actorId: "gomez",
			action: "unlock",
			at: "2026-12-03T15:00:00.000Z",
		});
		expect(JSON.parse(audit[0]?.before ?? "null")).toEqual({ lock: "locked" });
		expect(JSON.parse(audit[0]?.after ?? "null")).toEqual({
			lock: "unlocked",
			what: LEDGER_AUDIT_NOTES.unlock,
		});
		expect(`${audit[0]?.before ?? ""}${audit[0]?.after ?? ""}`).not.toMatch(/\d|\$|Grocer/);
	});

	test("is on every read as a fact, and the line reads open in the Ledger snapshot", async () => {
		const id = await lockedGrocer();
		await answer(await unlock(id));
		for (const as of ["gomez", "morticia"] as const) {
			const res = await call("/api/snapshot/ledger", { as });
			const body = z
				.looseObject({ entryFacts: z.array(z.looseObject({ entryId: z.string() })) })
				.parse(await res.json());
			expect(
				body.entryFacts.find((f) => f.entryId === id),
				as,
			).toMatchObject({
				confirmed: false,
				unlocked: true,
			});
		}
	});

	test("a repeat of the same request id gives the first answer and writes once", async () => {
		const rid = requestId();
		const locked = await lockedGrocer();
		const first = await answer(await unlock(locked, "gomez", rid));
		const audit = (await lines(locked)).filter((l) => l.action === "unlock").length;
		const again = await answer(await unlock(locked, "gomez", rid));
		expect(again).toEqual(first);
		expect((await lines(locked)).filter((l) => l.action === "unlock").length).toBe(audit);
	});

	test("a request id used for another kind of change is a 409", async () => {
		const id = await lockedGrocer();
		const rid = requestId();
		await answer(await unlock(id, "gomez", rid));
		const reused = await relock(id, "gomez", rid);
		expect(await refused(reused)).toMatchObject({ status: 409, code: "conflict" });
	});

	test("a request id used to add a transaction is a 409", async () => {
		const rid = requestId();
		await call("/api/ledger/transactions", {
			as: "gomez",
			method: "POST",
			now: NOW,
			body: {
				direction: "out",
				amountText: "1.00",
				note: "Unlock id reuse",
				date: "2026-12-03",
				envelopeId: "shopping",
				private: false,
				requestId: rid,
			},
		});
		const id = await lockedGrocer();
		expect((await refused(await unlock(id, "gomez", rid))).status).toBe(409);
	});

	test("refuses a line that isn't locked, one that is gone and one already unlocked, in words, writing nothing", async () => {
		const id = await open();
		const audit = (await lines(id)).length;
		expect(await answer(await unlock(id))).toEqual({
			ok: false,
			message: "That line isn't locked, so there is nothing to unlock.",
		});
		expect(await answer(await unlock("no-such-entry"))).toMatchObject({
			ok: false,
			message: "That transaction isn't there any more. Reload the page.",
		});
		expect((await lines(id)).length).toBe(audit);
		const locked = await lockedGrocer();
		await answer(await unlock(locked));
		const second = await answer(await unlock(locked));
		expect(second).toMatchObject({ ok: false, message: "That line is already unlocked." });
	});

	test("an archived line is gone", async () => {
		const id = await open();
		await db()
			.update(t.entries)
			.set({ archivedAt: "2026-12-03T12:00:00.000Z", updatedAt: "2026-12-03T12:00:00.000Z" })
			.where(eq(t.entries.id, id));
		expect(await answer(await unlock(id))).toMatchObject({ ok: false });
	});

	test("a line that changed since it was read isn't written (the guard names the state it needs)", async () => {
		const id = await lockedGrocer();
		const before = await row(id);
		if (before === undefined) throw new Error("no row");
		const auditBefore = (await lines(id)).length;
		const stale = {
			row: { ...before, updatedAt: "2026-12-01T00:00:00.000Z" },
			parts: await parts(id),
		};
		const done = await persistLock(db(), {
			requestId: requestId(),
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock: {
				now: clock,
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/New_York",
				overridden: true,
			},
			before: stale,
			kind: "unlock",
			answer: { ok: true },
		});
		expect(done).toBe(false);
		expect(await row(id)).toEqual(before);
		expect((await lines(id)).length).toBe(auditBefore);
	});
});

describe("lock it again", () => {
	test("puts the lock back by hand: confirmed, no mark, the same line, and one audit line", async () => {
		const id = await lockedGrocer();
		await answer(await unlock(id));
		const before = await row(id);
		const body = await answer(await relock(id));
		expect(body).toMatchObject({
			ok: true,
			plan: { kind: "relock", write: { confirmed: true, unlocked: false } },
		});
		expect(body.plan?.confirmation).toBe(
			"Locked again. Graveside Grocer, −$87.40 is the bank's and fixed once more.",
		);
		const after = await row(id);
		expect(after).toMatchObject({ confirmed: true, unlocked: false, status: "posted" });
		expect({ ...after, confirmed: false, unlocked: true, updatedAt: before?.updatedAt }).toEqual(before);
		const audit = (await lines(id)).filter((l) => l.action === "relock");
		expect(audit.at(-1)).toMatchObject({ actorId: "gomez" });
		expect(JSON.parse(audit.at(-1)?.before ?? "null")).toEqual({ lock: "unlocked" });
		expect(JSON.parse(audit.at(-1)?.after ?? "null")).toEqual({
			lock: "locked",
			what: LEDGER_AUDIT_NOTES.relock,
		});
	});

	test("is refused on a line the admin never unlocked: only the bank confirms a line", async () => {
		const id = await lockedGrocer();
		const locked = await row(id);
		expect(await answer(await relock(id))).toMatchObject({
			ok: false,
			message: "That line isn't unlocked, so there is nothing to lock again.",
		});
		expect(await row(id)).toEqual(locked);
		const openId = await open();
		expect(await answer(await relock(openId))).toMatchObject({ ok: false });
	});
});

describe("an unlocked line edits by the usual rules, but keeps the bank's amount and day", () => {
	test("a new note and envelope save and keep it unlocked; the amount and day are not taken", async () => {
		const id = await lockedGrocer();
		await answer(await unlock(id));
		const saved = await edit(id, { note: "Graveside Grocer - party", amountText: "1.00" });
		expect(saved.status).toBe(200);
		expect(await row(id)).toMatchObject({
			note: "Graveside Grocer - party",
			amountCents: -8_740,
			date: "2026-12-01",
			status: "posted",
			confirmed: false,
			unlocked: true,
		});
		const moved = z
			.looseObject({ ok: z.boolean(), kind: z.string() })
			.parse(await (await edit(id, { date: "2026-12-02" })).json());
		expect(moved).toMatchObject({ ok: false, kind: "fields" });
		expect((await row(id))?.date).toBe("2026-12-01");
	});

	test("a Member may edit it too (the usual rules), and it stays unlocked", async () => {
		const id = await lockedGrocer();
		await answer(await unlock(id));
		const res = await edit(id, { note: "Graveside Grocer - party two" }, "morticia");
		expect(res.status).toBe(200);
		expect(await row(id)).toMatchObject({ note: "Graveside Grocer - party two", unlocked: true });
	});

	test("setting the status to Charged ends the unlock: a typed Charged line, with no mark", async () => {
		const id = await lockedGrocer();
		await answer(await unlock(id));
		const res = await edit(id, { status: "charged", note: "Graveside Grocer" });
		expect(res.status).toBe(200);
		expect(await row(id)).toMatchObject({ status: "charged", confirmed: false, unlocked: false });
		// Posted is the bank's to set: a person can't put it back.
		const back = await edit(id, { status: "posted" });
		expect(back.status).toBe(200);
		expect(await back.json()).toMatchObject({ ok: false, kind: "refused" });
		expect(await row(id)).toMatchObject({ status: "charged", confirmed: false, unlocked: false });
	});

	test("the database refuses an unlocked line that is not Posted and unconfirmed", async () => {
		const id = await open();
		await expect(
			env.DB.prepare("UPDATE entries SET unlocked = 1 WHERE id = ?").bind(id).run(),
		).rejects.toThrow(/entries_unlocked|CHECK/);
	});
});

describe("the day lock counts an unlocked line as the bank's", () => {
	const stored = (over: Partial<StoredEntry> & { id: string; date: StoredEntry["date"] }): StoredEntry => ({
		amountCents: -1_000,
		status: "posted",
		source: "bank",
		confirmed: true,
		note: "Line",
		owner: "gomez",
		parts: [],
		createdAt: "2026-12-01T12:00:00.000Z",
		updatedAt: "2026-12-01T12:00:00.000Z",
		...over,
	});
	const d1 = parseIsoDate("2026-12-01");
	const d2 = parseIsoDate("2026-12-02");
	const today = parseIsoDate("2026-12-03");

	test("an unlocked typed line the bank matched keeps the days before it locked", () => {
		const earlier = stored({ id: "a", date: d1, amountCents: -2_000 });
		// The bank matched a typed line on Dec 2, then the admin unlocked it: not confirmed, still the bank's amount.
		const unlockedTyped = stored({
			id: "b",
			date: d2,
			amountCents: -500,
			source: "typed",
			confirmed: false,
			unlocked: true,
		});
		// Today's posted balance 10_000 already holds both lines, so the record and the bank agree on Dec 1.
		const days = lockedDays([d1, d2], [earlier, unlockedTyped], today, 10_000);
		expect(days.has(d1)).toBe(true);
		// Its own day is open while it is unlocked.
		expect(days.has(d2)).toBe(false);
		// A typed Posted line nobody matched is not the bank's: the earlier day does not lock.
		const handSet = stored({ id: "b", date: d2, amountCents: -500, source: "typed", confirmed: false });
		expect(lockedDays([d1], [earlier, handSet], today, 10_000).has(d1)).toBe(false);
	});
});

// ---------------------------------------------------------------------------------------------------------------
// A later pull

const ACCESS = "https://user1:secret1@bridge.example.com/simplefin";
async function connect(): Promise<void> {
	const key = await loadSettingsKey(TEST_KEY);
	if (!key.ok) throw new Error("test key");
	await saveSealed(db(), await sealText(key.key, ACCESS, SIMPLEFIN_KEY), "gomez", NOW);
}
const epoch = (iso: string): number => Date.parse(iso) / 1000;
const bankSays = (amount: string): Fetch => {
	const body = {
		errlist: [],
		accounts: [
			{
				id: "acct-checking",
				name: "Everyday Checking",
				balance: "1234.56",
				"balance-date": epoch("2026-12-03T13:00:00Z"),
				transactions: [
					{
						id: "g1",
						posted: epoch("2026-12-02T17:00:00Z"),
						amount,
						description: "Purchase authorized on 12/01 Graveside Grocer Gloomsville NJ Card 1313",
						pending: false,
					},
				],
			},
		],
	};
	return () => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
};

describe("a later bank pull", () => {
	test("locks an unlocked line again where it sits: no second line, its edits and day kept, an audit line from the system", async () => {
		await connect();
		const id = await lockedGrocer();
		await answer(await unlock(id));
		await edit(id, { note: "Graveside Grocer - party" });
		const total = await count();
		const before = await row(id);
		const at = new Date("2026-12-03T21:00:00Z");
		await runPull(db(), "live", at, { settingsKey: TEST_KEY, send: bankSays("-87.40") });
		expect(await count()).toBe(total);
		const after = await row(id);
		expect(after).toMatchObject({
			note: "Graveside Grocer - party",
			date: "2026-12-01",
			amountCents: -8_740,
			status: "posted",
			confirmed: true,
			unlocked: false,
			postedOn: "2026-12-02",
			previousAmountCents: null,
		});
		expect(after?.updatedAt).not.toBe(before?.updatedAt);
		const system = (await lines(id)).filter((l) => l.actorKind === "system");
		expect(system.at(-1)).toMatchObject({ action: "update" });
		// The next pull of the same line changes nothing.
		const again = await runPull(db(), "live", new Date("2026-12-03T22:00:00Z"), {
			settingsKey: TEST_KEY,
			send: bankSays("-87.40"),
		});
		expect(again).toMatch(/Pulled the bank \(live\)/);
		expect(await count()).toBe(total);
		expect((await row(id))?.updatedAt).toBe(after?.updatedAt);
	});

	test("takes the bank's amount when it differs: flagged Amount changed, no longer unlocked, still no second line", async () => {
		const id = await lockedGrocer();
		await answer(await unlock(id));
		const total = await count();
		await runPull(db(), "live", new Date("2026-12-03T23:00:00Z"), {
			settingsKey: TEST_KEY,
			send: bankSays("-90.00"),
		});
		expect(await count()).toBe(total);
		expect(await row(id)).toMatchObject({
			amountCents: -9_000,
			previousAmountCents: -8_740,
			status: "posted",
			confirmed: false,
			unlocked: false,
			date: "2026-12-01",
		});
	});

	test("a dry run changes nothing about an unlocked line", async () => {
		const id = await lockedGrocer();
		await db()
			.update(t.entries)
			.set({ amountCents: -8_740, previousAmountCents: null, confirmed: false, unlocked: true })
			.where(eq(t.entries.id, id));
		const before = await row(id);
		await runPull(db(), "dry-run", new Date("2026-12-03T23:30:00Z"), {
			settingsKey: TEST_KEY,
			send: bankSays("-87.40"),
		});
		expect(await row(id)).toEqual(before);
	});
});
