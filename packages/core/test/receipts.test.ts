import { describe, expect, it } from "vitest";
import {
	RECEIPT_LINE_TEXT_MAX,
	RECEIPT_MAX_CENTS,
	RECEIPT_MAX_FILE_BYTES,
	RECEIPT_MAX_LINES,
	RECEIPT_NUMBER_MAX,
	RECEIPT_STORE_MAX,
	RECEIPT_WORDS,
	parseIsoDate,
	parseReceiptReading,
	receiptFormCheck,
	receiptChargeOptions,
	receiptChargesFor,
	receiptFileProblem,
	receiptFormFor,
	receiptFormGapText,
	receiptGapCents,
	receiptGapText,
	receiptSaveCheck,
	receiptsPage,
	signedCentsFromText,
	suggestCharges,
	type Receipt,
	type ReceiptCharge,
	type ReceiptFormInput,
	type ReceiptSaveRequest,
} from "../src/index.ts";

const d = parseIsoDate;
const lines = (...cents: number[]) => cents.map((c, i) => ({ description: `Item ${String(i)}`, cents: c }));

const receipt = (over: Partial<Receipt> = {}): Receipt => ({
	id: "r1",
	status: "confirmed",
	store: "Spooky Toys",
	receiptNumber: null,
	boughtOn: d("2026-12-10"),
	totalCents: 2_150,
	taxCents: 150,
	lines: lines(1_500, 500),
	entryId: null,
	file: "image/jpeg",
	createdBy: "morticia",
	updatedAt: "2026-12-10T12:00:00.000Z",
	...over,
});

const charge = (id: string, date: string, amountCents: number, label = "Card"): ReceiptCharge => ({
	id,
	date: d(date),
	amountCents,
	label,
});

const input = (over: Partial<ReceiptFormInput> = {}): ReceiptFormInput => ({
	id: undefined,
	basis: undefined,
	store: "Spooky Toys",
	number: "",
	date: "2026-12-10",
	total: "21.50",
	tax: "1.50",
	lines: [
		{ description: "Doll", amount: "15" },
		{ description: "Rope", amount: "5.00" },
	],
	entryId: "",
	acceptGap: false,
	...over,
});

describe("MR-503 totals", () => {
	it("is 0 when lines and tax make the total", () => {
		expect(receiptGapCents(2_150, 150, lines(1_500, 500))).toBe(0);
		expect(receiptGapCents(2_000, null, lines(1_500, 500))).toBe(0);
	});
	it("is the amount missing, or the amount too many as a negative", () => {
		expect(receiptGapCents(2_200, 150, lines(1_500, 500))).toBe(50);
		expect(receiptGapCents(2_100, 150, lines(1_500, 500))).toBe(-50);
	});
	it("has nothing to say without a total or lines", () => {
		expect(receiptGapCents(null, 0, lines(1))).toBeUndefined();
		expect(receiptGapCents(100, 0, [])).toBeUndefined();
		expect(receiptGapText(100, null, [])).toBeUndefined();
		expect(receiptGapText(2_150, 150, lines(1_500, 500))).toBeUndefined();
	});
	it("says it in words", () => {
		expect(receiptGapText(2_200, 150, lines(1_500, 500))).toBe(
			"The lines and tax add up to $21.50, $0.50 less than the total of $22.00.",
		);
		expect(receiptGapText(2_100, 150, lines(1_500, 500))).toBe(
			"The lines and tax add up to $21.50, $0.50 more than the total of $21.00.",
		);
	});
});

