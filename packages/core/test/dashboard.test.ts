import { describe, expect, it } from "vitest";
import {
	ESCROW_MISSING,
	addDays,
	bankHolidayName,
	CHART_PADDING_PERCENT,
	dashboardAddCharge,
	dashboardHome,
	owedTitle,
	dashboardLayout,
	dashboardVerdict,
	formatDay,
	JOB_HEALTH_MAX_HOURS,
	NO_VERDICT,
	movableOrder,
	noVerdictReason,
	parseIsoDate,
	TIGHT_MAX_DAYS,
	widgetAllowed,
	type DashboardHome,
	type DashboardSnapshot,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type JobHealthFacts,
	type MemberFreshnessFacts,
} from "../src/index.ts";

const d = parseIsoDate;
const HOUR = 3_600_000;
// Thu Dec 3 2026, 10:00 in New York (UTC-5).
const now = new Date("2026-12-03T15:00:00Z");

const weekly = (id: string, name: string, cents: number): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
});

const monthly = (id: string, name: string, day: number, amountCents: number, mortgage = true) => ({
	id,
	name,
	amountCents,
	paycheck: mortgage ? ("mortgage paycheck" as const) : ("paycheck" as const),
	schedule: { unit: "month" as const, every: 1, day, start: d("2026-01-01"), shift: "none" as const },
});

const planned = (id: string, date: string, amountCents: number, note = id): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "planned",
	note,
	parts: [],
});

const freshFacts: JobHealthFacts = {
	mode: "live",
	lastLiveOkAt: now.getTime() - 5 * HOUR,
	needsReauth: false,
};

const withoutSavings: DashboardSnapshot = {
	viewerId: "gomez",
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: "badge-1" },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	freshness: freshFacts,
	tagVocabulary: { envelopes: [], owners: [{ tag: "morticia", ownerId: "morticia" }] },
	escrow: [{ from: d("2026-01-01"), cents: 150_000 }],
	familyLoanOwed: [{ from: d("2026-01-01"), cents: 1_300_000 }],
	ledger: {
		openingCents: 1_000_000,
		entries: [],
		recurring: [],
		moves: [],
		envelopes: [],
	},
};
const base: DashboardSnapshot = {
	...withoutSavings,
	savings: { cents: 840_000, asOfAt: now.getTime() - 3 * HOUR },
};
const withLedger = (
	ledger: Partial<DashboardSnapshot["ledger"]>,
	extra: Partial<DashboardSnapshot> = {},
) => ({
	...base,
	...extra,
	ledger: { ...base.ledger, ...ledger },
});
/**
 * `withLedger` plus a paycheck of nothing on the 20th: it only makes a payday in the forecast (so there is a verdict to
 * judge) without moving any balance, so the verdict tests keep their own numbers.
 */
const payday: ForecastRecurring = {
	id: "pay-marker",
	name: "Pay marker",
	amountCents: 0,
	paycheck: "paycheck",
	schedule: { unit: "month", every: 1, day: 20, start: d("2026-01-01"), shift: "none" },
};
const withPay = (ledger: Partial<DashboardSnapshot["ledger"]> = {}, extra: Partial<DashboardSnapshot> = {}) =>
	withLedger({ recurring: [payday], ...ledger }, extra);
const home = (s: DashboardSnapshot = base, at = now): DashboardHome => dashboardHome(s, at);
const tile = (h: DashboardHome, id: string) => h.tiles.find((t) => t.id === id);

/** Two mortgage paydays a month: the 4th and the 18th, so the middle of the month is open. */
const mortgagePaydays: readonly ForecastRecurring[] = [
	monthly("pay-a", "Dividends", 4, 310_000),
	monthly("pay-b", "Royalties", 18, 200_000),
];

describe("the layout", () => {
	const shape = (mode: "wide" | "phone") =>
		dashboardLayout("admin", mode).map((w) => [w.id, w.span, w.hidden, w.shown]);

	it("on a wide screen is ordered with a width per card: Savings, Owed to family and Add a charge share a row", () => {
		expect(shape("wide")).toEqual([
			["verdict", 3, false, true],
			["job-health", 3, false, true],
			["flags", 3, false, true],
			["needs-note", 3, false, true],
			["tiles", 3, false, true],
			["savings", 1, false, true],
			["owed-to-family", 1, false, true],
			["add-charge", 1, false, true],
			["chart", 3, false, true],
			["envelopes", 3, false, true],
			["net-worth", 3, false, true],
			["insights-highlights", 3, false, true],
			["insights-month", 1, true, true],
			["insights-envelopes", 2, true, true],
			["insights-stores", 2, true, true],
			["insights-trend", 3, true, true],
			["insights-tags", 1, true, true],
			["year-review", 2, true, true],
			["week-ahead", 3, true, true],
			["ask-bob", 3, false, false],
		]);
	});

	it("on a phone is one column in the Sheet's order, and starts without Owed to family", () => {
		expect(shape("phone")).toEqual([
			["verdict", 1, false, true],
			["job-health", 1, false, true],
			["flags", 1, false, true],
			["needs-note", 1, false, true],
			["tiles", 1, false, true],
			["savings", 1, false, true],
			["owed-to-family", 1, true, true],
			["chart", 1, false, true],
			["envelopes", 1, false, true],
			["add-charge", 1, false, true],
			["net-worth", 1, false, true],
			["insights-highlights", 1, false, true],
			["insights-month", 1, true, true],
			["insights-envelopes", 1, true, true],
			["insights-stores", 1, true, true],
			["insights-trend", 1, true, true],
			["insights-tags", 1, true, true],
			["year-review", 1, true, true],
			["week-ahead", 1, true, true],
			["ask-bob", 1, false, false],
		]);
	});

	it("gives Partner the same dashboard, Flags included, and keeps Ask Bob", () => {
		expect(dashboardLayout("member", "wide").map((w) => w.id)).toEqual([
			"verdict",
			"job-health",
			"flags",
			"needs-note",
			"tiles",
			"savings",
			"owed-to-family",
			"add-charge",
			"chart",
			"envelopes",
			"net-worth",
			"insights-highlights",
			"insights-month",
			"insights-envelopes",
			"insights-stores",
			"insights-trend",
			"insights-tags",
			"year-review",
			"week-ahead",
			"ask-bob",
		]);
		expect(
			dashboardLayout("member", "phone")
				.filter((w) => !w.shown)
				.map((w) => w.id),
		).toEqual(["ask-bob"]);
	});

	it("comes with the page, by who is using it, for each screen", () => {
		for (const mode of ["wide", "phone"] as const) {
			expect(home().layouts[mode]).toEqual(dashboardLayout("admin", mode));
			expect(home({ ...base, viewerId: "morticia" }).layouts[mode]).toEqual(dashboardLayout("member", mode));
		}
		expect(home().customized).toEqual({ wide: false, phone: false });
	});

	it("counts a screen as customized when the old single order moves its cards, so Back to the usual layout is on", () => {
		const seeded = home({ ...base, dashboardOrder: ["chart", "verdict"] });
		expect(seeded.customized).toEqual({ wide: true, phone: true });
		expect(movableOrder(seeded.layouts.wide).at(0)).toBe("chart");
		// A saved layout that says the app's own order is not customized.
		expect(home({ ...base, dashboardLayout: { wide: [{ id: "verdict" }] } }).customized.wide).toBe(false);
	});

	it("builds the chart for each number of days the chart card may cover", () => {
		const h = home();
		expect(h.charts[90]).toEqual(h.chart);
		expect(h.charts[30].points).toEqual(h.chart.points.slice(0, 30));
		expect(h.charts[60].points).toEqual(h.chart.points.slice(0, 60));
		expect(h.charts[30].summary).toContain(`to ${formatDay(addDays(h.today, 29))}`);
	});
});

