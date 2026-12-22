import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";

// Migration 0056 lets a Pending line be removed and links the bank lines pulls had already added. The test DB is already
// migrated, so the backfill statement is run again over rows made here.
const migration = env.TEST_MIGRATIONS.find((m) => m.name.includes("pending_remove"));
const run = (sql: string): Promise<unknown> => env.DB.prepare(sql).run();

const entry = (id: string, status: string, confirmed: number): Promise<unknown> =>
	run(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
		 VALUES ('${id}', '2026-12-02', -900, '${status}', 'bank', ${String(confirmed)}, 'Line', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);

describe("migration 0056: a pending line can be removed, and known ones are linked", () => {
	test("the database lets a Pending row go and still refuses a Posted one", async () => {
		await entry("m57-pending", "pending", 0);
		await entry("m57-posted", "posted", 0);
		await run("DELETE FROM entries WHERE id = 'm57-pending'");
		await expect(run("DELETE FROM entries WHERE id = 'm57-posted'")).rejects.toThrow(/never deleted/);
	});

	test("links an added line that hasn't posted, and no posted, undone or blank one", async () => {
		await run(
			`INSERT INTO reconcile_runs (id, started_at, finished_at, mode, outcome, window_from, window_to, today, matched, amount_differs, missing, extra, pending, added, updated)
			 VALUES ('m57-run', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z', 'live', 'ok', '2026-11-20', '2026-12-02', '2026-12-02', 0, 0, 0, 0, 0, 4, 0)`,
		);
		await entry("m57-open", "pending", 0);
		await entry("m57-done", "posted", 1);
		await entry("m57-undone", "pending", 0);
		await entry("m57-blank", "pending", 0);
		const added = (id: string, line: string, undone: string): Promise<unknown> =>
			run(
				`INSERT INTO reconcile_changes (run_id, entry_id, kind, bank_line_id, undone) VALUES ('m57-run', '${id}', 'added', '${line}', ${undone})`,
			);
		await added("m57-open", "line-open", "NULL");
		await added("m57-done", "line-done", "NULL");
		await added("m57-undone", "line-undone", "'reverted'");
		await added("m57-blank", " ", "NULL");
		for (const query of migration?.queries ?? []) {
			if (/INSERT/i.test(query)) await run(query);
		}
		const { results } = await env.DB.prepare("SELECT bank_line_id, entry_id, run_id FROM bank_links").all();
		expect(results).toEqual([{ bank_line_id: "line-open", entry_id: "m57-open", run_id: "m57-run" }]);
	});
});