describe("MR-504 suggested charges", () => {
	const r = receipt({ totalCents: 2_150 });
	it("takes money out within $1.00 and 5 days, the edges included", () => {
		const found = suggestCharges(r, [
			charge("near-money", "2026-12-10", -2_250),
			charge("far-money", "2026-12-10", -2_251),
			charge("near-day", "2026-12-15", -2_150),
			charge("far-day", "2026-12-16", -2_150),
			charge("money-in", "2026-12-10", 2_150),
		]);
		expect(found.map((c) => c.id)).toEqual(["near-day", "near-money"]);
	});
	it("puts the store's name first, then the closer amount, then the closer day, then the id", () => {
		const found = suggestCharges(r, [
			charge("b", "2026-12-11", -2_150),
			charge("a", "2026-12-09", -2_150),
			charge("same-day", "2026-12-10", -2_150),
			charge("named", "2026-12-14", -2_200, "SPOOKY TOYS 14"),
		]);
		expect(found.map((c) => c.id)).toEqual(["named", "same-day", "a"]);
	});
	it("ignores a store word of two letters", () => {
		const found = suggestCharges(receipt({ store: "Al" }), [
			charge("a", "2026-12-10", -2_150, "other"),
			charge("b", "2026-12-10", -2_150, "al"),
		]);
		expect(found.map((c) => c.id)).toEqual(["a", "b"]);
	});
	it("suggests nothing without a day or a total, or for a return", () => {
		const charges = [charge("a", "2026-12-10", -2_150)];
		expect(suggestCharges(receipt({ boughtOn: null }), charges)).toEqual([]);
		expect(suggestCharges(receipt({ totalCents: null }), charges)).toEqual([]);
		expect(suggestCharges(receipt({ totalCents: -50 }), [charge("z", "2026-12-10", -50)])).toEqual([]);
	});
});

describe("MR-502 the form", () => {
	it("reads signed amounts in whole cents", () => {
		expect(signedCentsFromText(" -2.05 ")).toBe(-205);
		expect(signedCentsFromText("−2")).toBe(-200);
		expect(signedCentsFromText("$1,234.5")).toBe(123_450);
		expect(Object.is(signedCentsFromText("-0"), 0)).toBe(true);
		expect(signedCentsFromText("1000000")).toBe(RECEIPT_MAX_CENTS);
		expect(signedCentsFromText("1000000.01")).toBeUndefined();
		expect(signedCentsFromText("2.999")).toBeUndefined();
		expect(signedCentsFromText("")).toBeUndefined();
	});
	it("builds the request, dropping empty lines", () => {
		const checked = receiptFormCheck(
			input({ lines: [...input().lines, { description: " ", amount: "" }], entryId: "e1" }),
		);
		expect(checked).toEqual({
			ok: true,
			request: {
				store: "Spooky Toys",
				receiptNumber: null,
				boughtOn: "2026-12-10",
				totalCents: 2_150,
				taxCents: 150,
				lines: [
					{ description: "Doll", cents: 1_500 },
					{ description: "Rope", cents: 500 },
				],
				entryId: "e1",
				acceptGap: false,
			},
		});
	});
	it("keeps no tax and no charge as null, and carries id and basis", () => {
		const checked = receiptFormCheck(input({ tax: "", total: "20", id: "r1", basis: "b" }));
		expect(checked).toMatchObject({
			ok: true,
			request: { id: "r1", basis: "b", taxCents: null, entryId: null },
		});
	});
	it("reports every mistake, first first", () => {
		const checked = receiptFormCheck(
			input({
				store: " ",
				date: "2026-13-40",
				total: "0",
				tax: "x",
				lines: [
					{ description: "", amount: "1" },
					{ description: "x".repeat(RECEIPT_LINE_TEXT_MAX + 1), amount: "no" },
				],
			}),
		);
		expect(checked).toEqual({
			ok: false,
			first: "store",
			errors: {
				store: RECEIPT_WORDS.store,
				date: RECEIPT_WORDS.date,
				total: RECEIPT_WORDS.total,
				tax: RECEIPT_WORDS.tax,
				"line-0-description": RECEIPT_WORDS.lineText,
				"line-1-description": RECEIPT_WORDS.lineText,
				"line-1-amount": RECEIPT_WORDS.lineAmount,
			},
		});
	});
	it("holds the store and line limits", () => {
		expect(receiptFormCheck(input({ store: "s".repeat(RECEIPT_STORE_MAX) })).ok).toBe(true);
		expect(receiptFormCheck(input({ store: "s".repeat(RECEIPT_STORE_MAX + 1) })).ok).toBe(false);
		const many = (n: number) => Array.from({ length: n }, () => ({ description: "a", amount: "1" }));
		expect(receiptFormCheck(input({ total: "100", tax: "", lines: many(RECEIPT_MAX_LINES) })).ok).toBe(true);
		expect(
			receiptFormCheck(input({ total: "101", tax: "", lines: many(RECEIPT_MAX_LINES + 1) })),
		).toMatchObject({ ok: false, first: "lines" });
	});
	it("asks before saving what doesn't add up", () => {
		expect(receiptFormCheck(input({ total: "30" }))).toMatchObject({ ok: false, first: "gap" });
		expect(receiptFormCheck(input({ total: "30", acceptGap: true }))).toMatchObject({
			ok: true,
			request: { acceptGap: true },
		});
	});
	it("fills the form from a receipt and reads it back the same", () => {
		const r = receipt({ totalCents: -500, taxCents: null, lines: lines(-500), entryId: "e1" });
		const form = receiptFormFor(r);
		expect(form).toMatchObject({ total: "-5.00", tax: "", entryId: "e1", basis: r.updatedAt });
		expect(receiptFormCheck(form)).toMatchObject({
			ok: true,
			request: { totalCents: -500, taxCents: null, lines: r.lines },
		});
		expect(receiptFormFor(undefined)).toMatchObject({ id: undefined, store: "", lines: [], entryId: "" });
	});
	it("says the gap as it is typed", () => {
		expect(receiptFormGapText(input())).toBeUndefined();
		expect(receiptFormGapText(input({ total: "22.50" }))).toContain("$1.00 less");
		expect(receiptFormGapText(input({ total: "" }))).toBeUndefined();
		expect(
			receiptFormGapText(
				input({ tax: "", total: "20", lines: [...input().lines, { description: "", amount: "x" }] }),
			),
		).toBeUndefined();
	});
});

