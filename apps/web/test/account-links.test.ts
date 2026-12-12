import { describe, expect, it } from "vitest";
import { accountLists, ACCOUNT_EXTRA_LINKS } from "../src/pages/account/account-links.ts";
import type { AccountLink } from "../src/route-match.ts";

const row = (path: string, section: AccountLink["section"]): AccountLink => ({
	path,
	label: path,
	about: `About ${path}.`,
	section,
});

describe("accountLists", () => {
	it("files rows under their section in the sections' order, keeping each section's own order", () => {
		const lists = accountLists(
			[row("/a", "Settings and help"), row("/b", "Manage"), row("/c", "Manage")],
			[],
		);
		expect(lists.map((l) => [l.title, l.rows.map((r) => r.path)])).toEqual([
			["Manage", ["/b", "/c"]],
			["Settings and help", ["/a"]],
		]);
	});

	it("leaves out a section with no row (a Member has no Manage)", () => {
		expect(accountLists([], undefined).map((l) => l.title)).toEqual(["Settings and help"]);
		expect(accountLists([], []).map((l) => l.title)).toEqual([]);
	});

	it("puts the extra rows after the registry's rows in their section", () => {
		const extra = [row("/extra", "Settings and help")];
		const lists = accountLists([row("/s", "Settings and help")], extra);
		expect(lists[0]?.rows.map((r) => r.path)).toEqual(["/s", "/extra"]);
	});

	it("has Help and emergency as the one extra row today, with a plain line", () => {
		expect(ACCOUNT_EXTRA_LINKS.map((l) => [l.path, l.label])).toEqual([["/help", "Help and emergency"]]);
		expect(ACCOUNT_EXTRA_LINKS.every((l) => l.about.length > 10)).toBe(true);
	});
});
