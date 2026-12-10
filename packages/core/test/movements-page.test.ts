import { describe, expect, it } from "vitest";
import {
	MOVEMENT_CATCH_LIST_LIMIT,
	MOVEMENT_MAX_MATCH,
	movementCatches,
	movementFormCheck,
	movementLabel,
	movementTryLine,
	movementsPage,
	type BankLineWords,
	type MovementFormInput,
	type MovementRecord,
	type MovementsSnapshot,
} from "../src/index.ts";

const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ", "NY"],
	transferWords: ["transfer"],
};

const row = (id: string, match: string, over: Partial<MovementRecord> = {}): MovementRecord => ({
	id,
	match,
	...over,
});

const snapshot = (over: Partial<MovementsSnapshot> = {}): MovementsSnapshot => ({
	movements: [
		row("m-1", "to mortgage", { moneyOut: "mortgage payback" }),
		row("m-2", "borrow mortgage", { moneyIn: "mortgage borrow" }),
		row("m-3", "overdraft protection", { moneyIn: "savings in", moneyOut: "savings out" }),
		row("m-4", "Coffin Cash", { moneyOut: "allowance", personId: "pugsley" }),
	],
	people: [
		{ value: "gomez", label: "Gomez" },
		{ value: "pugsley", label: "Pugsley" },
	],
	aliases: [{ match: "Graveside", merchant: "Graveside Grocer" }],
	words,
	lines: [
		{ text: "Online transfer to mortgage escrow", amountCents: -72_500 },
		{ text: "Transfer borrow mortgage", amountCents: 15_000 },
		{ text: "Graveside Grocer", amountCents: -4_000 },
		{ text: "Coffin Cash weekly", amountCents: -1_000 },
	],
	...over,
});

const blank: MovementFormInput = { match: "", moneyIn: "", moneyOut: "", personId: "" };
const form = (over: Partial<MovementFormInput>): MovementFormInput => ({ ...blank, ...over });

describe("movementLabel", () => {
	it("starts a kind with a capital", () => {
		expect(movementLabel("mortgage borrow")).toBe("Mortgage borrow");
		expect(movementLabel("allowance")).toBe("Allowance");
	});
});

