import { describe, expect, it } from "vitest";
import {
	EMPTY_DAY_WORDS,
	ledgerBalance,
	ledgerDangerJump,
	ledgerView,
	PRIVATE_DESCRIPTION,
	redactLedgerFor,
	shortDay,
	type ForecastRecurring,
	type LedgerSnapshot,
	type LedgerView,
} from "../src/index.ts";
import { base, d, entry, ledgerOf, lockedEntry, now, today, weekly } from "./ledger-fixture.ts";

const saturday = new Date("2026-12-05T15:00:00Z");
const col = (v: LedgerView, key: string) => {
	const found = v.columns.find((c) => c.key === key);
	if (!found) throw new Error(`no column ${key}`);
	return found;
};
const payday: ForecastRecurring = {
	id: "dividends",
	name: "Gomez's dividends",
	amountCents: 310_000,
	schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
	paycheck: "paycheck",
};

describe("the header", () => {
	const v = ledgerView(ledgerOf(), now);

	it("says Checking today with the forecast's end of day, in words and an icon", () => {
		expect(v.today).toBe("2026-12-03");
		expect(v.viewer).toEqual({ id: "gomez", name: "Gomez", isAdmin: true });
		expect(v.header.label).toBe("Checking today");
		expect(v.header.checking).toEqual({
			cents: 100_000,
			text: "$1,000.00",
			tone: "ok",
			words: "Above the cushion",
			icon: "check",
		});
		expect(v.header.statusText).toBe("Above the cushion");
	});

	it("names the lowest day ahead, the Updated line and the payday line", () => {
		expect(v.header.lowest).toEqual({
			date: "2026-12-03",
			cents: 100_000,
			text: "Lowest day ahead: $1,000.00 on Thu Dec 3",
			parts: ["Lowest day ahead: ", { cents: 100_000 }, " on Thu Dec 3"],
		});
		expect(v.header.updatedText).toBe("Updated today, 5:00 AM");
		expect(v.header.paydayLine).toBe("Next payday: not set up yet");
	});

	it("says so when the bank has never been read, and shows Partner's stale banner", () => {
		const never = ledgerView({ ...ledgerOf(), freshness: { mode: "live", needsReauth: false } }, now);
		expect(never.header.updatedText).toBe("Not updated yet");
		expect(never.banner).toEqual({ text: "Numbers may be out of date." });
		expect(v.banner).toBeUndefined();
		// The member is told whom to ask.
		const member = ledgerView({ ...ledgerOf({ viewerId: "morticia" }), freshness: { trouble: true } }, now);
		expect(member.banner).toEqual({ text: "Numbers may be out of date — ask Gomez." });
	});

	it("takes the lowest day from the forecast, the earliest on a tie", () => {
		const s = ledgerOf({ entries: [entry("2026-12-09", -20_000, { status: "planned" })] });
		expect(ledgerView(s, now).header.lowest).toMatchObject({ date: "2026-12-09", cents: 80_000 });
	});

	it("words a balance under the cushion with the cushion beside it", () => {
		const s = ledgerOf({ openingCents: 20_000 });
		const h = ledgerView(s, now).header;
		expect(h.checking).toMatchObject({ tone: "under", words: "Under the cushion", icon: "alert" });
		expect(h.statusText).toBe("Under the cushion (cushion $500.00)");
	});
});

describe("a balance's tone", () => {
	it("is ok at or above the cushion, under below it, below zero below zero", () => {
		expect(ledgerBalance(50_001, 50_000)).toMatchObject({
			tone: "ok",
			words: "Above the cushion",
			icon: "check",
		});
		expect(ledgerBalance(49_999, 50_000)).toMatchObject({
			tone: "under",
			words: "Under the cushion",
			icon: "alert",
		});
		expect(ledgerBalance(1, 50_000).tone).toBe("under");
		expect(ledgerBalance(0, 50_000)).toMatchObject({ tone: "under", words: "Under the cushion" });
		expect(ledgerBalance(-1, 50_000)).toMatchObject({
			tone: "below",
			words: "Below zero",
			text: "−$0.01",
			icon: "alert",
		});
	});

	it("exactly the cushion is not under it", () => {
		expect(ledgerBalance(50_000, 50_000)).toMatchObject({
			tone: "ok",
			words: "At the cushion",
			icon: "check",
			text: "$500.00",
		});
	});
});

describe("the day columns", () => {
	const v = ledgerView(ledgerOf(), now);

	it("show five days with today in the middle", () => {
		expect(v.columns.map((c) => c.key)).toEqual([
			"2026-12-01",
			"2026-12-02",
			"2026-12-03",
			"2026-12-04",
			"2026-12-05",
		]);
		expect(v.focusKey).toBe("2026-12-03");
		expect(v.focusAt).toBe(2);
		expect(v.columns.map((c) => c.isToday)).toEqual([false, false, true, false, false]);
		expect(v.columns.map((c) => c.tags.map((t) => t.text))).toEqual([[], [], ["Today"], [], []]);
	});

	it("head each day with its weekday and date", () => {
		const c = col(v, "2026-12-03");
		expect(c.heading).toBe("Thu Dec 3");
		expect(c.weekdayText).toBe("Thu");
		expect(c.dateText).toBe("Dec 3");
		expect(shortDay(d("2026-12-03"))).toBe("Thu Dec 3");
	});

	it("say what a weekend that is over, folded into Monday, holds", () => {
		const c = col(ledgerView(ledgerOf(), now, d("2026-11-30")), "2026-11-30");
		expect(c.dates).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
		expect(c.foldNote).toBe("Includes Sat Nov 28 and Sun Nov 29. The bank posts these on Mon.");
		expect(col(v, "2026-12-04").foldNote).toBeUndefined();
	});

	it("keep a weekend still ahead as a column for each day, with no fold note", () => {
		const ahead = ledgerView(ledgerOf(), now, d("2026-12-06"));
		expect(ahead.columns.map((c) => c.key)).toEqual([
			"2026-12-04",
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
			"2026-12-08",
		]);
		for (const key of ["2026-12-05", "2026-12-06", "2026-12-07"]) {
			expect(col(ahead, key).dates).toEqual([key]);
			expect(col(ahead, key).foldNote).toBeUndefined();
			expect(col(ahead, key).tags).toEqual([]);
		}
		expect(col(ahead, "2026-12-05").heading).toBe("Sat Dec 5");
	});

	it("fold Thanksgiving's Thursday into Friday, with its name and no weekend tag", () => {
		const f = ledgerView(ledgerOf(), now, d("2026-11-27"));
		expect(f.columns.map((c) => c.key)).toEqual([
			"2026-11-24",
			"2026-11-25",
			"2026-11-27",
			"2026-11-30",
			"2026-12-01",
		]);
		const friday = col(f, "2026-11-27");
		expect(friday.dates).toEqual(["2026-11-26", "2026-11-27"]);
		expect(friday.tags).toEqual([{ kind: "holiday", text: "Thanksgiving Day" }]);
		expect(friday.foldNote).toBe("Includes Thu Nov 26. The bank posts it on Fri.");
		expect(col(f, "2026-11-30").tags).toEqual([{ kind: "weekend", text: "Weekend folded in" }]);
	});

	it("name a Friday holiday and its weekend together", () => {
		// Read on Tue Dec 29, the holiday weekend is over.
		const c = col(ledgerView(ledgerOf(), new Date("2026-12-29T15:00:00Z"), d("2026-12-28")), "2026-12-28");
		expect(c.tags.map((t) => t.text)).toEqual(["Weekend folded in", "Christmas Day"]);
		expect(c.foldNote).toBe("Includes Fri Dec 25, Sat Dec 26 and Sun Dec 27. The bank posts these on Mon.");
	});

	it("say Nothing on this day for an empty day", () => {
		expect(col(v, "2026-12-02").emptyText).toBe(EMPTY_DAY_WORDS);
		expect(EMPTY_DAY_WORDS).toBe("Nothing on this day.");
		const busy = ledgerView(ledgerOf({ entries: [entry("2026-12-02", -100)] }), now);
		expect(col(busy, "2026-12-02").emptyText).toBe("");
	});

	it("mark a payday from the forecast, a recurring paycheck, or a paycheck entry", () => {
		const forecast = ledgerView(ledgerOf({ recurring: [payday] }), now);
		expect(col(forecast, "2026-12-04").tags.map((t) => t.text)).toEqual(["Payday"]);
		expect(col(forecast, "2026-12-02").tags).toEqual([]);
		// A paycheck from before today: its entry stands for the item.
		const past = entry("2026-11-20", 310_000, {
			status: "posted",
			recurring: { itemId: "dividends", scheduled: d("2026-11-20") },
		});
		const history = ledgerView(ledgerOf({ entries: [past], recurring: [payday] }), now, d("2026-11-20"));
		expect(col(history, "2026-11-20").tags.map((t) => t.text)).toEqual(["Payday"]);
		// Money going out on a recurring paycheck's day isn't a payday.
		const out = entry("2026-11-19", -1_000, {
			status: "posted",
			recurring: { itemId: "dividends", scheduled: d("2026-11-19") },
		});
		const none = ledgerView(ledgerOf({ entries: [out], recurring: [payday] }), now, d("2026-11-19"));
		expect(col(none, "2026-11-19").tags).toEqual([]);
	});
});

