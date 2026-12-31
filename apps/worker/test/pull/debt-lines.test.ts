/** The lines a live pull keeps from a debt's own account, and what is made of them (MR-620 to MR-624). */

import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { debtsResponseSchema, debtWriteResultSchema, flagsViewSchema } from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { postDebtAlerts } from "../../src/jobs/debt-alerts.ts";
import { loadDebtBank } from "../../src/api/debt-bank-data.ts";
import { saveDebtBankLines } from "../../src/pull/debt-lines.ts";
import { runPull } from "../../src/pull/run.ts";
import type { BankAccount, Fetch } from "../../src/simplefin/client.ts";
import { loadSettingsKey, sealText } from "../../src/simplefin/sealed.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import { call, seedApi } from "../api/helpers.ts";
import { TEST_KEY } from "../simplefin/keys.ts";

seedApi();

const db = () => createDb(env.DB);
const HOOK = `https://discord.com/api/webhooks/${"7".repeat(18)}/${"r".repeat(40)}`;
const epoch = (day: string): number => Date.parse(`${day}T18:00:00Z`) / 1000;
const line = (id: string, day: string, amount: string, description: string) => ({
	id,
	posted: epoch(day),
	amount,
	description,
});
const account = (id: string, name: string, day: string, transactions: object[]) => ({
	id,
	name,
	balance: "-400.00",
	"balance-date": epoch(day),
	transactions,
});
const checking = { ...account("acct-checking", "Everyday Checking", "2026-12-03", []), balance: "1234.56" };
const bank =
	(...accounts: object[]): Fetch =>
	() =>
		Promise.resolve(new Response(JSON.stringify({ errlist: [], accounts: [checking, ...accounts] })));
const pull = (send: Fetch, at: string, mode: "live" | "dry-run" = "live") =>
	runPull(db(), mode, new Date(at), { settingsKey: TEST_KEY, send });

let made = 0;
const addDebt = async (name: string, last4: string): Promise<string> => {
	const res = await call("/api/debts", {
		as: "gomez",
		method: "POST",
		body: {
			requestId: `debt-lines-request-${String(++made)}`,
			debt: { name, kind: "revolving", balanceCents: 50_000, aprBp: 899, minimumCents: 2_500, last4 },
		},
	});
	const result = debtWriteResultSchema.parse(await res.json());
	if (result.result !== "saved") throw new Error(JSON.stringify(result));
	return result.debtId;
};

let closed = "";
let open = "";

beforeAll(async () => {
	const key = await loadSettingsKey(TEST_KEY);
	if (!key.ok) throw new Error("test key");
	const sealed = await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY);
	await saveSealed(db(), sealed, "gomez", "2026-12-03T10:00:00.000Z");
	closed = await addDebt("Plan Card", "4242");
	open = await addDebt("Open Card", "4343");
	await env.DB.prepare(
		"INSERT INTO debt_plans (id, name, created_by, created_at, updated_at) VALUES ('plan-lines', 'Example Counseling', 'gomez', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
	).run();
	await env.DB.prepare(
		`UPDATE debts SET plan_id = 'plan-lines', agency_day = 10, agency_payoff_date = '2029-01-01' WHERE id = '${closed}'`,
	).run();
});

const lines = [
	line("l-pay", "2026-12-03", "25.00", "PAYMENT RECEIVED"),
	line("l-buy", "2026-12-03", "-12.99", "DEMO STREAMING CLUB"),
	line("l-int", "2026-12-03", "-3.10", "INTEREST CHARGE"),
	{ id: "l-pending", posted: 0, pending: true, amount: "-9.00", description: "PENDING THING" },
];
const both = (day: string, extra: object[] = []) =>
	bank(
		account("acct-plan", "Example Card (4242)", day, [...lines, ...extra]),
		account("acct-open", "Example Card (4343)", day, lines),
	);

const kept = async (debtId: string) =>
	(await db().select().from(t.debtBankLines).where(eq(t.debtBankLines.debtId, debtId)))
		.map((row) => row.bankLineId)
		.sort();
const watch = async (debtId: string) =>
	(await db().select().from(t.debtBankWatch).where(eq(t.debtBankWatch.debtId, debtId))).at(0);
const ledgerCount = async () => (await db().select().from(t.entries)).length;