describe("movementsPage", () => {
	it("lists the rows in Match order, with the kinds, the person and how many recent lines each decides", () => {
		const page = movementsPage(snapshot());
		expect(page.rows.map((r) => r.match)).toEqual([
			"borrow mortgage",
			"Coffin Cash",
			"overdraft protection",
			"to mortgage",
		]);
		const coffin = page.rows.find((r) => r.match === "Coffin Cash");
		expect(coffin).toMatchObject({
			moneyInLabel: "Not used",
			moneyOutLabel: "Allowance",
			personLabel: "Pugsley",
			allowance: true,
			catchesText: "Decides 1 of 4 recent lines.",
		});
		expect(page.rows.find((r) => r.match === "overdraft protection")?.catchesText).toBe(
			"Decides none of the recent lines.",
		);
		expect(page.rows.find((r) => r.match === "to mortgage")?.catchesText).toBe(
			"Decides 1 of 4 recent lines.",
		);
		expect(page.rows.filter((r) => r.allowance).map((r) => r.match)).toEqual(["Coffin Cash"]);
		expect(page.countText).toBe("4 money movements.");
		expect(page.problemText).toBe("");
		expect(page.empty).toBe(false);
		expect(page.noneShown).toBe(false);
	});

	it("says what to do with no recent lines, one row and no rows", () => {
		expect(movementsPage(snapshot({ lines: [] })).rows.at(0)?.catchesText).toBe(
			"No recent lines to compare.",
		);
		expect(
			movementsPage(snapshot({ movements: [row("m-1", "to trust", { moneyOut: "hobby transfer" })] }))
				.countText,
		).toBe("1 money movement.");
		const empty = movementsPage(snapshot({ movements: [] }));
		expect(empty).toMatchObject({ countText: "No money movements yet.", empty: true, noneShown: false });
	});

	it("filters by Match, kind or person, ignoring case and punctuation, and always counts the whole table", () => {
		const base = snapshot();
		expect(movementsPage(base, "MORTGAGE").rows.map((r) => r.match)).toEqual([
			"borrow mortgage",
			"to mortgage",
		]);
		expect(movementsPage(base, "payback").rows.map((r) => r.match)).toEqual(["to mortgage"]);
		expect(movementsPage(base, "pugsley").rows.map((r) => r.match)).toEqual(["Coffin Cash"]);
		const some = movementsPage(base, "mortgage");
		expect(some.countText).toBe("Showing 2 of 4.");
		const none = movementsPage(base, "zzzz");
		expect(none).toMatchObject({ noneShown: true, empty: false, countText: "Showing 0 of 4." });
	});

	it("offers the kinds: an allowance only for money out, each with a 'not used' first choice", () => {
		const page = movementsPage(snapshot());
		expect(page.moneyInChoices.at(0)).toEqual({ value: "", label: "Not used for money in" });
		expect(page.moneyOutChoices.at(0)).toEqual({ value: "", label: "Not used for money out" });
		expect(page.moneyInChoices.map((c) => c.value)).not.toContain("allowance");
		expect(page.moneyOutChoices.map((c) => c.value)).toContain("allowance");
		expect(page.moneyInChoices).toHaveLength(9);
		expect(page.moneyOutChoices).toHaveLength(10);
		expect(page.moneyOutChoices.at(1)).toEqual({ value: "mortgage borrow", label: "Mortgage borrow" });
		expect(page.personChoices).toEqual([
			{ value: "", label: "Pick a person" },
			{ value: "gomez", label: "Gomez" },
			{ value: "pugsley", label: "Pugsley" },
		]);
	});

	it("marks rows that need fixing, in words, and counts them", () => {
		const page = movementsPage(
			snapshot({
				movements: [
					row("m-1", "to trust", { moneyOut: "hobby transfer" }),
					row("m-2", "To Trust!", { moneyOut: "hobby transfer" }),
					row("m-3", "", { moneyIn: "savings in" }),
					row("m-4", "nothing", {}),
					row("m-5", "allowance word", { moneyOut: "allowance" }),
					row("m-6", "who", { moneyOut: "allowance", personId: "nobody" }),
					row("m-7", "stray", { moneyOut: "savings out", personId: "gomez" }),
					row("m-8", "wrong way", { moneyIn: "allowance", personId: "gomez" }),
				],
			}),
		);
		const byId = (id: string) => page.rows.find((r) => r.id === id)?.problems ?? [];
		expect(byId("m-1")).toEqual([]);
		expect(byId("m-2")).toEqual(['same words as "to trust"']);
		expect(byId("m-3")).toEqual(["needs a Match"]);
		expect(byId("m-4")).toEqual(["needs a kind for money in or money out"]);
		expect(byId("m-5")).toEqual(["an allowance needs the person it's for"]);
		expect(byId("m-6")).toEqual(["an allowance needs the person it's for"]);
		expect(byId("m-7")).toEqual(["only an allowance names a person"]);
		expect(byId("m-8")).toEqual(["an allowance is for money going out only"]);
		expect(page.problemText).toBe("7 need fixing.");
		expect(page.rows.find((r) => r.id === "m-6")?.personLabel).toBe("Someone who isn't listed");
	});

	it("says '1 needs fixing' for one row", () => {
		const page = movementsPage(snapshot({ movements: [row("m-1", "x y", {})] }));
		expect(page.problemText).toBe("1 needs fixing.");
	});

	it("warns, on the row, when an alias uses the same words (the movement wins)", () => {
		const page = movementsPage(snapshot({ aliases: [{ match: "TO MORTGAGE!", merchant: "Mortgage Co" }] }));
		const problems = page.rows.find((r) => r.match === "to mortgage")?.problems ?? [];
		expect(problems).toEqual([
			'An alias ("TO MORTGAGE!", Mortgage Co) uses the same words, so this money movement wins for every line that fits both',
		]);
		expect(page.problemText).toBe("1 needs fixing.");
	});

	describe("an alias with several spellings (MR-200)", () => {
		const several = [{ match: "Graveside | Crypt Cafe", merchant: "Graveside Grocer" }];
		const only = (match: string) =>
			snapshot({ movements: [row("m-9", match, { moneyOut: "savings out" })], aliases: several });

		it("warns on the row when the words equal one spelling, and not when they equal all of them run together", () => {
			expect(movementsPage(only("crypt cafe")).rows[0]?.problems).toEqual([
				'An alias ("Graveside | Crypt Cafe", Graveside Grocer) uses the same words, so this money movement wins for every line that fits both',
			]);
			expect(movementsPage(only("graveside")).rows[0]?.problems).toHaveLength(1);
			expect(movementsPage(only("graveside crypt cafe")).rows[0]?.problems).toEqual([]);
		});

		it("warns in the form for one spelling, and not for all of them joined", () => {
			const check = (match: string) => {
				const result = movementFormCheck(only("x"), form({ match, moneyOut: "savings out" }));
				if (!result.ok) throw new Error("not ok");
				return result.warnings;
			};
			expect(check("Crypt Cafe")).toEqual([
				'An alias ("Graveside | Crypt Cafe") already uses these words and gives Graveside Grocer. A money movement wins for every line that fits both, so the alias stops getting those lines.',
			]);
			expect(check("graveside crypt cafe").filter((w) => w.startsWith("An alias"))).toEqual([]);
		});
	});

	it("does not give a line to a row that has problems, or to the wrong direction", () => {
		const page = movementsPage(
			snapshot({
				movements: [
					row("m-1", "to mortgage", { moneyOut: "mortgage payback" }),
					row("m-2", "to mortgage", { moneyOut: "savings out" }),
				],
				lines: [
					{ text: "to mortgage", amountCents: -100 },
					{ text: "to mortgage", amountCents: 100 },
					{ text: "to mortgage", amountCents: 0 },
				],
			}),
		);
		expect(page.rows.find((r) => r.id === "m-1")?.catchesText).toBe("Decides 1 of 3 recent lines.");
		expect(page.rows.find((r) => r.id === "m-2")?.catchesText).toBe("Decides none of the recent lines.");
	});
});

