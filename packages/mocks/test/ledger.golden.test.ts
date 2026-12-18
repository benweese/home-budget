/**
 * The Lynx Ledger for the Addams household: the fixtures the view model and the page are checked against. Gomez (admin)
 * is reading as of Thu Dec 3 at 10:00. Each state has a worked example here; the rules themselves (MR-107 to MR-114) have
 * their own in golden.test.ts. The numbers are the ones `ledgerSnapshot()` makes.
 */

import { describe, expect, it } from "vitest";
import {
	addDays,
	buildForecast,
	dashboardHome,
	dateInZone,
	ledgerView,
	parseIsoDate,
	plannedNeedsOf,
	redactLedgerFor,
	type LedgerSnapshot,
	type LedgerView,
} from "@home-budget/core";
import {
	atCushionLedgerSnapshot,
	clearLedgerSnapshot,
	demoNow,
	emptyLedgerSnapshot,
	ledgerSnapshot,
	overLedgerSnapshot,
	redLedgerSnapshot,
	plannedCostFixtures,
} from "../src/index.ts";

const d = parseIsoDate;
const gomez = ledgerSnapshot("gomez");
const morticia = ledgerSnapshot("morticia");
const today = d("2026-12-03");
const saturday = new Date("2026-12-05T15:00:00Z");

const column = (v: LedgerView, key: string) => {
	const found = v.columns.find((c) => c.key === key);
	if (!found) throw new Error(`no column ${key}`);
	return found;
};
const forecastOf = (s: LedgerSnapshot) => buildForecast({ ...s.ledger, today });

describe("the Addams ledger is believable", () => {
	const forecast = forecastOf(gomez);
	const cents = forecast.days.map((day) => day.endingCents);

	it("rises and falls around the paydays between about $360 and $4,320 and never goes below zero", () => {
		expect(Math.min(...cents)).toBe(36_495);
		expect(Math.max(...cents)).toBe(429_807);
		expect(cents.every((c) => c > 0)).toBe(true);
	});

	it("has no steady climb: Gomez's paydays peak in the same band from the first to the last", () => {
		const peaks = forecast.days
			.filter((day) => day.lines.some((l) => l.kind === "recurring" && l.amountCents === 310_000))
			.map((day) => day.endingCents);
		expect(peaks).toHaveLength(7);
		expect(Math.min(...peaks)).toBeGreaterThan(250_000);
		expect(Math.max(...peaks)).toBeLessThan(450_000);
		expect((peaks.at(-1) ?? 0) - (peaks.at(0) ?? 0)).toBeLessThan(100_000);
	});

	it("dips under the cushion on a day", () => {
		const under = forecast.days.filter((day) => day.endingCents < gomez.cushionCents).map((day) => day.date);
		// The other two mid-month dips (Thu Jan 14, Thu Feb 11) sit just before a Friday, when the week's envelope money
		// is held, so the balance stays above the cushion there.
		expect(under).toEqual(["2026-12-14"]);
		// The dashboard counts the same day under the cushion.
		expect(dashboardHome(gomez, demoNow).verdict.underCushionDays).toBe(1);
	});

	it("has one small purchase every day ahead, bills spread through the month", () => {
		for (let day = d("2026-12-04"); day <= d("2027-03-02"); day = addDays(day, 1)) {
			const small = gomez.ledger.entries.filter(
				(e) => e.date === day && e.amountCents <= -1_400 && e.amountCents >= -4_800 && e.parts.length === 0,
			);
			expect(small.length).toBeGreaterThanOrEqual(1);
		}
		const days = forecast.days.flatMap((day) =>
			day.lines.some((l) => l.kind === "recurring" && l.amountCents < -20_000)
				? [Number(day.date.slice(8))]
				: [],
		);
		expect(new Set(days).size).toBeGreaterThanOrEqual(6);
	});

	it("has 28 days of history, in the dashboard's money story, no day below zero", () => {
		const v = ledgerView(gomez, demoNow, d("2026-11-05"));
		expect(column(v, "2026-11-05").end?.cents).toBeGreaterThan(0);
		const history = gomez.ledger.entries.filter((e) => e.date < today);
		expect(history.length).toBeGreaterThan(40);
		expect(history.every((e) => e.date >= d("2026-11-02"))).toBe(true);
	});

	it("shows each kind of entry, for both people", () => {
		const facts = gomez.entryFacts;
		const entries = gomez.ledger.entries;
		const has = (test: (e: (typeof entries)[number], f: (typeof facts)[number]) => boolean) =>
			entries.some((e) => {
				const f = facts.find((x) => x.entryId === e.id);
				return f !== undefined && test(e, f);
			});
		expect(has((e, f) => f.source === "bank" && f.confirmed && e.status === "posted")).toBe(true);
		expect(has((e, f) => f.source === "typed" && !f.confirmed && e.status === "posted")).toBe(true);
		expect(has((e) => e.status === "pending")).toBe(true);
		expect(has((e) => e.status === "charged")).toBe(true);
		expect(has((e) => e.status === "planned")).toBe(true);
		expect(has((_, f) => f.previousAmountCents !== undefined)).toBe(true);
		expect(has((_, f) => f.privateBy !== undefined)).toBe(true);
		expect(has((e) => e.recurring !== undefined)).toBe(true);
		expect(has((e) => e.amountCents > 0)).toBe(true);
		expect(has((e) => e.note === "Venmo")).toBe(true);
		for (const person of ["gomez", "morticia"]) expect(has((_, f) => f.ownerId === person)).toBe(true);
	});

	it("is the same snapshot every time", () => {
		expect(ledgerSnapshot("gomez")).toEqual(gomez);
	});
});

