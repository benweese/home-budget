import { describe, expect, it } from "vitest";
import {
	accountCardBodySchema,
	accountChangeBodySchema,
	accountProfileSchema,
	accountRemoveBodySchema,
	accountResultSchema,
} from "../src/account-wire.ts";
import { dataUrl, png } from "./support/pictures.ts";

// Digit runs are built from parts: nothing here is a real phone or card number.
const WHOLE_PHONE = ["555", "010", "4567"].join("");

const profile = {
	name: "Morticia",
	avatar: null,
	colour: null,
	picture: null,
	phoneEnd: "4567",
	cards: [{ id: "c1", last4: "1031" }],
};

describe("accountProfileSchema", () => {
	it("takes a profile with the last four digits of a phone, or none", () => {
		expect(accountProfileSchema.safeParse(profile).success).toBe(true);
		expect(accountProfileSchema.safeParse({ ...profile, phoneEnd: null }).success).toBe(true);
	});
	it("refuses a whole phone number where the last four digits go", () => {
		expect(accountProfileSchema.safeParse({ ...profile, phoneEnd: WHOLE_PHONE }).success).toBe(false);
		expect(accountProfileSchema.safeParse({ ...profile, phoneEnd: "45" }).success).toBe(false);
	});
	it("refuses a card that is not four digits and an avatar that is not a built-in key", () => {
		expect(
			accountProfileSchema.safeParse({ ...profile, cards: [{ id: "c1", last4: "10312" }] }).success,
		).toBe(false);
		expect(accountProfileSchema.safeParse({ ...profile, avatar: "https://example.test/a.png" }).success).toBe(
			false,
		);
	});
});

describe("the avatar on the wire", () => {
	const picture = dataUrl("png", png(96, 96));
	it("a profile carries a palette colour and a picture's data address, or none", () => {
		expect(accountProfileSchema.safeParse({ ...profile, colour: "teal", picture }).success).toBe(true);
		expect(accountProfileSchema.safeParse({ ...profile, colour: "red" }).success).toBe(false);
		expect(
			accountProfileSchema.safeParse({ ...profile, picture: "https://example.test/a.png" }).success,
		).toBe(false);
		expect(
			accountProfileSchema.safeParse({ ...profile, picture: `data:image/png;base64,${"A".repeat(20000)}` })
				.success,
		).toBe(false);
		const { colour: _c, ...noColour } = profile;
		expect(accountProfileSchema.safeParse(noColour).success).toBe(false);
	});
	it("an avatar change is the icon, with the colour and the picture only when set, and nothing else", () => {
		expect(accountChangeBodySchema.safeParse({ field: "avatar", avatar: "owl" }).success).toBe(true);
		expect(
			accountChangeBodySchema.safeParse({ field: "avatar", avatar: "owl", colour: "teal", picture }).success,
		).toBe(true);
		expect(accountChangeBodySchema.safeParse({ field: "avatar", avatar: "owl", picture: null }).success).toBe(
			true,
		);
		expect(accountChangeBodySchema.safeParse({ field: "avatar", avatar: "owl", picture: 1 }).success).toBe(
			false,
		);
		expect(
			accountChangeBodySchema.safeParse({ field: "avatar", avatar: "owl", person: "gomez" }).success,
		).toBe(false);
		expect(
			accountChangeBodySchema.safeParse({
				field: "avatar",
				avatar: "owl",
				picture: `data:image/png;base64,${"A".repeat(20000)}`,
			}).success,
		).toBe(false);
	});
});

describe("request bodies are strict", () => {
	it("a change names one field and carries nothing else (no person id)", () => {
		expect(accountChangeBodySchema.safeParse({ field: "name", name: "Mortimer" }).success).toBe(true);
		expect(accountChangeBodySchema.safeParse({ field: "phone", phone: null }).success).toBe(true);
		expect(
			accountChangeBodySchema.safeParse({ field: "name", name: "Mortimer", person: "gomez" }).success,
		).toBe(false);
		expect(accountChangeBodySchema.safeParse({ field: "name", phone: "x" }).success).toBe(false);
		expect(accountChangeBodySchema.safeParse({ field: "other", name: "x" }).success).toBe(false);
	});
	it("a card and a removal carry only their own keys", () => {
		expect(accountCardBodySchema.safeParse({ last4: "1031", requestId: "r1" }).success).toBe(true);
		expect(accountCardBodySchema.safeParse({ last4: "1031", requestId: "r1", owner: "gomez" }).success).toBe(
			false,
		);
		expect(accountCardBodySchema.safeParse({ last4: "1031", requestId: "x".repeat(55) }).success).toBe(false);
		expect(accountRemoveBodySchema.safeParse({ id: "c1" }).success).toBe(true);
		expect(accountRemoveBodySchema.safeParse({}).success).toBe(false);
		expect(accountRemoveBodySchema.safeParse({ id: "c1", extra: 1 }).success).toBe(false);
	});
});

describe("accountResultSchema", () => {
	it("knows saved, refused and gone, and nothing else", () => {
		expect(accountResultSchema.safeParse({ kind: "saved", profile }).success).toBe(true);
		expect(accountResultSchema.safeParse({ kind: "refused", field: "card", error: "No." }).success).toBe(
			true,
		);
		expect(accountResultSchema.safeParse({ kind: "gone", message: "Gone.", profile }).success).toBe(true);
		expect(accountResultSchema.safeParse({ kind: "refused", field: "email", error: "No." }).success).toBe(
			false,
		);
		expect(accountResultSchema.safeParse({ kind: "other" }).success).toBe(false);
	});
});
