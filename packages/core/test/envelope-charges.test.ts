import { describe, expect, it } from "vitest";
import {
	ENVELOPE_NOT_FOUND_WORDS,
	MINUS,
	envelopeCharges,
	envelopeReserve,
	envelopeSummary,
	moneyWithSign,
	partnerHome,
	snapshotCutoff,
	type Envelope,
	type EnvelopeCharges,
	type EnvelopeChargesReady,
	type ForecastEntry,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "../src/index.ts";
import { d, entry, ledgerOf, now, today, weekly } from "./ledger-fixture.ts";

const groceries = weekly("groceries", "Groceries", 22_500);
const shopping = weekly("shopping", "Shopping", 9_000);

const custom = (id: string, extra: Partial<Envelope> = {}): Envelope => ({
	id,
	name: "Family reunion",
	tag: id,
	kind: "budget",
	cadence: { kind: "custom", start: d("2026-11-20"), end: d("2026-11-30"), cents: 60_000 },
	private: false,
	createdBy: "gomez",
	builtIn: false,
	...extra,
});

const out = (date: string, cents: number, id: string, note: string, extra: Partial<ForecastEntry> = {}) =>
	entry(date, -cents, { note, parts: [{ envelopeId: id, cents }], ...extra });

const ready = (result: EnvelopeCharges): EnvelopeChargesReady => {
	if (result.kind !== "ready") throw new Error("not ready");
	return result;
};

const charges = (snapshot: LedgerSnapshot, id: string, weekOf?: string) =>
	ready(envelopeCharges(snapshot, now, id, weekOf === undefined ? undefined : d(weekOf)));

/** The signed total of the counted lines the way the envelope rules read it: money out less refunds. */
const countedSpent = (view: EnvelopeChargesReady): number =>
	view.lines.reduce((sum, l) => sum - l.amountCents, 0);

describe("money text", () => {
	it("writes money out with the real minus sign and money in without a sign", () => {
		expect(MINUS).toBe("−");
		expect(moneyWithSign(-5_830)).toBe("−$58.30");
		expect(moneyWithSign(2_000)).toBe("$20.00");
		expect(moneyWithSign(0)).toBe("$0.00");
		expect(moneyWithSign(-5_830)).not.toContain("-");
	});
});

describe("a line of nothing", () => {
	it("is left out of the list: a zero amount is no charge", () => {
		const zero = entry("2026-12-02", 0, {
			note: "Zero line",
			parts: [{ envelopeId: "groceries", cents: 500 }],
		});
		const view = charges(ledgerOf({ entries: [zero], envelopes: [groceries] }), "groceries");
		expect(view.lines).toEqual([]);
		expect(view.notCounted).toEqual([]);
	});
});

describe("a weekly envelope's week", () => {
	const lines = [
		out("2026-12-01", 8_740, "groceries", "Graveside Grocer", { status: "posted" }),
		out("2026-12-02", 3_000, "groceries", "Corner store", { status: "pending" }),
		out("2026-12-03", 1_000, "groceries", "Today charge"),
		out("2026-12-05", 2_500, "groceries", "Planned run", { status: "planned" }),
		out("2026-11-30", 4_000, "groceries", "Last week's run", { status: "posted" }),
		out("2026-12-02", 900, "shopping", "Other envelope"),
		entry("2026-12-02", 1_500, {
			note: "Refund from the grocer",
			parts: [{ envelopeId: "groceries", cents: 1_500 }],
		}),
	];
	const snapshot = ledgerOf({ entries: lines, envelopes: [groceries, shopping] });
	const view = charges(snapshot, "groceries");

	it("lists the lines counted this week, newest first, with the card's totals", () => {
		expect(view.name).toBe("Groceries");
		expect(view.periodText).toBe("Tue Dec 1 to Mon Dec 7");
		expect(view.periodLabel).toBe("This week");
		expect(view.isCurrent).toBe(true);
		expect(view.lines.map((l) => l.name)).toEqual(["Today charge", "Corner store", "Graveside Grocer"]);
		expect(view.lines.map((l) => l.amountText)).toEqual([
			`${MINUS}$10.00`,
			`${MINUS}$30.00`,
			`${MINUS}$87.40`,
		]);
		expect(view.lines.map((l) => l.statusWord)).toEqual(["Charged", "Pending", "Posted"]);
		expect(view.lines.map((l) => l.dayText)).toEqual(["Thu Dec 3", "Wed Dec 2", "Tue Dec 1"]);
		expect(view.lines.every((l) => l.direction === "out" && l.directionWords === "Money out")).toBe(true);
		expect(view.leftText).toBe("$97.60 left");
		expect(view.over).toBe(false);
		expect(view.figures).toEqual([
			{ label: "Set aside", text: "$225.00" },
			{ label: "Spent", text: `${MINUS}$127.40`, flow: "out" },
		]);
	});

	it("totals exactly what envelopeSummary and the Partner card say", () => {
		const summary = envelopeSummary(groceries, today, today, lines, [], [groceries, shopping]);
		expect(view.summary).toEqual(summary);
		expect(countedSpent(view)).toBe(summary?.spent);
		const card = partnerHome(snapshot, now).envelopes.cards.find((c) => c.id === "groceries");
		expect(view.leftText).toBe(card?.big);
	});

	it("lists a line dated later this week and a refund apart, each with why, and counts neither", () => {
		expect(view.notCounted.map((l) => l.name)).toEqual(["Planned run", "Refund from the grocer"]);
		const planned = view.notCounted.find((l) => l.name === "Planned run");
		expect(planned?.notCountedWhy).toBe("Not counted yet: it is dated after today.");
		expect(planned?.counted).toBe(false);
		const refund = view.notCounted.find((l) => l.name === "Refund from the grocer");
		expect(refund?.kind).toBe("refund");
		expect(refund?.kindWord).toBe("Refund");
		expect(refund?.direction).toBe("in");
		expect(refund?.amountText).toBe("$15.00");
		expect(refund?.notCountedWhy).toBe(
			"Not counted: a refund doesn't give a weekly envelope its money back.",
		);
	});

	it("a refund dated today is not counted for a reason other than being late", () => {
		const today2 = entry("2026-12-03", 700, {
			note: "Refund today",
			parts: [{ envelopeId: "groceries", cents: 700 }],
		});
		const view2 = charges(ledgerOf({ entries: [today2], envelopes: [groceries] }), "groceries");
		expect(view2.notCounted.at(0)?.notCountedWhy).toBe(
			"Not counted: a refund doesn't give a weekly envelope its money back.",
		);
	});

	it("keeps the snapshot's order for lines on the same day", () => {
		const same = [
			out("2026-12-02", 100, "groceries", "First"),
			out("2026-12-02", 200, "groceries", "Second"),
			out("2026-12-02", 300, "groceries", "Third"),
		];
		const view2 = charges(ledgerOf({ entries: same, envelopes: [groceries] }), "groceries");
		expect(view2.lines.map((l) => l.name)).toEqual(["First", "Second", "Third"]);
	});

	it("is not over when exactly nothing is left", () => {
		const view2 = charges(
			ledgerOf({ entries: [out("2026-12-02", 22_500, "groceries", "All of it")], envelopes: [groceries] }),
			"groceries",
		);
		expect(view2.over).toBe(false);
		expect(view2.leftText).toBe("$0.00 left");
	});

	it("says what the forecast still holds back", () => {
		const summary = view.summary;
		expect(view.heldBackText).toBe(`$${(envelopeReserve(groceries, summary, today) / 100).toFixed(2)}`);
	});

	it("says so when nothing is counted", () => {
		const empty = charges(ledgerOf({ envelopes: [groceries] }), "groceries");
		expect(empty.lines).toEqual([]);
		expect(empty.notCounted).toEqual([]);
		expect(empty.emptyText).toBe("Nothing is counted against Groceries in this week.");
		expect(empty.leftText).toBe("$225.00 left");
		expect(empty.heldBackText).toBe("$225.00");
	});

	it("is over when spending passes the amount, and says how far", () => {
		const over = charges(
			ledgerOf({ entries: [out("2026-12-02", 24_000, "groceries", "Big shop")], envelopes: [groceries] }),
			"groceries",
		);
		expect(over.over).toBe(true);
		expect(over.leftText).toBe("$15.00 over");
		expect(over.heldBackText).toBeUndefined();
	});

	it("is not set up when no amount is in force", () => {
		const bare = weekly("bare", "Bare", 1_000, {
			cadence: { kind: "weekly", amounts: [{ from: d("2026-12-20"), cents: 1_000 }] },
		});
		const view2 = charges(ledgerOf({ envelopes: [bare] }), "bare");
		expect(view2.notSetUp).toBe(true);
		expect(view2.leftText).toBe("Not set up");
		expect(view2.figures).toEqual([{ label: "Spent", text: "$0.00" }]);
	});

	it("counts a moved amount and shows it", () => {
		const moved = ledgerOf({ envelopes: [groceries, shopping] });
		const withMove: LedgerSnapshot = {
			...moved,
			ledger: {
				...moved.ledger,
				moves: [
					{
						periodStart: d("2026-12-01"),
						from: "shopping",
						to: "groceries",
						cents: 2_000,
						by: "gomez",
						madeOn: d("2026-12-02"),
					},
				],
			},
		};
		const into = charges(withMove, "groceries");
		expect(into.figures).toContainEqual({ label: "Moved", text: "$20.00", flow: "in" });
		expect(into.leftText).toBe("$245.00 left");
		const from = charges(withMove, "shopping");
		expect(from.figures).toContainEqual({ label: "Moved", text: `${MINUS}$20.00`, flow: "out" });
	});

	it("shows a split's share and says it is a share", () => {
		const split = entry("2026-12-02", -12_000, {
			note: "Warehouse club",
			parts: [
				{ envelopeId: "groceries", cents: 7_000 },
				{ envelopeId: "shopping", cents: 5_000 },
			],
		});
		const view2 = charges(ledgerOf({ entries: [split], envelopes: [groceries, shopping] }), "groceries");
		expect(view2.lines.at(0)?.amountText).toBe(`${MINUS}$70.00`);
		expect(view2.lines.at(0)?.notes).toEqual(["$70.00 of a $120.00 entry split across envelopes."]);
		expect(view2.leftText).toBe("$155.00 left");
	});
});

describe("which week is this week", () => {
	const snapshot = ledgerOf({ envelopes: [groceries] });
	const at = (iso: string) => ready(envelopeCharges(snapshot, new Date(iso), "groceries"));

	it("is this week on its first day (Tuesday) and its last (Monday)", () => {
		expect(at("2026-12-01T15:00:00Z").isCurrent).toBe(true);
		expect(at("2026-12-07T15:00:00Z").isCurrent).toBe(true);
		expect(at("2026-12-07T15:00:00Z").periodLabel).toBe("This week");
		expect(at("2026-12-08T15:00:00Z").period.start).toBe("2026-12-08");
	});

	it("a week that has not started is not this week", () => {
		const earlier = ready(
			envelopeCharges(snapshot, new Date("2026-12-03T15:00:00Z"), "groceries", d("2026-12-01")),
		);
		expect(earlier.isCurrent).toBe(true);
		const past = ready(
			envelopeCharges(snapshot, new Date("2026-12-08T15:00:00Z"), "groceries", d("2026-12-01")),
		);
		expect(past.isCurrent).toBe(false);
		expect(past.periodLabel).toBe("Last week");
	});
});

describe("rolled lines (a Charged line the bank pull moved forward)", () => {
	const rolled = out("2026-12-01", 4_000, "groceries", "Friday run", {
		status: "charged",
		spentOn: d("2026-11-30"),
	});
	const snapshot = ledgerOf({ entries: [rolled], envelopes: [groceries] });

	it("is not in the week it now sits in", () => {
		const view = charges(snapshot, "groceries");
		expect(view.lines).toEqual([]);
		expect(view.notCounted).toEqual([]);
		expect(view.leftText).toBe("$225.00 left");
	});

	it("is in the week it was spent in, on that day, with a note saying so", () => {
		const view = charges(snapshot, "groceries", "2026-11-28");
		expect(view.periodText).toBe("Tue Nov 24 to Mon Nov 30");
		expect(view.periodLabel).toBe("Last week");
		const line = view.lines.at(0);
		expect(line?.dayText).toBe("Mon Nov 30");
		expect(line?.notes).toEqual(["It counts on Mon Nov 30, the day it was spent. It now sits on Tue Dec 1."]);
		expect(view.leftText).toBe("$185.00 left");
		expect(countedSpent(view)).toBe(
			envelopeSummary(groceries, d("2026-11-30"), today, [rolled], [], [groceries])?.spent,
		);
	});
});

describe("stepping between weeks", () => {
	const snapshot = ledgerOf({ envelopes: [groceries] });

	it("this week can go back, not forward", () => {
		const week = charges(snapshot, "groceries").week;
		expect(week).toEqual({ current: "2026-12-01", previous: "2026-11-24" });
	});

	it("last week can go back and forward", () => {
		const week = charges(snapshot, "groceries", "2026-11-25").week;
		expect(week?.next).toBe("2026-12-01");
		expect(week?.previous).toBe("2026-11-16");
	});

	it("the bridge week (eight days) is one step", () => {
		const view = charges(snapshot, "groceries", "2026-11-17");
		expect(view.periodText).toBe("Mon Nov 16 to Mon Nov 23");
		expect(view.week?.previous).toBe("2026-11-09");
		expect(view.week?.next).toBe("2026-11-24");
	});

	it("goes back only as far as the snapshot carries every entry, and says why", () => {
		const cutoff = snapshotCutoff(today, [groceries]);
		let week = charges(snapshot, "groceries").week;
		let steps = 0;
		let start = "2026-12-01";
		while (week?.previous !== undefined && steps < 30) {
			start = week.previous;
			week = charges(snapshot, "groceries", start).week;
			steps += 1;
		}
		expect(cutoff).toBe("2026-10-12");
		expect(start).toBe("2026-10-12");
		expect(week?.previous).toBeUndefined();
		expect(week?.previousReason).toBe("Older weeks aren't loaded on this page.");
		// A request for a week before that lands on the earliest one; a future week lands on this one.
		expect(charges(snapshot, "groceries", "2026-01-06").period.start).toBe(start);
		expect(charges(snapshot, "groceries", "2027-03-02").period.start).toBe("2026-12-01");
	});

	it("names an older week by its dates", () => {
		expect(charges(snapshot, "groceries", "2026-11-17").periodLabel).toBe("Week of Mon Nov 16");
	});

	it("a past week's totals are that week's: amount in force then, its own lines and moves", () => {
		const earlier = weekly("g2", "Groceries", 20_000, {
			cadence: {
				kind: "weekly",
				amounts: [
					{ from: d("2026-11-24"), cents: 22_500 },
					{ from: d("2026-11-10"), cents: 20_000 },
				],
			},
		});
		const lines = [out("2026-11-18", 5_000, "g2", "Older run", { status: "posted" })];
		const view = charges(ledgerOf({ entries: lines, envelopes: [earlier] }), "g2", "2026-11-18");
		expect(view.leftText).toBe("$150.00 left");
		expect(view.lines.map((l) => l.name)).toEqual(["Older run"]);
		expect(view.heldBackText).toBeUndefined();
	});
});

describe("privacy", () => {
	const note = out("2026-12-02", 4_500, "groceries", "Secret gift", { status: "posted" });
	const facts: LedgerEntryFacts[] = [
		{ entryId: note.id, source: "typed", confirmed: false, privateBy: "morticia", ownerId: "morticia" },
	];

	it("hides another person's private description but keeps the amount, day, status and owner", () => {
		const view = charges(ledgerOf({ entries: [note], facts, envelopes: [groceries] }), "groceries");
		const line = view.lines.at(0);
		expect(line?.name).toBe("Private transaction");
		expect(line?.withheld).toBe(true);
		expect(line?.amountText).toBe(`${MINUS}$45.00`);
		expect(line?.statusWord).toBe("Posted");
		expect(line?.owner).toEqual({ id: "morticia", name: "Morticia", avatar: null });
		expect(view.leftText).toBe("$180.00 left");
	});

	it("shows the person who made it its own description", () => {
		const view = ready(
			envelopeCharges(
				ledgerOf({ entries: [note], facts, envelopes: [groceries], viewerId: "morticia" }),
				now,
				"groceries",
			),
		);
		expect(view.lines.at(0)?.name).toBe("Secret gift");
		expect(view.lines.at(0)?.withheld).toBe(false);
	});

	it("leaves out the owner of a household line", () => {
		const view = charges(
			ledgerOf({
				entries: [note],
				facts: [{ entryId: note.id, source: "typed", confirmed: false, ownerId: "household" }],
				envelopes: [groceries],
			}),
			"groceries",
		);
		expect(view.lines.at(0)?.owner).toBeUndefined();
	});

	it("shows another person's private envelope as totals only, with no lines and no name", () => {
		const secret = custom("private-1", { name: "Private", private: true, createdBy: "morticia" });
		const lines = [out("2026-12-01", 12_000, "private-1", "Surprise")];
		const view = charges(ledgerOf({ entries: lines, envelopes: [secret] }), "private-1");
		expect(view.name).toBe("Private");
		expect(view.linesHidden).toBe(true);
		expect(view.makerName).toBe("Morticia");
		expect(view.lines).toEqual([]);
		expect(view.notCounted).toEqual([]);
		expect(view.emptyText).toBe("");
		expect(view.leftText).toBe("$480.00 left");
		expect(JSON.stringify(view)).not.toContain("Surprise");
	});

	it("shows the maker their own private envelope in full", () => {
		const secret = custom("mine", { name: "Gift fund", private: true, createdBy: "gomez" });
		const lines = [out("2026-12-01", 12_000, "mine", "Surprise")];
		const view = charges(ledgerOf({ entries: lines, envelopes: [secret] }), "mine");
		expect(view.name).toBe("Gift fund");
		expect(view.makerName).toBeUndefined();
		expect(view.linesHidden).toBe(false);
		expect(view.private).toBe(true);
		expect(view.lines.map((l) => l.name)).toEqual(["Surprise"]);
	});
});

describe("a custom envelope (its own range)", () => {
	const reunion = custom("reunion");
	const lines = [
		out("2026-11-19", 1_000, "reunion", "Before it started"),
		out("2026-11-21", 20_000, "reunion", "Venue deposit", { status: "posted" }),
		entry("2026-11-25", 5_000, { note: "Deposit refund", parts: [{ envelopeId: "reunion", cents: 5_000 }] }),
		out("2026-12-02", 3_000, "reunion", "Late bill", { status: "posted" }),
		out("2026-12-20", 2_000, "reunion", "Planned later", { status: "planned" }),
	];
	const snapshot = ledgerOf({ entries: lines, envelopes: [reunion] });
	const view = charges(snapshot, "reunion");

	it("shows its range, counts refunds against spent and late lines after its end", () => {
		expect(view.cadence).toBe("custom");
		expect(view.week).toBeUndefined();
		expect(view.periodText).toBe("Fri Nov 20 to Mon Nov 30");
		expect(view.periodLabel).toBe("Fri Nov 20 to Mon Nov 30");
		expect(view.lines.map((l) => l.name)).toEqual(["Late bill", "Deposit refund", "Venue deposit"]);
		const refund = view.lines.find((l) => l.name === "Deposit refund");
		expect(refund?.kind).toBe("refund");
		expect(refund?.amountText).toBe("$50.00");
		expect(refund?.counted).toBe(true);
		expect(view.notCounted.map((l) => l.name)).toEqual(["Planned later"]);
		expect(view.figures.at(-1)).toEqual({ label: "Spent", text: `${MINUS}$180.00`, flow: "out" });
		expect(view.leftText).toBe("$420.00 left");
	});

	it("is not a fund, and counts a line on its first day", () => {
		expect(view.fund).toBe(false);
		const first = charges(
			ledgerOf({ entries: [out("2026-11-20", 1_000, "reunion", "First day")], envelopes: [reunion] }),
			"reunion",
		);
		expect(first.lines.map((l) => l.name)).toEqual(["First day"]);
	});

	it("is not over when exactly nothing is left", () => {
		const spent = charges(
			ledgerOf({ entries: [out("2026-11-21", 60_000, "reunion", "All of it")], envelopes: [reunion] }),
			"reunion",
		);
		expect(spent.over).toBe(false);
		expect(spent.leftText).toBe("$0.00 left");
	});

	it("matches the envelope rules to the cent", () => {
		const summary = envelopeSummary(reunion, d("2026-11-20"), today, lines, [], [reunion]);
		expect(view.summary).toEqual(summary);
		expect(countedSpent(view)).toBe(summary?.spent);
	});

	it("says it is closed, when it is", () => {
		const closed = custom("closed", { closedOn: d("2026-12-02") });
		expect(charges(ledgerOf({ envelopes: [closed] }), "closed").closedText).toBe("Closed on Wed Dec 2");
	});

	it("a closed envelope holds nothing back", () => {
		const closed = custom("closed", { closedOn: d("2026-12-02") });
		expect(charges(ledgerOf({ envelopes: [closed] }), "closed").heldBackText).toBeUndefined();
	});
});

describe("a fund", () => {
	const fund = custom("holiday", {
		name: "Holiday money",
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-11-01"), end: d("2026-12-31"), cents: 30_000 },
	});
	const lines = [
		entry("2026-11-02", 5_000, {
			note: "Back from savings",
			parts: [{ envelopeId: "holiday", cents: 5_000 }],
			status: "posted",
		}),
		out("2026-11-20", 8_000, "holiday", "Presents", { status: "posted" }),
		out("2026-11-25", 2_000, "holiday", "Checking back", { fundReturn: true }),
		out("2026-12-10", 1_000, "holiday", "Planned wrapping", { status: "planned" }),
	];
	const snapshot = ledgerOf({ entries: lines, envelopes: [fund] });
	const view = charges(snapshot, "holiday");

	it("shows what it started with, spent, given back, paid back and owed, as the fund rules count them", () => {
		expect(view.fund).toBe(true);
		expect(view.figures).toEqual([
			{ label: "Started with", text: "$300.00" },
			{ label: "Spent", text: `${MINUS}$80.00`, flow: "out" },
			{ label: "Given back", text: `${MINUS}$20.00`, flow: "out" },
			{ label: "Paid back", text: "$50.00", flow: "in" },
			{ label: "Owed to checking", text: `${MINUS}$50.00`, flow: "out" },
		]);
		// Paid back never raises the fund: $300.00 less $80.00 spent and $20.00 given back.
		expect(view.leftText).toBe("$200.00 left");
		const summary = envelopeSummary(fund, d("2026-11-01"), today, lines, [], [fund]);
		expect(view.summary).toEqual(summary);
		expect(view.lines.map((l) => l.kindWord)).toEqual(["Given back", "Spent", "Paid back"]);
		expect(view.lines.map((l) => l.amountText)).toEqual([`${MINUS}$20.00`, `${MINUS}$80.00`, "$50.00"]);
		expect(view.notCounted.map((l) => l.name)).toEqual(["Planned wrapping"]);
	});

	it("counts a fund line on its own date, not the day a rolled line was spent", () => {
		const rolled = out("2026-11-05", 1_500, "holiday", "Rolled in", {
			status: "charged",
			spentOn: d("2026-10-30"),
		});
		const view2 = charges(ledgerOf({ entries: [rolled], envelopes: [fund] }), "holiday");
		expect(view2.lines.map((l) => l.dayText)).toEqual(["Thu Nov 5"]);
		expect(view2.summary.fund?.spent).toBe(1_500);
	});

	it("words a planned give-back as one, even before it counts", () => {
		const later = out("2026-12-10", 1_000, "holiday", "Later return", {
			status: "planned",
			fundReturn: true,
		});
		const view2 = charges(ledgerOf({ entries: [later], envelopes: [fund] }), "holiday");
		expect(view2.notCounted.map((l) => l.kindWord)).toEqual(["Given back"]);
	});

	it("says what an empty fund has", () => {
		const bare = charges(ledgerOf({ envelopes: [fund] }), "holiday");
		expect(bare.emptyText).toBe("Nothing has been paid out of or back into this fund yet.");
		expect(bare.figures).toEqual([
			{ label: "Started with", text: "$300.00" },
			{ label: "Spent", text: "$0.00" },
			{ label: "Given back", text: "$0.00" },
			{ label: "Paid back", text: "$0.00" },
			{ label: "Owed to checking", text: "$0.00" },
		]);
	});

	it("says checking is ahead when more was paid back than came out", () => {
		const ahead = charges(
			ledgerOf({
				entries: [
					out("2026-11-20", 8_000, "holiday", "Presents"),
					entry("2026-11-21", 9_000, {
						note: "Back from savings",
						parts: [{ envelopeId: "holiday", cents: 9_000 }],
					}),
				],
				envelopes: [fund],
			}),
			"holiday",
		);
		expect(ahead.figures.slice(-1)).toEqual([{ label: "Checking is ahead by", text: "$10.00", flow: "in" }]);
	});

	it("is over when more went out than the fund started with", () => {
		const view2 = charges(
			ledgerOf({ entries: [out("2026-11-20", 38_000, "holiday", "Presents")], envelopes: [fund] }),
			"holiday",
		);
		expect(view2.over).toBe(true);
		expect(view2.leftText).toBe("$80.00 over");
	});
});

describe("a fund's corrections in its history (MR-138)", () => {
	// The worked example: $1,000.00 in savings, $300.00 tagged out, $150.00 tagged in, and Left corrected from $700.00 to $650.00.
	const base = custom("keepsake", {
		name: "Keepsake fund",
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-11-01"), end: d("2026-12-31"), cents: 100_000 },
	});
	const entries = [
		out("2026-11-10", 30_000, "keepsake", "Trip deposit", { status: "posted" }),
		entry("2026-11-12", 15_000, {
			note: "Back from savings",
			parts: [{ envelopeId: "keepsake", cents: 15_000 }],
			status: "posted",
		}),
	];
	const corrected = (corrections: Envelope["corrections"]): Envelope => ({
		...base,
		...(corrections === undefined ? {} : { corrections }),
	});
	const fix = { id: "fcor-1", date: d("2026-11-20"), cents: 5_000, note: "Mis-typed a move", by: "gomez" };

	it("shows the correction as its own line and figure; Left and Owed follow, and the old lines are the same", () => {
		const view = charges(ledgerOf({ entries, envelopes: [corrected([fix])] }), "keepsake");
		expect(view.leftText).toBe("$650.00 left");
		expect(view.figures).toEqual([
			{ label: "Started with", text: "$1,000.00" },
			{ label: "Spent", text: `${MINUS}$300.00`, flow: "out" },
			{ label: "Given back", text: "$0.00" },
			{ label: "Corrected", text: `${MINUS}$50.00`, flow: "out" },
			{ label: "Paid back", text: "$150.00", flow: "in" },
			{ label: "Owed to checking", text: `${MINUS}$200.00`, flow: "out" },
		]);
		expect(view.lines.map((l) => [l.name, l.kindWord, l.amountText, l.counted])).toEqual([
			["Correction: Mis-typed a move", "Correction", `${MINUS}$50.00`, true],
			["Back from savings", "Paid back", "$150.00", true],
			["Trip deposit", "Spent", `${MINUS}$300.00`, true],
		]);
		const line = view.lines.find((l) => l.kind === "corrected");
		expect(line).toMatchObject({
			id: "fcor-1",
			correctionId: "fcor-1",
			direction: "out",
			directionWords: "Money out",
			dayText: "Fri Nov 20",
			withheld: false,
			notes: [],
		});
		// The lines it sits among are exactly what they are without it.
		const without = charges(ledgerOf({ entries, envelopes: [base] }), "keepsake");
		expect(view.lines.filter((l) => l.kind !== "corrected")).toEqual(without.lines);
		expect(without.leftText).toBe("$700.00 left");
		expect(without.figures.map((f) => f.label)).not.toContain("Corrected");
	});

	it("a correction that puts money back reads as money in, and corrections add up", () => {
		const back = { id: "fcor-2", date: d("2026-11-25"), cents: -2_000, note: "", by: "gomez" };
		const view = charges(ledgerOf({ entries, envelopes: [corrected([fix, back])] }), "keepsake");
		expect(view.leftText).toBe("$670.00 left");
		expect(view.figures.find((f) => f.label === "Corrected")).toEqual({
			label: "Corrected",
			text: `${MINUS}$30.00`,
			flow: "out",
		});
		const line = view.lines.find((l) => l.id === "fcor-2");
		expect(line).toMatchObject({ name: "Correction", direction: "in", amountText: "$20.00" });
	});

	it("corrections that cancel leave a Corrected figure of zero with no colour", () => {
		const there = { id: "fcor-3", date: d("2026-11-20"), cents: 1_000, note: "", by: "gomez" };
		const gone = { id: "fcor-4", date: d("2026-11-21"), cents: -1_000, note: "", by: "gomez" };
		const view = charges(ledgerOf({ entries, envelopes: [corrected([there, gone])] }), "keepsake");
		expect(view.figures.find((f) => f.label === "Corrected")).toEqual({ label: "Corrected", text: "$0.00" });
		expect(view.leftText).toBe("$700.00 left");
	});

	it("leaves out a correction dated before the fund's first day or after today", () => {
		const early = { ...fix, id: "fcor-5", date: d("2026-10-31") };
		const late = { ...fix, id: "fcor-6", date: d("2026-12-04") };
		const view = charges(ledgerOf({ entries, envelopes: [corrected([early, late])] }), "keepsake");
		expect(view.lines.some((l) => l.kind === "corrected")).toBe(false);
		expect(view.leftText).toBe("$700.00 left");
	});

	it("counts a correction dated today and one dated on the fund's first day", () => {
		const onToday = { ...fix, id: "fcor-7", date: today };
		const onFirstDay = { ...fix, id: "fcor-8", date: d("2026-11-01"), cents: 1_000 };
		const view = charges(ledgerOf({ entries, envelopes: [corrected([onToday, onFirstDay])] }), "keepsake");
		expect(view.lines.filter((l) => l.kind === "corrected").map((l) => l.id)).toEqual(["fcor-7", "fcor-8"]);
		expect(view.leftText).toBe("$640.00 left");
	});

	it("a corrected fund with nothing else is not empty", () => {
		const view = charges(ledgerOf({ envelopes: [corrected([fix])] }), "keepsake");
		expect(view.lines.map((l) => l.kind)).toEqual(["corrected"]);
		expect(view.figures.at(-1)).toEqual({ label: "Owed to checking", text: `${MINUS}$50.00`, flow: "out" });
	});

	it("shows another person's private fund as totals only: no correction line, no note", () => {
		const secret = corrected([fix]);
		const view = charges(
			ledgerOf({ entries, envelopes: [{ ...secret, private: true, createdBy: "morticia" }] }),
			"keepsake",
		);
		expect(view.lines).toEqual([]);
		expect(view.linesHidden).toBe(true);
	});

	it("a budget envelope never shows a correction", () => {
		const budget = custom("trip", { corrections: [fix] });
		expect(charges(ledgerOf({ envelopes: [budget] }), "trip").lines).toEqual([]);
	});
});

describe("not found", () => {
	it("is not found for an id that isn't an envelope", () => {
		expect(envelopeCharges(ledgerOf({ envelopes: [groceries] }), now, "nope")).toEqual({ kind: "not-found" });
	});

	it("is not found for an archived envelope (closed in an earlier week)", () => {
		const archived = custom("old", { closedOn: d("2026-11-10") });
		expect(envelopeCharges(ledgerOf({ envelopes: [archived] }), now, "old")).toEqual({ kind: "not-found" });
	});

	it("an envelope closed this week can still be looked at", () => {
		const closed = custom("recent", { closedOn: d("2026-12-01") });
		expect(envelopeCharges(ledgerOf({ envelopes: [closed] }), now, "recent").kind).toBe("ready");
	});

	it("has friendly words", () => {
		expect(ENVELOPE_NOT_FOUND_WORDS).toBe(
			"That envelope isn't here. It may have been closed and archived, or the link may be old.",
		);
	});
});
