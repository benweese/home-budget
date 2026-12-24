import { describe, expect, it } from "vitest";
import {
	christmasBasis,
	christmasFieldsOf,
	paidShares,
	parseIsoDate,
	RECEIPT_GIFT_WORDS,
	receiptCanMarkGifts,
	receiptLineKey,
	receiptGiftOptions,
	receiptGiftPicks,
	receiptGiftsCheck,
	receiptGiftsFormCheck,
	receiptGiftsView,
	type ChristmasGift,
	type Receipt,
	type ReceiptGiftSeason,
	type ReceiptGiftsData,
	type ReceiptGiftsView,
} from "../src/index.ts";

const TODAY = parseIsoDate("2026-12-10");
const DAY = parseIsoDate("2026-12-05");

const receipt = (extra: Partial<Receipt> = {}): Receipt => ({
	id: "receipt-1",
	status: "confirmed",
	store: "Curio Toy Shop",
	receiptNumber: null,
	boughtOn: DAY,
	totalCents: 6_600,
	taxCents: 600,
	lines: [
		{ description: "CROSSB KIT", cents: 4_000 },
		{ description: "Velvet cloak", cents: 2_000 },
	],
	entryId: null,
	file: null,
	createdBy: "gomez",
	updatedAt: "2026-12-05T18:00:00.000Z",
	...extra,
});

const gift = (id: string, item: string, extra: Partial<ChristmasGift> = {}): ChristmasGift => ({
	id,
	year: 2026,
	recipient: "Wednesday",
	item,
	links: [],
	wrapped: false,
	sent: false,
	archived: false,
	...extra,
});

const season = (
	gifts: readonly ChristmasGift[],
	extra: Partial<ReceiptGiftSeason> = {},
): ReceiptGiftSeason => ({
	year: 2026,
	closed: false,
	gifts,
	receiptOf: new Map(),
	...extra,
});

const gifts = [
	gift("g-cross", "Crossbow kit", { buyer: "santa", plannedCents: 5_000 }),
	gift("g-cloak", "Black velvet cloak"),
	gift("g-chess", "Chess set", { recipient: "Pugsley", purchasedOn: parseIsoDate("2026-11-28") }),
];

const ready = (view: ReceiptGiftsView): ReceiptGiftsData => {
	if (view.kind !== "ready") throw new Error(`expected a ready view: ${view.message}`);
	return view.data;
};
const data = (r: Receipt = receipt(), s: ReceiptGiftSeason = season(gifts)): ReceiptGiftsData =>
	ready(receiptGiftsView(r, s, TODAY));

describe("paidShares", () => {
	it("shares tax between the lines in proportion", () => {
		expect(paidShares([{ cents: 4_000 }, { cents: 2_000 }], 600)).toEqual([4_400, 2_200]);
	});

	it("takes a discount line off the others and gives the discount line nothing", () => {
		expect(paidShares([{ cents: 3_000 }, { cents: -400 }, { cents: 1_000 }], 0)).toEqual([2_700, 0, 900]);
	});

	it("adds up to what was paid, giving leftover cents to the largest remainders first", () => {
		expect(paidShares([{ cents: 100 }, { cents: 100 }, { cents: 100 }], 1)).toEqual([101, 100, 100]);
		expect(paidShares([{ cents: 100 }, { cents: 200 }], 1)).toEqual([100, 201]);
	});

	it("treats no tax as none", () => {
		expect(paidShares([{ cents: 250 }], null)).toEqual([250]);
	});

	it("is all zeros when nothing was paid or nothing was bought", () => {
		expect(paidShares([{ cents: 100 }, { cents: -100 }], 0)).toEqual([0, 0]);
		expect(paidShares([{ cents: 100 }, { cents: -300 }], 0)).toEqual([0, 0]);
		expect(paidShares([{ cents: -100 }], 50)).toEqual([0]);
	});

	it("stays exact when the sums pass what a float holds", () => {
		const lines = Array.from({ length: 100 }, () => ({ cents: 100_000_000 }));
		expect(paidShares(lines, 99_999_999)).toEqual(lines.map((_, i) => (i < 99 ? 101_000_000 : 100_999_999)));
	});
});