describe("today on a weekend", () => {
	const v = ledgerView(ledgerOf(), saturday);

	it("shows Saturday's own column, tagged Today, with Sunday and Monday as columns of their own", () => {
		expect(v.today).toBe("2026-12-05");
		expect(v.focusKey).toBe("2026-12-05");
		expect(v.columns.map((c) => c.key)).toEqual([
			"2026-12-03",
			"2026-12-04",
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
		]);
		const c = col(v, "2026-12-05");
		expect(c.isToday).toBe(true);
		expect(c.dates).toEqual(["2026-12-05"]);
		expect(c.tags.map((t) => t.text)).toEqual(["Today"]);
		expect(c.foldNote).toBeUndefined();
		expect(col(v, "2026-12-06").dates).toEqual(["2026-12-06"]);
	});

	it("keeps the weekend's days apart on Monday while a line on them hasn't posted, and folds them once it has", () => {
		const monday = new Date("2026-12-07T15:00:00Z");
		const openLine = ledgerOf({ entries: [entry("2026-12-06", -1_000, { status: "pending" })] });
		const apart = ledgerView(openLine, monday);
		expect(apart.columns.map((c) => c.key)).toEqual([
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
			"2026-12-08",
			"2026-12-09",
		]);
		expect(col(apart, "2026-12-07").dates).toEqual(["2026-12-07"]);
		expect(col(apart, "2026-12-06").entries).toHaveLength(1);
		expect(col(apart, "2026-12-07").tags.map((t) => t.text)).toEqual(["Today"]);
		const done = ledgerOf({ entries: [entry("2026-12-06", -1_000, { status: "posted" })] });
		expect(col(ledgerView(done, monday), "2026-12-07").dates).toEqual([
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
		]);
	});

	it("folds the weekend into Monday once Monday has come and its lines have posted", () => {
		const monday = ledgerView(ledgerOf(), new Date("2026-12-07T15:00:00Z"));
		expect(monday.focusKey).toBe("2026-12-07");
		const c = col(monday, "2026-12-07");
		expect(c.dates).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
		expect(c.tags.map((t) => t.text)).toEqual(["Today", "Weekend folded in"]);
		expect(c.foldNote).toBe("Includes Sat Dec 5 and Sun Dec 6. The bank posts these on Mon.");
	});

	it("keeps the header on today's own balance", () => {
		expect(v.header.lowest.date).toBe("2026-12-05");
		expect(v.header.checking.cents).toBe(100_000);
	});

	it("gives the day's own end-of-day balance to a weekend day", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-05", -1_000, { status: "planned" }),
				entry("2026-12-06", -2_500, { status: "planned" }),
			],
		});
		const view = ledgerView(s, saturday);
		expect(col(view, "2026-12-05").end).toMatchObject({ cents: 99_000 });
		expect(col(view, "2026-12-06").end).toMatchObject({ cents: 96_500 });
	});
});

describe("balances and totals", () => {
	it("work the days before today back from the bank's balance", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-01", -10_000, { status: "posted" }),
				entry("2026-12-02", -5_000, { status: "posted" }),
				entry("2026-12-02", -2_000, { status: "charged" }),
			],
		});
		const v = ledgerView(s, now);
		// Dec 2's posted $50 is in the bank's $1,000 already; the charged $20 isn't, so it comes off.
		expect(col(v, "2026-12-02").end?.text).toBe("$980.00");
		expect(col(v, "2026-12-01").end?.text).toBe("$1,050.00");
		// The unposted charge counts today, so today ends at the same $980.00.
		expect(col(v, "2026-12-03").end?.text).toBe("$980.00");
		expect(v.header.checking.text).toBe("$980.00");
	});

	it("show In and Out only, never what the envelopes hold back", () => {
		const s = ledgerOf({
			envelopes: [weekly("groceries", "Groceries", 20_000)],
			entries: [
				entry("2026-12-04", 5_000, { status: "planned" }),
				entry("2026-12-04", -1_250, { status: "planned" }),
				entry("2026-12-04", -750, { status: "planned" }),
			],
		});
		const c = col(ledgerView(s, now), "2026-12-04");
		expect(c.totals).toEqual({ inCents: 5_000, inText: "$50.00", outCents: 2_000, outText: "−$20.00" });
		expect(Object.keys(c.totals)).not.toContain("open");
		// The Open money is in the balance (the week's $200 hold) but not in the totals.
		expect(c.end?.cents).toBe(100_000 - 20_000 + 5_000 - 2_000);
	});

	it("say what the envelopes hold back on the day, so the day's arithmetic adds up", () => {
		// The week's $200 hold lands on Fri Dec 4. Start of day $1,000.00 (Dec 3 ends there), out $20.00, held $200.00.
		const s = ledgerOf({
			envelopes: [weekly("groceries", "Groceries", 20_000)],
			entries: [entry("2026-12-04", -2_000, { status: "planned" })],
		});
		const v = ledgerView(s, now);
		const c = col(v, "2026-12-04");
		expect(c.heldCents).toBe(20_000);
		expect(col(v, "2026-12-03").end?.cents).toBe(100_000);
		expect(c.end?.cents).toBe(100_000 - c.totals.outCents - c.heldCents);
		// A day with no hold says nothing: no row for the screen to draw.
		expect(col(v, "2026-12-03").heldCents).toBe(0);
	});

	it("add up a folded column's days, and give it the last day's balance", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-11-28", -1_000, { status: "posted" }),
				entry("2026-11-30", -2_500, { status: "posted" }),
			],
		});
		const c = col(ledgerView(s, now, d("2026-11-30")), "2026-11-30");
		expect(c.totals.outText).toBe("−$35.00");
		expect(c.end?.text).toBe("$1,000.00");
	});

	it("give a day past the forecast its entries and no balance", () => {
		const s = ledgerOf({ entries: [entry("2027-03-15", -1_000, { status: "planned" })] });
		const v = ledgerView(s, now, d("2027-03-15"));
		const c = col(v, "2027-03-15");
		expect(c.end).toBeUndefined();
		expect(c.endWords).toBe("Not forecast that far ahead yet.");
		expect(c.announcement).toBe("Mon Mar 15. Not forecast that far ahead yet.");
		expect(c.entries).toHaveLength(1);
		expect(c.locked).toBe(false);
		expect(c.bar).toBe("ok");
	});

	it("word an end of day for the live region", () => {
		const c = col(ledgerView(ledgerOf(), now), "2026-12-03");
		expect(c.endWords).toBe("End of day $1,000.00. Above the cushion.");
		expect(c.announcement).toBe("Thu Dec 3. End of day $1,000.00. Above the cushion.");
	});

	it("bar a day under the cushion amber and one below zero red", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-04", -60_000, { status: "planned" }),
				entry("2026-12-07", -50_000, { status: "planned" }),
				entry("2026-12-08", 120_000, { status: "planned" }),
			],
		});
		const v = ledgerView(s, now, d("2026-12-05"));
		expect(col(v, "2026-12-03").bar).toBe("ok");
		expect(col(v, "2026-12-04").bar).toBe("under");
		expect(col(v, "2026-12-07").bar).toBe("below");
		expect(col(v, "2026-12-07").end).toMatchObject({ cents: -10_000, text: "−$100.00", tone: "below" });
	});

	it("bar a column for a folded day that dips lower than its end of day, and say so", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-11-28", -60_000, { status: "posted" }),
				entry("2026-11-30", 60_000, { status: "posted" }),
			],
		});
		const c = col(ledgerView(s, now, d("2026-11-30")), "2026-11-30");
		expect(c.end).toMatchObject({ cents: 100_000, tone: "ok" });
		expect(c.bar).toBe("under");
		expect(c.dipNote).toBe("Sat Nov 28 dips to $400.00 (under the cushion).");
		expect(col(ledgerView(ledgerOf(), now, d("2026-11-30")), "2026-11-30").dipNote).toBeUndefined();
	});
});

