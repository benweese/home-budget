import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { ledgerFoundSchema } from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { call, NOW, seedApi, type Who } from "./helpers.ts";

// MR-196 to MR-199: search the Ledger. Everyone searches every line they may read, old ones the Ledger's window doesn't carry
// too, with filters, newest day first, by cursor. Old lines are inserted here, all in January 2026 (the demo's today is Dec 3).

seedApi();

const db = () => createDb(env.DB);
const STAMP = "2026-01-20T12:00:00.000Z";

interface Line {
	readonly id: string;
	readonly date: string;
	readonly cents: number;
	readonly note: string;
	readonly envelope?: string;
	readonly merchant?: string;
	readonly owner?: string;
	readonly privateBy?: string;
	readonly status?: "posted" | "charged" | "planned";
}

async function insert(line: Line): Promise<void> {
	const status = line.status ?? "posted";
	await db()
		.insert(t.entries)
		.values({
			id: line.id,
			date: line.date,
			amountCents: line.cents,
			status,
			source: "bank",
			confirmed: status === "posted",
			note: line.note,
			owner: line.owner ?? "household",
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

const find = async (as: Who, params: Record<string, string> = {}) => {
	const res = await call(`/api/ledger/find?${new URLSearchParams(params).toString()}`, { as, now: NOW });
	return { status: res.status, body: await res.json() };
};
const found = async (as: Who, params: Record<string, string> = {}) => {
	const { status, body } = await find(as, params);
	expect(status).toBe(200);
	return ledgerFoundSchema.parse(body);
};
const ids = (answer: Awaited<ReturnType<typeof found>>): string[] =>
	answer.days.flatMap((day) => day.lines.map((l) => l.id));
const JAN = { from: "2026-01-01", to: "2026-01-31" };

describe("search the Ledger (MR-196 to MR-199)", () => {
	test("seeds some old lines", async () => {
		await insert({
			id: "old-a",
			date: "2026-01-05",
			cents: -1_250,
			note: "Gift card #xmas",
			owner: "morticia",
		});
		await insert({
			id: "old-b",
			date: "2026-01-09",
			cents: -2_000,
			note: "Gift card #bfund",
			merchant: "GIFT SHOP LLC",
		});
		await insert({ id: "old-c", date: "2026-01-12", cents: -300, note: "Coffee", envelope: "groceries" });
		await insert({ id: "old-d", date: "2026-01-14", cents: 7_500, note: "Refund #xmas" });
		await insert({
			id: "old-e",
			date: "2026-01-15",
			cents: -900,
			note: "Her gift #xmas",
			merchant: "JEWEL BOX LTD",
			privateBy: "morticia",
			owner: "morticia",
		});
		await db().insert(t.envelopes).values({
			id: "her-surprise",
			name: "Her surprise",
			tag: "surprise",
			kind: "budget",
			cadence: "custom",
			customStart: "2026-01-01",
			customEnd: "2026-12-31",
			customCents: 10_000,
			private: true,
			builtIn: false,
			createdBy: "morticia",
			createdAt: STAMP,
		});
		await insert({
			id: "old-f",
			date: "2026-01-16",
			cents: -800,
			note: "Surprise dinner",
			merchant: "HIDDEN BISTRO",
			envelope: "her-surprise",
		});
		await insert({
			id: "old-g",
			date: "2026-01-17",
			cents: -4_000,
			note: "Planned thing",
			status: "planned",
		});
		expect(ids(await found("gomez", { ...JAN, limit: "200" }))).toContain("old-a");
	});

	test("both the admin and the member find lines older than the Ledger's window, newest day first, with the totals", async () => {
		for (const who of ["gomez", "morticia"] as const) {
			const answer = await found(who, { tag: "#xmas #bfund" });
			expect(ids(answer)).toEqual(
				who === "gomez" ? ["old-d", "old-b", "old-a"] : ["old-e", "old-d", "old-b", "old-a"],
			);
		}
		const answer = await found("gomez", { tag: "#xmas #bfund" });
		expect(answer.days.map((d) => d.dayText)).toEqual([
			"Wed, Jan 14, 2026",
			"Fri, Jan 9, 2026",
			"Mon, Jan 5, 2026",
		]);
		expect(answer).toMatchObject({ count: 3, shown: 3, outCents: 3_250, inCents: 7_500 });
		expect(answer.countText).toBe("3 matches, $32.50 out, $75.00 in");
	});

	test("searches words in the note and the bank's name, days, amounts, direction, envelope, owner and status", async () => {
		expect(ids(await found("gomez", { q: "gift shop" }))).toEqual(["old-b"]);
		expect(ids(await found("gomez", { q: "GIFT CARD", ...JAN, from: "2026-01-06" }))).toEqual(["old-b"]);
		expect(ids(await found("gomez", { ...JAN, envelope: "groceries" }))).toEqual(["old-c"]);
		expect(ids(await found("gomez", { ...JAN, envelope: "none", direction: "in" }))).toEqual(["old-d"]);
		expect(ids(await found("gomez", { ...JAN, min: "1000", max: "2000", direction: "out" }))).toEqual([
			"old-b",
			"old-a",
		]);
		expect(ids(await found("gomez", { ...JAN, owner: "morticia" }))).toEqual(["old-e", "old-a"]);
		expect(ids(await found("gomez", { ...JAN, status: "planned" }))).toEqual(["old-g"]);
	});

	test("pages by cursor, at most 200, the totals of every match on every page", async () => {
		const first = await found("gomez", { ...JAN, limit: "3" });
		expect(ids(first)).toEqual(["old-g", "old-f", "old-e"]);
		expect(first).toMatchObject({ count: 7, shown: 3 });
		expect(first.nextCursor).toBe("2026-01-15|old-e");
		const second = await found("gomez", { ...JAN, limit: "3", cursor: first.nextCursor ?? "" });
		expect(ids(second)).toEqual(["old-d", "old-c", "old-b"]);
		expect(second.outCents).toBe(first.outCents);
		const third = await found("gomez", { ...JAN, limit: "3", cursor: second.nextCursor ?? "" });
		expect(ids(third)).toEqual(["old-a"]);
		expect(third.nextCursor).toBeUndefined();
		expect((await find("gomez", { limit: "201" })).status).toBe(400);
		expect((await find("gomez", { limit: "0" })).status).toBe(400);
	});

	test("refuses a bad day, an unknown parameter, a bad amount and a made-up cursor, and nobody signed in gets 401", async () => {
		expect((await find("gomez", { from: "2026-13-40" })).status).toBe(400);
		expect((await find("gomez", { sort: "oldest" })).status).toBe(400);
		expect((await find("gomez", { min: "12.50" })).status).toBe(400);
		expect((await find("gomez", { cursor: "later" })).status).toBe(400);
		expect((await find("nobody", {})).status).toBe(401);
	});

	test("never reads what the viewer may not: another person's Private note, tag and bank name stay unfound", async () => {
		for (const params of [{ q: "her gift" }, { q: "jewel" }, { q: "her" }, { tag: "xmas", q: "her" }]) {
			expect(ids(await found("gomez", { ...JAN, ...params }))).not.toContain("old-e");
		}
		// It is there as what the Ledger shows everyone: Private transaction, with its amount, day and owner.
		const line = (await found("gomez", { ...JAN, q: "private transaction" })).days
			.flatMap((d) => d.lines)
			.find((l) => l.id === "old-e");
		expect(line).toMatchObject({
			name: "Private transaction",
			withheld: true,
			amountCents: -900,
			owner: { id: "morticia" },
		});
		const text = JSON.stringify(await found("gomez", { ...JAN, limit: "200" }));
		expect(text).not.toContain("Her gift");
		expect(text).not.toContain("JEWEL");
		// Its maker finds it by its words and by the bank's name.
		expect(ids(await found("morticia", { ...JAN, q: "her gift" }))).toEqual(["old-e"]);
		expect(ids(await found("morticia", { ...JAN, q: "jewel" }))).toEqual(["old-e"]);
	});

	test("a line in another person's private envelope reads Private, and the bank's name for it is never matched", async () => {
		const gomez = await found("gomez", { ...JAN, limit: "200" });
		expect(gomez.days.flatMap((d) => d.lines).find((l) => l.id === "old-f")?.envelope).toBe("Private");
		expect(JSON.stringify(gomez)).not.toContain("Her surprise");
		expect(ids(await found("gomez", { ...JAN, q: "bistro" }))).toEqual([]);
		expect(ids(await found("gomez", { ...JAN, envelope: "her-surprise" }))).toEqual([]);
		expect(ids(await found("gomez", { ...JAN, q: "surprise dinner" }))).toEqual(["old-f"]);
	});

	test("another person's private envelope can't be asked for by its opaque id, so it never groups or totals its lines", async () => {
		// The Ledger names it private-1 to everyone but its maker; asked for, it finds nothing.
		const gomez = await found("gomez", { ...JAN, envelope: "private-1" });
		expect(gomez).toMatchObject({ count: 0, outCents: 0, inCents: 0, countText: "No matches" });
		expect(ids(await found("gomez", { ...JAN, envelope: "private-2" }))).toEqual([]);
		// Its maker still reads it under its own id.
		expect(ids(await found("morticia", { ...JAN, envelope: "her-surprise" }))).toEqual(["old-f"]);
	});

	test("a note that names another person's private envelope's tag reads #private, so a text search never finds the tag", async () => {
		await insert({ id: "tagged", date: "2026-02-03", cents: -1_100, note: "Secret box #surprise" });
		const from = { from: "2026-02-01", to: "2026-02-28" };
		for (const params of [{ q: "surprise" }, { q: "secret surprise" }, { tag: "surprise" }]) {
			expect(ids(await found("gomez", { ...from, ...params })), JSON.stringify(params)).toEqual([]);
		}
		const mine = await found("gomez", { ...from, q: "secret box" });
		expect(mine.days.flatMap((d) => d.lines.map((l) => l.name))).toEqual(["Secret box #private"]);
		expect(JSON.stringify(mine)).not.toContain("surprise");
		// Its maker reads the note as typed.
		expect(ids(await found("morticia", { ...from, q: "secret surprise" }))).toEqual(["tagged"]);
	});

	test("words are matched in any case", async () => {
		expect(ids(await found("gomez", { ...JAN, q: "GiFt ShOp" }))).toEqual(["old-b"]);
		expect(ids(await found("gomez", { ...JAN, q: "gIfT cArD", tag: "XMAS" }))).toEqual(["old-a"]);
	});

	test("a largest amount under the smallest and a tag of only marks are refused in words", async () => {
		const reversed = await find("gomez", { min: "2000", max: "1000" });
		expect(reversed.status).toBe(400);
		expect(JSON.stringify(reversed.body)).toContain("The largest amount can't be less than the smallest.");
		const marks = await find("gomez", { tag: "," });
		expect(marks.status).toBe(400);
		expect(JSON.stringify(marks.body)).toContain("Type a word from a #tag");
		expect((await find("gomez", { min: "1000", max: "1000" })).status).toBe(200);
	});

	test("a cursor whose line id holds a bar pages on", async () => {
		await insert({ id: "bar|1", date: "2026-03-04", cents: -100, note: "Bar one" });
		await insert({ id: "bar|2", date: "2026-03-04", cents: -200, note: "Bar two" });
		const from = { from: "2026-03-01", to: "2026-03-31" };
		const first = await found("gomez", { ...from, limit: "1" });
		expect(ids(first)).toEqual(["bar|2"]);
		expect(first.nextCursor).toBe("2026-03-04|bar|2");
		const second = await found("gomez", { ...from, limit: "1", cursor: first.nextCursor ?? "" });
		expect(ids(second)).toEqual(["bar|1"]);
		expect(second.nextCursor).toBeUndefined();
	});
});
