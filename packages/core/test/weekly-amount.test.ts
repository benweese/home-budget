import { describe, expect, it } from "vitest";
import {
	blankWeeklyAmountForm,
	canChangeWeeklyAmount,
	envelopesSnapshotOf,
	parseIsoDate,
	weeklyAmountCheck,
	weeklyAmountReason,
	weeklyAmountSavedWords,
	weeklyLaterWords,
	weeklyNowWords,
	weeklyStartChoices,
	weeklyStartDay,
	WEEKLY_MAX_CENTS,
	WEEKLY_NOT_FOR_YOU,
	type EnvelopeFacts,
	type EnvelopeRecord,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3, 2026: the envelope week runs Tue Dec 1 to Mon Dec 7, the next one starts Tue Dec 8.
const TODAY = d("2026-12-03");

const weekly = (over: Partial<EnvelopeRecord> = {}): EnvelopeRecord => ({
	id: "groceries",
	hidden: false,
	name: "Groceries",
	tag: "groceries",
	kind: "budget",
	builtIn: true,
	cadence: "weekly",
	start: null,
	end: null,
	amountCents: 22_500,
	spentCents: 8_740,
	leftCents: 13_760,
	closedOn: null,
	private: false,
	mine: true,
	madeBy: "Gomez",
	version: 0,
	fund: null,
	...over,
});

const check = (amountText: string, start: string, over: Partial<EnvelopeRecord> = {}) =>
	weeklyAmountCheck({ today: TODAY, current: weekly(over) }, { amountText, start });

describe("the two weeks a change may start in (MR-183)", () => {
	it("this week starts on this week's Tuesday, next week on the Tuesday after", () => {
		expect(weeklyStartDay(TODAY, "this-week")).toBe("2026-12-01");
		expect(weeklyStartDay(TODAY, "next-week")).toBe("2026-12-08");
		// On the Monday that ends the week it is still this week.
		expect(weeklyStartDay(d("2026-12-07"), "this-week")).toBe("2026-12-01");
		expect(weeklyStartDay(d("2026-12-07"), "next-week")).toBe("2026-12-08");
		// On the Tuesday that starts the next one, "this week" has moved on.
		expect(weeklyStartDay(d("2026-12-08"), "this-week")).toBe("2026-12-08");
	});

	it("words each choice with the day it starts", () => {
		expect(weeklyStartChoices(TODAY)).toEqual([
			{ value: "this-week", from: "2026-12-01", label: "This week, from Dec 1, 2026" },
			{ value: "next-week", from: "2026-12-08", label: "Next week, from Dec 8, 2026" },
		]);
	});
});

describe("who may change an amount", () => {
	it("only the admin, only on a standing weekly envelope that is shown in full", () => {
		expect(canChangeWeeklyAmount(weekly(), "admin")).toBe(true);
		expect(canChangeWeeklyAmount(weekly(), "member")).toBe(false);
		expect(canChangeWeeklyAmount(weekly({ builtIn: false }), "admin")).toBe(false);
		expect(canChangeWeeklyAmount(weekly({ cadence: "custom" }), "admin")).toBe(false);
		expect(canChangeWeeklyAmount(weekly({ hidden: true }), "admin")).toBe(false);
	});

	it("says why a member has no button, and nothing for the admin or a custom envelope", () => {
		expect(weeklyAmountReason(weekly(), "member")).toBe(WEEKLY_NOT_FOR_YOU);
		expect(weeklyAmountReason(weekly(), "admin")).toBe("");
		expect(weeklyAmountReason(weekly({ builtIn: false, cadence: "custom" }), "member")).toBe("");
	});
});

describe("the form", () => {
	it("opens on this week's amount, starting this week", () => {
		expect(blankWeeklyAmountForm(weekly())).toEqual({ amountText: "225.00", start: "this-week" });
		expect(blankWeeklyAmountForm(weekly({ amountCents: null }))).toEqual({
			amountText: "",
			start: "this-week",
		});
	});

	it("takes a good amount and says the day it starts", () => {
		expect(check("250", "this-week")).toEqual({
			ok: true,
			request: { cents: 25_000, start: "this-week" },
			from: "2026-12-01",
			warnings: [],
		});
		expect(check("$1,200.50", "next-week")).toMatchObject({
			ok: true,
			request: { cents: 120_050, start: "next-week" },
			from: "2026-12-08",
		});
	});

	it("allows $0.00 (nothing held a week) and the largest amount", () => {
		expect(check("0", "next-week")).toMatchObject({ ok: true, request: { cents: 0 } });
		expect(check("100000", "this-week")).toMatchObject({ ok: true, request: { cents: WEEKLY_MAX_CENTS } });
	});

	it("refuses an amount that isn't dollars and cents, one that is too big, and a missing week", () => {
		expect(check("", "this-week")).toEqual({
			ok: false,
			errors: { amount: "Enter an amount in dollars and cents, like 12.50." },
			first: "amount",
		});
		expect(check("-5", "this-week")).toMatchObject({ ok: false, first: "amount" });
		expect(check("12.345", "this-week")).toMatchObject({ ok: false, first: "amount" });
		expect(check("100000.01", "this-week")).toEqual({
			ok: false,
			errors: { amount: "Keep the amount to $100,000.00 or less." },
			first: "amount",
		});
		expect(check("250", "")).toEqual({
			ok: false,
			errors: { start: "Pick this week or next week." },
			first: "start",
		});
		expect(check("250", "last-week")).toMatchObject({ ok: false, first: "start" });
	});

	it("puts the first mistake in the form's order (amount, then week)", () => {
		expect(check("x", "")).toMatchObject({ ok: false, first: "amount" });
		const bad = check("x", "");
		expect(!bad.ok && Object.keys(bad.errors)).toEqual(["amount", "start"]);
	});

	it("refuses an amount that is already this week's, and the same for next week", () => {
		expect(check("225.00", "this-week")).toEqual({
			ok: false,
			errors: { amount: "That is already this week's amount. Enter a different amount." },
			first: "amount",
		});
		expect(check("225", "next-week")).toEqual({
			ok: false,
			errors: { amount: "That is already the amount for next week. Enter a different amount." },
			first: "amount",
		});
	});

	it("compares next week with the change waiting for it, not with this week", () => {
		const later = { later: { from: d("2026-12-08"), cents: 30_000 } };
		// 300.00 is already planned for next week; 225.00 is this week's amount, so next week going back to it is a change.
		expect(check("300", "next-week", later)).toMatchObject({ ok: false, first: "amount" });
		expect(check("225", "next-week", later)).toMatchObject({ ok: true });
		// This week is still 225.00: the waiting change doesn't touch it.
		expect(check("300", "this-week", later)).toMatchObject({ ok: true });
		expect(check("225", "this-week", later)).toMatchObject({ ok: false, first: "amount" });
	});

	it("a change planned for a week after next doesn't decide what next week holds", () => {
		const farther = { later: { from: d("2026-12-29"), cents: 30_000 } };
		expect(check("300", "next-week", farther)).toMatchObject({ ok: true });
		expect(check("225", "next-week", farther)).toMatchObject({ ok: false, first: "amount" });
	});

	it("this week's amount is the envelope's own, whatever a waiting change says", () => {
		// A change dated this week's first day is already folded into the amount, so it can't decide this week.
		const started = { later: { from: d("2026-12-01"), cents: 30_000 } };
		expect(check("300", "this-week", started)).toMatchObject({ ok: true });
		expect(check("225", "this-week", started)).toMatchObject({ ok: false, first: "amount" });
	});

	it("warns when this week's change is under what is already spent, never for next week", () => {
		expect(check("50", "this-week")).toEqual({
			ok: true,
			request: { cents: 5_000, start: "this-week" },
			from: "2026-12-01",
			warnings: ["$87.40 is already spent this week, which is more than this amount. It will show as over."],
		});
		expect(check("50", "next-week")).toMatchObject({ ok: true, warnings: [] });
		// Exactly what is spent is not over.
		expect(check("87.40", "this-week")).toMatchObject({ ok: true, warnings: [] });
	});

	it("with no amount in force any amount is a change", () => {
		expect(check("0", "this-week", { amountCents: null, leftCents: null })).toMatchObject({ ok: true });
	});
});

describe("words", () => {
	it("says what a waiting change is", () => {
		expect(weeklyLaterWords(weekly())).toBe("");
		expect(weeklyLaterWords(weekly({ later: { from: d("2026-12-29"), cents: 25_000 } }))).toBe(
			"From Dec 29, 2026 it is $250.00 a week.",
		);
	});

	it("says what the envelope holds this week", () => {
		expect(weeklyNowWords(weekly())).toBe("It holds $225.00 a week now.");
		expect(weeklyNowWords(weekly({ amountCents: 0 }))).toBe("It holds $0.00 a week now.");
		expect(weeklyNowWords(weekly({ amountCents: null }))).toBe("No amount is set.");
	});

	it("says whether a saved change holds now or waits", () => {
		expect(weeklyAmountSavedWords("Groceries", 25_000, d("2026-12-01"), TODAY)).toBe(
			"Groceries is now $250.00 a week, from Dec 1, 2026.",
		);
		expect(weeklyAmountSavedWords("Groceries", 25_000, d("2026-12-03"), TODAY)).toBe(
			"Groceries is now $250.00 a week, from Dec 3, 2026.",
		);
		expect(weeklyAmountSavedWords("Groceries", 0, d("2026-12-08"), TODAY)).toBe(
			"Groceries will be $0.00 a week from Dec 8, 2026.",
		);
	});
});

describe("the snapshot carries a waiting change", () => {
	it("passes it through for a weekly envelope and leaves it out when none waits", () => {
		const facts = (over: Partial<EnvelopeFacts>): EnvelopeFacts => ({
			id: "groceries",
			name: "Groceries",
			tag: "groceries",
			kind: "budget",
			cadence: "weekly",
			amountCents: 22_500,
			spentCents: 0,
			leftCents: 22_500,
			private: false,
			createdBy: "gomez",
			builtIn: true,
			version: 0,
			...over,
		});
		const snapshot = (over: Partial<EnvelopeFacts>) =>
			envelopesSnapshotOf(
				{
					today: TODAY,
					viewerId: "gomez",
					viewerRole: "admin",
					people: [{ id: "gomez", name: "Gomez" }],
					facts: [facts(over)],
					taken: [],
				},
				{ hides: () => false, id: (id) => id },
			).envelopes.at(0);
		expect(snapshot({ later: { from: d("2026-12-29"), cents: 25_000 } })?.later).toEqual({
			from: "2026-12-29",
			cents: 25_000,
		});
		expect(snapshot({})).not.toHaveProperty("later");
	});
});
