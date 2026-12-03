import { describe, expect, it } from "vitest";
import { AVATAR_KEYS, avatarOf, isAvatarKey } from "../src/avatars.ts";

describe("avatar keys", () => {
	it("has six built-in keys, each unique and plain", () => {
		expect(AVATAR_KEYS).toEqual(["badge-1", "badge-2", "badge-3", "badge-4", "badge-5", "badge-6"]);
		expect(new Set(AVATAR_KEYS).size).toBe(AVATAR_KEYS.length);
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