describe("the verdict", () => {
	it("is good with no days below zero, tight with up to two, bad with more", () => {
		expect(TIGHT_MAX_DAYS).toBe(2);
		expect(dashboardVerdict(0)).toEqual({ tone: "good", headline: "You're okay", icon: "check" });
		expect(dashboardVerdict(1)).toEqual({ tone: "tight", headline: "It's tight", icon: "alert" });
		expect(dashboardVerdict(2).tone).toBe("tight");
		expect(dashboardVerdict(3)).toEqual({ tone: "bad", headline: "Not okay", icon: "cross" });
		expect(dashboardVerdict(40).tone).toBe("bad");
	});

	it("good: never below zero through the last forecast day", () => {
		const { verdict } = home(withPay());
		expect(verdict).toEqual({
			tone: "good",
			headline: "You're okay",
			icon: "check",
			reason: "Never below zero through Tue, Mar 2.",
			belowZeroDays: 0,
			underCushionDays: 0,
		});
	});

	it("good, but it names the cushion when the balance dips under it", () => {
		// Down to $200 for two days (Dec 5 and 6), then back: under the $500 cushion, never below zero.
		const s = withPay({
			entries: [planned("dip", "2026-12-05", -980_000), planned("back", "2026-12-07", 980_000)],
		});
		expect(home(s).verdict).toMatchObject({
			tone: "good",
			reason: "Never below zero through Tue, Mar 2. It dips under the $500.00 cushion on 2 days.",
			underCushionDays: 2,
		});
		const one = withPay({
			entries: [planned("dip", "2026-12-05", -960_000), planned("back", "2026-12-06", 960_000)],
		});
		expect(home(one).verdict.reason).toContain("on 1 day.");
	});

	it("counts the cushion's own balance as fine (strictly under)", () => {
		const s = withPay({ openingCents: 50_000 });
		expect(home(s).verdict).toMatchObject({ tone: "good", underCushionDays: 0 });
		expect(home(withPay({ openingCents: 49_999 })).verdict).toMatchObject({ underCushionDays: 90 });
	});

	it("tight: one day below zero, worded in the singular, with the lowest day", () => {
		const s = withPay({
			entries: [planned("big", "2026-12-05", -1_200_000), planned("pay", "2026-12-06", 1_300_000)],
		});
		expect(home(s).verdict).toMatchObject({
			tone: "tight",
			headline: "It's tight",
			icon: "alert",
			reason: "Below zero 1 day from today on. Lowest is −$2,000.00 on Sat, Dec 5.",
			belowZeroDays: 1,
		});
	});

	it("tight: two days below zero (a balance of exactly zero is not below)", () => {
		const s = withPay({
			entries: [planned("big", "2026-12-05", -1_200_000), planned("pay", "2026-12-07", 1_300_000)],
		});
		expect(home(s).verdict).toMatchObject({ tone: "tight", belowZeroDays: 2 });
		const zero = withPay({
			entries: [planned("big", "2026-12-05", -1_000_000), planned("pay", "2026-12-06", 1_000_000)],
		});
		expect(home(zero).verdict.belowZeroDays).toBe(0);
	});

	it("bad: three days below zero, worded in the plural", () => {
		const s = withPay({
			entries: [planned("big", "2026-12-05", -1_200_000), planned("pay", "2026-12-08", 1_300_000)],
		});
		expect(home(s).verdict).toMatchObject({
			tone: "bad",
			headline: "Not okay",
			icon: "cross",
			belowZeroDays: 3,
			reason: "Below zero 3 days from today on. Lowest is −$2,000.00 on Sat, Dec 5.",
		});
	});

	describe("nothing to judge yet", () => {
		const noPaycheck = withLedger({ recurring: [] });
		const neverRead = withLedger(
			{ recurring: mortgagePaydays },
			{ freshness: { mode: "live", needsReauth: false } },
		);
		const dryRunOnly = withLedger(
			{ recurring: mortgagePaydays },
			{ freshness: { mode: "dry-run", needsReauth: false, lastGoodPullAt: now.getTime() - 2 * HOUR } },
		);
		const CAUSES = ["no-paycheck", "never-read", "no-live-pull"] as const;

		it("has words, a question mark and no word that claims a verdict", () => {
			expect(NO_VERDICT).toEqual({ tone: "neutral", headline: "Nothing to judge yet", icon: "question" });
			expect(noVerdictReason("no-paycheck")).toBe(
				"No paycheck is set up yet, so there is nothing to judge. The chart shows only what is already planned.",
			);
			expect(noVerdictReason("never-read")).toBe(
				"The bank hasn't been read yet, so there is nothing to judge. This fills in after the first bank pull.",
			);
			expect(noVerdictReason("no-live-pull")).toBe(
				"No live bank pull has worked yet, so there is nothing to judge. A pull that only reports (dry-run) doesn't update the numbers.",
			);
			for (const cause of CAUSES) expect(noVerdictReason(cause)).not.toMatch(/okay|tight|below zero/i);
		});

		it("no paycheck set up: says so, even when the bills alone would end below zero (never 'Not okay')", () => {
			const bills = withLedger({
				recurring: [],
				entries: [planned("big", "2026-12-05", -1_200_000)],
			});
			expect(home(bills).verdict).toEqual({
				tone: "neutral",
				headline: "Nothing to judge yet",
				icon: "question",
				reason: noVerdictReason("no-paycheck"),
				noVerdict: "no-paycheck",
				belowZeroDays: 88,
				underCushionDays: 88,
			});
			expect(home(noPaycheck).verdict).toMatchObject({ tone: "neutral", noVerdict: "no-paycheck" });
		});

		it("no paycheck but overdrawn today: the real verdict, with its usual reason", () => {
			const overdrawn = withLedger({ recurring: [], openingCents: -250_000 });
			const v = home(overdrawn).verdict;
			expect(v).toMatchObject({ tone: "bad", headline: "Not okay", icon: "cross", belowZeroDays: 90 });
			expect(v.reason).toMatch(/^Below zero 90 days from today on\. Lowest is −\$2,500\.00/);
			expect("noVerdict" in v).toBe(false);
			// Overdrawn by a planned charge today (the tile's "Checking today"), not just by the bank's balance.
			const today = withLedger({ recurring: [], entries: [planned("fee", "2026-12-03", -1_050_000)] });
			expect(home(today).numbers.checkingCents).toBe(-50_000);
			expect(home(today).verdict.tone).toBe("bad");
			// Exactly zero today is not overdrawn.
			const zero = withLedger({ recurring: [], openingCents: 0 });
			expect(home(zero).verdict.noVerdict).toBe("no-paycheck");
		});

		it("no paycheck and a dip later: still nothing to judge (today's balance is fine)", () => {
			const later = withLedger({
				recurring: [],
				entries: [planned("big", "2026-12-20", -1_500_000)],
			});
			expect(home(later).numbers.checkingCents).toBeGreaterThanOrEqual(0);
			expect(home(later).verdict).toMatchObject({ tone: "neutral", noVerdict: "no-paycheck" });
		});

		it("never read from the bank: says so, even with a paycheck set up", () => {
			expect(home(neverRead).verdict).toMatchObject({
				tone: "neutral",
				noVerdict: "never-read",
				reason: noVerdictReason("never-read"),
			});
		});

		it("never read with a negative opening balance is still nothing to judge (the number was never the bank's)", () => {
			const seeded = withLedger(
				{ recurring: mortgagePaydays, openingCents: -300_000 },
				{ freshness: { mode: "live", needsReauth: false } },
			);
			expect(home(seeded).verdict).toMatchObject({ tone: "neutral", noVerdict: "never-read" });
		});

		it("dry-run with pulls that worked but no live run yet: its own words, not 'never read'", () => {
			expect(home(dryRunOnly).verdict).toMatchObject({
				tone: "neutral",
				noVerdict: "no-live-pull",
				reason: noVerdictReason("no-live-pull"),
			});
			// Once a live run has worked, the dry-run mode no longer hides the verdict.
			const later = withLedger(
				{ recurring: mortgagePaydays },
				{
					freshness: {
						mode: "dry-run",
						needsReauth: false,
						lastLiveOkAt: now.getTime() - 5 * HOUR,
						lastGoodPullAt: now.getTime() - 2 * HOUR,
					},
				},
			);
			expect(home(later).verdict.noVerdict).toBeUndefined();
		});

		it("Partner's small freshness facts with no live run: never read (her page can't tell more)", () => {
			const small: MemberFreshnessFacts = { trouble: false };
			const member = {
				...withLedger({ recurring: mortgagePaydays }, { freshness: small }),
				viewerId: "morticia",
			};
			expect(home(member).verdict).toMatchObject({ tone: "neutral", noVerdict: "never-read" });
		});

		it("never read and no paycheck: the bank is the first thing missing", () => {
			const both = withLedger({ recurring: [] }, { freshness: { mode: "live", needsReauth: false } });
			expect(home(both).verdict.noVerdict).toBe("never-read");
		});

		it("is gone as soon as a paycheck is set up and the bank has been read", () => {
			const paid = withLedger({ recurring: mortgagePaydays });
			expect(home(paid).verdict).toMatchObject({ tone: "good" });
			expect("noVerdict" in home(paid).verdict).toBe(false);
		});

		it("counts a paycheck as set up only when the Next payday tile has a payday (the same rule)", () => {
			const starts = (start: string, end?: string): ForecastRecurring => ({
				id: "pay",
				name: "Pay",
				amountCents: 100_000,
				paycheck: "paycheck",
				schedule: {
					unit: "month",
					every: 1,
					day: 1,
					start: d(start),
					shift: "none",
					...(end === undefined ? {} : { end: d(end) }),
				},
			});
			// Starts beyond the 90 days, or ended before today: no payday in the forecast, so none.
			for (const r of [starts("2027-09-01"), starts("2026-01-01", "2026-11-01")]) {
				const h = home(withLedger({ recurring: [r] }));
				expect(h.numbers.nextPayday).toBeUndefined();
				expect(h.verdict.noVerdict).toBe("no-paycheck");
			}
			// Starts inside the 90 days: a payday, so a verdict.
			const soon = home(withLedger({ recurring: [starts("2026-12-20")] }));
			expect(soon.numbers.nextPayday).toBeDefined();
			expect(soon.verdict.noVerdict).toBeUndefined();
		});

		it("a plain recurring bill is not a paycheck", () => {
			const bill: ForecastRecurring = {
				id: "bill",
				name: "Bill",
				amountCents: -50_000,
				schedule: { unit: "month", every: 1, day: 4, start: d("2026-01-01"), shift: "none" },
			};
			expect(home(withLedger({ recurring: [bill] })).verdict.noVerdict).toBe("no-paycheck");
		});

		it("the rest of the page still has its numbers", () => {
			const h = home(noPaycheck);
			expect(h.tiles).toHaveLength(4);
			expect(h.chart.points).toHaveLength(90);
			expect(tile(h, "next-payday")?.value).toBe("None set up yet");
		});

		it("Partner's variant says the same (the verdict is one for both roles)", () => {
			expect(home({ ...noPaycheck, viewerId: "morticia" }).verdict.tone).toBe("neutral");
		});
	});
});

