import { env } from "cloudflare:workers";
import { eq, isNull } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { entryMovement, type MovementKind, type MovementRow } from "@home-budget/core";
import { loadHousehold } from "../../src/api/load.ts";
import { entryMortgageKind } from "../../src/api/model.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { runPull } from "../../src/pull/run.ts";
import { sealText, loadSettingsKey } from "../../src/simplefin/sealed.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { seedApi } from "../api/helpers.ts";

seedApi();

const db = () => createDb(env.DB);
const NOW = new Date("2026-12-03T15:00:00Z");
const epoch = (iso: string): number => Date.parse(iso) / 1000;

/** The bank says these checking lines (all posted Dec 2); the two other accounts have none. */
function answer(lines: readonly (readonly [string, string, string])[]): Fetch {
	const body = {
		errlist: [],
		accounts: [
			{
				id: "acct-checking",
				name: "Everyday Checking",
				balance: "1234.56",
				"balance-date": epoch("2026-12-03T13:00:00Z"),
				transactions: lines.map(([id, amount, description]) => ({
					id,
					posted: epoch("2026-12-02T17:00:00Z"),
					amount,
					description,
					pending: false,
				})),
			},
			{
				id: "acct-savings",
				name: "Vault Savings 7702",
				balance: "5000.00",
				"balance-date": epoch("2026-12-03T13:00:00Z"),
				transactions: [],
			},
			{
				id: "acct-trust",
				name: "Vault Savings 9903",
				balance: "900.00",
				"balance-date": epoch("2026-12-03T13:00:00Z"),
				transactions: [],
			},
		],
	};
	return () => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}

/** Every line the bank has shown so far: a pull that leaves one out would pair a new line with it by name. */
const shown: (readonly [string, string, string])[] = [];
async function pull(at: string, lines: readonly (readonly [string, string, string])[]): Promise<void> {
	shown.push(...lines);
	await runPull(db(), "live", new Date(at), { settingsKey: TEST_KEY, send: answer(shown) });
}
const added = async (note: string) =>
	(await db().select().from(t.entries).where(eq(t.entries.note, note))).at(0);
const row = async (match: string) =>
	(await db().select().from(t.moneyMovements).where(eq(t.moneyMovements.match, match))).at(0);

