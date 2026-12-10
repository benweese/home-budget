import { describe, expect, it } from "vitest";
import {
	blankFundCorrectionForm,
	blankFundMoneyForm,
	FUND_CORRECTION_MAX_CENTS,
	FUND_DEFAULT_NOTE,
	FUND_MAX_CENTS,
	FUND_MAX_NOTE,
	fundCorrectionAmount,
	fundCorrectionCheck,
	fundCorrectionDone,
	fundCorrectionName,
	fundEntryAmount,
	fundEntryNote,
	fundLeftText,
	fundLeftWords,
	fundMoneyCheck,
	fundOwedWords,
	fundSentence,
	fundSettlement,
	fundTally,
	parseIsoDate,
	type FundCorrectionFacts,
	type FundCorrectionInput,
	type FundMoneyFacts,
	type FundMoneyInput,
} from "../src/index.ts";

const d = parseIsoDate;
const facts: FundMoneyFacts = { today: d("2026-12-10"), start: d("2026-12-01"), tallyCents: 14_500 };
const input: FundMoneyInput = { amountText: "25", day: "2026-12-09", note: "Card from Uncle" };

describe("fundTally, what savings owes checking and the settlement line (MR-135)", () => {
	// A $1,000.00 fund: $300.00 paid from checking, $150.00 paid back from savings.
	const figures = { start: 100_000, spent: 30_000, returned: 0, paidBack: 15_000 };

	it("the fund is its start less what was spent and given back; paid back never raises it", () => {
		expect(fundTally(figures)).toEqual({ ...figures, tally: 70_000, owed: 15_000 });
		expect(fundTally({ ...figures, paidBack: 0 }).tally).toBe(70_000);
		expect(fundTally({ ...figures, paidBack: 999_999 }).tally).toBe(70_000);
		expect(fundTally({ start: 100, spent: 250, returned: 0, paidBack: 0 }).tally).toBe(-150);
		expect(fundTally({ start: 1_000, spent: 300, returned: 200, paidBack: 0 }).tally).toBe(500);
	});

	it("savings owes checking what was paid out, less what came back", () => {
		expect(fundTally({ start: 100_000, spent: 30_000, returned: 0, paidBack: 0 }).owed).toBe(30_000);
		expect(fundTally(figures).owed).toBe(15_000);
		expect(fundTally({ ...figures, paidBack: 30_000 }).owed).toBe(0);
		// More came back than went out: checking is ahead (a negative owed).
		expect(fundTally({ ...figures, paidBack: 30_500 }).owed).toBe(-500);
		// A check back is money out of checking too.
		expect(fundTally({ start: 100_000, spent: 30_000, returned: 5_000, paidBack: 0 }).owed).toBe(35_000);
	});

	it("words what is owed, and when checking is ahead", () => {
		expect(fundOwedWords(figures)).toBe("Owed to checking: $150.00.");
		expect(fundOwedWords({ ...figures, paidBack: 30_000 })).toBe("Nothing owed to checking.");
		expect(fundOwedWords({ ...figures, paidBack: 30_050 })).toBe("Checking is $0.50 ahead.");
		expect(fundOwedWords({ start: 5, spent: 1, returned: 0, paidBack: 0 })).toBe("Owed to checking: $0.01.");
	});

	it("says nothing while the fund is still running", () => {
		expect(fundSettlement(figures, false)).toEqual({ kind: "none", text: "" });
		expect(fundSettlement({ start: 0, spent: 0, returned: 0, paidBack: 0 }, false)).toEqual({
			kind: "none",
			text: "",
		});
	});

	it("once it is over: move what is owed to checking, move any surplus back, or nothing to settle", () => {
		expect(fundSettlement(figures, true)).toEqual({
			kind: "to-checking",
			text: "Move $150.00 from savings to checking.",
		});
		expect(fundSettlement({ ...figures, paidBack: 30_000 }, true)).toEqual({
			kind: "even",
			text: "Nothing to settle.",
		});
		expect(fundSettlement({ ...figures, paidBack: 31_000 }, true)).toEqual({
			kind: "to-savings",
			text: "Move $10.00 from checking to savings.",
		});
		expect(fundSettlement({ start: 0, spent: 1, returned: 0, paidBack: 0 }, true).text).toBe(
			"Move $0.01 from savings to checking.",
		);
		expect(fundSettlement({ start: 0, spent: 1, returned: 0, paidBack: 2 }, true).text).toBe(
			"Move $0.01 from checking to savings.",
		);
	});

	it("says the tally in a sentence", () => {
		expect(fundSentence(figures)).toBe(
			"$1,000.00 to start, $300.00 spent, $0.00 given back: $700.00 left. Owed to checking: $150.00.",
		);
		expect(fundSentence({ start: 100, spent: 250, returned: 0, paidBack: 250 })).toBe(
			"$1.00 to start, $2.50 spent, $0.00 given back: $1.50 over. Nothing owed to checking.",
		);
		// Exactly nothing left is "left", not "over".
		expect(fundSentence({ start: 250, spent: 250, returned: 0, paidBack: 0 })).toBe(
			"$2.50 to start, $2.50 spent, $0.00 given back: $0.00 left. Owed to checking: $2.50.",
		);
		expect(fundSentence({ start: 251, spent: 250, returned: 0, paidBack: 0 }).includes("$0.01 left.")).toBe(
			true,
		);
	});
});

