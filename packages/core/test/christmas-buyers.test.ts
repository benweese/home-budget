import { describe, expect, test } from "vitest";
import {
	activeBuyerIds,
	builtInChristmasBuyers,
	christmasBuyersFor,
	CHRISTMAS_BUYERS_MAX,
	christmasBudgetCheck,
	christmasBuyerArchiveCheck,
	christmasBuyerBasis,
	christmasBuyerSaveCheck,
	christmasBuyerTags,
	christmasEntrySaveCheck,
	christmasPage,
	christmasSaveCheck,
	debtTagProblem,
	parseIsoDate,
	type ChristmasBuyerInfo,
	type ChristmasData,
	type ChristmasGift,
	type TagWord,
} from "../src/index.ts";

const day = parseIsoDate;
const fester: ChristmasBuyerInfo = {
	id: "buyer-1",
	name: "Uncle Fester",
	tag: "festerfund",
	archived: false,
};
const gone: ChristmasBuyerInfo = { id: "buyer-2", name: "Cousin Itt", tag: "itt", archived: true };
const buyers = [...builtInChristmasBuyers(), fester, gone];
const words: TagWord[] = [
	{ tag: "gomez", kind: "owner" },
	{ tag: "examplecard", kind: "debt" },
	{ tag: "gifts", kind: "envelope" },
	{ tag: "potluck", kind: "fund" },
];
const save = (name: string, tag: string | null, over: { id?: string; basis?: string } = {}) =>
	christmasBuyerSaveCheck(buyers, words, { name, tag, ...over });

describe("the four built in", () => {
	test("keep the ids the tables already hold, in their order", () => {
		expect(builtInChristmasBuyers().map((b) => [b.id, b.name, b.archived])).toEqual([
			["santa", "Santa", false],
			["family", "Family", false],
			["fund", "Fund", false],
			["secret_santa", "Secret Santa", false],
		]);
	});
});

describe("adding and changing a buyer", () => {
	test("a new buyer has a tidied name and, if typed, a tidied tag", () => {
		expect(save("  Grandmama   Frump ", "#FrumpRun")).toEqual({
			ok: true,
			plan: { kind: "create", name: "Grandmama Frump", tag: "frumprun" },
			warnings: [],
		});
		expect(save("Lurch", "  ")).toMatchObject({ ok: true, plan: { tag: null } });
		expect(save("Lurch", null)).toMatchObject({ ok: true, plan: { tag: null } });
	});

	test("a name is 1 to 30 characters and no other buyer's, removed ones included", () => {
		const nameOf = (name: string) => {
			const c = save(name, null);
			return c.ok || c.kind !== "refused" ? undefined : c.errors.name;
		};
		expect(nameOf("  ")).toBe("Enter the buyer's name.");
		expect(nameOf("x".repeat(30))).toBeUndefined();
		expect(nameOf("x".repeat(31))).toBeDefined();
		expect(nameOf("santa")).toBe("Another buyer already has that name.");
		expect(nameOf("cousin itt")).toBe("A removed buyer has that name. Restore them instead.");
		expect(nameOf("Lurch\u0007")).toBeDefined();
	});

	test.each([
		["gomez", "#gomez is already a person's tag, and that meaning stays. Pick another word."],
		["examplecard", "#examplecard is already a debt's tag, and that meaning stays. Pick another word."],
		["none", "#none already means something. Pick another word."],
		["private", "#private already means something. Pick another word."],
		["fester-fund", "#fester-fund is already Uncle Fester's tag. Pick another word."],
		["itt", "#itt is already Cousin Itt's tag. Pick another word."],
	])("tag %s is refused", (tag, words_) => {
		const c = save("Lurch", tag);
		expect(c).toMatchObject({ ok: false, kind: "refused", first: "tag", errors: { tag: words_ } });
	});

	test("a tag in the wrong shape is refused", () => {
		expect(save("Lurch", "two words")).toMatchObject({
			ok: false,
			errors: { tag: expect.any(String) as string },
		});
	});

	test("an envelope's or fund's word is allowed, and said", () => {
		expect(save("Lurch", "gifts")).toMatchObject({
			ok: true,
			warnings: [
				"#gifts is also an envelope's tag. Lines with it still draw on it, and count for this buyer too.",
			],
		});
		expect(save("Lurch", "potluck")).toMatchObject({ ok: true, warnings: [expect.stringContaining("fund")] });
	});

	test("both mistakes are named, the name first", () => {
		expect(save("", "gomez")).toMatchObject({ ok: false, first: "name" });
	});

	test("a change keeps its own name and tag, and writes nothing when nothing changed", () => {
		const santa = buyers.find((b) => b.id === "santa");
		if (santa === undefined) throw new Error("no Santa");
		const basis = christmasBuyerBasis(fester);
		expect(save("Uncle Fester", "festerfund", { id: fester.id, basis })).toMatchObject({
			ok: true,
			plan: { kind: "same", id: fester.id },
		});
		expect(save("Fester", "festerfund", { id: fester.id, basis })).toMatchObject({
			ok: true,
			plan: {
				kind: "edit",
				id: fester.id,
				before: { name: "Uncle Fester", tag: "festerfund" },
				name: "Fester",
				tag: "festerfund",
			},
		});
		expect(
			save("Santa Claus", null, {
				id: "santa",
				basis: christmasBuyerBasis(santa),
			}),
		).toMatchObject({
			ok: true,
			plan: { kind: "edit", id: "santa" },
		});
	});

	test("a change from an old page is stale; a removed or unknown buyer is gone", () => {
		expect(save("Fester", null, { id: fester.id, basis: "old" })).toMatchObject({ kind: "stale" });
		expect(save("Itt", null, { id: gone.id, basis: christmasBuyerBasis(gone) })).toMatchObject({
			kind: "gone",
		});
		expect(save("Itt", null, { id: "nobody", basis: "x" })).toMatchObject({ kind: "gone" });
	});

	test("the list is bounded, removed buyers counted", () => {
		const full = Array.from({ length: CHRISTMAS_BUYERS_MAX }, (_, i): ChristmasBuyerInfo => ({
			id: `b${String(i)}`,
			name: `Buyer ${String(i)}`,
			archived: i % 2 === 0,
		}));
		expect(christmasBuyerSaveCheck(full, [], { name: "One more", tag: null })).toMatchObject({
			kind: "full",
		});
		expect(christmasBuyerSaveCheck(full.slice(1), [], { name: "One more", tag: null })).toMatchObject({
			ok: true,
		});
	});
});

