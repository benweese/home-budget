import { describe, expect, it } from "vitest";
import {
	AUTO_COLOUR_COUNT,
	AVATAR_COLOUR_NAMES,
	AVATAR_COLOURS,
	AVATAR_KEYS,
	AVATAR_NAMES,
	autoAvatarColour,
	avatarColourFor,
	avatarColourOf,
	avatarOf,
	isAvatarColour,
	isAvatarKey,
} from "../src/avatars.ts";

describe("avatar keys", () => {
	it("keeps the six original keys first and adds the animals and shapes, each unique and plain", () => {
		expect(AVATAR_KEYS).toEqual([
			"badge-1",
			"badge-2",
			"badge-3",
			"badge-4",
			"badge-5",
			"badge-6",
			"bobcat",
			"owl",
			"fish",
			"bird",
			"paw",
			"heart",
			"star",
		]);
		expect(new Set(AVATAR_KEYS).size).toBe(AVATAR_KEYS.length);
		for (const key of AVATAR_KEYS) expect(AVATAR_NAMES[key]).toMatch(/^[A-Z][a-z ]+$/);
		expect(new Set(Object.values(AVATAR_NAMES)).size).toBe(AVATAR_KEYS.length);
	});
	it("knows a built-in key and nothing else", () => {
		for (const key of AVATAR_KEYS) expect(isAvatarKey(key)).toBe(true);
		expect(isAvatarKey("badge-7")).toBe(false);
		expect(isAvatarKey("Badge-1")).toBe(false);
		expect(isAvatarKey(" badge-1")).toBe(false);
		expect(isAvatarKey("")).toBe(false);
		expect(isAvatarKey(null)).toBe(false);
		expect(isAvatarKey(undefined)).toBe(false);
		expect(isAvatarKey(1)).toBe(false);
	});
	it("turns a stored value into page data: a built-in key stays, anything else is null (initials)", () => {
		expect(avatarOf("badge-3")).toBe("badge-3");
		expect(avatarOf("badge-9")).toBeNull();
		expect(avatarOf("https://example.com/me.png")).toBeNull();
		expect(avatarOf(null)).toBeNull();
		expect(avatarOf(undefined)).toBeNull();
		expect(avatarOf("")).toBeNull();
	});
});

describe("avatar colours", () => {
	it("has eight colours, each unique and plain, each with a written name", () => {
		expect(AVATAR_COLOURS).toEqual(["violet", "teal", "pink", "blue", "sand", "orange", "green", "silver"]);
		expect(new Set(AVATAR_COLOURS).size).toBe(8);
		expect(AVATAR_COLOUR_NAMES).toEqual({
			violet: "Violet",
			teal: "Teal",
			pink: "Pink",
			blue: "Blue",
			sand: "Sand",
			orange: "Orange",
			green: "Green",
			silver: "Silver",
		});
	});
	it("knows a palette colour and nothing else", () => {
		for (const colour of AVATAR_COLOURS) expect(isAvatarColour(colour)).toBe(true);
		for (const bad of ["Violet", "red", "#b79af0", "", " teal", null, undefined, 1])
			expect(isAvatarColour(bad)).toBe(false);
		expect(avatarColourOf("pink")).toBe("pink");
		expect(avatarColourOf("magenta")).toBeNull();
		expect(avatarColourOf(null)).toBeNull();
		expect(avatarColourOf(undefined)).toBeNull();
	});
	it("picks the same automatic colour for the same person, from the first six only", () => {
		expect(AUTO_COLOUR_COUNT).toBe(6);
		const seen = new Set<string>();
		for (let n = 0; n < 60; n++) {
			const colour = autoAvatarColour(`person-${String(n)}`, null);
			expect(colour).toBe(autoAvatarColour(`person-${String(n)}`, null));
			expect(AVATAR_COLOURS.indexOf(colour)).toBeLessThan(AUTO_COLOUR_COUNT);
			seen.add(colour);
		}
		expect(seen.size).toBe(6);
		// The sum of the code points, modulo six: "a" is 97, 97 % 6 = 1.
		expect(autoAvatarColour("a", null)).toBe("teal");
		expect(autoAvatarColour("ab", null)).toBe("blue");
		expect(autoAvatarColour("", null)).toBe("violet");
	});
	it("keeps the colour each of the original six badges always had, whoever wears it", () => {
		const originals = AVATAR_KEYS.slice(0, 6);
		originals.forEach((key, index) => {
			expect(autoAvatarColour("anyone", key)).toBe(AVATAR_COLOURS.at(index));
		});
	});
	it("gives a new icon the person's own automatic colour", () => {
		for (const key of AVATAR_KEYS.slice(6)) expect(autoAvatarColour("a", key)).toBe("teal");
	});
	it("uses the colour that was picked, else the automatic one", () => {
		expect(avatarColourFor({ id: "a", avatar: null }, "silver")).toBe("silver");
		expect(avatarColourFor({ id: "a", avatar: null }, null)).toBe("teal");
		expect(avatarColourFor({ id: "a", avatar: "badge-5" }, null)).toBe("sand");
	});
});
