import { describe, expect, it } from "vitest";
import {
	CHRISTMAS_LINK_MAX,
	CHRISTMAS_LINKS_MAX,
	christmasBasis,
	christmasBlankForm,
	christmasDifference,
	christmasEntryBasis,
	christmasEntryRemoveCheck,
	christmasEntrySaveCheck,
	christmasFormCheck,
	christmasLinkHost,
	christmasLinks,
	christmasPage,
	christmasSaveCheck,
	christmasTickRequest,
	giftCostCents,
	parseIsoDate,
	type ChristmasData,
	type ChristmasEntryRows,
	type ChristmasFormInput,
	type ChristmasGift,
	builtInChristmasBuyers,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");

const gift = (over: Partial<ChristmasGift> & { id: string }): ChristmasGift => ({
	year: 2026,
	recipient: "Wednesday",
	item: "Crossbow kit",
	links: [],
	wrapped: false,
	sent: false,
	archived: false,
	...over,
});

const form = (over: Partial<ChristmasFormInput> = {}): ChristmasFormInput => ({
	...christmasBlankForm(),
	recipient: "Wednesday",
	item: "Crossbow kit",
	...over,
});

const data = (gifts: ChristmasGift[], over: Partial<ChristmasData> = {}): ChristmasData => ({
	today,
	year: 2026,
	years: [2026],
	gifts,
	people: [],
	cards: [],
	plans: [],
	budgets: [],
	funds: [],
	buyers: builtInChristmasBuyers(),
	viewerRole: "admin",
	...over,
});

describe("links (MR-496)", () => {
	const ok = (text: string) => christmasLinks(text);

	it("reads one address a line, adding https:// to a bare domain", () => {
		expect(ok("example.com/toy\n\n  HTTP://Example.org/a?b=1#c  ")).toEqual({
			links: ["https://example.com/toy", "http://example.org/a?b=1#c"],
		});
		expect(ok("www.example.com:8080/x")).toEqual({ links: ["https://www.example.com:8080/x"] });
		expect(ok("")).toEqual({ links: [] });
		expect(ok("example.com example.com")).toEqual({ links: ["https://example.com"] });
	});

	it("refuses anything that is not a web address", () => {
		for (const bad of [
			"javascript:alert(1)",
			"javascript:1",
			"data:text/html,x",
			"mailto:a@example.com",
			"ftp://example.com",
			"https:example.com",
			"https://",
			"//example.com",
			"https://user@example.com",
			"a@example.com",
			"toy",
			"https://localhost",
			"https://example.com/<b>",
			'https://example.com/"',
			"https://example.com/a\u0007",
			"https://example.com\\@evil.test",
		]) {
			expect(christmasLinks(bad), bad).toHaveProperty("problem");
		}
	});

	it("bounds how many and how long", () => {
		const many = Array.from({ length: CHRISTMAS_LINKS_MAX }, (_, i) => `example.com/${String(i)}`);
		expect(christmasLinks(many.join("\n"))).toHaveProperty("links");
		expect(christmasLinks([...many, "example.com/x"].join("\n"))).toEqual({
			problem: "Add at most 10 links.",
		});
		const long = (n: number) => `https://example.com/${"a".repeat(n - "https://example.com/".length)}`;
		expect(christmasLinks(long(CHRISTMAS_LINK_MAX))).toHaveProperty("links");
		expect(christmasLinks(long(CHRISTMAS_LINK_MAX + 1))).toHaveProperty("problem");
	});

	it("names a link by its host", () => {
		expect(christmasLinkHost("https://www.example.com:8080/a")).toBe("example.com");
		expect(christmasLinkHost("http://shop.example.org?x")).toBe("shop.example.org");
	});

	it("puts a bad link on the links field, in the form and on the server", () => {
		const bad = christmasFormCheck(form({ linksText: "javascript:alert(1)" }), 2026, today);
		expect(bad).toMatchObject({ ok: false, first: "links" });
		const request = christmasFormCheck(form({ linksText: "example.com" }), 2026, today);
		if (!request.ok) throw new Error("expected ok");
		expect(request.request.links).toEqual(["https://example.com"]);
		for (const links of [
			["javascript:alert(1)"],
			["example.com example.org"],
			Array.from({ length: 11 }, (_, i) => `example.com/${String(i)}`),
		]) {
			const checked = christmasSaveCheck(
				{ year: 2026, closed: false, gifts: [] },
				new Set(),
				new Set(),
				{ ...request.request, links },
				today,
			);
			expect(checked, String(links)).toMatchObject({ ok: false, kind: "refused", first: "links" });
		}
	});
});

describe("what a gift need not have (MR-491)", () => {
	it("saves with a name and a person only", () => {
		const checked = christmasFormCheck(form(), 2026, today);
		expect(checked).toMatchObject({
			ok: true,
			request: {
				plannedCents: null,
				actualCents: null,
				buyer: null,
				store: null,
				links: [],
				wrapped: false,
				sent: false,
			},
		});
	});
	it("keeps the store, wrapped and sent, and refuses a fund without the Fund buyer", () => {
		expect(
			christmasFormCheck(form({ store: "  Bulb   Barn ", wrapped: true, sent: true }), 2026, today),
		).toMatchObject({ ok: true, request: { store: "Bulb Barn", wrapped: true, sent: true } });
		expect(christmasFormCheck(form({ store: "x".repeat(61) }), 2026, today)).toMatchObject({
			ok: false,
			first: "store",
		});
		expect(christmasFormCheck(form({ fundId: "f" }), 2026, today)).toMatchObject({
			ok: false,
			first: "fund",
		});
	});
	it("costs the real price, else the planned one, else nothing", () => {
		expect(giftCostCents(gift({ id: "a", plannedCents: 500, actualCents: 400 }))).toBe(400);
		expect(giftCostCents(gift({ id: "a", plannedCents: 500 }))).toBe(500);
		expect(giftCostCents(gift({ id: "a" }))).toBe(0);
	});
	it("changes one tick and nothing else", () => {
		const g = gift({
			id: "a",
			purchasedOn: d("2026-12-01"),
			actualCents: 100,
			links: ["https://example.com"],
		});
		expect(christmasTickRequest(g, "wrapped", true, today)).toMatchObject({
			id: "a",
			basis: christmasBasis(g),
			wrapped: true,
			sent: false,
			purchasedOn: "2026-12-01",
			actualCents: 100,
			links: ["https://example.com"],
		});
		expect(christmasTickRequest(g, "sent", true, today)).toMatchObject({ sent: true, wrapped: false });
		expect(christmasTickRequest(g, "bought", false, today)).toMatchObject({
			purchasedOn: null,
			actualCents: null,
		});
		expect(christmasTickRequest(gift({ id: "b" }), "bought", true, today)).toMatchObject({
			purchasedOn: today,
		});
	});
});

describe("budget against actual (MR-497)", () => {
	it("says over or under in words, only with both prices", () => {
		expect(christmasDifference(gift({ id: "a", plannedCents: 4_000, actualCents: 4_600 }))).toBe(
			"Over by $6.00",
		);
		expect(christmasDifference(gift({ id: "a", plannedCents: 8_000, actualCents: 7_500 }))).toBe(
			"Under by $5.00",
		);
		expect(christmasDifference(gift({ id: "a", plannedCents: 100, actualCents: 100 }))).toBe(
			"Right on budget",
		);
		expect(christmasDifference(gift({ id: "a", plannedCents: 100 }))).toBeUndefined();
		expect(christmasDifference(gift({ id: "a", actualCents: 100 }))).toBeUndefined();
	});

	const gifts = [
		gift({
			id: "1",
			buyer: "santa",
			plannedCents: 8_000,
			actualCents: 7_500,
			purchasedOn: today,
			wrapped: true,
		}),
		gift({ id: "2", buyer: "santa", plannedCents: 3_000 }),
		gift({ id: "3", plannedCents: 1_000, purchasedOn: today }),
		gift({ id: "4" }),
		gift({ id: "5", plannedCents: 9_999, wrapped: true, archived: true }),
	];

	it("adds up the dashboard from the live gifts", () => {
		const { dashboard } = christmasPage(data(gifts));
		expect(dashboard).toMatchObject({
			budgetCents: 12_000,
			spentCents: 8_500,
			leftCents: 3_500,
			over: false,
			leftLabel: "Left to spend",
			leftText: "$35.00",
			purchasedCount: 2,
			wrappedCount: 1,
			daysUntil: 22,
		});
		expect(dashboard.columns).toEqual([
			{ key: "budget", label: "Budget", cents: 12_000, percent: 100 },
			{ key: "actual", label: "Actual", cents: 8_500, percent: 71 },
		]);
		expect(dashboard.spending).toEqual([
			{ key: "santa", label: "Santa", cents: 7_500, percent: 100 },
			{ key: "family", label: "Family", cents: 0, percent: 0 },
			{ key: "fund", label: "Fund", cents: 0, percent: 0 },
			{ key: "secret_santa", label: "Secret Santa", cents: 0, percent: 0 },
			{ key: "none", label: "No buyer yet", cents: 1_000, percent: 13 },
		]);
	});

	it("says over budget by when more was spent than planned", () => {
		const { dashboard } = christmasPage(
			data([gift({ id: "1", plannedCents: 100, actualCents: 250, purchasedOn: today })]),
		);
		expect(dashboard).toMatchObject({ over: true, leftLabel: "Over budget by", leftText: "$1.50" });
	});

	it("draws nothing for nothing, and counts each buyer's gifts", () => {
		const empty = christmasPage(data([]));
		expect(empty.dashboard.columns.map((c) => c.percent)).toEqual([0, 0]);
		expect(empty.dashboard.spending.map((s) => s.key)).not.toContain("none");
		expect(christmasPage(data(gifts)).categories.map((c) => c.giftCount)).toEqual([2, 0, 0, 0]);
	});

	it("never draws a small amount as nothing", () => {
		const { dashboard } = christmasPage(
			data([
				gift({ id: "1", plannedCents: 100_000, purchasedOn: today, buyer: "santa" }),
				gift({ id: "2", plannedCents: 1, purchasedOn: today, buyer: "family" }),
			]),
		);
		expect(dashboard.spending[1]?.percent).toBe(1);
	});
});

describe("people (MR-498)", () => {
	const rows = (over: Partial<ChristmasEntryRows> = {}): ChristmasEntryRows => ({
		buyerIds: new Set(builtInChristmasBuyers().map((b) => b.id)),
		year: 2026,
		closed: false,
		today,
		gifts: [gift({ id: "g", recipient: "Pugsley" })],
		people: [{ id: "p1", year: 2026, name: "Lurch" }],
		cards: [],
		plans: [],
		...over,
	});
	const add = (name: string) => ({ year: 2026, entry: { list: "person" as const, name } });

	it("adds a person with no gifts, tidied", () => {
		expect(christmasEntrySaveCheck(rows(), add("  Uncle   Fester "))).toEqual({
			ok: true,
			plan: { kind: "create", entry: { list: "person", name: "Uncle Fester" }, sentYear: null },
		});
	});
	it("refuses a blank, a long, or a name already listed", () => {
		for (const name of [" ", "x".repeat(61), "lurch", "PUGSLEY"]) {
			expect(christmasEntrySaveCheck(rows(), add(name)), name).toMatchObject({
				ok: false,
				kind: "refused",
				first: "name",
			});
		}
	});
	it("is gone for another year, closed when closed, and never edits a person", () => {
		expect(christmasEntrySaveCheck(rows(), { ...add("x"), year: 2025 })).toMatchObject({
			kind: "gone",
		});
		expect(christmasEntrySaveCheck(rows({ closed: true }), add("x"))).toMatchObject({
			kind: "closed",
		});
		expect(christmasEntrySaveCheck(rows(), { ...add("x"), id: "p1", basis: "" })).toMatchObject({
			kind: "gone",
		});
	});
	it("removes only a person with no gifts, as the page read them", () => {
		const basis = christmasEntryBasis({ list: "person", name: "Lurch" });
		expect(christmasEntryRemoveCheck(rows(), { list: "person", id: "p1", basis })).toMatchObject({
			ok: true,
		});
		expect(christmasEntryRemoveCheck(rows(), { list: "person", id: "p1", basis: "x" })).toMatchObject({
			kind: "stale",
		});
		expect(christmasEntryRemoveCheck(rows(), { list: "person", id: "nope", basis })).toMatchObject({
			kind: "gone",
		});
		expect(
			christmasEntryRemoveCheck(rows({ closed: true }), { list: "person", id: "p1", basis }),
		).toMatchObject({
			kind: "closed",
		});
		expect(
			christmasEntryRemoveCheck(rows({ gifts: [gift({ id: "g", recipient: "lurch" })] }), {
				list: "person",
				id: "p1",
				basis,
			}),
		).toMatchObject({ kind: "refused" });
	});
	it("groups gifts by person, listing people with none", () => {
		const view = christmasPage(
			data([gift({ id: "g", recipient: "Pugsley" })], {
				people: [
					{ id: "p1", year: 2026, name: "Lurch" },
					{ id: "p2", year: 2026, name: "pugsley" },
				],
			}),
		);
		expect(view.groups.map((g) => [g.recipient, g.text, g.canRemovePerson, g.person?.id])).toEqual([
			["Lurch", "Nothing on this list yet", true, "p1"],
			["Pugsley", "0 of 1 gift bought", false, "p2"],
		]);
	});
});
