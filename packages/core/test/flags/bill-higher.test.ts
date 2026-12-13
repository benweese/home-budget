import { beforeEach, describe, expect, it } from "vitest";
import {
	BILL_HIGHER_MIN_OVER_CENTS,
	FLAG_LIMITS,
	billHigherFlags,
	billHigherReason,
	billHigherSeverity,
	chargeStandsForItem,
	lastPostedCents,
	type FlagEntry,
	type FlagRecurring,
} from "../../src/index.ts";
import { chargesOf } from "../../src/flags/shared.ts";
import { TODAY, ago, bill, charge, d, input, resetIds } from "./support.ts";

beforeEach(resetIds);
const run = (recurring: FlagRecurring[], entries: FlagEntry[] = []) =>
	billHigherFlags(input({ recurring, entries }), FLAG_LIMITS);

const hearse = bill("hearse", "Hearse payment", 61_200);

describe("bill-higher (MR-257)", () => {
	it("flags a recent charge at the bill's store that is at least $1.00 over the rule", () => {
		const [flag, ...rest] = run([hearse], [charge(ago(2), 64_000, "Hearse payment")]);
		expect(rest).toEqual([]);
		expect(flag).toMatchObject({
			rule: "bill-higher",
			severity: "low",
			amountCents: -64_000,
			date: ago(2),
			subject: { recurringId: "hearse" },
			facts: { rule: "bill-higher", recurringId: "hearse", chargeCents: 64_000, ruleCents: 61_200 },
		});
		expect(flag?.reason).toBe(
			"Hearse payment came to $640.00 on Tue, Dec 1, $28.00 more than the recurring $612.00. Update the recurring amount from now on?",
		);
		expect(billHigherReason(undefined, 64_000, 61_200, ago(2))).toContain("A bill came to");
	});

	it("needs a full dollar over: exactly $1.00 raises it, 99 cents does not, and equal or lower never does", () => {
		expect(BILL_HIGHER_MIN_OVER_CENTS).toBe(100);
		expect(run([hearse], [charge(ago(1), 61_300, "Hearse payment")])).toHaveLength(1);
		expect(run([hearse], [charge(ago(1), 61_299, "Hearse payment")])).toHaveLength(0);
		expect(run([hearse], [charge(ago(1), 61_200, "Hearse payment")])).toHaveLength(0);
		expect(run([hearse], [charge(ago(1), 50_000, "Hearse payment")])).toHaveLength(0);
	});

	it("looks only at the last 14 days, and never at a plan, a movement or money in", () => {
		expect(run([hearse], [charge(ago(14), 70_000, "Hearse payment")])).toHaveLength(1);
		expect(run([hearse], [charge(ago(15), 70_000, "Hearse payment")])).toHaveLength(0);
		expect(run([hearse], [charge(ago(1), 70_000, "Hearse payment", { status: "planned" })])).toHaveLength(0);
		expect(run([hearse], [charge(ago(1), 70_000, "Hearse payment", { movement: true })])).toHaveLength(0);
		expect(run([hearse], [charge(ago(1), 70_000, "Hearse payment", { amountCents: 70_000 })])).toHaveLength(
			0,
		);
	});

	it("takes a linked charge for its own item only, and a store-name charge only when no other item owns it", () => {
		const linked = charge(ago(1), 70_000, "Something else", {
			recurring: { itemId: "hearse", scheduled: d("2026-12-01") },
		});
		expect(run([hearse], [linked])).toHaveLength(1);
		const other = charge(ago(1), 70_000, "Hearse payment", {
			recurring: { itemId: "water", scheduled: d("2026-12-01") },
		});
		expect(run([hearse], [other])).toHaveLength(0);
	});

	it("leaves a variable bill, a paycheck, income, a transfer, the old set-aside and an item that varies alone", () => {
		const entries = [charge(ago(1), 90_000, "Hearse payment")];
		for (const over of [
			{ kind: "variable bill" as const },
			{ paycheck: "paycheck" as const },
			{ kind: "income" as const },
			{ kind: "transfer" as const },
			{ setAside: true },
			{ varies: true as const },
		]) {
			expect(run([{ ...hearse, ...over }], entries)).toHaveLength(0);
		}
	});

	it("has a stable id per charge and raises once for each charge", () => {
		const a = charge(ago(1), 70_000, "Hearse payment");
		const b = charge(ago(3), 71_000, "Hearse payment");
		const flags = run([hearse], [a, b]);
		expect(flags.map((f) => f.subject.entryIds)).toEqual([[b.id], [a.id]]);
		expect(new Set(flags.map((f) => f.id)).size).toBe(2);
		expect(run([hearse], [a])[0]?.id).toBe(flags[1]?.id);
	});

	it("is Worth a look from 10% over and Just so you know below it", () => {
		expect(billHigherSeverity(67_320, 61_200)).toBe("medium");
		expect(billHigherSeverity(67_319, 61_200)).toBe("low");
	});

	it("carries a private charge's owner so the name can be withheld", () => {
		const [flag] = run([hearse], [charge(ago(1), 70_000, "Hearse payment", { privateBy: "morticia" })]);
		expect(flag?.privateOwners).toEqual(["morticia"]);
	});
});

describe("chargeStandsForItem and lastPostedCents (MR-255)", () => {
	const water = bill("water", "Water works", 7_800, { kind: "variable bill" });

	it("takes the newest Posted charge that stands for the item, signed like the item", () => {
		const entries = [
			charge(ago(40), 7_100, "Water works"),
			charge(ago(10), 8_450, "Water works"),
			charge(ago(2), 9_000, "Water works", { status: "charged" }),
			charge(ago(1), 5_000, "Water works", { status: "planned" }),
		];
		expect(lastPostedCents(water, entries, TODAY)).toBe(-8_450);
		const income = { id: "gig", name: "Gig money", amountCents: 20_000 };
		const incomeEntry = charge(ago(3), 0, "Gig money", { amountCents: 25_000 });
		// Money in is not a charge, so nothing stands for an income item.
		expect(lastPostedCents(income, [incomeEntry], TODAY)).toBeUndefined();
	});

	it("ignores a charge after today, a movement, a fund return and one linked to another item", () => {
		const base = { status: "posted" as const };
		expect(lastPostedCents(water, [charge(ago(-1), 9_000, "Water works", base)], TODAY)).toBeUndefined();
		expect(
			lastPostedCents(water, [charge(ago(1), 9_000, "Water works", { movement: true })], TODAY),
		).toBeUndefined();
		expect(
			lastPostedCents(water, [charge(ago(1), 9_000, "Water works", { fundReturn: true })], TODAY),
		).toBeUndefined();
		const other = charge(ago(1), 9_000, "Water works", { recurring: { itemId: "gas", scheduled: ago(1) } });
		expect(lastPostedCents(water, [other], TODAY)).toBeUndefined();
	});

	it("takes a later charge when two are on one day, and none when no store matches", () => {
		const entries = [charge(ago(3), 8_000, "Water works"), charge(ago(3), 8_100, "Water works")];
		expect(lastPostedCents(water, entries, TODAY)).toBe(-8_100);
		expect(lastPostedCents(water, [charge(ago(3), 8_000, "Gas works")], TODAY)).toBeUndefined();
		const [one] = chargesOf([charge(ago(3), 8_000, "Water works")], [], TODAY);
		expect(one && chargeStandsForItem(water, one)).toBe(true);
	});
});