describe("MR-502 the save on the Worker's rows", () => {
	const current = receipt();
	const request = (over: Partial<ReceiptSaveRequest> = {}): ReceiptSaveRequest => ({
		id: "r1",
		basis: current.updatedAt,
		store: "Spooky Toys",
		receiptNumber: null,
		boughtOn: d("2026-12-10"),
		totalCents: 2_150,
		taxCents: 150,
		lines: lines(1_500, 500),
		entryId: null,
		acceptGap: false,
		...over,
	});
	const ids = new Set(["e1"]);
	it("passes a good save, new or a change, attached or not", () => {
		expect(receiptSaveCheck(request(), current, ids)).toEqual({ ok: true });
		expect(receiptSaveCheck(request({ entryId: "e1" }), current, ids)).toEqual({ ok: true });
		const { id, basis, ...typed } = request();
		expect(id && basis).toBeTruthy();
		expect(receiptSaveCheck(typed, undefined, ids)).toEqual({ ok: true });
	});
	it("says gone and stale", () => {
		expect(receiptSaveCheck(request(), undefined, ids)).toMatchObject({ ok: false, kind: "gone" });
		expect(receiptSaveCheck(request({ basis: "old" }), current, ids)).toMatchObject({
			ok: false,
			kind: "stale",
		});
	});
	it("refuses each bad field by name", () => {
		const first = (over: Partial<ReceiptSaveRequest>) => {
			const checked = receiptSaveCheck(request(over), current, ids);
			return checked.ok || checked.kind !== "refused" ? undefined : checked.first;
		};
		expect(first({ store: "  " })).toBe("store");
		expect(first({ totalCents: 0 })).toBe("total");
		expect(first({ totalCents: RECEIPT_MAX_CENTS + 1 })).toBe("total");
		expect(first({ totalCents: 1.5 })).toBe("total");
		expect(first({ taxCents: -RECEIPT_MAX_CENTS - 1 })).toBe("tax");
		expect(
			first({ lines: Array.from({ length: RECEIPT_MAX_LINES + 1 }, () => ({ description: "a", cents: 0 })) }),
		).toBe("lines");
		expect(first({ lines: [{ description: " ", cents: 1 }] })).toBe("line-0-description");
		expect(first({ lines: [{ description: "a", cents: 0.5 }] })).toBe("line-0-amount");
		expect(first({ totalCents: 9_999 })).toBe("gap");
		expect(first({ totalCents: 9_999, acceptGap: true })).toBeUndefined();
		expect(first({ entryId: "someone-elses" })).toBe("entry");
	});
});

