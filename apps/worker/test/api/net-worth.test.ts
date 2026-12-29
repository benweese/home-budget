import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	dashboardSnapshotSchema,
	debtsResponseSchema,
	netWorthViewSchema,
	retirementResponseSchema,
} from "@home-budget/core/wire";
import type { NetWorthView } from "@home-budget/core";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 (15:00 UTC).
const read = async (as: Who = "gomez", now?: string): Promise<NetWorthView> => {
	const res = await call("/api/net-worth", { as, ...(now === undefined ? {} : { now }) });
	expect(res.status).toBe(200);
	return netWorthViewSchema.parse(await res.json());
};

const group = (view: NetWorthView, name: string): number | undefined =>
	view.groups.find((g) => g.group === name)?.cents;

const run = (sql: string, ...binds: unknown[]) =>
	env.DB.prepare(sql)
		.bind(...binds)
		.run();

const recorded = (kind: string, itemId: string, day: string, cents: number) =>
	run(
		"INSERT INTO balance_history (kind, item_id, day, cents, as_of, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
		kind,
		itemId,
		day,
		cents,
		day,
		`${day}T22:00:00.000Z`,
	);

describe("GET /api/net-worth (MR-640)", () => {
	test("is for both people, and they get the same figures", async () => {
		expect(await read("morticia")).toEqual(await read("gomez"));
		expect((await refused(await call("/api/net-worth"))).status).toBe(401);
	});

	test("adds up the same balances the other pages show", async () => {
		const view = await read();
		const dashboard = dashboardSnapshotSchema.parse(
			await (await call("/api/snapshot/dashboard", { as: "gomez" })).json(),
		);
		const debts = debtsResponseSchema.parse(await (await call("/api/debts", { as: "gomez" })).json());
		const retirement = retirementResponseSchema.parse(
			await (await call("/api/retirement", { as: "gomez" })).json(),
		);
		const savings = await env.DB.prepare(
			"SELECT balance_cents AS cents FROM accounts WHERE role = 'savings' AND archived_at IS NULL",
		).first<{ cents: number }>();
		expect(group(view, "checking")).toBe(dashboard.ledger.openingCents);
		expect(group(view, "savings")).toBe(savings?.cents);
		const owed = debts.snapshot.debts.filter((d) => d.status === "active").map((d) => d.balanceCents);
		expect(group(view, "debt")).toBe(-owed.reduce((a, b) => a + b, 0));
		const saved = retirement.snapshot.accounts.flatMap((a) =>
			a.balance === undefined ? [] : [a.balance.cents],
		);
		expect(saved.length).toBeGreaterThan(0);
		expect(group(view, "retirement")).toBe(saved.reduce((a, b) => a + b, 0));
		expect(view.totalCents).toBe(view.groups.reduce((total, g) => total + g.cents, 0));
	});

	test("has only today before anything was recorded", async () => {
		const view = await read();
		expect(view.points.map((p) => p.label)).toEqual(["Today"]);
		expect(view.change).toBeUndefined();
	});

	test("shows the recorded days and the change since the first", async () => {
		const debt = await env.DB.prepare(
			"SELECT id FROM debts WHERE ended_at IS NULL ORDER BY id LIMIT 1",
		).first<{ id: string }>();
		const id = debt?.id ?? "";
		await recorded("debt", id, "2026-11-30", 900_000);
		const view = await read();
		expect(view.points.map((p) => [p.day, p.label])).toEqual([
			["2026-11-30", "Nov 30"],
			["2026-12-03", "Today"],
		]);
		expect(view.points.at(0)?.note).toContain("Not counting");
		expect(view.change?.sinceLabel).toBe("Nov 30");
		expect(view.change?.leftOut).toContain("had no balance then");
	});

	test("names an account with no balance instead of counting it as nothing", async () => {
		const before = await read();
		await run("UPDATE accounts SET balance_cents = NULL, balance_as_of = NULL WHERE role = 'savings'");
		const view = await read();
		expect(group(view, "savings")).toBeUndefined();
		expect(view.missing).toContain("Savings");
		expect(view.totalCents).toBe(before.totalCents - (group(before, "savings") ?? 0));
	});

	test("counts an old balance and says it is old", async () => {
		const view = await read("gomez", "2027-03-01T15:00:00Z");
		expect(view.old).toContain("Old balances, still counted:");
		expect(view.old).toContain("Checking");
	});

	test("never counts the mortgage trust account", async () => {
		const before = await read();
		const changed = await run("UPDATE accounts SET balance_cents = 12345600 WHERE role = 'trust'");
		if (changed.meta.changes === 0) {
			await run(
				"INSERT INTO accounts (id, role, last4, bank_account_id, words, balance_cents, balance_as_of, created_at) VALUES ('account-trust-x', 'trust', ?, 'acct-x', '[]', 12345600, '2026-12-03T15:00:00.000Z', '2026-12-01T15:00:00.000Z')",
				["9", "9", "0", "1"].join(""),
			);
		}
		expect((await read()).totalCents).toBe(before.totalCents);
	});
});
