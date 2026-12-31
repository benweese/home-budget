import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { createDb } from "../../src/db/index.ts";
import app from "../../src/index.ts";
import { recordBalances } from "../../src/jobs/balances.ts";
import { localBindings, seedApi } from "../api/helpers.ts";
import { keepHealthFresh } from "./fresh-health.ts";

seedApi();
beforeAll(() => keepHealthFresh({ backup: true }));

// The seeded household is five hours behind UTC in December.
const MORNING = new Date("2026-12-03T15:00:00Z");
const LATER = new Date("2026-12-03T16:00:00Z");
const NIGHT = new Date("2026-12-04T03:00:00Z");
const BEFORE_NIGHT = new Date("2026-12-04T02:59:00Z");
const db = () => createDb(env.DB);

interface Row {
	readonly kind: string;
	readonly item_id: string;
	readonly day: string;
	readonly cents: number;
	readonly as_of: string;
	readonly updated_at: string;
}

const rows = async (): Promise<Row[]> =>
	(await env.DB.prepare("SELECT * FROM balance_history ORDER BY day, kind, item_id").all<Row>()).results;

const run = (sql: string, ...binds: unknown[]) =>
	env.DB.prepare(sql)
		.bind(...binds)
		.run();

const savings = async (): Promise<Row | undefined> =>
	(await rows()).filter((r) => r.kind === "account").find((r) => r.cents === 4_321 || r.cents === 8_765);

describe("recording the day's balances (MR-642)", () => {
	test("the hourly tick starts the record at once, whatever the hour", async () => {
		expect(await rows()).toHaveLength(0);
		await app.scheduled({ scheduledTime: MORNING.getTime() }, localBindings());
		const written = await rows();
		expect(new Set(written.map((r) => r.day))).toEqual(new Set(["2026-12-03"]));
		expect(new Set(written.map((r) => r.kind))).toEqual(new Set(["account", "debt"]));
		expect(written.filter((r) => r.kind === "account")).toHaveLength(2);
		const owed = await env.DB.prepare("SELECT count(*) AS n FROM debts WHERE ended_at IS NULL").first<{
			n: number;
		}>();
		expect(written.filter((r) => r.kind === "debt")).toHaveLength(owed?.n ?? -1);
		expect(written.every((r) => r.updated_at === MORNING.toISOString())).toBe(true);
	});

	test("then waits until 22:00", async () => {
		const before = await rows();
		await run("UPDATE accounts SET balance_cents = 4321 WHERE role = 'savings'");
		await recordBalances(db(), LATER);
		await recordBalances(db(), BEFORE_NIGHT);
		expect(await rows()).toEqual(before);
	});

	test("at 22:00 rewrites that day's figure, and only what changed", async () => {
		const count = (await rows()).length;
		await recordBalances(db(), NIGHT);
		const after = await rows();
		expect(after).toHaveLength(count);
		expect((await savings())?.cents).toBe(4_321);
		expect((await savings())?.updated_at).toBe(NIGHT.toISOString());
		expect(after.filter((r) => r.updated_at === NIGHT.toISOString())).toHaveLength(1);
	});

	test("writes a new day beside the old one, and records college but nothing ended", async () => {
		await run(
			"INSERT INTO college_kids (id, name, birth_year, birth_month, goal, balance_cents, balance_as_of, monthly_cents, created_by, created_at, updated_at) VALUES ('kid-a', 'Kid A', 2012, 3, 'four_year', 8000, '2026-12-01', 0, 'gomez', '2026-12-01T15:00:00.000Z', '2026-12-01T15:00:00.000Z')",
		);
		const debt = await env.DB.prepare(
			"SELECT id FROM debts WHERE ended_at IS NULL ORDER BY id LIMIT 1",
		).first<{ id: string }>();
		await run("UPDATE debts SET status = 'paid_off', ended_at = '2026-12-04' WHERE id = ?", debt?.id);
		await run("UPDATE accounts SET balance_cents = 8765 WHERE role = 'savings'");
		await recordBalances(db(), new Date("2026-12-05T03:00:00Z"));
		const day = (await rows()).filter((r) => r.day === "2026-12-04");
		expect(day.find((r) => r.kind === "college")).toMatchObject({
			item_id: "kid-a",
			cents: 8000,
			as_of: "2026-12-01",
		});
		expect(day.filter((r) => r.kind === "debt").map((r) => r.item_id)).not.toContain(debt?.id);
		expect((await rows()).filter((r) => r.day === "2026-12-03" && r.cents === 4_321)).toHaveLength(1);
	});

	test("a record that fails logs the kind of error alone, and the tick still finishes", async () => {
		await run(
			"CREATE TRIGGER balance_history_broken BEFORE INSERT ON balance_history BEGIN SELECT RAISE(ABORT, 'broken'); END",
		);
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			// A night with nothing written yet, so the job has rows to insert.
			const night = new Date("2026-12-20T03:00:00Z").getTime();
			await expect(app.scheduled({ scheduledTime: night }, localBindings())).resolves.toBeUndefined();
			const lines = logged.mock.calls.filter(([line]) => String(line).startsWith("Balances"));
			expect(lines).toEqual([[expect.stringMatching(/^Balances not recorded: [A-Za-z0-9_]+$/)]]);
		} finally {
			logged.mockRestore();
			await run("DROP TRIGGER balance_history_broken");
		}
	});
});
