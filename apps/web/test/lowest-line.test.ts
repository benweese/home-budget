import { describe, expect, it } from "vitest";
import { lowestLine } from "../src/pages/ledger/lowest-line.ts";

describe("the Lowest day ahead line", () => {
	it("splits into the label, the amount and the day", () => {
		expect(lowestLine("Lowest day ahead: $364.95 on Mon Dec 14")).toEqual({
			label: "Lowest day ahead:",
			amount: "$364.95",
			day: "on Mon Dec 14",
		});
	});

	it("keeps the minus of a negative amount and a thousands comma", () => {
		expect(lowestLine("Lowest day ahead: -$1,335.05 on Mon Dec 14")).toEqual({
			label: "Lowest day ahead:",
			amount: "-$1,335.05",
			day: "on Mon Dec 14",
		});
	});

	it("gives back a sentence of another shape whole, as the label", () => {
		expect(lowestLine("Nothing to show")).toEqual({ label: "Nothing to show", amount: "", day: "" });
		expect(lowestLine("Lowest day ahead: soon")).toEqual({
			label: "Lowest day ahead: soon",
			amount: "",
			day: "",
		});
		expect(lowestLine("on this day: x")).toEqual({ label: "on this day: x", amount: "", day: "" });
	});
});
