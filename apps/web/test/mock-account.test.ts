import { ACCOUNT_AUDIT_NOTES } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// The Worker runs the same cases in apps/worker/test/api/account.test.ts and the shared contract; these are the mock's own.
// Digit runs are built from parts: nothing here is a real phone or card number.
const PHONE = ["555", "010", "4567"].join("");
const mockFor = (as: "member" | "admin" = "member", more: Parameters<typeof createMockDataSource>[0] = {}) =>
	createMockDataSource({ as, now: demoNow, ...more });

describe("the mock's own details", () => {
	it("lists only the cards in use today: Morticia's old card ended in September", async () => {
		const source = mockFor();
		expect((await source.accountProfile()).cards.map((c) => c.last4)).toEqual(["1031"]);
		// The row is still there, ended: history, not deleted.
		expect(source.accountCards().some((c) => c.last4 === "0666" && c.owner === "morticia")).toBe(true);
	});

	it("a last four on an ended card is still on an account", async () => {
		const source = mockFor("admin");
		expect(await source.addAccountCard("0666", "request-0001")).toEqual({
			kind: "refused",
			field: "card",
			error: "That card is already on an account.",
		});
	});

	it("keeps the whole phone in its store only, and its audit notes say what happened and nothing more", async () => {
		const source = mockFor();
		await source.saveAccountProfile({ field: "name", name: "Morticia Addams" });
		await source.saveAccountProfile({ field: "avatar", avatar: "badge-4" });
		await source.saveAccountProfile({ field: "phone", phone: PHONE });
		await source.saveAccountProfile({ field: "phone", phone: PHONE });
		await source.saveAccountProfile({ field: "phone", phone: null });
		await source.saveAccountProfile({ field: "phone", phone: null });
		await source.addAccountCard("7701", "request-0002");
		await source.addAccountCard("7701", "request-0002");
		const id = source.accountCards().find((c) => c.last4 === "7701")?.id ?? "";
		await source.removeAccountCard(id);
		await source.removeAccountCard(id);
		expect(source.accountAudit()).toEqual([
			ACCOUNT_AUDIT_NOTES.name,
			ACCOUNT_AUDIT_NOTES.avatar,
			ACCOUNT_AUDIT_NOTES.phone,
			ACCOUNT_AUDIT_NOTES.phoneRemoved,
			ACCOUNT_AUDIT_NOTES.cardAdded,
			ACCOUNT_AUDIT_NOTES.cardRemoved,
		]);
		for (const note of source.accountAudit()) expect(note).not.toMatch(/\d|Addams|badge/);
	});

	it("a card removed is archived, never deleted, and its digits are free again", async () => {
		const source = mockFor();
		await source.addAccountCard("7701", "request-0003");
		const row = source.accountCards().find((c) => c.last4 === "7701");
		await source.removeAccountCard(row?.id ?? "");
		expect(source.accountCards().find((c) => c.id === row?.id)).toMatchObject({ archived: true });
		expect((await source.addAccountCard("7701", "request-0004")).kind).toBe("saved");
	});

	it("only one's own cards can be removed: another person's is gone and stays", async () => {
		const source = mockFor();
		const answer = await source.removeAccountCard("card-001");
		expect(answer.kind).toBe("gone");
		expect(source.accountCards().find((c) => c.id === "card-001")?.archived).toBe(false);
	});

	it("?avatars=none starts everyone with initials, and a pick shows in the session", async () => {
		const source = mockFor("member", { noAvatars: true });
		expect((await source.accountProfile()).avatar).toBeNull();
		expect((await source.session()).avatars["morticia"]).toBeNull();
		await source.saveAccountProfile({ field: "avatar", avatar: "badge-6" });
		expect((await source.session()).avatars["morticia"]).toBe("badge-6");
	});

	it("a name another person has is refused, children's too, and the person's own isn't", async () => {
		const source = mockFor();
		for (const name of ["Wednesday", "pugsley", "GOMEZ"]) {
			expect((await source.saveAccountProfile({ field: "name", name })).kind, name).toBe("refused");
		}
		expect((await source.saveAccountProfile({ field: "name", name: "MORTICIA" })).kind).toBe("saved");
	});

	it("is never shared between sources: each starts the household again", async () => {
		const a = mockFor();
		await a.saveAccountProfile({ field: "name", name: "Somebody" });
		expect((await mockFor().accountProfile()).name).toBe("Morticia");
	});
});