describe("receiptCanMarkGifts", () => {
	it("is for a checked receipt with something paid and an item with a price", () => {
		expect(receiptCanMarkGifts(receipt())).toBe(true);
		expect(receiptCanMarkGifts(receipt({ totalCents: 1 }))).toBe(true);
		expect(receiptCanMarkGifts(receipt({ status: "review" }))).toBe(false);
		expect(receiptCanMarkGifts(receipt({ totalCents: 0 }))).toBe(false);
		expect(receiptCanMarkGifts(receipt({ totalCents: null }))).toBe(false);
		expect(receiptCanMarkGifts(receipt({ lines: [{ description: "x", cents: 0 }] }))).toBe(false);
	});
});

describe("receiptGiftsView", () => {
	it("lists the lines with their share, and the gifts that can be marked", () => {
		const view = data();
		expect(view).toMatchObject({
			receiptId: "receipt-1",
			basis: "2026-12-05T18:00:00.000Z",
			year: 2026,
			store: "Curio Toy Shop",
			boughtOn: DAY,
			marked: [],
		});
		expect(view.lines.map((l) => [l.index, l.description, l.cents, l.paidCents])).toEqual([
			[0, "CROSSB KIT", 4_000, 4_400],
			[1, "Velvet cloak", 2_000, 2_200],
		]);
		expect(view.gifts.map((g) => [g.id, g.label, g.bought])).toEqual([
			["g-cloak", "Wednesday: Black velvet cloak", false],
			["g-cross", "Wednesday: Crossbow kit", false],
			["g-chess", "Pugsley: Chess set", true],
		]);
		expect(view.gifts.at(1)?.basis).toBe(
			christmasBasis(gift("g-cross", "Crossbow kit", { buyer: "santa", plannedCents: 5_000 })),
		);
	});

	it("leaves out lines that are not a price paid, keeping each line's place on the receipt", () => {
		const view = data(
			receipt({
				lines: [
					{ description: "Coupon", cents: -100 },
					{ description: "Free bag", cents: 0 },
					{ description: "Chess set", cents: 1_000 },
				],
			}),
		);
		expect(view.lines.map((l) => l.index)).toEqual([2]);
	});

	it("suggests the gifts whose words are on the line, the closest first", () => {
		const view = data(
			receipt({
				lines: [
					{ description: "CROSSB KIT", cents: 100 },
					{ description: "velvet", cents: 100 },
				],
			}),
			season([
				gift("g-a", "Black velvet cloak"),
				gift("g-b", "Crossbow kit"),
				gift("g-c", "Sewing kit"),
				gift("g-d", "Red velvet rope"),
				gift("g-e", "Velvet hat"),
				gift("g-f", "Velvet box"),
			]),
		);
		expect(view.lines.at(0)?.suggested).toEqual(["g-b", "g-c"]);
		expect(view.lines.at(1)?.suggested).toHaveLength(3);
	});

	it("does not match on short words, numbers or bought gifts", () => {
		const view = data(
			receipt({ lines: [{ description: "Set of 100 to go", cents: 100 }] }),
			season([gift("g-a", "Go to 100"), gift("g-b", "Chess set", { purchasedOn: DAY })]),
		);
		expect(view.lines.at(0)?.suggested).toEqual([]);
	});

	it("needs four letters for the start of a word to count", () => {
		const view = data(
			receipt({
				lines: [
					{ description: "car", cents: 100 },
					{ description: "carp", cents: 100 },
				],
			}),
			season([gift("g-a", "Carpet")]),
		);
		expect(view.lines.map((l) => l.suggested)).toEqual([[], ["g-a"]]);
	});

	it("says what this receipt already marked, and does not offer those again", () => {
		const view = data(
			receipt(),
			season(
				[
					gift("g-a", "Crossbow kit", { purchasedOn: DAY, actualCents: 4_400 }),
					gift("g-b", "Chess set", { purchasedOn: DAY }),
					gift("g-c", "Ball", { purchasedOn: DAY }),
					gift("g-d", "Kite"),
				],
				{
					receiptOf: new Map([
						["g-a", { receiptId: "receipt-1", line: "other" }],
						["g-b", { receiptId: "receipt-1", line: "another" }],
						["g-c", { receiptId: "receipt-2", line: "third" }],
					]),
				},
			),
		);
		expect(view.marked).toEqual(["Wednesday: Chess set", "Wednesday: Crossbow kit, $44.00"]);
		expect(view.gifts.map((g) => g.id)).toEqual(["g-d"]);
	});

	it("offers a gift whose old receipt link no longer means anything because it is not bought", () => {
		const view = data(
			receipt(),
			season([gift("g-d", "Kite")], {
				receiptOf: new Map([["g-d", { receiptId: "receipt-1", line: '["CROSSB KIT",4000]' }]]),
			}),
		);
		expect(view.gifts.map((g) => g.id)).toEqual(["g-d"]);
		expect(view.marked).toEqual([]);
	});

	it("leaves out removed gifts", () => {
		expect(data(receipt(), season([gift("g-a", "Kite", { archived: true })])).gifts).toEqual([]);
	});

	it("reads each gift as this person may see it", () => {
		const stored = gift("g-a", "Kite", { buyer: "fund", fundId: "fester" });
		const view = ready(
			receiptGiftsView(receipt(), season([stored]), TODAY, (g) => ({ ...g, fundId: "hidden-1" })),
		);
		expect(view.gifts.at(0)?.basis).toBe(christmasBasis({ ...stored, fundId: "hidden-1" }));
	});

	it.each([
		["waiting to be checked", { status: "review" as const }, RECEIPT_GIFT_WORDS.unchecked],
		["with no day", { boughtOn: null }, RECEIPT_GIFT_WORDS.nothing],
		["with no total", { totalCents: null }, RECEIPT_GIFT_WORDS.nothing],
		["that is a return", { totalCents: -500 }, RECEIPT_GIFT_WORDS.nothing],
		["with nothing paid", { totalCents: 0 }, RECEIPT_GIFT_WORDS.nothing],
		["dated after today", { boughtOn: parseIsoDate("2026-12-11") }, RECEIPT_GIFT_WORDS.future],
		["with no lines", { lines: [] }, RECEIPT_GIFT_WORDS.noLines],
		["with only discounts", { lines: [{ description: "Coupon", cents: -100 }] }, RECEIPT_GIFT_WORDS.noLines],
	])("refuses a receipt %s", (_name, extra, message) => {
		expect(receiptGiftsView(receipt(extra), season(gifts), TODAY)).toEqual({ kind: "refused", message });
	});

	it("takes a receipt dated today", () => {
		expect(receiptGiftsView(receipt({ boughtOn: TODAY }), season(gifts), TODAY).kind).toBe("ready");
	});

	it("refuses a closed season", () => {
		expect(receiptGiftsView(receipt(), season(gifts, { closed: true }), TODAY)).toEqual({
			kind: "refused",
			message: "Christmas 2026 is closed, so its gifts can't change.",
		});
	});
});