describe("fundMoneyCheck (MR-135)", () => {
	it("a check back of the last cent the fund holds is allowed, and one more is not", () => {
		const one: FundMoneyFacts = { ...facts, tallyCents: 1 };
		expect(fundMoneyCheck("return", one, { ...input, amountText: "0.01" })).toMatchObject({
			ok: true,
			request: { kind: "return", cents: 1 },
		});
		expect(fundMoneyCheck("return", one, { ...input, amountText: "0.02" })).toMatchObject({
			ok: false,
			errors: { amount: "The fund holds only $0.01. Give back that much or less." },
		});
		expect(
			fundMoneyCheck("return", { ...one, tallyCents: 0 }, { ...input, amountText: "0.01" }),
		).toMatchObject({
			ok: false,
			errors: { amount: "The fund holds nothing to give back." },
		});
	});

	it("a good deposit is the request to send", () => {
		expect(fundMoneyCheck("deposit", facts, input)).toEqual({
			ok: true,
			request: { kind: "deposit", cents: 2_500, day: "2026-12-09", note: "Card from Uncle" },
		});
	});

	it("starts with today's date and nothing else", () => {
		expect(blankFundMoneyForm(d("2026-12-10"))).toEqual({ amountText: "", day: "2026-12-10", note: "" });
	});

	it("each mistake is on its own field, first in the form's order", () => {
		const bad = fundMoneyCheck("deposit", facts, {
			amountText: "",
			day: "",
			note: "x".repeat(FUND_MAX_NOTE + 1),
		});
		expect(bad).toMatchObject({ ok: false, first: "amount" });
		if (bad.ok) return;
		expect(Object.keys(bad.errors)).toEqual(["amount", "day", "note"]);
		expect(bad.errors.day).toBe("Pick a day.");
		expect(bad.errors.note).toBe("Keep the note to 80 characters or fewer.");
	});

	it("an amount must be more than $0, whole cents, and at most the ceiling", () => {
		const amount = (text: string) => {
			const checked = fundMoneyCheck("deposit", facts, { ...input, amountText: text });
			return checked.ok ? "ok" : checked.errors.amount;
		};
		expect(amount("0")).toBe("Enter an amount more than $0.");
		expect(amount("1.005")).toMatch(/cent|dollars/i);
		expect(amount("abc")).toBeTruthy();
		expect(amount("0.01")).toBe("ok");
		expect(amount("1000000")).toBe("ok");
		expect(amount("1000000.01")).toBe("Keep it to $1,000,000.00 or less.");
		expect(FUND_MAX_CENTS).toBe(100_000_000);
	});

	it("a day must be real and not before the fund's first day; the day it starts is fine, a later one too", () => {
		const day = (text: string) => {
			const checked = fundMoneyCheck("deposit", facts, { ...input, day: text });
			return checked.ok ? "ok" : checked.errors.day;
		};
		expect(day("2026-02-30")).toBe("Pick a real day.");
		expect(day("2026-11-30")).toBe("Pick Dec 1, 2026 or later: that is the fund's first day.");
		expect(day("2026-12-01")).toBe("ok");
		expect(day("2026-12-25")).toBe("ok");
	});

	it("a note of exactly the limit is fine, and is trimmed", () => {
		const ok = fundMoneyCheck("deposit", facts, { ...input, note: ` ${"x".repeat(FUND_MAX_NOTE)} ` });
		expect(ok).toMatchObject({ ok: true, request: { note: "x".repeat(FUND_MAX_NOTE) } });
		expect(fundMoneyCheck("deposit", facts, { ...input, note: "" })).toMatchObject({
			ok: true,
			request: { note: "" },
		});
	});

	it("a check back can't be more than the fund holds", () => {
		const back = (text: string, tallyCents = 14_500) => {
			const checked = fundMoneyCheck("return", { ...facts, tallyCents }, { ...input, amountText: text });
			return checked.ok ? "ok" : checked.errors.amount;
		};
		expect(back("145")).toBe("ok");
		expect(back("145.01")).toBe("The fund holds only $145.00. Give back that much or less.");
		expect(back("1", 0)).toBe("The fund holds nothing to give back.");
		expect(back("1", -500)).toBe("The fund holds nothing to give back.");
		// A deposit has no such limit.
		expect(fundMoneyCheck("deposit", { ...facts, tallyCents: 0 }, input).ok).toBe(true);
	});

	it("an amount over the ceiling is refused for a check back with the ceiling words, not the holds words", () => {
		const checked = fundMoneyCheck(
			"return",
			{ ...facts, tallyCents: 500_000_000 },
			{ ...input, amountText: "2000000" },
		);
		expect(checked).toMatchObject({ ok: false, errors: { amount: "Keep it to $1,000,000.00 or less." } });
	});
});

