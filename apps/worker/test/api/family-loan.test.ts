import { env } from "cloudflare:workers";
import { parseIsoDate, type MovementKind } from "@home-budget/core";
import { describe, expect, test } from "vitest";
import { createDb } from "../../src/db/index.ts";
import { entryRows, type StoredEntry } from "../../src/db/map.ts";
import * as t from "../../src/db/schema.ts";
import { client, ok, seedApi } from "./helpers.ts";

seedApi();

// The demo's today is Thu Dec 3. "Fester loan" is the seeded Match for the family loan (in and out).
const STAMP = "2026-12-02T12:00:00.000Z";
async function addEntry(
	id: string,
	date: string,
	amountCents: number,
	note: string,
	over: Partial<StoredEntry> = {},
): Promise<void> {
	const stored: StoredEntry = {
		id,
		date: parseIsoDate(date),
		amountCents,
		status: "posted",
		source: "bank",
		confirmed: true,
		note,
		owner: "household",
		parts: [],
		createdAt: STAMP,
		updatedAt: STAMP,
		...over,
	};
	const rows = entryRows(stored);
	const db = createDb(env.DB);
	await db.insert(t.entries).values(rows.entry);
	if (rows.parts.length > 0) await db.insert(t.entryParts).values(rows.parts);
}

const balances = async (as: "gomez" | "morticia") => {
	const res = await client(as).api.balances.$get({ query: {} });
	return ok(res, await res.json());
};

describe("what is owed to the family: the Settings amount, then the family loan entries after it (MR-137)", () => {
	test("starts at the Settings amount", async () => {
		expect((await balances("gomez")).owedToFamilyCents).toBe(1_300_000);
	});

	test("a payback takes off, borrowed adds, and a planned or later entry waits", async () => {
		await addEntry("loan-out", "2026-12-02", -25_000, "Fester loan");
		await addEntry("loan-in", "2026-12-03", 10_000, "Fester loan");
		await addEntry("loan-planned", "2026-12-02", -99_000, "Fester loan", {
			status: "planned",
			source: "typed",
			confirmed: false,
		});
		await addEntry("loan-later", "2026-12-09", -77_000, "Fester loan", {
			status: "planned",
			source: "typed",
			confirmed: false,
		});
		await addEntry("other", "2026-12-02", -5_000, "Hemlock & Co");
		expect((await balances("gomez")).owedToFamilyCents).toBe(1_285_000);
		expect((await balances("morticia")).owedToFamilyCents).toBe(1_285_000);
	});

	test("the dashboard card and its snapshot carry the same number", async () => {
		const c = client("gomez");
		const dash = ok(
			await c.api.dashboard.$get({ query: {} }),
			await (await c.api.dashboard.$get({ query: {} })).json(),
		);
		expect(dash.widgets.find((w) => w.id === "owed-to-family")?.data).toEqual({ cents: 1_285_000 });
		const res = await c.api.snapshot.dashboard.$get({ query: {} });
		const snap = ok(res, await res.json());
		const moves = [...(snap.familyLoanMoves ?? [])].sort((a, b) => a.cents - b.cents);
		expect(moves.map((m) => m.cents)).toEqual([-25_000, 10_000]);
	});

	test("the kind saved on an entry counts even when its note says nothing", async () => {
		const kind: MovementKind = "family loan payback";
		await addEntry("loan-saved", "2026-12-03", -3_000, "birthday gift", { movementKind: kind });
		expect((await balances("gomez")).owedToFamilyCents).toBe(1_282_000);
	});
});
