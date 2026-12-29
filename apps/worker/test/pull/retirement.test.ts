/** The bank pull's retirement step (MR-549): after a live pull is saved, and never able to break or change it. */

import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { RETIREMENT_NOT_UPDATED, runPull } from "../../src/pull/run.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { loadSettingsKey, sealText } from "../../src/simplefin/sealed.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import { seedApi } from "../api/helpers.ts";
import { TEST_KEY } from "../simplefin/keys.ts";

seedApi();

const db = () => createDb(env.DB);
const epoch = (iso: string): number => Date.parse(iso) / 1000;

beforeAll(async () => {
	const key = await loadSettingsKey(TEST_KEY);
	if (!key.ok) throw new Error("test key");
	const sealed = await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY);
	await saveSealed(db(), sealed, "gomez", "2026-12-03T10:00:00.000Z");
});

const account = (id: string, name: string, balance: string, day = "2026-12-03") => ({
	id,
	name,
	balance,
	"balance-date": epoch(`${day}T13:00:00Z`),
	transactions: [],
});

const household = [
	{ ...account("acct-checking", "Everyday Checking", "1234.56"), "available-balance": "1200.00" },
	account("acct-savings", "Vault Savings 7702", "5000.00"),
	account("acct-trust", "Vault Savings 9903", "900.00"),
];

const bank =
	(...accounts: object[]): Fetch =>
	() =>
		Promise.resolve(new Response(JSON.stringify({ errlist: [], accounts: [...household, ...accounts] })));

const pull = (send: Fetch, at: string, mode: "live" | "dry-run" = "live") =>
	runPull(db(), mode, new Date(at), { settingsKey: TEST_KEY, send });

const balances = (accountId: string) =>
	db().select().from(t.retirementBalances).where(eq(t.retirementBalances.accountId, accountId));
const linked = async (id: string) =>
	(await db().select().from(t.retirementAccounts).where(eq(t.retirementAccounts.id, id))).at(0)
		?.bankAccountId;
const plan = (balance: string, day?: string) => account("acct-plan", "Brokerage (0042)", balance, day);

describe("the retirement step of a pull", () => {
	test("does nothing in a dry run", async () => {
		const before = await balances("ret-001");
		await pull(bank(plan("130000.00")), "2026-12-03T12:00:00Z", "dry-run");
		expect(await balances("ret-001")).toEqual(before);
		expect(await linked("ret-001")).toBe("");
	});

	test("adds no line to the change history: a balance from the bank is not a change anyone made", async () => {
		const count = async () =>
			(await db().select().from(t.auditLog).where(eq(t.auditLog.tableName, "retirement_balances"))).length;
		const before = await count();
		await pull(bank(plan("129000.00", "2026-12-02")), "2026-12-03T12:30:00Z");
		expect(await count()).toBe(before);
	});

	test("fills the account with the last 4 and remembers the bank account", async () => {
		const line = await pull(bank(plan("130000.00")), "2026-12-03T13:00:00Z");
		expect(line).not.toContain("Retirement");
		expect(await linked("ret-001")).toBe("acct-plan");
		expect((await balances("ret-001")).map((b) => [b.asOf, b.cents, b.source])).toContainEqual([
			"2026-12-03",
			13_000_000,
			"bank",
		]);
	});

	test("a typed figure for a day wins over the bank's for that day", async () => {
		await env.DB.prepare(
			"UPDATE retirement_balances SET cents = 12345600, source = 'manual' WHERE account_id = 'ret-001' AND as_of = '2026-12-03'",
		).run();
		await pull(bank(plan("130000.00")), "2026-12-03T13:30:00Z");
		const today = (await balances("ret-001")).filter((b) => b.asOf === "2026-12-03");
		expect(today.map((b) => [b.cents, b.source])).toEqual([[12_345_600, "manual"]]);
		await env.DB.prepare(
			"UPDATE retirement_balances SET cents = 13000000, source = 'bank' WHERE account_id = 'ret-001' AND as_of = '2026-12-03'",
		).run();
	});

	test("never takes a card's account, whatever its last 4", async () => {
		await env.DB.prepare("UPDATE retirement_accounts SET last4 = '3141' WHERE id = 'ret-002'").run();
		await env.DB.prepare(
			"INSERT INTO cards (id, last4, owner, created_at) VALUES ('card-test', '3141', 'gomez', '2026-12-01T00:00:00.000Z')",
		).run();
		const before = await balances("ret-002");
		await pull(bank(account("acct-visa", "Visa (3141)", "0.00")), "2026-12-03T13:45:00Z");
		expect(await balances("ret-002")).toEqual(before);
		expect(await linked("ret-002")).toBe("");
	});

	test("replaces the same day's figure", async () => {
		await pull(bank(plan("130000.00")), "2026-12-03T14:00:00Z");
		await pull(bank(plan("131000.00")), "2026-12-03T15:00:00Z");
		const today = (await balances("ret-001")).filter((b) => b.asOf === "2026-12-03");
		expect(today.map((b) => b.cents)).toEqual([13_100_000]);
	});

	test("never takes an account the household's own Accounts use", async () => {
		await env.DB.prepare("UPDATE retirement_accounts SET last4 = '7702' WHERE id = 'ret-002'").run();
		const before = await balances("ret-002");
		await pull(bank(), "2026-12-03T16:00:00Z");
		expect(await balances("ret-002")).toEqual(before);
		expect(await linked("ret-002")).toBe("");
	});

	test("can't break or change the pull: a failure is said in words and the pull stays saved", async () => {
		await env.DB.prepare(
			"CREATE TRIGGER test_retirement_fails BEFORE INSERT ON retirement_balances BEGIN SELECT RAISE(ABORT, 'secret 99999'); END",
		).run();
		try {
			const line = await pull(bank(plan("140000.00", "2026-12-04")), "2026-12-04T15:00:00Z");
			expect(line.endsWith(RETIREMENT_NOT_UPDATED)).toBe(true);
			expect(line).toMatch(/Pulled the bank \(live\)/);
			expect(line).not.toContain("99999");
			expect(line).not.toContain("140000");
			const run = (
				await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.id, "run-20261204T150000000Z"))
			).at(0);
			expect(run?.outcome).toBe("ok");
			const health = (await db().select().from(t.jobHealth)).at(0);
			expect(health?.lastError).toBeNull();
			expect((await balances("ret-001")).filter((b) => b.asOf === "2026-12-04")).toEqual([]);
		} finally {
			await env.DB.prepare("DROP TRIGGER test_retirement_fails").run();
		}
	});

	test("leaves an account alone while its bank login has trouble", async () => {
		const before = await balances("ret-001");
		const send: Fetch = () =>
			Promise.resolve(
				new Response(
					JSON.stringify({
						errlist: [{ code: "con.auth", msg: "x", conn_id: "c-plan" }],
						accounts: [
							...household.map((a) => ({ ...a, conn_id: "c-home" })),
							{ ...plan("999999.00", "2026-12-04"), conn_id: "c-plan" },
						],
					}),
				),
			);
		await pull(send, "2026-12-04T13:00:00Z");
		expect(await balances("ret-001")).toEqual(before);
	});
});
