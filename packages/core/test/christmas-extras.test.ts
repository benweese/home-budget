import { describe, expect, it } from "vitest";
import {
	CHRISTMAS_MAX_CARDS,
	christmasEntryBasis,
	christmasEntryBlank,
	christmasEntryFormCheck,
	christmasEntryFormFor,
	christmasEntryRemoveCheck,
	christmasEntrySaveCheck,
	christmasLinks,
	christmasPage,
	parseIsoDate,
	type ChristmasData,
	type ChristmasEntry,
	type ChristmasEntryRows,
	builtInChristmasBuyers,
} from "../src/index.ts";

const today = parseIsoDate("2026-12-03");

const rows = (over: Partial<ChristmasEntryRows> = {}): ChristmasEntryRows => ({
	buyerIds: new Set(builtInChristmasBuyers().map((b) => b.id)),
	year: 2026,
	closed: false,
	today,
	gifts: [],
	people: [],
	cards: [{ id: "c1", name: "Cousin Itt", delivery: "shipping", address: "1 Example Lane" }],
	plans: [{ id: "t1", year: 2026, day: 19, what: "Bake cookies", done: false }],
	...over,
});

const card: ChristmasEntry = {
	list: "card",
	name: "The Frump family",
	delivery: "email",
	address: "frumps@example.com",
	fromBuyer: "family",
	note: null,
	sent: false,
};

describe("the Christmas card list (MR-520)", () => {
	it("checks what was typed: a name is needed, the rest is optional", () => {
		expect(christmasEntryFormCheck(christmasEntryBlank("card"))).toMatchObject({
			ok: false,
			first: "name",
			errors: { name: "Enter a name." },
		});
		expect(
			christmasEntryFormCheck({
				list: "card",
				name: " Lurch ",
				delivery: "email",
				address: " ",
				fromBuyer: "",
				note: "",
				sent: true,
			}),
		).toEqual({
			ok: true,
			entry: {
				list: "card",
				name: "Lurch",
				delivery: "email",
				address: null,
				fromBuyer: null,
				note: null,
				sent: true,
			},
		});
		const long = christmasEntryFormCheck({
			list: "card",
			name: "x".repeat(81),
			delivery: "email",
			address: "x".repeat(201),
			fromBuyer: "",
			note: "x".repeat(201),
			sent: false,
		});
		expect(long.ok ? [] : Object.keys(long.errors)).toEqual(["name", "address", "note"]);
	});

	it("is not tied to a year: it can be added to while the season is closed", () => {
		const closed = rows({ closed: true, year: 2025 });
		expect(christmasEntrySaveCheck(closed, { year: 2026, entry: card })).toMatchObject({ ok: true });
	});

	it("remembers which Christmas a card was sent for", () => {
		const add = christmasEntrySaveCheck(rows(), { year: 2026, entry: { ...card, sent: true } });
		expect(add).toMatchObject({ ok: true, plan: { kind: "create", sentYear: 2026 } });
		const stored = { id: "c2", name: "Lurch", delivery: "email" as const, sentYear: 2025 };
		const basis = christmasEntryBasis({
			list: "card",
			name: "Lurch",
			delivery: "email",
			address: null,
			fromBuyer: null,
			note: null,
			sent: false,
		});
		const change = (sent: boolean, name = "Lurch") =>
			christmasEntrySaveCheck(rows({ cards: [stored] }), {
				id: "c2",
				basis,
				year: 2026,
				entry: { list: "card", name, delivery: "email", address: null, fromBuyer: null, note: null, sent },
			});
		// Not sent this year, unticked already: last year's record stays.
		expect(change(false)).toMatchObject({ plan: { kind: "same" } });
		expect(change(false, "Lurch B")).toMatchObject({ plan: { kind: "edit", sentYear: 2025 } });
		expect(change(true)).toMatchObject({ plan: { kind: "edit", sentYear: 2026 } });
		const sentNow = { ...stored, sentYear: 2026 };
		const untick = christmasEntrySaveCheck(rows({ cards: [sentNow] }), {
			id: "c2",
			basis: christmasEntryBasis({
				list: "card",
				name: "Lurch",
				delivery: "email",
				address: null,
				fromBuyer: null,
				note: null,
				sent: true,
			}),
			year: 2026,
			entry: {
				list: "card",
				name: "Lurch",
				delivery: "email",
				address: null,
				fromBuyer: null,
				note: null,
				sent: false,
			},
		});
		expect(untick).toMatchObject({ plan: { kind: "edit", sentYear: null } });
	});

	it("counts total, sent and to send", () => {
		const data: ChristmasData = {
			today,
			year: 2026,
			years: [2026],
			gifts: [],
			people: [],
			budgets: [],
			funds: [],
			buyers: builtInChristmasBuyers(),
			viewerRole: "member",
			cards: [
				{ id: "a", name: "A", delivery: "email", sentYear: 2026 },
				{ id: "b", name: "B", delivery: "shipping", sentYear: 2025 },
				{ id: "c", name: "C", delivery: "shipping" },
			],
			plans: [],
		};
		const view = christmasPage(data);
		expect(view.cards.summary).toBe("3 cards · 1 sent · 2 to send");
		expect(view.cards.rows.map((r) => [r.name, r.sent])).toEqual([
			["A", true],
			["B", false],
			["C", false],
		]);
		expect(christmasPage({ ...data, cards: [{ id: "a", name: "A", delivery: "email" }] }).cards.summary).toBe(
			"1 card · 0 sent · 1 to send",
		);
	});

	it("removes a card as read, even when the season is closed", () => {
		const basis = christmasEntryBasis({
			list: "card",
			name: "Cousin Itt",
			delivery: "shipping",
			address: "1 Example Lane",
			fromBuyer: null,
			note: null,
			sent: false,
		});
		expect(
			christmasEntryRemoveCheck(rows({ closed: true }), { list: "card", id: "c1", basis }),
		).toMatchObject({ ok: true, sentYear: null });
		expect(christmasEntryRemoveCheck(rows(), { list: "card", id: "c1", basis: "old" })).toMatchObject({
			kind: "stale",
		});
	});

	it("is full at its limit", () => {
		const many = Array.from({ length: CHRISTMAS_MAX_CARDS }, (_, i) => ({
			id: `c${String(i)}`,
			name: "n",
			delivery: "email" as const,
		}));
		expect(christmasEntrySaveCheck(rows({ cards: many }), { year: 2026, entry: card })).toMatchObject({
			kind: "full",
		});
		expect(
			christmasEntrySaveCheck(rows({ cards: many.slice(1) }), { year: 2026, entry: card }),
		).toMatchObject({ ok: true });
	});
});

