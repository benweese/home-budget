import { render } from "preact";
import { expect, onTestFinished, test, vi } from "vitest";
import { page } from "vitest/browser";
import { Gallery } from "../../src/Gallery.tsx";
import { GALLERY_PARTS, galleryPartFrom } from "../../src/gallery-parts.ts";
import { mount, unmountAll, visibleText } from "./render.tsx";

/** The name of a landmark made by `aria-labelledby`: the texts of the elements it points at, joined. */
function nameOf(el: Element, doc: Document): string {
	return (el.getAttribute("aria-labelledby") ?? "")
		.split(/\s+/)
		.map((id) => (doc.getElementById(id)?.textContent ?? "").trim())
		.join(" ")
		.trim();
}

// Each test mounts the whole gallery (tens of thousands of nodes); on a busy CI runner with coverage on, that can pass the
// 15 s default, so give this file a longer limit rather than let it flake.
vi.setConfig({ testTimeout: 60_000 });

const LANDMARKS = "section[aria-labelledby], form[aria-labelledby], [role='region'][aria-labelledby]";

test("every named landmark on the gallery has its own name (axe: landmark-unique), though a view is shown many times", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const names = [...root.querySelectorAll(LANDMARKS)].map(
		(el) => `${el.tagName.toLowerCase()}:${nameOf(el, document)}`,
	);
	expect(names.length).toBeGreaterThan(60);
	const seen = new Set<string>();
	for (const name of names) {
		expect(seen.has(name), `two landmarks are named "${name}"`).toBe(false);
		seen.add(name);
	}
	// Every name is made of the view's own heading and then the state's caption.
	expect(names.some((n) => n.includes("Recently added Nothing added lately"))).toBe(true);
	expect(names.some((n) => n.includes("Needs you Items waiting, every kind"))).toBe(true);
});

test("no two landmarks of one kind on the gallery share a name, whether the name comes from a label or a heading (axe: landmark-unique)", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	// A wide state sits in a labelled, sideways-scrolling region (`aria-label`), so the labels count too, not only headings.
	const kind = (el: Element): string => {
		const role = el.getAttribute("role") ?? (el.tagName === "SECTION" ? "region" : el.tagName.toLowerCase());
		return role === "nav" ? "navigation" : role;
	};
	const named = [...root.querySelectorAll("[aria-label], [aria-labelledby]")].filter((el) =>
		["region", "form", "navigation", "complementary", "search"].includes(kind(el)),
	);
	expect(named.length).toBeGreaterThan(100);
	const seen = new Set<string>();
	for (const el of named) {
		const name = el.hasAttribute("aria-labelledby")
			? nameOf(el, document)
			: (el.getAttribute("aria-label") ?? "");
		const key = `${kind(el)}:${name}`;
		expect(seen.has(key), `two landmarks are named "${key}"`).toBe(false);
		seen.add(key);
	}
});

test("every id on the gallery is used once (the repeated views must not share ids)", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const ids = [...root.querySelectorAll("[id]")].map((el) => el.id);
	const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
	expect(dupes).toEqual([]);
});

test("each state of the dashboard has a visible caption, and its verdict in words", async () => {
	const root = mount(<Gallery part="dashboard" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-dash']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	expect(states.map((s) => s.querySelector(".gallery-state-title")?.textContent)).toEqual([
		"You're okay, with Groceries over its week",
		"It's tight: one day below zero",
		"Not okay: a long stretch below zero",
		"Not okay: two stretches below zero",
		"Nothing to judge yet: no paycheck is set up",
		"Not okay: no paycheck is set up, but the account is below zero today",
		"Nothing to judge yet: the bank was never read",
		"Nothing to judge yet: only dry-run pulls have worked",
		"Nothing to judge yet: Partner's variant, the bank was never read",
		"Numbers that may be out of date",
		"Partner's variant (Reconcile unavailable)",
		"A dry-run setting with a failed pull",
		"No lender's name in Settings: the card says Owed to family",
		"Savings, Owed to family and the escrow target not set up",
		"More paid back than was owed: the lender owes the household (green, no sign)",
		"The same with no lender's name: Family owes the household",
		"Paid off to the cent: Owed to the lender, $0.00, neutral",
	]);
	const verdicts = states.map((s) => s.querySelector(".hb-answer-heading")?.textContent.trim());
	expect(verdicts).toEqual([
		"You're okay",
		"It's tight",
		"Not okay",
		"Not okay",
		"Nothing to judge yet",
		"Not okay",
		"Nothing to judge yet",
		"Nothing to judge yet",
		"Nothing to judge yet",
		"You're okay",
		"You're okay",
		"You're okay",
		"You're okay",
		"You're okay",
		"You're okay",
		"You're okay",
		"You're okay",
	]);
	// The below-zero labels: one for the long stretch, two for the two stretches, none where it never goes below zero.
	const labels = states.map((s) => s.querySelectorAll(".dash-below-label").length);
	expect(labels).toEqual([0, 1, 1, 2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	// Each neutral state says what is missing, and an overdrawn account with no paycheck keeps its real reason.
	expect(states[4]?.textContent).toContain("No paycheck is set up yet");
	expect(states[5]?.textContent).toContain("Below zero 90 days from today on");
	expect(states[6]?.textContent).toContain("The bank hasn't been read yet");
	expect(states[7]?.textContent).toContain("No live bank pull has worked yet");
	expect(states[8]?.textContent).toContain("The bank hasn't been read yet");
	// Groceries is over its week in the first state, in words.
	expect(states[0]?.textContent).toContain("over");
});

test("the gallery names every state of the pages it holds (Recently added, Move money, Reconcile, Settings, Aliases, Cards, Envelopes, dashboard)", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const count = (heading: string) =>
		root.querySelector(`section[aria-labelledby='${heading}']`)?.querySelectorAll(".gallery-state").length;
	expect(count("g-recent")).toBe(7);
	expect(count("g-spend-tax")).toBe(11);
	expect(count("g-move")).toBe(8);
	expect(count("g-reconcile")).toBe(35);
	expect(count("g-settings")).toBe(15);
	expect(count("g-account")).toBe(37);
	expect(count("g-aliases")).toBe(66);
	expect(count("g-tidy")).toBe(22);
	expect(count("g-cards")).toBe(39);
	expect(count("g-recurring")).toBe(55);
	expect(count("g-envelopes-page")).toBe(64);
	expect(count("g-weekly-amount")).toBe(14);
	expect(count("g-sale-events")).toBe(16);
	expect(count("g-movements")).toBe(35);
	expect(count("g-bob")).toBe(41);
	expect(count("g-report")).toBe(15);
	expect(count("g-flags")).toBe(22);
	expect(count("g-plans")).toBe(24);
	expect(count("g-debts")).toBe(55);
	expect(count("g-taxes")).toBe(60);
	expect(count("g-planned")).toBe(20);
	expect(count("g-reminders")).toBe(19);
	expect(count("g-receipts")).toBe(28);
	expect(count("g-bill-calendar")).toBe(13);
	expect(count("g-values")).toBe(56);
	expect(count("g-dash")).toBe(17);
	expect(count("g-ledger")).toBe(67);
	expect(count("g-find")).toBe(16);
	expect(count("g-search")).toBe(12);
	expect(count("g-setup")).toBe(29);
	expect(count("g-rule-offer")).toBe(9);
}, 120_000);

