/**
 * The admin's dashboard for the Addams household. Gomez (admin) is using it as of Thu Dec 3 at 10:00, the day before the
 * month's first mortgage paycheck, so the mortgage window is locked; Tue Dec 8 is an open day. Each state the page
 * shows has a worked example here. The numbers are the same ones the 90-day forecast's golden series holds.
 */

import { describe, expect, it } from "vitest";
import {
	dashboardAddCharge,
	dashboardHome,
	parseIsoDate,
	type DashboardSnapshot,
	type PartnerSnapshot,
} from "@home-budget/core";
import {
	badSnapshot,
	dashboardSnapshot,
	demoNow,
	emptySnapshot,
	overSnapshot,
	staleSnapshot,
	tightSnapshot,
	unlockedNow,
	unlockedSnapshot,
	withDashboardFacts,
} from "../src/index.ts";
import { forecastGolden } from "./forecast-golden.ts";

const gomez = dashboardSnapshot("gomez");
const morticia = dashboardSnapshot("morticia");
const as = (s: DashboardSnapshot, change: (p: PartnerSnapshot) => PartnerSnapshot) =>
	withDashboardFacts(change(s));
const tile = (h: ReturnType<typeof dashboardHome>, id: string) => h.tiles.find((t) => t.id === id);

describe("a locked day (Thu Dec 3)", () => {
	const h = dashboardHome(gomez, demoNow);

	it("is okay, with the tiles worked by hand", () => {
		expect(h.verdict).toEqual({
			tone: "good",
			headline: "You're okay",
			icon: "check",
			reason: "Never below zero through Tue, Mar 2.",
			belowZeroDays: 0,
			underCushionDays: 0,
		});
		// The bank's posted balance is 6,124.00; today ends at 5,447.50 after what hasn't posted and the custom envelopes' reserves
		// (the weekly ones are held on Friday).
		expect(h.numbers).toMatchObject({ checkingCents: 544_750, inBankCents: 612_400 });
		expect(h.tiles.map((t) => [t.id, t.value, t.sub])).toEqual([
			["checking", "$5,447.50", "In the bank: $6,124.00"],
			["scariest", "$5,447.50", "Thu, Dec 3"],
			["next-payday", "Fri, Dec 4", "$3,100.00"],
			["mortgage", "Locked until Fri, Dec 4", ""],
		]);
		expect(tile(h, "mortgage")?.icon).toBe("lock");
		expect(h.numbers.mortgage).toEqual({
			locked: true,
			lockedUntil: "2026-12-04",
			potCents: 0,
			targetCents: 150_000,
		});
	});

	it("draws the forecast's own 90 days", () => {
		expect(h.chart.points.map((p) => [p.date, p.cents])).toEqual(forecastGolden);
		expect(h.chart.cushionCents).toBe(50_000);
	});

	it("shades the weekends and the two holidays, and marks the paydays", () => {
		const names = h.chart.bands.map((b) => `${b.name} ${b.from}`);
		expect(names.slice(0, 5)).toEqual([
			"Weekend 2026-12-05",
			"Weekend 2026-12-12",
			"Weekend 2026-12-19",
			"Christmas Day 2026-12-25",
			"Weekend 2026-12-26",
		]);
		expect(h.chart.paydays.slice(0, 4).map((p) => [p.date, p.cents, p.mortgage])).toEqual([
			["2026-12-04", 310_000, true],
			["2026-12-15", 145_000, false],
			["2026-12-18", 310_000, true],
			["2026-12-31", 310_000, true],
		]);
		expect(h.chart.todayIndex).toBe(0);
	});

	it("has the job-health line, the note line, Savings and Owed to family", () => {
		expect(h.jobHealth).toMatchObject({
			ok: true,
			text: "Bank: last good pull today, 5:00 AM",
			reconcile: { enabled: true },
		});
		expect(h.needsNote.text).toBe("2 Venmo payments need a note — Morticia can add them on their own page.");
		expect(h.savings.text).toBe("Savings: $8,400.00 · as of today, 7:00 AM");
		expect(h.owedToFamily.text).toBe("Owed to Uncle Fester: −$13,000.00");
		expect(h.envelopes.cards.map((c) => c.big)).toEqual(["$127.60 left", "$58.00 left", "$48.50 left"]);
	});
});