describe("the December plans (MR-521)", () => {
	const form = (over: object = {}) => ({
		list: "plan" as const,
		day: "12",
		time: "18:00",
		what: "See the lights",
		done: false,
		...over,
	});

	it("needs a day of December and what; the time is optional and on the 24-hour clock", () => {
		expect(christmasEntryFormCheck(form())).toEqual({
			ok: true,
			entry: { list: "plan", day: 12, time: "18:00", what: "See the lights", done: false },
		});
		expect(christmasEntryFormCheck(form({ time: " " }))).toMatchObject({ ok: true, entry: { time: null } });
		for (const time of ["24:00", "6pm", "12:60", "1:00"]) {
			expect(christmasEntryFormCheck(form({ time })), time).toMatchObject({ ok: false, first: "time" });
		}
		for (const day of ["", "0", "32", "1.5"]) {
			expect(christmasEntryFormCheck(form({ day })), day).toMatchObject({ ok: false, first: "day" });
		}
		expect(christmasEntryFormCheck(form({ day: "31", time: "00:00" }))).toMatchObject({ ok: true });
		expect(christmasEntryFormCheck(form({ what: "" }))).toMatchObject({ ok: false, first: "what" });
	});

	it("groups by day, in time order with no time last, and names the day", () => {
		const view = christmasPage({
			today,
			year: 2026,
			years: [2026],
			gifts: [],
			people: [],
			budgets: [],
			funds: [],
			buyers: builtInChristmasBuyers(),
			viewerRole: "admin",
			cards: [],
			plans: [
				{ id: "c", year: 2026, day: 19, what: "Wrap", done: false },
				{ id: "a", year: 2026, day: 19, time: "18:00", what: "Lights", done: true },
				{ id: "b", year: 2026, day: 19, time: "10:00", what: "Cookies", done: false },
				{ id: "d", year: 2026, day: 12, what: "Tree", done: false },
			],
		});
		expect(view.plans.days.map((d) => [d.label, d.items.map((i) => i.what)])).toEqual([
			["Sat, Dec 12", ["Tree"]],
			["Sat, Dec 19", ["Cookies", "Lights", "Wrap"]],
		]);
		expect(view.plans.dayOptions).toHaveLength(31);
		expect(view.plans.dayOptions[0]).toEqual({ day: 1, label: "Tue, Dec 1" });
		expect(view.plans.days[1]?.items[1]?.timeText).toBe("6:00 PM");
	});

	it("fills the form from an entry", () => {
		expect(christmasEntryFormFor({ list: "plan", day: 3, time: null, what: "x", done: true })).toEqual({
			list: "plan",
			day: "3",
			time: "",
			what: "x",
			done: true,
		});
	});
});