describe("the tiles", () => {
	it("shows checking today, the scariest day and the next payday", () => {
		const s = withLedger({
			openingCents: 600_000,
			entries: [planned("rent", "2026-12-05", -900_000, "Rent")],
			recurring: mortgagePaydays,
		});
		const h = home(s);
		expect(h.tiles.map((t) => [t.id, t.label, t.value, t.sub])).toEqual([
			["checking", "Checking today", "$6,000.00", "In the bank: $6,000.00"],
			["scariest", "Scariest day", "$100.00", "Sat, Dec 5"],
			["next-payday", "Next payday", "Fri, Dec 4", "$3,100.00"],
			["mortgage", "Mortgage", "Locked until Fri, Dec 4", ""],
		]);
		// The figures are also in parts, so the page draws them green or red (MR-160); the text is the same words.
		expect(h.tiles.map((t) => [t.id, t.valueParts, t.subParts])).toEqual([
			["checking", [{ cents: 600_000 }], ["In the bank: ", { cents: 600_000 }]],
			["scariest", [{ cents: 10_000 }], ["Sat, Dec 5"]],
			["next-payday", ["Fri, Dec 4"], [{ cents: 310_000 }]],
			["mortgage", ["Locked until Fri, Dec 4"], []],
		]);
		expect(h.numbers).toMatchObject({
			checkingCents: 600_000,
			scariest: { date: "2026-12-05", cents: 10_000 },
			nextPayday: { date: "2026-12-04", cents: 310_000 },
		});
	});

	it("shows today's end-of-day balance as Checking today, and keeps the posted balance beside it", () => {
		const s = withLedger({ entries: [planned("rent", "2026-12-03", -26_500, "Rent")] });
		const h = home(s);
		expect(tile(h, "checking")?.value).toBe("$9,735.00");
		expect(tile(h, "checking")?.sub).toBe("In the bank: $10,000.00");
		expect(h.numbers).toMatchObject({ checkingCents: 973_500, inBankCents: 1_000_000 });
	});

	it("counts a pending charge in Checking today while the bank's posted balance leaves it out", () => {
		const pending: ForecastEntry = {
			...planned("coffee", "2026-12-03", -4_500, "Coffee"),
			status: "pending",
		};
		const h = home(withLedger({ entries: [pending] }));
		expect(tile(h, "checking")).toMatchObject({ value: "$9,955.00", sub: "In the bank: $10,000.00" });
	});

	it("counts the checks when several paychecks land on the next payday", () => {
		const s = withLedger({
			recurring: [
				monthly("pay-a", "Dividends", 4, 310_000),
				monthly("pay-b", "Royalties", 4, 200_000),
				monthly("pay-c", "Gallery", 18, 145_000, false),
			],
		});
		const h = home(s);
		expect(tile(h, "next-payday")).toMatchObject({ value: "Fri, Dec 4", sub: "$5,100.00 (2 checks)" });
		expect(h.numbers.nextPayday).toEqual({ date: "2026-12-04", cents: 510_000, checks: 2 });
		expect(h.chart.paydays.at(0)).toMatchObject({ date: "2026-12-04", checks: 2 });
		// A paycheck of nothing isn't a check.
		const zero = home(withLedger({ recurring: [monthly("a", "A", 4, 310_000), monthly("b", "B", 4, 0)] }));
		expect(zero.numbers.nextPayday?.checks).toBe(1);
		const single = home(withLedger({ recurring: mortgagePaydays }));
		expect(tile(single, "next-payday")?.sub).toBe("$3,100.00");
	});

	it("says so when no payday is set up", () => {
		const h = home();
		expect(tile(h, "next-payday")).toMatchObject({ value: "None set up yet", sub: "" });
		expect(h.numbers.nextPayday).toBeUndefined();
	});

	it("keeps the scariest day's earliest date on a tie", () => {
		expect(tile(home(), "scariest")).toMatchObject({ value: "$10,000.00", sub: "Thu, Dec 3" });
	});

	it("dims every tile when the numbers may be out of date, and not otherwise", () => {
		expect(home().tiles.some((t) => t.dimmed)).toBe(false);
		const stale = home(withLedger({}, { freshness: { ...freshFacts, mode: "off" } }));
		expect(stale.tiles.every((t) => t.dimmed)).toBe(true);
	});

	describe("the mortgage tile", () => {
		const tuesday = new Date("2026-12-08T15:00:00Z");
		const open = withLedger(
			{
				recurring: mortgagePaydays,
				entries: [{ ...planned("sa", "2026-12-04", -72_500), mortgage: "set-aside" as const }],
			},
			{ freshness: { ...freshFacts, lastLiveOkAt: tuesday.getTime() - 5 * HOUR } },
		);

		it("is locked until the next mortgage payday before the month's first one", () => {
			const h = home(open);
			expect(h.numbers.mortgage).toMatchObject({ locked: true, lockedUntil: "2026-12-04", potCents: 0 });
			expect(tile(h, "mortgage")).toEqual({
				id: "mortgage",
				label: "Mortgage",
				value: "Locked until Fri, Dec 4",
				valueParts: ["Locked until Fri, Dec 4"],
				sub: "",
				subParts: [],
				icon: "lock",
				dimmed: false,
			});
		});

		it("finds the next mortgage payday whatever order the items are listed in", () => {
			const reversed = withLedger({ recurring: [...mortgagePaydays].reverse() });
			expect(home(reversed).numbers.mortgage.lockedUntil).toBe("2026-12-04");
		});

		it("is locked from the month's last payday: the lock runs to next month's first", () => {
			const h = home(open, new Date("2026-12-18T15:00:00Z"));
			expect(tile(h, "mortgage")?.value).toBe("Locked until Mon, Jan 4");
		});

		it("is open between the month's paydays: the pot against the escrow target", () => {
			const h = home(open, tuesday);
			expect(h.numbers.mortgage).toEqual({
				locked: false,
				potCents: 72_500,
				targetCents: 150_000,
			});
			expect(tile(h, "mortgage")).toEqual({
				id: "mortgage",
				label: "Mortgage",
				value: "$725.00 of $1,500.00 · borrowable",
				valueParts: [{ cents: 72_500 }, " of ", { cents: 150_000, plain: true }, " · borrowable"],
				sub: "",
				subParts: [],
				dimmed: false,
			});
		});

		it("counts a borrow against the pot and a payback back in", () => {
			const s = withLedger({
				recurring: mortgagePaydays,
				entries: [
					{ ...planned("sa", "2026-12-04", -72_500), mortgage: "set-aside" },
					{ ...planned("borrow", "2026-12-06", 20_000), mortgage: "borrow" },
					{ ...planned("later", "2026-12-20", -10_000), mortgage: "set-aside" },
				],
			});
			expect(home(s, tuesday).numbers.mortgage.potCents).toBe(52_500);
		});

		it("asks for the escrow amount when none is set, and uses the one in force on the day", () => {
			const noTarget = home({ ...open, escrow: [] }, tuesday);
			expect(noTarget.numbers.mortgage.targetCents).toBeUndefined();
			expect(tile(noTarget, "mortgage")).toMatchObject({
				value: "$725.00 · borrowable",
				sub: "Set the escrow amount in Settings",
			});
			const dated = {
				...open,
				escrow: [
					{ from: d("2026-01-01"), cents: 140_000 },
					{ from: d("2026-12-08"), cents: 160_000 },
					{ from: d("2026-12-09"), cents: 170_000 },
				],
			};
			expect(home(dated, tuesday).numbers.mortgage.targetCents).toBe(160_000);
			const future = { ...open, escrow: [{ from: d("2026-12-09"), cents: 170_000 }] };
			expect(home(future, tuesday).numbers.mortgage.targetCents).toBeUndefined();
		});

		it("is locked with no date when no mortgage paycheck is set up", () => {
			const h = home();
			expect(h.numbers.mortgage).toMatchObject({ locked: true });
			expect(h.numbers.mortgage.lockedUntil).toBeUndefined();
			expect(tile(h, "mortgage")?.value).toBe("Locked until next month's first paycheck");
		});

		it("a Member sees the same tile: the pot, never the trust (the snapshot has no trust balance)", () => {
			const member = home({ ...open, viewerId: "morticia" }, tuesday);
			expect(tile(member, "mortgage")?.value).toBe("$725.00 of $1,500.00 · borrowable");
			expect(Object.keys(base).some((k) => /trust/i.test(k))).toBe(false);
		});
	});
});