test("each state of the Lynx Ledger has a caption, and the Danger zone says its colour in words", async () => {
	const root = mount(<Gallery part="ledger" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-ledger']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	const titles = states.map((s) => s.querySelector(".gallery-state-title")?.textContent);
	expect(titles.slice(0, 7)).toEqual([
		"Under the cushion on one day: a yellow Danger zone button",
		"Below zero: a red Danger zone button",
		"All clear: no Danger zone, a calm Danger zone line",
		"A locked day (the day before today, Posted and confirmed by the bank)",
		"The ledger with numbers that may be out of date",
		"Nothing on the calendar",
		"The other person's view (a Private note of the viewer's own, the admin's withheld)",
	]);
	expect(titles.slice(-2)).toEqual(["Loading", "An error"]);
	// The red state says "below zero" in words, the yellow one does not.
	expect(states[0]?.textContent).toContain("1 day under the $500.00 cushion");
	expect(states[0]?.textContent).not.toContain("below zero");
	expect(states[1]?.textContent).toContain("at least one below zero");
	expect(states[2]?.textContent).toContain("No day in the next 90 days goes under the $500.00 cushion.");
	expect(states[3]?.textContent).toContain("locked");
	expect(states[4]?.textContent).toContain("Numbers may be out of date.");
	// The form states: forms open, with their words.
	const forms = states.slice(7, 13).map((s) => s.querySelector(".ledger-add")?.textContent ?? "");
	expect(forms.filter((f) => f !== "").length).toBe(6);
	expect(forms[1]).toContain("Nothing was added. Fix the 3 marked fields and try again.");
	expect(forms[2]).toContain("posted and locked");
	expect(forms[3]).toContain("Income has no envelope.");
	expect(forms[5]).toContain("Undo");
	// The edit states: fourteen forms and lines, each from core's words.
	const edits = states.slice(13, 27).map((s) => s.querySelector(".ledger-edit")?.textContent ?? "");
	expect(edits.filter((f) => f !== "").length).toBe(14);
	expect(edits[0]).toContain("Edit transaction: Sample market");
	expect(edits[1]).toContain("You can change it until it posts");
	expect(edits[1]).toContain("Remove this transaction");
	expect(edits[3]).toContain("The note stays open because it needed one");
	expect(edits[6]).toContain("Only Wednesday can undo it.");
	expect(edits[7]).toContain("Income has no envelope.");
	expect(edits[8]).toContain("it is deleted for good");
	expect(edits[9]).toContain("Nothing was saved. Fix the 3 marked fields and try again.");
	expect(edits[10]).toContain("posted and locked, so nothing can be moved onto it");
	expect(edits[12]).toContain("Undo");
	expect(edits[13]).toContain("deleted for good");
	// The admin's unlock (MR-140): asks first, busy, unlocked, and a locked line seen by a member and by the admin.
	const locks = states.slice(27, 32).map((s) => s.querySelector(".ledger-edit")?.textContent ?? "");
	expect(locks.filter((f) => f !== "").length).toBe(5);
	expect(locks[2]).toContain("Lock it again");
	expect(locks[3]).not.toContain("Unlock");
	// Reorder lines: off, on, a day in its own order, a move that couldn't be saved.
	const reorder = states.slice(32, 36);
	expect(reorder.map((s) => s.querySelector(".gallery-state-title")?.textContent.split(":")[0])).toEqual([
		"Reorder lines",
		"Reorder lines",
		"Reorder lines",
		"Reorder lines",
	]);
	expect(reorder.map((s) => s.querySelectorAll("[data-reorder-bar]").length > 0)).toEqual([
		false,
		true,
		true,
		true,
	]);
	expect(reorder[0]?.textContent).toContain("Reorder lines");
	expect(reorder[1]?.textContent).toContain("Done reordering");
	// Only a day in its own order can go back to the usual one.
	const reset = (s: Element | undefined) =>
		[...(s?.querySelectorAll("button") ?? [])]
			.filter((b) => b.textContent === "Back to the usual order")
			.map((b) => b.getAttribute("aria-disabled") === "true");
	expect(reset(reorder[1]).every(Boolean)).toBe(true);
	expect(reset(reorder[2]).some((disabled) => !disabled)).toBe(true);
	expect(reorder[3]?.textContent).toContain("Couldn't reach the server, so the order wasn't saved.");
});

test("the envelope cards have a state for each case: collapsed, open, wide, over, no amount, stale, private (both people), none", async () => {
	const root = mount(<Gallery part="spend" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-envelopes']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	expect(states.length).toBe(15);
	const toggles = states.map(
		(s) => s.querySelector(".spend-env-toggle")?.getAttribute("aria-expanded") ?? "none",
	);
	// collapsed, open, wide, over (collapsed, open), closed (open, collapsed, wide), closed and over (open), no amount, stale (collapsed, open), private x2, none.
	expect(toggles).toEqual([
		"false",
		"true",
		"none",
		"false",
		"true",
		"true",
		"false",
		"none",
		"true",
		"true",
		"false",
		"true",
		"true",
		"true",
		"none",
	]);
	// The collapsed ones say the Open total as text; the others do not.
	const open = states.map((s) => s.querySelector(".spend-env-open")?.textContent.replace(/\s+/g, " ").trim());
	expect(open).toEqual([
		"Open $496.10 held back for this week's envelopes",
		undefined,
		undefined,
		"Open $395.00 held back for this week's envelopes",
		undefined,
		undefined,
		"Open $377.60 held back for this week's envelopes",
		undefined,
		undefined,
		undefined,
		"Open $496.10 held back for this week's envelopes",
		undefined,
		undefined,
		undefined,
		undefined,
	]);
	// The over-spent state and the one that is closed and over (still over: the charge was made).
	expect(section?.querySelectorAll(".spend-envelope--over").length).toBe(2 + 1);
	// A closed card says "Closed this week" in words, with its padlock, in the closed states only.
	expect(section?.querySelectorAll(".spend-envelope--closed").length).toBe(6);
	expect(section?.querySelectorAll(".spend-envelope--dimmed").length).toBeGreaterThan(0);
});

test("the sidebar's states: the flat list, the hub pages, the badge, the foot's Account link in each state, the phone's header and panel, the bottom tab bar and the demo login", async () => {
	await page.viewport(1280, 900);
	const root = mount(<Gallery part="components" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-header']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	const titles = states.map((s) => s.querySelector(".gallery-state-title")?.textContent);
	// The sidebar's states, the tab bar's 12 and the demo login's two.
	expect(titles).toHaveLength(28);
	const state = (start: string): Element => {
		const at = titles.findIndex((t) => t?.startsWith(start) === true);
		const found = states.at(at);
		if (at < 0 || found === undefined) throw new Error(`no gallery state "${start}"`);
		return found;
	};
	const pages = (el: Element) =>
		[...el.querySelectorAll("nav[aria-label^='Switch page'] a")].map((a) => a.textContent);
	const EIGHT = [
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Envelopes",
		"Bills and dates",
		"Goals",
		"Reports",
		"Ask Bob",
	];
	// The flat list: no group, summary or heading in it, the same eight entries for both people, the current page marked.
	const admin = state("Flat list for the admin");
	expect(pages(admin)).toEqual(EIGHT);
	expect(admin.querySelector("details, summary, nav h2, nav h3")).toBeNull();
	expect(admin.querySelector("[aria-current='page']")?.textContent).toBe("Can I spend this?");
	expect(pages(state("Flat list for a Member"))).toEqual(EIGHT);
	// The hub pages: one row per page, and the wide-screen page only where there is room.
	const bills = state("A hub page: one row per page");
	expect(
		[...bills.querySelectorAll(".acct-link")].map(
			(a) => a.querySelector(".acct-link-badge")?.textContent ?? "",
		),
	).toEqual(["", "2"]);
	expect(state("A hub page holding a wide-screen page").querySelectorAll(".acct-link")).toHaveLength(2);
	// The badge slot, with made-up counts.
	expect([...state("The badge slot").querySelectorAll(".sidebar-badge")].map((b) => b.textContent)).toEqual([
		"3",
		"99+",
	]);
	// The foot: one plain link in every state, and no pop-up anywhere.
	const foot = (start: string) => state(start).querySelector(".sidebar-foot-link");
	expect(foot("The foot: one plain Account link")?.textContent).toBe("Sample 1 Account and settings");
	expect(foot("The foot, a Member")?.querySelector(".sidebar-foot-text")?.textContent).toBe(
		"Wednesday Account and settings",
	);
	expect(foot("The foot when no person is known")?.textContent).toBe("Account");
	const onAccount = foot("The foot on the Account page itself");
	expect(onAccount?.getAttribute("aria-current")).toBe("page");
	const inSection = foot("The foot on a page the Account page leads to");
	expect(inSection?.getAttribute("aria-current")).toBeNull();
	expect(inSection?.textContent).toBe("Sample 1 Account and settings, current section");
	expect(foot("The foot with a very long name")?.textContent).toContain("Maximilian");
	expect(
		section?.querySelector(".sidebar-foot details, .sidebar-foot summary, .sidebar-foot button"),
	).toBeNull();
	// The phone's header is the brand only: the Menu is a tab in the bottom bar.
	expect(state("A phone's header").querySelector(".site-menu-button, [aria-haspopup]")).toBeNull();
	// The phone's panel, open in the page (not modal here), for the admin and for a Member.
	const panel = state("The phone's panel, open, for the admin");
	expect(panel.querySelector("dialog.site-panel")?.hasAttribute("open")).toBe(true);
	expect(panel.querySelector("dialog.site-panel")?.matches(":modal")).toBe(false);
	expect(pages(panel)).toEqual(EIGHT);
	expect(panel.querySelector(".sidebar-foot-link")).not.toBeNull();
	const member = state("The phone's panel, open, for a Member");
	expect(member.querySelector(".sidebar-foot-link--section")).not.toBeNull();
	// The bottom tab bar's states (ADR 0033): five tabs each, the current one marked, the words only where they are on.
	const bar = (start: string): Element => state(`Tab bar${start}`);
	const tabNames = (el: Element) =>
		[...el.querySelectorAll(".tab-bar-tab")].map((t) => t.querySelector(".visually-hidden")?.textContent);
	const FIVE = ["Can I spend this?", "The Lynx Ledger", "Goals", "Ask Bob", "Menu"];
	expect(tabNames(bar(", admin, on Can I spend this?"))).toEqual(FIVE);
	expect(tabNames(bar(", a Member, on Ask Bob"))).toEqual(FIVE);
	expect(bar(", admin, on Can I spend this?").querySelector("[aria-current='page']")?.textContent).toBe(
		"Can I spend this?",
	);
	expect(bar(" on the Lynx Ledger and on Goals").querySelectorAll("[aria-current='page']")).toHaveLength(2);
	expect(bar(" on the Ledger's Search page").querySelector("[aria-current='true']")?.textContent).toBe(
		"The Lynx Ledger",
	);
	expect(bar(" on the Ledger's Search page").querySelector("[aria-current='page']")).toBeNull();
	for (const where of [" on the Dashboard and on Envelopes", " on the Account page"]) {
		const menus = [...bar(where).querySelectorAll("button.tab-bar-tab")];
		expect(menus.length, where).toBeGreaterThan(0);
		for (const menu of menus) expect(menu.getAttribute("aria-current"), where).toBe("true");
		expect(bar(where).querySelector("a[aria-current]"), where).toBeNull();
	}
	expect(bar(" while the panel is open").querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
	expect(bar(" at 320px").querySelector(".gallery-tabbar")?.getBoundingClientRect().width).toBe(320);
	expect(bar(" with the words switched on").querySelectorAll(".tab-bar-word")).toHaveLength(5);
	expect(bar(" at 320px").querySelector(".tab-bar-word")).toBeNull();
	// The extra navigations have their own landmark names, so the page's real navigations stay unique.
	const names = [...root.querySelectorAll("nav[aria-label], dialog[aria-label]")].map((n) =>
		n.getAttribute("aria-label"),
	);
	expect(new Set(names).size).toBe(names.length);
	// The demo login.
	expect(state("Demo login as a person with an avatar").querySelector("button")?.textContent).toBe(
		"Logged in as Sample 1",
	);
	expect(state("Demo login with a name too long").querySelector("button")?.textContent).toContain(
		"Logged in as Maximilian",
	);
});

test("the Aliases states show every kind of catch and every answer of Try a bank line, each in words", async () => {
	const root = mount(<Gallery part="aliases" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-aliases']");
	const text = section?.textContent ?? "";
	for (const words of [
		"Becomes Acorn Bakery.",
		"Another alias wins: Maple Fuel.",
		"Tied with another alias for a different merchant",
		"A money movement wins: mortgage payback.",
		"from the alias",
		"A money movement: mortgage payback.",
		"Two aliases tie for different merchants",
		"No alias fits.",
		"Paste a bank line to see what the aliases make of it.",
		"Needs fixing",
		"No aliases yet",
		"There is a problem",
		"Nothing needs fixing.",
		"Nothing that matches needs fixing.",
		"Show all that match",
		"No match. No alias has those words.",
		"Saved now",
		"Editing now",
		"Aliases",
	]) {
		expect(text, words).toContain(words);
	}
	// Both renderings of the list are shown, each in its own states: a table and the compact rows.
	expect(section?.querySelectorAll("table.hb-table").length).toBeGreaterThanOrEqual(4);
	expect(section?.querySelectorAll(".hb-rows").length).toBeGreaterThanOrEqual(10);
	// The form beside the table, the question in it, and the merge panel beside it.
	expect(section?.querySelectorAll(".hb-split--open .hb-panel").length).toBe(6);
	// On a phone an open form (or panel, or question) is in place of the list: 27 states cover it, each with the editor in it, and
	// the list and the Try fold under it are hidden, not drawn.
	const covers = [...(section?.querySelectorAll(".ali-cover") ?? [])];
	expect(covers.length).toBe(27);
	for (const cover of covers) {
		expect(cover.querySelector("form[aria-labelledby], .ali-ask"), cover.textContent).not.toBeNull();
		expect(cover.nextElementSibling?.classList.contains("ali-main")).toBe(true);
		expect(cover.nextElementSibling?.hasAttribute("hidden")).toBe(true);
	}
	// The Try a bank line fold is shut under the list unless a line was typed or answered: the six Try states show it open.
	expect(section?.querySelectorAll(".ali-try-fold[open]").length).toBe(6);
	expect(section?.querySelectorAll(".ali-try-fold:not([open])").length).toBeGreaterThan(30);
	// Merging several aliases into one: the button, the picks, the panel and what each row becomes.
	for (const words of [
		"Merge aliases",
		"2 aliases picked.",
		"Merge 3 aliases into one",
		"Removed",
		"Stays",
		"Kept",
	]) {
		expect(text, words).toContain(words);
	}
	// The question and what follows it.
	for (const words of [
		"Also apply to 3 earlier entries?",
		"Also apply to 200 earlier entries?",
		"Also apply to 60 earlier entries?",
		"Yes, apply to 3",
		"No, save only the alias",
		"Back to the form",
		"Not now",
		"Saving and applying…",
		"2 applied, 1 changed meanwhile and was skipped.",
		"Apply the rest (60 more)",
	]) {
		expect(text, words).toContain(words);
	}
	expect(text).toContain("It stops matching bank lines.");
	expect(text).toContain("The list may be out of date");
});

test("showing the Aliases states moves no focus into them, though several have a status box", async () => {
	const root = mount(<Gallery part="aliases" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-aliases']");
	expect(section?.contains(document.activeElement)).toBe(false);
});

test("the Cards states show every answer of the look-up and every End box, each in words", async () => {
	const root = mount(<Gallery part="cards" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-cards']");
	const text = section?.textContent ?? "";
	for (const words of [
		"Card ending 4242 belongs to Alex.",
		"has belonged to Sam since Oct 1, 2026.",
		"counts as the household's and reconcile flags it: whose card is this? Add a row for it.",
		"has a problem, so reconcile ignores it and the household gets the line. Fix the row.",
		'The alias "Hobby Depot" gives it to Alex.',
		"A payment to a household credit card, so it is the household's.",
		"A money movement (mortgage payback), so no card rule applies.",
		"There is no card number on the line",
		"Pick a real day, or leave the day empty for today.",
		"Paste a bank line to see who it belongs to.",
		"Needs fixing",
		"No cards yet",
		"It can't end before it starts (Oct 1, 2026).",
		"No last day",
		"Remove Card ending 9090?",
	]) {
		expect(text, words).toContain(words);
	}
	expect(text).toContain("The list may be out of date");
});

test("showing the Cards states moves no focus into them, though several have a status box", async () => {
	const root = mount(<Gallery part="cards" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-cards']");
	expect(section?.contains(document.activeElement)).toBe(false);
});

test("the Envelopes states show the hidden private row, the form's mistakes and warning, the close question and every answer, in words", async () => {
	const root = mount(<Gallery part="envelopes" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-envelopes-page']");
	const text = section?.textContent ?? "";
	for (const words of [
		"made a private envelope",
		"Only the admin can close one for the week or change its amount.",
		"Sam made a private envelope",
		"Yes, close it",
		"No, keep it open",
		"Nothing was saved",
		"Heads up",
		"It changed first",
		"Already gone",
		"Not for you to change",
		"Nothing changed",
		"The list may be out of date",
		"No custom or fund envelopes yet",
		"Over its amount",
		"Past its last day",
		"need a look.",
		"More for this envelope",
		"Back to the list",
		"There is a problem",
		"Editing now",
		"Close this week",
		"Closed this week.",
		"It opens again on Dec 8, 2026.",
	]) {
		expect(text, words).toContain(words);
	}
	// A closed weekly row offers Reopen, named for its envelope (a name, not only the words on the button).
	expect(section?.querySelector("button[aria-label='Reopen Shopping for this week']")).not.toBeNull();
	expect(section?.querySelectorAll("[style]")).toHaveLength(0);
	// Nobody but the maker reads a private envelope by name, and no word promises the admin can: her own view still has it by name.
	expect(text).not.toContain("The admin still sees it on this page");
	expect(text).toContain("Birthday surprise");
});

test("showing the Envelopes states moves no focus into them, though several have a status box", async () => {
	const root = mount(<Gallery part="envelopes" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-envelopes-page']");
	expect(section?.contains(document.activeElement)).toBe(false);
});

test("the Settings editor states show the form, every kind of mistake, going live and each answer, in words", async () => {
	// A phone: a section opens as a page of its own, with Back.
	await page.viewport(390, 844);
	// The width stays for the tests after this one.
	onTestFinished(() => page.viewport(1280, 900));
	const root = mount(<Gallery part="values" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-values']");
	const text = section?.textContent ?? "";
	for (const words of [
		"Turn on live bank writes?",
		"Yes, turn on live",
		"No, go back",
		"A number ending in",
		"If you save",
		"Nothing was saved",
		"Someone changed this setting",
		"That isn't a setting you can change",
		"The settings may be out of date",
		"Starts Sun, Dec 20, 2026",
		"Back to Settings",
		"Bank connection: Connected",
		"Needs a value",
		"Needs a look",
		"Couldn't reach the server, so nothing changed.",
		"Risky changes",
		"Disconnect the bank",
		"There is a problem",
		"No setting matches that.",
		"Showing 1 of 25.",
		"Go to escrow",
	]) {
		expect(text, words).toContain(words);
	}
});

test("showing the Settings editor states moves no focus into them, though several have a status box", async () => {
	const root = mount(<Gallery part="values" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-values']");
	expect(section?.contains(document.activeElement)).toBe(false);
});

test("the Money movements states show every kind of catch and every answer of Try a bank line, each in words", async () => {
	const root = mount(<Gallery part="movements" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-movements']");
	const text = section?.textContent ?? "";
	for (const words of [
		"Becomes Savings out.",
		"Another money movement wins: Mortgage payback",
		"These words fit, but this row has no kind for money going out.",
		"already uses these words and gives Acorn Bakery.",
		"Mortgage payback, from the words",
		"fits too, and the money movement wins.",
		"so an alias names it: Maple Market.",
		"No money movement fits money coming in.",
		"Paste a bank line to see what the money movements make of it.",
		"Needs fixing",
		"No money movements yet",
		"Only an allowance is for a person.",
		"There is a problem",
		"Nothing needs fixing.",
		"Nothing that matches needs fixing.",
		"Show all that match",
		"No match. No money movement has those words.",
		"Saved now",
		"Editing now",
		"In: Savings in \u00b7 Out: Savings out",
		"Out: Allowance for Sam",
		"a money movement always beats an alias",
	]) {
		expect(text, words).toContain(words);
	}
	// Both renderings of the list are shown, each in its own states: a table and the compact rows.
	expect(section?.querySelectorAll("table.hb-table").length).toBeGreaterThanOrEqual(4);
	expect(section?.querySelectorAll(".hb-rows").length).toBeGreaterThanOrEqual(10);
	expect(section?.querySelectorAll(".hb-panel").length).toBe(2);
	expect(text).toContain("It stops matching lines.");
	expect(text).toContain("the list may be out of date");
});

test("showing the Money movements states moves no focus into them, though several have a status box", async () => {
	const root = mount(<Gallery part="movements" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-movements']");
	expect(section?.contains(document.activeElement)).toBe(false);
});

test("the Flags states each have a caption, show the Private charge's amount with no name, and none of them moves focus", async () => {
	const root = mount(<Gallery part="flags" />);
	await expect
		.element(page.getByRole("heading", { level: 1, name: /^Component gallery: Flags/ }))
		.toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-flags']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	for (const state of states) {
		expect(state.querySelector(".gallery-state-title")?.textContent ?? "").not.toBe("");
	}
	expect(section?.contains(document.activeElement)).toBe(false);
	// Gomez's list names no one's Private charge; Morticia's own list does.
	const gomez = states.find((s) => s.textContent.includes("Gomez's list"));
	expect(gomez?.textContent).not.toContain("Hemlock");
	expect(gomez?.textContent).toContain("210.00");
	const morticia = states.find((s) => s.textContent.includes("Morticia's list"));
	expect(morticia?.textContent).toContain("Hemlock");
	// The open Ledger line shows its reason and both answers; the closed one only its summary.
	const closed = states.find((s) => s.textContent.includes("a flag, closed"));
	expect(closed?.querySelector("details")?.hasAttribute("open")).toBe(false);
	const open = states.find((s) => s.textContent.includes("a flag, open"));
	expect(open?.querySelector("details")?.hasAttribute("open")).toBe(true);
	expect(open?.textContent).toContain("It's fine");
	expect(open?.textContent).toContain("Remind me in a week");
	// A price that went up sits under its line like the other charge flags, with its reason and both answers.
	const rise = states.find((s) => s.textContent.includes("a price that went up, open"));
	expect(rise?.querySelector("details")?.hasAttribute("open")).toBe(true);
	expect(rise?.textContent).toContain("Flag: price went up");
	expect(rise?.textContent).toContain(
		"Moat Fitness went from $45.00 to $49.00 (up $4.00, 8%), compared with the charge on Sun, Nov 1.",
	);
	expect(rise?.textContent).toContain("Remind me in a week");
	// Each answer has its own Undo line, saying which it was and the day a reminder comes back.
	expect(section?.textContent).toContain("It's fine: Bigger than usual.");
	expect(section?.textContent).toContain(
		"Reminded in a week: Bigger than usual. It comes back on Thu, Dec 10.",
	);
});

test("the docked Ask Bob box has a state for each situation, each named for the box, and none of them moves focus", async () => {
	const root = mount(<Gallery part="bob" />);
	await expect
		.element(page.getByRole("heading", { level: 1, name: /^Component gallery: Ask Bob/ }))
		.toBeVisible();
	const states = [...root.querySelectorAll(".gallery-state")].filter((s) =>
		(s.querySelector(".gallery-state-title")?.textContent ?? "").startsWith("Ask Bob box:"),
	);
	expect(states).toHaveLength(15);
	const titles = states.map((s) => s.querySelector(".gallery-state-title")?.textContent ?? "");
	for (const word of [
		"idle",
		"fold open",
		"loading",
		"couldn't load",
		"typed",
		"nothing typed",
		"thinking",
		"an answer",
		"suggestion that would write",
		"multi-line",
		"resting",
		"refused",
		"unavailable",
		"demo",
		"network error",
	]) {
		expect(
			titles.some((t) => t.toLowerCase().includes(word)),
			word,
		).toBe(true);
	}
	const stateOf = (word: string): Element | undefined =>
		states.find((s) => (s.querySelector(".gallery-state-title")?.textContent ?? "").includes(word));
	const text = (word: string): string => stateOf(word)?.textContent ?? "";
	expect(stateOf("fold open")?.querySelector("details")?.open).toBe(true);
	expect(text("fold open")).toContain("What bills are coming up?");
	expect(stateOf("idle")?.querySelector("details")?.open).toBe(false);
	expect(text("resting")).toContain("Bob is resting");
	expect(text("resting")).toContain("Back at 9:00 AM.");
	expect(text("network error")).toContain("Ask again");
	expect(text("multi-line")).toContain("Private: $60.00 left, of $100.00.");
	for (const state of states) expect(state.contains(document.activeElement)).toBe(false);
});

test("the Ask Bob states each have a caption and show Bob's words as plain text, and none of them moves focus", async () => {
	const root = mount(<Gallery part="bob" />);
	await expect
		.element(page.getByRole("heading", { level: 1, name: /^Component gallery: Ask Bob/ }))
		.toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-bob']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	const titles = states.map((s) => s.querySelector(".gallery-state-title")?.textContent ?? "");
	for (const word of [
		"First visit",
		"Member view",
		"loading",
		"couldn't load",
		"typed",
		"length limit",
		"thinking",
		"Answer",
		"multi-line",
		"Resting",
		"Refused",
		"demo",
		"Unavailable",
		"Network error",
	]) {
		expect(
			titles.some((t) => t.toLowerCase().includes(word.toLowerCase())),
			word,
		).toBe(true);
	}
	const text = (title: string): string =>
		states.find((s) => s.querySelector(".gallery-state-title")?.textContent.startsWith(title))?.textContent ??
		"";
	expect(text("Resting")).toContain("Bob is resting");
	expect(text("Resting")).toContain("I'll be back tomorrow.Back at 9:00 AM.");
	expect(text("Refused (advice")).toContain("Bob can't help with that one");
	expect(text("Unavailable")).toContain("Bob couldn't answer");
	expect(text("Network error")).toContain("Try again");
	expect(text("A multi-line answer")).toContain("Groceries: $120.00 left, of $200.00.");
	expect(section?.contains(document.activeElement)).toBe(false);
});

test("the Money section shows out in red with a minus, in in green with none, and zero plain, on the page, a card and a tile", async () => {
	const root = mount(<Gallery part="components" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-money']");
	const kinds = (selector: string) =>
		[...(section?.querySelectorAll(selector) ?? [])].map((el) => visibleText(el));
	expect(kinds(".hb-money--out").every((t) => t.includes("\u2212$"))).toBe(true);
	expect(kinds(".hb-money--in").every((t) => !/[+\u2212-]/.test(t))).toBe(true);
	expect(kinds(".hb-money--zero")).toEqual(["$0.00", "$0.00", "$0.00"]);
	// Three surfaces (page, card, tile in a card), each with the five rows.
	expect(section?.querySelectorAll(".gallery-money-rows")).toHaveLength(3);
	expect(section?.querySelector(".gallery-money-inner")).not.toBeNull();
});

test("the dashboard states name the lender from Settings, or say family when there is none", async () => {
	const root = mount(<Gallery part="dashboard" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-dash']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	const owed = (i: number) => states[i]?.querySelector(".dash-owed h2")?.textContent;
	expect(owed(0)).toBe("Owed to Uncle Fester");
	expect(owed(12)).toBe("Owed to family");
	const owedMoney = states[12]?.querySelector(".dash-owed .hb-money--out");
	expect(owedMoney && visibleText(owedMoney)).toBe("\u2212$13,000.00");
	// More paid back than was owed: the lender owes the household, green with no sign (never a debt); paid off is neutral.
	expect(owed(14)).toBe("Uncle Fester owes the household");
	const credit = states[14]?.querySelector(".dash-owed .hb-money--in");
	expect(credit && visibleText(credit)).toBe("$250.00");
	expect(owed(15)).toBe("Family owes the household");
	expect(owed(16)).toBe("Owed to Uncle Fester");
	const paidOff = states[16]?.querySelector(".dash-owed .hb-money--zero");
	expect(paidOff && visibleText(paidOff)).toBe("$0.00");
});

test("the edit dashboard states include five columns and a phone with a card hidden (its note and Undo)", async () => {
	await page.viewport(1500, 3200);
	const root = mount(<Gallery part="dashboard" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-dash-edit']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	const named = (words: string) => states.find((s) => s.textContent.includes(words));
	const five = named("five columns");
	const phone = named("Phone: Savings hidden");
	expect(five, "a five-column state").toBeDefined();
	expect(phone, "a phone state with a card hidden").toBeDefined();
	// Wait for the lazy editor (a wide card's own Hide button) or the phone's bars to be drawn.
	await expect
		.poll(() => five?.querySelectorAll("button[aria-label^='Hide ']").length ?? 0, { timeout: 40_000 })
		.toBeGreaterThan(5);
	expect(five?.querySelector(".dash-grid-widgets")?.getAttribute("data-columns")).toBe("5");
	await expect
		.poll(() => phone?.querySelector(".dash-undo-note")?.textContent ?? "", { timeout: 40_000 })
		.toContain("Savings is hidden.");
	expect(phone?.querySelector(".dash-undo-note button")?.textContent).toBe("Undo");
	// The other cards still have their own Hide in their bar.
	expect(phone?.querySelector("button[aria-label^='Hide ']")).not.toBeNull();
});

/** The section ids drawn on a gallery (full, or one part). */
const sectionIds = (root: HTMLElement) =>
	[...root.querySelectorAll("main section.gallery-section, section.gallery-section")].map((el) =>
		el.getAttribute("aria-labelledby"),
	);

test("every gallery section is in exactly one part, and a part draws only its own sections", async () => {
	const full = sectionIds(mount(<Gallery />));
	expect(full.length).toBeGreaterThan(20);
	const listed = Object.values(GALLERY_PARTS).flatMap((p) => p.sections);
	// Taken down as soon as it is read: every query below would otherwise search this whole page too.
	unmountAll();
	// Exactly once each: none missing from every part, none in two parts, none that the gallery doesn't draw.
	expect([...listed].sort()).toEqual([...full].sort());
	for (const [name, part] of Object.entries(GALLERY_PARTS)) {
		const root = mount(<Gallery part={galleryPartFrom(`?part=${name}`)} />);
		await expect
			.element(page.getByRole("heading", { level: 1, name: `Component gallery: ${part.title}` }))
			.toBeVisible();
		expect(sectionIds(root), name).toEqual(full.filter((id) => part.sections.some((s) => s === id)));
		unmountAll();
	}
	// It draws the whole gallery and every part, which with coverage on a busy CI runner has passed 60s.
}, 120_000);

test("a part is read from ?part=, and anything else is the whole gallery", () => {
	expect(galleryPartFrom("?part=ledger")).toBe("ledger");
	expect(galleryPartFrom("?as=admin&part=cards")).toBe("cards");
	expect(galleryPartFrom("")).toBeUndefined();
	expect(galleryPartFrom("?part=nope")).toBeUndefined();
	expect(galleryPartFrom("?part=")).toBeUndefined();
});

test("a part keeps every landmark name and id unique, as the whole gallery does", () => {
	for (const name of Object.keys(GALLERY_PARTS)) {
		const root = mount(<Gallery part={galleryPartFrom(`?part=${name}`)} />);
		const names = [...root.querySelectorAll(LANDMARKS)].map(
			(el) => `${el.tagName.toLowerCase()}:${nameOf(el, document)}`,
		);
		expect(new Set(names).size, name).toBe(names.length);
		const ids = [...root.querySelectorAll("[id]")].map((el) => el.id);
		expect(new Set(ids).size, name).toBe(ids.length);
		// Take it out again: the next part's names are looked up by id in the same document.
		render(null, root);
		root.remove();
	}
});

test("the gallery draws every state of the five Insights widgets (MR-230)", async () => {
	const root = mount(<Gallery part="insights" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-insights']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	// Six widgets times four states (figures, loading, error, not enough history), four histories that change what is said,
	// and Last few months set to 3 months, to 12 months (more than the history) and to 3 with one month of history.
	expect(states).toHaveLength(31);

	const text = (el: Element | undefined) => el?.textContent.replace(/\s+/g, " ") ?? "";
	for (const title of [
		"Highlights",
		"This month vs last month",
		"Spend by envelope",
		"Top stores",
		"Last few months",
		"Tag totals",
	]) {
		const own = states.filter((s) => text(s).includes(title));
		expect(own.length, title).toBeGreaterThanOrEqual(4);
		expect(
			own.some((s) => text(s).includes("Loading…")),
			title,
		).toBe(true);
		expect(
			own.some((s) => s.querySelector("button")?.textContent === "Try again"),
			title,
		).toBe(true);
		expect(
			own.some((s) => text(s).includes("Not enough history yet")),
			title,
		).toBe(true);
	}
	// The months setting: three months, twelve months (says only four are on record), and three with one month of history.
	const trend = states.filter((s) => text(s).includes("Last few months: set to"));
	expect(trend.map((s) => s.querySelector(".dash-in-showing")?.textContent)).toEqual([
		"Showing the last 3 months.",
		"Showing the last 12 months. Only 4 months of history so far.",
		"Showing the last 3 months. Only this month so far.",
	]);
	// The sample household's figures are written, never a bar alone.
	for (const bar of section?.querySelectorAll(".dash-bar") ?? []) {
		expect(bar.querySelector(".dash-bar-amount")?.textContent).toMatch(/\$/);
	}
});

test("the gallery draws every state of the envelope charges page, with the money sign and colour rule", async () => {
	const root = mount(<Gallery part="envelopes" />);
	await expect.element(page.getByRole("heading", { level: 1, name: /^Component gallery/ })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-envelope-charges']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	expect(states).toHaveLength(13);
	const text = (i: number) => states.at(i)?.textContent.replace(/\s+/g, " ") ?? "";
	expect(text(0)).toContain("Sample market");
	expect(text(1)).toContain("Nothing is counted against Groceries in this week.");
	expect(text(2)).toContain("$55.00 over");
	expect(text(3)).toContain("Not counted");
	expect(text(4)).toContain("Last week");
	expect(text(5)).toContain("Private transaction");
	expect(text(8)).toContain("Correction: Fix a mis-typed move");
	expect(text(8)).toContain("Corrected");
	expect(text(9)).toContain("made this envelope private");
	expect(text(10)).toContain("That envelope isn't here");
	expect(states.at(11)?.textContent).toContain("Loading…");
	expect(states.at(12)?.textContent).toContain("Couldn't load this envelope");
	// Every amount in the section: money out has the real minus sign and the red class, money in none and the green class.
	for (const el of section?.querySelectorAll(".envc-money--out") ?? [])
		expect(el.textContent).toContain("−$");
	for (const el of section?.querySelectorAll(".envc-money--in") ?? [])
		expect(el.textContent).not.toMatch(/[-+−]/);
	expect(section?.querySelectorAll(".envc-money--in").length).toBeGreaterThan(0);
	// Landmarks named apart (axe landmark-unique), and no inline styles.
	const names = [...(section?.querySelectorAll("section[aria-labelledby]") ?? [])].map((el) =>
		el.getAttribute("aria-labelledby"),
	);
	expect(new Set(names).size).toBe(names.length);
	expect(section?.querySelectorAll("[style]")).toHaveLength(0);
	// It draws the whole gallery: 15s was not enough on a busy machine.
}, 60_000);
