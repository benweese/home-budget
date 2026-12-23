import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { reconcileSnapshotSchema, reconcileUndoResultSchema } from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { loadHousehold } from "../../src/api/load.ts";
import { loadPersonEditedIds } from "../../src/api/aliases-data.ts";
import { runPull } from "../../src/pull/run.ts";
import { savePull } from "../../src/pull/persist.ts";
import { UNDO_ENTRY_ACTION, undoStatements } from "../../src/api/reconcile-undo.ts";
import { sealText, loadSettingsKey } from "../../src/simplefin/sealed.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { call, seedApi } from "../api/helpers.ts";

// What the review of "Undo the last reconcile" found, one test each, against a real pull on the seeded D1. They run in order.
seedApi();

const db = () => createDb(env.DB);
const epoch = (iso: string): number => Date.parse(iso) / 1000;
const ACCESS = "https://user1:secret1@bridge.example.com/simplefin";
const T1 = new Date("2026-12-03T15:00:00Z");
const T2 = new Date("2026-12-03T16:00:00Z");
const RUN_1 = "run-20261203T150000000Z";
const RUN_2 = "run-20261203T160000000Z";

const bank = (transactions: unknown[]): Fetch => {
	const body = {
		errlist: [],
		accounts: [
			{
				id: "acct-checking",
				name: "Everyday Checking",
				balance: "1234.56",
				"balance-date": epoch("2026-12-03T13:00:00Z"),
				transactions,
			},
			{ id: "acct-savings", name: "Vault Savings 7702", balance: "5000.00", transactions: [] },
			{ id: "acct-trust", name: "Vault Savings 9903", balance: "900.00", transactions: [] },
		],
	};
	return () => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
};
const line = (id: string, amount: string, description: string) => ({
	id,
	posted: epoch("2026-12-02T17:00:00Z"),
	amount,
	description,
	pending: false,
});
const coffee = line("t2", "-5.25", "Crypt Coffee Cart");
const gym = line("t9", "-9.00", "Gloom Gym Dues");

const changes = () => db().select().from(t.reconcileChanges);
const snapshot = async (now: string) => {
	const res = await call("/api/reconcile", { as: "gomez", now });
	expect(res.status).toBe(200);
	const body: Record<string, unknown> = await res.json();
	return reconcileSnapshotSchema.parse({ ...body, people: [] });
};
const press = (requestId: string, runId: string | undefined, now: string) =>
	call("/api/reconcile/undo", {
		as: "gomez",
		method: "POST",
		now,
		body: runId === undefined ? { requestId } : { requestId, runId },
	});
const entryRow = async (id: string) =>
	(await db().select().from(t.entries).where(eq(t.entries.id, id))).at(0);

describe("a Ledger Remove still works on a line a pull rolled", () => {
	test("the pull keeps a row for the rolled line, and Remove deletes the line anyway", async () => {
		const key = await loadSettingsKey(TEST_KEY);
		if (!key.ok) throw new Error("test key");
		await saveSealed(db(), await sealText(key.key, ACCESS, SIMPLEFIN_KEY), "gomez", T1.toISOString());
		const added = await call("/api/ledger/transactions", {
			as: "gomez",
			method: "POST",
			now: "2026-12-01T15:00:00Z",
			body: {
				direction: "out",
				amountText: "12.34",
				note: "Roll me forward",
				date: "2026-12-01",
				envelopeId: "shopping",
				private: false,
				requestId: "hardening-add-0001",
			},
		});
		const entryId = (await added.json<{ entryId: string }>()).entryId;
		await runPull(db(), "live", T1, { settingsKey: TEST_KEY, send: bank([coffee]) });
		const row = (await changes()).find((r) => r.entryId === entryId);
		expect(row).toMatchObject({ kind: "changed", runId: RUN_1 });

		const removed = await call(`/api/ledger/transactions/${entryId}/remove`, {
			as: "gomez",
			method: "POST",
			now: "2026-12-03T15:30:00Z",
			body: { requestId: "hardening-remove-01" },
		});
		expect(removed.status).toBe(200);
		expect((await removed.json<{ ok: boolean }>()).ok).toBe(true);
		expect(await entryRow(entryId)).toBeUndefined();
	});

	test("the undo counts that line as already removed, and the other lines are still taken back", async () => {
		const snap = await snapshot("2026-12-03T15:45:00Z");
		expect(snap.undo).toMatchObject({ kind: "ready", run: { runId: RUN_1 }, leftGone: 1 });
	});
});