describe("entries and their marks", () => {
	const mk = (
		over: Parameters<typeof entry>[2],
		facts: Partial<{
			source: "typed" | "bank";
			confirmed: boolean;
			previousAmountCents: number;
			ownerId: string;
			createdBy: string;
			privateBy: string;
		}> = {},
		amount = -5_830,
	) => {
		const e = entry("2026-12-03", amount, over);
		return { e, f: { entryId: e.id, source: "typed" as const, confirmed: false, ...facts } };
	};
	const viewOf = (
		items: ReturnType<typeof mk>[],
		opts: { viewerId?: string; envelopes?: ReturnType<typeof weekly>[] } = {},
	) =>
		col(
			ledgerView(
				ledgerOf({
					entries: items.map((i) => i.e),
					facts: items.map((i) => i.f),
					...(opts.viewerId === undefined ? {} : { viewerId: opts.viewerId }),
					...(opts.envelopes === undefined ? {} : { envelopes: opts.envelopes }),
				}),
				now,
			),
			"2026-12-03",
		);

	it("a bank-confirmed Posted entry has the lock, the sign, the words and the tags", () => {
		const e = mk(
			{ status: "posted", note: "Raven Eats", parts: [{ envelopeId: "groceries", cents: 5_830 }] },
			{ source: "bank", confirmed: true, ownerId: "morticia", createdBy: "gomez" },
		);
		const [v] = viewOf([e], { envelopes: [weekly("groceries", "Groceries", 20_000)] }).entries;
		expect(v).toMatchObject({
			id: e.e.id,
			virtual: false,
			name: "Raven Eats",
			withheld: false,
			direction: "out",
			directionWords: "Money out",
			amountCents: -5_830,
			amountText: "−$58.30",
			status: "posted",
			statusWord: "Posted",
			lock: true,
			clock: false,
			markWords: "Locked.",
			awaitingBank: false,
			fromBank: true,
			recurring: false,
			private: false,
			envelope: "Groceries",
			owner: { id: "morticia", name: "Morticia" },
			madeBy: { id: "gomez", name: "Gomez" },
			needsNote: false,
		});
		expect(v?.amountChanged).toBeUndefined();
		expect(v?.foldedTag).toBeUndefined();
	});

	it("a Pending entry has the clock, and no lock", () => {
		const [v] = viewOf([mk({ status: "pending" }, { source: "bank" })]).entries;
		expect(v).toMatchObject({
			clock: true,
			lock: false,
			markWords: "Pending.",
			statusWord: "Pending",
			fromBank: true,
		});
	});

	it("a Posted entry set by hand is Awaiting the bank, with no lock", () => {
		const [v] = viewOf([mk({ status: "posted" })]).entries;
		expect(v).toMatchObject({ awaitingBank: true, lock: false, fromBank: false });
		expect(v?.markWords).toBeUndefined();
	});

	it("a Posted entry confirmed by the bank is locked even when typed by hand", () => {
		const [v] = viewOf([mk({ status: "posted" }, { confirmed: true })]).entries;
		expect(v).toMatchObject({ lock: true, awaitingBank: false });
	});

	it("a confirmed entry that isn't Posted is not locked, and not Awaiting the bank", () => {
		const [v] = viewOf([mk({ status: "charged" }, { confirmed: true })]).entries;
		expect(v).toMatchObject({ lock: false, awaitingBank: false, clock: false });
		expect(v?.markWords).toBeUndefined();
	});

	it("Planned and Charged entries have neither lock nor clock", () => {
		const items = viewOf([mk({ status: "planned" }), mk({ status: "charged" })]).entries;
		expect(items.map((i) => [i.statusWord, i.lock, i.clock, i.awaitingBank])).toEqual([
			["Planned", false, false, false],
			["Charged", false, false, false],
		]);
	});

	it("money in has a plus and the words Money in; a recurring entry says so", () => {
		const e = mk(
			{
				status: "planned",
				note: "Gomez's dividends",
				recurring: { itemId: "dividends", scheduled: d("2026-12-03") },
			},
			{},
			310_000,
		);
		const [v] = viewOf([e]).entries;
		expect(v).toMatchObject({
			direction: "in",
			directionWords: "Money in",
			amountText: "$3,100.00",
			recurring: true,
		});
	});

	it("an amount the bank changed shows the old one", () => {
		const e = mk(
			{ status: "posted" },
			{ source: "bank", confirmed: true, previousAmountCents: -6_200 },
			-6_490,
		);
		const [v] = viewOf([e]).entries;
		expect(v?.amountChanged).toEqual({
			previousCents: -6_200,
			text: "Amount changed to the bank's. Was −$62.00.",
		});
	});

	describe("the day the bank posted it", () => {
		// A line left on Fri Nov 27 that the bank posted on Wed Dec 2.
		const bought = lockedEntry("2026-11-27", -11_240, "Grocer");
		const withPosted = (postedOn: string | undefined, date = "2026-11-27", key = date) => {
			const row = lockedEntry(date, -11_240, "Grocer");
			const s = ledgerOf({
				entries: [row.entry],
				facts: [{ ...row.facts, ...(postedOn === undefined ? {} : { postedOn: d(postedOn) }) }],
			});
			const [v] = col(ledgerView(s, now, d("2026-11-27")), key).entries;
			return v;
		};

		it("says 'Posted Wed Dec 2' in words when that is not the day it sits on", () => {
			expect(bought.entry.date).toBe("2026-11-27");
			expect(withPosted("2026-12-02")?.postedNote).toBe("Posted Wed Dec 2");
		});

		it("says nothing when it is the same day, or when there is no posted day", () => {
			expect(withPosted("2026-11-27")?.postedNote).toBeUndefined();
			expect(withPosted(undefined)?.postedNote).toBeUndefined();
		});

		it("says nothing for a typed entry, even one that carries a posted day", () => {
			const typed = entry("2026-12-03", -500, { status: "charged" });
			const [v] = col(
				ledgerView(
					ledgerOf({
						entries: [typed],
						facts: [{ entryId: typed.id, source: "typed", confirmed: false, postedOn: d("2026-12-08") }],
					}),
					now,
				),
				"2026-12-03",
			).entries;
			expect(v?.postedNote).toBeUndefined();
		});

		it("says nothing when the bank posted it on the day of the column it is folded into", () => {
			// Sun Nov 29 folds into Mon Nov 30; the bank posted it that Monday: the column header already says so.
			const sun = withPosted("2026-11-30", "2026-11-29", "2026-11-30");
			expect(sun).toMatchObject({ foldedTag: "Sun" });
			expect(sun?.postedNote).toBeUndefined();
			// Posted the Tuesday instead: that is news.
			expect(withPosted("2026-12-01", "2026-11-29", "2026-11-30")?.postedNote).toBe("Posted Tue Dec 1");
		});

		it("a posted day before the day it sits on is still said (no guard)", () => {
			expect(withPosted("2026-11-25")?.postedNote).toBe("Posted Wed Nov 25");
		});

		it("is kept on another person's Private entry (a date only), whose description stays withheld", () => {
			const row = lockedEntry("2026-11-27", -11_240, "Grocer");
			const s = redactLedgerFor(
				ledgerOf({
					entries: [row.entry],
					facts: [{ ...row.facts, privateBy: "morticia", postedOn: d("2026-12-02") }],
				}),
				"gomez",
			);
			const [v] = col(ledgerView(s, now, d("2026-11-27")), "2026-11-27").entries;
			expect(v).toMatchObject({ withheld: true, name: PRIVATE_DESCRIPTION, postedNote: "Posted Wed Dec 2" });
		});

		it("carries no kind on another person's Private entry, though the same line shows one to the person it is private to (MR-113, MR-195)", () => {
			const row = lockedEntry("2026-11-27", 11_240, "Refund");
			const facts = [{ ...row.facts, privateBy: "morticia", movement: true }];
			const s = ledgerOf({ entries: [row.entry], facts });
			const asOwner = col(
				ledgerView({ ...s, viewerId: "morticia" }, now, d("2026-11-27")),
				"2026-11-27",
			).entries;
			expect(asOwner.at(0)).toMatchObject({ withheld: false, kind: { id: "transfer", label: "Transfer" } });
			const asOther = col(
				ledgerView(redactLedgerFor(s, "gomez"), now, d("2026-11-27")),
				"2026-11-27",
			).entries;
			expect(asOther.at(0)).toMatchObject({ withheld: true });
			expect(asOther.at(0)).not.toHaveProperty("kind");
			// Money in alone would read Income, and that is withheld too.
			const income = ledgerOf({ entries: [row.entry], facts: [{ ...row.facts, privateBy: "morticia" }] });
			const seen = col(ledgerView(redactLedgerFor(income, "gomez"), now, d("2026-11-27")), "2026-11-27");
			expect(seen.entries.at(0)).not.toHaveProperty("kind");
		});

		it("says Money in for a hand-typed line of money in, Transfer for a movement, and no kind for money out with nothing behind it (MR-195)", () => {
			const refund = lockedEntry("2026-11-27", 11_240, "Refund");
			const moved = lockedEntry("2026-11-27", -2_000, "To savings");
			const spent = lockedEntry("2026-11-27", -3_000, "Hearse polish");
			const s = ledgerOf({
				entries: [refund.entry, moved.entry, spent.entry],
				facts: [refund.facts, { ...moved.facts, movement: true }, spent.facts],
			});
			const seen = col(ledgerView(s, now, d("2026-11-27")), "2026-11-27").entries;
			const kindOf = (name: string) => seen.find((e) => e.name === name)?.kind?.label;
			expect(kindOf("Refund")).toBe("Money in");
			expect(kindOf("To savings")).toBe("Transfer");
			expect(kindOf("Hearse polish")).toBeUndefined();
		});

		it("changes no balance and no lock", () => {
			const row = lockedEntry("2026-11-27", -11_240, "Grocer");
			const plain = ledgerOf({ entries: [row.entry], facts: [row.facts] });
			const posted = ledgerOf({
				entries: [row.entry],
				facts: [{ ...row.facts, postedOn: d("2026-12-02") }],
			});
			const a = ledgerView(plain, now, d("2026-11-27"));
			const b = ledgerView(posted, now, d("2026-11-27"));
			expect(b.columns.map((c) => [c.key, c.locked, c.end?.cents, c.endWords])).toEqual(
				a.columns.map((c) => [c.key, c.locked, c.end?.cents, c.endWords]),
			);
		});
	});

	it("a bare Venmo needs a note; one with words does not", () => {
		const items = viewOf([mk({ note: "Venmo" }), mk({ note: "Venmo - swim lessons" })]).entries;
		expect(items.map((i) => i.needsNote)).toEqual([true, false]);
	});

	it("an entry on a folded day carries the day's name", () => {
		const e = entry("2026-11-28", -100, { status: "posted" });
		const [v] = col(ledgerView(ledgerOf({ entries: [e] }), now, d("2026-11-30")), "2026-11-30").entries;
		expect(v?.foldedTag).toBe("Sat");
		const onKey = entry("2026-11-30", -100, { status: "posted" });
		expect(
			col(ledgerView(ledgerOf({ entries: [onKey] }), now, d("2026-11-30")), "2026-11-30").entries.at(0)
				?.foldedTag,
		).toBeUndefined();
		// A weekend that is still ahead has no folded days: its own columns hold its entries with no tag.
		const ahead = entry("2026-12-05", -100, { status: "planned" });
		expect(
			col(ledgerView(ledgerOf({ entries: [ahead] }), now, d("2026-12-05")), "2026-12-05").entries.at(0)
				?.foldedTag,
		).toBeUndefined();
	});

	it("hides the owner tag for the household and for nobody known", () => {
		const items = viewOf([mk({}, { ownerId: "household" }), mk({}), mk({}, { ownerId: "stranger" })]).entries;
		expect(items.map((i) => i.owner)).toEqual([undefined, undefined, undefined]);
	});

	it("names who made it from the added facts when the entry's facts don't", () => {
		const e = entry("2026-12-03", -100);
		const s: LedgerSnapshot = {
			...ledgerOf({ entries: [e] }),
			added: [
				{
					entryId: e.id,
					addedBy: "morticia",
					addedAt: "2026-12-03T14:00:00Z",
					updatedAt: "2026-12-03T14:00:00Z",
					confirmed: false,
				},
			],
		};
		expect(col(ledgerView(s, now), "2026-12-03").entries.at(0)?.madeBy).toEqual({
			id: "morticia",
			name: "Morticia",
		});
	});

	it("lists money in first, then by day, then in the order given", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-11-30", -300, { note: "Mon out", status: "posted" }),
				entry("2026-11-28", -100, { note: "Sat out", status: "posted" }),
				entry("2026-11-28", 700, { note: "Sat in", status: "posted" }),
				entry("2026-11-30", -200, { note: "Mon out second", status: "posted" }),
			],
		});
		const c = col(ledgerView(s, now, d("2026-11-30")), "2026-11-30");
		expect(c.entries.map((e) => e.name)).toEqual(["Sat in", "Sat out", "Mon out", "Mon out second"]);
	});

	it("lists a recurring occurrence after the day's entries", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-04", -300, { note: "Fri out", status: "planned" }),
				entry("2026-12-04", 700, { note: "Fri in", status: "planned" }),
			],
			recurring: [
				{
					id: "allowance",
					name: "Pugsley's allowance",
					amountCents: -1_000,
					schedule: { unit: "week", every: 1, weekday: 5, start: d("2026-01-02"), shift: "none" },
				},
			],
		});
		const c = col(ledgerView(s, now), "2026-12-04");
		expect(c.entries.map((e) => e.name)).toEqual(["Fri in", "Fri out", "Pugsley's allowance"]);
	});

	it("shows a recurring occurrence no entry stands for as a Planned, uneditable row", () => {
		const s = ledgerOf({ recurring: [payday] });
		const c = col(ledgerView(s, now), "2026-12-04");
		expect(c.entries).toHaveLength(1);
		expect(c.entries.at(0)).toMatchObject({
			id: "recurring:dividends:2026-12-04",
			virtual: true,
			name: "Gomez's dividends",
			status: "planned",
			statusWord: "Planned",
			recurring: true,
			amountText: "$3,100.00",
			lock: false,
			private: false,
			needsNote: false,
		});
		expect(c.totals.inText).toBe("$3,100.00");
		// An entry that stands for the occurrence replaces it (the forecast counts it once).
		const stand = entry("2026-12-04", 310_000, {
			status: "planned",
			recurring: { itemId: "dividends", scheduled: d("2026-12-04") },
		});
		const both = col(ledgerView(ledgerOf({ recurring: [payday], entries: [stand] }), now), "2026-12-04");
		expect(both.entries.map((e) => e.virtual)).toEqual([false]);
	});

	it("shows the owner of a recurring item on its Planned row, and nobody for the household or none (MR-186)", () => {
		const row = (ownerId?: string) => {
			const s = ledgerOf({ recurring: [{ ...payday, ...(ownerId === undefined ? {} : { ownerId }) }] });
			return col(ledgerView(s, now), "2026-12-04").entries.at(0);
		};
		expect(row("morticia")?.owner).toEqual({ id: "morticia", name: "Morticia" });
		expect(row("household")?.owner).toBeUndefined();
		expect(row()?.owner).toBeUndefined();
		expect(row("someone-gone")?.owner).toBeUndefined();
	});

	it("shows another person's private envelope as Private, and joins several", () => {
		const items = viewOf(
			[
				mk({ parts: [{ envelopeId: "trains", cents: 5_830 }] }),
				mk({
					parts: [
						{ envelopeId: "groceries", cents: 3_000 },
						{ envelopeId: "shopping", cents: 2_830 },
					],
				}),
				mk({ parts: [{ envelopeId: "gone", cents: 5_830 }] }),
			],
			{
				envelopes: [
					weekly("groceries", "Groceries", 20_000),
					weekly("shopping", "Shopping", 10_000),
					weekly("trains", "Gomez's train set", 30_000, { private: true, createdBy: "morticia" }),
				],
			},
		).entries;
		expect(items.map((i) => i.envelope)).toEqual(["Private", "Groceries + Shopping", "Private"]);
		const mine = viewOf([mk({ parts: [{ envelopeId: "trains", cents: 5_830 }] })], {
			viewerId: "morticia",
			envelopes: [weekly("trains", "Gomez's train set", 30_000, { private: true, createdBy: "morticia" })],
		}).entries;
		expect(mine.at(0)?.envelope).toBe("Gomez's train set");
	});
});