describe("the balance chart", () => {
	it("has one point per forecast day, with the days below zero and under the cushion marked", () => {
		const s = withLedger({
			entries: [planned("big", "2026-12-05", -1_200_000), planned("pay", "2026-12-07", 1_300_000)],
		});
		const { chart } = home(s);
		expect(chart.points).toHaveLength(90);
		expect(chart.points.at(0)).toEqual({
			date: "2026-12-03",
			cents: 1_000_000,
			belowZero: false,
			underCushion: false,
		});
		expect(chart.points.at(2)).toEqual({
			date: "2026-12-05",
			cents: -200_000,
			belowZero: true,
			underCushion: true,
		});
		expect(chart.points.at(4)).toEqual({
			date: "2026-12-07",
			cents: 1_100_000,
			belowZero: false,
			underCushion: false,
		});
		expect(chart.points.at(-1)?.date).toBe("2027-03-02");
		expect(chart.todayIndex).toBe(0);
		expect(chart.cushionCents).toBe(50_000);
	});

	it("marks a balance of exactly zero and exactly the cushion as neither", () => {
		const zero = home(withLedger({ openingCents: 0 }, { cushionCents: 0 })).chart.points.at(0);
		expect(zero).toMatchObject({ cents: 0, belowZero: false, underCushion: false });
		const cushion = home(withLedger({ openingCents: 50_000 })).chart.points.at(0);
		expect(cushion).toMatchObject({ underCushion: false });
	});

	it("shades the clearing weekend (Sat, Sun, Mon) and names each bank holiday on its own", () => {
		const { bands } = home().chart;
		expect(bands.slice(0, 4)).toEqual([
			{ kind: "weekend", name: "Weekend", firstIndex: 2, lastIndex: 4, from: "2026-12-05", to: "2026-12-07" },
			{
				kind: "weekend",
				name: "Weekend",
				firstIndex: 9,
				lastIndex: 11,
				from: "2026-12-12",
				to: "2026-12-14",
			},
			{
				kind: "weekend",
				name: "Weekend",
				firstIndex: 16,
				lastIndex: 18,
				from: "2026-12-19",
				to: "2026-12-21",
			},
			{
				kind: "holiday",
				name: "Christmas Day",
				firstIndex: 22,
				lastIndex: 22,
				from: "2026-12-25",
				to: "2026-12-25",
			},
		]);
		// A Monday holiday ends the weekend band and is its own band; a weekday holiday joins nothing.
		const mlk = dashboardHome(base, new Date("2027-01-14T15:00:00Z")).chart.bands;
		expect(mlk.slice(0, 2)).toEqual([
			{ kind: "weekend", name: "Weekend", firstIndex: 2, lastIndex: 3, from: "2027-01-16", to: "2027-01-17" },
			{
				kind: "holiday",
				name: bankHolidayName(d("2027-01-18")),
				firstIndex: 4,
				lastIndex: 4,
				from: "2027-01-18",
				to: "2027-01-18",
			},
		]);
	});

	it("shades a first day that is a weekend day, and keeps back-to-back holidays apart", () => {
		// Sat Dec 5 is index 0; Sun and Mon join it.
		const sat = dashboardHome(base, new Date("2026-12-05T15:00:00Z")).chart.bands.at(0);
		expect(sat).toMatchObject({ firstIndex: 0, lastIndex: 2, kind: "weekend" });
		const names = home()
			.chart.bands.filter((b) => b.kind === "holiday")
			.map((b) => b.name);
		expect(names.slice(0, 2)).toEqual(["Christmas Day", "New Year's Day"]);
	});

	it("marks the paydays with their amounts, and the mortgage ones", () => {
		const s = withLedger({
			recurring: [...mortgagePaydays, monthly("gallery", "Gallery", 15, 145_000, false)],
		});
		expect(home(s).chart.paydays.slice(0, 3)).toEqual([
			{ index: 1, date: "2026-12-04", cents: 310_000, checks: 1, mortgage: true },
			{ index: 12, date: "2026-12-15", cents: 145_000, checks: 1, mortgage: false },
			{ index: 15, date: "2026-12-18", cents: 200_000, checks: 1, mortgage: true },
		]);
		expect(home().chart.paydays).toEqual([]);
	});

	it("gives the y-domain in whole cents: the balances, the cushion and zero, with 8% room each side", () => {
		expect(CHART_PADDING_PERCENT).toBe(8);
		const flat = home().chart;
		// A chart that never goes negative starts at 0, with the room (8% of 1,000,000 is 80,000 cents) only above.
		expect([flat.yMinCents, flat.yMaxCents]).toEqual([0, 1_080_000]);
		// Room rounds up to a whole cent: 8% of 1,000,001 is 80,000.08.
		const odd = home(withLedger({ openingCents: 1_000_001 })).chart;
		expect([odd.yMinCents, odd.yMaxCents]).toEqual([0, 1_080_002]);
		// A balance below zero and one above the highest cushion.
		const wide = home(
			withLedger({
				entries: [planned("big", "2026-12-05", -1_200_000), planned("pay", "2026-12-07", 1_300_000)],
			}),
		).chart;
		expect(wide.yMinCents).toBe(-200_000 - 104_000);
		expect(wide.yMaxCents).toBe(1_100_000 + 104_000);
	});

	it("keeps the cushion inside the domain when every balance is far above it", () => {
		const s = withLedger({ openingCents: 5_000_000 }, { cushionCents: 9_000_000 });
		const chart = home(s).chart;
		expect(chart.yMaxCents).toBe(9_000_000 + 720_000);
		expect(chart.yMinCents).toBe(0);
	});

	it("gives a flat chart a height", () => {
		const s = withLedger({ openingCents: 0 }, { cushionCents: 0 });
		const chart = home(s).chart;
		expect([chart.yMinCents, chart.yMaxCents]).toEqual([0, 108]);
	});

	it("is named by what it is and its range, so a screen reader isn't read a paragraph", () => {
		const chart = home().chart;
		expect(chart.summary).toBe("Checking balance, Thu, Dec 3 to Tue, Mar 2");
	});

	it("also gives its facts as a short list: today, lowest, highest, days below zero, days under the cushion", () => {
		expect(home().chart.stats).toEqual([
			{ key: "first", term: "Today ends at", cents: 1_000_000, date: "2026-12-03", day: "Thu, Dec 3" },
			{ key: "lowest", term: "Lowest", cents: 1_000_000, date: "2026-12-03", day: "Thu, Dec 3" },
			{ key: "highest", term: "Highest", cents: 1_000_000, date: "2026-12-03", day: "Thu, Dec 3" },
			{ key: "below", term: "Days below zero", count: "None", flagged: false },
			{ key: "cushion", term: "Days under the $500.00 cushion", count: "None", flagged: false },
		]);
		const s = withLedger({
			entries: [planned("big", "2026-12-05", -1_200_000), planned("pay", "2026-12-06", 1_300_000)],
		});
		const stats = home(s).chart.stats;
		expect(stats.at(0)).toMatchObject({ key: "first", cents: 1_000_000, day: "Thu, Dec 3" });
		expect(stats.at(1)).toMatchObject({ key: "lowest", cents: -200_000, day: "Sat, Dec 5" });
		expect(stats.at(2)).toMatchObject({ key: "highest", cents: 1_100_000, day: "Sun, Dec 6" });
		expect(stats.at(3)).toMatchObject({ key: "below", count: "1 day", flagged: true });
		expect(stats.at(4)).toMatchObject({ key: "cushion", count: "1 day", flagged: true });
		const two = withLedger({
			entries: [planned("big", "2026-12-05", -1_200_000), planned("pay", "2026-12-07", 1_300_000)],
		});
		expect(home(two).chart.stats.at(3)).toMatchObject({ count: "2 days" });
		expect(home(two).chart.stats.at(4)).toMatchObject({ count: "2 days" });
		const one = withLedger({
			entries: [planned("dip", "2026-12-05", -960_000), planned("back", "2026-12-06", 960_000)],
		});
		expect(home(one).chart.stats.at(3)).toMatchObject({ count: "None", flagged: false });
		expect(home(one).chart.stats.at(4)).toMatchObject({ count: "1 day", flagged: true });
	});

	it("takes the earliest day when two days tie for lowest or highest", () => {
		const s = withLedger({
			entries: [
				planned("down", "2026-12-05", -100_000),
				planned("up", "2026-12-06", 100_000),
				planned("down2", "2026-12-07", -100_000),
			],
		});
		const stats = home(s).chart.stats;
		expect(stats.at(1)).toMatchObject({ date: "2026-12-05" });
		expect(stats.at(2)).toMatchObject({ date: "2026-12-03" });
	});

	it("names only the days the chart draws, so a 30-day chart's lowest isn't from day 60", () => {
		const s = withLedger({ entries: [planned("late", "2027-01-20", -1_500_000)] });
		const whole = home(s);
		expect(whole.chart.stats.at(1)).toMatchObject({ key: "lowest", cents: -500_000 });
		expect(whole.charts[30].stats.at(1)).toMatchObject({ key: "lowest", cents: 1_000_000 });
		expect(whole.charts[30].summary).toContain(`to ${formatDay(addDays(whole.today, 29))}`);
	});
});