describe("what the entry says and does", () => {
	it("the note is what was typed, or the default words, then the fund's tag", () => {
		expect(fundEntryNote({ kind: "deposit", note: "Card from Uncle" }, "gift")).toBe("Card from Uncle #gift");
		expect(fundEntryNote({ kind: "deposit", note: "" }, "gift")).toBe(`${FUND_DEFAULT_NOTE.deposit} #gift`);
		expect(fundEntryNote({ kind: "return", note: "" }, "gift")).toBe(`${FUND_DEFAULT_NOTE.return} #gift`);
	});

	it("a deposit comes in and a check back goes out", () => {
		expect(fundEntryAmount({ kind: "deposit", cents: 2_500 })).toBe(2_500);
		expect(fundEntryAmount({ kind: "return", cents: 2_500 })).toBe(-2_500);
	});
});

describe("a correction on a fund's tally (MR-138)", () => {
	// $1,000.00 to start, $300.00 spent, $150.00 paid back, then a correction that takes $50.00 off what is left.
	const figures = { start: 100_000, spent: 30_000, returned: 0, paidBack: 15_000, adjusted: 5_000 };

	it("comes off what is left and adds to what is owed, like spending", () => {
		expect(fundTally(figures)).toEqual({ ...figures, tally: 65_000, owed: 20_000 });
		expect(fundTally({ ...figures, adjusted: -4_000 })).toMatchObject({ tally: 74_000, owed: 11_000 });
		expect(fundTally({ ...figures, adjusted: 0 })).toMatchObject({ tally: 70_000, owed: 15_000 });
		// Absent reads as 0.
		const plain = {
			start: figures.start,
			spent: figures.spent,
			returned: figures.returned,
			paidBack: figures.paidBack,
		};
		expect(fundTally(plain)).toMatchObject({ tally: 70_000, owed: 15_000 });
	});

	it("words what is owed and settles on the corrected number", () => {
		expect(fundOwedWords(figures)).toBe("Owed to checking: $200.00.");
		expect(fundSettlement(figures, true)).toEqual({
			kind: "to-checking",
			text: "Move $200.00 from savings to checking.",
		});
	});

	it("says it in the sentence only when the fund was corrected", () => {
		expect(fundSentence(figures)).toBe(
			"$1,000.00 to start, $300.00 spent, $0.00 given back, \u2212$50.00 by corrections: $650.00 left. Owed to checking: $200.00.",
		);
		expect(fundSentence({ ...figures, adjusted: -4_000 })).toContain(", $40.00 by corrections:");
		const plain = {
			start: figures.start,
			spent: figures.spent,
			returned: figures.returned,
			paidBack: figures.paidBack,
		};
		expect(fundSentence(plain)).not.toContain("correction");
	});

	it("writes a correction as money: taken off is red-minus, put back is plain", () => {
		expect(fundCorrectionAmount(5_000)).toBe("\u2212$50.00");
		expect(fundCorrectionAmount(-4_000)).toBe("$40.00");
	});
});