describe("an undo names the run it was asked about", () => {
	test("a press without a run id is refused as a bad request", async () => {
		expect((await press("hardening-press-00", undefined, "2026-12-03T15:50:00Z")).status).toBe(400);
	});

	test("a pull that wrote something after the page was read makes the press stale: nothing is undone", async () => {
		const offered = await snapshot("2026-12-03T15:50:00Z");
		expect(offered.undo).toMatchObject({ kind: "ready", run: { runId: RUN_1 } });
		await runPull(db(), "live", T2, { settingsKey: TEST_KEY, send: bank([coffee, gym]) });

		const res = await press("hardening-press-01", RUN_1, "2026-12-03T16:05:00Z");
		const answer = reconcileUndoResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "refused", reason: "stale" });
		expect(await db().select().from(t.reconcileUndos)).toEqual([]);
		expect((await changes()).every((r) => r.undone === null)).toBe(true);
		const archived = (await db().select().from(t.entries)).filter((e) => e.archivedAt !== null);
		expect(archived).toEqual([]);
	});

	test("the same press for the run that is now the newest goes through", async () => {
		const offered = await snapshot("2026-12-03T16:06:00Z");
		expect(offered.undo).toMatchObject({ kind: "ready", run: { runId: RUN_2, added: 1 } });
		const res = await press("hardening-press-02", RUN_2, "2026-12-03T16:07:00Z");
		expect(reconcileUndoResultSchema.parse(await res.json())).toMatchObject({ kind: "done", reverted: 1 });
	});
});

describe("a run whose changes all lost a race is not the run an undo offers", () => {
	test("the run counts the changes that landed, so it writes nothing and the older run stays the target", async () => {
		const household = await loadHousehold(db());
		const target = household.entries.find((e) => e.archivedAt === undefined && e.status === "posted");
		if (target === undefined) throw new Error("seed has a posted entry");
		// The pull read the entry, then a person changed it: the pull's guarded change lands nowhere.
		const stale = { ...target, updatedAt: "2026-01-01T00:00:00.000Z" };
		const at = "2026-12-03T17:00:00.000Z";
		const saved = await savePull(db(), {
			run: {
				id: "run-lost-race",
				now: at,
				mode: "live",
				outcome: "ok",
				windowFrom: parseIsoDate("2026-11-25"),
				windowTo: parseIsoDate("2026-12-03"),
				today: parseIsoDate("2026-12-03"),
				counts: { matched: 0, amountDiffers: 0, missing: 0, extra: 0, pending: 0 },
				added: 0,
				updated: 1,
			},
			log: [],
			health: {},
			live: {
				adds: [],
				updates: [{ before: stale, after: { ...stale, status: "charged" }, why: "bank" }],
				moves: [],
				stored: new Map([[target.id, stale]]),
				oldRollState: new Map(),
				nextRollState: new Map(),
				accounts: [],
				links: [],
			},
		});
		expect(saved).toEqual({ added: 0, changed: 0 });
		const run = (await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.id, "run-lost-race"))).at(
			0,
		);
		expect(run).toMatchObject({ added: 0, updated: 0 });
		// The undone run is still the one the page speaks of: the lost-race run did not take its place.
		const snap = await snapshot("2026-12-03T17:05:00Z");
		expect(snap.undo).toMatchObject({ kind: "undone", run: { runId: RUN_2 } });
	});
});

