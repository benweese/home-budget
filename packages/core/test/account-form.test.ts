import { describe, expect, it } from "vitest";
import {
	ACCOUNT_CARDS_MAX,
	ACCOUNT_NAME_MAX,
	AVATAR_COLOURS,
	AVATAR_KEYS,
	AVATAR_NAMES,
	PICTURE_WORDS,
	accountAvatarCheck,
	accountCardCheck,
	accountAvatarChangeCheck,
	applyAvatarSet,
	accountColourCheck,
	accountDraft,
	accountNameCheck,
	accountPhoneCheck,
	avatarChoices,
	avatarColourChoices,
	phoneEndOf,
	type AccountProfile,
} from "../src/index.ts";
import { dataUrl, png } from "./support/pictures.ts";

// Digit runs are built from parts: nothing here is a real phone or card number.
const PHONE = ["555", "010", "4567"].join("");
const CARD = ["12", "34"].join("");

const profile: AccountProfile = {
	name: "Morticia",
	avatar: "badge-2",
	colour: null,
	picture: null,
	phoneEnd: "4567",
	cards: [{ id: "card-a", last4: CARD }],
};

describe("accountNameCheck", () => {
	it("trims and accepts a plain name", () => {
		expect(accountNameCheck("  Morticia  ", [])).toEqual({ ok: true, value: "Morticia" });
	});
	it("refuses a blank name", () => {
		expect(accountNameCheck("   ", [])).toEqual({ ok: false, error: "Enter your name." });
		expect(accountNameCheck("", [])).toEqual({ ok: false, error: "Enter your name." });
	});
	it("takes exactly 40 characters and refuses 41", () => {
		expect(ACCOUNT_NAME_MAX).toBe(40);
		expect(accountNameCheck("a".repeat(40), []).ok).toBe(true);
		expect(accountNameCheck("a".repeat(41), [])).toEqual({
			ok: false,
			error: "Use 40 characters or fewer.",
		});
	});
	it("counts the length after trimming, in whole characters", () => {
		expect(accountNameCheck(` ${"a".repeat(40)} `, []).ok).toBe(true);
		// An emoji is two UTF-16 units but one character.
		expect(accountNameCheck("😀".repeat(40), []).ok).toBe(true);
		expect(accountNameCheck("😀".repeat(41), []).ok).toBe(false);
	});
	it("refuses a control character, a line break or a tab, in the middle too", () => {
		for (const bad of ["Mor\nticia", "Mor\tticia", "Mor\u0000ticia", "Mor\u007fticia", "Mor\u001fticia"]) {
			expect(accountNameCheck(bad, [])).toEqual({
				ok: false,
				error: "Use plain text, with no line breaks.",
			});
		}
		// A space is fine; so is a character just past the controls.
		expect(accountNameCheck("Mor ticia", []).ok).toBe(true);
		expect(accountNameCheck("Mor\u00a1ticia", []).ok).toBe(true);
	});
	it("refuses a name another person has, whatever the capitals", () => {
		const taken = ["Gomez", "Wednesday"];
		for (const typed of ["Gomez", "gomez", "GOMEZ", " gOmEz "]) {
			expect(accountNameCheck(typed, taken)).toEqual({
				ok: false,
				error: "Someone else in the household already has that name. Pick another.",
			});
		}
		expect(accountNameCheck("Gomezz", taken).ok).toBe(true);
	});
	it("compares against another person's name with its spaces trimmed too", () => {
		expect(accountNameCheck("Gomez", [" Gomez "]).ok).toBe(false);
	});
	it("refuses invisible and direction-changing characters, line separators and unassigned code points", () => {
		const words = { ok: false, error: "Use plain text, with no line breaks." };
		for (const bad of [
			"\u200b", // a zero-width space on its own is not a name
			"Mor\u200bticia",
			"\u200bMorticia",
			"Mor\u2028ticia", // line separator
			"Mor\u2029ticia", // paragraph separator
			"Mor\u202eticia", // right-to-left override
			"Mor\u2066ticia", // isolate
			"Mor\u0085ticia", // next line
			"Mor\ufeffticia", // byte-order mark
			"Mor\u0378ticia", // unassigned
			"Mor\ue000ticia", // private use
		]) {
			expect(accountNameCheck(bad, []), JSON.stringify(bad)).toEqual(words);
		}
	});
	it("turns any run of spaces inside a name into one space, and counts the length after that", () => {
		expect(accountNameCheck("Mor   ticia\u00a0\u00a0Addams", [])).toEqual({
			ok: true,
			value: "Mor ticia Addams",
		});
		expect(accountNameCheck(`${"a".repeat(20)}${" ".repeat(30)}${"b".repeat(19)}`, [])).toEqual({
			ok: true,
			value: `${"a".repeat(20)} ${"b".repeat(19)}`,
		});
		expect(accountNameCheck("\u00a0\u3000 ", [])).toEqual({ ok: false, error: "Enter your name." });
	});
	it("treats look-alike spellings of a taken name as taken (compatibility forms, capitals, spacing)", () => {
		const taken = ["Gomez Addams"];
		for (const typed of [
			"\uff27\uff4f\uff4d\uff45\uff5a Addams",
			"GOMEZ   ADDAMS",
			"Gomez\u00a0Addams",
			"\uff27omez addams",
		]) {
			expect(accountNameCheck(typed, taken), JSON.stringify(typed)).toEqual({
				ok: false,
				error: "Someone else in the household already has that name. Pick another.",
			});
		}
		// Another person's name is compared the same way.
		expect(accountNameCheck("Gomez Addams", ["\uff27omez  Addams"]).ok).toBe(false);
		expect(accountNameCheck("Gomez Addamz", taken).ok).toBe(true);
	});
});