describe("Private", () => {
	const gift = entry("2026-12-04", -4_800, { status: "planned", note: "Birthday present", parts: [] });
	const venmo = entry("2026-12-04", -1_800, { status: "planned", note: "Venmo" });
	const snapshot = (viewerId: string) =>
		ledgerOf({
			viewerId,
			entries: [gift, venmo],
			facts: [
				{
					entryId: gift.id,
					source: "typed",
					confirmed: false,
					privateBy: "morticia",
					createdBy: "morticia",
					ownerId: "morticia",
				},
				{ entryId: venmo.id, source: "bank", confirmed: false, privateBy: "morticia" },
			],
		});
	const rows = (s: LedgerSnapshot) => col(ledgerView(s, now), "2026-12-04").entries;

	it("the person who ticked it sees the description and the Private tag", () => {
		const [g, v] = rows(snapshot("morticia"));
		expect(g).toMatchObject({ name: "Birthday present", withheld: false, private: true });
		expect(v).toMatchObject({ name: "Venmo", withheld: false, needsNote: true });
	});

	it("the other person sees Private transaction, with the amount, day, status and who made it", () => {
		const [g, v] = rows(snapshot("gomez"));
		expect(g).toMatchObject({
			name: "Private transaction",
			withheld: true,
			private: true,
			amountText: "−$48.00",
			statusWord: "Planned",
			madeBy: { id: "morticia", name: "Morticia" },
			date: "2026-12-04",
		});
		// A needs-a-note that reads from a withheld description would give it away.
		expect(v).toMatchObject({ name: "Private transaction", needsNote: false });
	});

	it("never shows a withheld description, whatever the snapshot carries", () => {
		const out = JSON.stringify(ledgerView(snapshot("gomez"), now));
		expect(out).not.toContain("Birthday present");
		expect(out).not.toContain('"Venmo"');
	});

	it("hides it from the admin as well", () => {
		const s: LedgerSnapshot = { ...snapshot("gomez"), viewerId: "gomez" };
		expect(rows(s).at(0)?.name).toBe("Private transaction");
	});
});