describe("the job-health line", () => {
	const health = (facts: JobHealthFacts, at = now, as = "gomez") =>
		home({ ...base, viewerId: as, freshness: facts }, at).jobHealth;

	it("is fine with a recent good pull: the line says when, and the Reconcile link is on for Admin", () => {
		expect(health(freshFacts)).toEqual({
			ok: true,
			icon: "check",
			text: "Bank: last good pull today, 5:00 AM",
			warnings: [],
			lastGood: { date: "2026-12-03", weekday: 4, hour: 5, minute: 0, daysAgo: 0 },
			hoursAgo: 5,
			reconcile: { label: "Reconcile", enabled: true },
		});
	});

	it("disables the Reconcile link for Member and says why in words", () => {
		expect(health(freshFacts, now, "morticia").reconcile).toEqual({
			label: "Reconcile",
			enabled: false,
			disabledReason: "Only Gomez can open the Reconcile page.",
		});
		expect(health(freshFacts, now, "morticia").ok).toBe(true);
	});

	it("warns at 26 hours and not at 25", () => {
		expect(JOB_HEALTH_MAX_HOURS).toBe(26);
		const at = (hours: number) => health({ ...freshFacts, lastLiveOkAt: now.getTime() - hours * HOUR });
		expect(at(25).ok).toBe(true);
		expect(at(25.9).ok).toBe(true);
		const late = at(26);
		expect(late).toMatchObject({
			ok: false,
			icon: "alert",
			warnings: ["No bank pull has worked in 26 hours."],
			hoursAgo: 26,
		});
		expect(late.text).toBe("No bank pull has worked in 26 hours. The last good pull yesterday, 8:00 AM.");
	});

	it("warns when the bank needs a new login", () => {
		expect(health({ ...freshFacts, needsReauth: true })).toMatchObject({
			ok: false,
			warnings: ["The bank connection needs a new login."],
		});
	});

	it("warns when reconcile is off or in dry-run", () => {
		expect(health({ ...freshFacts, mode: "off" }).warnings).toEqual([
			"Bank pulls are off (reconcile mode is off in Settings).",
		]);
		expect(health({ ...freshFacts, mode: "dry-run" }).warnings).toEqual([
			"Reconcile is in dry-run: it reports but writes nothing.",
		]);
		expect(health({ ...freshFacts, mode: "live" }).warnings).toEqual([]);
	});

	it("warns when nothing has ever worked, and has no last good pull to show", () => {
		const line = health({ mode: "live", needsReauth: false });
		expect(line).toMatchObject({
			ok: false,
			warnings: ["No bank pull has worked yet. Check the bank connection and the schedule."],
			text: "No bank pull has worked yet. Check the bank connection and the schedule.",
		});
		expect(line.lastGood).toBeUndefined();
		expect(line.hoursAgo).toBeUndefined();
	});

	it("warns when the latest pull failed after the last good one, not before it", () => {
		const good = now.getTime() - 2 * HOUR;
		expect(health({ ...freshFacts, lastLiveOkAt: good, lastFailedAt: good + HOUR }).warnings).toEqual([
			"The latest bank pull failed.",
		]);
		expect(health({ ...freshFacts, lastLiveOkAt: good, lastFailedAt: good - HOUR }).ok).toBe(true);
		expect(health({ ...freshFacts, lastLiveOkAt: good, lastFailedAt: good }).ok).toBe(true);
		expect(health({ mode: "live", needsReauth: false, lastFailedAt: good }).warnings).toEqual([
			"No bank pull has worked yet. Check the bank connection and the schedule.",
			"The latest bank pull failed.",
		]);
	});

	it("lists every warning that applies, in order, then the last good pull", () => {
		const line = health({
			mode: "dry-run",
			needsReauth: true,
			lastLiveOkAt: now.getTime() - 30 * HOUR,
			lastFailedAt: now.getTime() - HOUR,
		});
		expect(line.warnings).toEqual([
			"Reconcile is in dry-run: it reports but writes nothing.",
			"The bank connection needs a new login.",
			"No bank pull has worked in 30 hours.",
			"The latest bank pull failed.",
		]);
		expect(line.text.endsWith("The last good pull yesterday, 4:00 AM.")).toBe(true);
	});

	it("takes the latest good pull of any kind: a dry run after the last live run counts", () => {
		const live = now.getTime() - 40 * HOUR;
		const dry = now.getTime() - 2 * HOUR;
		expect(health({ ...freshFacts, mode: "live", lastLiveOkAt: live, lastGoodPullAt: dry }).hoursAgo).toBe(2);
		expect(health({ ...freshFacts, mode: "live", lastLiveOkAt: dry, lastGoodPullAt: live }).hoursAgo).toBe(2);
		expect(health({ mode: "dry-run", needsReauth: false, lastGoodPullAt: dry }).hoursAgo).toBe(2);
	});

	it("never shows negative hours when the last pull is stamped after now (a skewed clock)", () => {
		const line = health({ ...freshFacts, lastLiveOkAt: now.getTime() + 2 * HOUR });
		expect(line.hoursAgo).toBe(0);
		expect(line.ok).toBe(true);
	});

	it("words an older pull by the day: yesterday, then the date", () => {
		const text = (hours: number) =>
			health({ ...freshFacts, lastLiveOkAt: now.getTime() - hours * HOUR }).text;
		expect(text(20)).toBe("Bank: last good pull yesterday, 2:00 PM");
		expect(text(60)).toContain("last good pull Mon, Nov 30, 10:00 PM");
	});
});