describe("fundCorrectionCheck: type what the fund should have left (MR-138)", () => {
	const facts: FundCorrectionFacts = {
		today: d("2026-12-10"),
		start: d("2026-12-01"),
		startCents: 100_000,
		leftCents: 70_000,
	};
	const typed = (extra: Partial<FundCorrectionInput> = {}): FundCorrectionInput => ({
		leftText: "650",
		day: "2026-12-10",
		note: "",
		...extra,
	});
	const refusedWith = (input: FundCorrectionInput, f: FundCorrectionFacts = facts) => {
		const checked = fundCorrectionCheck(f, input);
		if (checked.ok) throw new Error("expected a refusal");
		return checked;
	};

	it("turns what Left should be into the difference to record", () => {
		expect(fundCorrectionCheck(facts, typed())).toEqual({
			ok: true,
			request: { leftCents: 65_000, deltaCents: 5_000, day: d("2026-12-10"), note: "" },
		});
		// Left goes UP: the correction is negative.
		expect(fundCorrectionCheck(facts, typed({ leftText: "$740.50" }))).toMatchObject({
			ok: true,
			request: { leftCents: 74_050, deltaCents: -4_050 },
		});
	});

	it("reads dollars and cents the way every amount field does, with a leading minus for a fund that is over", () => {
		expect(fundCorrectionCheck(facts, typed({ leftText: "  1,000.00 " }))).toMatchObject({
			ok: true,
			request: { leftCents: 100_000, deltaCents: -30_000 },
		});
		expect(fundCorrectionCheck(facts, typed({ leftText: "-35.00" }))).toMatchObject({
			ok: true,
			request: { leftCents: -3_500, deltaCents: 73_500 },
		});
		expect(fundCorrectionCheck(facts, typed({ leftText: "\u221235" }))).toMatchObject({
			ok: true,
			request: { leftCents: -3_500 },
		});
		expect(fundCorrectionCheck(facts, typed({ leftText: "0" }))).toMatchObject({
			ok: true,
			request: { leftCents: 0, deltaCents: 70_000 },
		});
	});

	it("keeps a trimmed note and the day", () => {
		expect(
			fundCorrectionCheck(facts, typed({ note: "  missed the cake  ", day: "2026-12-03" })),
		).toMatchObject({
			ok: true,
			request: { note: "missed the cake", day: d("2026-12-03") },
		});
	});

	it("refuses what is not an amount, with the mistake on the field", () => {
		for (const text of ["", "abc", "12.345", "1.2.3", "$", "--5"]) {
			const refused = refusedWith(typed({ leftText: text }));
			expect(refused.first).toBe("left");
			expect(refused.errors.left).toBe("Enter an amount in dollars and cents, like 12.50.");
		}
		expect(refusedWith(typed({ leftText: "1000001" })).errors.left).toBe("Keep it to $1,000,000.00 or less.");
		expect(FUND_CORRECTION_MAX_CENTS).toBe(FUND_MAX_CENTS);
	});

	it("refuses more than the fund started with, and says where that is changed", () => {
		expect(refusedWith(typed({ leftText: "1000.01" })).errors.left).toBe(
			"The fund started with $1,000.00, so it can't have more than that left. Change its starting amount instead.",
		);
		expect(fundCorrectionCheck(facts, typed({ leftText: "1000" })).ok).toBe(true);
	});

	it("refuses what it already shows: nothing would change", () => {
		expect(refusedWith(typed({ leftText: "700.00" })).errors.left).toBe(
			"It already shows $700.00 left. Type what it should be.",
		);
		expect(refusedWith(typed({ leftText: "-35" }), { ...facts, leftCents: -3_500 }).errors.left).toBe(
			"It already shows $35.00 over. Type what it should be.",
		);
	});

	it("refuses a day that is not real, before the fund's first day, or still to come", () => {
		expect(refusedWith(typed({ day: "" })).errors.day).toBe("Pick a day.");
		expect(refusedWith(typed({ day: "2026-02-30" })).errors.day).toBe("Pick a real day.");
		expect(refusedWith(typed({ day: "2026-11-30" })).errors.day).toBe(
			"Pick Dec 1, 2026 or later: that is the fund's first day.",
		);
		expect(refusedWith(typed({ day: "2026-12-11" })).errors.day).toBe("Pick today or an earlier day.");
		expect(fundCorrectionCheck(facts, typed({ day: "2026-12-01" })).ok).toBe(true);
	});

	it("limits the note, and reports the first mistake in the form's order", () => {
		expect(refusedWith(typed({ note: "x".repeat(FUND_MAX_NOTE + 1) })).errors.note).toBe(
			"Keep the note to 80 characters or fewer.",
		);
		expect(fundCorrectionCheck(facts, typed({ note: "x".repeat(FUND_MAX_NOTE) })).ok).toBe(true);
		const all = refusedWith({ leftText: "x", day: "", note: "x".repeat(FUND_MAX_NOTE + 1) });
		expect(Object.keys(all.errors)).toEqual(["left", "day", "note"]);
		expect(all.first).toBe("left");
		expect(refusedWith(typed({ day: "", note: "x".repeat(FUND_MAX_NOTE + 1) })).first).toBe("day");
		expect(refusedWith(typed({ note: "x".repeat(FUND_MAX_NOTE + 1) })).first).toBe("note");
	});
});

