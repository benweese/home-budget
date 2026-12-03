/**
 * The local database side of the import: read what the household already has, replace the previous import's rows with
 * this run's, and read the counts back for the check. Only a SQLite file on this computer (the one `wrangler dev`
 * keeps under `.wrangler/state`, or a path the env file names) is ever opened.
 *
 * Replace, without deleting (the database refuses deletes): every row an import writes has an id that starts with
 * `imp-<run>-<kind>-`. A re-run archives every active `imp-` row and writes new ones under the next run number, so
 * nothing is doubled and nothing the app made (ids of its own) is touched. Settings and weekly amounts have no id:
 * a setting an import wrote carries `[import imp-<run>]` in its notes; a weekly amount an import wrote has an audit
 * line. Only those are changed on a re-run; one the app or the owner made is kept and listed.
 *
 * A re-run never discards what was done in the app since the import: before archiving, it refuses (changing nothing)
 * when an imported entry was edited, when something the app made points at an imported row, or when an imported
 * setting or weekly amount no longer has the value the import wrote; `forceRerun` goes ahead anyway and says what it
 * set aside. Every read (the latest run, the people and envelopes the plan is built from) happens inside the one
 * transaction that holds the write lock.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { DatabaseCounts, DatabaseEntry, ExistingFacts, ImportPlan } from "@home-budget/core/import";

export class ImportConflict extends Error {}

/** Thrown (after the rollback) when the caller looked at what was written and chose not to keep it. */
export class ImportRolledBack extends Error {
	constructor() {
		super("The check failed, so nothing was saved.");
		this.name = "ImportRolledBack";
	}
}

/** Thrown (nothing changed) when a re-run would set aside work done in the app since the import. */
export class RerunRefused extends Error {
	readonly reasons: readonly string[];
	constructor(reasons: readonly string[]) {
		super(
			`Not re-running: ${reasons.join(" ")} A re-run archives the earlier import's rows, so these would no longer be live. Nothing was changed. If that is what you want, run it again with --force-rerun (nothing is deleted: the old rows are archived, and the run says what it set aside).`,
		);
		this.name = "RerunRefused";
		this.reasons = reasons;
	}
}

/** The tables the import writes: all must exist (the database is migrated). */
export const TABLES_NEEDED = [
	"people",
	"settings",
	"recurring",
	"envelopes",
	"envelope_weekly_amounts",
	"envelope_moves",
	"entries",
	"entry_parts",
	"aliases",
	"money_movements",
	"cards",
	"accounts",
	"audit_log",
] as const;

const RUN_TABLE = "import_run";
const WEEKLY_TABLE = "envelope_weekly_amounts";
const MARK = /\[import imp-(\d+)\]/;

type Value = string | number | null;
type Row = Record<string, unknown>;

/** One column of a row read from the database. */
const column = (row: Row | undefined, key: string): unknown =>
	row === undefined ? undefined : Object.entries(row).find(([k]) => k === key)?.[1];

const num = (row: Row | undefined, key: string): number => {
	const v = column(row, key);
	if (typeof v === "number") return v;
	if (typeof v === "bigint") return Number(v);
	throw new Error(`The database gave no number for ${key}.`);
};
const str = (row: Row | undefined, key: string): string => {
	const v = column(row, key);
	if (typeof v === "string") return v;
	throw new Error(`The database gave no text for ${key}.`);
};
const optStr = (row: Row | undefined, key: string): string | undefined => {
	const v = column(row, key);
	return typeof v === "string" ? v : undefined;
};

/** The one local database file: an explicit path, or the single D1 file the Worker's local state holds. */
export function findLocalDb(repoRoot: string, explicit?: string): string {
	if (explicit !== undefined) {
		if (!existsSync(explicit) || !statSync(explicit).isFile())
			throw new Error(`The database file ${explicit} doesn't exist.`);
		if (!/\.(sqlite|sqlite3|db)$/.test(explicit))
			throw new Error("LOCAL_DB_FILE must be a .sqlite file on this computer.");
		return explicit;
	}
	const dir = join(
		repoRoot,
		"apps",
		"worker",
		".wrangler",
		"state",
		"v3",
		"d1",
		"miniflare-D1DatabaseObject",
	);
	if (!existsSync(dir)) {
		throw new Error(
			"There is no local database yet. Create it first: npm run db:migrate:local -w @home-budget/worker (see docs/import.md).",
		);
	}
	const files = readdirSync(dir).filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
	if (files.length === 0)
		throw new Error(
			"The local database folder has no database file. Run npm run db:migrate:local -w @home-budget/worker.",
		);
	if (files.length > 1)
		throw new Error(
			`The local state holds ${String(files.length)} database files; set LOCAL_DB_FILE in the env file to the one to use.`,
		);
	return join(dir, files[0] ?? "");
}