describe("an item that already has its gift", () => {
	const from = (receiptId: string, line: string) => ({ receiptId, line });
	const bought = (id: string) => gift(id, `Gift ${id}`, { purchasedOn: DAY });
	const kit = receiptLineKey({ description: "CROSSB KIT", cents: 4_000 });
	const twins = receipt({
		totalCents: 200,
		taxCents: null,
		lines: [
			{ description: "Ball", cents: 100 },
			{ description: "Ball", cents: 100 },
		],
	});
	const ball = receiptLineKey({ description: "Ball", cents: 100 });

	it("is told apart by its words and price", () => {
		expect(kit).toBe('["CROSSB KIT",4000]');
	});

	it("is not offered again, wherever the item moved to", () => {
		const moved = receipt({
			lines: [
				{ description: "Velvet cloak", cents: 2_000 },
				{ description: "CROSSB KIT", cents: 4_000 },
			],
		});
		const s = season([bought("g-a"), gift("g-d", "Kite")], {
			receiptOf: new Map([["g-a", from("receipt-1", kit)]]),
		});
		expect(data(receipt(), s).lines.map((l) => l.index)).toEqual([1]);
		expect(data(moved, s).lines.map((l) => l.index)).toEqual([0]);
	});

	it("leaves a twin item free, one for each gift it has", () => {
		const one = season([bought("g-a")], { receiptOf: new Map([["g-a", from("receipt-1", ball)]]) });
		expect(data(twins, one).lines.map((l) => l.index)).toEqual([1]);
		const both = season([bought("g-a"), bought("g-b")], {
			receiptOf: new Map([
				["g-a", from("receipt-1", ball)],
				["g-b", from("receipt-1", ball)],
			]),
		});
		expect(data(twins, both).lines).toEqual([]);
		expect(data(twins, both).marked).toHaveLength(2);
	});

	it("is free again when its gift is removed or un-ticked, and another receipt's gift never takes it", () => {
		for (const [other, receiptId] of [
			[gift("g-a", "Kite", { purchasedOn: DAY, archived: true }), "receipt-1"],
			[gift("g-a", "Kite"), "receipt-1"],
			[bought("g-a"), "receipt-2"],
		] as const) {
			const s = season([other], { receiptOf: new Map([["g-a", from(receiptId, kit)]]) });
			expect(data(receipt(), s).lines.map((l) => l.index)).toEqual([0, 1]);
		}
	});

	it("carries how many gifts the item already had, for the write to hold to", () => {
		const s = season([bought("g-a"), gift("g-d", "Kite")], {
			receiptOf: new Map([["g-a", from("receipt-1", ball)]]),
		});
		const view = receiptGiftsView(twins, s, TODAY);
		const result = receiptGiftsCheck(view, s.gifts, {
			basis: ready(view).basis,
			picks: [{ line: 1, giftId: "g-d", basis: christmasBasis(gift("g-d", "Kite")), cents: 100 }],
		});
		expect(result.ok && result.changes.map((c) => [c.lineKey, c.lineUsed])).toEqual([[ball, 1]]);
	});
});