describe("accountPhoneCheck", () => {
	it("keeps digits and a leading plus, dropping spaces, dashes, dots and brackets", () => {
		expect(accountPhoneCheck("555-010-4567")).toEqual({ ok: true, value: PHONE });
		expect(accountPhoneCheck("(555) 010.4567")).toEqual({ ok: true, value: PHONE });
		expect(accountPhoneCheck(`+1 ${PHONE}`)).toEqual({ ok: true, value: `+1${PHONE}` });
	});
	it("takes 10 to 15 digits and no fewer or more", () => {
		expect(accountPhoneCheck("1".repeat(9)).ok).toBe(false);
		expect(accountPhoneCheck("1".repeat(10)).ok).toBe(true);
		expect(accountPhoneCheck("1".repeat(15)).ok).toBe(true);
		expect(accountPhoneCheck("1".repeat(16)).ok).toBe(false);
		expect(accountPhoneCheck(`+${"1".repeat(15)}`).ok).toBe(true);
		expect(accountPhoneCheck(`+${"1".repeat(16)}`).ok).toBe(false);
	});
	it("refuses letters, a plus in the middle and nothing at all", () => {
		expect(accountPhoneCheck(`${PHONE} ext 2`)).toEqual({
			ok: false,
			error: "A phone number has digits only. Leave out letters and words like ext.",
		});
		const odd = accountPhoneCheck(`${PHONE.slice(0, 5)}+${PHONE.slice(5)}`);
		expect(odd).toEqual({
			ok: false,
			error: "That isn't a phone number: use 10 to 15 digits, with an optional + at the start.",
		});
		expect(accountPhoneCheck(`${PHONE} EXT 2`).ok).toBe(false);
		expect(accountPhoneCheck("")).toEqual({ ok: false, error: "Type a new phone number." });
		expect(accountPhoneCheck("   ")).toEqual({ ok: false, error: "Type a new phone number." });
	});
	it("never repeats what was typed in its words", () => {
		for (const typed of ["abc", "12", PHONE + "x", "", "+"]) {
			const result = accountPhoneCheck(typed);
			if (!result.ok && typed.length > 1) expect(result.error).not.toContain(typed);
		}
	});
});

describe("phoneEndOf", () => {
	it("is the last four digits, or none", () => {
		expect(phoneEndOf(PHONE)).toBe("4567");
		expect(phoneEndOf(`+1${PHONE}`)).toBe("4567");
		expect(phoneEndOf(null)).toBeNull();
		expect(phoneEndOf("")).toBeNull();
		expect(phoneEndOf("123")).toBeNull();
		expect(phoneEndOf("+123")).toBeNull();
		expect(phoneEndOf("1234")).toBe("1234");
	});
});

describe("accountCardCheck", () => {
	it("takes exactly four digits, trimmed", () => {
		expect(accountCardCheck(" 1234 ", [], 0)).toEqual({ ok: true, value: "1234" });
		for (const bad of ["123", "12345", "12a4", "12 34", "", "    ", "١٢٣٤"]) {
			expect(accountCardCheck(bad, [], 0).ok).toBe(false);
		}
	});
	it("says the four digits are what to type, without repeating what was typed", () => {
		expect(accountCardCheck("12", [], 0)).toEqual({
			ok: false,
			error: "Type the last four digits of the card: four digits, nothing else.",
		});
		expect(accountCardCheck("", [], 0)).toEqual({
			ok: false,
			error: "Type the last four digits of the card: four digits, nothing else.",
		});
	});
	it("refuses a card already on an account without saying whose", () => {
		expect(accountCardCheck("1234", ["0000", "1234"], 0)).toEqual({
			ok: false,
			error: "That card is already on an account.",
		});
		expect(accountCardCheck("1235", ["0000", "1234"], 0).ok).toBe(true);
	});
	it("allows up to the most cards and no more", () => {
		expect(ACCOUNT_CARDS_MAX).toBe(8);
		expect(accountCardCheck("1234", [], ACCOUNT_CARDS_MAX - 1).ok).toBe(true);
		expect(accountCardCheck("1234", [], ACCOUNT_CARDS_MAX)).toEqual({
			ok: false,
			error: "You have the most cards the app keeps (8). Remove one first.",
		});
	});
});

