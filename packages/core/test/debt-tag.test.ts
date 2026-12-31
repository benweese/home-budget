import { describe, expect, it } from "vitest";
import {
	debtCheck,
	debtLiveCents,
	debtTagMoves,
	debtTagProblem,
	debtTagWords,
	familyLoanEntryMove,
	familyLoanOwed,
	parseIsoDate,
	type Debt,
	type DebtTagContext,
	type DebtTagEntry,
	type MovementRow,
	type TagVocabulary,
} from "../src/index.ts";

const d = parseIsoDate;
const vocabulary: TagVocabulary = {
	envelopes: [
		{ tag: "groceries", envelopeId: "env-groceries" },
		{ tag: "games", envelopeId: "env-games" },
	],
	owners: [{ tag: "morticia", ownerId: "p1" }],
	debts: [
		{ tag: "examplecard", debtId: "debt-a" },
		{ tag: "sample-loan", debtId: "debt-b" },
	],
};
const line = (over: Partial<DebtTagEntry>): DebtTagEntry => ({
	date: d("2026-12-05"),
	amountCents: -25_000,
	status: "posted",
	note: "Agency payment #examplecard",
	...over,
});

describe("debtTagMoves (MR-485)", () => {
	it("reads money out as a payment: it lowers the debt by its amount", () => {
		expect(debtTagMoves(line({}), vocabulary)).toEqual([
			{ debtId: "debt-a", date: d("2026-12-05"), cents: -25_000 },
		]);
	});

	it("reads money in as a charge side: it raises the debt", () => {
		expect(debtTagMoves(line({ amountCents: 4_000, note: "Refund #examplecard" }), vocabulary)).toEqual([
			{ debtId: "debt-a", date: d("2026-12-05"), cents: 4_000 },
		]);
	});

	it("counts a charged and a pending line, never a planned one or a zero one", () => {
		expect(debtTagMoves(line({ status: "charged" }), vocabulary)).toHaveLength(1);
		expect(debtTagMoves(line({ status: "pending" }), vocabulary)).toHaveLength(1);
		expect(debtTagMoves(line({ status: "planned" }), vocabulary)).toEqual([]);
		expect(debtTagMoves(line({ amountCents: 0 }), vocabulary)).toEqual([]);
	});

	it("moves nothing for a note with no debt tag, a look-alike, or a household with no debts", () => {
		expect(debtTagMoves(line({ note: "Groceries #groceries" }), vocabulary)).toEqual([]);
		expect(debtTagMoves(line({ note: "x #examplecards" }), vocabulary)).toEqual([]);
		expect(debtTagMoves(line({}), { ...vocabulary, debts: [] })).toEqual([]);
		expect(debtTagMoves(line({}), { envelopes: vocabulary.envelopes, owners: vocabulary.owners })).toEqual(
			[],
		);
	});

	it("moves nothing when the split does not add up", () => {
		expect(debtTagMoves(line({ note: "x #examplecard:300 #sample-loan:100" }), vocabulary)).toEqual([]);
	});
});

describe("one payment split across debts (MR-486)", () => {
	it("lowers each debt by its own amount, the bare tag taking the rest", () => {
		const moves = debtTagMoves(
			line({ amountCents: -20_000, note: "Agency #examplecard:120 #sample-loan" }),
			vocabulary,
		);
		expect(moves).toEqual([
			{ debtId: "debt-a", date: d("2026-12-05"), cents: -12_000 },
			{ debtId: "debt-b", date: d("2026-12-05"), cents: -8_000 },
		]);
	});

	it("puts only what the envelope parts leave on the debt", () => {
		const moves = debtTagMoves(
			line({ amountCents: -10_000, note: "Mixed #groceries:30 #examplecard" }),
			vocabulary,
		);
		expect(moves).toEqual([{ debtId: "debt-a", date: d("2026-12-05"), cents: -7_000 }]);
	});
});

