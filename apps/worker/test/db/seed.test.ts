import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import {
	accounts,
	aliases,
	auditLines,
	cards,
	entryRecords,
	envelopes,
	moves,
	movementRows,
	people,
	pullLog,
	reconcileRuns,
	recurring,
	rollStates,
} from "@home-budget/mocks";
import * as t from "../../src/db/schema.ts";
import { addamsSeedRows, seedAddams } from "../../src/db/seed.ts";
import { count, expectSeeded, failure, testDb } from "./helpers.ts";

const db = testDb();

beforeAll(async () => {
	await seedAddams(db);
});

describe("seeding the Addams household", () => {
	test("loads every table with every row of the mocks", async () => {
		expect(await count("people")).toBe(people.length);
		expect(await count("recurring")).toBe(recurring.length);
		expect(await count("envelopes")).toBe(envelopes.length);
		expect(await count("envelope_moves")).toBe(moves.length);
		expect(await count("entries")).toBe(entryRecords.length);
		expect(await count("entry_parts")).toBe(entryRecords.reduce((n, e) => n + e.parts.length, 0));
		expect(await count("roll_state")).toBe(rollStates.length);
		expect(await count("aliases")).toBe(aliases.length);
		expect(await count("money_movements")).toBe(movementRows.length);
		expect(await count("cards")).toBe(cards.length);
		expect(await count("accounts")).toBe(accounts.length);
		expect(await count("reconcile_runs")).toBe(reconcileRuns.length);
		expect(await count("pull_log")).toBe(pullLog.length);
		expect(await count("job_health")).toBe(1);
		expect(await count("audit_log")).toBe(auditLines.length);
		// Weekly amounts: the three standing envelopes have one amount each; custom ones keep theirs on the envelope.
		expect(await count("envelope_weekly_amounts")).toBe(3);
		expect(await count("settings")).toBeGreaterThanOrEqual(10);
	});

	test("stores each row's values, not just its count", async () => {
		await expectSeeded(db, addamsSeedRows());
	});

	test("keeps the household's time zone and the other settings as effective-dated rows", async () => {
		const zone = await env.DB.prepare(
			"SELECT value, effective_from FROM settings WHERE key = 'time_zone'",
		).first();
		expect(zone).toEqual({ value: "America/New_York", effective_from: "2026-01-01" });
	});

	test("gives the kids no role, the admin and member theirs, and stores an owner of 'household' as-is", async () => {
		const roles = await env.DB.prepare("SELECT id, role FROM people ORDER BY id").all();
		expect(roles.results).toEqual([
			{ id: "gomez", role: "admin" },
			{ id: "morticia", role: "member" },
			{ id: "pugsley", role: null },
			{ id: "wednesday", role: null },
		]);
		const owners = await env.DB.prepare("SELECT DISTINCT owner FROM entries ORDER BY owner").all();
		expect(owners.results.map((r) => r.owner)).toEqual(["gomez", "household", "morticia"]);
	});

	test("seeds a pending entry's expected final, an amount-changed entry and a confirmed Posted one", async () => {
		const rows = await db.select().from(t.entries);
		expect(rows.find((e) => e.id === "entry-003")).toMatchObject({
			status: "pending",
			expectedFinalCents: -3_200,
		});
		expect(rows.find((e) => e.id === "entry-002")).toMatchObject({
			amountCents: -4_200,
			previousAmountCents: -4_000,
			confirmed: true,
		});
		expect(rows.find((e) => e.id === "entry-001")).toMatchObject({
			status: "posted",
			source: "bank",
			confirmed: true,
		});
		// Locks are computed, never stored: there is no lock column anywhere (`unlocked` is only the mark of an admin's unlock, MR-140).
		for (const table of ["entries", "entry_parts"]) {
			const cols = await env.DB.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
			expect(
				cols.results
					.map((c) => c.name)
					.filter((n) => /lock|layout|row_index|position_in_day/i.test(n) && n !== "unlocked"),
			).toEqual([]);
		}
	});

	test("seeds the reconcile history: runs, one pull per account per run, and healthy job health", async () => {
		const pulls = await env.DB.prepare("SELECT run_id, count(*) AS n FROM pull_log GROUP BY run_id").all();
		expect(pulls.results.map((r) => r.n)).toEqual([3, 3, 3]);
		const health = await db.select().from(t.jobHealth);
		expect(health).toEqual([
			expect.objectContaining({
				id: 1,
				needsRelogin: false,
				lastGoodLiveRunAt: "2026-12-03T14:00:08.000Z",
				lastError: null,
			}),
		]);
	});

	test("stores each account's bank balances and a pull line for each account in each run", async () => {
		const checking = await env.DB.prepare(
			"SELECT balance_cents, available_cents, balance_as_of FROM accounts WHERE id = 'account-checking'",
		).first();
		expect(checking).toEqual({
			balance_cents: 482_150,
			available_cents: 479_500,
			balance_as_of: "2026-12-03T14:05:00.000Z",
		});
		const savings = await env.DB.prepare("SELECT balance_cents FROM accounts WHERE role = 'savings'").first();
		expect(savings).toEqual({ balance_cents: 1_250_000 });
		const perRun = await env.DB.prepare(
			"SELECT run_id, count(DISTINCT account_id) AS accounts FROM pull_log GROUP BY run_id",
		).all();
		expect(perRun.results.map((r) => r.accounts)).toEqual([3, 3, 3]);
	});

	test("is one atomic batch: seeding again fails on the first duplicate and changes nothing", async () => {
		const before = await count("entries");
		const message = await failure(() => seedAddams(db));
		expect(message).not.toBe("");
		expect(await count("entries")).toBe(before);
		expect(await count("people")).toBe(people.length);
	});

	test("rows are deterministic", () => {
		expect(addamsSeedRows()).toEqual(addamsSeedRows());
	});
});