describe("avatars: written names and the choice", () => {
	it("gives every key a written name", () => {
		expect(AVATAR_NAMES["badge-1"]).toBe("Diamond");
		expect(AVATAR_NAMES.bobcat).toBe("Bobcat");
		expect(Object.keys(AVATAR_NAMES)).toEqual([...AVATAR_KEYS]);
	});
	it("lists every key, then Initials", () => {
		const choices = avatarChoices();
		expect(choices.map((c) => c.value)).toEqual([...AVATAR_KEYS, "initials"]);
		expect(choices.map((c) => c.label)).toEqual([...AVATAR_KEYS.map((key) => AVATAR_NAMES[key]), "Initials"]);
		expect(choices.at(0)?.key).toBe("badge-1");
		expect(choices.at(-1)?.key).toBeNull();
	});
	it("checks a choice: a key, or Initials as none; anything else is refused", () => {
		expect(accountAvatarCheck("badge-3")).toEqual({ ok: true, value: "badge-3" });
		expect(accountAvatarCheck("initials")).toEqual({ ok: true, value: null });
		for (const bad of ["badge-7", "Badge-3", "", " initials", "https://example.com/a.png"]) {
			expect(accountAvatarCheck(bad)).toEqual({ ok: false, error: "Pick one of the icons, or Initials." });
		}
	});
});

describe("accountDraft", () => {
	it("starts the form from what is saved: the name, and the avatar as a choice", () => {
		expect(accountDraft(profile, "morticia")).toEqual({
			name: "Morticia",
			avatar: "badge-2",
			colour: "teal",
		});
		expect(accountDraft({ ...profile, avatar: null }, "a")).toEqual({
			name: "Morticia",
			avatar: "initials",
			colour: "teal",
		});
		expect(accountDraft({ ...profile, avatar: null, colour: "green" }, "a").colour).toBe("green");
	});
});

describe("colours: the choices and the check", () => {
	it("lists every colour of the palette by its written name", () => {
		expect(avatarColourChoices().map((c) => c.value)).toEqual([...AVATAR_COLOURS]);
		expect(avatarColourChoices().map((c) => c.label)).toEqual([
			"Violet",
			"Teal",
			"Pink",
			"Blue",
			"Sand",
			"Orange",
			"Green",
			"Silver",
		]);
	});
	it("checks a colour: a palette key; anything else is refused", () => {
		expect(accountColourCheck("teal")).toEqual({ ok: true, value: "teal" });
		for (const bad of ["Teal", "", "#5cc4c4", "red"]) {
			expect(accountColourCheck(bad)).toEqual({ ok: false, error: "Pick one of the colours." });
		}
	});
});

describe("applyAvatarSet", () => {
	const now = { avatar: "owl", colour: "pink", picture: "data:image/png;base64,AAAA" } as const;
	it("replaces what was sent and keeps what was left out", () => {
		expect(applyAvatarSet(now, { avatar: "fish" })).toEqual({
			avatar: "fish",
			colour: "pink",
			picture: now.picture,
		});
		expect(applyAvatarSet(now, { avatar: null, colour: "teal" })).toEqual({
			avatar: null,
			colour: "teal",
			picture: now.picture,
		});
		expect(applyAvatarSet(now, { avatar: "owl", picture: null })).toEqual({
			avatar: "owl",
			colour: "pink",
			picture: null,
		});
		expect(
			applyAvatarSet(
				{ avatar: null, colour: null, picture: null },
				{ avatar: "star", colour: "sand", picture: "x" },
			),
		).toEqual({
			avatar: "star",
			colour: "sand",
			picture: "x",
		});
	});
});

describe("accountAvatarChangeCheck: the whole avatar form", () => {
	const picture = dataUrl("png", png(96, 96));
	it("takes an icon alone, and leaves out the parts that were not sent", () => {
		expect(accountAvatarChangeCheck({ avatar: "bobcat" })).toEqual({ ok: true, value: { avatar: "bobcat" } });
		expect(accountAvatarChangeCheck({ avatar: "initials" })).toEqual({ ok: true, value: { avatar: null } });
	});
	it("takes a colour and a picture too, and null as 'remove the picture'", () => {
		expect(accountAvatarChangeCheck({ avatar: "owl", colour: "pink", picture })).toEqual({
			ok: true,
			value: { avatar: "owl", colour: "pink", picture },
		});
		expect(accountAvatarChangeCheck({ avatar: "owl", picture: null })).toEqual({
			ok: true,
			value: { avatar: "owl", picture: null },
		});
	});
	it("refuses a bad icon first, then a bad colour, then a bad picture, saying why and writing nothing", () => {
		expect(accountAvatarChangeCheck({ avatar: "nope", colour: "nope", picture: "x" })).toEqual({
			ok: false,
			error: "Pick one of the icons, or Initials.",
		});
		expect(accountAvatarChangeCheck({ avatar: "owl", colour: "nope", picture: "x" })).toEqual({
			ok: false,
			error: "Pick one of the colours.",
		});
		const answer = accountAvatarChangeCheck({
			avatar: "owl",
			colour: "teal",
			picture: "https://example.com/a.png",
		});
		expect(answer).toEqual({ ok: false, error: PICTURE_WORDS.notPicture });
	});
});
