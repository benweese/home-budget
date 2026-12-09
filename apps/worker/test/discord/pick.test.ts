import { describe, expect, test } from "vitest";
import { pickEnvelope, type Choice } from "../../src/discord/pick.ts";

const choices: Choice[] = [
	{ id: "groceries", name: "Groceries", tag: "groceries" },
	{ id: "eating-out", name: "Eating out", tag: "eatingout" },
	{ id: "fester", name: "Uncle Fester's gift", tag: "fester-gift" },
	{ id: "dup-a", name: "Twin", tag: "twin-a" },
	{ id: "dup-b", name: "twin", tag: "twin-b" },
];
const found = (id: string) => ({ kind: "found", choice: choices.find((c) => c.id === id) });

describe("pickEnvelope", () => {
	test.each([
		["Groceries", "groceries"],
		["groceries", "groceries"],
		["  GROCERIES  ", "groceries"],
		["eating out", "eating-out"],
		["uncle fester's gift", "fester"],
	])("the name %j picks %s", (typed, id) => {
		expect(pickEnvelope(typed, choices)).toEqual(found(id));
	});

	test.each([
		["#fester-gift", "fester"],
		["fester-gift", "fester"],
		["#Fester_Gift", "fester"],
		["festergift", "fester"],
		["#eatingout", "eating-out"],
		["#eating-out", "eating-out"],
		[" #GROCERIES ", "groceries"],
	])("the tag %j picks %s", (typed, id) => {
		expect(pickEnvelope(typed, choices)).toEqual(found(id));
	});

	test("a curly apostrophe is the same as a straight one, typed or in the name", () => {
		expect(pickEnvelope("Uncle Fester\u2019s gift", choices)).toEqual(found("fester"));
		expect(pickEnvelope("uncle fester\u2018s gift", choices)).toEqual(found("fester"));
		const curly: Choice[] = [{ id: "c", name: "Cousin Itt\u2019s hair", tag: "itt" }];
		expect(pickEnvelope("cousin itt's hair", curly)).toEqual({ kind: "found", choice: curly[0] });
		expect(pickEnvelope("COUSIN ITT\u2018S HAIR", curly)).toEqual({ kind: "found", choice: curly[0] });
		expect(pickEnvelope("cousin itts hair", curly)).toEqual({ kind: "none" });
	});

	test("a name beats a tag; a '#' means a tag only", () => {
		const both: Choice[] = [
			{ id: "a", name: "Trip", tag: "other" },
			{ id: "b", name: "Other", tag: "trip" },
		];
		expect(pickEnvelope("trip", both)).toEqual({ kind: "found", choice: both[0] });
		expect(pickEnvelope("#trip", both)).toEqual({ kind: "found", choice: both[1] });
		expect(pickEnvelope("#Other", [{ id: "n", name: "Other", tag: "x" }])).toEqual({ kind: "none" });
	});

	test("two with the same name (or the same tag) are 'several', never a guess", () => {
		expect(pickEnvelope("TWIN", choices)).toEqual({ kind: "several" });
		const same: Choice[] = [
			{ id: "a", name: "A", tag: "x-y" },
			{ id: "b", name: "B", tag: "xy" },
		];
		expect(pickEnvelope("#xy", same)).toEqual({ kind: "several" });
	});

	test("nothing that fits, nothing typed, or only a '#' is none", () => {
		for (const typed of [
			"nope",
			"",
			"   ",
			"#",
			"# ",
			"gro",
			"groceries!",
			"id:groceries",
			"private-1",
			"Private",
		]) {
			expect(pickEnvelope(typed, choices), typed).toEqual({ kind: "none" });
		}
		expect(pickEnvelope("anything", [])).toEqual({ kind: "none" });
	});

	test("an envelope with no tag text is never matched by an empty tag", () => {
		expect(pickEnvelope("#", [{ id: "a", name: "A", tag: "" }])).toEqual({ kind: "none" });
		expect(pickEnvelope("-", [{ id: "a", name: "A", tag: "-" }])).toEqual({ kind: "none" });
	});
});