describe("whatever id the bank sends for a line, the pull saves", () => {
	test("an empty id and a very long one are kept as sent", async () => {
		const long = "x".repeat(400);
		await runPull(db(), "live", new Date("2026-12-03T18:00:00Z"), {
			settingsKey: TEST_KEY,
			send: bank([
				coffee,
				gym,
				line("", "-3.00", "Bone Barn Treats"),
				line(long, "-4.00", "Crow Corner Books"),
			]),
		});
		const run = (
			await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.id, "run-20261203T180000000Z"))
		).at(0);
		expect(run).toMatchObject({ outcome: "ok", added: 2 });
		const ids = (await changes())
			.filter((r) => r.runId === "run-20261203T180000000Z")
			.map((r) => r.bankLineId)
			.sort();
		expect(ids).toEqual(["", long]);
	});
});

// ---------------------------------------------------------------------------------------------------------------
// Fixtures made by hand, so each guard can be tested on its own. Their runs are after every real one above.

let n = 0;
const mkRun = async (at: string, added: number, updated = 0): Promise<string> => {
	const id = `run-hand-${String((n += 1))}`;
	await db().insert(t.reconcileRuns).values({
		id,
		startedAt: at,
		finishedAt: at,
		mode: "live",
		outcome: "ok",
		windowFrom: "2026-12-01",
		windowTo: "2026-12-11",
		today: "2026-12-11",
		added,
		updated,
	});
	return id;
};
const mkEntry = (id: string, at: string, more: Partial<typeof t.entries.$inferInsert> = {}) =>
	db()
		.insert(t.entries)
		.values({
			id,
			date: "2026-12-11",
			amountCents: -100,
			status: "posted",
			source: "bank",
			confirmed: true,
			note: "Fixture line",
			owner: "household",
			createdAt: at,
			updatedAt: at,
			...more,
		});
const stamp = (run: string): string => run;

describe("the same request id pressed twice writes the audit lines once", () => {
	test("a retry that passes the first check while the first press is in flight adds no second line", async () => {
		const at = "2026-12-10T10:00:00.000Z";
		const run = await mkRun(at, 2);
		for (const id of ["dup-1", "dup-2"]) {
			await mkEntry(id, at);
			await db()
				.insert(t.reconcileChanges)
				.values({ runId: run, entryId: id, kind: "added", bankLineId: id });
		}
		const args = { runId: run, stamp: at, person: "gomez", requestId: "dup-request-01" };
		// Same moment, then a later one: either way the second batch has no business writing anything.
		await db().batch(undoStatements(db(), { ...args, at: "2026-12-10T11:00:00.000Z" }));
		await db().batch(undoStatements(db(), { ...args, at: "2026-12-10T11:00:00.000Z" }));
		await db().batch(undoStatements(db(), { ...args, at: "2026-12-10T11:00:01.000Z" }));
		const audit = await db().select().from(t.auditLog);
		expect(audit.filter((l) => l.action === "undo" && l.recordId === run)).toHaveLength(1);
		const ours = audit.filter((l) => l.action === UNDO_ENTRY_ACTION && l.recordId.startsWith("dup-"));
		expect(ours.map((l) => l.recordId).sort()).toEqual(["dup-1", "dup-2"]);
		expect(await db().select().from(t.reconcileUndos).where(eq(t.reconcileUndos.runId, run))).toHaveLength(1);
	});
});