describe("the page", () => {
	it("lists what waits to be checked before what is saved, in words", () => {
		const page = receiptsPage(
			[
				receipt({ id: "old", boughtOn: d("2026-12-01"), entryId: "e1" }),
				receipt({ id: "new", boughtOn: d("2026-12-10"), totalCents: 2_200, entryId: "gone" }),
				receipt({ id: "draft", status: "review", store: null, boughtOn: null, totalCents: null, lines: [] }),
			],
			[charge("e1", "2026-12-01", -2_150, "Toy shop")],
		);
		expect(page.toCheck).toMatchObject([
			{
				id: "draft",
				title: "Receipt not read yet",
				dateText: "No day yet",
				totalText: "No total yet",
				flags: [],
			},
		]);
		expect(page.saved.map((r) => r.id)).toEqual(["new", "old"]);
		expect(page.saved[0]?.chargeText).toBe("Not attached to a charge.");
		expect(page.saved[0]?.flags).toHaveLength(1);
		expect(page.saved[1]?.chargeText).toContain("Paid by: ");
		expect(page.saved[1]?.chargeText).toContain("Toy shop");
	});
});

describe("MR-506 reading the model's answer", () => {
	it("takes store, day, total, tax and lines out of whatever surrounds the JSON", () => {
		const reply =
			'Here you go:\n```json\n{"store":" Spooky\\n Toys ","date":"2026-12-10","total":"$21.50","tax":1.5,"lines":[{"description":"Doll","amount":"17.00"},{"description":"Coupon","amount":"2.00-"},{"description":"Rope","amount":-0}]}\n```';
		expect(parseReceiptReading(reply)).toEqual({
			store: "Spooky Toys",
			receiptNumber: null,
			boughtOn: "2026-12-10",
			totalCents: 2_150,
			taxCents: 150,
			lines: [
				{ description: "Doll", cents: 1_700 },
				{ description: "Coupon", cents: -200 },
				{ description: "Rope", cents: 0 },
			],
		});
	});
	it("leaves out what it can't read, so the totals check shows the hole", () => {
		const read = parseReceiptReading(
			'{"store":null,"date":"12/10/26","total":"abc","lines":[{"description":"A","amount":null},{"description":"","amount":"1"},"x",{"description":"B","amount":"3"}]}',
		);
		expect(read).toEqual({
			store: null,
			receiptNumber: null,
			boughtOn: null,
			totalCents: null,
			taxCents: null,
			lines: [{ description: "B", cents: 300 }],
		});
	});
	it("bounds the store, the line words and the number of lines", () => {
		const read = parseReceiptReading(
			JSON.stringify({
				store: "s".repeat(500),
				total: "0",
				lines: Array.from({ length: RECEIPT_MAX_LINES + 20 }, () => ({
					description: "d".repeat(500),
					amount: "1",
				})),
			}),
		);
		expect(read?.store).toHaveLength(RECEIPT_STORE_MAX);
		expect(read?.totalCents).toBeNull();
		expect(read?.lines).toHaveLength(RECEIPT_MAX_LINES);
		expect(read?.lines[0]?.description).toHaveLength(RECEIPT_LINE_TEXT_MAX);
	});
	it("answers undefined for no JSON, broken JSON or nothing useful", () => {
		for (const reply of ["", "no", "{", "{]}", "[1]", '{"tax":"1"}', '{"date":"2026-12-10"}']) {
			expect(parseReceiptReading(reply), reply).toBeUndefined();
		}
		expect(parseReceiptReading('{"total":"1"}')?.totalCents).toBe(100);
		expect(parseReceiptReading('{"store":"A"}')?.store).toBe("A");
	});
});

