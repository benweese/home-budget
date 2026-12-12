import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
	auditHistoryPageSchema,
	reconcileSnapshotSchema,
	reconcileUndoResultSchema,
} from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { runPull } from "../../src/pull/run.ts";
import { undoLastReconcile, undoStatements } from "../../src/api/reconcile-undo.ts";
import { parseIsoDate } from "@home-budget/core";
import { sealText, loadSettingsKey } from "../../src/simplefin/sealed.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { call, seedApi } from "../api/helpers.ts";

// Undo the last reconcile (MR-250, MR-251) against a real pull on the seeded D1. The tests run in order on one database.
seedApi();

const db = () => createDb(env.DB);
const NOW = new Date("2026-12-03T15:00:00Z");
const epoch = (iso: string): number => Date.parse(iso) / 1000;
const ACCESS = "https://user1:secret1@bridge.example.com/simplefin";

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

const roost = {
	id: "t1",
	posted: epoch("2026-12-02T17:00:00Z"),
	amount: "-26.50",
	description: "RAVENS ROOST #4",
	pending: false,
};
const coffee = {
	id: "t2",
	posted: epoch("2026-12-02T17:00:00Z"),
	amount: "-5.25",
	description: "Crypt Coffee Cart",
	pending: false,
};
const train = { id: "t3", posted: 0, amount: "-129.00", description: "MODEL RAIL EMPORIUM", pending: true };
const lines = [roost, coffee, train];

const entryByNote = async (note: string) =>
	(await db().select().from(t.entries).where(eq(t.entries.note, note))).at(0);
const changes = () => db().select().from(t.reconcileChanges);
const FIRST_RUN = "run-20261203T150000000Z";
const undoAs = (
	as: "gomez" | "morticia",
	requestId: string,
	now = "2026-12-03T16:00:00Z",
	runId = FIRST_RUN,
) => call("/api/reconcile/undo", { as, method: "POST", now, body: { requestId, runId } });
const snapshot = async (now = "2026-12-03T16:00:00Z") => {
	const res = await call("/api/reconcile", { as: "gomez", now });
	expect(res.status).toBe(200);
	// The app adds the people from its own list; this read has none of its own.
	const body: Record<string, unknown> = await res.json();
	return reconcileSnapshotSchema.parse({ ...body, people: [] });
};

describe("a live pull keeps what it wrote, so it can be taken back", () => {
	test("one row per added and per changed entry, with the old values of a change", async () => {
		const key = await loadSettingsKey(TEST_KEY);
		if (!key.ok) throw new Error("test key");
		await saveSealed(db(), await sealText(key.key, ACCESS, SIMPLEFIN_KEY), "gomez", NOW.toISOString());
		await runPull(db(), "live", NOW, { settingsKey: TEST_KEY, send: bank(lines) });

		const rows = await changes();
		const added = rows.filter((r) => r.kind === "added");
		const changed = rows.filter((r) => r.kind === "changed");
		expect(added).toHaveLength(1);
		expect(added[0]?.bankLineId).toBe("t2");
		expect(added[0]?.beforeJson).toBeNull();
		expect(changed).toHaveLength(2);
		const raven = await entryByNote("The Raven's Roost");
		const ravenRow = changed.find((r) => r.entryId === raven?.id);
		// The seed's Raven's Roost is Pending, with a tip's expected final and a roll state: all of it is kept to put back.
		expect(JSON.parse(ravenRow?.beforeJson ?? "null")).toMatchObject({
			status: "pending",
			confirmed: false,
			postedOn: null,
			unlocked: false,
			expectedFinalCents: -3_200,
			roll: { origin: "2026-12-01", vanishedOn: null },
		});
		expect(rows.every((r) => r.undone === null && r.runId === "run-20261203T150000000Z")).toBe(true);
	});

	test("a dry run keeps nothing", async () => {
		const before = (await changes()).length;
		await runPull(db(), "dry-run", new Date("2026-12-03T15:30:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(lines),
		});
		expect((await changes()).length).toBe(before);
	});
});

describe("the Reconcile read says what an undo would do", () => {
	test("ready, with the counts of what the newest run that wrote anything added and changed", async () => {
		const snap = await snapshot();
		expect(snap.undo).toMatchObject({
			kind: "ready",
			run: { runId: "run-20261203T150000000Z", added: 1, changed: 2 },
			revertAdded: 1,
			revertChanged: 2,
			leftEdited: 0,
			leftGone: 0,
		});
		expect(snap.runs.every((r) => r.undoneAt === undefined)).toBe(true);
	});

	test("only an admin may ask, press or read the history", async () => {
		expect((await call("/api/reconcile/undo", { as: "morticia", method: "POST", body: {} })).status).toBe(
			403,
		);
		expect((await call("/api/reconcile/history", { as: "morticia" })).status).toBe(403);
		expect((await call("/api/reconcile/undo", { method: "POST", body: {} })).status).toBe(401);
		expect(
			(await call("/api/reconcile/undo", { as: "gomez", method: "POST", body: { nope: 1 } })).status,
		).toBe(400);
		expect((await changes()).every((r) => r.undone === null)).toBe(true);
	});
});