describe("a live pull reads the Money movements table each run", () => {
	test("connects, then the seeded rows make a movement of the lines they fit", async () => {
		const key = await loadSettingsKey(TEST_KEY);
		if (!key.ok) throw new Error("test key");
		await saveSealed(
			db(),
			await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY),
			"gomez",
			NOW.toISOString(),
		);
		await pull("2026-12-03T16:00:00Z", [
			["m1", "-10.00", "Coffin Cash sent"],
			["m2", "-25.00", "Fester loan"],
		]);
		expect(await added("Coffin Cash")).toMatchObject({ movementKind: "allowance", merchant: "allowance" });
		expect(await added("Fester loan")).toMatchObject({
			movementKind: "family loan payback",
			merchant: "family loan payback",
		});
	});

	test("a row edited in the table changes the next pull's reading of the same words", async () => {
		await db()
			.update(t.moneyMovements)
			.set({ moneyOut: "savings out" })
			.where(eq(t.moneyMovements.match, "Fester loan"));
		await pull("2026-12-03T17:00:00Z", [["m3", "-26.00", "Fester loan"]]);
		const entries = await db().select().from(t.entries).where(eq(t.entries.note, "Fester loan"));
		expect(entries.map((e) => [e.amountCents, e.movementKind])).toEqual([
			[-2_500, "family loan payback"],
			[-2_600, "savings out"],
		]);
	});

	test("an archived row is ignored: the words are an ordinary merchant again", async () => {
		const gone = await row("Coffin Cash");
		expect(gone?.archivedAt).toBeNull();
		await db()
			.update(t.moneyMovements)
			.set({ archivedAt: "2026-12-03T17:30:00.000Z" })
			.where(eq(t.moneyMovements.id, gone?.id ?? ""));
		await pull("2026-12-03T18:00:00Z", [["m4", "-11.00", "Coffin Cash sent"]]);
		const entries = await db().select().from(t.entries).where(eq(t.entries.amountCents, -1_100));
		expect(entries).toHaveLength(1);
		expect(entries[0]?.movementKind).toBeNull();
		expect((await loadHousehold(db())).movementRows.map((r) => r.match)).not.toContain("Coffin Cash");
	});

	test("with no rows at all nothing is a movement (the seed and the import carry the rows, code holds none)", async () => {
		const rows = await db().select().from(t.moneyMovements);
		await db()
			.update(t.moneyMovements)
			.set({ archivedAt: "2026-12-03T18:30:00.000Z" })
			.where(isNull(t.moneyMovements.archivedAt));
		expect(rows.length).toBeGreaterThan(0);
		expect((await loadHousehold(db())).movementRows).toEqual([]);
		await pull("2026-12-03T19:00:00Z", [["m5", "-27.00", "Fester loan"]]);
		const entries = await db().select().from(t.entries).where(eq(t.entries.amountCents, -2_700));
		expect(entries).toHaveLength(1);
		expect(entries[0]?.movementKind).toBeNull();
	});

	test("a new row with a tag word makes a tagged note a movement for core's entry reading", async () => {
		await db().insert(t.moneyMovements).values({
			id: "movement-tag",
			match: "#cousin",
			moneyOut: "family loan payback",
			createdAt: "2026-12-03T19:30:00.000Z",
		});
		const household = await loadHousehold(db());
		expect(household.movementRows).toEqual([{ match: "#cousin", moneyOut: "family loan payback" }]);
		const note = { note: "Venmo - birthday #cousin", amountCents: -2_000 };
		expect(entryMovement(note, household.movementRows)).toBe("family loan payback");
		expect(entryMovement({ ...note, amountCents: 2_000 }, household.movementRows)).toBeUndefined();
	});

	test("a tag-only Match writes the kind's name as the note, and the next pull does not add the line again", async () => {
		await pull("2026-12-03T20:00:00Z", [["m6", "-20.00", "Memo #cousin"]]);
		const first = await db().select().from(t.entries).where(eq(t.entries.amountCents, -2_000));
		expect(first.map((e) => [e.note, e.movementKind])).toEqual([
			["Family loan payback", "family loan payback"],
		]);
		// The bank shows the same line again (every later pull does), next to a new one.
		await pull("2026-12-03T21:00:00Z", [["m7", "-21.00", "Memo #cousin"]]);
		const again = await db().select().from(t.entries).where(eq(t.entries.amountCents, -2_000));
		expect(again.map((e) => e.id)).toEqual(first.map((e) => e.id));
		expect(await db().select().from(t.entries).where(eq(t.entries.amountCents, -2_100))).toHaveLength(1);
	});

	test("what an entry is to the mortgage pot: the saved kind, else the note's words, tags included", () => {
		const rows: MovementRow[] = [
			{ match: "borrow mortgage", moneyIn: "mortgage borrow" },
			{ match: "to mortgage", moneyOut: "mortgage payback" },
			{ match: "#cousin", moneyOut: "family loan payback" },
		];
		const entry = (note: string, amountCents: number, movementKind?: MovementKind) => ({
			note,
			amountCents,
			...(movementKind === undefined ? {} : { movementKind }),
		});
		const kind = (e: ReturnType<typeof entry>) => entryMortgageKind(e, rows, ["mortgage"]);
		expect(kind(entry("borrow mortgage", 100, "mortgage borrow"))).toBe("borrow");
		expect(kind(entry("anything", -100, "mortgage payback"))).toBe("payback");
		expect(kind(entry("mortgage things", -100, "savings in"))).toBeUndefined();
		expect(kind(entry("borrow mortgage", 100))).toBe("borrow");
		expect(kind(entry("to mortgage", -100))).toBe("payback");
		expect(kind(entry("Mortage", -100))).toBeUndefined();
		expect(kind(entry("mortgage", -100))).toBe("set-aside");
		// Another movement's words win over a mortgage word, tag or not.
		expect(kind(entry("mortgage help #cousin", -100))).toBeUndefined();
	});
});
