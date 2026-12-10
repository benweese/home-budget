import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";

// Migration 0020 moves what was typed into the short-lived "Mortgage per month" setting into the Escrow. The test DB is already
// migrated, so the migration's own statements are run again over rows made here: they must be safe to run again.
const migration = env.TEST_MIGRATIONS.find((m) => m.name.includes("escrow_from_mortgage_monthly"));

const run = async (): Promise<void> => {
	for (const query of migration?.queries ?? []) await env.DB.prepare(query).run();
};
const put = (key: string, day: string, value: string, notes = ""): Promise<unknown> =>
	env.DB.prepare("INSERT INTO settings (key, effective_from, value, label, notes) VALUES (?, ?, ?, ?, ?)")
		.bind(key, day, value, key === "escrow" ? "Escrow" : "Mortgage per month", notes)
		.run();
// Settings rows are never deleted, so each test works in a year of its own.
const escrow = async (
	year: string,
): Promise<{ effective_from: string; value: string; label: string; notes: string }[]> =>
	(
		await env.DB.prepare(
			"SELECT effective_from, value, label, notes FROM settings WHERE key = 'escrow' AND effective_from LIKE ? ORDER BY effective_from",
		)
			.bind(`${year}-%`)
			.all<{ effective_from: string; value: string; label: string; notes: string }>()
	).results;

describe("migration 0020: the Escrow takes what Mortgage per month held", () => {
	test("is there", () => {
		expect(migration?.queries.length).toBeGreaterThan(0);
	});

	test("copies each amount onto its own day, and leaves a household without the setting alone", async () => {
		await put("escrow", "2031-01-01", "150000");
		await run();
		expect(await escrow("2031")).toEqual([
			{ effective_from: "2031-01-01", value: "150000", label: "Escrow", notes: "" },
		]);
		await put("mortgage_monthly", "2031-12-01", "160000");
		await put("mortgage_monthly", "2031-02-01", "");
		await run();
		expect(await escrow("2031")).toEqual([
			{ effective_from: "2031-01-01", value: "150000", label: "Escrow", notes: "" },
			{
				effective_from: "2031-12-01",
				value: "160000",
				label: "Escrow",
				notes: "Moved here from Mortgage per month.",
			},
		]);
	});

	test("keeps an Escrow row that already has the day, and writes the other amount into its notes", async () => {
		await put("escrow", "2032-12-01", "150000");
		await put("mortgage_monthly", "2032-12-01", "160000");
		await run();
		expect(await escrow("2032")).toEqual([
			{
				effective_from: "2032-12-01",
				value: "150000",
				label: "Escrow",
				notes: "Mortgage per month said 160000 cents for this day.",
			},
		]);
	});

	test("changes nothing when both said the same, and is safe to run twice", async () => {
		await put("escrow", "2033-12-01", "150000", "kept");
		await put("mortgage_monthly", "2033-12-01", "150000");
		await put("mortgage_monthly", "2033-01-01", "170000");
		await run();
		const once = await escrow("2033");
		expect(once.map((r) => [r.effective_from, r.value, r.notes])).toEqual([
			["2033-01-01", "170000", "Moved here from Mortgage per month."],
			["2033-12-01", "150000", "kept"],
		]);
		await run();
		expect(await escrow("2033")).toEqual(once);
	});

	test("copies only a positive whole number of cents: 0, text and a blank are left behind", async () => {
		await put("escrow", "2034-01-01", "150000");
		await put("mortgage_monthly", "2034-02-01", "0");
		await put("mortgage_monthly", "2034-03-01", "abc");
		await put("mortgage_monthly", "2034-04-01", "12.5");
		await put("mortgage_monthly", "2034-05-01", "-100");
		await put("mortgage_monthly", "2034-06-01", "175000");
		await run();
		expect((await escrow("2034")).map((r) => [r.effective_from, r.value])).toEqual([
			["2034-01-01", "150000"],
			["2034-06-01", "175000"],
		]);
	});

	test("writes its note into a clashing Escrow row once, however often it runs", async () => {
		await put("escrow", "2035-01-01", "150000");
		await put("mortgage_monthly", "2035-01-01", "160000");
		await run();
		await run();
		expect((await escrow("2035")).map((r) => r.notes)).toEqual([
			"Mortgage per month said 160000 cents for this day.",
		]);
	});
});