describe("the correction form's words (MR-138)", () => {
	it("starts on what the fund shows now, today, no note", () => {
		expect(blankFundCorrectionForm(d("2026-12-10"), 70_000)).toEqual({
			leftText: "700.00",
			day: "2026-12-10",
			note: "",
		});
		expect(blankFundCorrectionForm(d("2026-12-10"), -3_505).leftText).toBe("-35.05");
		expect(blankFundCorrectionForm(d("2026-12-10"), 5).leftText).toBe("0.05");
		expect(fundLeftText(0)).toBe("0.00");
		expect(fundLeftText(123_456)).toBe("1234.56");
	});

	it("says left or over", () => {
		expect(fundLeftWords(70_000)).toBe("$700.00 left");
		expect(fundLeftWords(0)).toBe("$0.00 left");
		expect(fundLeftWords(-3_500)).toBe("$35.00 over");
	});

	it("says what a saved correction did to Left and to what is owed", () => {
		const base = { day: d("2026-12-10"), note: "" };
		expect(fundCorrectionDone({ ...base, leftCents: 65_000, deltaCents: 5_000 })).toBe(
			"The fund now has $650.00 left. Owed to checking went up by $50.00.",
		);
		expect(fundCorrectionDone({ ...base, leftCents: 74_050, deltaCents: -4_050 })).toBe(
			"The fund now has $740.50 left. Owed to checking went down by $40.50.",
		);
		expect(fundCorrectionDone({ ...base, leftCents: -3_500, deltaCents: 73_500 })).toBe(
			"The fund is now $35.00 over. Owed to checking went up by $735.00.",
		);
	});

	it("names a correction in the history", () => {
		expect(fundCorrectionName("")).toBe("Correction");
		expect(fundCorrectionName("missed the cake")).toBe("Correction: missed the cake");
	});
});