describe("removing and restoring", () => {
	const press = (buyer: ChristmasBuyerInfo, archived: boolean, basis = christmasBuyerBasis(buyer)) =>
		christmasBuyerArchiveCheck(buyers, { id: buyer.id, basis, archived });

	test("removes a buyer that is there and restores a removed one", () => {
		expect(press(fester, true)).toEqual({ ok: true, same: false });
		expect(press(gone, false)).toEqual({ ok: true, same: false });
	});

	test("already that way writes nothing; an old page is stale; an unknown id is gone", () => {
		expect(press(gone, true)).toEqual({ ok: true, same: true });
		expect(press(fester, false)).toEqual({ ok: true, same: true });
		expect(press(fester, true, "old")).toMatchObject({ kind: "stale" });
		expect(christmasBuyerArchiveCheck(buyers, { id: "x", basis: "y", archived: true })).toMatchObject({
			kind: "gone",
		});
	});
});

test("every buyer's tag, removed ones too, is a word used on purpose that no debt may take", () => {
	expect(christmasBuyerTags(buyers)).toEqual(["festerfund", "itt"]);
	expect(
		debtTagProblem("itt", { words: [], otherDebtTags: [], christmasTags: christmasBuyerTags(buyers) }),
	).toBe("#itt is a Christmas buyer's tag. Pick another word.");
});

const gift = (id: string, buyer: string, over: Partial<ChristmasGift> = {}): ChristmasGift => ({
	id,
	year: 2026,
	recipient: "Wednesday",
	item: "Cloak",
	links: [],
	plannedCents: 1_000,
	buyer,
	wrapped: false,
	sent: false,
	archived: false,
	...over,
});

const data = (over: Partial<ChristmasData> = {}): ChristmasData => ({
	today: day("2026-12-03"),
	year: 2026,
	years: [2026],
	gifts: [],
	people: [],
	cards: [],
	plans: [],
	budgets: [],
	funds: [],
	buyers,
	viewerRole: "admin",
	...over,
});

describe("the page with a list of buyers", () => {
	test("pickers offer the buyers there now; a new one has a budget row of its own", () => {
		const view = christmasPage(data());
		expect(view.buyerOptions.map((o) => o.label)).toEqual([
			"Santa",
			"Family",
			"Fund",
			"Secret Santa",
			"Uncle Fester",
		]);
		expect(view.categories.map((c) => c.label)).toContain("Uncle Fester");
		expect(view.categories.map((c) => c.buyer)).not.toContain(gone.id);
	});

	test.each([
		["a gift", { gifts: [gift("g", gone.id, { purchasedOn: day("2026-12-01") })] }, 1_000],
		["a budget", { budgets: [{ buyer: gone.id, cents: 500 }] }, 0],
		["tagged spending", { tagged: { [gone.id]: 700 } }, 700],
	] as const)("a removed buyer with %s still shows under its name, marked removed", (_, over, spent) => {
		const view = christmasPage(data(over));
		const row = view.categories.find((c) => c.buyer === gone.id);
		expect(row).toMatchObject({ label: "Cousin Itt", removed: true, spentCents: spent });
		expect(view.dashboard.spentCents).toBe(spent);
		expect(view.buyerOptions.map((o) => o.value)).not.toContain(gone.id);
	});

	test("a removed buyer with only archived gifts and nothing tagged has no row", () => {
		const view = christmasPage(
			data({ gifts: [gift("g", gone.id, { archived: true })], tagged: { [gone.id]: 0 } }),
		);
		expect(view.categories.map((c) => c.buyer)).not.toContain(gone.id);
		expect(view.archived[0]?.buyerLabel).toBe("Cousin Itt");
	});

	test("a renamed Fund buyer is said everywhere", () => {
		const renamed = buyers.map((b) => (b.id === "fund" ? { ...b, name: "Fester's jar" } : b));
		const view = christmasPage(data({ buyers: renamed, gifts: [gift("g", "fund")] }));
		expect(view.fundBuyerLabel).toBe("Fester's jar");
		expect(view.groups[0]?.gifts[0]?.buyerLabel).toBe("Fester's jar");
	});
});

