import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { AccountPage, type AccountPageFacts } from "../../src/pages/account/AccountPage.tsx";
import { accountLinks } from "../../src/route-match.ts";
import { AccountRoute, routes } from "../../src/routes.tsx";
import { navigate } from "../../src/router.ts";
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
	expect(root.textContent).not.toContain("Signed in as");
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
	expect(root.querySelector(".acct-card a[href]")).toBeNull();
});

test("with no login at all (a local setup) it says Log out isn't available, and shows no link", async () => {
	const root = mount(<AccountPage facts={{ ...real, signOutUrl: undefined }} />);
	await expect.element(page.getByText("Logging out isn't available in this setup.")).toBeVisible();
	expect(root.querySelector(".acct-card a[href]")).toBeNull();
});

test("the sections are named, and the person is named in words (the avatar is decoration)", async () => {
	const root = mount(<AccountPage facts={real} />);
	await expect.element(page.getByRole("region", { name: "Name and role" })).toBeVisible();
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
		expect(root.querySelector(".acct-card a[href]")).toBeNull();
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
	await expect.element(page.getByRole("region", { name: "Name and role" })).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// The lists of pages (ADR 0032)

const ADMIN_ROWS = [
	["Reconcile", "Check the bank's latest lines against what was entered."],
	["Aliases", "Bank words that name a merchant, and the envelope they usually go to."],
	["Merchant cleanup", "Walk the merchants the bank names, one at a time, and give each a clean name."],
	["Cards", "Which card ends in which four digits, and who it belongs to."],
	["Tags", "The tags the household chose on purpose, like bill or subscription."],
	["Recurring", "Bills and paychecks that come back every week or month."],
	[
		"Household setup",
		"Step by step: the bank, paydays, envelopes and the few numbers a new household needs.",
	],
	["Money movements", "Words that mean money moving between the household's own pots."],
];
const rowsOf = (list: Element | null | undefined) =>
	[...(list?.querySelectorAll(".acct-link-row") ?? [])].map((row) => [
		row.querySelector("a")?.textContent,
		row.querySelector(".acct-link-about")?.textContent,
	]);

test("the admin's page lists Manage (the seven editors) then Settings and help (Settings, Retirement, Year in review, Monthly recap, Spending breakdown, Report a problem, Help and emergency), each row a name and one plain line", async () => {
	const root = mount(<AccountPage facts={real} links={accountLinks(routes, "admin")} />);
	const sections = [...root.querySelectorAll(".acct-links")];
	expect(sections.map((s) => s.querySelector("h2")?.textContent)).toEqual(["Manage", "Settings and help"]);
	expect(rowsOf(sections[0])).toEqual(ADMIN_ROWS);
	expect(rowsOf(sections[1]).map((row) => row[0])).toEqual([
		"Settings",
		"Retirement",
		"Year in review",
		"Monthly recap",
		"Spending breakdown",
		"Report a problem",
		"Help and emergency",
	]);
	for (const row of rowsOf(sections[1])) expect(row[1]?.length ?? 0).toBeGreaterThan(10);
	// Real links to the pages, named by the page's name alone; the plain line describes it.
	await expect
		.element(page.getByRole("link", { name: "Reconcile", exact: true }))
		.toHaveAttribute("href", expect.stringMatching(/^\/reconcile(\?|$)/));
	await expect
		.element(page.getByRole("link", { name: "Help and emergency", exact: true }))
		.toHaveAttribute("href", expect.stringMatching(/^\/help(\?|$)/));
	await expect
		.element(page.getByRole("link", { name: "Aliases", exact: true }))
		.toHaveAccessibleDescription("Bank words that name a merchant, and the envelope they usually go to.");
	// Each list is a named region, and the page keeps one h1.
	await expect.element(page.getByRole("region", { name: "Manage" })).toBeVisible();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});

test("a Member's page has no Manage and no Settings: Year in review, Monthly recap, Spending breakdown, Report a problem and Help and emergency only", () => {
	const root = mount(
		<AccountPage
			facts={{ ...real, person: morticia, role: "member" }}
			links={accountLinks(routes, "member")}
		/>,
	);
	const sections = [...root.querySelectorAll(".acct-links")];
	expect(sections.map((s) => s.querySelector("h2")?.textContent)).toEqual(["Settings and help"]);
	expect(rowsOf(sections[0]).map((row) => row[0])).toEqual([
		"Year in review",
		"Monthly recap",
		"Spending breakdown",
		"Report a problem",
		"Help and emergency",
	]);
	expect(root.textContent).not.toContain("Manage");
});

test("the order is: heading, name and role, the lists, your details, then Switch person with Log out last", () => {
	const root = mount(
		<AccountPage facts={real} links={accountLinks(routes, "admin")}>
			<section class="card acct-card" aria-label="Details">
				<h2>Your name</h2>
			</section>
		</AccountPage>,
	);
	const order = [...(root.querySelector(".acct")?.children ?? [])].map(
		(el) => el.querySelector("h2")?.textContent ?? el.tagName,
	);
	expect(order).toEqual(["H1", "Name and role", "Manage", "Settings and help", "Your name", "Switch person"]);
	expect(root.querySelector(".acct")?.lastElementChild?.querySelector("a")?.textContent).toBe("Log out");
});

test("a row is a large target (the whole row presses), at least 44px tall, and wraps a long line at 320px at large text", async () => {
	await page.viewport(320, 700);
	document.documentElement.style.setProperty("font-size", "200%", "important");
	try {
		const root = mount(<AccountPage facts={real} links={accountLinks(routes, "admin")} />);
		for (const row of root.querySelectorAll(".acct-link-row")) {
			const link = row.querySelector("a");
			expect(link?.getBoundingClientRect().height ?? 0).toBeGreaterThanOrEqual(44);
			// The link's box is stretched over the row (a pseudo-element covering it), so a press anywhere in it is a press on the link.
			const cover = getComputedStyle(link ?? row, "::after");
			expect(cover.position).toBe("absolute");
			expect(cover.top).toBe("0px");
			expect(cover.bottom).toBe("0px");
			expect(getComputedStyle(row).position).toBe("relative");
		}
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("pressing a row opens that page in the app, without a reload, keeping the query", async () => {
	history.replaceState(null, "", "/account?as=admin");
	navigate("/account", { replace: true });
	mount(<AccountPage facts={real} links={accountLinks(routes, "admin")} />);
	await page.getByRole("link", { name: "Tags", exact: true }).click();
	await expect.poll(() => location.pathname).toBe("/tags");
	expect(location.search).toBe("?as=admin");
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
});

test("the route reads the role: the demo's admin gets the Manage list, the Member does not", async () => {
	for (const [as, headings] of [
		["admin", ["Manage", "Settings and help"]],
		["member", ["Settings and help"]],
	] as const) {
		const source = createMockDataSource({ as });
		const root = mount(<AccountRoute load={() => Promise.resolve(source)} />);
		await expect
			.poll(() => [...root.querySelectorAll(".acct-links h2")].map((h) => h.textContent))
			.toEqual(headings);
		root.remove();
	}
});
