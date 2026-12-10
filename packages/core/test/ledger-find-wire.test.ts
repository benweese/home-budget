import { describe, expect, it } from "vitest";
import { FIND_PAGE_DEFAULT, NO_FILTERS, searchLedger, type LedgerFindQuery } from "../src/index.ts";
import { findParamsOf, ledgerFindQuerySchema, ledgerFoundSchema } from "../src/wire.ts";
import { d, entry, ledgerOf, now } from "./ledger-fixture.ts";

const parse = (raw: Record<string, string | undefined>) => ledgerFindQuerySchema.safeParse(raw);

describe("the search request on the wire (MR-196)", () => {
	it("an empty query string is every line, newest first, the first page", () => {
		expect(parse({})).toMatchObject({
			success: true,
			data: { ...NO_FILTERS, limit: FIND_PAGE_DEFAULT },
		});
	});

	it("reads every filter, amounts as whole cents", () => {
		const parsed = parse({
			q: " gift ",
			tag: "xmas",
			from: "2026-01-02",
			to: "2026-03-04",
			min: "500",
			max: "4500",
			direction: "out",
			envelope: "groceries",
			owner: "household",
			status: "posted",
			recurring: "1",
			limit: "20",
			cursor: "2026-03-04|e7",
		});
		expect(parsed.success && parsed.data).toEqual({
			text: "gift",
			tag: "xmas",
			from: "2026-01-02",
			to: "2026-03-04",
			minCents: 500,
			maxCents: 4_500,
			direction: "out",
			envelope: "groceries",
			owner: "household",
			status: "posted",
			recurring: true,
			limit: 20,
			cursor: "2026-03-04|e7",
		});
	});

	it("an empty day is no day, and recurring 0 is off", () => {
		const parsed = parse({ from: "", to: "", recurring: "0" });
		expect(parsed.success && parsed.data).toEqual({ ...NO_FILTERS, limit: FIND_PAGE_DEFAULT });
	});

	it("refuses what isn't a search: a field nobody knows, a bad day, a bad number, a long page, a made-up cursor", () => {
		for (const raw of [
			{ nope: "1" },
			{ from: "2026-13-01" },
			{ min: "-1" },
			{ min: "12.5" },
			{ max: "9".repeat(11) },
			{ direction: "sideways" },
			{ status: "gone" },
			{ recurring: "yes" },
			{ limit: "0" },
			{ limit: "201" },
			{ cursor: "2026-03-04" },
			{ cursor: "x|2026-03-04" },
			{ q: "x".repeat(101) },
			{ tag: "x".repeat(101) },
		]) {
			expect(parse(raw).success, JSON.stringify(raw)).toBe(false);
		}
		expect(parse({ limit: "200" }).success).toBe(true);
		expect(parse({ q: "x".repeat(100) }).success).toBe(true);
	});

	it("refuses a largest amount under the smallest, in words, and a tag of only marks", () => {
		const reversed = parse({ min: "2000", max: "1000" });
		expect(!reversed.success && reversed.error.issues.map((i) => i.message)).toEqual([
			"The largest amount can't be less than the smallest.",
		]);
		expect(parse({ min: "1000", max: "1000" }).success).toBe(true);
		expect(parse({ min: "1000" }).success).toBe(true);
		for (const tag of ["#", ",", " # , "]) {
			const bad = parse({ tag });
			expect(!bad.success && bad.error.issues.map((i) => i.message), tag).toEqual([
				"Type a word from a #tag, like bfund.",
			]);
		}
		expect(parse({ tag: "xmas" }).success).toBe(true);
		expect(parse({ tag: "" }).success).toBe(true);
	});

	it("a cursor whose line id holds a bar is one we made", () => {
		const parsed = parse({ cursor: "2026-03-04|a|b" });
		expect(parsed.success && parsed.data.cursor).toBe("2026-03-04|a|b");
	});

	it("the query string a query makes reads back as the same query", () => {
		const queries: LedgerFindQuery[] = [
			{ ...NO_FILTERS, limit: 50 },
			{
				text: "gloom coffee",
				tag: "#xmas",
				from: d("2026-01-02"),
				to: d("2026-03-04"),
				minCents: 0,
				maxCents: 4_500,
				direction: "in",
				envelope: "none",
				owner: "morticia",
				status: "pending",
				recurring: true,
				limit: 200,
				cursor: "2026-03-04|e7",
			},
		];
		for (const query of queries) {
			const back = parse(findParamsOf(query));
			expect(back.success && back.data).toEqual(query);
		}
		expect(findParamsOf({ ...NO_FILTERS, limit: 50 })).toEqual({ limit: "50" });
	});
});

describe("the answer on the wire (MR-196)", () => {
	it("round-trips what searchLedger says", () => {
		const snapshot = ledgerOf({
			entries: [
				entry("2026-12-02", -640, { id: "a", note: "Gloom Coffee" }),
				entry("2026-12-03", 1_000, { id: "b", note: "Refund" }),
			],
		});
		const answer = searchLedger(snapshot, { ...NO_FILTERS, limit: 1 }, now);
		expect(ledgerFoundSchema.parse(JSON.parse(JSON.stringify(answer)))).toEqual(answer);
		expect(answer.nextCursor).toBeDefined();
	});

	it("refuses an answer with a negative total", () => {
		const answer = searchLedger(ledgerOf(), { ...NO_FILTERS, limit: 1 }, now);
		expect(ledgerFoundSchema.safeParse({ ...answer, outCents: -1 }).success).toBe(false);
	});
});