describe("a holiday Thursday (Nov 26)", () => {
	it("folds into Friday: a locked day with the holiday's name and the Thursday's row marked Thu", () => {
		const friday = column(ledgerView(gomez, demoNow, d("2026-11-27")), "2026-11-27");
		expect(friday.dates).toEqual(["2026-11-26", "2026-11-27"]);
		expect(friday.tags).toEqual([
			{ kind: "locked", text: "Day posted and locked" },
			{ kind: "holiday", text: "Thanksgiving Day" },
		]);
		expect(friday.foldNote).toBe("Includes Thu Nov 26. The bank posts it on Fri.");
		expect(friday.entries.map((e) => [e.name, e.foldedTag])).toEqual([
			["Raven Eats", "Thu"],
			["Paying back the family", undefined],
			["Graveside Grocer", undefined],
		]);
		expect(friday.totals.outText).toBe("−$470.70");
		expect(friday.end?.text).toBe("$2,190.85");
	});
});

describe("a Monday that holds a weekend (Nov 30)", () => {
	const monday = column(ledgerView(gomez, demoNow, d("2026-11-30")), "2026-11-30");

	it("holds Saturday, Sunday and Monday, and is not locked", () => {
		expect(monday.dates).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
		expect(monday.tags.map((t) => t.text)).toEqual(["Weekend folded in"]);
		expect(monday.entries.map((e) => [e.name, e.foldedTag])).toEqual([
			["Gloom Coffee", "Sat"],
			["Nevermore Pharmacy", "Sun"],
			["Venmo", "Sun"],
			["Crypt insurance", undefined],
			["Fester's Bulb Barn", undefined],
			["Graveside Grocer", undefined],
		]);
		expect(monday.locked).toBe(false);
		expect(monday.totals.outText).toBe("−$228.65");
		expect(monday.add.available).toBe(true);
	});
});

describe("Saturday as today", () => {
	const v = ledgerView(gomez, saturday);

	it("shows Saturday's own column, tagged Today, with the weekend's days kept apart", () => {
		expect(v.today).toBe("2026-12-05");
		expect(v.focusKey).toBe("2026-12-05");
		expect(v.focusAt).toBe(2);
		expect(v.columns.map((c) => c.key)).toEqual([
			"2026-12-03",
			"2026-12-04",
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
		]);
		const saturday = column(v, "2026-12-05");
		expect(saturday.tags.map((t) => t.text)).toEqual(["Today"]);
		expect(saturday.dates).toEqual(["2026-12-05"]);
		expect(saturday.foldNote).toBeUndefined();
		expect(v.nav.today).toMatchObject({ available: false });
		expect(v.nav.dayBefore.label).toBe("Yesterday");
	});
});

describe("a day exactly at the cushion", () => {
	const s = atCushionLedgerSnapshot(gomez, d("2026-12-14"));
	const v = ledgerView(s, demoNow, d("2026-12-14"));

	it("is not under it: ok, with no danger for the day", () => {
		expect(column(v, "2026-12-14").end).toMatchObject({
			cents: 50_000,
			text: "$500.00",
			tone: "ok",
			words: "At the cushion",
			icon: "check",
		});
		expect(column(v, "2026-12-14").bar).toBe("ok");
		expect(v.danger.items.map((i) => i.date)).not.toContain("2026-12-14");
		expect(forecastOf(s).days.some((day) => day.endingCents === 50_000)).toBe(true);
	});

	it("is under it one cent lower", () => {
		const lower: LedgerSnapshot = { ...s, ledger: { ...s.ledger, openingCents: s.ledger.openingCents - 1 } };
		const w = ledgerView(lower, demoNow, d("2026-12-14"));
		expect(column(w, "2026-12-14").end).toMatchObject({
			cents: 49_999,
			tone: "under",
			words: "Under the cushion",
		});
		expect(w.danger.items.map((i) => i.date)).toContain("2026-12-14");
	});
});