describe("the debt lines step of a pull", () => {
	test("keeps nothing in a dry run", async () => {
		await pull(both("2026-12-03"), "2026-12-03T19:00:00Z", "dry-run");
		expect(await db().select().from(t.debtBankLines)).toEqual([]);
		expect(await db().select().from(t.debtBankWatch)).toEqual([]);
	});

	test("keeps a closed card's purchases, an open card's payments and charges only, and nothing pending or in the Ledger", async () => {
		const before = await ledgerCount();
		await pull(both("2026-12-03"), "2026-12-03T20:00:00Z");
		expect(await kept(closed)).toEqual(["l-buy", "l-int", "l-pay"]);
		expect(await kept(open)).toEqual(["l-int", "l-pay"]);
		expect(await watch(closed)).toMatchObject({
			bankAccountId: "acct-plan",
			since: "2026-12-03",
			through: "2026-12-03",
		});
		expect(await ledgerCount()).toBe(before);
	});

	test("a later pull updates a line in place", async () => {
		await pull(
			both("2026-12-04", [line("l-pay", "2026-12-03", "25.00", "PAYMENT THANK YOU")]),
			"2026-12-04T20:00:00Z",
		);
		expect(await kept(closed)).toEqual(["l-buy", "l-int", "l-pay"]);
		const row = (
			await db().select().from(t.debtBankLines).where(eq(t.debtBankLines.bankLineId, "l-pay"))
		).find((r) => r.debtId === closed);
		expect(row?.description).toBe("PAYMENT THANK YOU");
		expect(await watch(closed)).toMatchObject({ since: "2026-12-03", through: "2026-12-04" });
	});

	test("the Debts page and the flags say what the lines show", async () => {
		const now = "2026-12-04T21:00:00Z";
		const res = await call("/api/debts", { as: "morticia", now });
		const debts = debtsResponseSchema.parse(await res.json());
		const row = debts.page.active.find((r) => r.id === closed);
		expect(row?.watch.newCharges).toEqual([expect.stringContaining("DEMO STREAMING CLUB")]);
		expect(row?.watch.chargesText).toContain("$3.10");
		expect(debts.page.active.find((r) => r.id === open)?.watch.newCharges).toEqual([]);
		const flags = flagsViewSchema.parse(await (await call("/api/flags", { as: "morticia", now })).json());
		expect(flags.flags.map((f) => f.rule)).toContain("closed-card-charge");
		expect(flags.flags.map((f) => f.rule)).not.toContain("debt-payment");
	});
});

describe("the missed payment ping", () => {
	const sent: string[] = [];
	const send: Fetch = (_url, init) => {
		sent.push(typeof init.body === "string" ? init.body : "");
		return Promise.resolve(new Response(null, { status: 204 }));
	};
	// The Dec 10 pay day is more than 5 days past, with the bank current and nothing paid in its window.
	const late = new Date("2026-12-18T18:00:00Z");

	beforeAll(async () => {
		await db().delete(t.debtBankLines).where(eq(t.debtBankLines.bankLineId, "l-pay"));
		await db()
			.update(t.debtBankWatch)
			.set({ since: "2026-12-05", paySince: "2026-12-05", through: "2026-12-18" })
			.where(eq(t.debtBankWatch.debtId, closed));
	});

	test("is off without a webhook and waits for daytime", async () => {
		expect(await postDebtAlerts(db(), undefined, late, send)).toBe("off");
		expect(await postDebtAlerts(db(), HOOK, new Date("2026-12-18T08:00:00Z"), send)).toBe("not-now");
		expect(sent).toEqual([]);
	});

	test("says nothing when Discord refuses, and tries again", async () => {
		const refuse: Fetch = () => Promise.resolve(new Response(null, { status: 500 }));
		expect(await postDebtAlerts(db(), HOOK, late, refuse)).toBe("failed");
		expect((await watch(closed))?.alertedDue).toBeNull();
	});

	test("posts a missed pay day once", async () => {
		expect(await postDebtAlerts(db(), HOOK, late, send)).toBe("sent");
		expect(sent).toHaveLength(1);
		expect(sent[0]).toContain("Plan Card");
		expect(sent[0]).toContain("$25.00");
		expect((await watch(closed))?.alertedDue).toBe("2026-12-10");
		expect(await postDebtAlerts(db(), HOOK, late, send)).toBe("none");
		expect(sent).toHaveLength(1);
	});
});

describe("a debt linked to another account", () => {
	test("starts over", async () => {
		await env.DB.prepare(`UPDATE debts SET bank_account_id = 'acct-new' WHERE id = '${open}'`).run();
		await pull(
			bank(
				account("acct-new", "Example Card (4343)", "2026-12-19", [
					line("n-int", "2026-12-19", "-1.00", "INTEREST CHARGE"),
				]),
			),
			"2026-12-19T20:00:00Z",
		);
		expect(await kept(open)).toEqual(["n-int"]);
		expect(await watch(open)).toMatchObject({ bankAccountId: "acct-new", since: "2026-12-19" });
	});
});