describe("a later quiet run's roll state is not overwritten by an undo", () => {
	const before = (roll: unknown, rollAfter: unknown) =>
		JSON.stringify({
			date: "2026-12-05",
			amountCents: -500,
			previousAmountCents: null,
			status: "planned",
			confirmed: false,
			unlocked: false,
			postedOn: null,
			owner: "household",
			sortOrder: null,
			expectedFinalCents: null,
			roll,
			rollAfter,
		});

	test("the roll state goes back only where it is still what the run left", async () => {
		const at = "2026-12-10T12:00:00.000Z";
		const run = await mkRun(at, 0, 3);
		const base = { status: "charged" as const, confirmed: false, source: "typed" as const };
		for (const id of ["roll-same", "roll-moved", "roll-none"]) await mkEntry(id, at, base);
		const row = (entryId: string, json: string) =>
			db().insert(t.reconcileChanges).values({ runId: run, entryId, kind: "changed", beforeJson: json });
		// The run moved the origin from 12-01 to 12-04 (what it left); nothing touched it since.
		await row(
			"roll-same",
			before({ origin: "2026-12-01", vanishedOn: null }, { origin: "2026-12-04", vanishedOn: null }),
		);
		// Same run, but a later quiet run rewrote the roll state (the entry's own stamp was not touched).
		await row(
			"roll-moved",
			before({ origin: "2026-12-01", vanishedOn: null }, { origin: "2026-12-04", vanishedOn: null }),
		);
		// The run left no roll state at all, but a later run made one.
		await row("roll-none", before({ origin: "2026-12-01", vanishedOn: null }, null));
		await db()
			.insert(t.rollState)
			.values([
				{ entryId: "roll-same", origin: "2026-12-04", vanishedOn: null },
				{ entryId: "roll-moved", origin: "2026-12-08", vanishedOn: "2026-12-09" },
				{ entryId: "roll-none", origin: "2026-12-09", vanishedOn: null },
			]);
		await db().batch(
			undoStatements(db(), {
				runId: run,
				stamp: stamp(at),
				at: "2026-12-10T13:00:00.000Z",
				person: "gomez",
				requestId: "roll-request-01",
			}),
		);
		const roll = Object.fromEntries(
			(await db().select().from(t.rollState)).map((r) => [r.entryId, [r.origin, r.vanishedOn]]),
		);
		expect(roll["roll-same"]).toEqual(["2026-12-01", null]);
		expect(roll["roll-moved"]).toEqual(["2026-12-08", "2026-12-09"]);
		expect(roll["roll-none"]).toEqual(["2026-12-09", null]);
		// The entries themselves were all taken back.
		expect((await entryRow("roll-moved"))?.status).toBe("planned");
	});
});

describe("an undo's own audit lines are not a person's edit", () => {
	test("loadPersonEditedIds leaves out the per-entry undo line but keeps a real edit", async () => {
		const at = "2026-12-10T14:00:00.000Z";
		await mkEntry("edit-undone", at);
		await mkEntry("edit-real", at);
		const line = (recordId: string, action: string) => ({
			at,
			actorKind: "person" as const,
			actorId: "gomez",
			action,
			tableName: "entries",
			recordId,
			before: null,
			after: null,
			runId: null,
		});
		await db()
			.insert(t.auditLog)
			.values([line("edit-undone", UNDO_ENTRY_ACTION), line("edit-real", "update")]);
		const ids = await loadPersonEditedIds(db());
		expect(ids.has("edit-real")).toBe(true);
		expect(ids.has("edit-undone")).toBe(false);
	});
});