describe("movementFormCheck", () => {
	const ok = (over: Partial<MovementFormInput>) => {
		const check = movementFormCheck(snapshot(), form(over));
		if (!check.ok) throw new Error(`not ok: ${JSON.stringify(check.errors)}`);
		return check;
	};
	const errors = (over: Partial<MovementFormInput>, snap = snapshot()) => {
		const check = movementFormCheck(snap, form(over));
		if (check.ok) throw new Error("expected errors");
		return check;
	};

	it("turns a good form into the request, trimmed, with nothing for 'none'", () => {
		expect(ok({ match: "  to trust  ", moneyOut: "hobby transfer" }).request).toEqual({
			match: "to trust",
			moneyOut: "hobby transfer",
		});
		expect(ok({ match: "from trust", moneyIn: "trust return" }).request).toEqual({
			match: "from trust",
			moneyIn: "trust return",
		});
		expect(
			ok({ match: "fester", moneyIn: "family loan in", moneyOut: "family loan payback" }).request,
		).toEqual({
			match: "fester",
			moneyIn: "family loan in",
			moneyOut: "family loan payback",
		});
		expect(ok({ id: "m-1", match: "to mortgage", moneyOut: "mortgage payback" }).request.id).toBe("m-1");
	});

	it("asks for a Match, and for one that isn't only the bank's own words", () => {
		expect(errors({ moneyOut: "savings out" }).errors.match).toBe(
			"Enter the words the bank or the note shows for this movement.",
		);
		expect(errors({ match: "and the", moneyOut: "savings out" }).errors.match).toBe(
			"Those words are in too many lines. Add the words that say what it is.",
		);
		expect(errors({ match: "transfer", moneyOut: "savings out" }).errors.match).toBe(
			"Those are the bank's own words, and every line has them. Add the words that say what it is.",
		);
		expect(errors({ match: "a", moneyOut: "savings out" }).errors.match).toBe(
			"One letter would catch almost every line. Enter more words.",
		);
		// Numbers alone are allowed (a store number), like an alias's Match.
		expect(movementFormCheck(snapshot(), form({ match: "4401", moneyOut: "savings out" })).ok).toBe(true);
	});

	it("keeps the Match to 80 characters", () => {
		const long = "a".repeat(MOVEMENT_MAX_MATCH);
		expect(movementFormCheck(snapshot(), form({ match: long, moneyOut: "savings out" })).ok).toBe(true);
		expect(errors({ match: `${long}b`, moneyOut: "savings out" }).errors.match).toBe(
			"Keep the Match to 80 characters or fewer.",
		);
	});

	it("refuses the same words as another row, ignoring case, spaces and punctuation, but not as itself", () => {
		const clash = errors({ match: "TO  Mortgage", moneyOut: "savings out" });
		expect(clash.errors.match).toBe(
			'"to mortgage" already has these words (money out: Mortgage payback). Change that one instead.',
		);
		expect(clash.first).toBe("match");
		expect(
			movementFormCheck(snapshot(), form({ id: "m-1", match: "to mortgage", moneyOut: "savings out" })).ok,
		).toBe(true);
		expect(errors({ match: "overdraft protection", moneyOut: "savings out" }).errors.match).toContain(
			"(money in: Savings in; money out: Savings out)",
		);
		// A row with no kinds at all has nothing to list.
		const bare = snapshot({ movements: [row("m-9", "plain words", {})] });
		expect(errors({ match: "plain words", moneyOut: "savings out" }, bare).errors.match).toBe(
			'"plain words" already has these words. Change that one instead.',
		);
	});

	it("needs a kind for money in or out", () => {
		const none = errors({ match: "to trust" });
		expect(none.errors.moneyIn).toBe("Pick a kind for money in, for money out, or for both.");
		expect(none.first).toBe("moneyIn");
	});

	it("takes only kinds that exist, and an allowance only for money out", () => {
		expect(errors({ match: "to trust", moneyIn: "free money" }).errors.moneyIn).toBe(
			"Pick one of the kinds in the list.",
		);
		expect(errors({ match: "to trust", moneyOut: "free money" }).errors.moneyOut).toBe(
			"Pick one of the kinds in the list.",
		);
		expect(errors({ match: "to trust", moneyIn: "allowance" }).errors.moneyIn).toBe(
			"An allowance is for money going out only. Pick it for money out.",
		);
	});

	it("needs a person from the list for an allowance, and a person only for an allowance", () => {
		expect(errors({ match: "pocket", moneyOut: "allowance" }).errors.person).toBe(
			"Pick the person this allowance is for.",
		);
		expect(errors({ match: "pocket", moneyOut: "allowance", personId: "nobody" }).errors.person).toBe(
			"Pick one of the people in the list.",
		);
		expect(errors({ match: "pocket", moneyOut: "savings out", personId: "gomez" }).errors.person).toBe(
			"Only an allowance is for a person. Clear this, or pick Allowance for money out.",
		);
		expect(errors({ match: "pocket", moneyIn: "savings in", personId: "gomez" }).errors.person).toBe(
			"Only an allowance is for a person. Clear this, or pick Allowance for money out.",
		);
		expect(ok({ match: "pocket", moneyOut: "allowance", personId: "pugsley" }).request).toEqual({
			match: "pocket",
			moneyOut: "allowance",
			personId: "pugsley",
		});
	});

	it("names the first field to fix in the form's order, with every mistake on its own field", () => {
		const bad = errors({ match: "", moneyIn: "allowance", moneyOut: "allowance" });
		expect(Object.keys(bad.errors)).toEqual(["match", "moneyIn", "person"]);
		expect(bad.first).toBe("match");
		expect(errors({ match: "pocket", moneyIn: "allowance", moneyOut: "allowance" }).first).toBe("moneyIn");
		expect(errors({ match: "pocket", moneyOut: "allowance" }).first).toBe("person");
	});

	it("warns, without blocking, when an alias uses the same words", () => {
		const check = ok({ match: "graveside", moneyOut: "savings out" });
		expect(check.warnings).toContain(
			'An alias ("Graveside") already uses these words and gives Graveside Grocer. A money movement wins for every line that fits both, so the alias stops getting those lines.',
		);
	});

	it("warns when saving would turn lines an alias names today into money movements", () => {
		const check = ok({ match: "graveside", moneyOut: "savings out" });
		expect(check.warnings).toContain(
			"1 recent line is named by an alias today. Saving makes it a money movement.",
		);
		const two = movementFormCheck(
			snapshot({
				lines: [
					{ text: "Graveside Grocer", amountCents: -100 },
					{ text: "Graveside Fuel", amountCents: -200 },
				],
			}),
			form({ match: "graveside", moneyOut: "savings out" }),
		);
		expect(two.ok && two.warnings).toContain(
			"2 recent lines are named by an alias today. Saving makes them money movements.",
		);
		// No warning when nothing an alias names would change.
		expect(ok({ match: "pocket", moneyOut: "savings out" }).warnings).toEqual([]);
	});
});

