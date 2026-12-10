import { describe, expect, it } from "vitest";
import {
	parseIsoDate,
	partnerAdd,
	partnerCheck,
	partnerHome,
	type Envelope,
	type PartnerCheckAnswer,
	type PartnerSnapshot,
	type SpendRequest,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3 2026, 10:00 (UTC-5).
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

const base: PartnerSnapshot = {
	viewerId: "morticia",
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	salesTaxPlace: "lincoln-ne",
	freshness: { mode: "live", lastLiveOkAt: now.getTime() - 3_600_000, needsReauth: false },
	tagVocabulary: {
		envelopes: [
			{ tag: "groceries", envelopeId: "groceries" },
			{ tag: "shopping", envelopeId: "shopping" },
		],
		owners: [{ tag: "morticia", ownerId: "morticia" }],
	},
	ledger: {
		openingCents: 1_000_000,
		entries: [],
		recurring: [],
		moves: [],
		setAside: [],
		envelopes: [weekly("groceries", "Groceries", 22_500), weekly("shopping", "Shopping", 9_000)],
	},
};

const request = (r: Partial<SpendRequest> & Pick<SpendRequest, "amountCents">): SpendRequest => ({
	note: "shoes",
	date: "2026-12-03",
	...r,
});
const check = (
	r: Partial<SpendRequest> & Pick<SpendRequest, "amountCents">,
	s: PartnerSnapshot = base,
): PartnerCheckAnswer => {
	const result = partnerCheck(s, request(r), now);
	if (!result.ok) throw new Error(result.problems.join(" "));
	return result;
};
const withPlace = (salesTaxPlace: string | undefined): PartnerSnapshot => {
	const rest: { -readonly [K in keyof PartnerSnapshot]: PartnerSnapshot[K] } = { ...base };
	delete rest.salesTaxPlace;
	return salesTaxPlace === undefined ? rest : { ...rest, salesTaxPlace };
};

describe("sales tax on the spend check (MR-182)", () => {
	it("adds the tax to the price and says all three figures", () => {
		const answer = check({ amountCents: 4000 });
		expect(answer.price).toEqual({
			kind: "taxed",
			priceCents: 4000,
			taxCents: 290,
			totalCents: 4290,
			rateBp: 725,
			placeId: "lincoln-ne",
		});
		expect(answer.answer).toBe("yes");
	});

	it("rounds the tax of one purchase half a cent up", () => {
		expect(check({ amountCents: 1000 }).price.taxCents).toBe(73);
		expect(check({ amountCents: 1250 }).price).toMatchObject({ taxCents: 91, totalCents: 1341 });
	});

	it("no sales tax on this: the check runs on the price alone", () => {
		const answer = check({ amountCents: 4000, noTax: true });
		expect(answer.price).toEqual({
			kind: "exempt",
			priceCents: 4000,
			taxCents: 0,
			totalCents: 4000,
			rateBp: 725,
			placeId: "lincoln-ne",
		});
	});

	it("a rate of 0 adds nothing and has nothing to turn off", () => {
		for (const noTax of [false, true]) {
			const answer = check({ amountCents: 4000, noTax }, withPlace("none"));
			expect(answer.price).toMatchObject({ kind: "none", taxCents: 0, totalCents: 4000 });
		}
		expect(partnerHome(withPlace("none"), now).salesTax).toEqual({
			canExempt: false,
			defaultPlaceId: "",
			places: [],
		});
	});

	it("a snapshot with no rate adds nothing (it comes from before the setting)", () => {
		expect(check({ amountCents: 4000 }, withPlace(undefined)).price.kind).toBe("none");
	});

	it("the home screen lists the places, starting on the household's default", () => {
		const { salesTax } = partnerHome(base, now);
		expect(salesTax.canExempt).toBe(true);
		expect(salesTax.defaultPlaceId).toBe("lincoln-ne");
		expect(salesTax.places.map((p) => p.label)).toEqual([
			"Omaha, NE (7%)",
			"Lincoln, NE (7.25%)",
			"Sioux Falls, SD (6.2%)",
			"Council Bluffs, IA (7%)",
		]);
		expect(partnerHome(withPlace("omaha-ne"), now).salesTax.defaultPlaceId).toBe("omaha-ne");
	});

	it("the box words follow the place: groceries are the example where untaxed, a warning where taxed", () => {
		const { places } = partnerHome(base, now).salesTax;
		const byId = (id: string) => places.find((p) => p.value === id);
		expect(byId("omaha-ne")?.noTaxLabel).toBe("No sales tax on this (for example groceries)");
		expect(byId("omaha-ne")?.noTaxHint).toContain("for example groceries");
		expect(byId("omaha-ne")?.noTaxHint).toContain("Otherwise 7% sales tax is added");
		expect(byId("sioux-falls-sd")?.noTaxLabel).toBe("No sales tax on this");
		expect(byId("sioux-falls-sd")?.noTaxHint).toBe(
			"South Dakota taxes groceries, so tick this only for things that really are tax free. Otherwise 6.2% sales tax is added to the amount.",
		);
	});

	it("a purchase made in another place is taxed at that place's rate, and says which", () => {
		expect(check({ amountCents: 4000, placeId: "omaha-ne" }).price).toEqual({
			kind: "taxed",
			priceCents: 4000,
			taxCents: 280,
			totalCents: 4280,
			rateBp: 700,
			placeId: "omaha-ne",
		});
		expect(check({ amountCents: 4000, placeId: "sioux-falls-sd" }).price).toMatchObject({
			taxCents: 248,
			totalCents: 4248,
			rateBp: 620,
		});
		expect(check({ amountCents: 4000, placeId: "council-bluffs-ia", noTax: true }).price).toMatchObject({
			kind: "exempt",
			rateBp: 700,
			placeId: "council-bluffs-ia",
		});
	});

	it("naming the household's own place is the same as naming none", () => {
		expect(check({ amountCents: 1999, placeId: "lincoln-ne" }).price).toEqual(
			check({ amountCents: 1999 }).price,
		);
	});

	it("a place nobody knows is a problem, and a household with no tax ignores the place", () => {
		const unknown = partnerCheck(base, request({ amountCents: 4000, placeId: "atlantis" }), now);
		expect(unknown).toEqual({ ok: false, problems: ["I don't know that place. Pick one from the list."] });
		expect(check({ amountCents: 4000, placeId: "omaha-ne" }, withPlace("none")).price.kind).toBe("none");
		expect(
			partnerCheck(withPlace("none"), request({ amountCents: 4000, placeId: "atlantis" }), now),
		).toMatchObject({
			ok: true,
		});
	});

	it("a household default nobody knows adds no tax (a snapshot from a newer app)", () => {
		expect(check({ amountCents: 4000 }, withPlace("atlantis")).price.kind).toBe("none");
	});

	it("Add it writes the total at the place's rate", () => {
		const result = partnerAdd(base, request({ amountCents: 4000, placeId: "omaha-ne" }), now);
		if (result.kind !== "write") throw new Error(result.kind);
		expect(result.plan.entry.amountCents).toBe(-4280);
		expect(result.plan.price).toMatchObject({ placeId: "omaha-ne", taxCents: 280 });
	});

	it("cash flow runs on the total: a price that fits alone can be too much with its tax", () => {
		// The biggest price that gets a yes, found by halving (a yes never comes back as the price grows).
		const biggestYes = (noTax: boolean): number => {
			let low = 1;
			let high = 2_000_000;
			while (low < high) {
				const mid = Math.ceil((low + high) / 2);
				if (check({ amountCents: mid, noTax }).answer === "yes") low = mid;
				else high = mid - 1;
			}
			return low;
		};
		const fits = biggestYes(true);
		const fitsTaxed = biggestYes(false);
		expect(fitsTaxed).toBeLessThan(fits);
		// What the taxed one adds up to is the same limit: its total is the biggest total that fits.
		expect(check({ amountCents: fitsTaxed }).price.totalCents).toBeLessThanOrEqual(fits);
		expect(check({ amountCents: fitsTaxed + 1 }).price.totalCents).toBeGreaterThan(fits);
		// The price that fits alone is not a yes once its tax is added.
		expect(check({ amountCents: fits }).answer).not.toBe("yes");
	});

	it("the envelope is checked on the total too", () => {
		// Groceries has $225.00 left: $220.00 fits, but with 7.25% tax it is $235.95 and over.
		const taxed = check({ amountCents: 22_000, envelopeId: "groceries" });
		expect(taxed.price.totalCents).toBe(23_595);
		expect(taxed.envelope).toMatchObject({ status: "over", shortfallCents: 1095 });
		expect(taxed.answer).toBe("pull");
		const exempt = check({ amountCents: 22_000, envelopeId: "groceries", noTax: true });
		expect(exempt.envelope).toMatchObject({ status: "ok", afterCents: 500 });
		expect(exempt.answer).toBe("yes");
		expect(exempt.reason).toContain("$5.00 left after this");
	});

	it("Add it writes the total with its tax, and says so", () => {
		const result = partnerAdd(base, request({ amountCents: 4000, envelopeId: "shopping" }), now);
		if (result.kind !== "write") throw new Error(result.kind);
		expect(result.plan.entry.amountCents).toBe(-4290);
		expect(result.plan.entry.parts).toEqual([{ envelopeId: "shopping", cents: 4290 }]);
		expect(result.plan.entry.note).toBe("shoes");
		expect(result.plan.price).toMatchObject({ priceCents: 4000, taxCents: 290, totalCents: 4290 });
		expect(result.plan.summary).toContain("Add $42.90 ($40.00 plus $2.90 sales tax)");
		expect(result.message).toContain("Added $42.90 ($40.00 plus $2.90 sales tax)");
	});

	it("Add it with no sales tax on this writes the price", () => {
		const result = partnerAdd(base, request({ amountCents: 4000, noTax: true }), now);
		if (result.kind !== "write") throw new Error(result.kind);
		expect(result.plan.entry.amountCents).toBe(-4000);
		expect(result.plan.summary).toContain("Add $40.00 (no sales tax)");
	});

	it("with a rate of 0 the words are the old words", () => {
		const result = partnerAdd(withPlace("none"), request({ amountCents: 4000 }), now);
		if (result.kind !== "write") throw new Error(result.kind);
		expect(result.plan.summary).toBe('Add $40.00 for "shoes" on Thu, Dec 3.');
		expect(result.message).toBe('Added $40.00 for "shoes" on Thu, Dec 3.');
	});

	it("the check and Add it agree on the total", () => {
		for (const noTax of [false, true]) {
			const answer = check({ amountCents: 1999, noTax });
			const added = partnerAdd(base, request({ amountCents: 1999, noTax }), now);
			if (added.kind !== "write") throw new Error(added.kind);
			expect(-added.plan.entry.amountCents).toBe(answer.price.totalCents);
		}
	});

	it("the spending limit is held to the price as typed", () => {
		const capped: PartnerSnapshot = { ...base, sanityCapCents: 5000 };
		expect(partnerCheck(capped, request({ amountCents: 4999 }), now)).toMatchObject({ ok: true });
		expect(partnerCheck(capped, request({ amountCents: 5000 }), now)).toMatchObject({ ok: false });
	});

	it("an amount too big to take once tax is added is a problem, but only while there is a tax", () => {
		const big = partnerCheck(base, request({ amountCents: 1_000_000_000 }), now);
		expect(big).toMatchObject({ ok: false });
		expect(partnerCheck(base, request({ amountCents: 2_000_000_000 }), now)).toMatchObject({ ok: false });
		expect(partnerCheck(base, request({ amountCents: 1_000_000_000, noTax: true }), now)).toMatchObject({
			ok: true,
		});
		expect(partnerCheck(withPlace("none"), request({ amountCents: 1_000_000_000 }), now)).toMatchObject({
			ok: true,
		});
	});
});
