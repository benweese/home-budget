import { describe, expect, test } from "vitest";
import { computeFlags, flagsFor } from "@home-budget/core";
import { flagsInput, flagsToday } from "../src/flags.ts";
import { recurringRecords } from "../src/recurring.ts";

describe("the demo's flags", () => {
	const raised = computeFlags(flagsInput());
	const of = (rule: string) => raised.filter((f) => f.rule === rule);

	test("plant one flag of every kind, and nothing for the near-misses", () => {
		expect(new Set(raised.map((f) => f.rule))).toEqual(
			new Set([
				"big-charge",
				"double-charge",
				"new-subscription",
				"price-up",
				"missing-bill",
				"probably-ended",
				"envelope-pace",
				"look-later",
				"large-deposit",
			]),
		);
		expect(of("double-charge").map((f) => f.name)).toEqual(["Crypt Coffee Cart"]);
		expect(of("new-subscription").map((f) => f.name)).toEqual(["Ghoulflix"]);
		expect(of("price-up").map((f) => f.name)).toEqual(["Gargoyle Gazette"]);
		expect(of("missing-bill").map((f) => f.name)).toEqual(["Moat cleaning"]);
		// MR-401: the refund nobody expected, not the annuity that pays the same amount each month.
		expect(of("large-deposit").map((f) => f.name)).toEqual(["Crypt Revenue Refund"]);
		expect(raised.some((f) => f.name === "Gargoyle Annuity")).toBe(false);
		expect(of("probably-ended").map((f) => f.name)).toEqual(["Vulture club dues"]);
		// The two Moat Cleaners lines are a day apart for different amounts: neither a double charge nor a big one.
		expect(raised.some((f) => f.name === "Moat Cleaners")).toBe(false);
		// Pugsley's allowance is a transfer, not a bill that can go missing.
		expect(raised.some((f) => f.name === "Pugsley's allowance")).toBe(false);
	});

	test("one big charge is a Ledger line, one is Morticia's Private one", () => {
		const big = of("big-charge");
		expect(big.map((f) => f.privateOwners)).toEqual([["morticia"], []]);
		expect(big.at(1)?.subject.entryIds).toEqual(["led-043"]);
	});

	test("the same input gives the same flags, with the same ids", () => {
		expect(computeFlags(flagsInput()).map((f) => f.id)).toEqual(raised.map((f) => f.id));
	});

	test("Gomez sees the Private one as an amount with no name; Morticia sees it all", () => {
		const options = {
			dismissed: new Set<string>(),
			now: new Date("2026-12-03T15:00:00Z"),
			timeZone: "America/New_York",
		};
		const gomez = flagsFor(raised, { ...options, viewerIsAdmin: true, viewerId: "gomez" });
		const morticia = flagsFor(raised, { ...options, viewerIsAdmin: false, viewerId: "morticia" });
		expect(gomez.today).toBe(flagsToday);
		const hidden = gomez.flags.find((f) => f.hidden);
		expect(hidden?.amountCents).toBe(-21_000);
		expect(hidden?.name).toBeUndefined();
		expect(JSON.stringify(gomez)).not.toContain("Hemlock");
		expect(morticia.flags.find((f) => f.amountCents === -21_000)?.name).toBe("Hemlock & Co.");
	});

	test("the price flag is linked to the Gargoyle Gazette on the Recurring list, at its old $9.99", () => {
		const item = recurringRecords().find((r) => r.name === "Gargoyle Gazette");
		expect(item).toMatchObject({ amountCents: -999, kind: "subscription" });
		const [flag] = of("price-up");
		expect(flag?.facts).toMatchObject({
			rule: "price-up",
			recurringId: item?.id,
			oldCents: 999,
			chargeCents: 1_299,
		});
		expect(flag?.subject.recurringId).toBe(item?.id);
		// One item of that name in what the flags read, not a second one beside the Recurring page's.
		expect(flagsInput().recurring.filter((r) => r.name === "Gargoyle Gazette")).toHaveLength(1);
	});
});