describe("the job-health line for a Member", () => {
	const member = (facts: MemberFreshnessFacts, at = now) =>
		home({ ...base, viewerId: "morticia", freshness: facts }, at).jobHealth;
	const line = (hours: number, trouble = false) =>
		member({ trouble, lastLiveOkAt: now.getTime() - hours * HOUR });

	it("is a plain good line with nothing about when, how or why", () => {
		expect(line(5)).toEqual({
			ok: true,
			icon: "check",
			text: "Bank numbers are up to date.",
			warnings: [],
			reconcile: {
				label: "Reconcile",
				enabled: false,
				disabledReason: "Only Gomez can open the Reconcile page.",
			},
		});
	});
	it("says late from 26 hours, and stale from 36, and not a word more", () => {
		expect(line(25.9).ok).toBe(true);
		expect(line(26)).toMatchObject({
			ok: false,
			icon: "alert",
			text: "Bank numbers are a little late.",
			warnings: ["Bank numbers are a little late."],
		});
		expect(line(35.9).text).toBe("Bank numbers are a little late.");
		expect(line(36)).toMatchObject({
			ok: false,
			text: "Bank numbers may be out of date.",
			warnings: ["Bank numbers may be out of date."],
		});
	});
	it("says stale for trouble the server saw, or when no live run has worked yet", () => {
		expect(line(1, true).text).toBe("Bank numbers may be out of date.");
		expect(member({ trouble: false }).text).toBe("Bank numbers may be out of date.");
	});
	it("shows the same words when the Member is handed the full facts (the Admin's snapshot shape)", () => {
		const full: JobHealthFacts = {
			...freshFacts,
			mode: "dry-run",
			needsReauth: true,
			lastFailedAt: now.getTime(),
		};
		const shown = home({ ...base, viewerId: "morticia", freshness: full }).jobHealth;
		expect(shown.text).toBe("Bank numbers may be out of date.");
		expect(JSON.stringify(shown)).not.toMatch(/dry-run|login|failed|last good pull/i);
		expect(shown.lastGood).toBeUndefined();
		expect(shown.hoursAgo).toBeUndefined();
	});
	it("gives the Admin the same plain words when handed the small facts, with Reconcile on", () => {
		const line = home({
			...base,
			freshness: { trouble: false, lastLiveOkAt: now.getTime() - 30 * HOUR },
		}).jobHealth;
		expect(line).toEqual({
			ok: false,
			icon: "alert",
			text: "Bank numbers are a little late.",
			warnings: ["Bank numbers are a little late."],
			reconcile: { label: "Reconcile", enabled: true },
		});
	});
	it("never shows a Member the Settings problems", () => {
		const broken = {
			...base,
			viewerId: "morticia",
			freshness: { trouble: false, lastLiveOkAt: now.getTime() - HOUR },
		};
		const shown = home({
			...broken,
			ledger: { ...base.ledger },
			settingsProblems: ["x"],
		}).jobHealth;
		expect(shown.ok).toBe(true);
		expect(shown.warnings).toEqual([]);
	});
	it("keeps the Updated line and the stale banner working from the small facts", () => {
		const h = home({
			...base,
			viewerId: "morticia",
			freshness: { trouble: false, lastLiveOkAt: now.getTime() - 5 * HOUR },
		});
		expect(h.freshness.updated).toMatchObject({ date: "2026-12-03", hour: 5 });
		expect(h.banner).toBeUndefined();
		const old = home({
			...base,
			viewerId: "morticia",
			freshness: { trouble: false, lastLiveOkAt: now.getTime() - 40 * HOUR },
		});
		expect(old.banner).toEqual({ text: "Numbers may be out of date — ask Gomez." });
	});
});

describe("Settings problems on the Admin's job-health line", () => {
	const admin = (extra: Partial<DashboardSnapshot>, escrow = base.escrow) =>
		home({ ...base, ...extra, escrow }).jobHealth;
	const MISSING = ESCROW_MISSING;

	it("is quiet when the Escrow is a positive number of cents in force today", () => {
		expect(admin({}).warnings).toEqual([]);
		expect(admin({}, [{ from: d("2026-12-03"), cents: 1 }]).ok).toBe(true);
	});
	it("warns when there is no Escrow row at all", () => {
		const line = admin({}, []);
		expect(line).toMatchObject({ ok: false, icon: "alert", warnings: [MISSING] });
		expect(line.text).toBe(`${MISSING} The last good pull today, 5:00 AM.`);
	});
	it("warns when the amount is zero, or its row starts after today", () => {
		expect(admin({}, [{ from: d("2026-01-01"), cents: 0 }]).warnings).toEqual([MISSING]);
		expect(admin({}, [{ from: d("2026-12-04"), cents: 150_000 }]).warnings).toEqual([MISSING]);
	});
	it("judges the row in force today, not an older or a later one", () => {
		const rows = [
			{ from: d("2026-01-01"), cents: 150_000 },
			{ from: d("2026-12-01"), cents: 0 },
		];
		expect(admin({}, rows).warnings).toEqual([MISSING]);
		expect(admin({}, [...rows, { from: d("2026-12-03"), cents: 160_000 }]).warnings).toEqual([]);
	});
	it("adds the server's own Settings problems after it, and keeps the bank's warnings first", () => {
		const line = admin(
			{
				freshness: { ...freshFacts, mode: "off" },
				settingsProblems: ["The tag spellings list can't be read."],
			},
			[],
		);
		expect(line.warnings).toEqual([
			"Bank pulls are off (reconcile mode is off in Settings).",
			MISSING,
			"The tag spellings list can't be read.",
		]);
	});
});

describe("stale numbers", () => {
	const stale = { ...freshFacts, lastLiveOkAt: now.getTime() - 40 * HOUR };

	it("shows an amber banner, worded for who's looking, with the as-of day", () => {
		const admin = home(withLedger({}, { freshness: stale }));
		expect(admin.banner).toEqual({ text: "Numbers may be out of date." });
		expect(admin.freshness).toMatchObject({
			stale: true,
			reasons: ["live reconcile too old"],
			asOfText: "As of Tue, Dec 1",
		});
		const member = home(withLedger({}, { freshness: stale, viewerId: "morticia" }));
		expect(member.banner).toEqual({ text: "Numbers may be out of date — ask Gomez." });
	});

	it("has no banner when fresh, and the verdict still comes from the numbers", () => {
		expect(home().banner).toBeUndefined();
		expect(home().freshness).toMatchObject({ stale: false, reasons: [] });
		expect(home(withPay({}, { freshness: stale })).verdict.tone).toBe("good");
	});

	it("also says Updated for the last live run, as data", () => {
		expect(home().freshness.updated).toEqual({
			date: "2026-12-03",
			weekday: 4,
			hour: 5,
			minute: 0,
			daysAgo: 0,
		});
	});
});