describe("a day lock", () => {
	const lockedPair = [lockedEntry("2026-12-01", -8_740), lockedEntry("2026-12-01", -4_200)];
	const withDay = (rows: ReturnType<typeof lockedEntry>[], extra: Parameters<typeof ledgerOf>[0] = {}) =>
		ledgerView(
			ledgerOf({ entries: rows.map((r) => r.entry), facts: rows.map((r) => r.facts), ...extra }),
			now,
		);

	it("shows when every entry is Posted and confirmed", () => {
		const c = col(withDay(lockedPair), "2026-12-01");
		expect(c.locked).toBe(true);
		expect(c.tags).toEqual([{ kind: "locked", text: "Day posted and locked" }]);
		expect(c.add).toMatchObject({
			available: false,
			reason: "Tue Dec 1 is posted and locked, so nothing can be added to it.",
		});
	});

	it("does not show when one entry is not confirmed, or not Posted", () => {
		const hand = entry("2026-12-01", -100, { status: "posted" });
		const unconfirmed = withDay(lockedPair, { entries: [...lockedPair.map((r) => r.entry), hand] });
		expect(col(unconfirmed, "2026-12-01").locked).toBe(false);
		const pending = entry("2026-12-01", -100, { status: "pending" });
		const other = withDay(lockedPair, {
			entries: [...lockedPair.map((r) => r.entry), pending],
			facts: [...lockedPair.map((r) => r.facts), { entryId: pending.id, source: "bank", confirmed: true }],
		});
		expect(col(other, "2026-12-01").locked).toBe(false);
	});

	it("needs the record's balance to equal the bank's", () => {
		// A hand-set Posted entry after the day isn't the bank's own, so the record is higher than the bank by its amount (it comes off today's balance).
		const hand = entry("2026-12-02", -1_875, { status: "posted" });
		const apart = withDay(lockedPair, { entries: [...lockedPair.map((r) => r.entry), hand] });
		expect(col(apart, "2026-12-01").locked).toBe(false);
		// A Charged entry on an earlier day isn't in the bank's balance yet, so the record is lower than the bank by it.
		const charged = entry("2026-11-30", -2_000);
		const ahead = withDay(lockedPair, { entries: [...lockedPair.map((r) => r.entry), charged] });
		expect(col(ahead, "2026-12-01").locked).toBe(false);
		// The bank's own Posted lines after the day cancel out: the day still matches.
		const later = lockedEntry("2026-12-02", -1_875);
		const matched = withDay([...lockedPair, later]);
		expect(col(matched, "2026-12-01").locked).toBe(true);
		expect(col(matched, "2026-12-02").locked).toBe(true);
		// The bank's own line that reconcile hasn't confirmed, and a typed line reconcile confirmed, are both the bank's.
		const unconfirmedBank = entry("2026-12-02", -300, { status: "posted" });
		const confirmedTyped = entry("2026-12-02", -400, { status: "posted" });
		const both = withDay(lockedPair, {
			entries: [...lockedPair.map((r) => r.entry), unconfirmedBank, confirmedTyped],
			facts: [
				...lockedPair.map((r) => r.facts),
				{ entryId: unconfirmedBank.id, source: "bank", confirmed: false },
				{ entryId: confirmedTyped.id, source: "typed", confirmed: true },
			],
		});
		expect(col(both, "2026-12-01").locked).toBe(true);
	});

	it("an unlocked line is still the bank's amount: the days before it keep their lock, its own day opens", () => {
		// A typed line the bank matched, then unlocked by the admin (MR-140): not confirmed, but still in the bank's balance.
		const typed = entry("2026-12-02", -400, { status: "posted" });
		const unlockedTyped = withDay(lockedPair, {
			entries: [...lockedPair.map((r) => r.entry), typed],
			facts: [
				...lockedPair.map((r) => r.facts),
				{ entryId: typed.id, source: "typed", confirmed: false, unlocked: true },
			],
		});
		expect(col(unlockedTyped, "2026-12-01").locked).toBe(true);
		expect(col(unlockedTyped, "2026-12-02").locked).toBe(false);
		// Without the mark (a hand-set Posted line the bank never matched) the earlier day does not lock.
		const handSet = withDay(lockedPair, {
			entries: [...lockedPair.map((r) => r.entry), typed],
			facts: [...lockedPair.map((r) => r.facts), { entryId: typed.id, source: "typed", confirmed: false }],
		});
		expect(col(handSet, "2026-12-01").locked).toBe(false);
	});

	it("keeps a folded column open until its business day has arrived", () => {
		// Saturday Dec 5 is today: its column is keyed on Monday Dec 7, which hasn't happened.
		const sat = lockedEntry("2026-12-05", -1_000);
		const v = ledgerView(
			ledgerOf({ entries: [sat.entry], facts: [sat.facts] }),
			new Date("2026-12-05T15:00:00Z"),
		);
		expect(col(v, "2026-12-07").locked).toBe(false);
	});

	it("never locks a day after today, whatever is on it", () => {
		const tomorrow = lockedEntry("2026-12-04", -1_000);
		const c = col(withDay([tomorrow]), "2026-12-04");
		expect(c.locked).toBe(false);
		expect(c.add.available).toBe(true);
	});

	it("a day with no entries is never locked", () => {
		const c = col(ledgerView(ledgerOf(), now), "2026-12-02");
		expect(c.locked).toBe(false);
		expect(c.add.available).toBe(true);
	});

	it("is not locked while a recurring occurrence or an envelope hold is on it", () => {
		const today3 = lockedEntry("2026-12-03", -1_000);
		const recurring: ForecastRecurring = {
			id: "water",
			name: "Water",
			amountCents: -7_800,
			schedule: { unit: "month", every: 1, day: 3, start: d("2026-01-01"), shift: "none" },
		};
		const plain = ledgerView(ledgerOf({ entries: [today3.entry], facts: [today3.facts] }), now);
		expect(col(plain, "2026-12-03").locked).toBe(true);
		const bill = ledgerView(
			ledgerOf({ entries: [today3.entry], facts: [today3.facts], recurring: [recurring] }),
			now,
		);
		expect(col(bill, "2026-12-03").locked).toBe(false);
		// A running custom envelope holds its money on today.
		const custom = {
			...weekly("gift", "Uncle Fester's gift", 0),
			cadence: { kind: "custom" as const, start: d("2026-12-01"), end: d("2026-12-31"), cents: 25_000 },
			builtIn: false,
		};
		const held = ledgerView(
			ledgerOf({ entries: [today3.entry], facts: [today3.facts], envelopes: [custom] }),
			now,
		);
		expect(col(held, "2026-12-03").locked).toBe(false);
		// A weekly envelope holds its money on the week's Friday, so today (a Thursday) stays locked.
		const weeklyHold = ledgerView(
			ledgerOf({
				entries: [today3.entry],
				facts: [today3.facts],
				envelopes: [weekly("groceries", "Groceries", 20_000)],
			}),
			now,
		);
		expect(col(weeklyHold, "2026-12-03").locked).toBe(true);
	});

	it("locks a folded day when all its days' entries are locked", () => {
		const rows = [lockedEntry("2026-11-26", -5_830), lockedEntry("2026-11-27", -11_240)];
		const v = ledgerView(
			ledgerOf({ entries: rows.map((r) => r.entry), facts: rows.map((r) => r.facts) }),
			now,
			d("2026-11-27"),
		);
		const friday = col(v, "2026-11-27");
		expect(friday.locked).toBe(true);
		expect(friday.tags.map((t) => t.text)).toEqual(["Day posted and locked", "Thanksgiving Day"]);
		expect(friday.totals.outText).toBe("−$170.70");
		expect(friday.entries.map((e) => e.foldedTag)).toEqual(["Thu", undefined]);
		const half = [rows[0], lockedEntry("2026-11-27", -1_000)];
		const one = entry("2026-11-27", -1_000, { status: "posted" });
		const not = ledgerView(
			ledgerOf({
				entries: [rows[0]?.entry ?? one, one],
				facts: [rows[0]?.facts ?? { entryId: "x", source: "bank", confirmed: true }],
			}),
			now,
			d("2026-11-27"),
		);
		expect(half).toHaveLength(2);
		expect(col(not, "2026-11-27").locked).toBe(false);
	});
});

