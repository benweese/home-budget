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
} from "../src/index.ts";

const today = parseIsoDate("2026-12-03");

const rows = (over: Partial<ChristmasEntryRows> = {}): ChristmasEntryRows => ({
	year: 2026,
	closed: false,
	today,
	gifts: [],
	people: [],
	cards: [{ id: "c1", name: "Cousin Itt", delivery: "shipping", address: "1 Example Lane" }],
	receipts: [{ id: "r1", year: 2026, item: "Chess set", totalCents: 4_600 }],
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

describe("the Christmas card list (MR-499)", () => {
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
			viewerRole: "member",
			cards: [
				{ id: "a", name: "A", delivery: "email", sentYear: 2026 },
				{ id: "b", name: "B", delivery: "shipping", sentYear: 2025 },
				{ id: "c", name: "C", delivery: "shipping" },
			],
			receipts: [],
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

describe("receipts (MR-500)", () => {
	const form = (over: object = {}) => ({
		list: "receipt" as const,
		item: "Kit",
		store: "",
		number: "",
		totalText: "75",
		...over,
	});

	it("needs an item and a total above $0.00", () => {
		expect(christmasEntryFormCheck(form())).toEqual({
			ok: true,
			entry: { list: "receipt", item: "Kit", store: null, number: null, totalCents: 7_500 },
		});
		const empty = christmasEntryFormCheck(form({ item: "", totalText: "" }));
		expect(empty).toMatchObject({ ok: false, first: "item" });
		expect(empty.ok ? undefined : empty.errors.total).toBe("Enter the total, like 25.00.");
		for (const totalText of ["0", "1.234", "1000000.01", "-1"]) {
			expect(christmasEntryFormCheck(form({ totalText })), totalText).toMatchObject({
				ok: false,
				first: "total",
			});
		}
		const long = christmasEntryFormCheck(form({ store: "x".repeat(61), number: "x".repeat(61) }));
		expect(long.ok ? [] : Object.keys(long.errors)).toEqual(["store", "number"]);
	});

	it("is checked again on the Worker's rows, and read-only in a closed year", () => {
		const entry: ChristmasEntry = { list: "receipt", item: "Kit", store: null, number: null, totalCents: 0 };
		expect(christmasEntrySaveCheck(rows(), { year: 2026, entry })).toMatchObject({
			kind: "refused",
			first: "total",
		});
		const good = { ...entry, totalCents: 1 };
		expect(christmasEntrySaveCheck(rows({ closed: true }), { year: 2026, entry: good })).toMatchObject({
			kind: "closed",
		});
		expect(christmasEntrySaveCheck(rows(), { year: 2025, entry: good })).toMatchObject({ kind: "gone" });
	});

	it("edits, says same, refuses stale and gone, and removes as read", () => {
		const stored: ChristmasEntry = {
			list: "receipt",
			item: "Chess set",
			store: null,
			number: null,
			totalCents: 4_600,
		};
		const basis = christmasEntryBasis(stored);
		const save = (entry: ChristmasEntry, over: object = {}) =>
			christmasEntrySaveCheck(rows(), { id: "r1", basis, year: 2026, entry, ...over });
		expect(save(stored)).toMatchObject({ plan: { kind: "same", id: "r1" } });
		expect(save({ ...stored, totalCents: 1 })).toMatchObject({
			plan: { kind: "edit", id: "r1", before: stored },
		});
		expect(save(stored, { basis: "old" })).toMatchObject({ kind: "stale" });
		expect(save(stored, { id: "nope" })).toMatchObject({ kind: "gone" });
		expect(christmasEntryRemoveCheck(rows(), { list: "receipt", id: "r1", basis })).toEqual({
			ok: true,
			before: stored,
			sentYear: null,
		});
		expect(
			christmasEntryRemoveCheck(rows({ closed: true }), { list: "receipt", id: "r1", basis }),
		).toMatchObject({ kind: "closed" });
	});

	it("adds up the receipts", () => {
		const data = {
			today,
			year: 2026,
			years: [2026],
			gifts: [],
			people: [],
			budgets: [],
			funds: [],
			viewerRole: "admin" as const,
			cards: [],
			receipts: [
				{ id: "r1", year: 2026, item: "A", totalCents: 7_500 },
				{ id: "r2", year: 2026, item: "B", totalCents: 4_600, store: "Bulb Barn", number: "DEMO-2" },
			],
			plans: [],
		};
		expect(christmasPage(data).receipts.totalCents).toBe(12_100);
	});
});

describe("the December plans (MR-501)", () => {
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
			viewerRole: "admin",
			cards: [],
			receipts: [],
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
		expect(
			christmasEntryFormFor({ list: "receipt", item: "x", store: null, number: "n", totalCents: 4_005 }),
		).toMatchObject({
			totalText: "40.05",
			store: "",
			number: "n",
		});
	});
});

describe("edges (MR-496 to MR-501)", () => {
	const base = {
		today,
		year: 2026,
		years: [2026],
		gifts: [],
		people: [],
		budgets: [],
		funds: [],
		viewerRole: "admin" as const,
		cards: [],
		receipts: [],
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

	it("takes a receipt of exactly the most", () => {
		const receipt = { list: "receipt" as const, item: "x", store: "", number: "" };
		expect(christmasEntryFormCheck({ ...receipt, totalText: "1000000.00" })).toMatchObject({ ok: true });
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
