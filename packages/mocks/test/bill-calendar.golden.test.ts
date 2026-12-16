/**
 * The bill calendar for the Addams household, as of Thu Dec 3 at 10:00: the worked examples the page's words stand on. The
 * forecast covers Dec 3 to Mar 2 (90 days), so December is partly before it and March partly after it.
 */

import { describe, expect, it } from "vitest";
import { billCalendar } from "@home-budget/core";
import { demoNow, partnerSnapshot } from "../src/index.ts";

const snap = partnerSnapshot("morticia");

describe("the Addams bill calendar", () => {
	it("December: eleven bills, what comes in, and the lowest day is today", () => {
		const cal = billCalendar(snap, demoNow, "2026-12");
		expect(cal.coverage).toBe("partial");
		expect(cal.count).toBe(11);
		expect(cal.totalCents).toBe(-259_650);
		expect(cal.incomeCents).toBe(1_075_000);
		expect(cal.lowest).toEqual({ date: "2026-12-03", cents: 544_750, level: "ok" });
		const dec4 = cal.days.at(3);
		expect(dec4?.bills.map((b) => [b.name, b.amountCents])).toEqual([["Mortgage set-aside", -72_500]]);
		expect(dec4?.income.map((i) => [i.name, i.amountCents])).toEqual([["Gomez's dividends", 310_000]]);
		expect(dec4?.endingCents).toBe(758_840);
		const dec31 = cal.days.at(30);
		expect(dec31?.bills.map((b) => b.amountCents)).toEqual([-72_500, -9_800]);
		expect(cal.days.slice(0, 2).map((x) => x.state)).toEqual(["past", "past"]);
		expect(cal.previous).toBeUndefined();
		expect(cal.next).toBe("2027-01");
	});

	it("January is fully inside the forecast", () => {
		const cal = billCalendar(snap, demoNow, "2027-01");
		expect(cal.coverage).toBe("full");
		expect(cal.count).toBe(11);
		expect(cal.totalCents).toBe(-185_649);
		expect(cal.incomeCents).toBe(765_000);
		expect(cal.lowest).toEqual({ date: "2027-01-10", cents: 1_138_691, level: "ok" });
	});

	it("March holds only its first two days of forecast, April is beyond it with no numbers", () => {
		const march = billCalendar(snap, demoNow, "2027-03");
		expect(march.coverage).toBe("partial");
		expect(march.days.filter((x) => x.state === "forecast").map((x) => x.date)).toEqual([
			"2027-03-01",
			"2027-03-02",
		]);
		expect(march.lowest).toEqual({ date: "2027-03-02", cents: 2_023_893, level: "ok" });
		const april = billCalendar(snap, demoNow, "2027-04");
		expect(april.coverage).toBe("beyond");
		expect(april.count).toBe(0);
		expect(april.lowest).toBeUndefined();
		expect(april.days.every((x) => x.endingCents === undefined)).toBe(true);
		expect(april.next).toBeUndefined();
	});

	it("the admin and the member read the same month", () => {
		const gomez = billCalendar(partnerSnapshot("gomez"), demoNow, "2026-12");
		const morticia = billCalendar(snap, demoNow, "2026-12");
		expect(gomez.count).toBe(morticia.count);
		expect(gomez.totalCents).toBe(morticia.totalCents);
		expect(gomez.days.map((x) => x.endingCents)).toEqual(morticia.days.map((x) => x.endingCents));
	});

	it("a lower opening balance makes today below zero, or under the cushion", () => {
		const lower = (cents: number) => ({
			...snap,
			ledger: { ...snap.ledger, openingCents: snap.ledger.openingCents - cents },
		});
		const bad = billCalendar(lower(560_000), demoNow, "2026-12");
		expect(bad.lowest).toEqual({ date: "2026-12-03", cents: -15_250, level: "below-zero" });
		expect(bad.days.filter((x) => x.level === "below-zero").map((x) => x.date)).toEqual(["2026-12-03"]);
		const tight = billCalendar(lower(540_000), demoNow, "2026-12");
		expect(tight.lowest).toEqual({ date: "2026-12-03", cents: 4_750, level: "under-cushion" });
		expect(tight.days.filter((x) => x.level === "under-cushion").map((x) => x.date)).toEqual(["2026-12-03"]);
	});
});
