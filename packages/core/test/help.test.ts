import { describe, expect, it } from "vitest";
import { ADMIN_FALLBACK_NAME, partnerHelp, partnerHome, type PartnerSnapshot } from "../src/index.ts";

// Made-up household: the admin's name is a setting, never code; the text link is the ready-made start only.
const noLink: PartnerSnapshot = {
	viewerId: "morticia",
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 0,
	freshness: { mode: "live", lastLiveOkAt: 0, needsReauth: false },
	tagVocabulary: { envelopes: [], owners: [] },
	ledger: { openingCents: 0, entries: [], recurring: [], moves: [], setAside: [], envelopes: [] },
};
const base: PartnerSnapshot = { ...noLink, adminSmsLink: ["sms:+1", "555", "0100", "?&body="].join("") };

describe("partnerHelp", () => {
	it("names the admin from the people, and gives a Member a text link with the message on the end", () => {
		const help = partnerHelp(base);
		expect(help.admin).toEqual({ id: "gomez", name: "Gomez", known: true });
		expect(help.viewer).toEqual({ id: "morticia", name: "Morticia", isAdmin: false });
		expect(help.textAdmin).toEqual({
			label: "Text Gomez",
			message: "Hi Gomez, I need help with the budget app.",
			smsHref: `${base.adminSmsLink ?? ""}Hi%20Gomez%2C%20I%20need%20help%20with%20the%20budget%20app.`,
		});
	});

	it("the number only travels inside the ready-made link: no field of its own, none in the words", () => {
		const help = partnerHelp(base);
		expect(Object.keys(help.textAdmin ?? {}).sort()).toEqual(["label", "message", "smsHref"]);
		expect(`${help.textAdmin?.label ?? ""} ${help.textAdmin?.message ?? ""}`).not.toMatch(/\d/);
		expect(help.textAdmin?.smsHref).toMatch(/^sms:\+?\d{7,15}\?&body=/);
	});

	it("with no link set, the text still has its message to copy and no sms address", () => {
		const help = partnerHelp(noLink);
		expect(help.textAdmin?.label).toBe("Text Gomez");
		expect(Object.keys(help.textAdmin ?? {})).toEqual(["label", "message"]);
	});

	it("the admin asks nobody: no text for the admin's own view", () => {
		const help = partnerHelp({ ...base, viewerId: "gomez" });
		expect(help.viewer.isAdmin).toBe(true);
		expect(help.textAdmin).toBeUndefined();
		expect(help.admin.name).toBe("Gomez");
	});

	it("trims stray spaces from the admin's name", () => {
		const padded = partnerHelp({
			...base,
			people: [
				{ id: "gomez", name: "  Gomez ", role: "admin", avatar: null },
				{ id: "morticia", name: "Morticia", role: "member", avatar: null },
			],
		});
		expect(padded.admin.name).toBe("Gomez");
		expect(padded.textAdmin?.label).toBe("Text Gomez");
	});

	it("uses whatever name settings give the admin", () => {
		const renamed = partnerHelp({
			...base,
			people: [
				{ id: "ada", name: "Ada", role: "admin", avatar: null },
				{ id: "morticia", name: "Morticia", role: "member", avatar: null },
			],
		});
		expect(renamed.admin.name).toBe("Ada");
		expect(renamed.textAdmin?.label).toBe("Text Ada");
		expect(renamed.textAdmin?.message).toBe("Hi Ada, I need help with the budget app.");
	});

	it("falls back to 'the admin' (and no text) when no admin is named", () => {
		const none = partnerHelp({
			...base,
			people: [base.people[1] ?? { id: "x", name: "X", role: "member", avatar: null }],
		});
		expect(ADMIN_FALLBACK_NAME).toBe("the admin");
		expect(none.admin).toEqual({ id: undefined, name: "the admin", known: false });
		expect(none.textAdmin).toBeUndefined();
		expect(none.viewer.isAdmin).toBe(false);
	});

	it("falls back too when the admin's name is blank", () => {
		const blank = partnerHelp({
			...base,
			people: [
				{ id: "gomez", name: "   ", role: "admin", avatar: null },
				{ id: "morticia", name: "Morticia", role: "member", avatar: null },
			],
		});
		expect(blank.admin.name).toBe("the admin");
		expect(blank.admin.known).toBe(false);
		expect(blank.textAdmin).toBeUndefined();
	});

	it("an unknown viewer is treated as a Member, not an error (this page must open when things are wrong)", () => {
		const help = partnerHelp({ ...base, viewerId: "nobody" });
		expect(help.viewer).toEqual({ id: "nobody", name: undefined, isAdmin: false });
		expect(help.textAdmin?.label).toBe("Text Gomez");
	});

	it("two admins: names the first one, as Partner's page does, and a blank first name is not skipped for the second", () => {
		const two: PartnerSnapshot = {
			...base,
			people: [
				{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
				{ id: "ada", name: "Ada", role: "admin", avatar: null },
				{ id: "morticia", name: "Morticia", role: "member", avatar: null },
			],
		};
		expect(partnerHelp(two).admin.name).toBe("Gomez");
		const blankFirst = partnerHelp({
			...two,
			people: [{ id: "gomez", name: " ", role: "admin", avatar: null }, ...two.people.slice(1)],
		});
		expect(blankFirst.admin).toEqual({ id: undefined, name: "the admin", known: false });
	});

	it("a second admin counts as an admin by role, and has no one to text either (no link is promised)", () => {
		const help = partnerHelp({
			...base,
			viewerId: "ada",
			people: [
				{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
				{ id: "ada", name: "Ada", role: "admin", avatar: null },
			],
		});
		expect(help.viewer.isAdmin).toBe(true);
		expect(help.admin.name).toBe("Gomez");
		expect(help.textAdmin).toBeUndefined();
	});

	it("names the same person as Partner's page, trimmed the same way", () => {
		const padded: PartnerSnapshot = {
			...base,
			people: [
				{ id: "gomez", name: "  Gomez ", role: "admin", avatar: null },
				{ id: "morticia", name: "Morticia", role: "member", avatar: null },
			],
		};
		const home = partnerHome(padded, new Date("2026-12-03T15:00:00Z"));
		expect(home.admin.name).toBe(partnerHelp(padded).admin.name);
		expect(home.admin.name).toBe("Gomez");
	});
});
