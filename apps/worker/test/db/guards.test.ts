import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { count, failure, sqlRun, testDb } from "./helpers.ts";

// Everything here is about what the database refuses by itself, whatever SQL reaches it: raw statements on purpose.

beforeAll(async () => {
	await seedAddams(testDb());
});

const TS = "2026-12-04T09:00:00.000Z";
const refused =
	/never replaced|never changes|never change|archived, never|append-only|CHECK|constraint|Only a weekly/i;

/** Tables where a row must never be replaced (INSERT OR REPLACE deletes the old row without a DELETE trigger). */
const noReplace = [
	"people",
	"recurring",
	"envelopes",
	"envelope_weekly_amounts",
	"envelope_moves",
	"entries",
	"aliases",
	"money_movements",
	"cards",
	"tags",
	"accounts",
	"reconcile_runs",
	"pull_log",
	"audit_log",
];

describe("REPLACE can't be used to get around the no-delete guards", () => {
	test.each(noReplace)(
		"%s refuses INSERT OR REPLACE and REPLACE INTO over an existing row",
		async (table) => {
			const before = await count(table);
			// The same row again: it collides with itself on every key.
			expect(
				await failure(() => sqlRun(`INSERT OR REPLACE INTO "${table}" SELECT * FROM "${table}" LIMIT 1`)),
			).toMatch(/never replaced/);
			expect(await failure(() => sqlRun(`REPLACE INTO "${table}" SELECT * FROM "${table}" LIMIT 1`))).toMatch(
				/never replaced/,
			);
			expect(await count(table)).toBe(before);
		},
	);

	test("a replaced audit line keeps its original text", async () => {
		const message = await failure(() =>
			sqlRun(
				"INSERT OR REPLACE INTO audit_log (id, at, actor_kind, action, table_name, record_id) VALUES (1, ?, 'system', 'TAMPER', 'entries', 'entry-001')",
				TS,
			),
		);
		expect(message).toMatch(/never replaced/);
		const rows = await sqlRun("SELECT count(*) AS n FROM audit_log WHERE action = 'TAMPER'");
		expect(rows.results).toEqual([{ n: 0 }]);
	});

	test("a replaced entry keeps its original amount", async () => {
		const message = await failure(() =>
			sqlRun(
				"INSERT OR REPLACE INTO entries (id, date, amount_cents, status, source, owner, created_at, updated_at) VALUES ('entry-001', '2026-12-01', -1, 'charged', 'typed', 'gomez', ?, ?)",
				TS,
				TS,
			),
		);
		expect(message).toMatch(/never replaced/);
		const row = await sqlRun("SELECT amount_cents FROM entries WHERE id = 'entry-001'");
		expect(row.results).toEqual([{ amount_cents: -8_740 }]);
	});

	test("REPLACE over a unique tag, login identity, account role or last 4 is refused too (it deletes the old row)", async () => {
		const person = (id: string, tag: string, subject: string | null) =>
			sqlRun(
				"INSERT OR REPLACE INTO people (id, name, tag, access_subject, created_at) VALUES (?, 'X', ?, ?, ?)",
				id,
				tag,
				subject,
				TS,
			);
		expect(await failure(() => person("new-1", "gomez", null))).toMatch(/never replaced/);
		await sqlRun("UPDATE people SET access_subject = 'subject-9' WHERE id = 'wednesday'");
		expect(await failure(() => person("new-2", "fresh", "subject-9"))).toMatch(/never replaced/);
		// A NULL login identity never collides with another NULL one.
		await person("new-3", "fresh-3", null);
		await person("new-4", "fresh-4", null);
		expect(
			await failure(() =>
				sqlRun(
					"INSERT OR REPLACE INTO envelopes (id, name, tag, kind, cadence, created_by, created_at) VALUES ('env-new', 'N', 'groceries', 'budget', 'weekly', 'gomez', ?)",
					TS,
				),
			),
		).toMatch(/never replaced/);
		const account = (role: string, last4: string) =>
			sqlRun(
				"INSERT OR REPLACE INTO accounts (id, role, last4, bank_account_id, created_at) VALUES (?, ?, ?, 'b', ?)",
				`account-${role}-new${last4}`,
				role,
				last4,
				TS,
			);
		expect(await failure(() => account("savings", "1111"))).toMatch(/never replaced/);
		expect(await failure(() => account("trust", "4401"))).toMatch(/never replaced/);
		expect(await count("accounts")).toBe(3);
	});

	test("an archived account doesn't block a new one with its role, but an archived one can't be replaced in place", async () => {
		await sqlRun(`UPDATE accounts SET archived_at = '${TS}' WHERE id = 'account-trust'`);
		await sqlRun(
			"INSERT OR REPLACE INTO accounts (id, role, last4, bank_account_id, created_at) VALUES ('account-trust-2', 'trust', '9903', 'b', ?)",
			TS,
		);
		expect(await count("accounts")).toBe(4);
		// With the trust's role free again, its last 4 is still the checking account's.
		await sqlRun(`UPDATE accounts SET archived_at = '${TS}' WHERE id = 'account-trust-2'`);
		expect(
			await failure(() =>
				sqlRun(
					"INSERT OR REPLACE INTO accounts (id, role, last4, bank_account_id, created_at) VALUES ('account-trust-3', 'trust', '4401', 'b', ?)",
					TS,
				),
			),
		).toMatch(/never replaced/);
	});

	test("settings and the job-health row may be replaced, by design", async () => {
		await sqlRun(
			"INSERT OR REPLACE INTO settings (key, effective_from, value, label) VALUES ('cushion', '2026-01-01', '55000', 'Cushion')",
		);
		expect((await sqlRun("SELECT value FROM settings WHERE key = 'cushion'")).results).toEqual([
			{ value: "55000" },
		]);
		await sqlRun("INSERT OR REPLACE INTO job_health (id, updated_at, last_error) VALUES (1, ?, 'x')", TS);
		expect((await sqlRun("SELECT last_error FROM job_health")).results).toEqual([{ last_error: "x" }]);
	});

	test("a plain duplicate insert is still refused", async () => {
		expect(
			await failure(() =>
				sqlRun(
					"INSERT INTO audit_log (id, at, actor_kind, action, table_name, record_id) VALUES (1, ?, 'system', 'a', 'entries', 'e')",
					TS,
				),
			),
		).toMatch(/never replaced/);
	});
});

