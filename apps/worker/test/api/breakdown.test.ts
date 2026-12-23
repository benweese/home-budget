import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { breakdownPageSchema } from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { call, NOW, seedApi, sql, type Who } from "./helpers.ts";

// MR-510 to MR-513: one fund's or one tag's lines and totals, to send outside the household. It reads the whole history, and
// what the viewer may not read never gets in. Old lines are inserted here (the demo's today is Dec 3).

seedApi();

const db = () => createDb(env.DB);
const STAMP = "2026-01-20T12:00:00.000Z";

async function insert(line: {
	id: string;
	date: string;
	cents: number;
	note: string;
	envelope?: string;
	merchant?: string;
	privateBy?: string;
}): Promise<void> {
	await db()
		.insert(t.entries)
		.values({
			id: line.id,
			date: line.date,
			amountCents: line.cents,
			status: "posted",
			source: "bank",
			confirmed: true,
			note: line.note,
			owner: "household",
			merchant: line.merchant ?? null,
			postedOn: line.date,
			privateBy: line.privateBy ?? null,
			createdAt: STAMP,
			updatedAt: STAMP,
		});
	if (line.envelope !== undefined) {
		await db()
			.insert(t.entryParts)
			.values({ entryId: line.id, position: 0, envelopeId: line.envelope, cents: Math.abs(line.cents) });
	}
}

const get = async (as: Who, query: string) => {
	const res = await call(`/api/breakdown${query}`, { as, now: NOW });
	return { status: res.status, body: await res.json() };
};
const read = async (as: Who, query = "") => {
	const { status, body } = await get(as, query);
	expect(status).toBe(200);
	return breakdownPageSchema.parse(body);
};

describe("the spending breakdown (MR-510 to MR-513)", () => {
	test("seeds old lines, and a private fund of the other person's", async () => {
		await insert({ id: "bd-old", date: "2025-03-05", cents: -1_250, note: "Old stall #sandals" });
		await insert({
			id: "bd-bank",
			date: "2026-01-09",
			cents: -2_000,
			note: "",
			merchant: "CRYPT SUPPLY *482",
			envelope: "fester",
		});
		await insert({
			id: "bd-hers",
			date: "2026-11-09",
			cents: -700,
			note: "Locket #moonstones",
			privateBy: "morticia",
		});
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('hush', 'Hush fund', 'hush', 'fund', 'custom', '2026-11-01', '2026-12-31', 5000, 1, 0, 'morticia', '2026-11-01T00:00:00Z')`,
		);
		await insert({
			id: "bd-hush",
			date: "2026-11-10",
			cents: -300,
			note: "Quiet thing #peridots",
			envelope: "hush",
		});
	});

	test("a tag reaches back past the Ledger's window, for both people", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const page = await read(as, "?tag=sandals");
			expect(page.report?.lines.map((l) => [l.id, l.name, l.amountCents])).toEqual([
				["bd-old", "Old stall", -1_250],
			]);
		}
	});

	test("a fund's bank line with no words takes the bank's name without its digits", async () => {
		// The fund starts Oct 30, so a January line is before it and stays out.
		const page = await read("gomez", "?fund=fester");
		expect(page.report?.lines.map((l) => l.id)).not.toContain("bd-bank");
		await insert({
			id: "bd-bank-2",
			date: "2026-11-09",
			cents: -2_000,
			note: "",
			merchant: "CRYPT SUPPLY *482",
			envelope: "fester",
		});
		const after = await read("gomez", "?fund=fester");
		expect(after.report?.lines.find((l) => l.id === "bd-bank-2")?.name).toBe("CRYPT SUPPLY");
		expect(JSON.stringify(after)).not.toContain("482");
	});

	test("another person's Private line, private fund and their tags are not offered or said", async () => {
		const gomez = await read("gomez");
		expect(gomez.funds.map((f) => f.id)).not.toContain("hush");
		const text = JSON.stringify([
			gomez,
			await read("gomez", "?fund=hush"),
			await read("gomez", "?tag=moonstones"),
			await read("gomez", "?tag=peridots"),
		]);
		expect(text).not.toMatch(/moonstones|peridots|Locket|Quiet thing|Hush/);
		expect((await read("gomez", "?fund=hush")).notFound).toBe(true);
		const morticia = await read("morticia", "?fund=hush");
		expect(morticia.report?.lines.map((l) => l.name)).toEqual(["Quiet thing"]);
	});

	test("a tag's checked receipts come with it, and nobody's Private or unchecked one (MR-513)", async () => {
		const add = (id: string, entryId: string, status: "review" | "confirmed", archivedAt?: string) =>
			db()
				.insert(t.receipts)
				.values({
					id,
					status,
					store: "Printed Store",
					boughtOn: "2025-03-05",
					totalCents: 1_250,
					entryId,
					fileKey: `receipts/${id}.jpg`,
					fileType: "image/jpeg",
					createdBy: "morticia",
					createdAt: STAMP,
					updatedAt: STAMP,
					archivedAt: archivedAt ?? null,
				});
		await add("r-good", "bd-old", "confirmed");
		await add("r-draft", "bd-old", "review");
		await add("r-removed", "bd-old", "confirmed", STAMP);
		await add("r-hers", "bd-hers", "confirmed");
		const page = await read("gomez", "?tag=sandals");
		expect(page.report?.receipts.map((r) => [r.id, r.lineId, r.name, r.file])).toEqual([
			["r-good", "bd-old", "Old stall", "image/jpeg"],
		]);
		expect(JSON.stringify(page)).not.toMatch(/Printed|r-hers/);
		expect((await read("morticia", "?tag=moonstones")).report?.receipts.map((r) => r.id)).toEqual(["r-hers"]);
	});

	test.each([
		"?fund=fester&tag=sandals",
		"?from=2026-12-02&to=2026-12-01",
		"?from=soon",
		"?extra=1",
		"?fund=",
	])("refuses %s", async (query) => {
		expect((await get("gomez", query)).status).toBe(400);
	});
});