describe("adding to a day", () => {
	it("offers a button for each day, pre-filled with the day, and the top button follows the focus", () => {
		const v = ledgerView(ledgerOf(), now);
		const c = col(ledgerView(ledgerOf(), now, d("2026-12-05")), "2026-12-05");
		expect(c.add).toEqual({
			available: true,
			label: "Add a transaction",
			hiddenSuffix: " on Sat Dec 5",
			defaultDate: "2026-12-05",
		});
		expect(v.addDefaultDate).toBe("2026-12-03");
		expect(ledgerView(ledgerOf(), now, d("2026-12-07")).addDefaultDate).toBe("2026-12-07");
	});

	it("opens the top button on today when the focus day is locked", () => {
		const rows = [lockedEntry("2026-12-01", -8_740)];
		const v = ledgerView(
			ledgerOf({ entries: rows.map((r) => r.entry), facts: rows.map((r) => r.facts) }),
			now,
			d("2026-12-01"),
		);
		expect(v.addDefaultDate).toBe("2026-12-03");
	});

	it("holds the last column's day inside the ledger", () => {
		const v = ledgerView(ledgerOf(), now, d("2027-04-02"));
		expect(col(v, "2027-04-02").add.defaultDate).toBe("2027-04-02");
		// 120 days ahead of Sat Dec 5 is Sun Apr 4: it is a column of its own, the last one, and the form takes it.
		const sat = ledgerView(ledgerOf(), saturday, d("2027-04-05"));
		expect(sat.columns.at(-1)?.key).toBe("2027-04-04");
		expect(col(sat, "2027-04-04").add.defaultDate).toBe("2027-04-04");
	});
});

describe("the danger list", () => {
	const dip = (cents: number) =>
		ledgerOf({
			entries: [
				entry("2026-12-09", -cents, { status: "planned" }),
				entry("2026-12-11", cents, { status: "planned" }),
			],
		});

	it("is hidden with a line saying no day goes under the cushion", () => {
		const v = ledgerView(ledgerOf(), now);
		expect(v.danger).toEqual({
			hidden: true,
			tone: "yellow",
			headline: "",
			items: [],
			clearText: "No day in the next 90 days goes under the $500.00 cushion.",
		});
		expect(ledgerView(ledgerOf({ openingCents: 50_000 }), now).danger.hidden).toBe(true);
	});

	it("lists each day under the cushion with its balance and state in words, in a yellow button", () => {
		const { danger } = ledgerView(dip(60_000), now);
		expect(danger.hidden).toBe(false);
		expect(danger.tone).toBe("yellow");
		expect(danger.headline).toBe("2 days under the $500.00 cushion");
		expect(danger.items.map((i) => [i.date, i.text, i.tone])).toEqual([
			["2026-12-09", "Wed Dec 9: $400.00 ($100.00 under the cushion)", "under"],
			["2026-12-10", "Thu Dec 10: $400.00 ($100.00 under the cushion)", "under"],
		]);
		expect(danger.items.map((i) => i.cents)).toEqual([40_000, 40_000]);
	});

	it("says one day, singular", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-09", -60_000, { status: "planned" }),
				entry("2026-12-10", 60_000, { status: "planned" }),
			],
		});
		expect(ledgerView(s, now).danger.headline).toBe("1 day under the $500.00 cushion");
	});

	it("turns red when any listed day is below zero, and says so", () => {
		const { danger } = ledgerView(dip(110_000), now);
		expect(danger.tone).toBe("red");
		expect(danger.headline).toBe("2 days under the $500.00 cushion, at least one below zero");
		expect(danger.items.map((i) => i.text)).toEqual([
			"Wed Dec 9: −$100.00 (below zero, $600.00 under the cushion)",
			"Thu Dec 10: −$100.00 (below zero, $600.00 under the cushion)",
		]);
		const mixed = ledgerOf({
			entries: [
				entry("2026-12-08", -60_000, { status: "planned" }),
				entry("2026-12-10", -45_000, { status: "planned" }),
				entry("2026-12-11", 105_000, { status: "planned" }),
			],
		});
		const m = ledgerView(mixed, now).danger;
		expect(m.items.map((i) => i.tone)).toEqual(["under", "under", "below"]);
		expect(m.tone).toBe("red");
		expect(ledgerView(dip(60_000), now).danger.tone).toBe("yellow");
	});

	it("is an exact edge: one cent over the cushion is not listed, one under is", () => {
		const s = (balanceCents: number) =>
			ledgerOf({
				entries: [
					entry("2026-12-09", -(100_000 - balanceCents), { status: "planned" }),
					entry("2026-12-10", 100_000 - balanceCents, { status: "planned" }),
				],
			});
		expect(ledgerView(s(50_000), now).danger.items).toEqual([]);
		expect(ledgerView(s(49_999), now).danger.items.map((i) => i.date)).toEqual(["2026-12-09"]);
		expect(ledgerView(s(50_001), now).danger.items).toEqual([]);
	});

	it("lists each day of a weekend that is still ahead as its own column, so a dip is not folded away", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-05", -60_000, { status: "planned" }),
				entry("2026-12-07", 60_000, { status: "planned" }),
			],
		});
		const { danger } = ledgerView(s, now);
		expect(danger.items.map((i) => [i.date, i.columnKey, i.cents])).toEqual([
			["2026-12-05", "2026-12-05", 40_000],
			["2026-12-06", "2026-12-06", 40_000],
		]);
		expect(danger.items.map((i) => i.text)).toEqual([
			"Sat Dec 5: $400.00 ($100.00 under the cushion)",
			"Sun Dec 6: $400.00 ($100.00 under the cushion)",
		]);
		expect(danger.headline).toBe("2 days under the $500.00 cushion");
		expect(danger.items.at(0)?.announcement).toBe(
			"Danger zone 1 of 2: Sat Dec 5. End of day $400.00, $100.00 under the cushion.",
		);
		// A weekend dip that has recovered by Sunday lists only Saturday.
		const recovers = ledgerOf({
			entries: [
				entry("2026-12-05", -60_000, { status: "planned" }),
				entry("2026-12-06", 60_000, { status: "planned" }),
			],
		});
		expect(ledgerView(recovers, now).danger.items.map((i) => i.text)).toEqual([
			"Sat Dec 5: $400.00 ($100.00 under the cushion)",
		]);
		// Below zero on a weekend day turns the item, and the button, red.
		const red = ledgerOf({
			entries: [
				entry("2026-12-05", -60_000, { status: "planned" }),
				entry("2026-12-06", -50_000, { status: "planned" }),
				entry("2026-12-07", 200_000, { status: "planned" }),
			],
		});
		const redDanger = ledgerView(red, now).danger;
		expect(redDanger.tone).toBe("red");
		expect(redDanger.items.map((i) => i.tone)).toEqual(["under", "below"]);
		expect(redDanger.items.at(1)).toMatchObject({ date: "2026-12-06", cents: -10_000 });
		expect(redDanger.items.at(1)?.announcement).toBe(
			"Danger zone 2 of 2: Sun Dec 6. End of day −$100.00, $600.00 under the cushion, below zero.",
		);
	});

	it("goes first, next, then wraps, and announces where it is", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-09", -60_000, { status: "planned" }),
				entry("2026-12-10", 60_000, { status: "planned" }),
				entry("2026-12-15", -60_000, { status: "planned" }),
				entry("2026-12-16", 60_000, { status: "planned" }),
			],
		});
		const { danger } = ledgerView(s, now);
		expect(danger.items.map((i) => i.date)).toEqual(["2026-12-09", "2026-12-15"]);
		const first = ledgerDangerJump(danger);
		expect(first).toMatchObject({ position: 1, total: 2, focusDate: "2026-12-09" });
		expect(first?.item.announcement).toBe(
			"Danger zone 1 of 2: Wed Dec 9. End of day $400.00, $100.00 under the cushion.",
		);
		const next = ledgerDangerJump(danger, first?.focusDate);
		expect(next).toMatchObject({ position: 2, total: 2, focusDate: "2026-12-15" });
		expect(next?.item.announcement).toBe(
			"Danger zone 2 of 2: Tue Dec 15. End of day $400.00, $100.00 under the cushion.",
		);
		const wrapped = ledgerDangerJump(danger, next?.focusDate);
		expect(wrapped?.position).toBe(1);
		// From a day between the stops, the next one after it.
		expect(ledgerDangerJump(danger, d("2026-12-11"))?.position).toBe(2);
		// From before the first, the first.
		expect(ledgerDangerJump(danger, d("2026-12-01"))?.position).toBe(1);
	});

	it("announces a day below zero as such, and nothing for an empty list", () => {
		const { danger } = ledgerView(dip(110_000), now);
		expect(danger.items.at(0)?.announcement).toBe(
			"Danger zone 1 of 2: Wed Dec 9. End of day −$100.00, $600.00 under the cushion, below zero.",
		);
		expect(ledgerDangerJump(ledgerView(ledgerOf(), now).danger)).toBeUndefined();
	});

	it("looks only forward from today, never at the history", () => {
		const s = ledgerOf({ entries: [entry("2026-11-20", 60_000, { status: "posted" })] });
		// Before Nov 20 the record's balance is $400 (under the cushion), but that is the past.
		expect(ledgerView(s, now, d("2026-11-10")).danger.hidden).toBe(true);
	});
});

