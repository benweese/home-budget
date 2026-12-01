import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { client, ok, seedApi } from "./helpers.ts";

seedApi();

// The rule itself (what counts as a real word, the 45-day look-back) is core's `needsNoteRows` / `needsPaymentNote`;
// these tests check the API uses it for the flag, the filter and the dashboard list.
describe("the needs-a-note list", () => {
	const add = (id: string, date: string, cents: number, note: string, status = "posted") =>
		env.DB.prepare(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 'bank', 0, ?, 'household', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
		)
			.bind(id, date, cents, status, note)
			.run();

	beforeAll(async () => {
		await add("entry-v1", "2026-12-01", -2_500, "Venmo");
		await add("entry-v2", "2026-11-20", 4_000, "Venmo #groceries");
		await add("entry-v3", "2026-11-28", -1_000, "Venmo pizza night");
		await add("entry-v4", "2026-10-19", -700, "Venmo");
		await add("entry-v5", "2026-10-18", -800, "Venmo");
		await add("entry-v6", "2026-12-05", -900, "Venmo", "planned");
		// Filler words say nothing about what it was for, so these need a note too (core's rule).
		await add("entry-v7", "2026-11-25", -1_100, "Venmo payment");
		await add("entry-v8", "2026-11-26", 2_200, "Venmo cashout");
		await add("entry-v9", "2026-11-27", -300, "Venmo 1234 #groceries");
		await add("entry-v10", "2026-11-29", -400, "Venmo payment to the landlord");
		// Venmo is the only payment app: any other bank line is ordinary text.
		await add("entry-v11", "2026-12-01", -600, "Wire");
	});

	test("entries flag themselves: Venmo and nothing else", async () => {
		const res = await client("gomez").api.entries.$get({ query: { from: "2026-10-01", to: "2026-12-06" } });
		const flags = Object.fromEntries(ok(res, await res.json()).entries.map((e) => [e.id, e.needsNote]));
		expect(flags).toMatchObject({
			"entry-v1": true,
			"entry-v2": true,
			"entry-v3": false,
			"entry-v4": true,
			"entry-v5": true,
			"entry-v6": true,
			"entry-v7": true,
			"entry-v8": true,
			"entry-v9": true,
			"entry-v10": false,
			"entry-v11": false,
			"entry-001": false,
		});
	});

	test("the entries filter finds them in any window", async () => {
		const res = await client("morticia").api.entries.$get({
			query: { needsNote: "true", from: "2026-10-01", to: "2026-12-31" },
		});
		expect(ok(res, await res.json()).entries.map((e) => e.id)).toEqual([
			"entry-v5",
			"entry-v4",
			"entry-v2",
			"entry-v7",
			"entry-v8",
			"entry-v9",
			"entry-v1",
			"entry-v6",
		]);
	});

	test.each(["gomez", "morticia"] as const)(
		"%s's dashboard lists the last 45 days only, both directions",
		async (as) => {
			const res = await client(as).api.dashboard.$get({ query: { layout: "member" } });
			const widget = ok(res, await res.json()).widgets.find((w) => w.id === "needs-a-note");
			if (widget?.id !== "needs-a-note") throw new Error("no needs-a-note widget");
			expect(widget.data.entries.map((e) => [e.id, e.amountCents])).toEqual([
				["entry-v4", -700],
				["entry-v2", 4_000],
				["entry-v7", -1_100],
				["entry-v8", 2_200],
				["entry-v9", -300],
				["entry-v1", -2_500],
			]);
		},
	);

	test("the Admin layout has the same list", async () => {
		const res = await client("gomez").api.dashboard.$get({ query: { layout: "admin" } });
		const widget = ok(res, await res.json()).widgets.find((w) => w.id === "needs-a-note");
		if (widget?.id !== "needs-a-note") throw new Error("no needs-a-note widget");
		expect(widget.data.entries.map((e) => e.id)).toEqual([
			"entry-v4",
			"entry-v2",
			"entry-v7",
			"entry-v8",
			"entry-v9",
			"entry-v1",
		]);
	});
});
