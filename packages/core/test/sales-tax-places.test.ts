import { describe, expect, it } from "vitest";
import {
	DEFAULT_TAX_PLACE,
	DEFAULT_TAX_PLACE_ID,
	MAX_SALES_TAX_BP,
	NO_TAX_PLACE_ID,
	isIsoDate,
	noTaxHint,
	noTaxLabel,
	placeInQuestion,
	priceWithTax,
	questionNamesPlace,
	salesTaxCents,
	salesTaxLine,
	salesTaxName,
	TAX_PLACE_CHOICES,
	TAX_PLACES,
	taxPlaceById,
	taxPlaceFrom,
	taxPlaceNameWithRate,
	taxPlaceWhere,
	type TaxPlace,
} from "../src/index.ts";

const place = (id: string): TaxPlace => {
	const found = taxPlaceById(id);
	if (found === undefined) throw new Error(id);
	return found;
};

describe("the table of tax places", () => {
	it("is exactly these places, in this order, the default first", () => {
		expect(TAX_PLACES.map((p) => p.id)).toEqual([
			"lincoln-ne",
			"omaha-ne",
			"sioux-falls-sd",
			"council-bluffs-ia",
		]);
		expect(TAX_PLACES.map((p) => p.label)).toEqual([
			"Lincoln, NE",
			"Omaha, NE",
			"Sioux Falls, SD",
			"Council Bluffs, IA",
		]);
		expect(DEFAULT_TAX_PLACE_ID).toBe("lincoln-ne");
		expect(DEFAULT_TAX_PLACE).toBe(TAX_PLACES.at(0));
	});

	it("has unique ids and labels, short enough for a Discord choice", () => {
		expect(new Set(TAX_PLACES.map((p) => p.id)).size).toBe(TAX_PLACES.length);
		expect(new Set(TAX_PLACES.map((p) => p.label)).size).toBe(TAX_PLACES.length);
		expect(TAX_PLACES.length).toBeLessThanOrEqual(25);
		for (const p of TAX_PLACES) {
			expect(p.id).toMatch(/^[a-z-]+$/);
			expect(p.id.startsWith("-") || p.id.endsWith("-") || p.id.includes("--")).toBe(false);
			expect(p.label).toBe(`${p.city}, ${p.stateCode}`);
			expect(p.label.length).toBeLessThanOrEqual(100);
			expect(p.id).not.toBe(NO_TAX_PLACE_ID);
		}
	});

	it("keeps every rate whole basis points inside the Settings' ceiling, made of its pieces", () => {
		for (const p of TAX_PLACES) {
			expect(Number.isInteger(p.rateBp)).toBe(true);
			expect(p.rateBp).toBeGreaterThan(0);
			expect(p.rateBp).toBeLessThanOrEqual(MAX_SALES_TAX_BP);
			expect(p.pieces.length).toBeGreaterThanOrEqual(1);
			for (const piece of p.pieces) {
				expect(Number.isInteger(piece.rateBp)).toBe(true);
				expect(piece.rateBp).toBeGreaterThan(0);
				expect(piece.name).not.toBe("");
			}
			expect(p.pieces.reduce((sum, piece) => sum + piece.rateBp, 0)).toBe(p.rateBp);
		}
	});

	it("says where each rate and grocery rule comes from, and when it was checked", () => {
		for (const p of TAX_PLACES) {
			expect(p.source.length).toBeGreaterThan(40);
			expect(p.source).toContain("Department of Revenue");
			// The official pages could not be opened when the table was made: it says so, for the person who checks it.
			expect(p.source).toContain("Confirmed via secondary sources, check the official table.");
			expect(isIsoDate(p.asOf)).toBe(true);
			expect(p.asOf >= "2026-12-10").toBe(true);
			for (const alias of p.aliases) expect(alias).toBe(alias.toLowerCase());
		}
	});

	it("pins each place's rate, pieces and grocery rule", () => {
		const facts = TAX_PLACES.map((p) => [
			p.id,
			p.rateBp,
			p.pieces.map((piece) => piece.rateBp),
			p.groceriesTaxed,
			p.state,
		]);
		expect(facts).toEqual([
			["lincoln-ne", 725, [550, 175], false, "Nebraska"],
			["omaha-ne", 700, [550, 150], false, "Nebraska"],
			["sioux-falls-sd", 620, [420, 200], true, "South Dakota"],
			["council-bluffs-ia", 700, [600, 100], false, "Iowa"],
		]);
	});

	it("flags the one scheduled change it knows of: South Dakota's temporary cut ends in mid 2027", () => {
		expect(place("sioux-falls-sd").watch).toContain("June 30, 2027");
		expect(place("sioux-falls-sd").watch).toContain("6.5%");
		expect(place("lincoln-ne").watch).toBe("");
	});

	it.each([
		// price, then the tax at each place in table order: Lincoln, Omaha, Sioux Falls, Council Bluffs
		[1250, [91, 88, 78, 88]], // 90.625 up; 87.5 and 77.5 are exact halves: up
		[4000, [290, 280, 248, 280]],
		[1000, [73, 70, 62, 70]], // 72.5 is exactly half: up
		[9999, [725, 700, 620, 700]],
		[1, [0, 0, 0, 0]],
		[0, [0, 0, 0, 0]],
	])("golden: %i cents of price is taxed at each place", (price, taxes) => {
		expect(TAX_PLACES.map((p) => salesTaxCents(price, p.rateBp))).toEqual(taxes);
	});
});

