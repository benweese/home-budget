import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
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
/** The seed's Thursday, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");
const epoch = (iso: string): number => Date.parse(iso) / 1000;

const answer = {
	errlist: [],
	accounts: [
		{
			id: "acct-checking",
			name: "Everyday Checking",
			balance: "1234.56",
			"available-balance": "1200.00",
			"balance-date": epoch("2026-12-03T13:00:00Z"),
			transactions: [
				{
					id: "t1",
					posted: epoch("2026-12-02T17:00:00Z"),
					amount: "-26.50",
					description: "RAVENS ROOST #4",
					pending: false,
				},
				{
					id: "t2",
					posted: epoch("2026-12-02T17:00:00Z"),
					amount: "-5.25",
					description: "Crypt Coffee Cart",
					pending: false,
				},
			],
		},
	],
};
const send: Fetch = () => Promise.resolve(new Response(JSON.stringify(answer), { status: 200 }));

const sortOrderOf = async (note: string): Promise<number | null | undefined> =>
	(await db().select().from(t.entries).where(eq(t.entries.note, note))).at(0)?.sortOrder;

describe("a live pull and the household's order of a day (MR-155)", () => {
	test("keeps the place of a line it changes in place, drops the place of one it rolls to another day, and gives new lines none", async () => {
		const key = await loadSettingsKey(TEST_KEY);
		if (!key.ok) throw new Error("test key");
		await saveSealed(
			db(),
			await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY),
			"gomez",
			NOW.toISOString(),
		);
		await db().insert(t.entries).values({
			id: "entry-lost-order",
			date: "2026-12-01",
			amountCents: -999,
			status: "charged",
			source: "typed",
			confirmed: false,
			note: "Lost receipt",
			owner: "household",
			sortOrder: 4,
			createdAt: "2026-12-01T12:00:00.000Z",
			updatedAt: "2026-12-01T12:00:00.000Z",
		});
		// The Roost is Pending in the seed: the pull posts it where it sits.
		await db().update(t.entries).set({ sortOrder: 2 }).where(eq(t.entries.note, "The Raven's Roost"));

		await runPull(db(), "live", NOW, { settingsKey: TEST_KEY, send });

		const roost = (await db().select().from(t.entries).where(eq(t.entries.note, "The Raven's Roost"))).at(0);
		expect(roost).toMatchObject({ status: "posted", confirmed: true, sortOrder: 2 });
		// A new line from the bank has no place, so it is drawn after the placed lines.
		expect(await sortOrderOf("Crypt Coffee Cart")).toBeNull();
		// A line the pull rolls to today is a new line on that day.
		const lost = (await db().select().from(t.entries).where(eq(t.entries.note, "Lost receipt"))).at(0);
		expect(lost).toMatchObject({ date: "2026-12-03", sortOrder: null });
	});
});
