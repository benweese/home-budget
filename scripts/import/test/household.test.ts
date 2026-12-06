import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MOVEMENT_KINDS, matchLine, movementRowProblems } from "@home-budget/core";
import { fakeHousehold } from "@home-budget/mocks";
import { parseHousehold } from "../src/household.ts";
import { householdFileJson } from "../src/run.ts";

describe("the household file", () => {
	it("reads the example file shipped with the script", () => {
		const text = readFileSync(fileURLToPath(new URL("../household.example.json", import.meta.url)), "utf8");
		const r = parseHousehold(text);
		expect(r.problems).toEqual([]);
		expect(r.household?.people).toHaveLength(3);
		expect(r.household?.moneyMovements?.find((m) => m.match === "allowance")).toEqual({
			match: "allowance",
			moneyOut: "allowance",
			personId: "child-one",
		});
	});

	it("carries the whole built-in movement rule set as rows, so a fresh database behaves like the old rules", () => {
		const text = readFileSync(fileURLToPath(new URL("../household.example.json", import.meta.url)), "utf8");
		const rows = parseHousehold(text).household?.moneyMovements ?? [];
		const people = ["child-one"];
		expect([...movementRowProblems(rows, people).entries()]).toEqual([]);
		const words = {
			virtualCard: { start: "Virtual card", marker: "at" },
			debitLeads: ["Purchase authorized on"],
			cardWord: "Card",
			placeCodes: ["XX"],
			transferWords: ["Transfer"],
		};
		const kind = (note: string, cents: number) => {
			const read = matchLine(note, cents, [], rows, words);
			return read.kind === "movement" ? read.movement : undefined;
		};
		const seen = new Set([
			kind("borrow mortgage", 100),
			kind("to mortgage", -100),
			kind("to trust", -100),
			kind("from trust", 100),
			kind("savings transfer", 100),
			kind("overdraft protection", -100),
			kind("family loan", 100),
			kind("Venmo - gift #cousin", -100),
			kind("allowance", -100),
		]);
		expect(MOVEMENT_KINDS.filter((k) => !seen.has(k))).toEqual([]);
		expect(kind("overdraft fee", -100)).toBeUndefined();
	});

	it("round-trips the fictional household", () => {
		const r = parseHousehold(householdFileJson(fakeHousehold()));
		expect(r.problems).toEqual([]);
		expect(r.household).toEqual(fakeHousehold());
	});

	it("accepts a file with only people", () => {
		const r = parseHousehold('{"people":[{"id":"a","name":"A","tag":"a"}]}');
		expect(r.household).toEqual({ people: [{ id: "a", name: "A", tag: "a" }] });
	});

	it("takes a real time zone name and refuses one that isn't, without repeating it", () => {
		const with_ = (zone: string) => parseHousehold(JSON.stringify({ people: [], timeZone: zone }));
		expect(with_("America/Chicago").problems).toEqual([]);
		expect(with_("Etc/UTC").household?.timeZone).toBe("Etc/UTC");
		const bad = with_("Mars/Olympus-Mons");
		expect(bad.problems).toEqual(["The household file: timeZone: not a time zone name"]);
	});

	it("says when it isn't JSON", () => {
		expect(parseHousehold("{nope")).toEqual({ problems: ["The household file isn't valid JSON."] });
	});

	it("refuses unknown keys, bad kinds and bad last 4s, naming the place and never the value", () => {
		const bad = (extra: string): string => parseHousehold(`{"people":[],${extra}}`).problems.join(" ");
		expect(bad('"surprise":1')).toContain("The household file: (top)");
		expect(bad('"checkingLast4":"12ab"')).toContain("checkingLast4");
		expect(bad('"checkingLast4":"12ab"')).not.toContain("12ab");
		expect(bad('"moneyMovements":[{"match":"x","in":"not a kind"}]')).toContain("moneyMovements.0.in");
		expect(bad('"moneyMovements":[{"match":"x","in":"not a kind"}]')).not.toContain("not a kind");
		expect(bad('"familyLoanOwedCents":1.5')).toContain("familyLoanOwedCents");
		expect(
			bad(
				'"bankLineWords":{"virtualCard":{"start":"a","marker":"b"},"debitLeads":[""],"cardWord":"","placeCodes":[],"transferWords":[]}',
			),
		).toContain("debitLeads");
		expect(parseHousehold('{"people":[{"id":"Bad Id","name":"A","tag":"a"}]}').problems[0]).toContain(
			"people.0.id",
		);
		expect(parseHousehold("{}").problems[0]).toContain("people");
		expect(parseHousehold("[]").problems.length).toBeGreaterThan(0);
	});
});