describe("undoing the run", () => {
	test("takes back what is untouched, and leaves a line a person edited since", async () => {
		// Someone fixes the coffee's note after the run (an edit moves updated_at).
		const edited = await entryByNote("Model Rail Emporium #trains");
		await db()
			.update(t.entries)
			.set({ note: "Model Rail Emporium #trains (fixed)", updatedAt: "2026-12-03T15:45:00.000Z" })
			.where(eq(t.entries.id, edited?.id ?? ""));

		const planned = await snapshot();
		expect(planned.undo).toMatchObject({ kind: "ready", revertAdded: 1, revertChanged: 1, leftEdited: 1 });

		const res = await undoAs("gomez", "undo-request-0001");
		expect(res.status).toBe(200);
		const answer = reconcileUndoResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "done", reverted: 2, leftEdited: 1, leftGone: 0 });
		expect(answer.message).toBe("Undone. 2 lines taken back. 1 line was edited since, so it was left alone.");

		// The added line is archived, not deleted; the changed one is as it was; the edited one is untouched.
		const added = await entryByNote("Crypt Coffee Cart");
		expect(added?.archivedAt).toBe("2026-12-03T16:00:00.000Z");
		const raven = await entryByNote("The Raven's Roost");
		expect(raven).toMatchObject({
			status: "pending",
			confirmed: false,
			postedOn: null,
			amountCents: -2_650,
			expectedFinalCents: -3_200,
			updatedAt: "2026-12-03T16:00:00.000Z",
		});
		// Its roll state is back, too (the pull had dropped it when the bank matched the line).
		const roll = await db()
			.select()
			.from(t.rollState)
			.where(eq(t.rollState.entryId, raven?.id ?? ""));
		expect(roll).toEqual([{ entryId: raven?.id, origin: "2026-12-01", vanishedOn: null }]);
		const train = await entryByNote("Model Rail Emporium #trains (fixed)");
		expect(train).toMatchObject({ status: "pending", updatedAt: "2026-12-03T15:45:00.000Z" });

		const rows = await changes();
		expect(rows.map((r) => [r.kind, r.undone]).sort()).toEqual([
			["added", "reverted"],
			["changed", "edited"],
			["changed", "reverted"],
		]);
		const undos = await db().select().from(t.reconcileUndos);
		expect(undos).toHaveLength(1);
		expect(undos[0]).toMatchObject({
			runId: "run-20261203T150000000Z",
			personId: "gomez",
			reverted: 2,
			leftAlone: 1,
		});
	});

	test("writes an audit line for the undo and one per line it took back, with no content", async () => {
		const audit = await db().select().from(t.auditLog).where(eq(t.auditLog.action, "undo"));
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({
			actorKind: "person",
			actorId: "gomez",
			tableName: "reconcile_runs",
			recordId: "run-20261203T150000000Z",
		});
		expect(JSON.parse(audit[0]?.after ?? "null")).toEqual({
			requestId: "undo-request-0001",
			reverted: 2,
			leftAlone: 1,
		});
		const perEntry = await db().select().from(t.auditLog).where(eq(t.auditLog.action, "reconcile-undo"));
		expect(perEntry).toHaveLength(2);
		expect(perEntry.every((l) => l.tableName === "entries" && l.actorId === "gomez")).toBe(true);
		expect(perEntry.map((l) => l.after).join("")).not.toMatch(/Coffee|Roost|-?\d\.\d\d/);
	});

	test("a repeat of the press gets its first answer and writes nothing more", async () => {
		const lines = (await db().select().from(t.auditLog)).length;
		const again = reconcileUndoResultSchema.parse(await (await undoAs("gomez", "undo-request-0001")).json());
		expect(again).toMatchObject({ kind: "done", reverted: 2, leftEdited: 1 });
		expect((await db().select().from(t.auditLog)).length).toBe(lines);
		expect(await db().select().from(t.reconcileUndos)).toHaveLength(1);
	});

	test("another person's repeat of the request id is a 409, and a Member never gets that far", async () => {
		expect((await undoAs("morticia", "undo-request-0001")).status).toBe(403);
		const clock = {
			now: new Date("2026-12-03T16:05:00Z"),
			today: parseIsoDate("2026-12-03"),
			timeZone: "America/New_York",
			overridden: true,
		};
		await expect(
			undoLastReconcile(
				db(),
				{ id: "morticia", name: "Morticia", role: "admin" },
				clock,
				"undo-request-0001",
				FIRST_RUN,
			),
		).rejects.toMatchObject({ status: 409 });
	});

	test("a new press says the run was already undone, and the page shows it", async () => {
		const res = reconcileUndoResultSchema.parse(await (await undoAs("gomez", "undo-request-0002")).json());
		expect(res).toMatchObject({ kind: "refused", reason: "already" });
		const snap = await snapshot();
		expect(snap.undo).toMatchObject({
			kind: "undone",
			at: "2026-12-03T16:00:00.000Z",
			reverted: 2,
			leftAlone: 1,
		});
		expect(snap.runs.find((r) => r.id === "run-20261203T150000000Z")?.undoneAt).toBe(
			"2026-12-03T16:00:00.000Z",
		);
	});

	test("a row's result and a run's undo can't be rewritten", async () => {
		await expect(
			db().update(t.reconcileChanges).set({ undone: "gone" }).where(eq(t.reconcileChanges.kind, "added")),
		).rejects.toThrow();
		await expect(db().update(t.reconcileUndos).set({ reverted: 9 })).rejects.toThrow();
		await expect(db().delete(t.reconcileChanges)).rejects.toThrow();
	});
});