describe("what a run changed is put back whole", () => {
	const T = "2026-12-10T15:00:00.000Z";
	const UNDONE_AT = "2026-12-10T15:30:00.000Z";

	test("every column a pull writes, and the roll state, come back as they were", async () => {
		// Two typed lines with a place in their day, an earlier amount, an unlock and a roll state, before the pull.
		const earlier = "2026-12-10T09:00:00.000Z";
		for (const id of ["whole-a", "whole-b"]) {
			await mkEntry(id, earlier, {
				status: "posted",
				source: "typed",
				confirmed: false,
				previousAmountCents: -500,
				unlocked: true,
				sortOrder: 3,
				date: "2026-12-09",
			});
		}
		await db()
			.insert(t.rollState)
			.values([
				{ entryId: "whole-a", origin: "2026-12-01", vanishedOn: null },
				{ entryId: "whole-b", origin: null, vanishedOn: "2026-12-05" },
			]);
		const household = await loadHousehold(db());
		const stored = new Map(household.entries.map((e) => [e.id, e]));
		const a = stored.get("whole-a");
		const b = stored.get("whole-b");
		if (a === undefined || b === undefined) throw new Error("fixtures");
		const to = parseIsoDate("2026-12-10");
		await savePull(db(), {
			run: {
				id: "run-whole",
				now: T,
				mode: "live",
				outcome: "ok",
				windowFrom: parseIsoDate("2026-12-01"),
				windowTo: parseIsoDate("2026-12-10"),
				today: parseIsoDate("2026-12-10"),
				counts: { matched: 0, amountDiffers: 0, missing: 0, extra: 0, pending: 0 },
				added: 0,
				updated: 2,
			},
			log: [],
			health: {},
			live: {
				adds: [],
				updates: [
					{ before: a, after: { ...a, status: "charged", amountCents: -600 }, why: "bank" },
					{ before: b, after: { ...b, status: "charged", amountCents: -600 }, why: "bank" },
				],
				moves: [
					{ entryId: "whole-a", to, reason: "not posted" },
					{ entryId: "whole-b", to, reason: "not posted" },
				],
				stored,
				oldRollState: new Map([
					["whole-a", { origin: parseIsoDate("2026-12-01") }],
					["whole-b", { vanishedOn: parseIsoDate("2026-12-05") }],
				]),
				nextRollState: new Map([
					["whole-a", { origin: parseIsoDate("2026-12-01"), vanishedOn: parseIsoDate("2026-12-10") }],
					["whole-b", { origin: parseIsoDate("2026-12-09") }],
				]),
				accounts: [],
				links: [],
			},
		});
		const after = await entryRow("whole-a");
		expect(after).toMatchObject({ status: "charged", unlocked: false, sortOrder: null, date: "2026-12-10" });
		const res = await press("whole-press-01", "run-whole", "2026-12-10T15:30:00.000Z");
		expect(reconcileUndoResultSchema.parse(await res.json())).toMatchObject({ kind: "done", reverted: 2 });
		for (const id of ["whole-a", "whole-b"]) {
			expect(await entryRow(id)).toMatchObject({
				status: "posted",
				confirmed: false,
				amountCents: -100,
				previousAmountCents: -500,
				unlocked: true,
				sortOrder: 3,
				date: "2026-12-09",
				updatedAt: UNDONE_AT,
			});
		}
		const roll = Object.fromEntries(
			(await db().select().from(t.rollState)).map((r) => [r.entryId, [r.origin, r.vanishedOn]]),
		);
		expect(roll["whole-a"]).toEqual(["2026-12-01", null]);
		expect(roll["whole-b"]).toEqual([null, "2026-12-05"]);
	});
});