describe("edges (MR-496, MR-520, MR-521)", () => {
	const base = {
		today,
		year: 2026,
		years: [2026],
		gifts: [],
		people: [],
		budgets: [],
		funds: [],
		buyers: builtInChristmasBuyers(),
		viewerRole: "admin" as const,
		cards: [],
		plans: [],
	};

	it("keeps a plan to change or remove, and says no with ok false", () => {
		const stored: ChristmasEntry = { list: "plan", day: 19, time: null, what: "Bake cookies", done: false };
		const basis = christmasEntryBasis(stored);
		const edit = christmasEntrySaveCheck(rows(), {
			id: "t1",
			basis,
			year: 2026,
			entry: { ...stored, done: true },
		});
		expect(edit).toMatchObject({ ok: true, plan: { kind: "edit", id: "t1" } });
		expect(christmasEntryRemoveCheck(rows(), { list: "plan", id: "t1", basis })).toMatchObject({ ok: true });
		for (const refusal of [
			christmasEntrySaveCheck(rows(), { id: "t9", basis, year: 2026, entry: stored }),
			christmasEntrySaveCheck(rows(), { id: "t1", basis: "old", year: 2026, entry: stored }),
			christmasEntrySaveCheck(rows(), { year: 2025, entry: stored }),
			christmasEntrySaveCheck(rows({ closed: true }), { year: 2026, entry: stored }),
			christmasEntryRemoveCheck(rows(), { list: "plan", id: "t9", basis }),
			christmasEntryRemoveCheck(rows(), { list: "plan", id: "t1", basis: "old" }),
			christmasEntryRemoveCheck(rows({ closed: true }), { list: "plan", id: "t1", basis }),
		]) {
			expect(refusal.ok).toBe(false);
		}
	});

	it("shows a card as it is, in name order", () => {
		const view = christmasPage({
			...base,
			cards: [
				{ id: "b", name: "Lurch", delivery: "email" },
				{
					id: "a",
					name: "cousin Itt",
					delivery: "shipping",
					address: "1 Example Lane",
					fromBuyer: "santa",
					note: "n",
				},
			],
		});
		expect(view.cards.rows.map((r) => r.name)).toEqual(["cousin Itt", "Lurch"]);
		expect(view.cards.rows[0]).toMatchObject({
			deliveryLabel: "Shipping",
			address: "1 Example Lane",
			fromLabel: "Santa",
			note: "n",
		});
		expect(view.cards.rows[1]).toMatchObject({ deliveryLabel: "Email" });
		expect(view.cards.rows[1]).not.toHaveProperty("address");
		expect(view.cards.rows[1]).not.toHaveProperty("fromLabel");
	});

	it("says nothing is left, not over, when spending meets the budget", () => {
		expect(christmasPage(base).dashboard.leftLabel).toBe("Left to spend");
	});

	it("takes a port that is a number and a domain ending of two letters or more", () => {
		expect(christmasLinks("example.com:8080/x")).toEqual({ links: ["https://example.com:8080/x"] });
		expect(christmasLinks("example.co")).toEqual({ links: ["https://example.co"] });
		for (const bad of ["example.com:abc", "example.com:123456", "example.com:1:2", "example.c"]) {
			expect(christmasLinks(bad), bad).toHaveProperty("problem");
		}
	});
});