describe("the step on its own", () => {
	const day = parseIsoDate;
	let card = "";
	const tx = (id: string, posted: string, amountCents = 100, pending = false) => ({
		id,
		posted: day(posted),
		amountCents,
		description: "PAYMENT",
		pending,
	});
	const run = (
		from: string,
		today: string,
		transactions: BankAccount["transactions"],
		over: { balanceDate?: string; errored?: boolean } = {},
	) =>
		saveDebtBankLines(db(), {
			accounts: [
				{
					id: "acct-own",
					name: "Own",
					balanceCents: 0,
					availableCents: null,
					balanceDate: day(over.balanceDate ?? today),
					transactions,
				},
			],
			errored: new Set(over.errored === true ? ["acct-own"] : []),
			from: day(from),
			today: day(today),
		});

	beforeAll(async () => {
		card = await addDebt("Own Card", "4545");
		await env.DB.prepare(`UPDATE debts SET bank_account_id = 'acct-own' WHERE id = '${card}'`).run();
	});

	test("skips an account the bank reported a problem with", async () => {
		await run("2027-01-01", "2027-01-10", [tx("o-1", "2027-01-09")], { errored: true });
		expect(await watch(card)).toBeUndefined();
	});

	test("is only as current as the bank's own balance date, and leaves pending lines out", async () => {
		await run("2027-01-01", "2027-01-10", [tx("o-1", "2027-01-07"), tx("o-2", "2027-01-07", 100, true)], {
			balanceDate: "2027-01-08",
		});
		expect(await watch(card)).toMatchObject({ since: "2027-01-10", through: "2027-01-08" });
		expect(await kept(card)).toEqual(["o-1"]);
	});

	test("never moves back, and moves the payment checks past days that were never read", async () => {
		await run("2027-01-01", "2027-01-11", [], { balanceDate: "2027-01-05" });
		expect(await watch(card)).toMatchObject({ paySince: "2027-01-10", through: "2027-01-08" });
		await run("2027-02-01", "2027-02-20", []);
		expect(await watch(card)).toMatchObject({
			since: "2027-01-10",
			paySince: "2027-02-11",
			through: "2027-02-20",
		});
	});

	test("keeps more lines than one statement holds", async () => {
		const many = Array.from({ length: 45 }, (_, i) => tx(`m-${String(i)}`, "2027-02-19"));
		await run("2027-02-01", "2027-02-20", many);
		await run("2027-02-01", "2027-02-20", many);
		expect(await kept(card)).toHaveLength(46);
	});

	test("reads back far enough for a year of pay days", async () => {
		await run("2027-02-01", "2027-02-20", [tx("old-2025", "2025-12-15"), tx("jan-2027", "2027-01-02")]);
		const read = async (today: string) =>
			(await loadDebtBank(db(), day(today)))[card]?.lines.map((l) => l.id) ?? [];
		expect(await read("2027-01-19")).toContain("old-2025");
		const late = await read("2027-12-01");
		expect(late).toContain("jan-2027");
		expect(late).not.toContain("old-2025");
	});

	test("restarts the payment checks when the amount changes, and new charges when it joins a plan", async () => {
		const shown = async () => (await loadDebtBank(db(), day("2027-03-01")))[card];
		await env.DB.prepare(`UPDATE debts SET minimum_cents = 3000 WHERE id = '${card}'`).run();
		expect(await shown()).toMatchObject({ since: "2027-01-10", paymentsSince: "2027-03-01" });
		await run("2027-02-15", "2027-03-02", [{ ...tx("buy", "2027-02-20", -500), description: "A SHOP" }]);
		expect(await watch(card)).toMatchObject({ since: "2027-01-10", paySince: "2027-03-02" });
		await env.DB.prepare(
			`INSERT INTO debt_bank_lines (debt_id, bank_line_id, day, amount_cents, description) VALUES ('${card}', 'buy', '2027-02-20', -500, 'A SHOP')`,
		).run();
		// Kept from when it was in a plan, say: a debt in none shows no purchases.
		expect((await shown())?.lines.map((l) => l.id)).not.toContain("buy");
		await env.DB.prepare(`UPDATE debts SET plan_id = 'plan-lines' WHERE id = '${card}'`).run();
		expect(await shown()).toMatchObject({ since: "2027-03-01", paymentsSince: "2027-03-01" });
		await run("2027-02-20", "2027-03-05", []);
		expect(await watch(card)).toMatchObject({ since: "2027-03-05", paySince: "2027-03-05" });
	});

	test("shows nothing once the debt is linked somewhere else", async () => {
		await env.DB.prepare(`UPDATE debts SET bank_account_id = 'acct-other' WHERE id = '${card}'`).run();
		expect((await loadDebtBank(db(), day("2027-02-20")))[card]).toBeUndefined();
	});
});
