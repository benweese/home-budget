import { beforeAll, describe, expect, test } from "vitest";
import { dashboardHome, partnerHome, SET_ASIDE_MISSING } from "@home-budget/core";
import { dashboardSnapshotSchema, partnerSnapshotSchema } from "@home-budget/core/wire";
import { settings as mockSettings } from "@home-budget/mocks";
import { call, NOW, seedApi, sql } from "./helpers.ts";

seedApi();

type Who = "gomez" | "morticia";
const read = async (path: string, as: Who): Promise<{ text: string; json: unknown }> => {
	const res = await call(path, { as });
	expect(res.status, `${as} ${path}`).toBe(200);
	const text = await res.text();
	return { text, json: JSON.parse(text) };
};
const dashboardOf = async (as: Who) =>
	dashboardSnapshotSchema.parse((await read("/api/snapshot/dashboard", as)).json);
const warningsFor = async (as: Who) => dashboardHome(await dashboardOf(as), new Date(NOW)).jobHealth.warnings;
/** Puts a text into the seeded row of a key (the tests restore it after). */
const put = (key: string, value: string) =>
	sql(`UPDATE settings SET value = '${value.replaceAll("'", "''")}' WHERE key = '${key}'`);

// The seed runs reconcile in dry-run, which is itself a warning on the line: go live so only Settings problems show.
beforeAll(async () => {
	await put("reconcile_mode", "live");
});

const LINK = `sms:${mockSettings.adminPhone}?&body=`;

describe("the admin's phone number", () => {
	test("both roles get the ready-made text-message link on both snapshots", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const partner = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", as)).json);
			expect(partner.adminSmsLink, as).toBe(LINK);
			expect((await dashboardOf(as)).adminSmsLink, as).toBe(LINK);
		}
	});

	test("the page turns it into the Text <admin> link with the message on the end", async () => {
		const snapshot = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json);
		const text = partnerHome(snapshot, new Date(NOW)).textAdmin;
		expect(text?.smsHref).toBe(`${LINK}${encodeURIComponent(text?.message ?? "")}`);
	});

	test("the bare number is never a field: it only appears inside the link, and on no Member answer elsewhere", async () => {
		const number = mockSettings.adminPhone;
		for (const path of ["/api/snapshot/partner", "/api/snapshot/dashboard"]) {
			for (const as of ["gomez", "morticia"] as const) {
				const { text, json } = await read(path, as);
				expect(Object.keys(json as object), `${as} ${path}`).not.toContain("adminPhone");
				expect(text.split(LINK).join(""), `${as} ${path}`).not.toContain(number);
				expect(text.split(LINK).length - 1, `${as} ${path}`).toBe(1);
			}
		}
		const digits = number.replace(/^\+/, "");
		for (const path of [
			"/api/me",
			"/api/people",
			"/api/entries?from=2026-01-01&to=2026-12-31",
			"/api/envelopes",
			"/api/forecast",
			"/api/balances",
			"/api/mortgage",
			"/api/job-health",
			"/api/dashboard",
		]) {
			for (const as of ["gomez", "morticia"] as const) {
				const { text } = await read(path, as);
				expect(text, `${as} ${path}`).not.toContain(digits);
			}
		}
		// The Settings page is the Admin's, and Member is refused it.
		expect((await call("/api/settings", { as: "morticia" })).status).toBe(403);
	});

	test("a value that isn't a phone number gives no link; the Admin is told, the Member only loses the link", async () => {
		await put("admin_phone", "call me maybe");
		try {
			const partner = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json);
			expect(partner.adminSmsLink).toBeUndefined();
			const text = partnerHome(partner, new Date(NOW)).textAdmin;
			expect(text?.smsHref).toBeUndefined();
			// The message can still be copied.
			expect(text?.message).toContain("Gomez");
			expect(await warningsFor("gomez")).toEqual([
				"The admin's phone number in Settings isn't a phone number, so there is no Text link.",
			]);
			expect((await dashboardOf("morticia")).settingsProblems).toBeUndefined();
			expect(await warningsFor("morticia")).toEqual([]);
			expect((await read("/api/snapshot/dashboard", "morticia")).text).not.toContain("call me maybe");
		} finally {
			await put("admin_phone", mockSettings.adminPhone);
		}
		expect((await dashboardOf("gomez")).adminSmsLink).toBe(LINK);
	});
});