/** Opens the file; waits up to `busyMs` for another program that holds it (then the lock is reported in words). */
export function openDb(file: string, busyMs = 5000): DatabaseSync {
	const db = new DatabaseSync(file);
	db.exec("PRAGMA foreign_keys = ON");
	db.exec(`PRAGMA busy_timeout = ${String(Math.max(0, Math.trunc(busyMs)))}`);
	return db;
}

/** True for the error SQLite gives when another program (a running `wrangler dev`) holds the database. */
export const isLockedError = (e: unknown): boolean =>
	e instanceof Error && /database is locked|database table is locked|SQLITE_BUSY/i.test(e.message);

/** Names of the tables the import needs that the database lacks (empty = migrated). */
export function missingTables(db: DatabaseSync): string[] {
	const have = new Set(
		db
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
			.all()
			.map((r) => str(r, "name")),
	);
	return TABLES_NEEDED.filter((t) => !have.has(t));
}

const all = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]): Row[] =>
	db.prepare(sql).all(...params);
const one = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]): Row | undefined =>
	db.prepare(sql).get(...params);

/** The people and envelopes the database has now (archived ones too: a tag is unique across all of them). */
export function readExisting(db: DatabaseSync): ExistingFacts {
	return {
		people: all(db, "SELECT id, name, tag, role FROM people ORDER BY id").map((r) => {
			const role = optStr(r, "role");
			return {
				id: str(r, "id"),
				name: str(r, "name"),
				tag: str(r, "tag"),
				...(role === "admin" || role === "member" ? { role } : {}),
			};
		}),
		envelopes: all(db, "SELECT id, tag, name FROM envelopes ORDER BY id").map((r) => ({
			id: str(r, "id"),
			tag: str(r, "tag"),
			name: str(r, "name"),
		})),
	};
}

/** Reads inside one read transaction, so every number is from the same moment. */
export function readConsistent<T>(db: DatabaseSync, read: () => T): T {
	db.exec("BEGIN");
	try {
		return read();
	} finally {
		db.exec("ROLLBACK");
	}
}

/** The number of the latest import run (0 = none yet). */
export function latestRun(db: DatabaseSync): number {
	let max = 0;
	for (const r of all(db, "SELECT record_id FROM audit_log WHERE table_name = ?", RUN_TABLE)) {
		const m = /^imp-(\d+)$/.exec(str(r, "record_id"));
		if (m?.[1] !== undefined) max = Math.max(max, Number(m[1]));
	}
	return max;
}

type KindName = "entries" | "recurring" | "aliases" | "cards" | "accounts" | "moves" | "movements";

/** The table each kind of row goes in, and the part of its id that names the kind. */
const kindOf = (k: KindName): { readonly table: string; readonly part: string } => {
	switch (k) {
		case "entries":
			return { table: "entries", part: "entry" };
		case "recurring":
			return { table: "recurring", part: "recurring" };
		case "aliases":
			return { table: "aliases", part: "alias" };
		case "cards":
			return { table: "cards", part: "card" };
		case "accounts":
			return { table: "accounts", part: "account" };
		case "moves":
			return { table: "envelope_moves", part: "move" };
		case "movements":
			return { table: "money_movements", part: "movement" };
	}
};

const KIND_NAMES: readonly KindName[] = [
	"entries",
	"recurring",
	"aliases",
	"cards",
	"accounts",
	"moves",
	"movements",
];