describe("an all-posted-and-confirmed day (Dec 1)", () => {
	const v = ledgerView(gomez, demoNow);
	const dec1 = column(v, "2026-12-01");

	it("shows Day posted and locked and takes nothing new", () => {
		expect(dec1.locked).toBe(true);
		expect(dec1.tags).toEqual([{ kind: "locked", text: "Day posted and locked" }]);
		expect(dec1.entries.every((e) => e.lock)).toBe(true);
		expect(dec1.add).toMatchObject({
			available: false,
			reason: "Tue Dec 1 is posted and locked, so nothing can be added to it.",
		});
		expect(dec1.end?.text).toBe("$1,832.80");
	});

	it("isn't locked the next day, where a charge is Pending", () => {
		expect(column(v, "2026-12-02").locked).toBe(false);
		expect(column(v, "2026-12-03").locked).toBe(false);
	});
});

describe("an over-spent envelope", () => {
	const v = ledgerView(overLedgerSnapshot(gomez), demoNow);

	it("reads $12.40 left below zero with the others unchanged, and holds nothing back", () => {
		expect(v.envelopes.cards.map((c) => [c.name, c.status, c.big])).toEqual([
			["Groceries", "over", "−$12.40 left"],
			["Shopping", "left", "$15.90 left"],
			["Eating out", "left", "$29.00 left"],
		]);
		expect(v.envelopes.open.text).toBe("Open $444.90");
		expect(v.envelopes.more.map((c) => c.name)).toEqual(["Gomez's train set", "Uncle Fester's gift"]);
	});

	it("shows the other person's private envelope as Private, with its amount, and counts it in Open", () => {
		const m = ledgerView(overLedgerSnapshot(morticia), demoNow);
		expect(m.envelopes.more.map((c) => [c.name, c.leftCents])).toEqual([
			["Private", 40_000],
			["Uncle Fester's gift", 25_000],
		]);
		expect(m.envelopes.open).toEqual(v.envelopes.open);
	});
});

describe("a private charge seen by each person", () => {
	const row = (s: LedgerSnapshot) =>
		column(ledgerView(s, demoNow, d("2026-12-04")), "2026-12-04").entries.find(
			(e) => e.amountCents === -4_800,
		);

	it("Morticia, who made it, reads it", () => {
		expect(row(morticia)).toMatchObject({
			name: "Birthday present for Gomez",
			withheld: false,
			private: true,
			madeBy: { id: "morticia", name: "Morticia" },
			owner: { id: "morticia", name: "Morticia" },
		});
	});

	it("Gomez sees only a Private transaction, with the amount, status, envelope and maker", () => {
		expect(row(gomez)).toMatchObject({
			name: "Private transaction",
			withheld: true,
			private: true,
			amountText: "−$48.00",
			statusWord: "Planned",
			envelope: "Shopping",
			madeBy: { id: "morticia", name: "Morticia" },
		});
	});

	it("is withheld at the source: Gomez's snapshot never holds the description", () => {
		expect(JSON.stringify(gomez)).not.toContain("Birthday present");
		expect(JSON.stringify(morticia)).toContain("Birthday present for Gomez");
		expect(
			redactLedgerFor(morticia, "gomez").ledger.entries.find((e) => e.amountCents === -4_800)?.note,
		).toBe("Private transaction");
	});

	it("shows Gomez's private train-set envelope to Morticia only as Private", () => {
		const gomezCards = ledgerView(gomez, demoNow).envelopes;
		const morticiaCards = ledgerView(morticia, demoNow).envelopes;
		expect([...gomezCards.cards, ...gomezCards.more].map((c) => c.name)).toContain("Gomez's train set");
		expect([...morticiaCards.cards, ...morticiaCards.more].map((c) => c.name)).not.toContain(
			"Gomez's train set",
		);
		expect(JSON.stringify(morticia)).not.toContain("train set");
	});
});

describe("an empty ledger", () => {
	const v = ledgerView(emptyLedgerSnapshot(gomez), demoNow);

	it("has no danger day, its line says so, and every day is empty", () => {
		expect(v.danger).toEqual({
			hidden: true,
			tone: "yellow",
			headline: "",
			items: [],
			clearText: "No day in the next 90 days goes under the $500.00 cushion.",
		});
		expect(v.header.checking.text).toBe("$3,000.00");
		expect(v.header.paydayLine).toBe("Next payday: not set up yet");
		expect(v.envelopes.open.cents).toBe(0);
		expect(v.columns.every((c) => c.entries.length === 0 && c.emptyText === "Nothing on this day.")).toBe(
			true,
		);
		expect(v.columns.every((c) => !c.locked && c.add.available)).toBe(true);
	});
});