describe("the household's place from a stored value", () => {
	it("is the default place for no row or a blank one", () => {
		expect(taxPlaceFrom(undefined)).toEqual({ placeId: "lincoln-ne" });
		expect(taxPlaceFrom("")).toEqual({ placeId: "lincoln-ne" });
	});

	it("reads a place id, and none as a household with no tax", () => {
		expect(taxPlaceFrom("sioux-falls-sd")).toEqual({ placeId: "sioux-falls-sd" });
		expect(taxPlaceFrom("none")).toEqual({ placeId: "none" });
	});

	it("falls back to the default, flagged, for a value that is no place", () => {
		for (const bad of ["725", "Lincoln, NE", "lincoln", "atlantis", " omaha-ne", "NONE"]) {
			expect(taxPlaceFrom(bad)).toEqual({ placeId: "lincoln-ne", bad: true });
		}
	});

	it("offers each place with its rate, then no tax", () => {
		expect(TAX_PLACE_CHOICES).toEqual([
			{ value: "lincoln-ne", label: "Lincoln, NE (7.25%)" },
			{ value: "omaha-ne", label: "Omaha, NE (7%)" },
			{ value: "sioux-falls-sd", label: "Sioux Falls, SD (6.2%)" },
			{ value: "council-bluffs-ia", label: "Council Bluffs, IA (7%)" },
			{ value: "none", label: "No sales tax added" },
		]);
	});

	it("looks a place up by id, and finds none for nothing or an unknown id", () => {
		expect(taxPlaceById("omaha-ne")?.label).toBe("Omaha, NE");
		expect(taxPlaceById("none")).toBeUndefined();
		expect(taxPlaceById(undefined)).toBeUndefined();
	});
});

describe("the words of the no-tax box follow the state's grocery rule", () => {
	it("where groceries are exempt: groceries are the example", () => {
		for (const id of ["lincoln-ne", "omaha-ne", "council-bluffs-ia"]) {
			expect(noTaxLabel(place(id))).toBe("No sales tax on this (for example groceries)");
			expect(noTaxHint(place(id))).toMatch(
				/^Tick this for things with no sales tax, for example groceries\./,
			);
		}
	});

	it("where groceries are taxed: it says so plainly and asks for care", () => {
		expect(noTaxLabel(place("sioux-falls-sd"))).toBe("No sales tax on this");
		expect(noTaxHint(place("sioux-falls-sd"))).toBe(
			"South Dakota taxes groceries, so tick this only for things that really are tax free. Otherwise 6.2% sales tax is added to the amount.",
		);
	});

	it("names the rate that is added", () => {
		expect(noTaxHint(place("lincoln-ne"))).toContain("Otherwise 7.25% sales tax is added to the amount.");
		expect(noTaxHint(place("omaha-ne"))).toContain("Otherwise 7% sales tax is added to the amount.");
	});
});

describe("the place in the words of a price", () => {
	const omaha = priceWithTax(1250, 700, false, "omaha-ne");
	const lincoln = priceWithTax(1250, 725, false, "lincoln-ne");

	it("names the place on a page line with its rate", () => {
		expect(salesTaxName(omaha)).toBe("Sales tax (Omaha, NE 7%)");
		expect(salesTaxName(lincoln)).toBe("Sales tax (Lincoln, NE 7.25%)");
		expect(taxPlaceNameWithRate(place("sioux-falls-sd"))).toBe("Sioux Falls, SD 6.2%");
		// A price with no place (an old answer) still reads.
		expect(salesTaxName(priceWithTax(1250, 725, false))).toBe("Sales tax (7.25%)");
	});

	it("names the place in a text line only when it is not the household's default", () => {
		expect(taxPlaceWhere(omaha, "lincoln-ne")).toBe(" in Omaha, NE");
		expect(taxPlaceWhere(lincoln, "lincoln-ne")).toBe("");
		expect(taxPlaceWhere(omaha, "omaha-ne")).toBe("");
		expect(taxPlaceWhere(omaha, undefined)).toBe(" in Omaha, NE");
		expect(taxPlaceWhere(priceWithTax(1250, 725, false), "lincoln-ne")).toBe("");
	});

	it("words each state of a text line", () => {
		expect(salesTaxLine(lincoln, "lincoln-ne")).toBe("$12.50 plus $0.91 sales tax (7.25%) is $13.41.");
		expect(salesTaxLine(omaha, "lincoln-ne")).toBe(
			"$12.50 plus $0.88 sales tax (7% in Omaha, NE) is $13.38.",
		);
		expect(salesTaxLine(priceWithTax(1250, 725, true, "lincoln-ne"), "lincoln-ne")).toBe(
			"No sales tax on this, so it stays $12.50.",
		);
		expect(salesTaxLine(priceWithTax(1250, 620, true, "sioux-falls-sd"), "lincoln-ne")).toBe(
			"No sales tax on this in Sioux Falls, SD, so it stays $12.50.",
		);
		expect(salesTaxLine(priceWithTax(1250, 0, false), "lincoln-ne")).toBe("");
	});
});