describe("an undo settles every row it does not take back", () => {
	test("a line removed since and a line edited since are both counted as left alone", async () => {
		const at = "2026-12-10T16:00:00.000Z";
		const run = await mkRun(at, 3);
		await mkEntry("settle-ok", at);
		await mkEntry("settle-edited", at);
		await db()
			.update(t.entries)
			.set({ updatedAt: "2026-12-10T16:10:00.000Z" })
			.where(eq(t.entries.id, "settle-edited"));
		for (const id of ["settle-ok", "settle-edited", "settle-gone"]) {
			await db()
				.insert(t.reconcileChanges)
				.values({ runId: run, entryId: id, kind: "added", bankLineId: id });
		}
		await db().batch(
			undoStatements(db(), {
				runId: run,
				stamp: at,
				at: "2026-12-10T16:20:00.000Z",
				person: "gomez",
				requestId: "settle-request-01",
			}),
		);
		const rows = (await changes()).filter((r) => r.runId === run);
		expect(rows.map((r) => [r.entryId, r.undone]).sort()).toEqual([
			["settle-edited", "edited"],
			["settle-gone", "gone"],
			["settle-ok", "reverted"],
		]);
		const undo = (await db().select().from(t.reconcileUndos).where(eq(t.reconcileUndos.runId, run))).at(0);
		expect(undo).toMatchObject({ reverted: 1, leftAlone: 2 });
	});

	test("a line edited since keeps its roll state, and a line with a place in its day keeps the newer place", async () => {
		const at = "2026-12-10T17:00:00.000Z";
		const run = await mkRun(at, 0, 2);
		const json = (sortOrder: number | null) =>
			JSON.stringify({
				date: "2026-12-05",
				amountCents: -500,
				previousAmountCents: null,
				status: "planned",
				confirmed: false,
				unlocked: false,
				postedOn: null,
				owner: "household",
				sortOrder,
				expectedFinalCents: null,
				roll: { origin: "2026-12-01", vanishedOn: null },
				rollAfter: { origin: "2026-12-04", vanishedOn: null },
			});
		await mkEntry("keep-edited", at, { status: "charged", source: "typed", confirmed: false });
		await db()
			.update(t.entries)
			.set({ updatedAt: "2026-12-10T17:05:00.000Z" })
			.where(eq(t.entries.id, "keep-edited"));
		await mkEntry("keep-place", at, { status: "charged", source: "typed", confirmed: false, sortOrder: 7 });
		await db()
			.insert(t.reconcileChanges)
			.values([
				{ runId: run, entryId: "keep-edited", kind: "changed", beforeJson: json(1) },
				{ runId: run, entryId: "keep-place", kind: "changed", beforeJson: json(2) },
			]);
		await db()
			.insert(t.rollState)
			.values([
				{ entryId: "keep-edited", origin: "2026-12-04", vanishedOn: null },
				{ entryId: "keep-place", origin: "2026-12-04", vanishedOn: null },
			]);
		await db().batch(
			undoStatements(db(), {
				runId: run,
				stamp: at,
				at: "2026-12-10T17:30:00.000Z",
				person: "gomez",
				requestId: "keep-request-01",
			}),
		);
		const roll = Object.fromEntries(
			(await db().select().from(t.rollState)).map((r) => [r.entryId, r.origin]),
		);
		// The edited line is not put back, so its roll state is not either.
		expect(roll["keep-edited"]).toBe("2026-12-04");
		expect(roll["keep-place"]).toBe("2026-12-01");
		expect((await entryRow("keep-place"))?.sortOrder).toBe(7);
		expect((await entryRow("keep-edited"))?.status).toBe("charged");
	});
});

describe("which later runs hold an undo back", () => {
	const mk = async (at: string, added: number, updated: number) => {
		const run = await mkRun(at, added, updated);
		await mkEntry(`older-${run}`, at);
		return run;
	};
	const go = (runId: string, stamp: string, requestId: string) =>
		db().batch(
			undoStatements(db(), { runId, stamp, at: "2026-12-10T19:30:00.000Z", person: "gomez", requestId }),
		);

	test("a newer run that wrote only changes holds it back; a quiet newer run does not", async () => {
		const at = "2026-12-10T18:00:00.000Z";
		const run = await mk(at, 1, 0);
		await db()
			.insert(t.reconcileChanges)
			.values({ runId: run, entryId: `older-${run}`, kind: "added", bankLineId: "q" });
		// A newer run that only changed lines (nothing added) still counts as having written something.
		await mkRun("2026-12-10T18:10:00.000Z", 0, 1);
		await go(run, at, "later-request-01");
		expect((await entryRow(`older-${run}`))?.archivedAt).toBeNull();
		// Another run, older than a quiet one: the quiet run wrote nothing and holds nothing back.
		const at2 = "2026-12-10T19:00:00.000Z";
		const run2 = await mk(at2, 1, 0);
		await db()
			.insert(t.reconcileChanges)
			.values({ runId: run2, entryId: `older-${run2}`, kind: "added", bankLineId: "q2" });
		await mkRun("2026-12-10T19:10:00.000Z", 0, 0);
		await go(run2, at2, "later-request-02");
		expect((await entryRow(`older-${run2}`))?.archivedAt).toBe("2026-12-10T19:30:00.000Z");
	});

	test("a newer run that is not live, or did not work, holds nothing back", async () => {
		const at = "2026-12-10T19:40:00.000Z";
		const run = await mk(at, 1, 0);
		await db()
			.insert(t.reconcileChanges)
			.values({ runId: run, entryId: `older-${run}`, kind: "added", bankLineId: "q3" });
		await db()
			.insert(t.reconcileRuns)
			.values([
				{
					id: "run-dry-newer",
					startedAt: "2026-12-10T19:41:00.000Z",
					finishedAt: "2026-12-10T19:41:00.000Z",
					mode: "dry-run",
					outcome: "ok",
					windowFrom: parseIsoDate("2026-12-01"),
					windowTo: parseIsoDate("2026-12-10"),
					today: parseIsoDate("2026-12-10"),
					added: 0,
					updated: 0,
				},
				{
					id: "run-failed-newer",
					startedAt: "2026-12-10T19:42:00.000Z",
					finishedAt: "2026-12-10T19:42:00.000Z",
					mode: "live",
					outcome: "error",
					windowFrom: parseIsoDate("2026-12-01"),
					windowTo: parseIsoDate("2026-12-10"),
					today: parseIsoDate("2026-12-10"),
					added: 5,
					updated: 5,
				},
			]);
		await go(run, at, "later-request-03");
		expect((await entryRow(`older-${run}`))?.archivedAt).toBe("2026-12-10T19:30:00.000Z");
	});
});

