import { beforeEach, describe, expect, it } from "vitest";
import { chargeStandsForItem, lastPostedCents } from "../../src/index.ts";
import { chargesOf } from "../../src/flags/shared.ts";
import { TODAY, ago, bill, charge, resetIds } from "./support.ts";

beforeEach(resetIds);

describe("lastPostedCents (MR-255)", () => {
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