describe("the next hourly pull does not put the undone line back (MR-251)", () => {
	test("the bank still lists the coffee; no entry is added for it", async () => {
		const before = (await db().select().from(t.entries)).length;
		await runPull(db(), "live", new Date("2026-12-03T21:00:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(lines),
		});
		const entries = await db().select().from(t.entries);
		expect(entries.length).toBe(before);
		expect(entries.filter((e) => e.note === "Crypt Coffee Cart")).toHaveLength(1);
		const run = (
			await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.id, "run-20261203T210000000Z"))
		).at(0);
		expect(run?.added).toBe(0);
	});

	test("a line that was left alone (edited since) is not skipped: it is matched as before", async () => {
		const rows = await changes();
		const edited = rows.find((r) => r.undone === "edited");
		expect(edited?.bankLineId).toBeNull();
	});
});

describe("the history", () => {
	test("lists the undo and the run in words, newest first, with no content", async () => {
		const res = await call("/api/reconcile/history", { as: "gomez", now: "2026-12-03T22:00:00Z" });
		expect(res.status).toBe(200);
		const page = auditHistoryPageSchema.parse(await res.json());
		const run = page.lines.find((l) => l.id === "run-run-20261203T150000000Z");
		expect(run).toMatchObject({ verb: "ran", noun: "reconcile-run", counts: [1, 2], actor: null });
		const undo = page.lines.find((l) => l.verb === "undid");
		expect(undo).toMatchObject({ noun: "reconcile-run", actor: "gomez", counts: [2, 1] });
		const times = page.lines.map((l) => Date.parse(l.at));
		expect(times).toEqual([...times].sort((a, b) => b - a));
		// The per-entry lines of the run and of the undo, and the jobs' slot lines, are not listed.
		expect(page.lines.some((l) => l.noun === "line" && l.actor === null)).toBe(false);
		expect(JSON.stringify(page)).not.toMatch(/Coffee|Roost|Rail|\$|entry-00|bank-/);
	});

	test("filters by area and pages", async () => {
		const only = auditHistoryPageSchema.parse(
			await (
				await call("/api/reconcile/history?area=reconcile", { as: "gomez", now: "2026-12-03T22:00:00Z" })
			).json(),
		);
		expect(only.lines.every((l) => l.area === "reconcile")).toBe(true);
		const rules = auditHistoryPageSchema.parse(
			await (
				await call("/api/reconcile/history?area=rules", { as: "gomez", now: "2026-12-03T22:00:00Z" })
			).json(),
		);
		expect(rules.lines.every((l) => l.area === "rules")).toBe(true);
		const skipped = auditHistoryPageSchema.parse(
			await (
				await call("/api/reconcile/history?skip=1", { as: "gomez", now: "2026-12-03T22:00:00Z" })
			).json(),
		);
		const first = auditHistoryPageSchema.parse(
			await (await call("/api/reconcile/history", { as: "gomez", now: "2026-12-03T22:00:00Z" })).json(),
		);
		expect(skipped.lines.at(0)?.id).toBe(first.lines.at(1)?.id);
		expect((await call("/api/reconcile/history?area=bogus", { as: "gomez" })).status).toBe(400);
		expect((await call("/api/reconcile/history?skip=-1", { as: "gomez" })).status).toBe(400);
	});
});

