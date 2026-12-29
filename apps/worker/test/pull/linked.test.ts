/** The bank pull's balances for debts (MR-551) and 529 savings (MR-567). Retirement accounts are in retirement.test.ts. */

import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import {
	collegeKidResultSchema,
	collegeResponseSchema,
	debtsResponseSchema,
	debtWriteResultSchema,
} from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { runPull } from "../../src/pull/run.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { loadSettingsKey, sealText } from "../../src/simplefin/sealed.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import { call, seedApi } from "../api/helpers.ts";
import { TEST_KEY } from "../simplefin/keys.ts";

seedApi();

const db = () => createDb(env.DB);
const epoch = (iso: string): number => Date.parse(iso) / 1000;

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

let made = 0;
const requestId = (): string => `linked-request-${String(++made).padStart(4, "0")}`;

const addDebt = async (name: string, last4: string, balanceCents = 50_000): Promise<string> => {
	const res = await call("/api/debts", {
		as: "gomez",
		method: "POST",
		body: {
			requestId: requestId(),
			debt: { name, kind: "revolving", balanceCents, aprBp: 899, minimumCents: 2_500, last4 },
		},
	});
	const result = debtWriteResultSchema.parse(await res.json());
	if (result.result !== "saved") throw new Error(JSON.stringify(result));
	return result.debtId;
};
const kid = (name: string, last4: string, balanceCents = 100_000) => ({
	name,
	birthYear: 2015,
	birthMonth: 4,
	goal: "four_year",
	balanceCents,
	balanceAsOf: "2026-12-01",
	monthlyCents: 0,
	last4,
});
const addKid = async (name: string, last4: string): Promise<string> => {
	const res = await call("/api/college/kids", {
		as: "gomez",
		method: "POST",
		body: { requestId: requestId(), kid: kid(name, last4) },
	});
	const result = collegeKidResultSchema.parse(await res.json());
	if (result.result !== "saved") throw new Error(JSON.stringify(result));
	return result.kidId;
};

const debtRow = async (id: string) => (await db().select().from(t.debts).where(eq(t.debts.id, id))).at(0);
const kidRow = async (id: string) =>
	(await db().select().from(t.collegeKids).where(eq(t.collegeKids.id, id))).at(0);
const auditCount = async () => (await db().select().from(t.auditLog)).length;

let card = "";
let loan = "";
let held = "";
let shared = "";
let sharedKid = "";
let child = "";
let blockedChild = "";

beforeAll(async () => {
	const key = await loadSettingsKey(TEST_KEY);
	if (!key.ok) throw new Error("test key");
	const sealed = await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY);
	await saveSealed(db(), sealed, "gomez", "2026-12-03T10:00:00.000Z");
	await env.DB.prepare(
		"INSERT INTO cards (id, last4, owner, created_at) VALUES ('card-test', '3141', 'gomez', '2026-12-01T00:00:00.000Z')",
	).run();
	card = await addDebt("Household Card", "3141");
	loan = await addDebt("Uses A Household Account", "7702");
	shared = await addDebt("Shares Digits", "6655");
	held = await addDebt("Paid Already", "8800");
	sharedKid = await addKid("Sample Kid Two", "6655");
	child = await addKid("Sample Kid One", "5150");
	blockedChild = await addKid("Sample Kid Three", "3141");
});

const visa = (balance = "-1234.56", day?: string) =>
	account("acct-visa", "Example Card (3141)", balance, day);
const college = (balance = "8250.00", day?: string) =>
	account("acct-529", "Example Savings (5150)", balance, day);