const card: Debt = {
	id: "debt-a",
	name: "Example Card",
	kind: "revolving",
	balanceCents: 100_000,
	balanceAsOf: d("2026-12-01"),
	aprBp: 2400,
	minimumCents: 5_000,
	deferredInterestCents: 0,
	status: "active",
	tag: "examplecard",
};
const move = (date: string, cents: number, debtId = "debt-a") => ({ debtId, date: d(date), cents });

describe("debtLiveCents (MR-485)", () => {
	const today = d("2026-12-10");

	it("leaves a balance from the bank alone: it already holds every payment (MR-551)", () => {
		expect(
			debtLiveCents({ ...card, balanceFromBank: true }, [move("2026-12-05", -25_000)], today),
		).toBeUndefined();
	});

	it("is the typed balance plus the moves after its day, up to today", () => {
		expect(debtLiveCents(card, [move("2026-12-05", -25_000), move("2026-12-08", 1_000)], today)).toBe(76_000);
	});

	it("counts a move on the day shown (a payment logged after the save), not the day before, nor after today", () => {
		// Typed on Dec 1: the number is the balance before that day's lines, so a Dec 1 payment logged after the save counts.
		expect(debtLiveCents(card, [move("2026-12-01", -25_000)], today)).toBe(75_000);
		// A line from the day before is already in the typed number.
		expect(debtLiveCents(card, [move("2026-11-30", -25_000)], today)).toBe(100_000);
		expect(debtLiveCents(card, [move("2026-12-11", -25_000)], today)).toBe(100_000);
		expect(debtLiveCents(card, [move("2026-12-02", -1)], today)).toBe(99_999);
		expect(debtLiveCents(card, [move("2026-12-10", -1)], today)).toBe(99_999);
	});

	it("counts a payment dated today when the balance was saved today", () => {
		const savedToday: Debt = { ...card, balanceAsOf: today };
		expect(debtLiveCents(savedToday, [move("2026-12-10", -4_000), move("2026-12-09", -9_000)], today)).toBe(
			96_000,
		);
	});

	it("counts only the debt's own moves", () => {
		expect(debtLiveCents(card, [move("2026-12-05", -25_000, "debt-b")], today)).toBe(100_000);
	});

	it("is held at $0.00 when more was paid than was owed", () => {
		expect(debtLiveCents(card, [move("2026-12-05", -150_000)], today)).toBe(0);
		expect(debtLiveCents(card, [move("2026-12-05", -100_000)], today)).toBe(0);
	});

	it("a debt in the plan ignores money in: it neither raises nor lowers the balance, and payments still lower it", () => {
		const enrolled: Debt = { ...card, planId: "plan-1" };
		expect(debtLiveCents(enrolled, [move("2026-12-08", 30_000)], today)).toBe(100_000);
		expect(debtLiveCents(enrolled, [move("2026-12-05", -25_000), move("2026-12-08", 30_000)], today)).toBe(
			75_000,
		);
		// Money in after a payment can't undo it, and a plan debt still floors at $0.00.
		expect(debtLiveCents(enrolled, [move("2026-12-05", -150_000), move("2026-12-06", 90_000)], today)).toBe(
			0,
		);
		// The same lines on a debt outside the plan: money in raises it.
		expect(debtLiveCents(card, [move("2026-12-05", -25_000), move("2026-12-08", 30_000)], today)).toBe(
			105_000,
		);
	});

	it("has none for a debt without a tag or one that is paid off", () => {
		const untagged: Debt = { ...card, tag: undefined };
		expect(debtLiveCents(untagged, [move("2026-12-05", -1)], today)).toBeUndefined();
		expect(debtLiveCents({ ...card, status: "paid_off" }, [move("2026-12-05", -1)], today)).toBeUndefined();
	});
});

