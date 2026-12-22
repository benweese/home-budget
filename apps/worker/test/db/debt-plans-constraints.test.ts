import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();

beforeAll(async () => {
	await seedAddams(db);
});

const AT = "2026-12-04T09:00:00.000Z";

const plan = (id: string, over: Record<string, unknown> = {}) => {
	const r = {
		name: "Example Credit Counseling",
		recurring_id: null,
		status: "active",
		ended_at: null,
		rollover_order: "smallest_balance",
		...over,
	};
	return sqlRun(
		`INSERT INTO debt_plans (id, name, recurring_id, status, ended_at, created_by, created_at, updated_at, rollover_order) VALUES (?, ?, ?, ?, ?, 'gomez', ?, ?, ?)`,
		id,
		r.name,
		r.recurring_id,
		r.status,
		r.ended_at,
		AT,
		AT,
		r.rollover_order,
	);
};

const debt = (id: string, over: Record<string, unknown> = {}) => {
	const r = { kind: "revolving", plan_id: null, recurring_id: null, ...over };
	return sqlRun(
		`INSERT INTO debts (id, name, kind, balance_cents, balance_as_of, apr_bp, minimum_cents, end_date, status, recurring_id, plan_id, created_by, created_at, updated_at)
		 VALUES (?, ?, ?, 10000, '2026-12-01', 0, 500, ?, 'active', ?, ?, 'gomez', ?, ?)`,
		id,
		id,
		r.kind,
		r.kind === "installment" ? "2028-01-01" : null,
		r.recurring_id,
		r.plan_id,
		AT,
		AT,
	);
};

describe("debt_plans: the table says what core's debtPlanCheck says", () => {
	test("a good plan is saved, and an ended one with its day", async () => {
		await plan("plan-ok");
		await sqlRun("UPDATE debt_plans SET status = 'ended', ended_at = '2026-12-05' WHERE id = 'plan-ok'");
	});

	test.each<[string, Record<string, unknown>, RegExp]>([
		["an empty name", { name: "" }, /debt_plans_name/],
		["a name with spaces round it", { name: " Plan " }, /debt_plans_name/],
		["a name over 60 characters", { name: "x".repeat(61) }, /debt_plans_name/],
		["a status that isn't one", { status: "paused" }, /debt_plans_status/],
		["a rollover order that isn't one", { rollover_order: "largest_balance" }, /debt_plans_rollover_order/],
		["ended with no day", { status: "ended", ended_at: null }, /debt_plans_ended_at/],
		["a day ended on an active plan", { ended_at: "2026-12-05" }, /debt_plans_ended_at/],
		["an ended day that is not a day", { status: "ended", ended_at: "2026-02-30" }, /debt_plans_ended_at/],
	])("refuses %s", async (_what, over, pattern) => {
		expect(await failure(() => plan("plan-bad", over))).toMatch(pattern);
	});

	test("a plan saved without a rollover order reads smallest balance first, and a highest-rate one is kept", async () => {
		await sqlRun(
			"INSERT INTO debt_plans (id, name, status, ended_at, created_by, created_at, updated_at) VALUES ('plan-default', 'Default Order', 'ended', '2026-12-05', 'gomez', ?, ?)",
			AT,
			AT,
		);
		await plan("plan-rate", { status: "ended", ended_at: "2026-12-05", rollover_order: "highest_rate" });
		const read = async (id: string) =>
			(
				await env.DB.prepare("SELECT rollover_order AS o FROM debt_plans WHERE id = ?")
					.bind(id)
					.first<{ o: string }>()
			)?.o;
		expect(await read("plan-default")).toBe("smallest_balance");
		expect(await read("plan-rate")).toBe("highest_rate");
	});

	test("at most one plan is active", async () => {
		await plan("plan-first");
		expect(await failure(() => plan("plan-second"))).toMatch(/UNIQUE|constraint/i);
		// An ended plan does not count.
		await plan("plan-old", { status: "ended", ended_at: "2026-11-01" });
	});

	test("a bill belongs to one plan, ever", async () => {
		await sqlRun("UPDATE debt_plans SET status = 'ended', ended_at = '2026-12-06' WHERE id = 'plan-first'");
		await plan("plan-link-a", { recurring_id: "recurring-005" });
		await sqlRun("UPDATE debt_plans SET status = 'ended', ended_at = '2026-12-06' WHERE id = 'plan-link-a'");
		expect(await failure(() => plan("plan-link-b", { recurring_id: "recurring-005" }))).toMatch(
			/UNIQUE|constraint/i,
		);
	});

	test("a plan is never deleted, replaced, renumbered or started again", async () => {
		expect(await failure(() => sqlRun("DELETE FROM debt_plans"))).toMatch(/archived, never deleted/);
		expect(
			await failure(() => sqlRun("INSERT OR REPLACE INTO debt_plans SELECT * FROM debt_plans LIMIT 1")),
		).toMatch(/never replaced|constraint|already exists/i);
		expect(await failure(() => sqlRun("UPDATE debt_plans SET id = 'other' WHERE id = 'plan-ok'"))).toMatch(
			/never changes/,
		);
		expect(
			await failure(() =>
				sqlRun("UPDATE debt_plans SET status = 'active', ended_at = NULL WHERE id = 'plan-ok'"),
			),
		).toMatch(/final/);
	});
});

describe("debts.plan_id: only a card or a loan, with no bill of its own", () => {
	test("a card and a loan can be enrolled", async () => {
		await plan("plan-enrol");
		await debt("enrolled-card", { plan_id: "plan-enrol" });
		await debt("enrolled-loan", { kind: "installment", plan_id: "plan-enrol" });
		await debt("outside-card");
	});

	test("refuses another kind", async () => {
		for (const kind of ["fixed_term", "managed_plan"]) {
			expect(await failure(() => debt(`bad-${kind}`, { kind, plan_id: "plan-enrol" }))).toMatch(/debts_plan/);
		}
	});

	test("refuses an enrolled debt with a bill of its own", async () => {
		expect(
			await failure(() => debt("bad-bill", { plan_id: "plan-enrol", recurring_id: "recurring-004" })),
		).toMatch(/debts_plan/);
		expect(
			await failure(() =>
				sqlRun("UPDATE debts SET recurring_id = 'recurring-004' WHERE id = 'enrolled-card'"),
			),
		).toMatch(/debts_plan/);
	});

	test("refuses a plan that is not there", async () => {
		expect(await failure(() => debt("bad-plan", { plan_id: "nope" }))).toMatch(/FOREIGN KEY|constraint/i);
	});

	test("a debt's own bill and the plan are separate: an outside debt may keep its bill", async () => {
		await debt("outside-bill", { recurring_id: "recurring-006" });
	});
});