describe("writes that name a buyer", () => {
	const active = new Set(buyers.filter((b) => !b.archived).map((b) => b.id));
	const stored = gift("g", gone.id);
	const season = { year: 2026, closed: false, gifts: [stored] };
	const request = {
		year: 2026,
		recipient: "Wednesday",
		item: "Cloak",
		links: [],
		plannedCents: 1_000,
		actualCents: null,
		buyer: gone.id,
		store: null,
		purchasedOn: null,
		wrapped: true,
		sent: false,
		note: null,
		fundId: null,
	};
	const check = (over: object) =>
		christmasSaveCheck(season, new Set(), active, { ...request, ...over }, day("2026-12-03"));

	test("a gift keeps the removed buyer it has, but no other gift can take one", () => {
		const basis = christmasPage(data({ gifts: [stored] })).groups[0]?.gifts[0]?.form.basis;
		expect(check({ id: "g", basis })).toMatchObject({ ok: true });
		expect(check({})).toMatchObject({ ok: false, kind: "refused", first: "buyer" });
		expect(check({ buyer: "buyer-9" })).toMatchObject({ ok: false, first: "buyer" });
		expect(check({ buyer: fester.id })).toMatchObject({ ok: true });
		expect(check({ buyer: null })).toMatchObject({ ok: true });
	});

	test("a budget is only set for a buyer there now", () => {
		const budget = (buyer: string) => christmasBudgetCheck(season, [], active, buyer, 100);
		expect(budget(fester.id)).toMatchObject({ ok: true });
		expect(budget(gone.id)).toMatchObject({ ok: false, kind: "refused" });
		expect(budget("buyer-9")).toMatchObject({ ok: false, kind: "refused" });
	});

	test("a card is from a buyer there now, or the one it already has", () => {
		const card = { id: "c", name: "Cousins", delivery: "email", fromBuyer: gone.id } as const;
		const rows = {
			year: 2026,
			closed: false,
			today: day("2026-12-03"),
			gifts: [],
			people: [],
			plans: [],
			cards: [card],
			buyerIds: active,
		};
		const entry = {
			list: "card",
			name: "Cousins",
			delivery: "email",
			address: null,
			fromBuyer: gone.id,
			note: null,
			sent: true,
		} as const;
		expect(christmasEntrySaveCheck(rows, { year: 2026, entry })).toMatchObject({
			ok: false,
			errors: { from: expect.any(String) as string },
		});
		const basis = christmasPage(data({ cards: [card] })).cards.rows[0]?.basis;
		expect(christmasEntrySaveCheck(rows, { year: 2026, id: "c", basis: basis ?? "", entry })).toMatchObject({
			ok: true,
		});
	});
});

describe("who is offered, what a page read, and what a Member is sent", () => {
	const list = [
		{ id: "santa", name: "Santa", tag: "santa", archived: false },
		{ id: "family", name: "Family", archived: true },
	];

	test("only buyers on the list are offered", () => {
		expect([...activeBuyerIds(list)]).toEqual(["santa"]);
	});

	test("a changed tag, name or removal each change the basis", () => {
		const [santa] = builtInChristmasBuyers();
		if (santa === undefined) throw new Error("no buyer");
		const basis = christmasBuyerBasis(santa);
		for (const changed of [{ tag: "kringle" }, { name: "Nick" }, { archived: true }]) {
			expect(christmasBuyerBasis({ ...santa, ...changed }), JSON.stringify(changed)).not.toBe(basis);
		}
	});

	test("a Member is sent no tags; the admin is", () => {
		expect(christmasBuyersFor("admin", list)).toEqual(list);
		expect(christmasBuyersFor("member", list)).toEqual([
			{ id: "santa", name: "Santa", archived: false },
			{ id: "family", name: "Family", archived: true },
		]);
	});

	test("only the admin is offered the list's buttons", () => {
		const data = {
			today: parseIsoDate("2026-12-03"),
			year: 2026,
			years: [2026],
			gifts: [],
			people: [],
			cards: [],
			plans: [],
			budgets: [],
			funds: [],
			buyers: builtInChristmasBuyers(),
		};
		expect(christmasPage({ ...data, viewerRole: "admin" }).canEditBuyers).toBe(true);
		expect(christmasPage({ ...data, viewerRole: "member" }).canEditBuyers).toBe(false);
	});
});