describe("keys never change", () => {
	test.each([
		"people",
		"recurring",
		"envelopes",
		"envelope_moves",
		"entries",
		"aliases",
		"money_movements",
		"cards",
		"accounts",
		"reconcile_runs",
	])("%s refuses an id update", async (table) => {
		expect(await failure(() => sqlRun(`UPDATE "${table}" SET id = id || '-renamed'`))).toMatch(
			/never changes/,
		);
	});

	test("a setting's key and date can't change, its value can", async () => {
		expect(await failure(() => sqlRun("UPDATE settings SET key = 'other' WHERE key = 'escrow'"))).toMatch(
			/never change/,
		);
		expect(
			await failure(() => sqlRun("UPDATE settings SET effective_from = '2025-01-01' WHERE key = 'escrow'")),
		).toMatch(/never change/);
		await sqlRun("UPDATE settings SET value = '160000', notes = 'corrected' WHERE key = 'escrow'");
		expect((await sqlRun("SELECT value FROM settings WHERE key = 'escrow'")).results).toEqual([
			{ value: "160000" },
		]);
	});

	test("a weekly amount's envelope and date can't change, its cents can", async () => {
		expect(
			await failure(() =>
				sqlRun(
					"UPDATE envelope_weekly_amounts SET effective_from = '2026-01-06' WHERE envelope_id = 'groceries'",
				),
			),
		).toMatch(/never change/);
		expect(
			await failure(() =>
				sqlRun("UPDATE envelope_weekly_amounts SET envelope_id = 'shopping' WHERE envelope_id = 'groceries'"),
			),
		).toMatch(/never change/);
		await sqlRun("UPDATE envelope_weekly_amounts SET cents = 23000 WHERE envelope_id = 'groceries'");
	});

	test("only a weekly envelope gets weekly amounts", async () => {
		const add = (envelope: string) =>
			sqlRun(
				"INSERT INTO envelope_weekly_amounts (envelope_id, effective_from, cents) VALUES (?, '2027-06-01', 100)",
				envelope,
			);
		expect(await failure(() => add("halloween"))).toMatch(/Only a weekly/);
		expect(await failure(() => add("no-such-envelope"))).toMatch(/Only a weekly|FOREIGN KEY/);
		await add("shopping");
	});
});

