import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { oneTimeCheck, plannedCounts } from "@home-budget/core/import";
import type { Cell } from "@home-budget/core/import";
import { fakeSheetDownload } from "@home-budget/mocks";
import {
	applyPlan,
	findLocalDb,
	ImportConflict,
	latestRun,
	RerunRefused,
	missingTables,
	openDb,
	readCounts,
	readExisting,
	TABLES_NEEDED,
} from "../src/db.ts";
import { count, migratedMemoryDb, planOf, tempDir, write } from "./helpers.ts";

const NOW = new Date("2026-12-03T16:00:00.000Z");
const LATER = new Date("2026-12-04T16:00:00.000Z");

/** The fake download with one cell's amount changed (the same file, edited). */
function editedDownload() {
	const wb = fakeSheetDownload();
	const sheets = wb.sheets.map((s) => {
		if (s.name !== "November 2026") return s;
		const cells = new Map(s.cells);
		let changed = false;
		for (const [k, c] of cells) {
			if (!changed && c.note === "Cryptic Cafe") {
				const next: Cell = { ...c, value: -25 };
				cells.set(k, next);
				changed = true;
			}
		}
		return { ...s, cells };
	});
	return { ...wb, sheets };
}

const activeIds = (db: DatabaseSync, table: string): string[] =>
	db
		.prepare(`SELECT id FROM ${table} WHERE archived_at IS NULL ORDER BY id`)
		.all()
		.map((r) => String(r["id"]));