describe("the lists' exact edges (MR-520, MR-521)", () => {
	const plan: ChristmasEntry = { list: "plan", day: 19, time: null, what: "Bake cookies", done: false };

	it("starts a new card as not sent and a new plan as not done", () => {
		expect(christmasEntryBlank("card")).toMatchObject({ sent: false, delivery: "shipping" });
		expect(christmasEntryBlank("plan")).toMatchObject({ done: false });
	});

	it("says ok with a plan of 'same' when nothing changed", () => {
		const request = { id: "t1", basis: christmasEntryBasis(plan), year: 2026, entry: plan };
		expect(christmasEntrySaveCheck(rows(), request)).toEqual({ ok: true, plan: { kind: "same", id: "t1" } });
	});

	it("takes exactly 120 characters of a plan and not one more", () => {
		const form = { list: "plan" as const, day: "1", time: "", done: false };
		expect(christmasEntryFormCheck({ ...form, what: "x".repeat(120) })).toMatchObject({ ok: true });
		expect(christmasEntryFormCheck({ ...form, what: "x".repeat(121) })).toMatchObject({ ok: false });
	});

	it("holds 300 cards, 200 plans and 100 people", () => {
		const cards = Array.from({ length: 300 }, (_, i) => ({
			id: `c${String(i)}`,
			name: "n",
			delivery: "email" as const,
		}));
		const plans = Array.from({ length: 200 }, (_, i) => ({
			id: `t${String(i)}`,
			year: 2026,
			day: 1,
			what: "x",
			done: false,
		}));
		const people = Array.from({ length: 100 }, (_, i) => ({
			id: `p${String(i)}`,
			year: 2026,
			name: `n${String(i)}`,
		}));
		const cases = [
			[{ cards }, { cards: cards.slice(1) }, card],
			[{ plans }, { plans: plans.slice(1) }, plan],
			[{ people }, { people: people.slice(1) }, { list: "person", name: "Lurch" } as const],
		] as const;
		for (const [full, room, entry] of cases) {
			expect(christmasEntrySaveCheck(rows(full), { year: 2026, entry })).toMatchObject({
				ok: false,
				kind: "full",
			});
			expect(christmasEntrySaveCheck(rows(room), { year: 2026, entry })).toMatchObject({ ok: true });
		}
	});

	it("refuses to remove a person who has gifts", () => {
		const withGift = rows({
			people: [{ id: "p1", year: 2026, name: "Lurch" }],
			gifts: [
				{
					id: "g1",
					year: 2026,
					recipient: "Lurch",
					item: "Bell",
					links: [],
					wrapped: false,
					sent: false,
					archived: false,
				},
			],
		});
		const basis = christmasEntryBasis({ list: "person", name: "Lurch" });
		expect(christmasEntryRemoveCheck(withGift, { list: "person", id: "p1", basis })).toMatchObject({
			ok: false,
			kind: "refused",
		});
	});

	it("keeps two cards with one name in a steady order", () => {
		const view = christmasPage({
			today,
			year: 2026,
			years: [2026],
			gifts: [],
			people: [],
			budgets: [],
			funds: [],
			buyers: builtInChristmasBuyers(),
			viewerRole: "admin",
			plans: [],
			cards: [
				{ id: "b", name: "Lurch", delivery: "email" },
				{ id: "a", name: "Lurch", delivery: "email" },
			],
		});
		expect(view.cards.rows.map((r) => r.id)).toEqual(["a", "b"]);
	});
});