describe("people's avatars", () => {
	test("a built-in key reaches both snapshots; a person with none, or an unknown key, reads as null", async () => {
		const keys = async (as: Who) => (await dashboardOf(as)).people.map((p) => [p.id, p.avatar]);
		expect(await keys("morticia")).toEqual([
			["gomez", "badge-1"],
			["morticia", "badge-2"],
		]);
		await sql(`UPDATE people SET avatar = 'https://example.com/me.png' WHERE id = 'gomez'`);
		await sql(`UPDATE people SET avatar = NULL WHERE id = 'morticia'`);
		try {
			for (const as of ["gomez", "morticia"] as const) {
				expect(await keys(as)).toEqual([
					["gomez", null],
					["morticia", null],
				]);
				const partner = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", as)).json);
				expect(partner.people.map((p) => p.avatar)).toEqual([null, null]);
			}
			await sql(`UPDATE people SET avatar = 'badge-6' WHERE id = 'gomez'`);
			expect((await keys("gomez")).at(0)).toEqual(["gomez", "badge-6"]);
		} finally {
			await sql(`UPDATE people SET avatar = 'badge-1' WHERE id = 'gomez'`);
			await sql(`UPDATE people SET avatar = 'badge-2' WHERE id = 'morticia'`);
		}
	});
});

describe("tag spellings as data", () => {
	test("the tag vocabulary lists each other spelling beside its envelope, for both roles", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const { tagVocabulary } = await dashboardOf(as);
			const tagsOf = (id: string) =>
				tagVocabulary.envelopes.filter((e) => e.envelopeId === id).map((e) => e.tag);
			expect(tagsOf("groceries"), as).toEqual(["groceries", "grocery", "grocer"]);
			expect(tagsOf("eatingout"), as).toEqual(["eatingout", "restaurants"]);
		}
	});

	test("an unreadable spelling list means none, with a warning for the Admin only", async () => {
		await put("tag_aliases", "nope");
		try {
			expect((await dashboardOf("morticia")).tagVocabulary.envelopes.map((e) => e.tag)).not.toContain(
				"grocery",
			);
			expect(await warningsFor("gomez")).toEqual([
				'The tag spellings in Settings can\'t be read. Use a JSON list like {"tag": ["spelling"]}.',
			]);
			expect(await warningsFor("morticia")).toEqual([]);
		} finally {
			await put("tag_aliases", JSON.stringify(mockSettings.tagAliases));
		}
		expect(await warningsFor("gomez")).toEqual([]);
	});

	test("a spelling that clashes, or a tag nothing uses, warns the Admin without naming anything private", async () => {
		await put(
			"tag_aliases",
			JSON.stringify({ groceries: ["shopping", "grocery"], ghosts: ["boo"], trains: ["rails"] }),
		);
		try {
			expect(await warningsFor("gomez")).toEqual([
				"#shopping is already a tag or another tag's spelling, so it is ignored.",
				"Nothing is tagged #ghosts, so its spellings are ignored.",
			]);
			const tags = (await dashboardOf("morticia")).tagVocabulary.envelopes.map((e) => e.tag);
			expect(tags).toContain("grocery");
			// Gomez's private envelope, and its other spelling, are not hers to see.
			expect(tags).not.toContain("rails");
			expect((await read("/api/snapshot/dashboard", "morticia")).text).not.toMatch(/rails|trains/);
			expect((await dashboardOf("gomez")).tagVocabulary.envelopes.map((e) => e.tag)).toContain("rails");
		} finally {
			await put("tag_aliases", JSON.stringify(mockSettings.tagAliases));
		}
	});
});

describe("tag spellings never carry another person's private tag", () => {
	test("a spelling typed as a private tag is ignored for a Member, and still warns the Admin", async () => {
		await put("tag_aliases", JSON.stringify({ groceries: ["trains"] }));
		try {
			const tags = (await dashboardOf("morticia")).tagVocabulary.envelopes.map((e) => e.tag);
			expect(tags).not.toContain("trains");
			expect(tags).toContain("groceries");
			for (const path of ["/api/snapshot/dashboard", "/api/snapshot/partner"]) {
				expect((await read(path, "morticia")).text, path).not.toMatch(/trains/);
			}
			expect(await warningsFor("gomez")).toEqual([
				"#trains is already a tag or another tag's spelling, so it is ignored.",
			]);
			expect(await warningsFor("morticia")).toEqual([]);
		} finally {
			await put("tag_aliases", JSON.stringify(mockSettings.tagAliases));
		}
	});
});

describe("the set-aside check", () => {
	test("is quiet while the amount is filled in", async () => {
		expect(await warningsFor("gomez")).toEqual([]);
	});

	test("warns the Admin when the amount in force is zero, in plain words, and not the Member", async () => {
		await put("set_aside", "0");
		await put("escrow", "0");
		try {
			expect(await warningsFor("gomez")).toEqual([SET_ASIDE_MISSING]);
			expect(await warningsFor("morticia")).toEqual([]);
			expect((await read("/api/snapshot/dashboard", "morticia")).text).not.toContain("isn't filled in");
		} finally {
			await put("set_aside", String(mockSettings.setAsideCents));
			await put("escrow", String(mockSettings.escrowCents));
		}
		expect(await warningsFor("gomez")).toEqual([]);
	});
});