describe("tables and the local file", () => {
	it("lists the tables a database lacks, none for a migrated one", () => {
		const empty = new DatabaseSync(":memory:");
		expect(missingTables(empty)).toEqual([...TABLES_NEEDED]);
		expect(missingTables(migratedMemoryDb())).toEqual([]);
	});

	it("finds the one local database under the Worker's state, or says what to do", () => {
		const root = tempDir();
		expect(() => findLocalDb(root)).toThrow(/no local database yet/);
		const dir = join(root, "apps", "worker", ".wrangler", "state", "v3", "d1", "miniflare-D1DatabaseObject");
		mkdirSync(dir, { recursive: true });
		expect(() => findLocalDb(root)).toThrow(/no database file/);
		write(join(dir, "metadata.sqlite"), "");
		write(join(dir, "abc.sqlite"), "");
		expect(findLocalDb(root)).toBe(join(dir, "abc.sqlite"));
		write(join(dir, "def.sqlite"), "");
		expect(() => findLocalDb(root)).toThrow(/holds 2 database files/);
	});

	it("takes an explicit file only when it exists and is a database file", () => {
		const d = tempDir();
		expect(() => findLocalDb(d, join(d, "nope.sqlite"))).toThrow(/doesn't exist/);
		write(join(d, "x.txt"), "");
		expect(() => findLocalDb(d, join(d, "x.txt"))).toThrow(/must be a .sqlite file/);
		write(join(d, "x.sqlite"), "");
		expect(findLocalDb(d, join(d, "x.sqlite"))).toBe(join(d, "x.sqlite"));
	});
});

describe("applyPlan on a fresh migrated database", () => {
	it("writes every kind of row, and what is read back is what the plan said", () => {
		const db = migratedMemoryDb();
		const plan = planOf();
		const r = applyPlan(db, plan, NOW);
		expect(r).toMatchObject({
			run: 1,
			runId: "imp-1",
			settingsWritten: 25,
			weeklyWritten: 4,
			peopleAdded: 4,
			envelopesAdded: 3,
			kept: [],
			stale: [],
		});
		expect(r.archived).toEqual({
			entries: 0,
			recurring: 0,
			aliases: 0,
			cards: 0,
			accounts: 0,
			envelope_moves: 0,
			money_movements: 0,
		});
		expect(readCounts(db, 1)).toEqual(plannedCounts(plan));
		expect(oneTimeCheck(plan, readCounts(db, 1)).pass).toBe(true);
		expect(latestRun(db)).toBe(1);
		expect(count(db, "SELECT count(*) FROM entry_parts")).toBe(
			plan.entries.reduce((n, e) => n + e.parts.length, 0),
		);
		expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
	});

	it("names its rows by run and kind, stamps them with the moment, and marks its settings", () => {
		const db = migratedMemoryDb();
		applyPlan(db, planOf(), NOW);
		expect(activeIds(db, "entries")[0]).toMatch(/^imp-1-entry-\d+$/);
		expect(activeIds(db, "aliases").every((i) => i.startsWith("imp-1-alias-"))).toBe(true);
		expect(activeIds(db, "envelopes")).toEqual([
			"imp-1-envelope-eatingout",
			"imp-1-envelope-groceries",
			"imp-1-envelope-shopping",
		]);
		expect(db.prepare("SELECT created_at FROM cards LIMIT 1").get()?.["created_at"]).toBe(
			"2026-12-03T16:00:00.000Z",
		);
		const phone = db.prepare("SELECT value, notes FROM settings WHERE key = 'admin_phone'").get();
		expect(phone?.["notes"]).toBe("[import imp-1]");
		expect(db.prepare("SELECT notes FROM settings WHERE key = 'time_zone'").get()?.["notes"]).toBe(
			"from the household file [import imp-1]",
		);
		expect(db.prepare("SELECT * FROM audit_log WHERE table_name = 'import_run'").all()).toHaveLength(1);
	});

	it("keeps the plan's meaning: entry fields, parts, links and envelope ids", () => {
		const db = migratedMemoryDb();
		const plan = planOf();
		applyPlan(db, plan, NOW);
		const b3 = plan.entries.find((e) => e.tab === "October 2026" && e.address === "B3");
		const row = db.prepare("SELECT * FROM entries WHERE id = ?").get(`imp-1-entry-${String(b3?.seq)}`);
		expect(row).toMatchObject({
			date: "2026-10-02",
			amount_cents: -4200,
			status: "posted",
			source: "typed",
			confirmed: 0,
			owner: "household",
			merchant: "Hemlock & Co.",
			note: "Hemlock & Co. #groceries:30 #shopping",
			created_by: null,
		});
		const parts = db
			.prepare("SELECT position, envelope_id, cents FROM entry_parts WHERE entry_id = ? ORDER BY position")
			.all(`imp-1-entry-${String(b3?.seq)}`);
		expect(parts.map((p) => [p["position"], p["envelope_id"], p["cents"]])).toEqual([
			[0, "imp-1-envelope-groceries", 3000],
			[1, "imp-1-envelope-shopping", 1200],
		]);
		const linked = db
			.prepare(
				"SELECT recurring_id, scheduled_date FROM entries WHERE note = 'Crypt insurance' AND date = '2026-10-31'",
			)
			.get();
		expect(linked).toEqual({ recurring_id: "imp-1-recurring-4", scheduled_date: "2026-10-31" });
		expect(
			db
				.prepare("SELECT id, last_day, day_of_month, paycheck FROM recurring WHERE name = 'Crypt insurance'")
				.get(),
		).toMatchObject({ last_day: 1, day_of_month: null, paycheck: null });
		expect(db.prepare("SELECT paycheck FROM recurring WHERE name = 'Gomez''s dividends'").get()).toEqual({
			paycheck: "mortgage paycheck",
		});
		expect(
			db
				.prepare(
					"SELECT envelope_id, effective_from, cents FROM envelope_weekly_amounts ORDER BY effective_from, envelope_id",
				)
				.all(),
		).toHaveLength(4);
		expect(
			db.prepare("SELECT from_envelope_id, to_envelope_id, cents, by_person_id FROM envelope_moves").get(),
		).toEqual({
			from_envelope_id: "imp-1-envelope-shopping",
			to_envelope_id: "imp-1-envelope-groceries",
			cents: 2000,
			by_person_id: "gomez",
		});
		expect(
			db
				.prepare(
					"SELECT role, last4, balance_cents, bank_account_id, words FROM accounts WHERE role = 'savings'",
				)
				.get(),
		).toEqual({
			role: "savings",
			last4: "7702",
			balance_cents: 1025000,
			bank_account_id: "import-savings",
			words: "[]",
		});
		expect(
			db
				.prepare("SELECT money_in, money_out, person_id FROM money_movements WHERE match = 'Coffin Cash'")
				.get(),
		).toEqual({ money_in: null, money_out: "allowance", person_id: "pugsley" });
	});

	it("leaves the reconcile mode in dry-run", () => {
		const db = migratedMemoryDb();
		applyPlan(db, planOf(), NOW);
		expect(db.prepare("SELECT value FROM settings WHERE key = 'reconcile_mode'").get()).toEqual({
			value: "dry-run",
		});
	});
});

describe("running it again", () => {
	it("replaces the earlier import's rows and doubles nothing", () => {
		const db = migratedMemoryDb();
		const plan = planOf(fakeSheetDownload(), { people: [], envelopes: [] });
		applyPlan(db, plan, NOW);
		const again = applyPlan(db, planOf(fakeSheetDownload(), readExisting(db)), LATER);
		expect(again.run).toBe(2);
		expect(again.archived).toEqual({
			entries: 33,
			recurring: 7,
			aliases: 8,
			cards: 2,
			accounts: 3,
			envelope_moves: 1,
			money_movements: 4,
		});
		expect(again).toMatchObject({ peopleAdded: 0, envelopesAdded: 0, weeklyWritten: 0, settingsWritten: 25 });
		expect(readCounts(db, 2)).toEqual(plannedCounts(plan));
		expect(readCounts(db, 1)).toMatchObject({ entries: 0, aliases: 0, accounts: 0 });
		expect(count(db, "SELECT count(*) FROM entries WHERE archived_at IS NULL")).toBe(33);
		expect(count(db, "SELECT count(*) FROM entries")).toBe(66);
		expect(count(db, "SELECT count(*) FROM envelopes")).toBe(3);
		expect(count(db, "SELECT count(*) FROM people")).toBe(4);
		// The migration's own empty simplefin_access row is not the import's.
		expect(count(db, "SELECT count(*) FROM settings WHERE key != 'simplefin_access'")).toBe(25);
		expect(count(db, "SELECT count(*) FROM envelope_weekly_amounts")).toBe(4);
		expect(count(db, "SELECT count(*) FROM accounts WHERE archived_at IS NULL")).toBe(3);
		expect(db.prepare("SELECT archived_at FROM entries WHERE id = 'imp-1-entry-0'").get()).toEqual({
			archived_at: "2026-12-04T16:00:00.000Z",
		});
		expect(db.prepare("SELECT notes FROM settings WHERE key = 'admin_phone'").get()).toEqual({
			notes: "[import imp-2]",
		});
		expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
		// The new rows still point at the envelopes the first run made.
		expect(db.prepare("SELECT envelope_id FROM entry_parts WHERE entry_id = 'imp-2-entry-0'").get()).toEqual({
			envelope_id: "imp-1-envelope-groceries",
		});
	});

	it("loads a changed file in place of the old one", () => {
		const db = migratedMemoryDb();
		applyPlan(db, planOf(), NOW);
		const edited = planOf(editedDownload(), readExisting(db));
		const r = applyPlan(db, edited, LATER);
		expect(count(db, "SELECT count(*) FROM entries WHERE archived_at IS NULL")).toBe(33);
		expect(
			count(
				db,
				"SELECT count(*) FROM entries WHERE archived_at IS NULL AND note = 'Cryptic Cafe' AND amount_cents = -2500",
			),
		).toBe(1);
		expect(
			count(
				db,
				"SELECT count(*) FROM entries WHERE archived_at IS NULL AND note = 'Cryptic Cafe' AND amount_cents = -1995",
			),
		).toBe(0);
		expect(
			count(
				db,
				"SELECT count(*) FROM entries WHERE archived_at IS NOT NULL AND note = 'Cryptic Cafe' AND amount_cents = -1995",
			),
		).toBe(1);
		expect(readCounts(db, r.run)).toEqual(plannedCounts(edited));
		expect(oneTimeCheck(edited, readCounts(db, r.run)).pass).toBe(false); // the edited cell no longer agrees with its day's balance
	});

	it("a third run numbers after the second", () => {
		const db = migratedMemoryDb();
		for (const when of [NOW, LATER, new Date("2026-12-05T00:00:00Z")])
			applyPlan(db, planOf(fakeSheetDownload(), readExisting(db)), when);
		expect(latestRun(db)).toBe(3);
		expect(count(db, "SELECT count(*) FROM entries WHERE archived_at IS NULL")).toBe(33);
		expect(readCounts(db, 3).entries).toBe(33);
	});

	it("says which settings and weekly amounts an earlier import wrote that the new file no longer has", () => {
		const db = migratedMemoryDb();
		applyPlan(db, planOf(), NOW);
		const smaller = planOf(fakeSheetDownload(), readExisting(db));
		const r = applyPlan(
			db,
			{
				...smaller,
				settings: smaller.settings.filter((s) => s.key !== "cushion"),
				weeklyAmounts: smaller.weeklyAmounts.filter((w) => w.from !== "2026-11-24"),
			},
			LATER,
		);
		expect(r.stale).toHaveLength(2);
		expect(r.stale.join("\n")).toContain("The setting cushion from 2025-09-01");
		expect(r.stale.join("\n")).toContain("A weekly amount an earlier import wrote (2026-11-24)");
		expect(count(db, "SELECT count(*) FROM settings WHERE key = 'cushion'")).toBe(1);
	});

	it("updates a weekly amount it wrote earlier when the file changes it", () => {
		const db = migratedMemoryDb();
		applyPlan(db, planOf(), NOW);
		const p = planOf(fakeSheetDownload(), readExisting(db));
		const r = applyPlan(
			db,
			{
				...p,
				weeklyAmounts: p.weeklyAmounts.map((w) => (w.from === "2026-11-24" ? { ...w, cents: 25000 } : w)),
			},
			LATER,
		);
		expect(r.weeklyWritten).toBe(1);
		expect(
			db.prepare("SELECT cents FROM envelope_weekly_amounts WHERE effective_from = '2026-11-24'").get(),
		).toEqual({ cents: 25000 });
		expect(
			count(
				db,
				"SELECT count(*) FROM audit_log WHERE action = 'import-update' AND table_name = 'envelope_weekly_amounts'",
			),
		).toBe(1);
	});
});

describe("never touching the app's own rows", () => {
	function withAppRows(): DatabaseSync {
		const db = migratedMemoryDb();
		const t = "2026-11-01T10:00:00Z";
		db.exec(
			`INSERT INTO people (id, name, role, tag, created_at) VALUES ('gomez', 'Gomez', 'admin', 'gomez', '${t}'), ('morticia', 'Morticia', 'member', 'morticia', '${t}')`,
		);
		db.exec(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, built_in, created_by, created_at) VALUES ('env-groceries', 'Groceries', 'groceries', 'budget', 'weekly', 1, 'gomez', '${t}')`,
		);
		db.exec(
			`INSERT INTO entries (id, date, amount_cents, status, source, note, owner, created_at, updated_at) VALUES ('entry-abc', '2026-11-02', -500, 'charged', 'typed', 'typed by hand', 'gomez', '${t}', '${t}')`,
		);
		db.exec(
			`INSERT INTO aliases (id, match, merchant, created_at) VALUES ('alias-own', 'own', 'Own', '${t}')`,
		);
		db.exec(
			`INSERT INTO recurring (id, name, amount_cents, kind, unit, every, day_of_month, start_date, shift, created_at) VALUES ('recurring-own', 'Own bill', -100, 'fixed', 'month', 1, 1, '2026-01-01', 'none', '${t}')`,
		);
		db.exec(`INSERT INTO cards (id, last4, owner, created_at) VALUES ('card-own', '9999', 'gomez', '${t}')`);
		db.exec(
			`INSERT INTO money_movements (id, match, money_out, created_at) VALUES ('mm-own', 'own movement', 'savings out', '${t}')`,
		);
		db.exec(
			`INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('cushion', '2025-09-01', '12345', 'Cushion', 'mine'), ('sanity_probe', '2026-01-01', '1', 'Probe', '')`,
		);
		db.exec(
			`INSERT INTO envelope_weekly_amounts (envelope_id, effective_from, cents) VALUES ('env-groceries', '2025-09-01', 11111)`,
		);
		return db;
	}
	const snapshot = (db: DatabaseSync): string =>
		JSON.stringify(
			[
				"people",
				"envelopes",
				"entries",
				"aliases",
				"recurring",
				"cards",
				"money_movements",
				"settings",
				"envelope_weekly_amounts",
			].map((t) =>
				db
					.prepare(
						`SELECT * FROM ${t} WHERE ${t === "people" ? "id IN ('gomez', 'morticia')" : t === "settings" ? "key IN ('cushion', 'sanity_probe')" : t === "envelope_weekly_amounts" ? "envelope_id = 'env-groceries' AND effective_from = '2025-09-01'" : "id NOT LIKE 'imp-%'"}`,
					)
					.all(),
			),
		);

	it("leaves every row it didn't write exactly as it was, over two runs", () => {
		const db = withAppRows();
		const before = snapshot(db);
		const first = applyPlan(db, planOf(fakeSheetDownload(), readExisting(db)), NOW);
		expect(snapshot(db)).toBe(before);
		applyPlan(db, planOf(fakeSheetDownload(), readExisting(db)), LATER);
		expect(snapshot(db)).toBe(before);
		expect(first.kept.join("\n")).toContain(
			"The setting cushion from 2025-09-01 was already there and isn't from an import",
		);
		expect(first.kept.join("\n")).toContain("The weekly amount for envelope_groceries from 2025-09-01");
		expect(first.peopleAdded).toBe(2);
		expect(first.envelopesAdded).toBe(2);
	});

	it("uses the app's own envelope for its tag instead of making another", () => {
		const db = withAppRows();
		applyPlan(db, planOf(fakeSheetDownload(), readExisting(db)), NOW);
		expect(count(db, "SELECT count(*) FROM envelopes WHERE tag = 'groceries'")).toBe(1);
		expect(count(db, "SELECT count(*) FROM entry_parts WHERE envelope_id = 'env-groceries'")).toBeGreaterThan(
			3,
		);
		expect(count(db, "SELECT count(*) FROM aliases WHERE envelope_id = 'env-groceries'")).toBe(1);
	});

	it("refuses, and writes nothing, when an account of the same kind is already in use", () => {
		const db = withAppRows();
		db.exec(
			`INSERT INTO accounts (id, role, last4, bank_account_id, created_at) VALUES ('account-checking', 'checking', '1111', 'bank-1', '2026-11-01T10:00:00Z')`,
		);
		const before = [
			count(db, "SELECT count(*) FROM entries"),
			count(db, "SELECT count(*) FROM audit_log"),
			count(db, "SELECT count(*) FROM settings"),
			count(db, "SELECT count(*) FROM envelopes"),
		];
		expect(() => applyPlan(db, planOf(fakeSheetDownload(), readExisting(db)), NOW)).toThrow(ImportConflict);
		expect([
			count(db, "SELECT count(*) FROM entries"),
			count(db, "SELECT count(*) FROM audit_log"),
			count(db, "SELECT count(*) FROM settings"),
			count(db, "SELECT count(*) FROM envelopes"),
		]).toEqual(before);
		expect(latestRun(db)).toBe(0);
	});
});

describe("all or nothing", () => {
	it("rolls everything back when the database refuses a row, and the next run starts clean", () => {
		const db = migratedMemoryDb();
		const plan = planOf();
		const bad = { ...plan, entries: plan.entries.map((e, i) => (i === 20 ? { ...e, cents: 1.5 } : e)) };
		expect(() => applyPlan(db, bad, NOW)).toThrow(/constraint/i);
		expect(count(db, "SELECT count(*) FROM entries")).toBe(0);
		expect(count(db, "SELECT count(*) FROM people")).toBe(0);
		expect(count(db, "SELECT count(*) FROM settings WHERE key != 'simplefin_access'")).toBe(0);
		expect(latestRun(db)).toBe(0);
		expect(applyPlan(db, plan, NOW).run).toBe(1);
	});

	it("refuses a plan whose rows point at nothing", () => {
		const db = migratedMemoryDb();
		const plan = planOf();
		const bad = { ...plan, cards: plan.cards.map((c) => ({ ...c, owner: "nobody" })) };
		expect(() => applyPlan(db, bad, NOW)).toThrow();
		expect(count(db, "SELECT count(*) FROM cards")).toBe(0);
	});

	it("needs a person to own new envelopes", () => {
		const db = migratedMemoryDb();
		expect(() => applyPlan(db, { ...planOf(), people: [], peopleToAdd: [] }, NOW)).toThrow(
			/at least one person/,
		);
	});
});

describe("what the database itself refuses", () => {
	it("holds every kind of row to its rules (amounts, dates, owners, kinds)", () => {
		const db = migratedMemoryDb();
		applyPlan(db, planOf(), NOW);
		const refuses = (sql: string): void => {
			expect(() => {
				db.exec(sql);
			}).toThrow();
		};
		refuses(
			"INSERT INTO entries (id, date, amount_cents, status, source, note, owner, created_at, updated_at) VALUES ('x1', '2026-02-30', 1, 'posted', 'typed', '', 'a', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
		);
		refuses(
			"INSERT INTO entries (id, date, amount_cents, status, source, note, owner, created_at, updated_at) VALUES ('x2', '2026-02-01', 1.5, 'posted', 'typed', '', 'a', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
		);
		refuses("DELETE FROM entries WHERE id = 'imp-1-entry-0'");
		refuses("UPDATE entries SET id = 'other' WHERE id = 'imp-1-entry-0'");
		refuses(
			"INSERT INTO entries (id, date, amount_cents, status, source, note, owner, created_at, updated_at) VALUES ('imp-1-entry-0', '2026-02-01', 1, 'posted', 'typed', '', 'a', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
		);
	});
});

describe("a re-run never discards what was done in the app since the import", () => {
	const loaded = (): DatabaseSync => {
		const db = migratedMemoryDb();
		applyPlan(db, planOf(), NOW);
		return db;
	};
	const again = (db: DatabaseSync, force = false) =>
		applyPlan(db, planOf(fakeSheetDownload(), readExisting(db)), LATER, force ? { forceRerun: true } : {});
	const untouched = (db: DatabaseSync): void => {
		expect(latestRun(db)).toBe(1);
		expect(count(db, "SELECT count(*) FROM entries WHERE archived_at IS NULL AND id LIKE 'imp-%'")).toBe(33);
		expect(count(db, "SELECT count(*) FROM entries WHERE id LIKE 'imp-%'")).toBe(33);
	};
	const refusal = (db: DatabaseSync): RerunRefused => {
		try {
			again(db);
		} catch (e) {
			if (e instanceof RerunRefused) return e;
			throw e;
		}
		throw new Error("the re-run was not refused");
	};
	const otherPerson = (db: DatabaseSync): string => {
		const row = db.prepare("SELECT id FROM people ORDER BY id LIMIT 1").get();
		return String(row?.["id"]);
	};
	const appEntry = (db: DatabaseSync, recurring: string | null): void => {
		db.prepare(
			"INSERT INTO entries (id, date, amount_cents, status, source, note, owner, recurring_id, created_at, updated_at) VALUES ('app-1', '2026-12-01', -100, 'charged', 'typed', 'x', ?, ?, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
		).run(otherPerson(db), recurring);
	};

	it("runs again as before when nothing was changed in the app", () => {
		const db = loaded();
		expect(again(db).run).toBe(2);
	});

	it("refuses when an imported entry was edited, says how many, and changes nothing", () => {
		const db = loaded();
		db.exec(
			"UPDATE entries SET note = 'changed in the app', updated_at = '2026-12-03T17:00:00.000Z' WHERE id IN ('imp-1-entry-0', 'imp-1-entry-1')",
		);
		const r = refusal(db);
		expect(r.reasons).toEqual(["2 imported entries were changed in the app after the import."]);
		expect(r.message).toContain("--force-rerun");
		expect(r.message).toContain("Nothing was changed");
		untouched(db);
		expect(db.prepare("SELECT note FROM entries WHERE id = 'imp-1-entry-0'").get()).toEqual({
			note: "changed in the app",
		});
	});

	it("refuses when an entry the app made points at an imported recurring item", () => {
		const db = loaded();
		appEntry(db, "imp-1-recurring-0");
		const r = refusal(db);
		expect(r.reasons).toEqual(["1 entry made in the app points at an imported recurring item."]);
		untouched(db);
	});

	it("does not mind an app entry that points at nothing imported", () => {
		const db = loaded();
		appEntry(db, null);
		expect(again(db).run).toBe(2);
	});

	it("refuses when the app's roll state or a bank pull points at imported rows", () => {
		const db = loaded();
		db.exec("INSERT INTO roll_state (entry_id, origin) VALUES ('imp-1-entry-0', '2026-11-01')");
		expect(refusal(db).reasons).toEqual(["1 roll state of the app points at an imported entry."]);
		db.exec("DELETE FROM roll_state");
		db.exec(
			"INSERT INTO reconcile_runs (id, started_at, mode, outcome, window_from, window_to, today) VALUES ('run-1', '2026-12-03T17:00:00.000Z', 'dry-run', 'ok', '2026-11-01', '2026-12-03', '2026-12-03')",
		);
		db.exec(
			"INSERT INTO pull_log (id, run_id, account_id, pulled_at, ok) SELECT 'pull-1', 'run-1', id, '2026-12-03T17:00:00.000Z', 1 FROM accounts WHERE role = 'checking'",
		);
		expect(refusal(db).reasons).toEqual(["1 bank pull log line points at an imported account."]);
		untouched(db);
	});

	it("refuses when an imported setting's value was changed in the app", () => {
		const db = loaded();
		db.exec("UPDATE settings SET value = '99999' WHERE key = 'cushion'");
		const r = refusal(db);
		expect(r.reasons).toEqual([
			"1 imported setting was changed in the app after the import (cushion from 2025-09-01).",
		]);
		expect(db.prepare("SELECT value FROM settings WHERE key = 'cushion'").get()).toEqual({ value: "99999" });
	});

	it("refuses when a weekly envelope amount an import wrote was changed in the app", () => {
		const db = loaded();
		db.exec("UPDATE envelope_weekly_amounts SET cents = 1 WHERE effective_from = '2026-11-24'");
		const r = refusal(db);
		expect(r.reasons.join(" ")).toContain("weekly envelope amount");
		expect(r.reasons.join(" ")).toContain("2026-11-24");
	});

	it("refuses a marked setting it can't tell was left alone (no record of what the import wrote)", () => {
		const db = loaded();
		db.exec(
			"INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('cushion', '2026-06-01', '1', 'x', '[import imp-1]')",
		);
		expect(refusal(db).reasons).toEqual([
			"1 imported setting was changed in the app after the import (cushion from 2026-06-01).",
		]);
	});

	it("goes ahead with --force-rerun, and says what it set aside", () => {
		const db = loaded();
		db.exec("UPDATE entries SET updated_at = '2026-12-03T17:00:00.000Z' WHERE id = 'imp-1-entry-0'");
		db.exec("UPDATE settings SET value = '99999' WHERE key = 'cushion'");
		appEntry(db, "imp-1-recurring-0");
		const r = again(db, true);
		expect(r.run).toBe(2);
		expect(r.forced).toEqual([
			"1 imported entry was changed in the app after the import.",
			"1 entry made in the app points at an imported recurring item.",
			"1 imported setting was changed in the app after the import (cushion from 2025-09-01).",
		]);
		expect(count(db, "SELECT count(*) FROM entries WHERE archived_at IS NULL AND id LIKE 'imp-2-%'")).toBe(
			33,
		);
		expect(db.prepare("SELECT value FROM settings WHERE key = 'cushion'").get()).toEqual({ value: "50000" });
	});

	it("says nothing was forced when nothing needed it", () => {
		const db = loaded();
		expect(again(db, true).forced).toEqual([]);
	});

	it("a later run after a clean re-run is not refused for its own settings", () => {
		const db = loaded();
		again(db);
		expect(applyPlan(db, planOf(fakeSheetDownload(), readExisting(db)), LATER).run).toBe(3);
	});
});

describe("the check reads the rows back one by one", () => {
	it("gives each entry as the database holds it, with its envelope parts", () => {
		const db = migratedMemoryDb();
		const plan = planOf();
		applyPlan(db, plan, NOW);
		const rows = readCounts(db, 1).entryRows;
		expect(rows).toHaveLength(33);
		const split = plan.entries.find((e) => e.parts.length === 2);
		expect(rows.find((r) => r.seq === split?.seq)).toMatchObject({
			cents: split?.cents,
			partsCount: 2,
			partsCents: -(split?.cents ?? 0),
		});
		expect(oneTimeCheck(plan, readCounts(db, 1)).databaseEntries).toEqual([]);
	});

	it("catches a row the database holds differently, though every total still agrees", () => {
		const db = migratedMemoryDb();
		const plan = planOf();
		applyPlan(db, plan, NOW);
		// Two entries swap days: the counts and the sum of cents are the same, the balances and the days are not.
		const a = plan.entries.at(0);
		const b = plan.entries.at(5);
		db.prepare("UPDATE entries SET date = ? WHERE id = ?").run(b?.date ?? "", "imp-1-entry-0");
		db.prepare("UPDATE entries SET date = ? WHERE id = ?").run(a?.date ?? "", "imp-1-entry-5");
		const r = oneTimeCheck(plan, readCounts(db, 1));
		expect(r.database.every((d) => d.ok)).toBe(true);
		expect(r.pass).toBe(false);
		expect(r.databaseEntries).toHaveLength(2);
		expect(r.databaseBalances.some((x) => x.differences.length > 0)).toBe(true);
	});

	it("catches a lost owner and lost envelope parts", () => {
		const db = migratedMemoryDb();
		const plan = planOf();
		applyPlan(db, plan, NOW);
		const split = plan.entries.find((e) => e.parts.length === 2);
		db.prepare("DELETE FROM entry_parts WHERE entry_id = ?").run(`imp-1-entry-${String(split?.seq)}`);
		db.prepare(
			"UPDATE entries SET owner = 'household' WHERE id = 'imp-1-entry-0' AND owner <> 'household'",
		).run();
		const r = oneTimeCheck(plan, readCounts(db, 1));
		expect(r.pass).toBe(false);
		expect(r.databaseEntries.join(" ")).toContain("envelope parts");
	});
});

describe("the transaction covers every read", () => {
	it("builds the plan from what the database holds at the moment it has the write lock", () => {
		const db = migratedMemoryDb();
		let sawTransaction = false;
		let sawRun = -1;
		const r = applyPlan(
			db,
			(existing) => {
				sawTransaction = db.isTransaction;
				sawRun = latestRun(db);
				return planOf(fakeSheetDownload(), existing);
			},
			NOW,
		);
		expect(sawTransaction).toBe(true);
		expect(sawRun).toBe(0);
		expect(r.run).toBe(1);
		expect(r.plan.entries).toHaveLength(33);
	});

	it("rolls back when building the plan fails", () => {
		const db = migratedMemoryDb();
		expect(() =>
			applyPlan(
				db,
				() => {
					throw new Error("no plan");
				},
				NOW,
			),
		).toThrow("no plan");
		expect(db.isTransaction).toBe(false);
	});
});

describe("openDb", () => {
	it("waits for a lock for the time it is given, five seconds when none is", () => {
		const dir = tempDir();
		const file = join(dir, "x.sqlite");
		const wait = (db: DatabaseSync): unknown => db.prepare("PRAGMA busy_timeout").get();
		const a = openDb(file);
		const b = openDb(file, 1234.9);
		const c = openDb(file, -5);
		try {
			expect(wait(a)).toEqual({ timeout: 5000 });
			expect(wait(b)).toEqual({ timeout: 1234 });
			expect(wait(c)).toEqual({ timeout: 0 });
		} finally {
			a.close();
			b.close();
			c.close();
		}
	});
});