describe("an entry undone by two different runs gets an audit line from each", () => {
	test("the second undo's line is not held back by the first's", async () => {
		await mkEntry("twice", "2026-12-10T19:50:00.000Z");
		const before = JSON.stringify({
			date: "2026-12-11",
			amountCents: -100,
			previousAmountCents: null,
			status: "posted",
			confirmed: true,
			unlocked: false,
			postedOn: null,
			owner: "household",
			sortOrder: null,
			expectedFinalCents: null,
			roll: null,
			rollAfter: null,
		});
		const stamps = [
			["2026-12-10T22:00:00.000Z", "2026-12-10T22:30:00.000Z"],
			["2026-12-10T23:00:00.000Z", "2026-12-10T23:30:00.000Z"],
		] as const;
		for (const [i, [stampAt, undoneAt]] of stamps.entries()) {
			const run = await mkRun(stampAt, 0, 1);
			await db().update(t.entries).set({ updatedAt: stampAt }).where(eq(t.entries.id, "twice"));
			await db()
				.insert(t.reconcileChanges)
				.values({ runId: run, entryId: "twice", kind: "changed", beforeJson: before });
			await db().batch(
				undoStatements(db(), {
					runId: run,
					stamp: stampAt,
					at: undoneAt,
					person: "gomez",
					requestId: `twice-request-0${String(i)}`,
				}),
			);
		}
		const lines = (await db().select().from(t.auditLog)).filter(
			(l) => l.action === UNDO_ENTRY_ACTION && l.recordId === "twice",
		);
		expect(lines).toHaveLength(2);
	});
});

describe("two runs that start at the same moment: the smaller id counts as the newer", () => {
	test("the larger id's press writes nothing, the smaller id's goes through", async () => {
		const at = "2026-12-11T01:00:00.000Z";
		const a = await mkRun(at, 1);
		const b = await mkRun(at, 1);
		const [small, large] = a < b ? [a, b] : [b, a];
		for (const [run, id] of [
			[small, "tie-small"],
			[large, "tie-large"],
		] as const) {
			await mkEntry(id, at);
			await db()
				.insert(t.reconcileChanges)
				.values({ runId: run, entryId: id, kind: "added", bankLineId: id });
		}
		const go = (runId: string, requestId: string) =>
			db().batch(
				undoStatements(db(), {
					runId,
					stamp: at,
					at: "2026-12-11T02:00:00.000Z",
					person: "gomez",
					requestId,
				}),
			);
		await go(large, "tie-request-01");
		expect((await entryRow("tie-large"))?.archivedAt).toBeNull();
		await go(small, "tie-request-02");
		expect((await entryRow("tie-small"))?.archivedAt).toBe("2026-12-11T02:00:00.000Z");
	});
});