describe("a receipt that doesn't add up", () => {
	it("fills in no price, because a share of it would be wrong", () => {
		const short = data(receipt({ totalCents: 5_000 }));
		expect(short.addsUp).toBe(false);
		expect(short.lines.map((l) => l.paidCents)).toEqual([0, 0]);
		expect(receiptGiftPicks(short).map((p) => p.price)).toEqual(["", ""]);
		expect(data().addsUp).toBe(true);
	});
});

describe("receiptGiftOptions", () => {
	it("offers none first, then what looks like the line, then the rest", () => {
		const view = data();
		expect(receiptGiftOptions(view, 1)).toEqual([
			{ value: "", label: "Not a gift on the list" },
			{ value: "g-cloak", label: "Looks like it: Wednesday: Black velvet cloak" },
			{ value: "g-cross", label: "Wednesday: Crossbow kit" },
			{ value: "g-chess", label: "Pugsley: Chess set (already marked bought)" },
		]);
	});

	it("has only none for a line that is not there", () => {
		expect(receiptGiftOptions(data(receipt(), season([])), 7)).toEqual([
			{ value: "", label: "Not a gift on the list" },
		]);
	});
});

describe("receiptGiftsFormCheck", () => {
	const view = data();
	const picked = (first: string, firstPrice = "44.00", second = "", secondPrice = "22.00") => [
		{ line: 0, giftId: first, price: firstPrice },
		{ line: 1, giftId: second, price: secondPrice },
	];

	it("starts with no gift picked and each price filled in", () => {
		expect(receiptGiftPicks(view)).toEqual(picked(""));
	});

	it("leaves the price empty when a line's share is nothing", () => {
		const free = data(
			receipt({
				totalCents: 1,
				taxCents: 0,
				lines: [
					{ description: "a", cents: 100_000 },
					{ description: "b", cents: 1 },
					{ description: "off", cents: -100_000 },
				],
			}),
		);
		expect(receiptGiftPicks(free).map((p) => p.price)).toEqual(["0.01", ""]);
	});

	it("sends each picked line with what the page read", () => {
		expect(receiptGiftsFormCheck(view, picked("g-cross", "43.50", "g-cloak"))).toEqual({
			ok: true,
			request: {
				basis: view.basis,
				picks: [
					{ line: 0, giftId: "g-cross", basis: view.gifts.at(1)?.basis, cents: 4_350 },
					{ line: 1, giftId: "g-cloak", basis: view.gifts.at(0)?.basis, cents: 2_200 },
				],
			},
		});
	});

	it("ignores the price of a line with no gift", () => {
		const check = receiptGiftsFormCheck(view, picked("g-cross", "44.00", "", "nonsense"));
		expect(check.ok && check.request.picks).toHaveLength(1);
	});

	it("wants at least one gift", () => {
		expect(receiptGiftsFormCheck(view, picked(""))).toEqual({
			ok: false,
			errors: { "line-0-gift": RECEIPT_GIFT_WORDS.none },
			first: "line-0-gift",
		});
	});

	it("takes one gift once", () => {
		expect(receiptGiftsFormCheck(view, picked("g-cross", "44.00", "g-cross"))).toEqual({
			ok: false,
			errors: { "line-1-gift": RECEIPT_GIFT_WORDS.twice },
			first: "line-1-gift",
		});
	});

	it("wants a gift that is on the list", () => {
		expect(receiptGiftsFormCheck(view, picked("g-nope"))).toMatchObject({
			ok: false,
			errors: { "line-0-gift": RECEIPT_GIFT_WORDS.gift },
		});
	});

	it.each(["", "0", "0.00", "-4", "abc", "1000000.01"])("refuses the price %j", (price) => {
		expect(receiptGiftsFormCheck(view, picked("g-cross", price))).toEqual({
			ok: false,
			errors: { "line-0-price": RECEIPT_GIFT_WORDS.price },
			first: "line-0-price",
		});
	});

	it.each([
		["0.01", 1],
		["1000000.00", 100_000_000],
	])("takes the price %s", (price, cents) => {
		const check = receiptGiftsFormCheck(view, picked("g-cross", price));
		expect(check.ok && check.request.picks.at(0)?.cents).toBe(cents);
	});

	it("reports every mistake, first one first", () => {
		const check = receiptGiftsFormCheck(view, picked("g-cross", "x", "g-cross", "y"));
		expect(!check.ok && Object.keys(check.errors)).toEqual(["line-0-price", "line-1-gift", "line-1-price"]);
		expect(!check.ok && check.first).toBe("line-0-price");
	});
});