/** What this run's rows are in the database (not archived), by kind, and the entries' amounts added up. */
export function readCounts(db: DatabaseSync, run: number): DatabaseCounts {
	const count = (k: KindName): number =>
		num(
			one(
				db,
				`SELECT count(*) AS c FROM ${kindOf(k).table} WHERE id LIKE ? AND archived_at IS NULL`,
				`imp-${String(run)}-${kindOf(k).part}-%`,
			),
			"c",
		);
	return {
		entryRows: readEntryRows(db, run),
		entries: count("entries"),
		entryCents: num(
			one(
				db,
				"SELECT ifnull(sum(amount_cents), 0) AS s FROM entries WHERE id LIKE ? AND archived_at IS NULL",
				`imp-${String(run)}-entry-%`,
			),
			"s",
		),
		aliases: count("aliases"),
		recurring: count("recurring"),
		cards: count("cards"),
		accounts: count("accounts"),
		moves: count("moves"),
		movements: count("movements"),
	};
}

/** Every entry of a run as the database holds it, with its envelope parts added up. */
function readEntryRows(db: DatabaseSync, run: number): DatabaseEntry[] {
	const prefix = `imp-${String(run)}-entry-`;
	return all(
		db,
		`SELECT e.id AS id, e.date AS date, e.amount_cents AS cents, e.owner AS owner, e.status AS status,
			(SELECT count(*) FROM entry_parts p WHERE p.entry_id = e.id) AS parts_count,
			(SELECT ifnull(sum(p.cents), 0) FROM entry_parts p WHERE p.entry_id = e.id) AS parts_cents
		FROM entries e WHERE e.id LIKE ? AND e.archived_at IS NULL ORDER BY e.id`,
		`${prefix}%`,
	)
		.map((r) => ({
			seq: Number(str(r, "id").slice(prefix.length)),
			date: str(r, "date"),
			cents: num(r, "cents"),
			owner: str(r, "owner"),
			status: str(r, "status"),
			partsCount: num(r, "parts_count"),
			partsCents: num(r, "parts_cents"),
		}))
		.sort((a, b) => a.seq - b.seq);
}

export interface ApplyResult {
	readonly run: number;
	readonly runId: string;
	/** Rows of an earlier import archived, by table. */
	readonly archived: Readonly<Record<string, number>>;
	/** Settings and weekly amounts written (new or updated). */
	readonly settingsWritten: number;
	readonly weeklyWritten: number;
	readonly peopleAdded: number;
	readonly envelopesAdded: number;
	/** In words: things kept as they were because the app or the owner made them. */
	readonly kept: readonly string[];
	/** In words: work done in the app since the import that a forced re-run set aside (empty when nothing needed it). */
	readonly forced: readonly string[];
	/** The plan that was written (built inside the transaction when a function was given). */
	readonly plan: ImportPlan;
	/** In words: rows an earlier import wrote that this file no longer has and that can't be deleted. */
	readonly stale: readonly string[];
}

function insert(db: DatabaseSync, table: string, row: Readonly<Record<string, Value>>): void {
	const cols = Object.keys(row);
	const values: SQLInputValue[] = Object.entries(row).map(([, v]) => v);
	db.prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
		...values,
	);
}

/** The plan, or how to make it from what the database holds once the write lock is held. */
export type PlanSource = ImportPlan | ((existing: ExistingFacts) => ImportPlan);

