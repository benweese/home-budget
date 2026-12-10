import { describe, expect, it } from "vitest";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

describe("?tax=off (MR-182)", () => {
	it("starts a household whose sales tax rate is 0", () => {
		expect(mockOptionsFromSearch("?tax=off", true).tax).toBe("off");
	});

	it("is ignored when mock mode is off or the word is anything else", () => {
		expect(mockOptionsFromSearch("?tax=off", false)).toEqual({});
		expect(mockOptionsFromSearch("?tax=on", true)).toEqual({});
		expect(mockOptionsFromSearch("?tax=", true)).toEqual({});
	});
});
