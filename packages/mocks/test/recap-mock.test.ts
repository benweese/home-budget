import { describe, expect, it } from "vitest";
import { buildMonthlyRecap, parseIsoDate } from "@home-budget/core";
import { recapViewSchema } from "@home-budget/core/wire";
import { recapInput, recapOwnerOf, type RecapScenario } from "../src/index.ts";

const today = parseIsoDate("2026-12-03");
const now = new Date("2026-12-03T17:00:00Z");
const recap = (scenario: RecapScenario, viewer: "gomez" | "morticia" = "gomez", ownerId?: string) =>
	buildMonthlyRecap(recapInput(today, scenario, viewer), {
		now,
		...(ownerId === undefined ? {} : { ownerId }),
	});

describe("the Addams household's monthly recap", () => {
	it("sets last month against a six-month average with eight months of history", () => {
		const view = recap("full");
		expect(view.month).toBe("2026-11");
		expect(view.state).toBe("ok");
		expect(view.compare.state).toBe("ok");
		expect(view.compare.months).toHaveLength(6);
		expect(view.whoSpent.map((o) => o.ownerId).sort()).toEqual(["gomez", "household", "morticia"]);
		expect(recapViewSchema.safeParse(JSON.parse(JSON.stringify(view))).success).toBe(true);
	});

	it("has a shorter average, then none, as the history gets shorter", () => {
		expect(recap("short").compare.months).toHaveLength(2);
		expect(recap("thin").compare.state).toBe("not-enough-history");
		expect(recap("one-month").state).toBe("no-history");
		expect(recap("empty").state).toBe("nothing-spent");
	});

	it("gives every purchase an owner, and Morticia's private ones stay hers for Gomez", () => {
		expect(recapOwnerOf("Hush Hush Gifts")).toBe("morticia");
		expect(recapOwnerOf("Private transaction")).toBe("morticia");
		expect(recapOwnerOf("Nothing in particular")).toBe("household");
		const theirs = recap("full", "gomez", "morticia");
		const hers = recap("full", "morticia", "morticia");
		expect(theirs.totalCents).toBe(hers.totalCents);
	});

	it("shows Gomez no more of Morticia's private envelope than its amount", () => {
		const text = JSON.stringify(recap("full", "gomez"));
		expect(text).not.toMatch(/Surprise gifts|florist|Hush Hush/);
		expect(recap("full", "gomez").envelopes.some((e) => e.hidden)).toBe(true);
	});
});