describe("the needs-a-note line", () => {
	const venmo = (id: string, date: string, amountCents = -2_000): ForecastEntry => ({
		...planned(id, date, amountCents, "Venmo"),
		status: "posted",
	});

	it("is empty when nothing needs a note", () => {
		expect(home().needsNote).toEqual({ count: 0, text: "" });
	});

	it("names who can add them, one and many", () => {
		const one = home(withLedger({ entries: [venmo("a", "2026-11-28")] })).needsNote;
		expect(one).toEqual({
			count: 1,
			text: "1 Venmo payment needs a note — Morticia can add it on their own page.",
			partnerName: "Morticia",
		});
		const two = home(withLedger({ entries: [venmo("a", "2026-11-28"), venmo("b", "2026-12-01")] })).needsNote;
		expect(two.text).toBe("2 Venmo payments need a note — Morticia can add them on their own page.");
	});

	it("looks back 45 days, like Partner's page", () => {
		const s = withLedger({ entries: [venmo("in", "2026-10-19"), venmo("out", "2026-10-18")] });
		expect(home(s).needsNote.count).toBe(1);
	});

	it("tells Partner to add them on her own page", () => {
		const s = withLedger(
			{ entries: [venmo("a", "2026-11-28"), venmo("b", "2026-12-01")] },
			{ viewerId: "morticia" },
		);
		expect(home(s).needsNote.text).toBe("2 Venmo payments need a note — add them on your own page.");
		const one = withLedger({ entries: [venmo("a", "2026-11-28")] }, { viewerId: "morticia" });
		expect(home(one).needsNote.text).toBe("1 Venmo payment needs a note — add it on your own page.");
	});

	it("doesn't name a partner when the household has none", () => {
		const s = withLedger(
			{ entries: [venmo("a", "2026-11-28")] },
			{ people: [{ id: "gomez", name: "Gomez", role: "admin", avatar: null }] },
		);
		expect(home(s).needsNote).toEqual({ count: 1, text: "1 Venmo payment needs a note." });
	});
});

describe("Savings and Owed to family", () => {
	it("shows the household savings balance and when the bank updated it, in words and as data", () => {
		expect(home().savings).toEqual({
			status: "ok",
			cents: 840_000,
			asOf: { date: "2026-12-03", weekday: 4, hour: 7, minute: 0, daysAgo: 0 },
			text: "Savings: $8,400.00 · as of today, 7:00 AM",
		});
	});

	it("says so when savings isn't connected", () => {
		expect(home(withoutSavings).savings).toEqual({ status: "not set up", text: "Savings: not set up yet" });
	});

	it("shows the family-loan total in force today, desktop only", () => {
		const s = {
			...base,
			familyLoanOwed: [
				{ from: d("2026-01-01"), cents: 1_400_000 },
				{ from: d("2026-12-03"), cents: 1_300_000 },
				{ from: d("2026-12-04"), cents: 1_200_000 },
			],
		};
		expect(home(s).owedToFamily).toEqual({
			status: "ok",
			title: "Owed to family",
			cents: 1_300_000,
			balanceCents: -1_300_000,
			text: "Owed to family: −$13,000.00",
			desktopOnly: true,
		});
		// Entries a money movement reads as family loan in / payback move it from the day after the amount was typed.
		const moved = home({
			...base,
			familyLoanMoves: [
				{ date: d("2026-12-02"), cents: -25_000 },
				{ date: d("2026-12-09"), cents: 10_000 },
			],
		});
		expect(moved.owedToFamily).toMatchObject({
			cents: 1_275_000,
			balanceCents: -1_275_000,
			text: "Owed to family: \u2212$12,750.00",
		});
		expect(home({ ...base, familyLoanOwed: [] }).owedToFamily).toEqual({
			status: "not set up",
			title: "Owed to family",
			text: "Owed to family: not set up yet",
			desktopOnly: true,
		});
	});

	it("names the lender from the optional setting, and says family without one (a blank or spaces is none)", () => {
		const owed = (name: string | undefined) =>
			home({
				...base,
				familyLoanOwed: [{ from: d("2026-01-01"), cents: 1_300_000 }],
				...(name === undefined ? {} : { familyLenderName: name }),
			}).owedToFamily;
		expect(owed("Uncle Fester")).toMatchObject({
			title: "Owed to Uncle Fester",
			text: "Owed to Uncle Fester: \u2212$13,000.00",
			balanceCents: -1_300_000,
		});
		expect(owed("  Uncle Fester  ").title).toBe("Owed to Uncle Fester");
		expect(owed(undefined).title).toBe("Owed to family");
		expect(owed("").title).toBe("Owed to family");
		expect(owed("   ").title).toBe("Owed to family");
		expect(owedTitle("Aunt Hester")).toBe("Owed to Aunt Hester");
		const none = home({ ...base, familyLoanOwed: [], familyLenderName: "Uncle Fester" }).owedToFamily;
		expect(none).toMatchObject({ status: "not set up", title: "Owed to Uncle Fester" });
		expect(none.text).toBe("Owed to Uncle Fester: not set up yet");
	});

	it("reads a credit (more paid back than was owed) as the family owing the household: green, no sign, never a debt", () => {
		const credit = (name: string | undefined, paidBack: number) =>
			home({
				...base,
				familyLoanOwed: [{ from: d("2026-01-01"), cents: 1_300_000 }],
				familyLoanMoves: [{ date: d("2026-12-02"), cents: -paidBack }],
				...(name === undefined ? {} : { familyLenderName: name }),
			}).owedToFamily;
		// $13,000.00 owed, $13,250.00 paid back: the household is $250.00 ahead.
		expect(credit("Uncle Fester", 1_325_000)).toEqual({
			status: "ok",
			title: "Uncle Fester owes the household",
			cents: -25_000,
			balanceCents: 25_000,
			text: "Uncle Fester owes the household: $250.00",
			desktopOnly: true,
		});
		expect(credit(undefined, 1_325_000)).toMatchObject({
			title: "Family owes the household",
			text: "Family owes the household: $250.00",
		});
		expect(credit("   ", 1_325_000).title).toBe("Family owes the household");
		// One cent either side of paid off: a debt of one cent is red, a credit of one cent is green.
		expect(credit("Uncle Fester", 1_299_999)).toMatchObject({
			title: "Owed to Uncle Fester",
			text: "Owed to Uncle Fester: \u2212$0.01",
		});
		expect(credit("Uncle Fester", 1_300_001)).toMatchObject({
			title: "Uncle Fester owes the household",
			text: "Uncle Fester owes the household: $0.01",
		});
		// Exactly paid off: neutral, still "Owed to", no sign.
		expect(credit("Uncle Fester", 1_300_000)).toMatchObject({
			title: "Owed to Uncle Fester",
			cents: 0,
			balanceCents: 0,
			text: "Owed to Uncle Fester: $0.00",
		});
		expect(owedTitle("Aunt Hester", -1)).toBe("Aunt Hester owes the household");
		expect(owedTitle("Aunt Hester", 0)).toBe("Owed to Aunt Hester");
		expect(owedTitle(undefined, -1)).toBe("Family owes the household");
	});

	it("shows both to a Member as they are", () => {
		const member = home({ ...base, viewerId: "morticia" });
		expect(member.savings.text).toBe("Savings: $8,400.00 · as of today, 7:00 AM");
		expect(member.owedToFamily.text).toBe("Owed to family: −$13,000.00");
	});
});

describe("the envelopes and the Add a charge form", () => {
	const s = withLedger({
		envelopes: [weekly("groceries", "Groceries", 22_500), weekly("shopping", "Shopping", 9_000)],
		entries: [
			{
				...planned("g", "2026-12-02", -30_000),
				status: "posted",
				parts: [{ envelopeId: "groceries", cents: 30_000 }],
			},
		],
	});

	it("has Partner's envelope cards, over ones included", () => {
		expect(home(s).envelopes.cards.map((c) => [c.name, c.big, c.small])).toEqual([
			["Groceries", "−$75.00 left", "of $225.00"],
			["Shopping", "$90.00 left", "of $90.00"],
		]);
		expect(home(s).envelopes.more).toEqual([]);
	});

	it("carries the Open total of the cards: the over-spent envelope holds back nothing", () => {
		expect(home(s).envelopes).toMatchObject({ openCents: 9_000, openText: "$90.00" });
		expect(home({ ...s, viewerId: "morticia" }).envelopes.openCents).toBe(9_000);
	});

	it("gives the form its limits, options and owner (the person adding it)", () => {
		const form = home(s).addCharge;
		expect(form).toMatchObject({
			defaultDate: "2026-12-03",
			pickDay: { min: "2026-11-05", max: "2027-04-02" },
			noteMaxLength: 100,
			ownerId: "gomez",
			ownerName: "Gomez",
		});
		expect(form.envelopeOptions).toEqual([
			{ value: "", label: "No envelope" },
			{ value: "groceries", label: "Groceries" },
			{ value: "shopping", label: "Shopping" },
		]);
		expect(home({ ...s, viewerId: "morticia" }).addCharge).toMatchObject({
			ownerId: "morticia",
			ownerName: "Morticia",
		});
	});

	it("knows who's looking and who the admin is", () => {
		expect(home(s).viewer).toEqual({ id: "gomez", name: "Gomez", isAdmin: true });
		expect(home({ ...s, viewerId: "morticia" }).viewer).toEqual({
			id: "morticia",
			name: "Morticia",
			isAdmin: false,
		});
		expect(home(s).admin).toEqual({ id: "gomez", name: "Gomez" });
		expect(home(s).today).toBe("2026-12-03");
	});
});