describe("the Open total", () => {
	const envs = [
		weekly("groceries", "Groceries", 20_000),
		weekly("shopping", "Shopping", 10_000),
		weekly("trains", "Gomez's train set", 30_000, { private: true, createdBy: "morticia" }),
	];
	const spend = (cents: number) =>
		entry("2026-12-02", -cents, { status: "posted", parts: [{ envelopeId: "groceries", cents }] });

	it("is what the forecast still holds back for the envelopes on show, the other person's private one too", () => {
		const v = ledgerView(ledgerOf({ envelopes: envs, entries: [spend(5_000)] }), now);
		// Groceries $150 left + Shopping $100 + the private envelope's $300, which its card shows as "Private".
		expect(v.envelopes.open).toEqual({ cents: 55_000, text: "Open $550.00" });
		expect(v.envelopes.cards.map((c) => [c.name, c.leftCents])).toEqual([
			["Groceries", 15_000],
			["Shopping", 10_000],
			["Private", 30_000],
		]);
		expect(v.envelopes.heading).toBe("Envelopes this week");
		expect(v.envelopes.weekText).toBe("Tue Dec 1 to Mon Dec 7");
	});

	it("equals the sum of the cards' left, for each person", () => {
		for (const viewerId of ["gomez", "morticia"]) {
			const v = ledgerView(ledgerOf({ viewerId, envelopes: envs, entries: [spend(5_000)] }), now);
			const left = [...v.envelopes.cards, ...v.envelopes.more].reduce(
				(sum, c) => sum + (c.leftCents ?? 0),
				0,
			);
			expect(v.envelopes.open.cents).toBe(left);
			expect(v.envelopes.open.cents).toBe(55_000);
		}
	});

	it("counts an over-spent envelope as nothing held back", () => {
		const v = ledgerView(ledgerOf({ envelopes: envs, entries: [spend(25_000)] }), now);
		expect(v.envelopes.cards.at(0)).toMatchObject({ status: "over", overCents: 5_000, big: "−$50.00 left" });
		expect(v.envelopes.open.cents).toBe(40_000);
	});

	it("counts an open custom envelope and leaves out a closed one and one with no amount", () => {
		const custom = {
			...weekly("gift", "Uncle Fester's gift", 0),
			cadence: { kind: "custom" as const, start: d("2026-12-01"), end: d("2026-12-31"), cents: 25_000 },
			builtIn: false,
		};
		const closed = { ...custom, id: "old", name: "Old", closedOn: d("2026-12-02") };
		const unset = { ...weekly("unset", "Unset", 0), cadence: { kind: "weekly" as const, amounts: [] } };
		const v = ledgerView(ledgerOf({ envelopes: [envs[0] ?? unset, custom, closed, unset] }), now);
		expect(v.envelopes.more.map((c) => c.id)).toEqual(["gift"]);
		expect(v.envelopes.open.cents).toBe(20_000 + 25_000);
		expect(v.envelopes.cards.map((c) => c.status)).toEqual(["left", "not set up"]);
	});

	it("is $0.00 with no envelopes", () => {
		expect(ledgerView(ledgerOf(), now).envelopes.open).toEqual({ cents: 0, text: "Open $0.00" });
	});
});

describe("navigation", () => {
	const v = ledgerView(ledgerOf(), now);

	it("moves five columns for a week, one for a day, with Yesterday and Tomorrow on today", () => {
		expect(v.nav.rangeText).toBe("Tue Dec 1 to Sat Dec 5");
		expect(v.nav.lastWeek).toEqual({ label: "Last week", focusDate: "2026-11-25", available: true });
		expect(v.nav.nextWeek).toEqual({ label: "Next week", focusDate: "2026-12-08", available: true });
		expect(v.nav.dayBefore).toEqual({ label: "Yesterday", focusDate: "2026-12-02", available: true });
		expect(v.nav.dayAfter).toEqual({ label: "Tomorrow", focusDate: "2026-12-04", available: true });
	});

	it("says Day before and Day after away from today, and Today comes back", () => {
		const n = ledgerView(ledgerOf(), now, d("2026-12-09")).nav;
		expect(n.dayBefore).toMatchObject({ label: "Day before", focusDate: "2026-12-08" });
		expect(n.dayAfter).toMatchObject({ label: "Day after", focusDate: "2026-12-10" });
		expect(n.today).toEqual({
			label: "Today",
			desktopLabel: "Back to today",
			available: true,
			focusDate: "2026-12-03",
		});
		expect(v.nav.today).toEqual({
			label: "Today",
			desktopLabel: "Back to today",
			available: false,
			reason: "You are already on today.",
		});
	});

	it("steps through each day of a weekend that is still ahead", () => {
		expect(ledgerView(ledgerOf(), now, d("2026-12-04")).nav.dayAfter.focusDate).toBe("2026-12-05");
		expect(ledgerView(ledgerOf(), now, d("2026-12-05")).nav.dayAfter.focusDate).toBe("2026-12-06");
		expect(ledgerView(ledgerOf(), now, d("2026-12-07")).nav.dayBefore.focusDate).toBe("2026-12-06");
	});

	it("jumps over a folded weekend by columns", () => {
		const monday = new Date("2026-12-07T15:00:00Z");
		expect(ledgerView(ledgerOf(), monday, d("2026-12-04")).nav.dayAfter.focusDate).toBe("2026-12-07");
		expect(ledgerView(ledgerOf(), monday, d("2026-12-07")).nav.dayBefore.focusDate).toBe("2026-12-04");
	});

	it("offers Pick a day with the ledger's limits and the focus day", () => {
		expect(v.nav.pick).toEqual({
			label: "Pick a day",
			min: "2026-11-05",
			max: "2027-04-02",
			value: "2026-12-03",
		});
	});

	it("keeps the picked day inside the picker's limits when the ledger ends or starts on a weekend", () => {
		const friday = new Date("2026-12-04T15:00:00Z");
		const last = ledgerView(ledgerOf(), friday, d("2027-04-05"));
		// The last day, Sat Apr 3, is still ahead: it is a column of its own, so Mon Apr 5 is past the end.
		expect(last.focusKey).toBe("2027-04-03");
		expect(last.nav.pick).toMatchObject({ max: "2027-04-03", value: "2027-04-03" });
		const first = ledgerView(ledgerOf(), saturday, d("2026-11-01"));
		expect(first.nav.pick).toMatchObject({ min: "2026-11-07", value: "2026-11-09" });
		expect(first.focusKey).toBe("2026-11-09");
	});

	it("makes the start of the ledger unavailable with a visible reason", () => {
		const n = ledgerView(ledgerOf(), now, d("2026-11-05")).nav;
		expect(n.lastWeek).toEqual({
			label: "Last week",
			available: false,
			reason: "The ledger starts Thu Nov 5, 28 days before today.",
		});
		expect(n.dayBefore.available).toBe(false);
		expect(n.dayBefore.reason).toBe("The ledger starts Thu Nov 5, 28 days before today.");
		expect(n.dayAfter.available).toBe(true);
		expect(n.nextWeek.available).toBe(true);
	});

	it("keeps last week available until the window reaches the start", () => {
		const second = ledgerView(ledgerOf(), now, d("2026-11-09")).nav;
		expect(second.lastWeek.available).toBe(false);
		const third = ledgerView(ledgerOf(), now, d("2026-11-10")).nav;
		expect(third.lastWeek).toMatchObject({ available: true, focusDate: "2026-11-05" });
		expect(third.dayBefore.available).toBe(true);
	});

	it("makes the end of the ledger unavailable with a visible reason", () => {
		const n = ledgerView(ledgerOf(), now, d("2027-04-02")).nav;
		expect(n.nextWeek).toEqual({
			label: "Next week",
			available: false,
			reason: "The ledger ends Fri Apr 2, 120 days after today.",
		});
		expect(n.dayAfter.available).toBe(false);
		expect(n.lastWeek.available).toBe(true);
		const prev = ledgerView(ledgerOf(), now, d("2027-03-30")).nav;
		expect(prev.nextWeek.available).toBe(true);
		expect(prev.nextWeek.focusDate).toBe("2027-04-02");
		// Once the five columns on show reach the end there is no next week, though there is a next day.
		const edge = ledgerView(ledgerOf(), now, d("2027-03-31")).nav;
		expect(edge.nextWeek.available).toBe(false);
		expect(edge.dayAfter.available).toBe(true);
	});

	it("holds a focus day outside the ledger inside it", () => {
		expect(ledgerView(ledgerOf(), now, d("2026-01-01")).focusKey).toBe("2026-11-05");
		expect(ledgerView(ledgerOf(), now, d("2028-01-01")).focusKey).toBe("2027-04-02");
		expect(ledgerView(ledgerOf(), now, d("2026-11-28")).focusKey).toBe("2026-11-30");
	});

	it("holds the five columns inside the ledger at each end", () => {
		const start = ledgerView(ledgerOf(), now, d("2026-11-05"));
		expect(start.columns.map((c) => c.key)).toEqual([
			"2026-11-05",
			"2026-11-06",
			"2026-11-09",
			"2026-11-10",
			"2026-11-12",
		]);
		expect(start.focusAt).toBe(0);
		const end = ledgerView(ledgerOf(), now, d("2027-04-02"));
		expect(end.focusAt).toBe(4);
		expect(end.columns.at(-1)?.key).toBe("2027-04-02");
	});
});