describe("movementCatches", () => {
	it("asks for words first", () => {
		const report = movementCatches(snapshot(), blank);
		expect(report).toMatchObject({ lines: [], caught: 0, wins: 0, changed: 0, named: 0 });
		expect(report.summary).toBe("Type the words to see which recent lines they catch.");
	});

	it("says there are no recent lines", () => {
		expect(movementCatches(snapshot({ lines: [] }), form({ match: "x y" })).summary).toBe(
			"There are no recent lines to compare.",
		);
	});

	it("says when no line fits", () => {
		expect(movementCatches(snapshot(), form({ match: "zebra", moneyOut: "savings out" })).summary).toBe(
			"These words catch none of the 4 recent lines.",
		);
	});

	it("lists a line the draft decides, and what it read as before", () => {
		const report = movementCatches(snapshot(), form({ match: "graveside", moneyOut: "savings out" }));
		expect(report.lines).toEqual([
			{
				text: "Graveside Grocer",
				amountText: "−$40.00",
				amountCents: -4_000,
				outcome: "wins",
				outcomeText: "Becomes Savings out.",
				changes: true,
				todayText: "Graveside Grocer",
			},
		]);
		expect(report).toMatchObject({ caught: 1, wins: 1, changed: 1, named: 1 });
		expect(report.summary).toBe(
			"These words fit 1 of 4 recent lines; 1 would become a money movement (1 named by an alias today).",
		);
	});

	it("says a longer movement keeps the line", () => {
		const report = movementCatches(snapshot(), form({ match: "mortgage", moneyOut: "savings out" }));
		const line = report.lines.find((l) => l.text === "Online transfer to mortgage escrow");
		expect(line).toMatchObject({
			outcome: "other",
			outcomeText: 'Another money movement wins: Mortgage payback (from "to mortgage").',
			changes: false,
		});
		expect(report.wins).toBe(0);
		expect(report.summary).toBe("These words fit 2 of 4 recent lines; 0 would become money movements.");
	});

	it("says when the words fit but the row has no kind for the way the money goes", () => {
		const report = movementCatches(snapshot(), form({ match: "borrow mortgage", moneyOut: "savings out" }));
		// The existing "borrow mortgage" row keeps money in; the draft is a second row with the same words, so it is only for money out.
		const line = report.lines.find((l) => l.amountText === "$150.00");
		expect(line).toMatchObject({
			outcome: "wrongWay",
			outcomeText: "These words fit, but this row has no kind for money coming in.",
		});
		const out = movementCatches(snapshot(), form({ match: "to mortgage", moneyIn: "savings in" }));
		expect(out.lines.find((l) => l.amountText === "−$725.00")?.outcomeText).toBe(
			"These words fit, but this row has no kind for money going out.",
		);
	});

	it("reads a line with no amount as having no direction", () => {
		const report = movementCatches(
			snapshot({ lines: [{ text: "to trust note", amountCents: 0 }] }),
			form({ match: "to trust", moneyOut: "hobby transfer" }),
		);
		expect(report.lines.at(0)).toMatchObject({
			outcome: "noDirection",
			outcomeText: "A line with no amount has no direction, so no money movement reads it.",
		});
		expect(report.wins).toBe(0);
	});

	it("replaces the row being edited rather than counting it twice", () => {
		const report = movementCatches(
			snapshot(),
			form({ id: "m-1", match: "to mortgage", moneyOut: "savings out" }),
		);
		expect(report.lines.at(0)).toMatchObject({
			outcome: "wins",
			outcomeText: "Becomes Savings out.",
			changes: true,
			todayText: "money movement: Mortgage payback",
		});
	});

	it("does not call a line changed when the draft reads it the way it is read today", () => {
		const report = movementCatches(
			snapshot(),
			form({ id: "m-1", match: "to mortgage escrow", moneyOut: "mortgage payback" }),
		);
		expect(report.lines.at(0)).toMatchObject({ outcome: "wins", changes: false });
		expect(report.changed).toBe(0);
	});

	it("shows the first lines only, but counts them all", () => {
		const lines = Array.from({ length: MOVEMENT_CATCH_LIST_LIMIT + 5 }, (_, i) => ({
			text: `to trust ${String(i)}`,
			amountCents: -100,
		}));
		const report = movementCatches(
			snapshot({ lines }),
			form({ match: "to trust", moneyOut: "hobby transfer" }),
		);
		expect(report.lines).toHaveLength(MOVEMENT_CATCH_LIST_LIMIT);
		expect(report.caught).toBe(MOVEMENT_CATCH_LIST_LIMIT + 5);
		expect(report.wins).toBe(MOVEMENT_CATCH_LIST_LIMIT + 5);
		expect(report.summary).toContain("30 would become money movements");
	});

	describe("a note's #tag counts as the word it spells", () => {
		const tagged = snapshot({
			movements: [],
			aliases: [{ match: "Venmo", merchant: "Venmo Transfer" }],
			lines: [
				// The plain text is the note without its tags (how aliases read it); the note keeps them.
				{ text: "Venmo birthday", note: "Venmo birthday #cousin", amountCents: -2_000 },
				{ text: "Venmo lunch", note: "Venmo lunch #cousins", amountCents: -1_500 },
				{ text: "Venmo refund", note: "Venmo refund #cousin", amountCents: 3_000 },
				{ text: "Venmo plain", amountCents: -500 },
			],
		});

		it.each(["cousin", "#cousin", "Cousin"])("catches a #cousin note with a Match typed as %s", (match) => {
			const report = movementCatches(tagged, form({ match, moneyOut: "family loan payback" }));
			expect(report.lines.map((l) => [l.text, l.outcome, l.outcomeText])).toEqual([
				["Venmo birthday", "wins", "Becomes Family loan payback."],
				// The same tag on money coming in: the row has no kind for it.
				["Venmo refund", "wrongWay", "These words fit, but this row has no kind for money coming in."],
			]);
			expect(report.caught).toBe(2);
			expect(report.wins).toBe(1);
			// The alias read the line without its tag today, and the movement changes it.
			expect(report.changed).toBe(1);
			expect(report.named).toBe(1);
		});

		it("never catches #cousins, a longer word", () => {
			const report = movementCatches(tagged, form({ match: "#cousin", moneyOut: "family loan payback" }));
			expect(report.lines.map((l) => l.text)).not.toContain("Venmo lunch");
		});

		it("reads money in the other way round", () => {
			const report = movementCatches(tagged, form({ match: "#cousin", moneyIn: "savings in" }));
			expect(report.lines.map((l) => [l.text, l.outcome])).toEqual([
				["Venmo birthday", "wrongWay"],
				["Venmo refund", "wins"],
			]);
		});

		it("reads an alias from the note without its tags, as reconcile does", () => {
			const lines = [{ text: "Venmo birthday", note: "Venmo birthday #cousin", amountCents: -2_000 }];
			// "birthday cousin" fits only if the tag counts, so no alias names this line today.
			const report = movementCatches(
				snapshot({
					movements: [],
					aliases: [{ match: "birthday cousin", merchant: "Wrong Merchant" }],
					lines,
				}),
				form({ match: "#cousin", moneyOut: "family loan payback" }),
			);
			expect(report.lines.at(0)).toMatchObject({ outcome: "wins", todayText: "Venmo birthday" });
			expect(report.named).toBe(0);
		});

		it("says what the table does today with a tagged note", () => {
			const saved = snapshot({
				movements: [row("m-9", "#cousin", { moneyOut: "family loan payback" })],
				aliases: [],
				lines: [{ text: "Venmo birthday", note: "Venmo birthday #cousin", amountCents: -2_000 }],
			});
			const report = movementCatches(saved, form({ match: "venmo", moneyOut: "savings out" }));
			expect(report.lines.at(0)).toMatchObject({
				outcome: "other",
				outcomeText: 'Another money movement wins: Family loan payback (from "#cousin").',
				todayText: "money movement: Family loan payback",
			});
		});
	});

	it("leaves a row with problems out of the table it compares with", () => {
		const report = movementCatches(
			snapshot({
				movements: [
					row("m-1", "to trust", { moneyOut: "hobby transfer" }),
					row("m-2", "To Trust", { moneyOut: "savings out" }),
				],
				lines: [{ text: "to trust", amountCents: -100 }],
			}),
			form({ match: "trust", moneyOut: "trust return" }),
		);
		expect(report.lines.at(0)).toMatchObject({
			outcome: "other",
			todayText: "money movement: Hobby transfer",
		});
	});
});