describe("what is offered after that", () => {
	test("the quiet 21:00 pull re-applied the Raven's Roost change, so that run is the newest that wrote anything", async () => {
		// An undone change to an existing line comes back with the next pull while the bank still shows it (a documented limit),
		// and that pull is itself a run that can be taken back; the undone run is not offered again.
		const snap = await snapshot("2026-12-03T22:00:00Z");
		expect(snap.undo).toMatchObject({
			kind: "ready",
			run: { runId: "run-20261203T210000000Z", added: 0, changed: 1 },
			revertAdded: 0,
			revertChanged: 1,
		});
		expect(
			(
				await db()
					.select()
					.from(t.reconcileChanges)
					.where(and(eq(t.reconcileChanges.undone, "reverted")))
			).length,
		).toBe(2);
	});

	test("it can be undone once too, and then the page says so", async () => {
		const res = reconcileUndoResultSchema.parse(
			await (
				await undoAs("gomez", "undo-request-0003", "2026-12-03T22:10:00Z", "run-20261203T210000000Z")
			).json(),
		);
		expect(res).toMatchObject({ kind: "done", reverted: 1, leftEdited: 0, leftGone: 0 });
		expect((await snapshot("2026-12-03T22:20:00Z")).undo).toMatchObject({
			kind: "undone",
			reverted: 1,
			leftAlone: 0,
		});
	});
});

describe("a press that races a pull or a person's edit writes only what is still true", () => {
	const mkRun = (id: string, at: string, added: number) =>
		db().insert(t.reconcileRuns).values({
			id,
			startedAt: at,
			finishedAt: at,
			mode: "live",
			outcome: "ok",
			windowFrom: "2026-12-01",
			windowTo: "2026-12-04",
			today: "2026-12-04",
			added,
		});
	const mkAdded = async (runId: string, entryId: string, at: string) => {
		await db().insert(t.entries).values({
			id: entryId,
			date: "2026-12-04",
			amountCents: -100,
			status: "posted",
			source: "bank",
			confirmed: true,
			note: "Fixture line",
			owner: "household",
			createdAt: at,
			updatedAt: at,
		});
		await db()
			.insert(t.reconcileChanges)
			.values({ runId, entryId, kind: "added", bankLineId: `b-${entryId}` });
	};
	const press = (runId: string, stamp: string, at: string, requestId: string) =>
		db().batch(undoStatements(db(), { runId, stamp, at, person: "gomez", requestId }));

	test("a newer live run that wrote something makes the older run's batch write nothing", async () => {
		await mkRun("run-race-1", "2026-12-04T10:00:00.000Z", 1);
		await mkAdded("run-race-1", "race-add-1", "2026-12-04T10:00:00.000Z");
		await mkRun("run-race-2", "2026-12-04T11:00:00.000Z", 1);
		await press("run-race-1", "2026-12-04T10:00:00.000Z", "2026-12-04T11:05:00.000Z", "race-request-01");
		expect(
			(await db().select().from(t.entries).where(eq(t.entries.id, "race-add-1"))).at(0)?.archivedAt,
		).toBeNull();
		expect(
			await db().select().from(t.reconcileUndos).where(eq(t.reconcileUndos.runId, "run-race-1")),
		).toEqual([]);
		expect((await changes()).filter((r) => r.runId === "run-race-1").map((r) => r.undone)).toEqual([null]);
	});

	test("an edit between the read and the write is left alone and counted as edited", async () => {
		await mkAdded("run-race-2", "race-add-2", "2026-12-04T11:00:00.000Z");
		await mkAdded("run-race-2", "race-add-3", "2026-12-04T11:00:00.000Z");
		// The page read both as untouched; then a person edits the first.
		await db()
			.update(t.entries)
			.set({ note: "Edited", updatedAt: "2026-12-04T11:01:00.000Z" })
			.where(eq(t.entries.id, "race-add-2"));
		await press("run-race-2", "2026-12-04T11:00:00.000Z", "2026-12-04T11:05:00.000Z", "race-request-02");
		const rows = (await changes()).filter((r) => r.runId === "run-race-2");
		expect(rows.map((r) => [r.entryId, r.undone]).sort()).toEqual([
			["race-add-2", "edited"],
			["race-add-3", "reverted"],
		]);
		expect(
			(await db().select().from(t.entries).where(eq(t.entries.id, "race-add-2"))).at(0)?.archivedAt,
		).toBeNull();
		expect(
			(await db().select().from(t.entries).where(eq(t.entries.id, "race-add-3"))).at(0)?.archivedAt,
		).toBe("2026-12-04T11:05:00.000Z");
		expect(
			(await db().select().from(t.reconcileUndos).where(eq(t.reconcileUndos.runId, "run-race-2"))).at(0),
		).toMatchObject({
			reverted: 1,
			leftAlone: 1,
		});
	});

	test("a second batch for the same run (a double press) writes nothing more", async () => {
		const audit = (await db().select().from(t.auditLog)).length;
		await press(
			"run-race-2",
			"2026-12-04T11:00:00.000Z",
			"2026-12-04T11:06:00.000Z",
			"race-request-03",
		).catch(() => undefined);
		expect((await db().select().from(t.auditLog)).length).toBe(audit);
	});
});