describe("receiptGiftsCheck", () => {
	const view = receiptGiftsView(receipt(), season(gifts), TODAY);
	const d = ready(view);
	const pick = (line: number, giftId: string, extra: Partial<{ basis: string; cents: number }> = {}) => ({
		line,
		giftId,
		basis: d.gifts.find((g) => g.id === giftId)?.basis ?? "x",
		cents: 4_400,
		...extra,
	});
	const check = (picks: ReturnType<typeof pick>[], basis = d.basis) =>
		receiptGiftsCheck(view, gifts, { basis, picks });

	it("changes each picked gift to bought on the receipt's day, for its price, at its store", () => {
		const before = christmasFieldsOf(gifts[0] ?? gift("", ""));
		expect(check([pick(0, "g-cross")])).toEqual({
			ok: true,
			changes: [
				{
					id: "g-cross",
					lineKey: '["CROSSB KIT",4000]',
					lineUsed: 0,
					before,
					after: { ...before, purchasedOn: DAY, actualCents: 4_400, store: "Curio Toy Shop" },
				},
			],
		});
	});

	it("keeps the gift's own store when the receipt's can't be kept", () => {
		for (const store of [null, "   ", "Bad\u0000store"]) {
			const own = [gift("g-a", "Kite", { store: "Kite Hut" })];
			const v = receiptGiftsView(receipt({ store }), season(own), TODAY);
			const result = receiptGiftsCheck(v, own, {
				basis: d.basis,
				picks: [{ line: 0, giftId: "g-a", basis: ready(v).gifts.at(0)?.basis ?? "", cents: 100 }],
			});
			expect(result.ok && result.changes.at(0)?.after.store).toBe("Kite Hut");
		}
	});

	it("passes on why the receipt can't be used", () => {
		const closed = receiptGiftsView(receipt(), season(gifts, { closed: true }), TODAY);
		expect(receiptGiftsCheck(closed, gifts, { basis: d.basis, picks: [pick(0, "g-cross")] })).toEqual({
			ok: false,
			kind: "refused",
			message: "Christmas 2026 is closed, so its gifts can't change.",
		});
	});

	it("is stale when the receipt or a gift changed", () => {
		const stale = { ok: false, kind: "stale", message: RECEIPT_GIFT_WORDS.stale };
		expect(check([pick(0, "g-cross")], "2026-12-06T00:00:00.000Z")).toEqual(stale);
		expect(check([pick(0, "g-cross", { basis: "old" })])).toEqual(stale);
		expect(check([pick(0, "g-gone")])).toEqual(stale);
		expect(check([pick(5, "g-cross")])).toEqual(stale);
	});

	it.each([
		["no picks", []],
		["a line twice", [pick(0, "g-cross"), pick(0, "g-cloak")]],
		["a gift twice", [pick(0, "g-cross"), pick(1, "g-cross")]],
		["a price of nothing", [pick(0, "g-cross", { cents: 0 })]],
		["a price over the most", [pick(0, "g-cross", { cents: 100_000_001 })]],
		["part of a cent", [pick(0, "g-cross", { cents: 1.5 })]],
	])("refuses %s", (_name, picks) => {
		expect(check(picks)).toMatchObject({ ok: false, kind: "refused" });
	});

	it("takes the smallest and the largest price", () => {
		expect(check([pick(0, "g-cross", { cents: 1 }), pick(1, "g-cloak", { cents: 100_000_000 })]).ok).toBe(
			true,
		);
	});
});
