import { describe, expect, it } from "vitest";
import { personOfSession } from "../src/data/signed-in.ts";

const session = {
	role: "member",
	personId: "morticia",
	displayNames: { gomez: "Gomez", morticia: "Morticia" },
	avatars: { gomez: "badge-1", morticia: "badge-2" },
	looks: {},
} as const;

describe("personOfSession", () => {
	it("is the signed-in person's id, name and avatar key", () => {
		expect(personOfSession(session)).toEqual({ id: "morticia", name: "Morticia", avatar: "badge-2" });
	});

	it("has no avatar (initials) when the session has no key for them", () => {
		expect(personOfSession({ ...session, avatars: { gomez: "badge-1" }, looks: {} })).toEqual({
			id: "morticia",
			name: "Morticia",
			avatar: null,
		});
		expect(personOfSession({ ...session, avatars: { morticia: null }, looks: {} })?.avatar).toBeNull();
	});

	it("is nothing when the session has no name for them, so the header shows nothing instead of a blank", () => {
		expect(personOfSession({ ...session, displayNames: { gomez: "Gomez" } })).toBeUndefined();
	});
});