describe("MR-504 the edges of a suggestion", () => {
	const spot = { store: "Gym", boughtOn: d("2026-12-10"), totalCents: 2_000 };

	it("offers nothing for a total of zero, and never money in", () => {
		const small = [charge("out", "2026-12-10", -50), charge("in", "2026-12-10", 20)];
		expect(suggestCharges({ ...spot, totalCents: 0 }, small)).toEqual([]);
		expect(suggestCharges({ ...spot, totalCents: 50 }, small).map((c) => c.id)).toEqual(["out"]);
	});

	it("counts a three-letter store word", () => {
		const two = [charge("a", "2026-12-10", -2_000), charge("b", "2026-12-12", -2_050, "Gym fees")];
		expect(suggestCharges(spot, two).map((c) => c.id)).toEqual(["b", "a"]);
	});

	it("the picker lists the likely ones first and once, then the others near the form's day, and keeps the one picked", () => {
		const today = d("2026-12-20");
		const all = [
			charge("near", "2026-12-10", -2_000, "Gym"),
			charge("edge", "2026-11-26", -100, "Bakery"),
			charge("outside", "2026-11-25", -100, "Bakery"),
			charge("in", "2026-12-10", 2_000, "Refund"),
		];
		const form = { store: " Gym ", date: " 2026-12-10 ", total: "20", entryId: "" };
		expect(receiptChargeOptions(form, all, today)).toEqual([
			{ value: "", label: "Not attached to a charge" },
			{ value: "near", label: "Looks like it: Thu, Dec 10: Gym, −$20.00" },
			{ value: "edge", label: "Thu, Nov 26: Bakery, −$1.00" },
		]);
		const picked = receiptChargeOptions({ ...form, entryId: "in" }, all, today);
		expect(picked.map((o) => o.value)).toEqual(["", "near", "edge", "in"]);
		expect(receiptChargeOptions({ ...form, entryId: "outside" }, all, today).map((o) => o.value)).toContain(
			"outside",
		);
		const noTotal = receiptChargeOptions({ ...form, total: "lots" }, all, today);
		expect(noTotal.map((o) => o.label.startsWith("Looks"))).toEqual([false, false, false]);
	});

	it("with no day in the form, lists the recent ones", () => {
		const today = d("2026-12-20");
		const all = [charge("edge", "2026-11-05", -100), charge("older", "2026-11-04", -100)];
		const form = { store: "", date: "soon", total: "", entryId: "" };
		expect(receiptChargeOptions(form, all, today).map((o) => o.value)).toEqual(["", "edge"]);
	});

	it("sends the money out of the last 400 days and the attached ones, newest first", () => {
		const today = d("2026-12-20");
		const all = [
			charge("attached", "2020-01-01", -100),
			charge("edge", "2025-11-15", -100),
			charge("too-old", "2025-11-14", -100),
			charge("b", "2026-12-19", -100),
			charge("a", "2026-12-19", -100),
			charge("money-in", "2026-12-19", 100),
		];
		expect(receiptChargesFor([{ entryId: "attached" }], all, today).map((c) => c.id)).toEqual([
			"a",
			"b",
			"edge",
			"attached",
		]);
	});
});

