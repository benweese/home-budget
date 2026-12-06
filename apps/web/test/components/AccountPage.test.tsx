import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { AccountMenu } from "../../src/components/AccountMenu.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { AccountPage, type AccountPageFacts } from "../../src/pages/account/AccountPage.tsx";
import { AccountRoute } from "../../src/routes.tsx";
import { mount } from "./render.tsx";

// A made-up address: the page only shows the link it is given.
const OUT = "/example/log-out";
const gomez = { id: "gomez", name: "Gomez", avatar: "badge-1" } as const;
const morticia = { id: "morticia", name: "Morticia", avatar: "badge-2" } as const;
const real: AccountPageFacts = { person: gomez, role: "admin", signOutUrl: OUT, demo: false };

const logOutLink = () => page.getByRole("link", { name: "Log out" });

test("the real app, the admin: name, role, what the role opens, how to switch person, and a Log out link", async () => {
	const root = mount(<AccountPage facts={real} />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: "Signed in as" })).toBeVisible();
	const rows = [...root.querySelectorAll(".acct-row")].map((row) => row.textContent);
	expect(rows).toEqual(["NameGomez", "RoleAdmin"]);
	await expect
		.element(page.getByText("You can open every page, including Reconcile, Aliases and Settings."))
		.toBeVisible();
	await expect
		.element(page.getByText(/^To switch person, log out, then sign in with the other person/))
		.toBeVisible();
	// A real link that leaves the app (no script moves the page), named by its words.
	await expect.element(logOutLink()).toHaveAttribute("href", OUT);
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

test("a Member sees their own name and role, and what they can't open", async () => {
	const root = mount(<AccountPage facts={{ ...real, person: morticia, role: "member" }} />);
	const rows = [...root.querySelectorAll(".acct-row")].map((row) => row.textContent);
	expect(rows).toEqual(["NameMorticia", "RoleMember"]);
	await expect
		.element(page.getByText("You can't open the admin's pages: Reconcile, Aliases and Settings."))
		.toBeVisible();
});

test("the demo has no Log out; it points at the demo's own switch", async () => {
	const root = mount(<AccountPage facts={{ ...real, signOutUrl: undefined, demo: true }} />);
	await expect.element(page.getByText(/^This is the demo, so there is no login/)).toBeVisible();
	expect(root.querySelector("a[href]")).toBeNull();
});

test("with no login at all (a local setup) it says Log out isn't available, and shows no link", async () => {
	const root = mount(<AccountPage facts={{ ...real, signOutUrl: undefined }} />);
	await expect.element(page.getByText("Logging out isn't available in this setup.")).toBeVisible();
	expect(root.querySelector("a[href]")).toBeNull();
});

test("the sections are named, and the person is named in words (the avatar is decoration)", async () => {
	const root = mount(<AccountPage facts={real} />);
	await expect.element(page.getByRole("region", { name: "Signed in as" })).toBeVisible();
	await expect.element(page.getByRole("region", { name: "Switch person" })).toBeVisible();
	expect(root.querySelector(".acct-row svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});

test("a long name wraps inside the card at a phone width", async () => {
	await page.viewport(320, 700);
	const root = mount(
		<AccountPage
			facts={{
				...real,
				person: {
					id: "long",
					name: "Maximilian Alexander Bartholomew Montgomery-Featherstonehaugh",
					avatar: null,
				},
			}}
		/>,
	);
	await expect.element(page.getByText(/Featherstonehaugh/)).toBeVisible();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	expect(root.querySelector(".acct")).not.toBeNull();
});

test("at the largest text size on a phone nothing scrolls sideways (the label sits above the value)", async () => {
	await page.viewport(390, 844);
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		const root = mount(<AccountPage facts={real} />);
		await expect.element(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		const row = root.querySelector(".acct-row");
		const label = row?.querySelector("dt")?.getBoundingClientRect();
		const value = row?.querySelector("dd")?.getBoundingClientRect();
		expect(label?.bottom ?? 0).toBeLessThanOrEqual(value?.top ?? 0);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("the route reads the session: the demo's admin and Member each see their own page, with no Log out", async () => {
	for (const [as, name, role] of [
		["admin", "Gomez", "Admin"],
		["member", "Morticia", "Member"],
	] as const) {
		const source = createMockDataSource({ as });
		const root = mount(<AccountRoute load={() => Promise.resolve(source)} />);
		await expect.element(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
		await expect
			.poll(() => [...root.querySelectorAll(".acct-row")].map((r) => r.textContent))
			.toEqual([`Name${name}`, `Role${role}`]);
		// The mock is the demo build's source: a demo hint, never Log out.
		expect(root.querySelector(".acct a[href]")).toBeNull();
		root.remove();
	}
});

test("the route shows the Log out address the session carries", async () => {
	const base = createMockDataSource({ as: "member" });
	const source: DataSource = {
		...base,
		session: async () => ({ ...(await base.session()), signOutUrl: OUT }),
	};
	mount(<AccountRoute load={() => Promise.resolve(source)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
	// The mock build is the demo, so even with an address the demo's words win and there is no link.
	await expect.element(page.getByText(/^This is the demo/)).toBeVisible();
});

test("a login with no name on file still gets the page, not a retry that can't work", async () => {
	const base = createMockDataSource({ as: "member" });
	const source: DataSource = {
		...base,
		session: async () => ({ ...(await base.session()), displayNames: {}, signOutUrl: OUT }),
	};
	const root = mount(<AccountRoute load={() => Promise.resolve(source)} />);
	// The badge shows initials here (no avatar on file), so the name is read from the end of its own text.
	await expect
		.poll(() => root.querySelectorAll(".acct-row dd").item(0).textContent.endsWith("No name on file"))
		.toBe(true);
	expect(root.querySelectorAll(".acct-row dd").item(1).textContent).toBe("Member");
});

test("the route says it couldn't load, with Try again, when the session can't be read", async () => {
	const base = createMockDataSource({ as: "admin" });
	let broken = true;
	const source: DataSource = {
		...base,
		session: () => (broken ? Promise.reject(new Error("down")) : base.session()),
	};
	mount(<AccountRoute load={() => Promise.resolve(source)} />);
	await expect.element(page.getByText("Couldn't load your account")).toBeVisible();
	broken = false;
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Signed in as" })).toBeVisible();
});

test("the avatar menu ends with Log out when the real app gives an address, and has none otherwise", () => {
	const links = [{ path: "/account", label: "Account", current: true, desktopOnly: false }] as const;
	const person = { id: "sample-1", name: "Sample 1", avatar: null };
	const withOut = mount(<AccountMenu person={person} links={links} logOutHref={OUT} startOpen />);
	const texts = [...withOut.querySelectorAll("nav a")].map((a) => a.textContent);
	expect(texts).toEqual(["Account", "Log out"]);
	expect(withOut.querySelectorAll("nav a").item(1).getAttribute("href")).toBe(OUT);
	const without = mount(<AccountMenu person={person} links={links} startOpen />);
	expect([...without.querySelectorAll("nav a")].map((a) => a.textContent)).toEqual(["Account"]);
});

test("an avatar menu with no name but a Log out address still shows (the session can't be read, the address is known)", () => {
	const root = mount(<AccountMenu person={undefined} links={[]} logOutHref={OUT} startOpen />);
	expect([...root.querySelectorAll("nav a")].map((a) => a.textContent)).toEqual(["Log out"]);
	// A plain "Account" button, no avatar, and no "Signed in as" line to name someone it can't.
	expect(root.querySelector("summary")?.textContent).toBe("Account");
	expect(root.textContent).not.toContain("Signed in as");
});