describe("the ledger's history", () => {
	it("goes back 28 days and shows each past day's own entries", () => {
		const e = entry("2026-11-06", -1_000, { status: "posted" });
		const v = ledgerView(ledgerOf({ entries: [e] }), now, d("2026-11-05"));
		expect(col(v, "2026-11-06").entries).toHaveLength(1);
		expect(col(v, "2026-11-05").end?.text).toBe("$1,010.00");
	});
});

describe("the view for each person", () => {
	it("works for the member too", () => {
		const v = ledgerView(ledgerOf({ viewerId: "morticia" }), now);
		expect(v.viewer).toEqual({ id: "morticia", name: "Morticia", isAdmin: false });
	});

	it("throws when the viewer isn't among the people", () => {
		expect(() => ledgerView({ ...base, viewerId: "nobody" }, now)).toThrow();
	});

	it("is the same for the same input", () => {
		const s = ledgerOf({ entries: [entry("2026-12-04", -100)] });
		expect(ledgerView(s, now)).toEqual(ledgerView(s, now));
		expect(today).toBe("2026-12-03");
	});
});

describe("edges found by the mutation sweep", () => {
	it("jumps to a danger day that is the very next day after the one last shown", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-09", -60_000, { status: "planned" }),
				entry("2026-12-10", 60_000, { status: "planned" }),
				entry("2026-12-15", -60_000, { status: "planned" }),
				entry("2026-12-16", 60_000, { status: "planned" }),
			],
		});
		const { danger } = ledgerView(s, now);
		expect(ledgerDangerJump(danger, d("2026-12-08"))?.focusDate).toBe("2026-12-09");
		expect(ledgerDangerJump(danger, d("2026-12-14"))?.focusDate).toBe("2026-12-15");
	});

	it("counts a custom envelope that has not started yet in Open, for its own period", () => {
		const custom = {
			...weekly("trip", "Pugsley's trip", 0),
			cadence: { kind: "custom" as const, start: d("2026-12-10"), end: d("2026-12-31"), cents: 25_000 },
			builtIn: false,
		};
		const v = ledgerView(ledgerOf({ envelopes: [custom] }), now);
		expect(v.envelopes.more.map((c) => c.id)).toEqual(["trip"]);
		expect(v.envelopes.open.cents).toBe(25_000);
	});

	it("can step back from the second column, but not from the first", () => {
		const second = ledgerView(ledgerOf(), now, d("2026-11-06")).nav;
		expect(second.dayBefore).toMatchObject({ available: true, focusDate: "2026-11-05" });
		const first = ledgerView(ledgerOf(), now, d("2026-11-05")).nav;
		expect(first.dayBefore.available).toBe(false);
	});

	it("names the tags' kinds as well as their words", () => {
		const v = ledgerView(ledgerOf({ recurring: [payday] }), now);
		expect(col(v, "2026-12-03").tags.map((t) => [t.kind, t.text])).toEqual([["today", "Today"]]);
		expect(col(v, "2026-12-04").tags.map((t) => [t.kind, t.text])).toEqual([["payday", "Payday"]]);
		const monday = ledgerView(ledgerOf(), now, d("2026-11-30"));
		expect(col(monday, "2026-11-30").tags.map((t) => t.kind)).toEqual(["weekend"]);
	});

	it("tells a 1 cent paycheck from a nothing paycheck", () => {
		const paid = (cents: number) =>
			entry("2026-11-20", cents, {
				status: "posted",
				recurring: { itemId: "dividends", scheduled: d("2026-11-20") },
			});
		const tags = (cents: number) =>
			col(
				ledgerView(ledgerOf({ entries: [paid(cents)], recurring: [payday] }), now, d("2026-11-20")),
				"2026-11-20",
			).tags.map((t) => t.kind);
		expect(tags(1)).toEqual(["payday"]);
		expect(tags(0)).toEqual([]);
	});

	it("shows a weekend's recurring occurrences in each day's own column, in or out", () => {
		const s = ledgerOf({
			recurring: [
				{
					id: "allowance",
					name: "Pugsley's allowance",
					amountCents: -1_000,
					schedule: { unit: "week", every: 1, weekday: 6, start: d("2026-01-03"), shift: "none" },
				},
				{
					id: "tips",
					name: "Weekend tips",
					amountCents: 2_500,
					schedule: { unit: "week", every: 1, weekday: 0, start: d("2026-01-04"), shift: "none" },
				},
			],
		});
		const v = ledgerView(s, now, d("2026-12-06"));
		const sat = col(v, "2026-12-05").entries;
		const sun = col(v, "2026-12-06").entries;
		expect(sat.map((e) => [e.name, e.foldedTag, e.direction, e.directionWords])).toEqual([
			["Pugsley's allowance", undefined, "out", "Money out"],
		]);
		expect(sun.map((e) => [e.name, e.foldedTag, e.direction, e.directionWords])).toEqual([
			["Weekend tips", undefined, "in", "Money in"],
		]);
		expect([...sat, ...sun].map((e) => e.amountText)).toEqual(["−$10.00", "$25.00"]);
	});

	it("orders a 1 cent income before a charge, and leaves a nothing entry in the order given", () => {
		const s = ledgerOf({
			entries: [
				entry("2026-12-03", -500, { note: "Charge" }),
				entry("2026-12-03", 0, { note: "Nothing" }),
				entry("2026-12-03", 1, { note: "A cent" }),
			],
		});
		const rows = col(ledgerView(s, now), "2026-12-03").entries;
		expect(rows.map((e) => e.name)).toEqual(["A cent", "Charge", "Nothing"]);
		expect(rows.map((e) => e.amountText)).toEqual(["$0.01", "−$5.00", "$0.00"]);
		expect(rows.map((e) => e.direction)).toEqual(["in", "out", "in"]);
	});

	it("has a balance for the last forecast day and none for the day after it", () => {
		const v = ledgerView(ledgerOf(), now, d("2027-03-03"));
		expect(col(v, "2027-03-02").end).toBeDefined();
		expect(col(v, "2027-03-03").end).toBeUndefined();
	});
});
