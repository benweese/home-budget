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

describe("?place=<id> (MR-182)", () => {
	it("starts a household whose default tax place is that place", () => {
		expect(mockOptionsFromSearch("?place=omaha-ne", true).place).toBe("omaha-ne");
		expect(mockOptionsFromSearch("?place=sioux-falls-sd", true).place).toBe("sioux-falls-sd");
	});

	it("is ignored when mock mode is off, or for a word that is no place", () => {
		expect(mockOptionsFromSearch("?place=omaha-ne", false)).toEqual({});
		expect(mockOptionsFromSearch("?place=atlantis", true)).toEqual({});
		expect(mockOptionsFromSearch("?place=none", true)).toEqual({});
		expect(mockOptionsFromSearch("?place=", true)).toEqual({});
	});
});