describe("movementTryLine", () => {
	it("asks for a line", () => {
		expect(movementTryLine(snapshot(), { text: "  ", moneyIn: false })).toEqual({
			kind: "empty",
			text: "Paste a bank line to see what the money movements make of it.",
		});
	});

	it("reads a line as a money movement, the way the money goes", () => {
		expect(
			movementTryLine(snapshot(), { text: "Online transfer to mortgage escrow", moneyIn: false }),
		).toEqual({
			kind: "movement",
			text: 'Mortgage payback, from the words "to mortgage".',
			movement: "mortgage payback",
			rowId: "m-1",
		});
		// The same words going the other way are not that movement.
		expect(
			movementTryLine(snapshot(), { text: "Online transfer to mortgage escrow", moneyIn: true }),
		).toMatchObject({ kind: "none" });
	});

	it("says an alias fits too, and the movement wins", () => {
		const result = movementTryLine(
			snapshot({ aliases: [{ match: "mortgage escrow", merchant: "Escrow Co" }] }),
			{ text: "Online transfer to mortgage escrow", moneyIn: false },
		);
		expect(result).toMatchObject({ kind: "movement", alias: "Escrow Co" });
		expect(result.text).toBe(
			'Mortgage payback, from the words "to mortgage". An alias (Escrow Co) fits too, and the money movement wins.',
		);
	});

	it("reads a pasted note's #tag as the word it spells, the way reconcile reads a note", () => {
		const rows = snapshot({
			movements: [row("m-9", "#cousin", { moneyOut: "family loan payback" })],
			aliases: [{ match: "Venmo", merchant: "Venmo Transfer" }],
		});
		expect(movementTryLine(rows, { text: "Venmo birthday #cousin", moneyIn: false })).toEqual({
			kind: "movement",
			text: 'Family loan payback, from the words "#cousin". An alias (Venmo Transfer) fits too, and the money movement wins.',
			movement: "family loan payback",
			rowId: "m-9",
			alias: "Venmo Transfer",
		});
		// Money in with the same tag is nothing, and a longer word is another word.
		expect(movementTryLine(rows, { text: "Venmo birthday #cousin", moneyIn: true })).toMatchObject({
			kind: "alias",
			merchant: "Venmo Transfer",
		});
		expect(movementTryLine(rows, { text: "Venmo birthday #cousins", moneyIn: false })).toMatchObject({
			kind: "alias",
		});
		// A Match typed without the # reads the same tag.
		const plain = snapshot({ movements: [row("m-9", "cousin", { moneyOut: "family loan payback" })] });
		expect(movementTryLine(plain, { text: "Venmo birthday #cousin", moneyIn: false })).toMatchObject({
			kind: "movement",
			rowId: "m-9",
		});
	});

	it("says no alias fits too when only the tag would make it fit", () => {
		const rows = snapshot({
			movements: [row("m-9", "#cousin", { moneyOut: "family loan payback" })],
			aliases: [{ match: "Venmo birthday cousin", merchant: "Wrong Merchant" }],
		});
		const result = movementTryLine(rows, { text: "Venmo birthday #cousin", moneyIn: false });
		expect(result).toMatchObject({ kind: "movement", rowId: "m-9" });
		expect(result).not.toHaveProperty("alias");
	});

	it("reads the alias from the line without its tags", () => {
		const rows = snapshot({
			movements: [],
			aliases: [{ match: "Venmo birthday cousin", merchant: "Wrong Merchant" }],
		});
		// Reconcile pairs and names a note without its tags, so the tag word can't make an alias fit.
		expect(movementTryLine(rows, { text: "Venmo birthday #cousin", moneyIn: false })).toMatchObject({
			kind: "none",
		});
	});

	it("says when only an alias fits", () => {
		expect(movementTryLine(snapshot(), { text: "Graveside Grocer", moneyIn: false })).toEqual({
			kind: "alias",
			text: "No money movement fits, so an alias names it: Graveside Grocer.",
			merchant: "Graveside Grocer",
		});
	});

	it("says when nothing fits, for each direction", () => {
		expect(movementTryLine(snapshot(), { text: "Zzz Unknown Shop", moneyIn: false })).toEqual({
			kind: "none",
			text: "No money movement fits money going out. It is an ordinary line.",
		});
		expect(movementTryLine(snapshot(), { text: "Zzz Unknown Shop", moneyIn: true }).text).toBe(
			"No money movement fits money coming in. It is an ordinary line.",
		);
	});
});