describe("debtTagProblem (MR-484)", () => {
	const context: DebtTagContext = {
		words: [
			{ tag: "groceries", kind: "envelope" },
			{ tag: "bobfund", kind: "fund" },
			{ tag: "morticia", kind: "owner" },
			{ tag: "secret", kind: "hidden" },
		],
		otherDebtTags: ["samplecard"],
	};

	it("accepts a free word, and no tag at all", () => {
		expect(debtTagProblem("examplecard", context)).toBeUndefined();
		expect(debtTagProblem("#Example-Card", context)).toBeUndefined();
		expect(debtTagProblem("", context)).toBeUndefined();
		expect(debtTagProblem("  ", context)).toBeUndefined();
	});

	it("refuses a word that already means something, in plain words that never name a private envelope", () => {
		expect(debtTagProblem("groceries", context)).toBe(
			"#groceries is already an envelope's tag, and that meaning stays. Pick another word.",
		);
		expect(debtTagProblem("bobfund", context)).toContain("a fund's tag");
		expect(debtTagProblem("morticia", context)).toContain("a person's tag");
		expect(debtTagProblem("secret", context)).toBe("#secret can't be used as a tag. Pick another word.");
		expect(debtTagProblem("none", context)).toContain("#none");
	});

	it("takes a word that is only on the tag list: a list tag is a label, it moves no money", () => {
		expect(debtTagProblem("bill", context)).toBeUndefined();
	});

	it("refuses another debt's word, ignoring case and hyphens", () => {
		expect(debtTagProblem("sample-card", context)).toBe(
			"Another debt already uses #sample-card. Pick another word.",
		);
		// The other debt's tag is spelled with a hyphen, and the word typed without: notes read them as one.
		const hyphenated = { ...context, otherDebtTags: ["sample-card"] };
		expect(debtTagProblem("samplecard", hyphenated)).toBe(
			"Another debt already uses #samplecard. Pick another word.",
		);
		expect(debtTagProblem("SAMPLE-CARD", hyphenated)).toContain("Another debt already uses");
	});

	it("refuses a word that could not be read in a note", () => {
		expect(debtTagProblem("card2", context)).toContain("lowercase letters and hyphens");
		expect(debtTagProblem("a".repeat(31), context)).toBe("Use at most 30 characters.");
	});
});

describe("debtTagWords", () => {
	it("lists the tags of the debts that have one, active or not", () => {
		expect(debtTagWords([card, { id: "debt-c" }, { id: "debt-d", tag: "oldcard" }])).toEqual([
			{ tag: "examplecard", debtId: "debt-a" },
			{ tag: "oldcard", debtId: "debt-d" },
		]);
	});
});

describe("the tag in debtCheck (MR-484)", () => {
	const base = {
		name: "Example Card",
		kind: "revolving" as const,
		balanceCents: 10_000,
		aprBp: 2400,
		minimumCents: 500,
	};

	it("tidies the tag into the draft, and leaves it out when blank", () => {
		const ok = debtCheck({ ...base, tag: " #ExampleCard " });
		expect(ok).toMatchObject({ ok: true, debt: { tag: "examplecard" } });
		const blank = debtCheck({ ...base, tag: " " });
		expect(blank.ok && "tag" in blank.debt).toBe(false);
		const missing = debtCheck(base);
		expect(missing.ok && "tag" in missing.debt).toBe(false);
	});

	it("refuses a tag that can't be read in a note, on the tag field", () => {
		const bad = debtCheck({ ...base, tag: "Card 2" });
		expect(bad).toMatchObject({ ok: false, first: "tag" });
		expect(bad.ok ? "" : bad.errors.tag).toContain("lowercase letters and hyphens");
	});

	it("refuses a tag on the family loan, in words", () => {
		const loan = debtCheck({
			name: "Family",
			kind: "informal",
			balanceCents: 10_000,
			minimumCents: 0,
			tracksFamilyLoan: true,
			tag: "family",
		});
		expect(loan).toMatchObject({ ok: true, debt: { tag: "family", tracksFamilyLoan: true } });
		expect(
			debtCheck({
				name: "Family",
				kind: "informal",
				balanceCents: 1,
				minimumCents: 0,
				tracksFamilyLoan: true,
			}).ok,
		).toBe(true);
	});

	it("takes a tag on any kind", () => {
		expect(
			debtCheck({ name: "Aunt", kind: "informal", balanceCents: 1, minimumCents: 0, tag: "aunt" }).ok,
		).toBe(true);
	});
});