describe("private envelopes in the Add a charge form", () => {
	const secret: Envelope = { ...weekly("secret", "Surprise", 5_000), private: true, builtIn: false };
	const s = withLedger({ envelopes: [weekly("groceries", "Groceries", 22_500), secret] });
	const charge = { amountCents: 1_000, note: "shoes", date: "2026-12-03", envelopeId: "secret" };

	it("offers another person's private envelope to no one but its creator", () => {
		const labels = (v: DashboardSnapshot) => home(v).addCharge.envelopeOptions.map((o) => o.label);
		expect(labels({ ...s, viewerId: "morticia" })).toEqual(["No envelope", "Groceries"]);
		expect(labels(s)).toEqual(["No envelope", "Groceries", "Surprise"]);
		// Its card still shows for the other person, as Private.
		expect(home({ ...s, viewerId: "morticia" }).envelopes.cards.map((c) => c.name)).toContain("Private");
	});

	it("refuses to add a charge to it for anyone else, as an unknown envelope", () => {
		expect(dashboardAddCharge({ ...s, viewerId: "morticia" }, charge, now)).toEqual({
			kind: "problem",
			problems: ["Pick one of the envelopes, or No envelope."],
		});
		expect(dashboardAddCharge(s, charge, now)).toMatchObject({ kind: "write" });
	});
});

describe("Add a charge", () => {
	const s = withLedger({
		envelopes: [weekly("groceries", "Groceries", 22_500), weekly("shopping", "Shopping", 9_000)],
	});
	const charge = { amountCents: 4_000, note: "shoes", date: "2026-12-03" };

	it("writes the entry as the person adding it, Charged for today", () => {
		const result = dashboardAddCharge(s, charge, now);
		expect(result).toMatchObject({
			kind: "write",
			message: 'Added $40.00 for "shoes" on Thu, Dec 3.',
			plan: {
				entry: {
					date: "2026-12-03",
					amountCents: -4_000,
					note: "shoes",
					status: "charged",
					ownerId: "gomez",
					createdBy: "gomez",
					parts: [],
				},
			},
		});
		const member = dashboardAddCharge({ ...s, viewerId: "morticia" }, charge, now);
		expect(member).toMatchObject({ kind: "write", plan: { entry: { ownerId: "morticia" } } });
	});

	it("takes the amount as typed, with no sales tax added, whatever the household's rate is (MR-182)", () => {
		const result = dashboardAddCharge({ ...s, salesTaxPlace: "lincoln-ne" }, charge, now);
		expect(result).toMatchObject({
			kind: "write",
			message: 'Added $40.00 for "shoes" on Thu, Dec 3.',
			plan: { entry: { amountCents: -4_000 }, price: { kind: "none", totalCents: 4_000 } },
		});
	});

	it("is Planned for a later day, and takes an envelope", () => {
		const result = dashboardAddCharge(s, { ...charge, date: "2026-12-08", envelopeId: "shopping" }, now);
		expect(result).toMatchObject({
			kind: "write",
			plan: {
				entry: {
					status: "planned",
					envelopeId: "shopping",
					parts: [{ envelopeId: "shopping", cents: 4_000 }],
				},
			},
			message: 'Added $40.00 for "shoes" on Tue, Dec 8 to Shopping.',
		});
	});

	it("does no spend check: it writes what would have been a No", () => {
		const huge = dashboardAddCharge(s, { ...charge, amountCents: 900_000 }, now);
		expect(huge.kind).toBe("write");
		// And an envelope that's over doesn't offer a pull or block it.
		const over = dashboardAddCharge(s, { ...charge, amountCents: 30_000, envelopeId: "groceries" }, now);
		expect(over).toMatchObject({ kind: "write" });
		expect(over.kind === "write" ? over.plan.move : "x").toBeUndefined();
	});

	it("writes no move even when asked for a pull", () => {
		const sneaky = {
			...charge,
			amountCents: 30_000,
			envelopeId: "groceries",
			pull: { fromEnvelopeId: "shopping", cents: 7_500 },
		};
		const result = dashboardAddCharge(s, sneaky, now);
		expect(result.kind === "write" ? result.plan.move : "x").toBeUndefined();
	});

	it("takes an owner tag from the note", () => {
		const result = dashboardAddCharge(s, { ...charge, note: "gift #morticia" }, now);
		expect(result).toMatchObject({
			kind: "write",
			plan: { entry: { ownerId: "morticia", createdBy: "gomez" } },
		});
	});

	it("explains what's wrong in plain words and writes nothing", () => {
		expect(dashboardAddCharge(s, { ...charge, note: "" }, now)).toEqual({
			kind: "problem",
			problems: ["Add a short note first, so you know what it was."],
		});
		expect(dashboardAddCharge(s, { ...charge, amountCents: 0 }, now)).toEqual({
			kind: "problem",
			problems: ["Enter an amount greater than zero, like 12.50."],
		});
		expect(dashboardAddCharge(s, { ...charge, date: "2025-01-01" }, now)).toEqual({
			kind: "problem",
			problems: ["That day is too far back to add here."],
		});
		expect(dashboardAddCharge(s, { ...charge, envelopeId: "nope" }, now)).toEqual({
			kind: "problem",
			problems: ["Pick one of the envelopes, or No envelope."],
		});
	});

	it("applies the snapshot's size limit", () => {
		const capped = { ...s, sanityCapCents: 500_000 };
		expect(dashboardAddCharge(capped, { ...charge, amountCents: 500_000 }, now).kind).toBe("problem");
		expect(dashboardAddCharge(capped, { ...charge, amountCents: 499_999 }, now).kind).toBe("write");
	});
});

describe("the snapshot", () => {
	it("is plain JSON", () => {
		expect(JSON.parse(JSON.stringify(base))).toEqual(base);
		expect(JSON.parse(JSON.stringify(home()))).toEqual(home());
	});

	it("needs a viewer who is in the household", () => {
		expect(() => home({ ...base, viewerId: "pugsley" })).toThrow("no person pugsley");
	});
});

describe("the Insights widgets in the layout", () => {
	const startState = (role: "admin" | "member", mode: "wide" | "phone") =>
		dashboardLayout(role, mode)
			.filter((w) => w.id.startsWith("insights-"))
			.map((w) => [w.id, w.hidden]);

	it("puts Highlights on for the admin and leaves the other five under Hidden cards, on both screens", () => {
		for (const mode of ["wide", "phone"] as const) {
			expect(startState("admin", mode)).toEqual([
				["insights-highlights", false],
				["insights-month", true],
				["insights-envelopes", true],
				["insights-stores", true],
				["insights-trend", true],
				["insights-tags", true],
			]);
		}
	});

	it("starts a Member with Highlights on, and the other five Insights widgets under Hidden cards", () => {
		for (const mode of ["wide", "phone"] as const) {
			expect(startState("member", mode).map(([, hidden]) => hidden)).toEqual([
				false,
				true,
				true,
				true,
				true,
				true,
			]);
		}
		expect(widgetAllowed("insights-highlights", "member")).toBe(true);
	});

	it("keeps the cards that existed as they were: only Owed to family starts hidden, on a phone", () => {
		const hidden = (role: "admin" | "member", mode: "wide" | "phone") =>
			dashboardLayout(role, mode)
				.filter(
					(w) => w.hidden && !w.id.startsWith("insights-") && w.id !== "year-review" && w.id !== "week-ahead",
				)
				.map((w) => w.id);
		expect(hidden("admin", "wide")).toEqual([]);
		expect(hidden("admin", "phone")).toEqual(["owed-to-family"]);
		expect(hidden("member", "phone")).toEqual(["owed-to-family"]);
	});
});
