import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import { getTableName } from "drizzle-orm";
import * as t from "../../src/db/schema.ts";
import { seedAddams } from "../../src/db/seed.ts";
import { count, failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();
const TS = "2026-12-04T09:00:00.000Z";

beforeAll(async () => {
	await seedAddams(db);
	// Bob's usage log is empty in the seed (a fresh household has asked nothing): one line for the guard tests.
	await db.insert(t.bobAsks).values(ask({ id: "ask-seed" }));
	// Nobody has dismissed a flag in the seed: one line for the guard tests.
	await db.insert(t.flagDismissals).values(dismissal({ requestId: "flagreq-seed" }));
	// Nobody has asked the admin about a flag in the seed: one ask for the guard tests.
	await db.insert(t.flagAsks).values(ask1({ requestId: "askreq-seed1" }));
	// Nobody has marked a line to look at later in the seed: one mark for the guard tests.
	await db.insert(t.entryFlagMarks).values(mark({ requestId: "markreq-seed" }));
	// Nobody has changed a planned date in the seed: one change for the guard tests.
	await db.insert(t.occurrenceChanges).values(await change({ requestId: "occreq-seed" }));
	// Nothing is planned in the seed: one planned cost for the guard tests.
	await db.insert(t.plannedCosts).values(planned({ id: "planned-seed" }));
	// Nothing is closed for a week in the seed: one closure for the guard tests.
	await db.insert(t.envelopeClosures).values(closure({ weekStart: "2026-12-01" }));
});

const planned = (
	over: Partial<typeof t.plannedCosts.$inferInsert> = {},
): typeof t.plannedCosts.$inferInsert => ({
	id: `planned-${crypto.randomUUID().slice(0, 12)}`,
	name: "Gargoyle repair",
	amountCents: 25_000,
	kind: "need",
	plannedOn: "2026-12-20",
	event: null,
	addedBy: "morticia",
	createdAt: TS,
	archivedAt: null,
	...over,
});

const ask1 = (over: Partial<typeof t.flagAsks.$inferInsert> = {}): typeof t.flagAsks.$inferInsert => ({
	requestId: `askreq-${crypto.randomUUID().slice(0, 12)}`,
	flagId: `flag-price-up-${crypto.randomUUID().slice(0, 11)}`,
	askedBy: "morticia",
	at: TS,
	...over,
});

const dismissal = (
	over: Partial<typeof t.flagDismissals.$inferInsert> = {},
): typeof t.flagDismissals.$inferInsert => ({
	requestId: `flagreq-${crypto.randomUUID().slice(0, 12)}`,
	flagId: "flag-big-charge-0123456789a",
	kind: "dismissed",
	personId: "gomez",
	at: TS,
	...over,
});

/** A change of one planned date of the seed's first recurring item (its id is made when the household is seeded). */
const change = async (
	over: Partial<typeof t.occurrenceChanges.$inferInsert> = {},
): Promise<typeof t.occurrenceChanges.$inferInsert> => {
	const item = await db.select({ id: t.recurring.id }).from(t.recurring).limit(1).get();
	if (item === undefined) throw new Error("The seed has no recurring item.");
	return {
		requestId: `occreq-${crypto.randomUUID().slice(0, 12)}`,
		recurringId: item.id,
		occurrenceDate: "2026-12-20",
		action: "skip",
		changedBy: "gomez",
		changedAt: TS,
		...over,
	};
};

const mark = (
	over: Partial<typeof t.entryFlagMarks.$inferInsert> = {},
): typeof t.entryFlagMarks.$inferInsert => ({
	requestId: `markreq-${crypto.randomUUID().slice(0, 12)}`,
	entryId: "entry-002",
	marked: true,
	markedBy: "gomez",
	requestedAt: TS,
	...over,
});

const closure = (
	over: Partial<typeof t.envelopeClosures.$inferInsert> = {},
): typeof t.envelopeClosures.$inferInsert => ({
	envelopeId: "shopping",
	weekStart: "2026-12-08",
	closedBy: "gomez",
	closedAt: TS,
	reopenedAt: null,
	...over,
});

const ask = (over: Partial<typeof t.bobAsks.$inferInsert> = {}): typeof t.bobAsks.$inferInsert => ({
	id: `ask-${crypto.randomUUID()}`,
	askedOn: "2026-12-04",
	askedAt: TS,
	personId: "gomez",
	channel: "app",
	kind: "ask",
	neurons: 120,
	modelCalls: 2,
	...over,
});

let next = 0;
const id = (prefix: string): string => `${prefix}-test-${String(++next)}`;

const entry = (over: Partial<typeof t.entries.$inferInsert> = {}): typeof t.entries.$inferInsert => ({
	id: id("entry"),
	date: "2026-12-10",
	amountCents: -1_000,
	status: "charged",
	source: "typed",
	owner: "gomez",
	createdAt: TS,
	updatedAt: TS,
	...over,
});

const insertEntry = (over?: Partial<typeof t.entries.$inferInsert>) =>
	db.insert(t.entries).values(entry(over));

describe("entries", () => {
	test("accept a valid entry and keep a split's parts in order", async () => {
		const row = entry({ amountCents: -3_000 });
		await db.insert(t.entries).values(row);
		await db.insert(t.entryParts).values([
			{ entryId: row.id, position: 0, envelopeId: "shopping", cents: 1_000 },
			{ entryId: row.id, position: 1, envelopeId: "groceries", cents: 2_000 },
		]);
		const parts = await db
			.select()
			.from(t.entryParts)
			.where(eq(t.entryParts.entryId, row.id))
			.orderBy(t.entryParts.position);
		expect(parts.map((p) => p.envelopeId)).toEqual(["shopping", "groceries"]);
	});

	test("refuse a status or source that isn't one of the fixed choices", async () => {
		// @ts-expect-error a value the types don't allow: the database must refuse it too
		expect(await failure(() => insertEntry({ status: "cleared" }))).toMatch(/CHECK|constraint/i);
		// @ts-expect-error a value the types don't allow: the database must refuse it too
		expect(await failure(() => insertEntry({ source: "manual" }))).toMatch(/CHECK|constraint/i);
		// @ts-expect-error a value the types don't allow: the database must refuse it too
		expect(await failure(() => insertEntry({ movementKind: "bank fee" }))).toMatch(/CHECK|constraint/i);
	});

	test("accept every fixed status and source", async () => {
		for (const status of ["planned", "charged", "pending", "posted"] as const) {
			for (const source of ["typed", "bank"] as const) await insertEntry({ status, source });
		}
	});

	test("refuse fractions of a cent in any money column", async () => {
		expect(await failure(() => insertEntry({ amountCents: 12.5 }))).toMatch(/CHECK|constraint/i);
		expect(await failure(() => insertEntry({ status: "posted", previousAmountCents: -999.5 }))).toMatch(
			/CHECK|constraint/i,
		);
		expect(await failure(() => insertEntry({ status: "pending", expectedFinalCents: -1_000.25 }))).toMatch(
			/CHECK|constraint/i,
		);
		const part = entry();
		await db.insert(t.entries).values(part);
		expect(
			await failure(() =>
				db
					.insert(t.entryParts)
					.values({ entryId: part.id, position: 0, envelopeId: "groceries", cents: 0.5 }),
			),
		).toMatch(/CHECK|constraint/i);
		expect(
			await failure(() => sqlRun("UPDATE accounts SET balance_cents = 10.5 WHERE id = 'account-checking'")),
		).toMatch(/CHECK|constraint/i);
		expect(
			await failure(() =>
				sqlRun("UPDATE accounts SET balance_cents = 'one hundred' WHERE id = 'account-checking'"),
			),
		).toMatch(/CHECK|constraint/i);
	});

	test("refuse dates that aren't real 'YYYY-MM-DD' days", async () => {
		for (const date of ["2026-02-30", "2026-13-01", "12/04/2026", "2026-1-4", "2026-12-04T00:00:00Z", ""]) {
			expect(await failure(() => insertEntry({ date })), date).toMatch(/CHECK|constraint/i);
		}
		expect(await failure(() => insertEntry({ scheduledDate: "2027-13-01" }))).toMatch(/CHECK|constraint/i);
	});

	test("keep the bank's posted day only as a real 'YYYY-MM-DD' day, or none", async () => {
		for (const postedOn of ["2026-02-30", "12/04/2026", "2026-12-04T00:00:00Z", ""]) {
			expect(await failure(() => insertEntry({ postedOn })), postedOn).toMatch(/CHECK|constraint/i);
		}
		const row = entry({ status: "posted", source: "bank", confirmed: true, postedOn: "2026-12-07" });
		await db.insert(t.entries).values(row);
		const stored = await db.select().from(t.entries).where(eq(t.entries.id, row.id));
		expect(stored.map((r) => r.postedOn)).toEqual(["2026-12-07"]);
		// A later bad write is refused too, and nothing changes.
		expect(
			await failure(() => sqlRun(`UPDATE entries SET posted_on = '2026-02-30' WHERE id = '${row.id}'`)),
		).toMatch(/CHECK|constraint/i);
	});

	test("an admin's unlock (MR-140) is only ever on a Posted entry that is not confirmed", async () => {
		await insertEntry({ status: "posted", confirmed: false, unlocked: true });
		for (const status of ["planned", "charged", "pending"] as const) {
			expect(await failure(() => insertEntry({ status, unlocked: true })), status).toMatch(
				/CHECK|constraint/i,
			);
		}
		expect(await failure(() => insertEntry({ status: "posted", confirmed: true, unlocked: true }))).toMatch(
			/CHECK|constraint/i,
		);
		// @ts-expect-error a value the types don't allow: the database must refuse it too
		expect(await failure(() => insertEntry({ unlocked: 2 }))).toMatch(/CHECK|constraint/i);
		// A line can't be moved off Posted, or confirmed, while it is marked.
		const row = entry({ status: "posted", confirmed: false, unlocked: true });
		await db.insert(t.entries).values(row);
		expect(
			await failure(() => db.update(t.entries).set({ status: "charged" }).where(eq(t.entries.id, row.id))),
		).toMatch(/CHECK|constraint/i);
		expect(
			await failure(() => db.update(t.entries).set({ confirmed: true }).where(eq(t.entries.id, row.id))),
		).toMatch(/CHECK|constraint/i);
		await db.update(t.entries).set({ confirmed: true, unlocked: false }).where(eq(t.entries.id, row.id));
	});

	test("a line's place among its day's lines (MR-155) is a small whole number or none", async () => {
		await insertEntry({ sortOrder: 0 });
		await insertEntry({ sortOrder: 999 });
		await insertEntry({ sortOrder: null });
		for (const sortOrder of [-1, 1000, 1.5]) {
			expect(await failure(() => insertEntry({ sortOrder })), String(sortOrder)).toMatch(/CHECK|constraint/i);
		}
	});

	test("a fund's check back is money out only, marked 1 or not at all", async () => {
		for (const fundReturn of [0, 2, -1]) {
			expect(await failure(() => insertEntry({ amountCents: -500, fundReturn })), String(fundReturn)).toMatch(
				/CHECK|constraint/i,
			);
		}
		// Money in can't be a check back, and neither can a zero amount.
		expect(await failure(() => insertEntry({ amountCents: 500, fundReturn: 1 }))).toMatch(
			/CHECK|constraint/i,
		);
		expect(await failure(() => insertEntry({ amountCents: 0, fundReturn: 1 }))).toMatch(/CHECK|constraint/i);
		const row = entry({ amountCents: -500, fundReturn: 1 });
		await db.insert(t.entries).values(row);
		expect(
			(await db.select().from(t.entries).where(eq(t.entries.id, row.id))).map((r) => r.fundReturn),
		).toEqual([1]);
		expect(
			await failure(() => sqlRun(`UPDATE entries SET amount_cents = 500 WHERE id = '${row.id}'`)),
		).toMatch(/CHECK|constraint/i);
	});

	test("refuse timestamps that aren't ISO UTC, in each timestamp column", async () => {
		for (const stamp of [
			"2026-12-04 09:00:00",
			"2026-12-04T09:00:00",
			"2026-12-04X09:00:00.000Z",
			"2026-12-04T09:00:00.0000",
			"2026-12-04T25:00:00.000Z",
			"2026-13-04T09:00:00.000Z",
			"yesterday",
		]) {
			expect(await failure(() => insertEntry({ createdAt: stamp })), stamp).toMatch(/CHECK|constraint/i);
			expect(await failure(() => insertEntry({ updatedAt: stamp })), stamp).toMatch(/CHECK|constraint/i);
			expect(await failure(() => insertEntry({ archivedAt: stamp })), stamp).toMatch(/CHECK|constraint/i);
		}
		await insertEntry({ createdAt: "2026-12-04T09:00:00Z", updatedAt: "2026-12-04T09:00:00.123Z" });
	});

	test("confirm only Posted entries, set expected final only on Pending ones, and mark Amount changed only after a bank amount", async () => {
		expect(await failure(() => insertEntry({ status: "charged", confirmed: true }))).toMatch(
			/CHECK|constraint/i,
		);
		await insertEntry({ status: "posted", confirmed: true });
		expect(await failure(() => insertEntry({ status: "posted", expectedFinalCents: -1_200 }))).toMatch(
			/CHECK|constraint/i,
		);
		await insertEntry({ status: "pending", expectedFinalCents: -1_200 });
		expect(await failure(() => insertEntry({ status: "planned", previousAmountCents: -900 }))).toMatch(
			/CHECK|constraint/i,
		);
		expect(await failure(() => insertEntry({ status: "posted", previousAmountCents: -1_000 }))).toMatch(
			/CHECK|constraint/i,
		);
		await insertEntry({ status: "posted", previousAmountCents: -900 });
	});

	test("point only at real people, recurring items and envelopes", async () => {
		expect(await failure(() => insertEntry({ createdBy: "nobody" }))).toMatch(/FOREIGN KEY|constraint/i);
		expect(await failure(() => insertEntry({ recurringId: "recurring-999" }))).toMatch(
			/FOREIGN KEY|constraint/i,
		);
		const row = entry();
		await db.insert(t.entries).values(row);
		expect(
			await failure(() =>
				db.insert(t.entryParts).values({ entryId: row.id, position: 0, envelopeId: "nope", cents: 100 }),
			),
		).toMatch(/FOREIGN KEY|constraint/i);
	});

	test("keep one part per envelope, with positive cents", async () => {
		const row = entry();
		await db.insert(t.entries).values(row);
		await db
			.insert(t.entryParts)
			.values({ entryId: row.id, position: 0, envelopeId: "groceries", cents: 100 });
		expect(
			await failure(() =>
				db.insert(t.entryParts).values({ entryId: row.id, position: 1, envelopeId: "groceries", cents: 100 }),
			),
		).toMatch(/UNIQUE|constraint/i);
		expect(
			await failure(() =>
				db.insert(t.entryParts).values({ entryId: row.id, position: 2, envelopeId: "shopping", cents: 0 }),
			),
		).toMatch(/CHECK|constraint/i);
	});

	test("are archived, not deleted: archived_at can be set, a DELETE is refused", async () => {
		const row = entry({ status: "posted" });
		await db.insert(t.entries).values(row);
		await db.update(t.entries).set({ archivedAt: TS }).where(eq(t.entries.id, row.id));
		expect((await db.select().from(t.entries).where(eq(t.entries.id, row.id)))[0]?.archivedAt).toBe(TS);
		expect(await failure(() => db.delete(t.entries).where(eq(t.entries.id, row.id)))).toMatch(
			/archived, never deleted/,
		);
		expect(await failure(() => sqlRun("DELETE FROM entries"))).toMatch(/archived, never deleted/);
	});

	test("the one delete: a Planned, Charged or Pending entry the bank has not confirmed (the Lynx Ledger's Remove)", async () => {
		const planned = entry({ status: "planned" });
		const charged = entry({ status: "charged" });
		const pending = entry({ status: "pending" });
		const posted = entry({ status: "posted", confirmed: true });
		const unconfirmedPosted = entry({ status: "posted" });
		await db.insert(t.entries).values([planned, charged, pending, posted, unconfirmedPosted]);
		await db.delete(t.entries).where(eq(t.entries.id, planned.id));
		await db.delete(t.entries).where(eq(t.entries.id, charged.id));
		await db.delete(t.entries).where(eq(t.entries.id, pending.id));
		for (const row of [posted, unconfirmedPosted]) {
			expect(await failure(() => db.delete(t.entries).where(eq(t.entries.id, row.id)))).toMatch(
				/archived, never deleted/,
			);
		}
		const left = await db.select({ id: t.entries.id }).from(t.entries);
		expect(left.map((r) => r.id)).toEqual(expect.arrayContaining([posted.id, unconfirmedPosted.id]));
		expect(left.map((r) => r.id)).not.toContain(planned.id);
		expect(left.map((r) => r.id)).not.toContain(charged.id);
	});
});

describe("no delete path", () => {
	const protectedTables = [
		"people",
		"settings",
		"recurring",
		"envelopes",
		"envelope_weekly_amounts",
		"envelope_closures",
		"envelope_moves",
		"entries",
		"aliases",
		"money_movements",
		"cards",
		"tags",
		"accounts",
		"reconcile_runs",
		"pull_log",
		"job_health",
		"audit_log",
		"bob_asks",
		"flag_dismissals",
		"flag_asks",
		"entry_flag_marks",
		"occurrence_changes",
		"debts",
		"tax_years",
		"tax_items",
		"planned_costs",
		"christmas_buyers",
		"retirement_profiles",
		"retirement_accounts",
		"retirement_balances",
		"retirement_estimates",
		"retirement_assumptions",
		"retirement_pay",
	];

	test.each(protectedTables)("%s refuses DELETE", async (table) => {
		const before = await count(table);
		expect(before).toBeGreaterThan(0);
		expect(await failure(() => sqlRun(`DELETE FROM "${table}"`))).toMatch(/archived, never deleted/);
		expect(await count(table)).toBe(before);
	});

	test("the seed covers every table that has the guard", () => {
		// Seven working tables carry no guard (bank_links, bank_accounts, debt_bank_watch and debt_bank_lines too); debt_plans starts empty (its guard test is debt-plans-constraints.test.ts); fund_corrections, plan_deposits, bob_proposals, reconcile_changes and reconcile_undos have no
		// seeded row, so each has its own guard test (fund_corrections below, plan_deposits in plans.test.ts, bob_proposals in
		// bob/proposals.test.ts, reconcile_changes and reconcile_undos in pull/undo.test.ts); sale_events, reminders and receipts start empty (api/sale-events.test.ts, db/reminders-constraints.test.ts, api/receipts.test.ts); the christmas tables start empty (db/christmas-constraints.test.ts), except christmas_buyers, which its migration seeds; so do the college tables (db/college-constraints.test.ts) and the deposit tables (db/deposits-constraints.test.ts) and balance_history (db/balance-history-constraints.test.ts).
		expect(protectedTables).toHaveLength(t.TABLES.length - 27);
		expect(t.TABLES.map((x) => getTableName(x))).toEqual(expect.arrayContaining(protectedTables));
	});

	test("a planned cost holds only what the rules allow, and is archived once, never deleted", async () => {
		const bad: Partial<typeof t.plannedCosts.$inferInsert>[] = [
			{ name: "   " },
			{ amountCents: 0 },
			{ amountCents: -5 },
			{ amountCents: 100_000_001 },
			{ amountCents: 10.5 },
			{ plannedOn: "2026-02-30" },
			{ plannedOn: null, event: null },
			{ event: "" },
			{ event: "x".repeat(121) },
			{ addedBy: "nobody" },
			{ createdAt: "yesterday" },
		];
		for (const over of bad) {
			expect(
				await failure(() => db.insert(t.plannedCosts).values(planned(over))),
				JSON.stringify(over),
			).toMatch(/constraint|FOREIGN KEY/i);
		}
		expect(
			await failure(() =>
				sqlRun(
					`INSERT INTO planned_costs (id, name, amount_cents, kind, planned_on, added_by, created_at) VALUES ('planned-k', 'x', 100, 'maybe', '2026-12-20', 'gomez', '${TS}')`,
				),
			),
		).toMatch(/constraint/i);
		// An event alone, a day alone and both are fine.
		await db.insert(t.plannedCosts).values(planned({ plannedOn: null, event: "Spring sale" }));
		await db.insert(t.plannedCosts).values(planned({ event: "Spring sale" }));
		expect(await failure(() => db.insert(t.plannedCosts).values(planned({ id: "planned-seed" })))).toMatch(
			/never replaced|constraint/i,
		);
		expect(
			await failure(() => sqlRun(`UPDATE planned_costs SET added_by = 'gomez' WHERE id = 'planned-seed'`)),
		).toMatch(/never change/);
		await sqlRun(`UPDATE planned_costs SET amount_cents = 30000 WHERE id = 'planned-seed'`);
		await sqlRun(`UPDATE planned_costs SET archived_at = '${TS}' WHERE id = 'planned-seed'`);
		expect(
			await failure(() => sqlRun(`UPDATE planned_costs SET archived_at = NULL WHERE id = 'planned-seed'`)),
		).toMatch(/stays removed/);
	});

	test("a fund's correction can be undone (marked) but never deleted, replaced or renumbered", async () => {
		await sqlRun(
			`INSERT INTO fund_corrections (id, envelope_id, day, cents, note, created_by, created_at)
			 SELECT 'fcor-guard', id, '2026-12-01', 500, '', 'gomez', '2026-12-01T12:00:00Z' FROM envelopes WHERE kind = 'fund' LIMIT 1`,
		);
		expect(await failure(() => sqlRun(`DELETE FROM fund_corrections`))).toMatch(/archived, never deleted/);
		expect(
			await failure(() =>
				sqlRun(
					`INSERT OR REPLACE INTO fund_corrections (id, envelope_id, day, cents, note, created_by, created_at)
					 SELECT 'fcor-guard', envelope_id, day, 900, note, created_by, created_at FROM fund_corrections`,
				),
			),
		).toMatch(/constraint|never|replace/i);
		expect(await failure(() => sqlRun(`UPDATE fund_corrections SET id = 'other'`))).toMatch(
			/id|never|constraint/i,
		);
		await sqlRun(`UPDATE fund_corrections SET undone_at = '2026-12-02T12:00:00Z', undone_by = 'gomez'`);
		expect(await count("fund_corrections")).toBe(1);
	});

	test("the audit log and the pull log are append-only", async () => {
		expect(await failure(() => sqlRun("UPDATE audit_log SET action = 'x'"))).toMatch(/append-only/);
		expect(await failure(() => sqlRun("UPDATE pull_log SET ok = 0"))).toMatch(/append-only/);
		expect(await failure(() => sqlRun("UPDATE bob_asks SET neurons = 0"))).toMatch(/append-only/);
		expect(await failure(() => sqlRun("UPDATE flag_dismissals SET kind = 'undone'"))).toMatch(/append-only/);
		expect(await failure(() => sqlRun("UPDATE flag_asks SET flag_id = 'x'"))).toMatch(/append-only/);
		expect(await failure(() => sqlRun("UPDATE entry_flag_marks SET marked = 0"))).toMatch(/append-only/);
		expect(await failure(() => sqlRun("UPDATE occurrence_changes SET action = 'restore'"))).toMatch(
			/append-only/,
		);
	});

	test("an entry's parts and roll state are working data and can be replaced", async () => {
		await sqlRun("DELETE FROM entry_parts WHERE entry_id = 'entry-002'");
		await sqlRun("DELETE FROM roll_state WHERE entry_id = 'entry-003'");
		expect(await count("roll_state")).toBe(0);
	});
});

describe("settings", () => {
	test("keep a key's history: a new row from a later date, never the same key and date twice", async () => {
		await sqlRun(
			"INSERT INTO settings (key, effective_from, value, label) VALUES ('cushion', '2027-01-01', '60000', 'Cushion')",
		);
		expect(
			await failure(() =>
				sqlRun(
					"INSERT INTO settings (key, effective_from, value, label) VALUES ('cushion', '2027-01-01', '1', 'x')",
				),
			),
		).toMatch(/UNIQUE|constraint/i);
		expect(
			await failure(() =>
				sqlRun(
					"INSERT INTO settings (key, effective_from, value, label) VALUES ('cushion', 'next year', '1', 'x')",
				),
			),
		).toMatch(/CHECK|constraint/i);
	});
});

describe("people", () => {
	test("have a role of admin or member, or none", async () => {
		const refused = await failure(() =>
			db
				.insert(t.people)
				// @ts-expect-error a value the types don't allow: the database must refuse it too
				.values({ id: "x1", name: "X", role: "owner", tag: "x1", createdAt: TS }),
		);
		expect(refused).toMatch(/CHECK|constraint/i);
		await db.insert(t.people).values({ id: "x2", name: "X", tag: "x2", createdAt: TS });
	});

	test("have unique tags and unique login identities", async () => {
		expect(
			await failure(() => db.insert(t.people).values({ id: "x3", name: "X", tag: "gomez", createdAt: TS })),
		).toMatch(/UNIQUE|constraint/i);
		await db
			.insert(t.people)
			.values({ id: "x4", name: "X", tag: "x4", accessSubject: "subject-1", createdAt: TS });
		expect(
			await failure(() =>
				db
					.insert(t.people)
					.values({ id: "x5", name: "X", tag: "x5", accessSubject: "subject-1", createdAt: TS }),
			),
		).toMatch(/UNIQUE|constraint/i);
	});
});

describe("recurring items", () => {
	const item = (over: Partial<typeof t.recurring.$inferInsert>): typeof t.recurring.$inferInsert => ({
		id: id("recurring"),
		name: "Test bill",
		amountCents: -500,
		kind: "fixed",
		unit: "month",
		every: 1,
		dayOfMonth: 5,
		startDate: "2026-01-01",
		shift: "none",
		createdAt: TS,
		...over,
	});

	test("take a weekday for week schedules and a day of the month (or the last day) for month schedules", async () => {
		await db.insert(t.recurring).values(item({}));
		await db.insert(t.recurring).values(item({ dayOfMonth: null, lastDay: true }));
		await db.insert(t.recurring).values(item({ unit: "week", weekday: 6, dayOfMonth: null }));
		const bad = [
			item({ unit: "week", weekday: null, dayOfMonth: null }),
			item({ unit: "week", weekday: 7, dayOfMonth: null }),
			item({ unit: "week", weekday: 2 }),
			item({ dayOfMonth: 32 }),
			item({ dayOfMonth: 5, lastDay: true }),
			item({ dayOfMonth: null }),
			item({ weekday: 3 }),
		];
		for (const row of bad)
			expect(await failure(() => db.insert(t.recurring).values(row)), JSON.stringify(row)).toMatch(
				/CHECK|constraint/i,
			);
	});

	test("refuse every of 0, an end before the start, and kinds that aren't fixed (no stored envelope placeholders)", async () => {
		expect(await failure(() => db.insert(t.recurring).values(item({ every: 0 })))).toMatch(
			/CHECK|constraint/i,
		);
		expect(await failure(() => db.insert(t.recurring).values(item({ endDate: "2025-12-31" })))).toMatch(
			/CHECK|constraint/i,
		);
		// @ts-expect-error a value the types don't allow: the database must refuse it too
		expect(await failure(() => db.insert(t.recurring).values(item({ kind: "envelope" })))).toMatch(
			/CHECK|constraint/i,
		);
		// @ts-expect-error a value the types don't allow: the database must refuse it too
		expect(await failure(() => db.insert(t.recurring).values(item({ paycheck: "bonus" })))).toMatch(
			/CHECK|constraint/i,
		);
		expect(await failure(() => db.insert(t.recurring).values(item({ amountCents: -5.5 })))).toMatch(
			/CHECK|constraint/i,
		);
	});
});

describe("envelopes", () => {
	const env = (over: Partial<typeof t.envelopes.$inferInsert>): typeof t.envelopes.$inferInsert => ({
		id: id("envelope"),
		name: "Test",
		tag: id("tag"),
		kind: "budget",
		cadence: "weekly",
		createdBy: "gomez",
		createdAt: TS,
		...over,
	});

	test("are weekly (no dates or amount) or custom (a date range and an amount)", async () => {
		await db.insert(t.envelopes).values(env({}));
		await db
			.insert(t.envelopes)
			.values(
				env({ cadence: "custom", customStart: "2027-02-01", customEnd: "2027-02-14", customCents: 5_000 }),
			);
		const bad = [
			env({ customCents: 100 }),
			env({ cadence: "custom" }),
			env({ cadence: "custom", customStart: "2027-02-14", customEnd: "2027-02-01", customCents: 100 }),
			env({ cadence: "custom", customStart: "2027-02-01", customEnd: "2027-02-14", customCents: 10.5 }),
			// @ts-expect-error a value the types don't allow: the database must refuse it too
			env({ cadence: "monthly" }),
			// @ts-expect-error a value the types don't allow: the database must refuse it too
			env({ kind: "gift" }),
		];
		for (const row of bad)
			expect(await failure(() => db.insert(t.envelopes).values(row)), JSON.stringify(row)).toMatch(
				/CHECK|constraint/i,
			);
	});

	test("keep the standing envelopes standing: built-in ones can't be closed or archived", async () => {
		expect(
			await failure(() => sqlRun("UPDATE envelopes SET closed_on = '2026-12-05' WHERE id = 'groceries'")),
		).toMatch(/CHECK|constraint/i);
		expect(
			await failure(() => sqlRun(`UPDATE envelopes SET archived_at = '${TS}' WHERE id = 'groceries'`)),
		).toMatch(/CHECK|constraint/i);
	});

	test("have unique tags and effective-dated weekly amounts", async () => {
		expect(await failure(() => db.insert(t.envelopes).values(env({ tag: "groceries" })))).toMatch(
			/UNIQUE|constraint/i,
		);
		await db
			.insert(t.envelopeWeeklyAmounts)
			.values({ envelopeId: "groceries", effectiveFrom: "2027-03-02", cents: 24_000 });
		expect(
			await failure(() =>
				db
					.insert(t.envelopeWeeklyAmounts)
					.values({ envelopeId: "groceries", effectiveFrom: "2027-03-02", cents: 1 }),
			),
		).toMatch(/UNIQUE|constraint/i);
		expect(
			await failure(() =>
				db
					.insert(t.envelopeWeeklyAmounts)
					.values({ envelopeId: "groceries", effectiveFrom: "2027-03-09", cents: -1 }),
			),
		).toMatch(/CHECK|constraint/i);
	});

	test("move money between two different envelopes, in positive whole cents", async () => {
		const move = (
			over: Partial<typeof t.envelopeMoves.$inferInsert>,
		): typeof t.envelopeMoves.$inferInsert => ({
			id: id("move"),
			periodStart: "2026-12-01",
			fromEnvelopeId: "shopping",
			toEnvelopeId: "groceries",
			cents: 500,
			byPersonId: "gomez",
			madeOn: "2026-12-03",
			createdAt: TS,
			...over,
		});
		await db.insert(t.envelopeMoves).values(move({}));
		for (const bad of [
			move({ toEnvelopeId: "shopping" }),
			move({ cents: 0 }),
			move({ cents: 5.5 }),
			move({ byPersonId: "nobody" }),
		]) {
			expect(await failure(() => db.insert(t.envelopeMoves).values(bad))).toMatch(
				/CHECK|FOREIGN KEY|constraint/i,
			);
		}
	});
});

describe("the matching tables", () => {
	test("movements need a side, only fixed kinds, and a person only for an allowance", async () => {
		const row = (
			over: Partial<typeof t.moneyMovements.$inferInsert>,
		): typeof t.moneyMovements.$inferInsert => ({
			id: id("movement"),
			match: "test words",
			moneyIn: "savings in",
			createdAt: TS,
			...over,
		});
		await db.insert(t.moneyMovements).values(row({}));
		await db
			.insert(t.moneyMovements)
			.values(row({ moneyIn: null, moneyOut: "allowance", personId: "wednesday" }));
		for (const bad of [
			row({ moneyIn: null }),
			// @ts-expect-error a value the types don't allow: the database must refuse it too
			row({ moneyIn: "bank fee" }),
			row({ personId: "wednesday" }),
			row({ moneyIn: null, moneyOut: "allowance", personId: "nobody" }),
		]) {
			expect(await failure(() => db.insert(t.moneyMovements).values(bad)), JSON.stringify(bad)).toMatch(
				/CHECK|FOREIGN KEY|constraint/i,
			);
		}
	});

	test("cards take four digits as text (a leading zero stays) and dates in order", async () => {
		const card = (over: Partial<typeof t.cards.$inferInsert>): typeof t.cards.$inferInsert => ({
			id: id("card"),
			last4: "0042",
			owner: "gomez",
			createdAt: TS,
			...over,
		});
		await db.insert(t.cards).values(card({}));
		expect((await db.select().from(t.cards).where(eq(t.cards.last4, "0042")))[0]?.last4).toBe("0042");
		for (const bad of [
			card({ last4: "123" }),
			card({ last4: "12345" }),
			card({ last4: "12a4" }),
			card({ fromDate: "2026-06-01", toDate: "2026-05-31" }),
			card({ owner: "nobody" }),
		]) {
			expect(await failure(() => db.insert(t.cards).values(bad)), JSON.stringify(bad)).toMatch(
				/CHECK|FOREIGN KEY|constraint/i,
			);
		}
	});

	test("accounts use each role and each last 4 once while in use; archiving frees them", async () => {
		const account = (over: Partial<typeof t.accounts.$inferInsert>): typeof t.accounts.$inferInsert => ({
			id: id("account"),
			role: "savings",
			last4: "5555",
			bankAccountId: "acct-x",
			createdAt: TS,
			...over,
		});
		expect(await failure(() => db.insert(t.accounts).values(account({})))).toMatch(/UNIQUE|constraint/i);
		expect(
			await failure(() => db.insert(t.accounts).values(account({ role: "checking", last4: "7702" }))),
		).toMatch(/UNIQUE|constraint/i);
		expect(await failure(() => db.insert(t.accounts).values(account({ words: "not json" })))).toMatch(
			/CHECK|constraint/i,
		);
		expect(await failure(() => db.insert(t.accounts).values(account({ words: '{"a":1}' })))).toMatch(
			/CHECK|constraint/i,
		);
		// @ts-expect-error a value the types don't allow: the database must refuse it too
		expect(await failure(() => db.insert(t.accounts).values(account({ role: "joint" })))).toMatch(
			/CHECK|constraint/i,
		);
		await db.update(t.accounts).set({ archivedAt: TS }).where(eq(t.accounts.id, "account-savings"));
		await db.insert(t.accounts).values(account({}));
	});
});

describe("reconcile history", () => {
	const run = (over: Partial<typeof t.reconcileRuns.$inferInsert>): typeof t.reconcileRuns.$inferInsert => ({
		id: id("run"),
		startedAt: TS,
		mode: "live",
		outcome: "ok",
		windowFrom: "2026-11-20",
		windowTo: "2026-12-04",
		today: "2026-12-04",
		...over,
	});

	test("record a run's mode and outcome from the fixed lists, with counts that can't be negative", async () => {
		await db.insert(t.reconcileRuns).values(run({ added: 2 }));
		await db
			.insert(t.reconcileRuns)
			.values(run({ mode: "dry-run", outcome: "needs-relogin", error: "bank login expired" }));
		for (const bad of [
			// @ts-expect-error a value the types don't allow: the database must refuse it too
			run({ mode: "off" }),
			// @ts-expect-error a value the types don't allow: the database must refuse it too
			run({ outcome: "fine" }),
			run({ matched: -1 }),
			run({ balanceDiffCents: 1.5 }),
		]) {
			expect(await failure(() => db.insert(t.reconcileRuns).values(bad)), JSON.stringify(bad)).toMatch(
				/CHECK|constraint/i,
			);
		}
	});

	test("never claim writes from a dry run", async () => {
		expect(
			await failure(() => db.insert(t.reconcileRuns).values(run({ mode: "dry-run", added: 1 }))),
		).toMatch(/CHECK|constraint/i);
		expect(
			await failure(() => db.insert(t.reconcileRuns).values(run({ mode: "dry-run", updated: 1 }))),
		).toMatch(/CHECK|constraint/i);
	});

	test("log pulls against a real run and account", async () => {
		const pull = (over: Partial<typeof t.pullLog.$inferInsert>): typeof t.pullLog.$inferInsert => ({
			id: id("pull"),
			runId: "run-001",
			accountId: "account-checking",
			pulledAt: TS,
			ok: true,
			...over,
		});
		await db.insert(t.pullLog).values(pull({}));
		for (const bad of [
			pull({ runId: "nope" }),
			pull({ accountId: "nope" }),
			pull({ itemCount: -1 }),
			pull({ bankUpdatedOn: "yesterday" }),
		]) {
			expect(await failure(() => db.insert(t.pullLog).values(bad)), JSON.stringify(bad)).toMatch(
				/CHECK|FOREIGN KEY|constraint/i,
			);
		}
	});

	test("keep job health to one row", async () => {
		expect(await failure(() => db.insert(t.jobHealth).values({ id: 2, updatedAt: TS }))).toMatch(
			/CHECK|constraint/i,
		);
		expect(await failure(() => db.insert(t.jobHealth).values({ id: 1, updatedAt: TS }))).toMatch(
			/UNIQUE|constraint/i,
		);
		await db
			.update(t.jobHealth)
			.set({ needsRelogin: true, lastError: "bank login expired", lastErrorAt: TS })
			.where(eq(t.jobHealth.id, 1));
	});
});

describe("the audit log", () => {
	const line = (over: Partial<typeof t.auditLog.$inferInsert>): typeof t.auditLog.$inferInsert => ({
		at: TS,
		actorKind: "person",
		actorId: "gomez",
		action: "archive",
		tableName: "entries",
		recordId: "entry-001",
		...over,
	});

	test("takes a line from a person, reconcile or the system, with the person named only for a person", async () => {
		await db.insert(t.auditLog).values(line({ before: '{"a":1}', after: '{"a":2}' }));
		await db.insert(t.auditLog).values(line({ actorKind: "reconcile", actorId: null, runId: "run-001" }));
		await db.insert(t.auditLog).values(line({ actorKind: "system", actorId: null }));
		for (const bad of [
			line({ actorKind: "person", actorId: null }),
			line({ actorKind: "reconcile", actorId: "gomez" }),
			// @ts-expect-error a value the types don't allow: the database must refuse it too
			line({ actorKind: "robot", actorId: null }),
			line({ before: "{not json" }),
			line({ actorId: "nobody" }),
		]) {
			expect(await failure(() => db.insert(t.auditLog).values(bad)), JSON.stringify(bad)).toMatch(
				/CHECK|FOREIGN KEY|constraint/i,
			);
		}
	});

	test("numbers its lines in order", async () => {
		const rows = await db.select().from(t.auditLog).orderBy(t.auditLog.id);
		expect(rows.map((r) => r.id)).toEqual([...rows.map((r) => r.id)].sort((a, b) => a - b));
		expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
	});
});

describe("bob_asks", () => {
	test("take a line from a person or from the shared Discord id (no people row needed)", async () => {
		await db.insert(t.bobAsks).values(ask());
		await db.insert(t.bobAsks).values(ask({ personId: "discord-household", channel: "discord" }));
		await db.insert(t.bobAsks).values(ask({ personId: null }));
	});

	test("take a negative neuron count only on an adjustment (a booking that gives back what a question did not use)", async () => {
		await db.insert(t.bobAsks).values(ask({ kind: "adjust", neurons: -800, modelCalls: 2 }));
		await db.insert(t.bobAsks).values(ask({ kind: "adjust", neurons: 0, modelCalls: 0 }));
		await db.insert(t.bobAsks).values(ask({ kind: "ask", neurons: 910, modelCalls: 0 }));
	});

	test("refuse a bad day, moment, channel, kind, neuron count, call count or person id", async () => {
		const bad: Partial<typeof t.bobAsks.$inferInsert>[] = [
			{ askedOn: "2026-02-30" },
			{ askedOn: "yesterday" },
			{ askedAt: "2026-12-04 09:00:00" },
			// @ts-expect-error a channel the types don't allow: the database must refuse it too
			{ channel: "sms" },
			// @ts-expect-error a kind the types don't allow: the database must refuse it too
			{ kind: "refund" },
			{ neurons: -1 },
			{ kind: "ask", neurons: -1 },
			{ neurons: 1_000_001 },
			{ kind: "adjust", neurons: -1_000_001 },
			{ kind: "adjust", neurons: 1_000_001 },
			{ neurons: 12.5 },
			{ modelCalls: -1 },
			{ modelCalls: 21 },
			{ personId: "p".repeat(65) },
		];
		for (const over of bad) {
			expect(await failure(() => db.insert(t.bobAsks).values(ask(over))), JSON.stringify(over)).toMatch(
				/CHECK|constraint/i,
			);
		}
	});

	test("take a person id of exactly 64 characters, and none", async () => {
		await db.insert(t.bobAsks).values(ask({ personId: "p".repeat(64) }));
		await db.insert(t.bobAsks).values(ask({ personId: null }));
	});

	test("never replace a line: the same id again is refused", async () => {
		const again = ask({ id: "ask-once" });
		await db.insert(t.bobAsks).values(again);
		expect(await failure(() => db.insert(t.bobAsks).values({ ...again, neurons: 1 }))).toMatch(
			/already exists|UNIQUE|constraint/i,
		);
		expect(
			await failure(() => sqlRun("INSERT OR REPLACE INTO bob_asks SELECT * FROM bob_asks LIMIT 1")),
		).toMatch(/already exists|UNIQUE|constraint/i);
	});
});

describe("flag_dismissals", () => {
	test("take a dismissal for good, one until a day, and an undo", async () => {
		await db.insert(t.flagDismissals).values(dismissal());
		await db.insert(t.flagDismissals).values(dismissal({ snoozeUntil: "2026-12-20" }));
		await db.insert(t.flagDismissals).values(dismissal({ kind: "undone" }));
	});

	test("refuse a bad kind, moment, day, request id, flag id, person, or a day on an undo", async () => {
		const bad: Partial<typeof t.flagDismissals.$inferInsert>[] = [
			// @ts-expect-error a kind the types don't allow: the database must refuse it too
			{ kind: "snoozed" },
			{ at: "2026-12-04 09:00:00" },
			{ snoozeUntil: "2026-02-30" },
			{ snoozeUntil: "soon" },
			{ kind: "undone", snoozeUntil: "2026-12-20" },
			{ requestId: "short" },
			{ requestId: "r".repeat(59) },
			{ flagId: "x" },
			{ flagId: "f".repeat(65) },
			{ personId: "nobody" },
		];
		for (const over of bad) {
			expect(
				await failure(() => db.insert(t.flagDismissals).values(dismissal(over))),
				JSON.stringify(over),
			).toMatch(/CHECK|constraint|FOREIGN/i);
		}
	});

	test("one press, one line: the same request id again is refused", async () => {
		const once = dismissal({ requestId: "flagreq-once-1" });
		await db.insert(t.flagDismissals).values(once);
		expect(await failure(() => db.insert(t.flagDismissals).values(once))).toMatch(/UNIQUE|constraint/i);
	});

	test("never replaced, updated or deleted", async () => {
		expect(
			await failure(() =>
				sqlRun("INSERT OR REPLACE INTO flag_dismissals SELECT * FROM flag_dismissals LIMIT 1"),
			),
		).toMatch(/already exists|UNIQUE|constraint/i);
		expect(await failure(() => sqlRun("DELETE FROM flag_dismissals"))).toMatch(/archived, never deleted/);
	});
});

describe("flag_asks", () => {
	test("take an ask for a flag", async () => {
		await db.insert(t.flagAsks).values(ask1());
	});

	test("refuse a bad flag, moment, request id or person", async () => {
		const bad: Partial<typeof t.flagAsks.$inferInsert>[] = [
			{ at: "2026-12-04 09:00:00" },
			{ requestId: "short" },
			{ requestId: "r".repeat(59) },
			{ flagId: "short" },
			{ flagId: "f".repeat(65) },
			{ askedBy: "nobody" },
		];
		for (const over of bad) {
			expect(await failure(() => db.insert(t.flagAsks).values(ask1(over))), JSON.stringify(over)).toMatch(
				/CHECK|constraint|FOREIGN/i,
			);
		}
	});

	test("one ask per flag and one row per press: a second ask for a flag, or a repeated request id, is refused", async () => {
		const once = ask1({ requestId: "askreq-once-1" });
		await db.insert(t.flagAsks).values(once);
		expect(await failure(() => db.insert(t.flagAsks).values(once))).toMatch(/UNIQUE|constraint/i);
		expect(await failure(() => db.insert(t.flagAsks).values(ask1({ flagId: once.flagId })))).toMatch(
			/UNIQUE|constraint/i,
		);
	});

	test("never replaced, updated or deleted", async () => {
		expect(
			await failure(() => sqlRun("INSERT OR REPLACE INTO flag_asks SELECT * FROM flag_asks LIMIT 1")),
		).toMatch(/already exists|UNIQUE|constraint/i);
		expect(await failure(() => sqlRun("DELETE FROM flag_asks"))).toMatch(/archived, never deleted/);
	});
});

describe("entry_flag_marks", () => {
	test("take a mark on and a mark off, for any line id (a removed line is not a foreign key)", async () => {
		await db.insert(t.entryFlagMarks).values(mark());
		await db.insert(t.entryFlagMarks).values(mark({ marked: false }));
		await db.insert(t.entryFlagMarks).values(mark({ entryId: "a-line-that-was-removed" }));
	});

	test("refuse a bad flag, moment, request id, entry id or person", async () => {
		const bad: Partial<typeof t.entryFlagMarks.$inferInsert>[] = [
			{ requestedAt: "2026-12-04 09:00:00" },
			{ requestId: "short" },
			{ requestId: "r".repeat(59) },
			{ entryId: "" },
			{ entryId: "e".repeat(65) },
			{ markedBy: "nobody" },
		];
		for (const over of bad) {
			expect(
				await failure(() => db.insert(t.entryFlagMarks).values(mark(over))),
				JSON.stringify(over),
			).toMatch(/CHECK|constraint|FOREIGN/i);
		}
		expect(
			await failure(() =>
				sqlRun(
					`INSERT INTO entry_flag_marks (request_id, entry_id, marked, marked_by, requested_at)
					 VALUES ('markreq-twos-1', 'entry-002', 2, 'gomez', '${TS}')`,
				),
			),
		).toMatch(/CHECK|constraint/i);
	});

	test("one press, one row: the same request id again is refused", async () => {
		const once = mark({ requestId: "markreq-once-1" });
		await db.insert(t.entryFlagMarks).values(once);
		expect(await failure(() => db.insert(t.entryFlagMarks).values(once))).toMatch(/UNIQUE|constraint/i);
	});

	test("never replaced, updated or deleted", async () => {
		expect(
			await failure(() =>
				sqlRun("INSERT OR REPLACE INTO entry_flag_marks SELECT * FROM entry_flag_marks LIMIT 1"),
			),
		).toMatch(/already exists|UNIQUE|constraint/i);
		expect(await failure(() => sqlRun("DELETE FROM entry_flag_marks"))).toMatch(/archived, never deleted/);
	});
});

describe("envelope_closures", () => {
	test("take a weekly envelope's week, closed and then reopened", async () => {
		await db.insert(t.envelopeClosures).values(closure({ envelopeId: "eatingout", weekStart: "2026-12-15" }));
		await sqlRun(
			"UPDATE envelope_closures SET reopened_at = '2026-12-16T09:00:00.000Z' WHERE envelope_id = 'eatingout' AND week_start = '2026-12-15'",
		);
		await sqlRun(
			"UPDATE envelope_closures SET reopened_at = NULL, closed_at = '2026-12-17T09:00:00.000Z' WHERE envelope_id = 'eatingout' AND week_start = '2026-12-15'",
		);
	});

	test("refuse a bad week, a bad moment, an unknown envelope or person", async () => {
		const bad: Partial<typeof t.envelopeClosures.$inferInsert>[] = [
			{ weekStart: "2026-02-30" },
			{ weekStart: "this week" },
			{ closedAt: "2026-12-04 09:00:00" },
			{ reopenedAt: "yesterday" },
			{ envelopeId: "nothing" },
			{ closedBy: "nobody" },
		];
		for (const over of bad) {
			expect(
				await failure(() =>
					db.insert(t.envelopeClosures).values(closure({ weekStart: "2026-12-22", ...over })),
				),
				JSON.stringify(over),
			).toMatch(/CHECK|FOREIGN KEY|constraint/i);
		}
	});

	test("never close the same week twice as two rows: the key is the envelope and the week", async () => {
		expect(
			await failure(() => db.insert(t.envelopeClosures).values(closure({ weekStart: "2026-12-01" }))),
		).toMatch(/already exists|UNIQUE|constraint/i);
		expect(
			await failure(() =>
				sqlRun("INSERT OR REPLACE INTO envelope_closures SELECT * FROM envelope_closures LIMIT 1"),
			),
		).toMatch(/already exists|UNIQUE|constraint/i);
	});

	test("never change which envelope or week a row is for", async () => {
		expect(await failure(() => sqlRun("UPDATE envelope_closures SET week_start = '2026-12-29'"))).toMatch(
			/never change/,
		);
		expect(await failure(() => sqlRun("UPDATE envelope_closures SET envelope_id = 'groceries'"))).toMatch(
			/never change/,
		);
	});

	test("only a weekly envelope can be closed for a week", async () => {
		expect(
			await failure(() => db.insert(t.envelopeClosures).values(closure({ envelopeId: "fester" }))),
		).toMatch(/Only a weekly envelope/);
	});
});

describe("occurrence_changes", () => {
	test("take a skip, a change of each piece and a restore", async () => {
		await db.insert(t.occurrenceChanges).values(await change());
		await db.insert(t.occurrenceChanges).values(await change({ action: "override", amountCents: -15_500 }));
		await db.insert(t.occurrenceChanges).values(await change({ action: "override", name: "Renewal" }));
		await db
			.insert(t.occurrenceChanges)
			.values(await change({ action: "override", newDate: "2026-12-23", amountCents: 9_900 }));
		await db.insert(t.occurrenceChanges).values(await change({ action: "restore" }));
	});

	test("a skip and a restore carry no change, and an override carries one that means something", async () => {
		const bad: Partial<typeof t.occurrenceChanges.$inferInsert>[] = [
			{ action: "skip", amountCents: -100 },
			{ action: "skip", name: "x" },
			{ action: "restore", newDate: "2026-12-23" },
			{ action: "override" },
			{ action: "override", amountCents: 0 },
			{ action: "override", name: "" },
			{ action: "override", name: "n".repeat(101) },
			{ action: "override", amountCents: -12.5 },
			{ action: "override", newDate: "2026-02-30" },
			{ action: "delete" as "skip" },
			{ occurrenceDate: "2026-13-01" },
			{ changedAt: "2026-12-04 09:00:00" },
			{ requestId: "short" },
			{ requestId: "r".repeat(59) },
			{ recurringId: "recurring-999" },
			{ changedBy: "nobody" },
		];
		for (const over of bad) {
			expect(
				await failure(async () => db.insert(t.occurrenceChanges).values(await change(over))),
				JSON.stringify(over),
			).toMatch(/CHECK|constraint|FOREIGN/i);
		}
	});

	test("one press, one row: the same request id again is refused", async () => {
		const once = await change({ requestId: "occreq-once-1" });
		await db.insert(t.occurrenceChanges).values(once);
		expect(await failure(() => db.insert(t.occurrenceChanges).values(once))).toMatch(/UNIQUE|constraint/i);
	});

	test("never replaced, updated or deleted", async () => {
		expect(
			await failure(() =>
				sqlRun("INSERT OR REPLACE INTO occurrence_changes SELECT * FROM occurrence_changes LIMIT 1"),
			),
		).toMatch(/already exists|UNIQUE|constraint/i);
		expect(await failure(() => sqlRun("DELETE FROM occurrence_changes"))).toMatch(/archived, never deleted/);
	});
});