describe("familyLoanEntryMove: the family loan with a tag (MR-137, MR-485)", () => {
	// Fictional words: the loan's tag, and a Money movements row that reads some of the same lines.
	const tagged = {
		debtId: "loan",
		vocabulary: {
			envelopes: [{ tag: "groceries", envelopeId: "env-groceries" }],
			owners: [],
			debts: [
				{ tag: "uncle", debtId: "loan" },
				{ tag: "examplecard", debtId: "card" },
			],
		} satisfies TagVocabulary,
	};
	const movements: readonly MovementRow[] = [
		{ match: "cousin loan", moneyIn: "family loan in", moneyOut: "family loan payback" },
	];
	const move = (over: Partial<DebtTagEntry>, loan: typeof tagged | null = tagged) =>
		familyLoanEntryMove(line({ note: "Venmo #uncle", ...over }), movements, loan ?? undefined);
	const day = d("2026-12-05");

	it("counts a tagged line that no Money movements word reads: out lowers, in raises", () => {
		expect(move({})).toEqual({ date: day, cents: -25_000, onTypedDay: true });
		expect(move({ amountCents: 40_000 })).toEqual({ date: day, cents: 40_000, onTypedDay: true });
	});

	it("counts a line once when both its tag and a word read it", () => {
		expect(move({ note: "cousin loan #uncle" })).toEqual({ date: day, cents: -25_000, onTypedDay: false });
	});

	it("keeps the words' date rule for a line they already read, so adding a tag can't count it twice", () => {
		// The number typed on a day already holds that day's word lines; a tag on one of them must not add it again.
		const read = move({ note: "cousin loan #uncle" });
		const owed = familyLoanOwed([{ from: day, cents: 100_000 }], read === undefined ? [] : [read], day);
		expect(owed).toBe(100_000);
	});

	it("takes the tag's part of a split, not the whole line the word would take", () => {
		expect(move({ note: "cousin loan #uncle:100 #groceries" })).toMatchObject({
			cents: -10_000,
			onTypedDay: false,
		});
		expect(move({ note: "#examplecard:200 #uncle" })?.cents).toBe(-5_000);
	});

	it("still reads the words on a line without the tag, as before", () => {
		expect(move({ note: "cousin loan" })).toEqual({ date: day, cents: -25_000 });
		expect(move({ note: "cousin loan" }, null)).toEqual({ date: day, cents: -25_000 });
		// Another debt's tag is not the loan's.
		expect(move({ note: "cousin loan #examplecard" })).toEqual({ date: day, cents: -25_000 });
	});

	it("reads no tag when the loan has none", () => {
		expect(move({}, null)).toBeUndefined();
	});

	it("waits for a planned line, and ignores a zero one and a stranger's", () => {
		expect(move({ status: "planned" })).toBeUndefined();
		expect(move({ amountCents: 0 })).toBeUndefined();
		expect(move({ note: "Venmo #uncles" })).toBeUndefined();
	});

	it("counts a tagged line from the typed day on; a word line only after it", () => {
		const base = [{ from: day, cents: 100_000 }];
		const owed = (moves: readonly { date: typeof day; cents: number; onTypedDay?: boolean }[]) =>
			familyLoanOwed(base, moves, d("2026-12-10"));
		expect(owed([{ date: day, cents: -1_000, onTypedDay: true }])).toBe(99_000);
		expect(owed([{ date: day, cents: -1_000 }])).toBe(100_000);
		expect(owed([{ date: d("2026-12-04"), cents: -1_000, onTypedDay: true }])).toBe(100_000);
		expect(owed([{ date: d("2026-12-11"), cents: -1_000, onTypedDay: true }])).toBe(100_000);
	});
});
