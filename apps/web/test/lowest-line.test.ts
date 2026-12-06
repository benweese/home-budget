import { describe, expect, it } from "vitest";
import { lowestLine } from "../src/pages/ledger/lowest-line.ts";

describe("the Lowest day ahead line", () => {
	it("splits into the label, the amount and the day", () => {
		expect(lowestLine(["Lowest day ahead: ", { cents: 36495 }, " on Mon Dec 14"])).toEqual({
			label: "Lowest day ahead:",
			amount: { cents: 36495 },
			day: "on Mon Dec 14",
		});
	});

	it("keeps a negative amount as it is (the page draws its minus)", () => {
		expect(lowestLine(["Lowest day ahead: ", { cents: -133505 }, " on Mon Dec 14"])).toEqual({
			label: "Lowest day ahead:",
			amount: { cents: -133505 },
			day: "on Mon Dec 14",
		});
	});

	it("gives back parts of another shape whole, as the label", () => {
		expect(lowestLine(["Nothing to show"])).toEqual({ label: "Nothing to show", amount: undefined, day: "" });
		expect(lowestLine([])).toEqual({ label: "", amount: undefined, day: "" });
	});
});
