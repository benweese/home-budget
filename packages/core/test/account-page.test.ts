import { describe, expect, it } from "vitest";
import { accountPage, type AccountPageFacts } from "../src/index.ts";

const real: AccountPageFacts = { name: "Gomez", role: "admin", signOut: true, demo: false };

describe("accountPage: who is signed in", () => {
	it("names the person and the role as rows", () => {
		const page = accountPage(real);
		expect(page.title).toBe("Your account");
		expect(page.rows).toEqual([
			{ label: "Name", value: "Gomez" },
			{ label: "Role", value: "Admin" },
		]);
	});

	it("says what each role can open", () => {
		expect(accountPage(real).roleNote).toBe(
			"You can open every page, including Reconcile, Aliases and Settings.",
		);
		const member = accountPage({ ...real, name: "Morticia", role: "member" });
		expect(member.rows.at(1)).toEqual({ label: "Role", value: "Member" });
		expect(member.roleNote).toBe("You can't open the admin's pages: Reconcile, Aliases and Settings.");
	});
});

describe("accountPage: logging out", () => {
	it("offers Log out on the real app, with how to switch person", () => {
		const page = accountPage(real);
		expect(page.logOut).toEqual({ kind: "button", label: "Log out" });
		expect(page.switchHint).toBe(
			"To switch person, log out, then sign in with the other person's Google account. If Google signs you straight back in as the same person, choose “Use another account” on Google's page.",
		);
	});

	it("offers no Log out on the demo, and points at the demo's switch instead", () => {
		const page = accountPage({ ...real, signOut: false, demo: true });
		expect(page.logOut).toEqual({ kind: "none" });
		expect(page.switchHint).toBe(
			"This is the demo, so there is no login. Use the “Logged in as” button at the top to switch person.",
		);
	});

	it("says so plainly when there is neither a login nor the demo (a local test setup)", () => {
		const page = accountPage({ ...real, signOut: false, demo: false });
		expect(page.logOut).toEqual({ kind: "none" });
		expect(page.switchHint).toBe("Logging out isn't available in this setup.");
	});

	it("never offers Log out in the demo, even if a sign-out address exists", () => {
		expect(accountPage({ ...real, signOut: true, demo: true }).logOut).toEqual({ kind: "none" });
	});
});