describe("a ledger with $5,000 more in the bank (all clear)", () => {
	const v = ledgerView(clearLedgerSnapshot(gomez), demoNow);

	it("has entries and balances but no day under the cushion, so the button is hidden", () => {
		expect(v.danger.hidden).toBe(true);
		expect(v.danger.items).toEqual([]);
		expect(v.header.checking.cents).toBe(ledgerView(gomez, demoNow).header.checking.cents + 500_000);
		expect(v.columns.some((c) => c.entries.length > 0)).toBe(true);
		expect(v.columns.every((c) => c.bar === "ok")).toBe(true);
	});
});

describe("a ledger that goes below zero", () => {
	const v = ledgerView(redLedgerSnapshot(gomez), demoNow, d("2026-12-14"));

	it("lists the red days in a red button", () => {
		expect(v.danger.tone).toBe("red");
		expect(v.danger.headline).toBe("11 days under the $500.00 cushion, at least one below zero");
		expect(v.danger.items.map((i) => [i.text, i.tone])).toEqual([
			["Fri Dec 11: $297.05 ($202.95 under the cushion)", "under"],
			["Sat Dec 12: $273.15 ($226.85 under the cushion)", "under"],
			["Sun Dec 13: $145.80 ($354.20 under the cushion)", "under"],
			["Mon Dec 14: −$335.05 (below zero, $835.05 under the cushion)", "below"],
			["Mon Dec 28: $353.40 ($146.60 under the cushion)", "under"],
			["Tue Dec 29: $310.35 ($189.65 under the cushion)", "under"],
			["Wed Dec 30: $276.25 ($223.75 under the cushion)", "under"],
			["Wed Jan 13: $434.26 ($65.74 under the cushion)", "under"],
			["Thu Jan 14: −$53.14 (below zero, $553.14 under the cushion)", "below"],
			["Wed Feb 10: $441.77 ($58.23 under the cushion)", "under"],
			["Thu Feb 11: $193.77 ($306.23 under the cushion)", "under"],
		]);
	});

	it("shows the day as red, with words, and the header's lowest day", () => {
		const monday = column(v, "2026-12-14");
		expect(monday.end).toMatchObject({
			cents: -33_505,
			text: "−$335.05",
			tone: "below",
			words: "Below zero",
		});
		expect(monday.bar).toBe("below");
		expect(v.header.lowest.text).toBe("Lowest day ahead: −$335.05 on Mon Dec 14");
	});
});

describe("the ledger agrees with the dashboard", () => {
	it("on checking today, the days under the cushion and the lowest day", () => {
		const dash = dashboardHome(gomez, demoNow);
		const v = ledgerView(gomez, demoNow);
		expect(v.header.checking.cents).toBe(dash.numbers.checkingCents);
		expect(v.danger.items.reduce((sum, item) => sum + item.days.length, 0)).toBe(
			dash.verdict.underCushionDays,
		);
		expect(v.header.lowest.cents).toBe(dash.numbers.scariest.cents);
		expect(v.header.lowest.date).toBe(dash.numbers.scariest.date);
		expect(v.envelopes.cards).toEqual(dash.envelopes.cards);
		expect(v.envelopes.more).toEqual(dash.envelopes.more);
	});

	it("for the member as well", () => {
		const v = ledgerView(morticia, demoNow);
		expect(v.viewer).toEqual({ id: "morticia", name: "Morticia", isAdmin: false });
		expect(v.header.checking.cents).toBe(ledgerView(gomez, demoNow).header.checking.cents);
		expect(dateInZone(demoNow, gomez.timeZone)).toBe(today);
	});
});

describe("a planned need on the Lynx Ledger (MR-430)", () => {
	const withNeeds: LedgerSnapshot = {
		...gomez,
		ledger: { ...gomez.ledger, plannedCosts: plannedNeedsOf(plannedCostFixtures("list")) },
	};

	it("is a read-only Planned money-out line on its day, and the day's balance carries it", () => {
		const plain = ledgerView(gomez, demoNow, d("2026-12-10"));
		const view = ledgerView(withNeeds, demoNow, d("2026-12-10"));
		const entries = column(view, "2026-12-10").entries;
		const line = entries.find((e) => e.name === "Gargoyle repair");
		expect(line).toMatchObject({
			id: "planned-cost:planned-roof",
			virtual: true,
			recurring: false,
			direction: "out",
			amountCents: -25_000,
			status: "planned",
		});
		expect(line?.occurrence).toBeUndefined();
		const before = column(plain, "2026-12-10").entries.length;
		expect(entries.length).toBe(before + 1);
	});
});