describe("an unlocked day (Tue Dec 8)", () => {
	const h = dashboardHome(unlockedSnapshot(gomez), unlockedNow);

	it("shows the pot against the escrow target: the Dec 4 set-aside is in it", () => {
		expect(tile(h, "mortgage")).toMatchObject({ value: "$725.00 of $1,500.00 · borrowable", sub: "" });
		expect(h.numbers.mortgage.locked).toBe(false);
		expect(h.banner).toBeUndefined();
		expect(h.jobHealth.ok).toBe(true);
	});

	it("looks ahead from Dec 8: the next payday is Morticia's on the 15th, the scariest day is Dec 13", () => {
		expect(tile(h, "next-payday")).toMatchObject({ value: "Tue, Dec 15", sub: "$1,450.00" });
		expect(tile(h, "scariest")).toMatchObject({ value: "$7,387.50", sub: "Sun, Dec 13" });
	});

	it("is locked again from the last December paycheck (Thu Dec 31, the Jan 1 one paid early)", () => {
		const late = new Date("2026-12-31T15:00:00Z");
		const s = as(gomez, (x) => ({
			...x,
			freshness: {
				...x.freshness,
				lastLiveOkAt: late.getTime() - 5 * 3_600_000,
				bankDate: parseIsoDate("2026-12-30"),
			},
		}));
		const h2 = dashboardHome(s, late);
		expect(tile(h2, "mortgage")?.value).toBe("Locked until Fri, Jan 15");
		// Only the Dec 4 set-aside is in the pot: the one paid on Dec 31 is January's (the paycheck was scheduled for
		// Jan 1), so December ends at $725.00, not $1,450.00.
		expect(h2.numbers.mortgage.potCents).toBe(72_500);
	});
});

describe("the verdicts", () => {
	it("tight: one day below zero, today", () => {
		const h = dashboardHome(as(gomez, tightSnapshot), demoNow);
		expect(h.verdict).toEqual({
			tone: "tight",
			headline: "It's tight",
			icon: "alert",
			reason: "Below zero 1 day from today on. Lowest is −$152.50 on Thu, Dec 3.",
			belowZeroDays: 1,
			underCushionDays: 1,
		});
		expect(tile(h, "scariest")?.value).toBe("−$152.50");
		expect(h.chart.points.filter((p) => p.belowZero).map((p) => p.date)).toEqual(["2026-12-03"]);
	});

	it("bad: below zero until the 15th is paid", () => {
		const h = dashboardHome(as(gomez, badSnapshot), demoNow);
		expect(h.verdict).toMatchObject({ tone: "bad", headline: "Not okay", icon: "cross", belowZeroDays: 15 });
		expect(h.verdict.reason).toBe("Below zero 15 days from today on. Lowest is −$3,552.50 on Thu, Dec 3.");
		const last = h.chart.points.filter((p) => p.belowZero).at(-1);
		expect(last?.date).toBe("2026-12-17");
		// The y-domain reaches below the lowest day.
		expect(h.chart.yMinCents).toBeLessThan(-355_250);
	});
});

describe("the empty household (no paycheck, nothing to count on)", () => {
	it("has nothing to judge: no 'Not okay' from bills alone, and the page still has its numbers", () => {
		const h = dashboardHome(as(gomez, emptySnapshot), demoNow);
		expect(h.verdict).toMatchObject({
			tone: "neutral",
			headline: "Nothing to judge yet",
			icon: "question",
			noVerdict: "no-paycheck",
		});
		expect(h.verdict.reason).toBe(
			"No paycheck is set up yet, so there is nothing to judge. The chart shows only what is already planned.",
		);
		expect(tile(h, "next-payday")?.value).toBe("None set up yet");
		expect(h.chart.points).toHaveLength(90);
	});
});

describe("over-spent (Groceries)", () => {
	it("shows the envelope over, as Partner's page does, and still adds a charge", () => {
		const s = as(gomez, overSnapshot);
		const h = dashboardHome(s, demoNow);
		expect(h.envelopes.cards.at(0)).toMatchObject({ name: "Groceries", status: "over", big: "−$12.40 left" });
		const result = dashboardAddCharge(
			s,
			{ amountCents: 3_000, note: "snacks", date: "2026-12-03", envelopeId: "groceries" },
			demoNow,
		);
		expect(result).toMatchObject({ kind: "write", plan: { entry: { ownerId: "gomez" } } });
		expect(result.kind === "write" ? result.plan.move : "x").toBeUndefined();
	});
});