describe("a place said in a question", () => {
	it.each([
		["can I spend $40 in Omaha", "omaha-ne"],
		["can I spend $40 at Sioux Falls", "sioux-falls-sd"],
		["can I spend $40 in council bluffs", "council-bluffs-ia"],
		["can I spend $40 in Council Bluffs, Iowa", "council-bluffs-ia"],
		["can I spend $40 in Council Bluffs IA", "council-bluffs-ia"],
		["can I spend $40 in Omaha, NE", "omaha-ne"],
		["can I spend $40 in Omaha, Nebraska", "omaha-ne"],
		["can I spend $40 at Sioux Falls, South Dakota", "sioux-falls-sd"],
		["can I spend $40 near LINCOLN", "lincoln-ne"],
		["can I spend $40 from  Sioux   Falls", "sioux-falls-sd"],
		["can I spend $40 in the city of Omaha", "omaha-ne"],
		["can I spend $40 around siouxfalls", "sioux-falls-sd"],
	])("%s is %s", (question, id) => {
		expect(placeInQuestion(question)?.place?.id).toBe(id);
		expect(questionNamesPlace(question, id)).toBe(true);
		expect(questionNamesPlace(question, "lincoln-ne" === id ? "omaha-ne" : "lincoln-ne")).toBe(false);
	});

	it("takes the place's words out of the question and leaves the rest", () => {
		expect(placeInQuestion("can I spend $40 in Omaha on shoes")).toEqual({
			place: place("omaha-ne"),
			rest: "can I spend $40 on shoes",
		});
		expect(placeInQuestion("can I spend $40 in council bluffs, iowa today")?.rest).toBe(
			"can I spend $40 today",
		);
	});

	it("reads no place from another word that only looks like one", () => {
		for (const q of [
			"can I spend $40 in omahas",
			"can I spend $40 in lincolnshire",
			"can I spend $40 in town",
		]) {
			expect(placeInQuestion(q)).toEqual({ place: undefined, rest: q });
		}
	});

	it('is not read when a place name stands outside the "in Omaha" form', () => {
		for (const q of [
			"can I spend $40 omaha",
			"can I spend $40 on omaha steaks",
			"can I spend $40 for the omaha trip",
			"can I spend $40 in Omaha or Sioux Falls",
			"can I spend $40 in Omaha, Sioux Falls",
			"can I spend $40 in council bluffs or Lincoln",
			"can I spend $40 in siouxfalls or siouxfalls omaha",
		]) {
			expect(placeInQuestion(q)).toBeUndefined();
		}
	});

	it("is not read when it names two places", () => {
		expect(placeInQuestion("can I spend $40 in Omaha or in Lincoln")).toBeUndefined();
		expect(placeInQuestion("can I spend $40 in Omaha and at Sioux Falls")).toBeUndefined();
	});

	it("looks past a lead word that is not followed by a place", () => {
		expect(placeInQuestion("can I spend $40 at the store in Omaha")).toEqual({
			place: place("omaha-ne"),
			rest: "can I spend $40 at the store",
		});
	});

	it("takes the state only when it is the place's own, and only as a whole word", () => {
		for (const q of [
			"can I spend $40 in Omaha, NE",
			"can I spend $40 in Omaha NE",
			"can I spend $40 in Omaha, Nebraska",
		]) {
			expect(placeInQuestion(q)?.rest, q).toBe("can I spend $40");
		}
		expect(placeInQuestion("can I spend $40 in Sioux Falls, south dakota")?.rest).toBe("can I spend $40");
		expect(placeInQuestion("can I spend $40 in Council Bluffs, iowa today")?.rest).toBe(
			"can I spend $40 today",
		);
		// Another state's name is not this place's: it stays in the question.
		expect(placeInQuestion("can I spend $40 in Omaha, SD")?.rest).toBe("can I spend $40 , SD");
		expect(placeInQuestion("can I spend $40 in Omaha, nebraskan")?.rest).toBe("can I spend $40 , nebraskan");
	});

	it("does not take a name that is only the end of a longer word as a place left over", () => {
		expect(placeInQuestion("can I spend $40 in Omaha nomaha")?.place?.id).toBe("omaha-ne");
		expect(placeInQuestion("can I spend $40 in Omaha xlincoln")?.rest).toBe("can I spend $40 xlincoln");
	});

	it("said twice for the same place is one place", () => {
		expect(placeInQuestion("can I spend $40 in Omaha, in Omaha")?.place?.id).toBe("omaha-ne");
	});
});
