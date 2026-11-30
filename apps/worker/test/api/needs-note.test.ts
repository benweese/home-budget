import { parseIsoDate } from "@home-budget/core";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { inNeedsNoteWindow, NEEDS_NOTE_DAYS, needsNote } from "../../src/api/needs-note.ts";
import { client, ok, seedApi } from "./helpers.ts";

seedApi();

describe("needsNote", () => {
	test.each([
		"Venmo",
		"venmo",
		"Zelle",
		"ZELLE",
		"Venmo ",
		"  zelle",
		"Venmo - ",
		"Venmo #groceries",
		"Zelle #groceries:20 #shopping",
		"Venmo Zelle",
	])("%j needs a note", (note) => {
		expect(needsNote(note)).toBe(true);
	});

	test.each([
		"",
		"Pizza",
		"Venmo pizza",
		"Venmo - pizza night",
		"Zelle for rent",
		"pizza via venmo",
		"Venmos",
		"#groceries",
		"Graveside Grocer",
	])("%j doesn't", (note) => {
		expect(needsNote(note)).toBe(false);
	});
});

describe("the look-back window", () => {
	const today = parseIsoDate("2026-12-03");
	test("is the last 45 days through today", () => {
		expect(NEEDS_NOTE_DAYS).toBe(45);
		expect(inNeedsNoteWindow(parseIsoDate("2026-10-19"), today)).toBe(true);
		expect(inNeedsNoteWindow(parseIsoDate("2026-10-18"), today)).toBe(false);
		expect(inNeedsNoteWindow(parseIsoDate("2026-12-03"), today)).toBe(true);
		expect(inNeedsNoteWindow(parseIsoDate("2026-12-04"), today)).toBe(false);
	});
});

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
		await add("entry-v2", "2026-11-20", 4_000, "Zelle #groceries");
		await add("entry-v3", "2026-11-28", -1_000, "Venmo pizza night");
		await add("entry-v4", "2026-10-19", -700, "Venmo");
		await add("entry-v5", "2026-10-18", -800, "Venmo");
		await add("entry-v6", "2026-12-05", -900, "Zelle", "planned");
	});

	test("entries flag themselves: Venmo or Zelle and nothing else", async () => {
		const res = await client("gomez").api.entries.$get({ query: { from: "2026-10-01", to: "2026-12-06" } });
		const flags = Object.fromEntries(ok(res, await res.json()).entries.map((e) => [e.id, e.needsNote]));
		expect(flags).toMatchObject({
			"entry-v1": true,
			"entry-v2": true,
			"entry-v3": false,
			"entry-v4": true,
			"entry-v5": true,
			"entry-v6": true,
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
				["entry-v1", -2_500],
			]);
		},
	);

	test("the Admin layout has the same list", async () => {
		const res = await client("gomez").api.dashboard.$get({ query: { layout: "admin" } });
		const widget = ok(res, await res.json()).widgets.find((w) => w.id === "needs-a-note");
		if (widget?.id !== "needs-a-note") throw new Error("no needs-a-note widget");
		expect(widget.data.entries.map((e) => e.id)).toEqual(["entry-v4", "entry-v2", "entry-v1"]);
	});
});