export interface ApplyOptions {
	/** Looks at what was written before it is kept (the check, with --rollback-on-fail); false rolls everything back. */
	readonly keep?: (db: DatabaseSync, applied: ApplyResult) => boolean;
	/** Go ahead with a re-run even though work done in the app since the import would be set aside. */
	readonly forceRerun?: boolean;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
const listed = (names: readonly string[]): string =>
	names.length <= 5
		? names.join(", ")
		: `${names.slice(0, 5).join(", ")} and ${String(names.length - 5)} more`;

/** One field of a JSON object in text (undefined when the text isn't one, or lacks the field). */
function jsonField(text: string | undefined, field: string): unknown {
	if (text === undefined) return undefined;
	try {
		const value: unknown = JSON.parse(text);
		return typeof value === "object" && value !== null
			? Object.entries(value).find(([k]) => k === field)?.[1]
			: undefined;
	} catch {
		return undefined;
	}
}

/** The latest value an import wrote for a record, from its audit lines (the last line for the record wins). */
function writtenValues(
	db: DatabaseSync,
	table: string,
	actions: readonly string[],
	field: string,
): Map<string, unknown> {
	const out = new Map<string, unknown>();
	for (const r of all(
		db,
		`SELECT record_id, after FROM audit_log WHERE table_name = ? AND action IN (${actions.map(() => "?").join(", ")}) ORDER BY id`,
		table,
		...actions,
	))
		out.set(str(r, "record_id"), jsonField(optStr(r, "after"), field));
	return out;
}

/**
 * What a re-run would set aside that was done in the app since the import, in words (empty = safe to re-run): an
 * imported entry edited after it was written, rows the app made that point at imported rows, and imported settings
 * and weekly amounts whose value is no longer the one the import wrote.
 */
function editsSinceImport(db: DatabaseSync): string[] {
	const out: string[] = [];
	const n = (sql: string): number => num(one(db, sql), "c");
	const edited = n(
		"SELECT count(*) AS c FROM entries WHERE id LIKE 'imp-%' AND archived_at IS NULL AND updated_at <> created_at",
	);
	if (edited > 0)
		out.push(
			`${plural(edited, "imported entry was", "imported entries were")} changed in the app after the import.`,
		);
	const entryLinks = n(
		"SELECT count(*) AS c FROM entries e JOIN recurring r ON r.id = e.recurring_id WHERE e.id NOT LIKE 'imp-%' AND r.id LIKE 'imp-%' AND r.archived_at IS NULL",
	);
	if (entryLinks > 0)
		out.push(
			entryLinks === 1
				? "1 entry made in the app points at an imported recurring item."
				: `${String(entryLinks)} entries made in the app point at imported recurring items.`,
		);
	const rolls = n(
		"SELECT count(*) AS c FROM roll_state s JOIN entries e ON e.id = s.entry_id WHERE e.id LIKE 'imp-%' AND e.archived_at IS NULL",
	);
	if (rolls > 0)
		out.push(
			rolls === 1
				? "1 roll state of the app points at an imported entry."
				: `${String(rolls)} roll states of the app point at imported entries.`,
		);
	const pulls = n(
		"SELECT count(*) AS c FROM pull_log l JOIN accounts a ON a.id = l.account_id WHERE a.id LIKE 'imp-%' AND a.archived_at IS NULL",
	);
	if (pulls > 0)
		out.push(
			pulls === 1
				? "1 bank pull log line points at an imported account."
				: `${String(pulls)} bank pull log lines point at imported accounts.`,
		);
	const wroteSetting = writtenValues(db, "settings", ["import-setting"], "value");
	const changedSettings = all(
		db,
		"SELECT key, effective_from, value, notes FROM settings ORDER BY key, effective_from",
	)
		.filter((r) => MARK.test(str(r, "notes")))
		.filter((r) => wroteSetting.get(`${str(r, "key")}|${str(r, "effective_from")}`) !== str(r, "value"))
		.map((r) => `${str(r, "key")} from ${str(r, "effective_from")}`);
	if (changedSettings.length > 0)
		out.push(
			`${plural(changedSettings.length, "imported setting was", "imported settings were")} changed in the app after the import (${listed(changedSettings)}).`,
		);
	const wroteWeekly = writtenValues(db, WEEKLY_TABLE, ["import-create", "import-update"], "cents");
	const changedWeekly = all(
		db,
		"SELECT w.envelope_id AS envelope_id, e.tag AS tag, w.effective_from AS effective_from, w.cents AS cents FROM envelope_weekly_amounts w JOIN envelopes e ON e.id = w.envelope_id ORDER BY w.envelope_id, w.effective_from",
	)
		.filter((r) => wroteWeekly.has(`${str(r, "envelope_id")}|${str(r, "effective_from")}`))
		.filter(
			(r) => wroteWeekly.get(`${str(r, "envelope_id")}|${str(r, "effective_from")}`) !== num(r, "cents"),
		)
		.map((r) => `${str(r, "tag")} from ${str(r, "effective_from")}`);
	if (changedWeekly.length > 0)
		out.push(
			`${plural(changedWeekly.length, "weekly envelope amount an import wrote was", "weekly envelope amounts an import wrote were")} changed in the app after the import (${listed(changedWeekly)}).`,
		);
	return out;
}

/**
 * Writes the plan in one transaction (all or nothing). `now` is the moment the rows are stamped with: passed in, so
 * a test can fix it. Everything is read inside the transaction, after it holds the write lock: the latest run, what
 * a plan function is built from, and what a re-run would set aside.
 */
export function applyPlan(
	db: DatabaseSync,
	source: PlanSource,
	now: Date,
	options: ApplyOptions = {},
): ApplyResult {
	const stamp = now.toISOString();
	const kept: string[] = [];
	const stale: string[] = [];
	const archivedRows: [string, number][] = [];
	db.exec("BEGIN IMMEDIATE");
	try {
		const run = latestRun(db) + 1;
		const runId = `imp-${String(run)}`;
		const id = (kind: KindName, i: number): string => `${runId}-${kindOf(kind).part}-${String(i)}`;
		const plan = typeof source === "function" ? source(readExisting(db)) : source;
		const forced = editsSinceImport(db);
		if (forced.length > 0 && options.forceRerun !== true) throw new RerunRefused(forced);

		// 1. Archive the previous import's rows (never anyone else's).
		for (const k of KIND_NAMES) {
			const t = kindOf(k).table;
			const set = t === "entries" ? "archived_at = ?, updated_at = ?" : "archived_at = ?";
			const params: SQLInputValue[] = t === "entries" ? [stamp, stamp] : [stamp];
			const r = db
				.prepare(`UPDATE ${t} SET ${set} WHERE id LIKE 'imp-%' AND archived_at IS NULL`)
				.run(...params);
			archivedRows.push([t, Number(r.changes)]);
		}

		// 2. People the household file names and the database lacks.
		for (const p of plan.peopleToAdd) {
			insert(db, "people", { id: p.id, name: p.name, role: p.role ?? null, tag: p.tag, created_at: stamp });
		}
		const creator = plan.people.find((p) => "role" in p && p.role === "admin")?.id ?? plan.people[0]?.id;

		// 3. Envelopes the plan creates; every envelope's id for the rows below.
		const envelopeId = new Map<string, string>();
		let envelopesAdded = 0;
		for (const e of plan.envelopes) {
			if (e.existingId !== undefined) {
				envelopeId.set(e.tag, e.existingId);
				continue;
			}
			if (creator === undefined)
				throw new ImportConflict(
					"There is no person to own the new envelopes: the household file needs at least one person.",
				);
			const newId = `${runId}-envelope-${e.tag}`;
			insert(db, "envelopes", {
				id: newId,
				name: e.name,
				tag: e.tag,
				kind: "budget",
				cadence: "weekly",
				created_by: creator,
				created_at: stamp,
			});
			envelopeId.set(e.tag, newId);
			envelopesAdded++;
		}
		const byKey = new Map(plan.envelopes.map((e) => [e.sheetKey, envelopeId.get(e.tag)]));
		const resolve = (planned: string): string => {
			const found = planned.startsWith("new:") ? envelopeId.get(planned.slice(4)) : planned;
			if (found === undefined)
				throw new ImportConflict(`An envelope the file names ("${planned}") isn't in the plan.`);
			return found;
		};

		// 4. Weekly amounts: new ones are written; one an earlier import wrote may change; any other is kept.
		let weeklyWritten = 0;
		const weeklyKeys = new Set<string>();
		for (const w of plan.weeklyAmounts) {
			const eid = byKey.get(w.sheetKey);
			if (eid === undefined) continue;
			const rec = `${eid}|${w.from}`;
			weeklyKeys.add(rec);
			const have = one(
				db,
				"SELECT cents FROM envelope_weekly_amounts WHERE envelope_id = ? AND effective_from = ?",
				eid,
				w.from,
			);
			if (have === undefined) {
				insert(db, "envelope_weekly_amounts", { envelope_id: eid, effective_from: w.from, cents: w.cents });
				insert(db, "audit_log", {
					at: stamp,
					actor_kind: "system",
					action: "import-create",
					table_name: WEEKLY_TABLE,
					record_id: rec,
					after: JSON.stringify({ cents: w.cents }),
				});
				weeklyWritten++;
			} else if (num(have, "cents") !== w.cents) {
				const mine = one(
					db,
					"SELECT id FROM audit_log WHERE table_name = ? AND record_id = ?",
					WEEKLY_TABLE,
					rec,
				);
				if (mine === undefined)
					kept.push(
						`The weekly amount for ${w.sheetKey} from ${w.from} was already there and isn't from an import: kept as it is.`,
					);
				else {
					db.prepare(
						"UPDATE envelope_weekly_amounts SET cents = ? WHERE envelope_id = ? AND effective_from = ?",
					).run(w.cents, eid, w.from);
					insert(db, "audit_log", {
						at: stamp,
						actor_kind: "system",
						action: "import-update",
						table_name: WEEKLY_TABLE,
						record_id: rec,
						after: JSON.stringify({ cents: w.cents }),
					});
					weeklyWritten++;
				}
			}
		}
		for (const r of all(
			db,
			"SELECT record_id FROM audit_log WHERE table_name = ? AND action = 'import-create'",
			WEEKLY_TABLE,
		)) {
			const rec = str(r, "record_id");
			if (!weeklyKeys.has(rec))
				stale.push(
					`A weekly amount an earlier import wrote (${rec.split("|")[1] ?? "?"}) isn't in this file any more; it can't be deleted, so it stays.`,
				);
		}

		// 5. Settings: same idea, marked in the notes.
		let settingsWritten = 0;
		const settingKeys = new Set<string>();
		for (const s of plan.settings) {
			settingKeys.add(`${s.key}|${s.from}`);
			const notes = `${s.notes === "" ? "" : `${s.notes} `}[import ${runId}]`;
			const label = s.label === "" ? s.key : s.label;
			const have = one(db, "SELECT notes FROM settings WHERE key = ? AND effective_from = ?", s.key, s.from);
			const wrote = (): void => {
				insert(db, "audit_log", {
					at: stamp,
					actor_kind: "system",
					action: "import-setting",
					table_name: "settings",
					record_id: `${s.key}|${s.from}`,
					after: JSON.stringify({ value: s.value }),
				});
				settingsWritten++;
			};
			if (have === undefined) {
				insert(db, "settings", { key: s.key, effective_from: s.from, value: s.value, label, notes });
				wrote();
			} else if (MARK.test(str(have, "notes"))) {
				db.prepare(
					"UPDATE settings SET value = ?, label = ?, notes = ? WHERE key = ? AND effective_from = ?",
				).run(s.value, label, notes, s.key, s.from);
				wrote();
			} else {
				kept.push(
					`The setting ${s.key} from ${s.from} was already there and isn't from an import: kept as it is.`,
				);
			}
		}
		for (const r of all(db, "SELECT key, effective_from, notes FROM settings")) {
			const m = MARK.exec(str(r, "notes"));
			const key = `${str(r, "key")}|${str(r, "effective_from")}`;
			if (m && m[1] !== String(run) && !settingKeys.has(key)) {
				stale.push(
					`The setting ${str(r, "key")} from ${str(r, "effective_from")} was written by an earlier import and isn't in this file any more; it can't be deleted, so it stays.`,
				);
			}
		}

		// 6. Rows with ids of this run.
		plan.recurring.forEach((r, i) => {
			insert(db, "recurring", {
				id: id("recurring", i),
				name: r.name,
				amount_cents: r.amountCents,
				kind: r.kind,
				paycheck: r.paycheck ?? null,
				unit: r.unit,
				every: r.every,
				weekday: r.unit === "week" ? (r.weekday ?? null) : null,
				day_of_month: r.unit === "week" || r.lastDay ? null : (r.dayOfMonth ?? null),
				last_day: r.unit !== "week" && r.lastDay ? 1 : 0,
				start_date: r.start,
				end_date: r.end ?? null,
				shift: r.shift,
				created_at: stamp,
			});
		});
		plan.aliases.forEach((a, i) => {
			const core = plan.aliasRows.at(i);
			insert(db, "aliases", {
				id: id("aliases", i),
				match: a.match,
				merchant: a.merchant,
				envelope_id: core?.envelopeId === undefined ? null : resolve(core.envelopeId),
				owner: core?.owner ?? null,
				card_payment: core?.cardPayment === true ? 1 : 0,
				notes: a.notes,
				created_at: stamp,
			});
		});
		plan.movements.forEach((m, i) => {
			insert(db, "money_movements", {
				id: id("movements", i),
				match: m.match,
				money_in: m.moneyIn ?? null,
				money_out: m.moneyOut ?? null,
				person_id: m.personId ?? null,
				created_at: stamp,
			});
		});
		plan.cards.forEach((c, i) => {
			insert(db, "cards", {
				id: id("cards", i),
				last4: c.last4,
				owner: c.owner,
				from_date: c.from ?? null,
				to_date: c.to ?? null,
				notes: c.notes,
				created_at: stamp,
			});
		});
		for (const a of plan.accounts) {
			const clash = one(
				db,
				"SELECT role, last4 FROM accounts WHERE archived_at IS NULL AND (role = ? OR last4 = ?)",
				a.role,
				a.last4,
			);
			if (clash !== undefined)
				throw new ImportConflict(
					`The database already has an active ${str(clash, "role")} account that isn't from an import. Start from a fresh migrated database (see docs/import.md).`,
				);
		}
		plan.accounts.forEach((a, i) => {
			insert(db, "accounts", {
				id: id("accounts", i),
				role: a.role,
				last4: a.last4,
				bank_account_id: `import-${a.role}`,
				words: JSON.stringify(a.words),
				balance_cents: a.balanceCents ?? null,
				available_cents: a.availableCents ?? null,
				balance_as_of: a.asOf ?? null,
				created_at: stamp,
			});
		});
		plan.moves.forEach((m, i) => {
			const from = byKey.get(m.fromKey);
			const to = byKey.get(m.toKey);
			if (from === undefined || to === undefined)
				throw new ImportConflict(
					`Envelope move row ${String(m.row)} names an envelope that isn't in the plan.`,
				);
			insert(db, "envelope_moves", {
				id: id("moves", i),
				period_start: m.week,
				from_envelope_id: from,
				to_envelope_id: to,
				cents: m.cents,
				by_person_id: m.by,
				made_on: m.madeOn,
				created_at: stamp,
			});
		});
		for (const e of plan.entries) {
			const entryId = id("entries", e.seq);
			insert(db, "entries", {
				id: entryId,
				date: e.date,
				amount_cents: e.cents,
				status: e.status,
				source: e.source,
				confirmed: e.confirmed ? 1 : 0,
				note: e.note,
				owner: e.owner,
				merchant: e.merchant ?? null,
				movement_kind: e.movementKind ?? null,
				recurring_id: e.recurringSeq === undefined ? null : id("recurring", e.recurringSeq),
				scheduled_date: e.scheduledDate ?? null,
				created_at: stamp,
				updated_at: stamp,
			});
			e.parts.forEach((p, position) => {
				insert(db, "entry_parts", {
					entry_id: entryId,
					position,
					envelope_id: resolve(p.envelopeId),
					cents: p.cents,
				});
			});
		}

		// 7. The run itself, so the next one numbers after it.
		insert(db, "audit_log", {
			at: stamp,
			actor_kind: "system",
			action: "import",
			table_name: RUN_TABLE,
			record_id: runId,
			after: JSON.stringify({
				entries: plan.entries.length,
				recurring: plan.recurring.length,
				aliases: plan.aliases.length,
				asOf: plan.asOf,
			}),
		});
		const bad = db.prepare("PRAGMA foreign_key_check").all();
		if (bad.length > 0)
			throw new ImportConflict(
				`The rows written don't point at each other correctly (${String(bad.length)} broken link${bad.length === 1 ? "" : "s"}); nothing was saved.`,
			);
		const result: ApplyResult = {
			run,
			runId,
			archived: Object.fromEntries(archivedRows),
			settingsWritten,
			weeklyWritten,
			peopleAdded: plan.peopleToAdd.length,
			envelopesAdded,
			kept,
			forced,
			plan,
			stale,
		};
		// The caller may look at what was written before it is kept (the check, with --rollback-on-fail).
		if (options.keep !== undefined && !options.keep(db, result)) throw new ImportRolledBack();
		db.exec("COMMIT");
		return result;
	} catch (e) {
		try {
			db.exec("ROLLBACK");
		} catch {
			// The original problem is the one worth reporting.
		}
		throw e;
	}
}
