import { env } from "cloudflare:workers";
import { parseIsoDate } from "@home-budget/core";
import { debtsResponseSchema, debtWriteResultSchema } from "@home-budget/core/wire";
import { describe, expect, test } from "vitest";
import { createDb } from "../../src/db/index.ts";
import { entryRows } from "../../src/db/map.ts";
import * as t from "../../src/db/schema.ts";
import { call, client, ok, seedApi } from "./helpers.ts";

seedApi();

// The demo's today is Thu Dec 3. The seeded family loan owes $13,000.00 as of Dec 1, and "Fester loan" is its Money movements Match.
let lines = 0;
async function addEntry(date: string, amountCents: number, note: string): Promise<void> {
	lines += 1;
	const stamp = "2026-12-02T12:00:00.000Z";
	const rows = entryRows({
		id: `loan-tag-${String(lines)}`,
		date: parseIsoDate(date),
		amountCents,
		status: "posted",
		source: "bank",
		confirmed: true,
		note,
		owner: "household",
		parts: [],
		createdAt: stamp,
		updatedAt: stamp,
	});
	await createDb(env.DB).insert(t.entries).values(rows.entry);
}

const owed = async (now?: string): Promise<number> => {
	const res = await call("/api/balances", { as: "morticia", ...(now === undefined ? {} : { now }) });
	expect(res.status).toBe(200);
	return ((await res.json()) as { owedToFamilyCents: number }).owedToFamilyCents;
};
const debtsRead = async (now?: string) => {
	const res = await call("/api/debts", { as: "gomez", ...(now === undefined ? {} : { now }) });
	return debtsResponseSchema.parse(await res.json());
};
const loanOf = async (now?: string) => {
	const read = await debtsRead(now);
	const debt = read.snapshot.debts.find((d) => d.tracksFamilyLoan === true);
	const row = read.page.active.find((r) => r.id === debt?.id);
	if (debt === undefined || row === undefined) throw new Error("no family loan");
	return { read, debt, row };
};

const LATER = "2026-12-10T15:00:00Z";

describe("the family loan with a tag (MR-137, MR-485)", () => {
	test("adding a tag saves, and the number owed does not move", async () => {
		await addEntry("2026-12-02", -25_000, "Fester loan");
		// Logged today, before the tag exists: the words read it, so it is already in the number the form shows.
		await addEntry("2026-12-03", -7_000, "Fester loan #uncle");
		const { read, debt } = await loanOf();
		expect(await owed()).toBe(1_268_000);
		const res = await call("/api/debts/" + debt.id, {
			as: "gomez",
			method: "PATCH",
			body: {
				requestId: "loan-tag-save-0001",
				basis: read.meta[debt.id]?.basis ?? "",
				debt: {
					name: debt.name,
					kind: "informal",
					balanceCents: debt.balanceCents,
					minimumCents: 0,
					tracksFamilyLoan: true,
					tag: "uncle",
				},
			},
		});
		expect(debtWriteResultSchema.parse(await res.json()).result).toBe("saved");
		expect(await owed()).toBe(1_268_000);
		const after = await loanOf();
		expect(after.debt).toMatchObject({ tag: "uncle", balanceCents: 1_268_000, balanceAsOf: "2026-12-03" });
		expect(after.row).toMatchObject({
			tagText: "#uncle",
			asOfText: "Balance as of Dec 3, 2026 plus tagged Ledger lines",
		});
		expect(after.row.tagHelp).toContain("never twice");
	});

	test("tagged lines and Money movements lines both move it, and a line both read counts once", async () => {
		// On the typed day a line only the tag reads counts (as for any debt); a line the words read is already in the number.
		await addEntry("2026-12-03", -10_000, "Venmo #uncle");
		await addEntry("2026-12-03", -5_000, "Fester loan");
		expect(await owed()).toBe(1_258_000);
		await addEntry("2026-12-04", -2_000, "Fester loan #uncle");
		await addEntry("2026-12-04", -1_000, "Fester loan");
		await addEntry("2026-12-04", 4_000, "Borrowed again #uncle");
		expect(await owed(LATER)).toBe(1_259_000);
	});

	test("the Debts page, the dashboard card and its snapshot agree", async () => {
		expect((await loanOf(LATER)).debt.balanceCents).toBe(1_259_000);
		const c = client("gomez", { now: LATER });
		const dash = await c.api.dashboard.$get({ query: {} });
		expect(ok(dash, await dash.json()).widgets.find((w) => w.id === "owed-to-family")?.data).toEqual({
			cents: 1_259_000,
		});
		const res = await c.api.snapshot.dashboard.$get({ query: {} });
		const snap = ok(res, await res.json());
		expect(
			snap.familyLoanMoves
				?.filter((m) => m.onTypedDay === true)
				.map((m) => m.cents)
				.sort((a, b) => a - b),
		).toEqual([-10_000, 4_000]);
	});
});