describe("the linked balances step of a pull", () => {
	test("does nothing in a dry run", async () => {
		await pull(bank(visa(), college()), "2026-12-03T12:00:00Z", "dry-run");
		expect(await debtRow(card)).toMatchObject({
			balanceCents: 50_000,
			balanceFromBank: false,
			bankAccountId: "",
		});
		expect(await kidRow(child)).toMatchObject({
			balanceCents: 100_000,
			balanceFromBank: false,
			bankAccountId: "",
		});
	});

	test("fills a debt as money owed, even by a household card's last 4, and a kid's 529, with no history line", async () => {
		const lines = await auditCount();
		await pull(bank(visa(), college()), "2026-12-03T13:00:00Z");
		expect(await debtRow(card)).toMatchObject({
			balanceCents: 123_456,
			balanceAsOf: "2026-12-03",
			balanceFromBank: true,
			bankAccountId: "acct-visa",
			updatedAt: "2026-12-03T13:00:00.000Z",
		});
		expect(await kidRow(child)).toMatchObject({
			balanceCents: 825_000,
			balanceAsOf: "2026-12-03",
			balanceFromBank: true,
			bankAccountId: "acct-529",
		});
		expect(await auditCount()).toBe(lines);
		const debts = debtsResponseSchema.parse(await (await call("/api/debts", { as: "morticia" })).json());
		expect(debts.snapshot.debts.find((d) => d.id === card)?.balanceCents).toBe(123_456);
		const kids = collegeResponseSchema.parse(await (await call("/api/college", { as: "morticia" })).json());
		expect(kids.snapshot.kids.find((k) => k.id === child)?.balanceFromBank).toBe(true);
		// A savings account is never found by a card's last 4.
		expect(await kidRow(blockedChild)).toMatchObject({ balanceFromBank: false, bankAccountId: "" });
	});

	test("leaves the pages' version alone when nothing changed", async () => {
		const before = [(await debtRow(card))?.updatedAt, (await kidRow(child))?.updatedAt];
		await pull(bank(visa(), college()), "2026-12-03T13:30:00Z");
		expect([(await debtRow(card))?.updatedAt, (await kidRow(child))?.updatedAt]).toEqual(before);
	});

	test("follows the bank the same day once the figure came from it", async () => {
		await pull(bank(visa("-1000.00"), college("8300.00")), "2026-12-03T14:00:00Z");
		expect((await debtRow(card))?.balanceCents).toBe(100_000);
		expect((await kidRow(child))?.balanceCents).toBe(830_000);
	});

	test("never writes over a figure typed for that day, and takes a later day's", async () => {
		await env.DB.prepare(
			`UPDATE debts SET balance_cents = 7700, balance_as_of = '2026-12-04', balance_from_bank = 0 WHERE id = '${card}'`,
		).run();
		await env.DB.prepare(
			`UPDATE college_kids SET balance_cents = 7700, balance_as_of = '2026-12-04', balance_from_bank = 0 WHERE id = '${child}'`,
		).run();
		await pull(bank(visa("-900.00", "2026-12-04"), college("9000.00", "2026-12-04")), "2026-12-04T14:00:00Z");
		expect(await debtRow(card)).toMatchObject({ balanceCents: 7_700, balanceFromBank: false });
		expect(await kidRow(child)).toMatchObject({ balanceCents: 7_700, balanceFromBank: false });
		await pull(bank(visa("-900.00", "2026-12-05"), college("9000.00", "2026-12-05")), "2026-12-05T14:00:00Z");
		expect(await debtRow(card)).toMatchObject({ balanceCents: 90_000, balanceAsOf: "2026-12-05" });
		expect(await kidRow(child)).toMatchObject({ balanceCents: 900_000, balanceAsOf: "2026-12-05" });
	});

	test("never takes a household account, and never gives one bank account to two rows", async () => {
		await pull(bank(account("acct-both", "Example (6655)", "-10.00", "2026-12-05")), "2026-12-05T15:00:00Z");
		expect(await debtRow(loan)).toMatchObject({ balanceCents: 50_000, bankAccountId: "" });
		expect(await debtRow(shared)).toMatchObject({ balanceCents: 50_000, bankAccountId: "" });
		expect(await kidRow(sharedKid)).toMatchObject({ balanceCents: 100_000, bankAccountId: "" });
	});

	test("leaves a paid off debt and a removed kid as they are", async () => {
		await env.DB.prepare(
			`UPDATE debts SET status = 'paid_off', balance_cents = 0, ended_at = '2026-12-05' WHERE id = '${held}'`,
		).run();
		await env.DB.prepare(
			`UPDATE college_kids SET archived_at = '2026-12-05T00:00:00.000Z' WHERE id = '${child}'`,
		).run();
		await pull(
			bank(account("acct-old", "Old Card (8800)", "-55.00", "2026-12-06"), college("1.00", "2026-12-06")),
			"2026-12-06T14:00:00Z",
		);
		expect(await debtRow(held)).toMatchObject({ balanceCents: 0, bankAccountId: "" });
		expect((await kidRow(child))?.balanceCents).toBe(900_000);
	});
});

describe("a 529's deposits (MR-594)", () => {
	const tx = (id: string, day: string, amount: string) => ({
		id,
		posted: epoch(`${day}T12:00:00Z`),
		amount,
		description: "Contribution",
	});
	const plan = {
		...account("acct-529-lines", "Savings Plan 5150", "8000.00"),
		transactions: [tx("c1", "2026-12-01", "250.00")],
	};
	const read = async (as: "gomez" | "morticia", id: string) => {
		const res = await call("/api/college", { as });
		return collegeResponseSchema.parse(await res.json()).snapshot.kids.find((k) => k.id === id);
	};

	test("are kept from the pull that links the account, and only the admin is sent the lines", async () => {
		const id = await addKid("Kid Lines", "5150");
		await pull(bank(plan), "2026-12-03T15:00:00Z");
		const stored = await db().select().from(t.depositLines).where(eq(t.depositLines.holderId, id));
		expect(stored.map((line) => [line.bankLineId, line.cents])).toEqual([["c1", 25_000]]);
		const admin = await read("gomez", id);
		expect(admin?.deposits).toMatchObject({ soFarCents: 25_000 });
		expect(admin?.bankLines).toEqual([
			{ day: "2026-12-01", cents: 25_000, text: "Contribution", counted: true },
		]);
		const member = await read("morticia", id);
		expect(member?.deposits).toEqual(admin?.deposits);
		expect(member).not.toHaveProperty("bankLines");
		// Another last 4 is another account: the old one's lines go with it.
		const page = collegeResponseSchema.parse(await (await call("/api/college", { as: "gomez" })).json());
		const basis = page.meta[id]?.basis;
		const res = await call(`/api/college/kids/${id}`, {
			as: "gomez",
			method: "PATCH",
			body: { requestId: requestId(), basis, kid: kid("Kid Lines", "9999") },
		});
		expect(collegeKidResultSchema.parse(await res.json()).result).toBe("saved");
		const moved = await read("gomez", id);
		expect(moved).not.toHaveProperty("deposits");
		expect(moved).not.toHaveProperty("bankLines");
	});
});