describe("MR-502 the limits", () => {
	const request = (over: Partial<ReceiptSaveRequest> = {}): ReceiptSaveRequest => ({
		store: "A",
		receiptNumber: null,
		boughtOn: d("2026-12-10"),
		totalCents: RECEIPT_MAX_CENTS,
		taxCents: null,
		lines: [],
		entryId: null,
		acceptGap: true,
		...over,
	});

	it("takes the biggest amount and the most lines", () => {
		expect(receiptSaveCheck(request(), undefined, new Set())).toEqual({ ok: true });
		const many = lines(...Array.from({ length: RECEIPT_MAX_LINES }, () => 1));
		expect(receiptSaveCheck(request({ lines: many }), undefined, new Set())).toEqual({ ok: true });
	});

	it("reads how a form's running total is off only from the lines that read", () => {
		expect(
			receiptFormGapText(input({ total: "5", tax: "", lines: [{ description: "A", amount: "abc" }] })),
		).toBeUndefined();
	});

	it("lists the ones to check newest first", () => {
		const page = receiptsPage(
			[
				receipt({ id: "old", status: "review", updatedAt: "2026-12-01T00:00:00.000Z" }),
				receipt({ id: "new", status: "review", updatedAt: "2026-12-02T00:00:00.000Z" }),
			],
			[],
		);
		expect(page.toCheck.map((r) => r.id)).toEqual(["new", "old"]);
	});

	it("keeps a file of exactly the limit, and refuses one that is only the first bytes of its kind", () => {
		const full = new Uint8Array(RECEIPT_MAX_FILE_BYTES);
		full.set([0xff, 0xd8, 0xff]);
		expect(receiptFileProblem("image/jpeg", full)).toBeUndefined();
		expect(receiptFileProblem("image/jpeg", new Uint8Array([0xff, 0xd8, 0xff]))).toBeDefined();
		expect(receiptFileProblem("image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0]))).toBeUndefined();
	});
});

describe("MR-503 an accepted gap", () => {
	it("stays accepted on a saved receipt, and only there", () => {
		expect(receiptFormFor(receipt({ totalCents: 9_999 })).acceptGap).toBe(true);
		expect(receiptFormFor(receipt()).acceptGap).toBe(false);
		expect(receiptFormFor(receipt({ lines: [] })).acceptGap).toBe(false);
		expect(receiptFormFor(receipt({ totalCents: 9_999, status: "review" })).acceptGap).toBe(false);
		expect(receiptFormFor(undefined).acceptGap).toBe(false);
	});
});

describe("MR-502 the receipt number", () => {
	const long = "9".repeat(RECEIPT_NUMBER_MAX);

	it("is optional, trimmed and kept to its length", () => {
		const check = receiptFormCheck(input({ number: "  A-12  " }));
		expect(check).toMatchObject({ ok: true, request: { receiptNumber: "A-12" } });
		expect(receiptFormCheck(input({ number: "   " }))).toMatchObject({
			ok: true,
			request: { receiptNumber: null },
		});
		expect(receiptFormCheck(input({ number: long }))).toMatchObject({ ok: true });
		expect(receiptFormCheck(input({ number: `${long}1` }))).toMatchObject({
			ok: false,
			first: "number",
			errors: { number: RECEIPT_WORDS.number },
		});
	});

	it("is checked again on the save", () => {
		const check = receiptFormCheck(input());
		if (!check.ok) throw new Error("should read");
		const save = (receiptNumber: string) =>
			receiptSaveCheck({ ...check.request, receiptNumber }, undefined, new Set());
		expect(save(long)).toEqual({ ok: true });
		expect(save(`${long}1`)).toMatchObject({ first: "number" });
		expect(save("  ")).toMatchObject({ first: "number" });
	});

	it("shows on the form and the list", () => {
		const saved = receipt({ receiptNumber: "A-12" });
		expect(receiptFormFor(saved).number).toBe("A-12");
		expect(receiptFormFor(receipt()).number).toBe("");
		expect(receiptsPage([saved], []).saved.at(0)?.numberText).toBe("Receipt number: A-12");
		expect(receiptsPage([receipt()], []).saved.at(0)?.numberText).toBeUndefined();
	});

	it("is read from the model's reply as text, cut to length, or left out", () => {
		expect(parseReceiptReading('{"store":"A","number":" 00 12 "}')?.receiptNumber).toBe("00 12");
		expect(parseReceiptReading('{"store":"A","number":1204}')?.receiptNumber).toBe("1204");
		expect(parseReceiptReading(`{"store":"A","number":"${long}1"}`)?.receiptNumber).toBe(long);
		expect(parseReceiptReading('{"store":"A","number":""}')?.receiptNumber).toBeNull();
		expect(parseReceiptReading('{"store":"A","number":["1"]}')?.receiptNumber).toBeNull();
	});
});