describe("stale numbers", () => {
	const h = dashboardHome(as(gomez, staleSnapshot), demoNow);

	it("shows the banner and the job-health warning, dims the tiles, keeps the numbers", () => {
		expect(h.banner).toEqual({ text: "Numbers may be out of date." });
		expect(h.freshness).toMatchObject({ stale: true, asOfText: "As of Tue, Dec 1" });
		expect(h.jobHealth).toMatchObject({
			ok: false,
			icon: "alert",
			text: "No bank pull has worked in 40 hours. The last good pull Tue, Dec 1, 6:00 PM.",
		});
		expect(h.tiles.every((t) => t.dimmed)).toBe(true);
		expect(tile(h, "checking")?.value).toBe("$5,447.50");
	});

	it("tells Partner to ask Gomez", () => {
		const m = dashboardHome(as(morticia, staleSnapshot), demoNow);
		expect(m.banner).toEqual({ text: "Numbers may be out of date — ask Gomez." });
	});
});

describe("nothing set up yet", () => {
	it("has no payday, no note line, and a mortgage tile that is locked with no date", () => {
		const h = dashboardHome(as(gomez, emptySnapshot), demoNow);
		expect(tile(h, "next-payday")).toMatchObject({ value: "None set up yet", sub: "" });
		expect(h.needsNote.count).toBe(0);
		expect(tile(h, "mortgage")?.value).toBe("Locked until next month's first paycheck");
	});
});

describe("Partner opening the dashboard (the Member variant)", () => {
	const h = dashboardHome(morticia, demoNow);

	it("sees the same page: the pot as the mortgage tile, Savings and Owed to family", () => {
		expect(h.viewer).toEqual({ id: "morticia", name: "Morticia", isAdmin: false });
		expect(h.tiles.map((t) => [t.id, t.value])).toEqual(
			dashboardHome(gomez, demoNow).tiles.map((t) => [t.id, t.value]),
		);
		expect(h.savings.status).toBe("ok");
		expect(h.owedToFamily.status).toBe("ok");
		expect(h.layouts.wide.find((w) => w.id === "owed-to-family")).toMatchObject({
			id: "owed-to-family",
			hidden: false,
			shown: true,
		});
		// On a phone the card is there to be added.
		expect(h.layouts.phone.find((w) => w.id === "owed-to-family")).toMatchObject({ hidden: true });
	});

	it("has the Reconcile link, disabled, with the reason in words", () => {
		expect(h.jobHealth.reconcile).toEqual({
			label: "Reconcile",
			enabled: false,
			disabledReason: "Only Gomez can open the Reconcile page.",
		});
	});

	it("is asked to add the Venmo notes on her own page, and never sees Gomez's private envelope", () => {
		expect(h.needsNote.text).toBe("2 Venmo payments need a note — add them on your own page.");
		expect(JSON.stringify(h)).not.toContain("train set");
		expect(h.envelopes.more.map((c) => c.name)).toEqual(["Private", "Uncle Fester's gift"]);
		expect(JSON.stringify(morticia)).not.toMatch(/trust/i);
		const g = dashboardHome(gomez, demoNow);
		expect(g.envelopes.more.map((c) => c.name)).toEqual(["Gomez's train set", "Uncle Fester's gift"]);
	});

	it("keeps Gomez's private envelope out of Morticia's add-a-charge options and refuses it", () => {
		const labels = (v: ReturnType<typeof dashboardHome>) => v.addCharge.envelopeOptions.map((o) => o.label);
		expect(labels(h)).toEqual(["No envelope", "Groceries", "Shopping", "Eating out", "Uncle Fester's gift"]);
		expect(labels(dashboardHome(gomez, demoNow))).toContain("Gomez's train set");
		for (const envelopeId of ["private-1", "trains"]) {
			expect(
				dashboardAddCharge(
					morticia,
					{ amountCents: 1_500, note: "paint", date: "2026-12-03", envelopeId },
					demoNow,
				),
			).toEqual({ kind: "problem", problems: ["Pick one of the envelopes, or No envelope."] });
		}
	});

	it("adds a charge as Morticia", () => {
		const result = dashboardAddCharge(
			morticia,
			{ amountCents: 1_500, note: "paint", date: "2026-12-03" },
			demoNow,
		);
		expect(result).toMatchObject({
			kind: "write",
			plan: { entry: { ownerId: "morticia", createdBy: "morticia" } },
		});
	});
});
