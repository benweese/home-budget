import { describe, expect, it } from "vitest";
import {
	parseIsoDate,
	scenariosFromQuery,
	scenariosToQuery,
	whatIfPath,
	WHAT_IF_MAX_CENTS,
	WHAT_IF_MAX_SCENARIOS,
	WHAT_IF_QUERY_MAX,
	isQueryId,
	type WhatIfScenario,
	withoutScenarioPairs,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");
const read = (query: string) => scenariosFromQuery(query, today);

describe("reading a query", () => {
	it("a raise for everyone, for a person, from a day, as a percent or an amount", () => {
		expect(read("raise=5")).toEqual([
			{ id: "link-1", kind: "raise", from: today, change: { kind: "percent", basisPoints: 500 } },
		]);
		expect(read("?raise=2.5,morticia")).toEqual([
			{
				id: "link-1",
				kind: "raise",
				personId: "morticia",
				from: today,
				change: { kind: "percent", basisPoints: 250 },
			},
		]);
		expect(read("raise=5,,2026-12-20")).toEqual([
			{ id: "link-1", kind: "raise", from: d("2026-12-20"), change: { kind: "percent", basisPoints: 500 } },
		]);
		expect(read("raise-cents=20000,gomez,2026-12-20")).toEqual([
			{
				id: "link-1",
				kind: "raise",
				personId: "gomez",
				from: d("2026-12-20"),
				change: { kind: "amount", cents: 20_000 },
			},
		]);
	});

	it("a job loss, all income stops, skip, move and cut", () => {
		expect(
			read(
				"loss=morticia&loss=gomez,2026-12-10&stop&stop=2026-12-09&skip=gym&skip=stream,all&move=elec,2026-12-24&cut=lair&cut=elec,2500&cut-env=groceries,2500",
			),
		).toEqual([
			{ id: "link-1", kind: "job-loss", personId: "morticia", from: today },
			{ id: "link-2", kind: "job-loss", personId: "gomez", from: d("2026-12-10") },
			{ id: "link-3", kind: "income-stops", from: today },
			{ id: "link-4", kind: "income-stops", from: d("2026-12-09") },
			{ id: "link-5", kind: "skip-bill", itemId: "gym", which: "next" },
			{ id: "link-6", kind: "skip-bill", itemId: "stream", which: "all" },
			{ id: "link-7", kind: "move-bill", itemId: "elec", to: d("2026-12-24") },
			{ id: "link-8", kind: "cut", target: { kind: "item", id: "lair" }, basisPoints: 10_000 },
			{ id: "link-9", kind: "cut", target: { kind: "item", id: "elec" }, basisPoints: 2_500 },
			{ id: "link-10", kind: "cut", target: { kind: "envelope", id: "groceries" }, basisPoints: 2_500 },
		]);
	});

	it("keeps the order of the pairs, whatever their keys", () => {
		expect(read("stop&raise=5&loss=gomez").map((s) => s.kind)).toEqual(["income-stops", "raise", "job-loss"]);
	});

	it("leaves out an unknown key, an unreadable value and a scenario core refuses, and keeps the rest", () => {
		const q = [
			"as=admin", // the app's own switch
			"mock=empty",
			"nonsense",
			"=raise",
			"raise=", // no size
			"raise=abc",
			"raise=0",
			"raise=1001",
			"raise=5,bad id",
			"raise=5,,2026-13-45",
			"raise=5,gomez,2026-12-20,extra",
			"raise-cents=0",
			"raise-cents=-5",
			"raise-cents=1.5",
			"raise-cents=99999999999",
			"loss=",
			"loss=a b",
			"loss=gomez,notaday",
			"stop=2026-02-30",
			"stop=2026-12-20,x",
			"skip=gym,sometimes",
			"skip=",
			"move=elec",
			"move=elec,2020-01-01", // already passed
			"cut=lair,0",
			"cut=lair,10001",
			"cut=lair,x",
			"cut-env=,100",
			"raise=7", // the one that reads
		].join("&");
		expect(read(q)).toEqual([
			{ id: "link-1", kind: "raise", from: today, change: { kind: "percent", basisPoints: 700 } },
		]);
	});

	it("the largest amount is read, one more is not", () => {
		expect(read(`raise-cents=${String(WHAT_IF_MAX_CENTS)}`)).toHaveLength(1);
		expect(read(`raise-cents=${String(WHAT_IF_MAX_CENTS + 1)}`)).toEqual([]);
	});

	it("reads at most twelve scenarios", () => {
		const many = Array.from({ length: 30 }, (_, i) => `skip=bill${String(i)}`).join("&");
		const got = read(many);
		expect(got).toHaveLength(WHAT_IF_MAX_SCENARIOS);
		expect(got.at(-1)?.id).toBe("link-12");
		expect(got.at(-1)).toEqual({ id: "link-12", kind: "skip-bill", itemId: "bill11", which: "next" });
	});

	it("a query that is too long is left out whole; one at the limit is read", () => {
		const pair = "skip=a&";
		const atLimit = pair.repeat(Math.floor(WHAT_IF_QUERY_MAX / pair.length)).slice(0, WHAT_IF_QUERY_MAX);
		expect(atLimit.length).toBeLessThanOrEqual(WHAT_IF_QUERY_MAX);
		expect(read(atLimit)).toHaveLength(WHAT_IF_MAX_SCENARIOS);
		expect(read(`${"x".repeat(WHAT_IF_QUERY_MAX)}&skip=a`)).toEqual([]);
		expect(read(`?${"&".repeat(WHAT_IF_QUERY_MAX + 1)}`)).toEqual([]);
		expect(read(`raise=${"5".repeat(500)}`)).toEqual([]);
		expect(read(`skip=${"a".repeat(65)}`)).toEqual([]);
		expect(read(`skip=${"a".repeat(64)}`)).toHaveLength(1);
	});

	it("never throws on hostile input", () => {
		const hostile = [
			"",
			"?",
			"&&&&",
			"====",
			"%",
			"%zz=1",
			"raise=%zz",
			"raise=%E0%A4%A",
			"skip=%00",
			"skip=<script>alert(1)</script>",
			"skip=../../etc/passwd",
			"skip=a%2Cb%2Cc%2Cd",
			"raise=5%2C%2C2026-12-20",
			"__proto__=1&constructor=2&toString=3",
			"raise[]=5",
			"raise=5;loss=gomez",
			"\u0000\u0001\u0002",
			"raise=\uD800",
			"raise=５",
			"skip=\u202Egym",
			`raise=${"%".repeat(3_000)}`,
			"a".repeat(100_000),
		];
		for (const q of hostile) expect(() => read(q)).not.toThrow();
		expect(read("__proto__=1&constructor=2&toString=3&raise=5")).toHaveLength(1);
		expect(read("raise=5%2C%2C2026-12-20")).toEqual([
			{ id: "link-1", kind: "raise", from: d("2026-12-20"), change: { kind: "percent", basisPoints: 500 } },
		]);
		expect(read("skip=a%2Call")).toEqual([{ id: "link-1", kind: "skip-bill", itemId: "a", which: "all" }]);
	});

	it("reads a long run of separators in linear time", () => {
		const start = Date.now();
		read(`?${"&".repeat(WHAT_IF_QUERY_MAX)}`);
		read(`raise=5${",".repeat(WHAT_IF_QUERY_MAX - 10)}`);
		expect(Date.now() - start).toBeLessThan(500);
	});
});

describe("writing a query", () => {
	const scenarios: WhatIfScenario[] = [
		{ id: "a", kind: "raise", from: today, change: { kind: "percent", basisPoints: 500 } },
		{
			id: "b",
			kind: "raise",
			personId: "gomez",
			from: d("2026-12-20"),
			change: { kind: "percent", basisPoints: 250 },
		},
		{ id: "c", kind: "raise", from: today, change: { kind: "amount", cents: 20_000 } },
		{ id: "d", kind: "job-loss", personId: "morticia", from: today },
		{ id: "e", kind: "income-stops", from: today },
		{ id: "f", kind: "income-stops", from: d("2026-12-09") },
		{ id: "g", kind: "skip-bill", itemId: "gym", which: "all" },
		{ id: "h", kind: "skip-bill", itemId: "stream", which: "next" },
		{ id: "i", kind: "move-bill", itemId: "elec", to: d("2026-12-24") },
		{ id: "j", kind: "cut", target: { kind: "item", id: "lair" }, basisPoints: 10_000 },
		{ id: "k", kind: "cut", target: { kind: "envelope", id: "groceries" }, basisPoints: 2_500 },
	];

	it("writes the short form, with today left out", () => {
		expect(scenariosToQuery(scenarios, today)).toBe(
			"raise=5&raise=2.5,gomez,2026-12-20&raise-cents=20000&loss=morticia&stop&stop=2026-12-09&skip=gym,all&skip=stream&move=elec,2026-12-24&cut=lair&cut-env=groceries,2500",
		);
		expect(
			whatIfPath(
				[scenarios[0] ?? scenarios[1]].flatMap((s) => (s ? [s] : [])),
				today,
			),
		).toBe("/what-if?raise=5");
		expect(whatIfPath([], today)).toBe("/what-if");
	});

	it("reads back what it wrote, as the same scenarios", () => {
		const back = read(scenariosToQuery(scenarios, today));
		const strip = (list: readonly WhatIfScenario[]) => list.map((s) => ({ ...s, id: "" }));
		expect(strip(back)).toEqual(strip(scenarios));
	});

	it("a raise of a day other than today keeps its day, and a whole-hundredths percent has no decimals", () => {
		expect(
			scenariosToQuery(
				[{ id: "a", kind: "raise", from: d("2026-12-04"), change: { kind: "percent", basisPoints: 5 } }],
				today,
			),
		).toBe("raise=0.05,,2026-12-04");
	});

	it("leaves out a new item and a one-off (they hold a typed name) and an id a query can't hold", () => {
		const list: WhatIfScenario[] = [
			{ id: "a", kind: "new-recurring", label: "Gym", amountCents: -500, every: "week", first: today },
			{ id: "b", kind: "one-off", label: "Gift", amountCents: 500, on: today },
			{ id: "c", kind: "skip-bill", itemId: "has space", which: "next" },
			{ id: "d", kind: "job-loss", personId: "a,b", from: today },
			{ id: "e", kind: "raise", personId: "a&b", from: today, change: { kind: "percent", basisPoints: 500 } },
			{ id: "f", kind: "move-bill", itemId: "", to: today },
			{ id: "g", kind: "cut", target: { kind: "item", id: "x=y" }, basisPoints: 10_000 },
			{ id: "h", kind: "raise", from: today, change: { kind: "amount", cents: WHAT_IF_MAX_CENTS + 1 } },
			{ id: "i", kind: "skip-bill", itemId: "ok", which: "next" },
		];
		expect(scenariosToQuery(list, today)).toBe("skip=ok");
	});

	it("writes at most twelve", () => {
		const many: WhatIfScenario[] = Array.from({ length: 15 }, (_, i) => ({
			id: String(i),
			kind: "skip-bill",
			itemId: `b${String(i)}`,
			which: "next",
		}));
		expect(scenariosToQuery(many, today).split("&")).toHaveLength(12);
	});
});

describe("ids", () => {
	it("are 1 to 64 letters, digits, underscores and dashes", () => {
		for (const ok of ["a", "Z", "0", "a_b-c", "a".repeat(64), "7c9e6679-7425-40de-944b-e07fc1f90ae7"]) {
			expect(isQueryId(ok)).toBe(true);
		}
		for (const no of ["", "a".repeat(65), "a b", "a,b", "a=b", "a&b", "é", "a.b", "a/b", "a%20b"]) {
			expect(isQueryId(no)).toBe(false);
		}
	});
});

describe("withoutScenarioPairs", () => {
	it("takes the scenario pairs out and keeps the others as written", () => {
		expect(
			withoutScenarioPairs(
				"?as=admin&raise=5&cut-env=a&loss=x&mock=empty&stop&skip=a&move=a,b&cut=c&raise-cents=1",
			),
		).toBe("?as=admin&mock=empty");
		expect(withoutScenarioPairs("raise=5&x=a%20b")).toBe("?x=a%20b");
		expect(withoutScenarioPairs("?raise=5")).toBe("");
		expect(withoutScenarioPairs("")).toBe("");
		expect(withoutScenarioPairs("?%72aise=5&as=x&%E0%A4")).toBe("?as=x&%E0%A4");
	});
});