describe("flags, timestamps, whole cents and owners", () => {
	const entry = (columns: string, values: string) =>
		sqlRun(
			`INSERT INTO entries (id, date, amount_cents, status, source, owner, created_at, updated_at${columns}) VALUES ('g-${String(columns.length)}-${String(values.length)}-${String(Math.random())}', '2026-12-10', -100, 'posted', 'typed', 'gomez', '${TS}', '${TS}'${values})`,
		);

	test("a flag column holds 0 or 1, nothing else", async () => {
		expect(await failure(() => entry(", confirmed", ", 2"))).toMatch(refused);
		expect(await failure(() => entry(", confirmed", ", 'abc'"))).toMatch(refused);
		await entry(", confirmed", ", 1");
		const bad = [
			"UPDATE envelopes SET private = 2 WHERE id = 'trains'",
			"UPDATE envelopes SET private = 'abc' WHERE id = 'trains'",
			"UPDATE envelopes SET built_in = 2 WHERE id = 'groceries'",
			"UPDATE aliases SET card_payment = 2",
			"UPDATE aliases SET varies = 2",
			"UPDATE recurring SET last_day = 2",
			"UPDATE job_health SET needs_relogin = 2",
			`INSERT INTO pull_log (id, run_id, account_id, pulled_at, ok) VALUES ('p-bad', 'run-001', 'account-checking', '${TS}', 2)`,
		];
		for (const statement of bad) expect(await failure(() => sqlRun(statement)), statement).toMatch(/CHECK/i);
	});

	test("a timestamp is 'T', a real time, an optional fraction of 1 to 9 digits, and 'Z', and nothing after", async () => {
		const inLog = (at: string) =>
			sqlRun(
				"INSERT INTO audit_log (at, actor_kind, action, table_name, record_id) VALUES (?, 'system', 'a', 'entries', 'e')",
				at,
			);
		let n = 0;
		const inEntry = (at: string) =>
			sqlRun(
				"INSERT INTO entries (id, date, amount_cents, status, source, owner, created_at, updated_at) VALUES (?, '2026-12-10', -1, 'posted', 'typed', 'gomez', ?, ?)",
				`ts-${String(++n)}`,
				at,
				TS,
			);
		for (const insert of [inLog, inEntry]) {
			for (const bad of [
				"2026-01-01T00:00:00junkZ",
				"2026-01-01T00:00:00; drop tableZ",
				"2026-01-01T00:00:00.Z",
				"2026-01-01T00:00:00.12a4Z",
				"2026-01-01T00:00:00.1234567890Z",
				"2026-01-01T00:00:00,123Z",
				"2026-01-01T00:00:00 Z",
				"2026-01-01T00:00:00Z ",
				"2026-01-01T00:00:00+00:00",
				"2026-01-01T24:00:00Z",
			]) {
				expect(await failure(() => insert(bad)), bad).toMatch(/CHECK/i);
			}
			for (const good of ["2026-01-01T00:00:00Z", "2026-01-01T00:00:00.1Z", "2026-01-01T00:00:00.123456789Z"])
				await insert(good);
		}
	});

	test("cents are integers within JavaScript's safe range", async () => {
		const amount = (cents: string) =>
			sqlRun(
				`INSERT INTO entries (id, date, amount_cents, status, source, owner, created_at, updated_at) VALUES ('big-${cents}', '2026-12-10', ${cents}, 'posted', 'typed', 'gomez', '${TS}', '${TS}')`,
			);
		await amount(String(Number.MAX_SAFE_INTEGER));
		await amount(String(-Number.MAX_SAFE_INTEGER));
		expect(await failure(() => amount("9007199254740992"))).toMatch(/CHECK/i);
		expect(await failure(() => amount("-9007199254740992"))).toMatch(/CHECK/i);
		expect(await failure(() => amount("1152921504606846976"))).toMatch(/CHECK/i);
	});

	test("an entry has an owner", async () => {
		expect(
			await failure(() =>
				sqlRun(
					`INSERT INTO entries (id, date, amount_cents, status, source, owner, created_at, updated_at) VALUES ('no-owner', '2026-12-10', -1, 'posted', 'typed', '', '${TS}', '${TS}')`,
				),
			),
		).toMatch(/CHECK/i);
	});
});
