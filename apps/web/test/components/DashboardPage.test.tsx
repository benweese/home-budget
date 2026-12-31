import {
	dashboardHome,
	ESCROW_MISSING,
	TODO_POINTER_TEXT,
	type DashboardSnapshot,
	type JobHealthFacts,
} from "@home-budget/core";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { boxesOverlap, lineHitsBox, type Box } from "../../src/pages/dashboard/chart-geometry.ts";
import { galleryDashboard } from "../../src/gallery-dashboard.ts";
import { DashboardPage, DashboardReady } from "../../src/pages/dashboard/DashboardPage.tsx";
import { mount, unmountAll } from "./render.tsx";

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

/** Mounts the page on the mock source and waits until it has loaded (or shows its loading / error state). */
async function open(options: MockOptions = { as: "admin" }) {
	const source = createMockDataSource(options);
	const root = mount(<DashboardPage source={source} />);
	if (options.scenario !== "loading" && options.scenario !== "error") {
		await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
		// The Flags card reads on its own: wait until it has what it will show, so every test sees the settled page.
		await vi.waitFor(() => {
			expect(root.querySelector(".dash-flags")?.textContent ?? "").not.toContain("Checking for flags");
		});
	}
	return { root, source };
}

const bankRow = (root: HTMLElement) => root.querySelector(".flag-item--bank");

const homeOf = async (options: MockOptions = { as: "admin" }) => {
	const source = createMockDataSource(options);
	return dashboardHome(await source.dashboardSnapshot(), source.now());
};

/** An element as an HTMLElement (or a failed test). */
const html = (el: Element): HTMLElement => {
	if (!(el instanceof HTMLElement)) throw new Error("not an HTML element");
	return el;
};
const heading = (name: string) => page.getByRole("heading", { name });
const visible = (el: Element): boolean => {
	const box = el.getBoundingClientRect();
	return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
};

async function addCharge(amount: string, note = "lunch", extra: { envelope?: string; day?: string } = {}) {
	await page.getByLabelText("Amount").fill(amount);
	await page.getByLabelText("What is it?").fill(note);
	if (extra.day !== undefined) await page.getByLabelText("Which day?").fill(extra.day);
	if (extra.envelope !== undefined)
		await userEvent.selectOptions(page.getByLabelText("Which envelope?"), extra.envelope);
	await page.getByRole("button", { name: "Add charge" }).click();
}

// ---------------------------------------------------------------------------------------------------------------
// The page in each scenario

test("home: the title, the verdict, the tiles, the job-health line, Savings, the chart, envelopes and the form", async () => {
	const { root } = await open();
	await expect.element(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
	await expect.element(page.getByText(/^Updated today, /)).toBeVisible();
	expect(root.textContent).not.toContain("out of date");
	await expect.element(heading("You're okay")).toBeVisible();
	await expect.element(page.getByText("Never below zero through Tue, Mar 2.")).toBeVisible();
	const tiles = [...root.querySelectorAll(".dash-tile")].map((t) => t.textContent);
	expect(tiles).toEqual([
		"Checking today$5,447.50In the bank: $5,874.00",
		"Scariest day$5,447.50Thu, Dec 3",
		"Next payday  Fri, Dec 4$3,100.00".replace("  ", ""),
		"MortgageLocked until Fri, Dec 4",
	]);
	await expect.element(page.getByText(/^Bank: last good pull today, /)).toBeVisible();
	await expect.element(page.getByText(/^2 Venmo payments need a note/)).toBeVisible();
	await expect.element(heading("Savings")).toBeVisible();
	await expect.element(page.getByText("$8,400.00").first()).toBeVisible();
	await expect.element(page.getByText(/^As of today, 7:00 AM$/)).toBeVisible();
	await expect.element(heading("Envelopes this week")).toBeVisible();
	// On a phone the envelopes start collapsed, with core's Open total as text; the toggle opens them.
	const toggle = page.getByRole("button", { name: "Envelopes this week" });
	await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
	const { openText } = (await homeOf()).envelopes;
	await expect.element(page.getByText(`Open ${openText} held back`, { exact: false })).toBeVisible();
	await expect.element(page.getByText("More envelopes (2)")).not.toBeVisible();
	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
	await expect.element(page.getByText("More envelopes (2)")).toBeVisible();
	await expect.element(heading("Add a charge")).toBeVisible();
});

test("desktop width: the dashboard shows the envelope cards at once, with no toggle and no Open line", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	await expect.element(page.getByText("More envelopes (2)")).toBeVisible();
	await expect.element(page.getByText("$48.50 left")).toBeVisible();
	expect(root.querySelector(".spend-env-toggle")).toBeNull();
	expect(root.querySelector(".spend-env-open")).toBeNull();
	expect(
		[...root.querySelectorAll("h2")].filter((h) => h.textContent === "Envelopes this week"),
	).toHaveLength(1);
});

test("headings go h1, then h2s in the layout's order; no level is skipped (phone: no Owed to family)", async () => {
	await page.viewport(390, 844);
	const { root } = await open();
	// Net worth reads on its own: wait for its figures, or its trend heading isn't there yet.
	await expect.element(page.getByRole("heading", { level: 3, name: "Over time" })).toBeVisible();
	// The flags' own titles are h3s under the Flags card (checked in FlagsCard.test.tsx).
	const levels = [...root.querySelectorAll("h1, h2, h3, h4")]
		.filter(visible)
		.filter((h) => !h.classList.contains("flag-title"))
		.map((h) => `${h.tagName} ${h.textContent}`);
	expect(levels).toEqual([
		"H1 Dashboard",
		"H2 You're okay",
		"H2 To do",
		"H2 At a glance",
		"H2 Savings",
		"H2 Checking balance, next 90 days",
		"H2 Envelopes this week",
		"H2 Add a charge",
		"H2 Net worth",
		"H3 Over time",
		"H2 Highlights",
	]);
	// "At a glance" is the visible heading of its card (it used to be for screen readers only).
	expect(root.querySelector("h2.visually-hidden")).toBeNull();
	expect(html(root.querySelector(".dash-glance h2") ?? document.body).textContent).toBe("At a glance");
});

test("one h1 and a labelled region for every card; no empty landmark or heading", async () => {
	const { root } = await open();
	expect(root.querySelectorAll("h1").length).toBe(1);
	for (const region of root.querySelectorAll("section[aria-labelledby]")) {
		const label = document.getElementById(region.getAttribute("aria-labelledby") ?? "");
		expect((label?.textContent ?? "").trim(), region.className).not.toBe("");
	}
	for (const region of root.querySelectorAll("section[aria-label]"))
		expect(region.getAttribute("aria-label")).not.toBe("");
	for (const h of root.querySelectorAll("h1, h2")) expect(h.textContent.trim()).not.toBe("");
});

test("only the big cards are named regions (At a glance, chart, envelopes, Add a charge, Highlights); the small ones are plain sections", async () => {
	const { root } = await open();
	const names = [
		...root.querySelectorAll("section[aria-labelledby], section[aria-label], [role='region']"),
	].map((el) => document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent);
	expect(names).toEqual([
		"To do",
		"At a glance",
		"Checking balance, next 90 days",
		"Envelopes this week",
		"Add a charge",
		"Net worth",
		"Highlights",
	]);
});

test("the below-zero label is drawn under the balance line, so the line is never hidden", async () => {
	const { root } = await open({ as: "admin", scenario: "bad" });
	const svg = root.querySelector("svg[role='img']");
	const order = [...(svg?.children ?? [])];
	const label = order.findIndex((el) => el.classList.contains("dash-below-label"));
	const line = order.findIndex((el) => el.classList.contains("dash-line"));
	expect(label).toBeGreaterThan(-1);
	expect(label).toBeLessThan(line);
});

test("the Add charge button says it is busy while the write is out, and ignores a press then", async () => {
	const source = createMockDataSource({ as: "admin" });
	let release: () => void = () => {};
	const real = source.addCharge.bind(source);
	const asked = vi.spyOn(source, "addCharge").mockImplementation(
		(request) =>
			new Promise((resolve) => {
				release = () => {
					resolve(real(request));
				};
			}),
	);
	mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	await page.getByLabelText("Amount").fill("5");
	await page.getByLabelText("What is it?").fill("lunch");
	await page.getByRole("button", { name: "Add charge" }).click();
	const busy = page.getByRole("button", { name: "Adding…" });
	await expect.element(busy).toHaveAttribute("aria-disabled", "true");
	html(busy.element()).click();
	expect(asked).toHaveBeenCalledTimes(1);
	// Edited while the write was out: kept.
	await page.getByLabelText("What is it?").fill("dinner");
	release();
	await expect.element(page.getByText(/^Added \$5\.00/)).toBeVisible();
	await expect.element(page.getByLabelText("What is it?")).toHaveValue("dinner");
	await expect.element(page.getByLabelText("Amount")).toHaveValue("");
	await expect.element(page.getByRole("button", { name: "Add charge" })).not.toHaveAttribute("aria-disabled");
});

test("verdict tones: good, tight and bad each say it in words with an icon", async () => {
	for (const [scenario, words, tone] of [
		[undefined, "You're okay", "good"],
		["tight", "It's tight", "tight"],
		["bad", "Not okay", "bad"],
	] as const) {
		const { root } = await open({ as: "admin", ...(scenario === undefined ? {} : { scenario }) });
		await expect.element(heading(words)).toBeVisible();
		const card = root.querySelector(`.hb-answer--${tone}`);
		expect(card?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
		expect(card?.textContent).toContain(words);
		root.remove();
	}
});

test("the verdict's reason comes from the view model (days below zero, the lowest day)", async () => {
	await open({ as: "admin", scenario: "bad" });
	await expect
		.element(page.getByText("Below zero 15 days from today on. Lowest is −$3,552.50 on Thu, Dec 3."))
		.toBeVisible();
});

test("the locked mortgage tile says Locked until a day, in words, with a lock icon", async () => {
	const { root } = await open();
	const tile = [...root.querySelectorAll(".dash-tile")].find((t) => t.textContent.startsWith("Mortgage"));
	expect(tile?.textContent).toBe("MortgageLocked until Fri, Dec 4");
	expect(tile?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
});

test("the unlocked mortgage tile shows the pot against the escrow target, with no lock", async () => {
	const home = await homeOf({ as: "admin", scenario: "unlocked" });
	const tile = home.tiles.find((t) => t.id === "mortgage");
	const { root } = await open({ as: "admin", scenario: "unlocked" });
	const shown = [...root.querySelectorAll(".dash-tile")].find((t) => t.textContent.startsWith("Mortgage"));
	expect(shown?.textContent).toBe(`Mortgage${tile?.value ?? ""}${tile?.sub ?? ""}`);
	expect(tile?.value).toContain("$725.00 of $1,500.00");
	// The pot is money (green); the escrow target it is measured against is a size, never coloured.
	const [pot, target] = [...(shown?.querySelectorAll(".hb-money") ?? [])];
	expect(pot?.classList.contains("hb-money--in")).toBe(true);
	expect(target?.textContent).toBe("$1,500.00");
	expect(target?.classList.contains("hb-money--plain")).toBe(true);
	expect(target && getComputedStyle(target).color).toBe(shown && getComputedStyle(shown).color);
	expect(shown?.querySelector("svg")).toBeNull();
	expect(root.textContent).not.toContain("Locked until");
});

test("stale: the amber banner, the Updated line, As of, dimmed tiles and the job-health warning", async () => {
	const { root } = await open({ as: "admin", scenario: "stale" });
	await expect.element(page.getByText("Numbers may be out of date.")).toBeVisible();
	await expect.element(page.getByText(/^Updated Tue, Dec 1/)).toBeVisible();
	await expect.element(page.getByText("As of Tue, Dec 1", { exact: true }).first()).toBeVisible();
	expect(root.querySelectorAll(".dash-tile--dimmed").length).toBe(4);
	expect(root.querySelector(".dash-health-line--warn")?.textContent).toBe(TODO_POINTER_TEXT);
	await expect.poll(() => bankRow(root)?.textContent ?? "").toContain("No bank pull has worked in 40 hours.");
	expect(root.querySelector(".dash-health-line svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelector(".hb-banner--caution")).not.toBeNull();
});

test("a member sees the stale banner asking her to ask the admin", async () => {
	await open({ scenario: "stale" });
	await expect.element(page.getByText("Numbers may be out of date — ask Gomez.")).toBeVisible();
});

test("empty: no payday set up says so, no needs-a-note line, and the chart is still there", async () => {
	const { root } = await open({ as: "admin", scenario: "empty" });
	await expect.element(page.getByText("None set up yet")).toBeVisible();
	expect(root.textContent).not.toContain("Venmo");
	expect(root.querySelector("svg[role='img']")).not.toBeNull();
	expect(root.querySelectorAll(".dash-payday").length).toBe(0);
	// No paycheck to count on: no word that claims a verdict, only what is missing.
	await expect.element(heading("Nothing to judge yet")).toBeVisible();
	expect(root.textContent).not.toMatch(/Not okay|You're okay|It's tight/);
	await expect
		.element(
			page.getByText(
				"No paycheck is set up yet, so there is nothing to judge. The chart shows only what is already planned.",
			),
		)
		.toBeVisible();
	const card = root.querySelector(".hb-answer--neutral");
	expect(card?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelector(".hb-answer--bad")).toBeNull();
});

test("nothing to judge yet because the bank has never been read: the same words say what is missing", async () => {
	const source = createMockDataSource({ as: "admin" });
	const snapshot = await source.dashboardSnapshot();
	// The admin's facts with no live run that ever worked.
	const freshness: JobHealthFacts = { mode: "live", needsReauth: false };
	source.dashboardSnapshot = () => Promise.resolve({ ...snapshot, freshness });
	mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	await expect.element(heading("Nothing to judge yet")).toBeVisible();
	await expect.element(page.getByText(/^The bank hasn't been read yet/)).toBeVisible();
	await expect.element(page.getByText("Not updated yet").first()).toBeVisible();
});

/** Mounts the page with the snapshot changed on its way in, and returns the view model core built from it. */
async function openChanged(change: (snapshot: DashboardSnapshot) => DashboardSnapshot) {
	const source = createMockDataSource({ as: "admin" });
	const changedSnapshot = change(await source.dashboardSnapshot());
	source.dashboardSnapshot = () => Promise.resolve(changedSnapshot);
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	return { root, home: dashboardHome(changedSnapshot, source.now()) };
}

test("job health ok: a check icon and the last good pull, in a line that is not marked as a warning", async () => {
	const { root } = await open();
	const line = root.querySelector(".dash-health-line");
	expect(line?.classList.contains("dash-health-line--warn")).toBe(false);
	expect(line?.textContent).toMatch(/^Bank: last good pull today, /);
	expect(line?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
});

test("job health: a dry-run setting and a failed pull are said in words, bold, with a warning icon (never colour alone)", async () => {
	const { root, home } = await openChanged((snapshot) => ({
		...snapshot,
		freshness: {
			mode: "dry-run",
			needsReauth: false,
			lastLiveOkAt: Date.parse("2026-12-03T10:00:00Z"),
			lastFailedAt: Date.parse("2026-12-03T14:00:00Z"),
		},
	}));
	expect(home.jobHealth.ok).toBe(false);
	expect(home.jobHealth.warnings.length).toBeGreaterThanOrEqual(2);
	const line = root.querySelector(".dash-health-line");
	expect(line?.classList.contains("dash-health-line--warn")).toBe(true);
	expect(line?.textContent).toBe(TODO_POINTER_TEXT);
	for (const warning of home.jobHealth.warnings)
		await expect.poll(() => bankRow(root)?.textContent ?? "").toContain(warning);
	expect(home.jobHealth.text.toLowerCase()).toContain("dry");
	expect(line?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(getComputedStyle(line ?? root).fontWeight).toBe("700");
});

test("job health: the Settings warning (no mortgage amount) is in the line, in words", async () => {
	const { root, home } = await openChanged((snapshot) => ({
		...snapshot,
		escrow: [],
		ledger: { ...snapshot.ledger },
	}));
	expect(home.jobHealth.warnings).toContain(ESCROW_MISSING);
	await expect
		.poll(() => root.querySelector(".flag-item--settings")?.textContent ?? "")
		.toContain(ESCROW_MISSING);
	expect(bankRow(root)?.textContent ?? "").not.toContain(ESCROW_MISSING);
	expect(root.querySelector(".dash-health-line--warn")).not.toBeNull();
});

test("a bank that needs a new login is said in words on the admin's line", async () => {
	const { root, home } = await openChanged((snapshot) => ({
		...snapshot,
		freshness: { mode: "live", needsReauth: true, lastLiveOkAt: Date.parse("2026-12-03T10:00:00Z") },
	}));
	expect(home.jobHealth.ok).toBe(false);
	await expect.poll(() => bankRow(root)?.textContent.toLowerCase() ?? "").toContain("login");
});

test("savings and owed to family not set up say so instead of an amount", async () => {
	const source = createMockDataSource({ as: "admin" });
	const real = source.dashboardSnapshot.bind(source);
	vi.spyOn(source, "dashboardSnapshot").mockImplementation(async () => {
		const { savings, ...rest } = await real();
		expect(savings).toBeDefined();
		return { ...rest, familyLoanOwed: [] };
	});
	await page.viewport(1280, 900);
	mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	await expect.element(heading("Savings")).toBeVisible();
	await expect.element(heading("Owed to Uncle Fester")).toBeVisible();
	expect(document.body.textContent.match(/Not set up yet\./g)?.length).toBe(2);
});

test("loading: a plain Loading… line and nothing else of the page", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	expect(root.querySelector("[role='status']")?.textContent).toBe("Loading…");
	await expect.element(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
});

test("error: words and Try again, which asks again and keeps focus on the status box", async () => {
	const source = createMockDataSource({ scenario: "error" });
	const read = vi.spyOn(source, "dashboardSnapshot");
	mount(<DashboardPage source={source} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	expect(read).toHaveBeenCalledTimes(1);
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.poll(() => read.mock.calls.length).toBe(2);
	await expect.poll(() => document.activeElement?.classList.contains("load-status")).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------
// The Member variant

test("member: the Reconcile control is there but unavailable, with its reason in words, and no trust anywhere", async () => {
	const { root } = await open({});
	const button = page.getByRole("button", { name: "Bank" });
	await expect.element(button).toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByText("Only Gomez can open the Bank page.")).toBeVisible();
	// Resolve every link the way the browser does (./reconcile, an absolute URL and /reconcile/ all land on the same path);
	// a prefix or substring test would miss some of them, or catch a folder that merely has the word in its name.
	const reconcileLinks = [...root.querySelectorAll("a")].filter(
		(a) => new URL(a.href, document.baseURI).pathname.replace(/\/+$/, "") === "/reconcile",
	);
	expect(reconcileLinks).toEqual([]);
	html(button.element()).click();
	expect(location.pathname).not.toBe("/reconcile");
	expect(root.textContent.toLowerCase()).not.toContain("trust");
	await expect.element(page.getByText(/your own page\.$/)).toBeVisible();
});

test("admin: the Bank link is a real link to /reconcile and keeps the query", async () => {
	history.replaceState(null, "", "/dashboard?as=admin");
	await open();
	const link = page.getByRole("link", { name: "Bank" });
	await expect.element(link).toHaveAttribute("href", "/reconcile?as=admin");
	history.replaceState(null, "", "/");
});

// ---------------------------------------------------------------------------------------------------------------
// The reserved spots

test("the reserved Ask Bob spot is hidden, empty, unnamed, unfocusable and not announced", async () => {
	const { root } = await open();
	const spots = [...root.querySelectorAll("[data-reserved]")];
	expect(spots.map((s) => s.getAttribute("data-reserved"))).toEqual(["ask-bob"]);
	for (const spot of spots) {
		expect(spot.hasAttribute("hidden")).toBe(true);
		expect(spot.children.length).toBe(0);
		expect(spot.textContent.trim()).toBe("");
		expect(spot.getAttribute("role")).toBeNull();
		expect(spot.getAttribute("aria-label")).toBeNull();
		expect(spot.getAttribute("tabindex")).toBeNull();
		expect(getComputedStyle(spot).display).toBe("none");
		html(spot).focus();
		expect(document.activeElement).not.toBe(spot);
	}
	// The Member has the same one.
	root.remove();
	const member = await open({});
	expect(
		[...member.root.querySelectorAll("[data-reserved]")].map((s) => s.getAttribute("data-reserved")),
	).toEqual(["ask-bob"]);
});

// ---------------------------------------------------------------------------------------------------------------
// Desktop-only widgets

test("Owed to family starts on the desktop layout only", async () => {
	await page.viewport(1280, 900);
	await open();
	await expect.element(heading("Owed to Uncle Fester")).toBeVisible();
	await expect.element(page.getByText(/\$13,000\.00/)).toBeVisible();
	await page.viewport(390, 844);
	await expect.element(heading("Owed to Uncle Fester")).not.toBeInTheDocument();
});

test("each envelope on the dashboard's card grid links to its charges, on a wide screen and on a phone", async () => {
	for (const width of [1280, 390]) {
		await page.viewport(width, 900);
		const { root } = await open();
		const links = [...root.querySelectorAll<HTMLAnchorElement>(".dash-w--envelopes a.spend-envelope-link")];
		expect(links.length).toBeGreaterThan(0);
		for (const a of links) {
			expect(a.getAttribute("href")).toMatch(/^\/envelopes\/[^/]+$/);
			expect(a.textContent).toMatch(/, see the charges$/);
		}
		unmountAll();
	}
});

test("the widget order follows the view model's layout, for each screen", async () => {
	const home = await homeOf();
	const drawn = (mode: "wide" | "phone") =>
		home.layouts[mode].filter((w) => w.shown && !w.hidden && w.id !== "needs-note").map((w) => w.id);
	const onPage = (root: Element) =>
		[...root.querySelectorAll(".dash-w")]
			.map((w) => w.className.match(/dash-w--([a-z-]+)/)?.[1])
			.filter((id) => id !== "needs-note");
	await page.viewport(1280, 900);
	const wide = await open();
	expect(onPage(wide.root)).toEqual(drawn("wide"));
	expect(home.layouts.wide.find((w) => w.id === "owed-to-family")?.hidden).toBe(false);
	unmountAll();
	await page.viewport(390, 844);
	const phone = await open();
	expect(onPage(phone.root)).toEqual(drawn("phone"));
	// Owed to family is a card the phone starts without: it is not in the page at all, not just hidden by CSS.
	expect(home.layouts.phone.find((w) => w.id === "owed-to-family")?.hidden).toBe(true);
	expect(phone.root.querySelector(".dash-w--owed-to-family")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// The look: outlined cards, raised tiles, the shared status card (the Lynx Ledger prototype)

const rectOf = (el: Element | null | undefined): DOMRect => (el ?? document.body).getBoundingClientRect();
const style = (el: Element | null | undefined): CSSStyleDeclaration => getComputedStyle(el ?? document.body);

test("every box on the page is an outlined card: 1px outline in the border token, the surface fill", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	const probe = document.createElement("div");
	probe.className = "card";
	root.append(probe);
	const reference = style(probe);
	for (const selector of [
		".dash-status",
		".dash-glance",
		".dash-savings",
		".dash-owed",
		".dash-chart-card",
		".dash-envelopes",
		".dash-add",
	]) {
		const card = root.querySelector(selector);
		expect(card, selector).not.toBeNull();
		expect(style(card).borderTopWidth, selector).toBe("1px");
		expect(style(card).borderTopStyle, selector).toBe("solid");
		expect(style(card).borderTopColor, selector).toBe(reference.borderTopColor);
		expect(style(card).backgroundColor, selector).toBe(reference.backgroundColor);
	}
	probe.remove();
});

test("the status card holds the bank line and the Bank button; the needs-a-note line is on the To do card", async () => {
	const { root } = await open();
	const cards = root.querySelectorAll(".dash-status");
	expect(cards).toHaveLength(1);
	const [card] = cards;
	expect(card?.querySelector(".dash-health-line")?.textContent).toMatch(/^Bank: last good pull today, /);
	expect(card?.querySelector("a[href*='/reconcile']")?.textContent).toBe("Bank");
	expect(card?.querySelector(".dash-needs-note")).toBeNull();
	expect(root.querySelector(".dash-flags")?.textContent).toContain("2 Venmo payments need a note");
	expect(root.querySelectorAll(".dash-w--needs-note")).toHaveLength(0);
});

test("the admin's To do card counts what waits on the Bank page and links there", async () => {
	const { root } = await open();
	await expect
		.poll(() => bankRow(root)?.textContent ?? "")
		.toMatch(/\d+ items? needs? you on the Bank page\./);
	expect(bankRow(root)?.querySelector("a[href*='/reconcile']")?.textContent).toBe("Open Bank");
});

test("a member's To do card has no Bank row, and her status line keeps its own words", async () => {
	const { root } = await open({ scenario: "stale" });
	expect(bankRow(root)).toBeNull();
	expect(root.querySelector(".dash-health-line")?.textContent).not.toBe(TODO_POINTER_TEXT);
});

test("with the To do card hidden, the status card says the bank warnings and the notes itself", async () => {
	const { root } = await open({ as: "admin", scenario: "stale" });
	await page.getByRole("button", { name: "Edit dashboard" }).click();
	await page.getByRole("button", { name: "Hide To do" }).click();
	await expect
		.poll(() => root.querySelector(".dash-health-line")?.textContent ?? "")
		.toContain("No bank pull has worked in 40 hours.");
	expect(root.querySelector(".dash-status .dash-needs-note")).not.toBeNull();
});

test("the status card keeps the bank line and the Bank button when nothing needs a note", async () => {
	const source = createMockDataSource({ as: "admin" });
	const real = source.dashboardSnapshot.bind(source);
	vi.spyOn(source, "dashboardSnapshot").mockImplementation(async () => {
		const snapshot = await real();
		return {
			...snapshot,
			ledger: { ...snapshot.ledger, entries: snapshot.ledger.entries.filter((e) => !/venmo/i.test(e.note)) },
		};
	});
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	const card = root.querySelector(".dash-status");
	expect(card?.querySelector(".dash-health-line")).not.toBeNull();
	expect(card?.querySelector(".dash-needs-note")).toBeNull();
	expect(card?.textContent).toContain("Bank");
});

test("At a glance is one outlined card holding the four raised tiles, lighter than the card", async () => {
	const { root } = await open();
	const glance = root.querySelector(".dash-glance");
	const tiles = [...root.querySelectorAll(".dash-glance .dash-tile")];
	expect(tiles).toHaveLength(4);
	expect(root.querySelectorAll(".dash-tile")).toHaveLength(4);
	for (const tile of tiles) {
		expect(style(tile).backgroundColor).not.toBe(style(glance).backgroundColor);
	}
	expect(new Set(tiles.map((t) => style(t).backgroundColor)).size).toBe(1);
});

test("the tiles are two by two on a phone and four across from 56rem", async () => {
	await page.viewport(390, 844);
	const { root } = await open();
	const tops = () => [...root.querySelectorAll(".dash-tile")].map((t) => Math.round(rectOf(t).top));
	const lefts = () => [...root.querySelectorAll(".dash-tile")].map((t) => Math.round(rectOf(t).left));
	expect(new Set(tops()).size).toBe(2);
	expect(new Set(lefts()).size).toBe(2);
	await page.viewport(1280, 900);
	// The layout follows the viewport on the next frame, not in the same tick: wait for it.
	await expect.poll(() => new Set(tops()).size).toBe(1);
	expect(new Set(lefts()).size).toBe(4);
});

test("the tiles are still two across at 320px, the narrowest phone", async () => {
	await page.viewport(320, 700);
	const { root } = await open();
	const lefts = [...root.querySelectorAll(".dash-tile")].map((t) => Math.round(rectOf(t).left));
	expect(new Set(lefts).size).toBe(2);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

test("stale: the As of line sits above the tiles with a gap", async () => {
	const { root } = await open({ as: "admin", scenario: "stale" });
	const asof = rectOf(root.querySelector(".dash-glance .dash-asof"));
	const tiles = rectOf(root.querySelector(".dash-tiles"));
	expect(tiles.top - asof.bottom).toBeGreaterThanOrEqual(7);
});

test("Savings and Owed to family sit side by side on a desktop, each as tall as its own words", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	const savings = rectOf(root.querySelector(".dash-savings"));
	const owed = rectOf(root.querySelector(".dash-owed"));
	expect(Math.round(savings.top)).toBe(Math.round(owed.top));
	expect(owed.left).toBeGreaterThan(savings.right);
	// Not stretched to the tall form beside them.
	const add = rectOf(root.querySelector(".dash-add"));
	expect(savings.height).toBeLessThan(add.height / 2);
	expect(owed.height).toBeLessThan(add.height / 2);
});

test("the chart and envelopes take a full row on a desktop, and Add a charge is a third wide beside Savings and Owed to family", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	const chart = rectOf(root.querySelector(".dash-chart-card"));
	const envelopes = rectOf(root.querySelector(".dash-envelopes"));
	const add = rectOf(root.querySelector(".dash-add"));
	const savings = rectOf(root.querySelector(".dash-savings"));
	const owed = rectOf(root.querySelector(".dash-owed"));
	expect(Math.round(envelopes.width)).toBe(Math.round(chart.width));
	expect(envelopes.top).toBeGreaterThan(chart.bottom - 1);
	// One row of three: the same top, a third of the width each (less the gaps), nothing stranded.
	expect(Math.round(savings.top)).toBe(Math.round(owed.top));
	expect(Math.round(add.top)).toBe(Math.round(owed.top));
	expect(add.width).toBeLessThan(chart.width / 2);
	expect(Math.abs(add.width - savings.width)).toBeLessThan(2);
	expect(add.left).toBeGreaterThan(owed.right - 1);
	expect(chart.top).toBeGreaterThan(add.bottom - 1);
});

test("the verdict keeps its coloured left bar, one step lighter than the cards, with words and an icon", async () => {
	const { root } = await open();
	const verdict = root.querySelector(".dash-w--verdict .hb-answer");
	expect(Number.parseFloat(style(verdict).borderLeftWidth)).toBeGreaterThan(4);
	expect(style(verdict).borderLeftColor).toBe(style(verdict?.querySelector("h2")).color);
	expect(style(verdict).backgroundColor).not.toBe(style(root.querySelector(".dash-glance")).backgroundColor);
	expect(verdict?.querySelector("h2 svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(verdict?.querySelector("h2")?.textContent).toBe("You're okay");
});

test("the title keeps its 14vw cap on a phone and is 2rem from 60rem", async () => {
	await page.viewport(390, 844);
	const { root } = await open();
	const title = root.querySelector("h1.page-title");
	expect(Number.parseFloat(style(title).fontSize)).toBeLessThanOrEqual(24);
	await page.viewport(1280, 900);
	expect(Number.parseFloat(style(title).fontSize)).toBe(32);
});

// ---------------------------------------------------------------------------------------------------------------
// The chart

test("the chart is an image named by the view model's summary (what it is and its range), with the same words visible above it", async () => {
	const home = await homeOf();
	const { root } = await open();
	const svg = root.querySelector("svg[role='img']");
	expect(svg).not.toBeNull();
	const captionId = svg?.getAttribute("aria-labelledby") ?? "";
	const caption = document.getElementById(captionId);
	expect(caption?.textContent).toBe(home.chart.summary);
	// The words are the image's name: the visible copy is hidden from a screen reader so they are not read twice.
	expect(caption?.getAttribute("aria-hidden")).toBe("true");
	await expect.element(page.getByRole("img", { name: home.chart.summary })).toBeInTheDocument();
	expect(svg?.getAttribute("focusable")).toBe("false");
});

function statsOf(root: HTMLElement): Map<string, { term: string; value: string; text: string }> {
	const out = new Map<string, { term: string; value: string; text: string }>();
	for (const item of root.querySelectorAll(".dash-stats .dash-stat")) {
		const key =
			[...item.classList].find((c) => c.startsWith("dash-stat--"))?.slice("dash-stat--".length) ?? "";
		const dd = item.querySelector("dd");
		out.set(key, {
			term: item.querySelector("dt")?.textContent ?? "",
			value: dd?.className ?? "",
			text: (dd?.textContent ?? "").replace(/\s+/g, " ").trim(),
		});
	}
	return out;
}

test("the chart's facts are a real list of term and value, not a paragraph, one row per fact in order", async () => {
	const { root } = await open({ as: "admin" });
	const dl = root.querySelector("dl.dash-stats");
	expect(dl).not.toBeNull();
	expect([...(dl?.querySelectorAll("dt") ?? [])].map((dt) => dt.textContent)).toEqual([
		"Today ends at",
		"Lowest",
		"Highest",
		"Days below zero",
		expect.stringMatching(/^Days under the \$[\d,.]+ cushion$/),
	]);
	// The old paragraph is gone.
	expect(root.textContent).not.toContain("The first day ends at");
});

test("a chart that stays above zero says None for both counts, with green money and no minus", async () => {
	const { root } = await open({ as: "admin" });
	const stats = statsOf(root);
	expect(stats.get("below")?.text).toBe("None");
	expect(stats.get("below")?.value).not.toContain("flagged");
	expect(stats.get("cushion")?.text).toBe("None");
	expect(stats.get("lowest")?.text).not.toContain("\u2212");
	expect(root.querySelector(".dash-stat--lowest .hb-money--in")).not.toBeNull();
	expect(root.querySelector(".dash-stats .hb-money--out")).toBeNull();
});

test("a chart that goes below zero shows the lowest in red with a minus, spoken as 'minus', and flags the counts", async () => {
	const home = await homeOf({ as: "admin", scenario: "bad" });
	const { root } = await open({ as: "admin", scenario: "bad" });
	const stats = statsOf(root);
	const lowest = home.chart.stats.find((stat) => stat.key === "lowest");
	expect(lowest !== undefined && "cents" in lowest && lowest.cents < 0).toBe(true);
	const out = root.querySelector(".dash-stat--lowest .hb-money--out");
	expect(out).not.toBeNull();
	// The drawn minus is hidden from a screen reader, and "minus" is said in its place.
	expect(out?.querySelector("[aria-hidden='true']")?.textContent).toBe("\u2212");
	expect(out?.querySelector(".visually-hidden")?.textContent).toBe("minus ");
	expect(stats.get("lowest")?.text).toContain(lowest !== undefined && "day" in lowest ? lowest.day : "?");
	expect(stats.get("below")?.text).toMatch(/^\d+ days$/);
	expect(stats.get("below")?.value).toContain("flagged");
	expect(stats.get("cushion")?.value).toContain("flagged");
	const belowCount = root.querySelector(".dash-stat--below dd");
	expect(belowCount).not.toBeNull();
	expect(getComputedStyle(html(belowCount ?? root)).color).toBe(getComputedStyle(html(out ?? root)).color);
});

test("the chart's facts are rows on a phone and tiles on a wide card, and never run past the card at 320px", async () => {
	await page.viewport(320, 800);
	const phone = await open({ as: "admin", scenario: "bad" });
	const items = [...phone.root.querySelectorAll(".dash-stats .dash-stat")] as HTMLElement[];
	expect(items).toHaveLength(5);
	const lefts = new Set(items.map((item) => Math.round(item.getBoundingClientRect().left)));
	expect(lefts.size).toBe(1);
	const box = phone.root.querySelector(".dash-stats")?.getBoundingClientRect();
	for (const item of items) {
		const r = item.getBoundingClientRect();
		expect(r.right).toBeLessThanOrEqual((box?.right ?? 0) + 1);
		expect(r.left).toBeGreaterThanOrEqual((box?.left ?? 0) - 1);
	}
	// Rows: the term and its value share a line when they fit.
	const first = items.at(0);
	const dt = first?.querySelector("dt")?.getBoundingClientRect();
	const dd = first?.querySelector("dd")?.getBoundingClientRect();
	expect(Math.abs((dt?.top ?? 0) - (dd?.top ?? 100))).toBeLessThan(20);
});

test("a value that wraps under a long term still sits at the right edge, and the day is set apart for a screen reader", async () => {
	await page.viewport(320, 800);
	document.documentElement.style.setProperty("font-size", "200%");
	const { root } = await open({ as: "admin", scenario: "bad" });
	const dd = html(root.querySelector(".dash-stat--cushion dd") ?? root);
	const row = html(root.querySelector(".dash-stat--cushion") ?? root);
	expect(
		Math.round(row.getBoundingClientRect().right - dd.getBoundingClientRect().right),
	).toBeLessThanOrEqual(1);
	const lowest = html(root.querySelector(".dash-stat--lowest dd") ?? root);
	expect(lowest.textContent).toMatch(/\d, [A-Z][a-z]{2}, /);
});

test("on a wide screen the chart's facts sit side by side as tiles", async () => {
	await page.viewport(1400, 900);
	const { root } = await open({ as: "admin", scenario: "bad" });
	const items = [...root.querySelectorAll(".dash-stats .dash-stat")] as HTMLElement[];
	const tops = new Set(items.map((item) => Math.round(item.getBoundingClientRect().top)));
	expect(tops.size).toBeLessThanOrEqual(2);
	for (const item of items) expect(item.getBoundingClientRect().width).toBeGreaterThan(100);
});

test("the chart draws no inline style attributes anywhere (the strict CSP), only SVG attributes and classes", async () => {
	const { root } = await open({ as: "admin", scenario: "bad" });
	expect(root.querySelectorAll("[style]").length).toBe(0);
	expect(root.querySelectorAll("style").length).toBe(0);
});

test("the chart has a day line, the zero line, a dashed cushion line with a text label, and the today marker", async () => {
	const { root } = await open();
	const svg = root.querySelector("svg[role='img']");
	expect(svg?.querySelector("path.dash-line")?.getAttribute("d")?.match(/L/g)?.length).toBe(89);
	expect(svg?.querySelector("line.dash-zero")).not.toBeNull();
	expect(svg?.querySelector("line.dash-cushion")?.getAttribute("stroke-dasharray")).toBe("6 4");
	expect(svg?.querySelector("text.dash-text--cushion")?.textContent).toBe("Cushion $500");
	expect(svg?.querySelector("text.dash-text--today")?.textContent).toBe("Today");
	expect(svg?.querySelector("circle.dash-today-dot")).not.toBeNull();
});

test("weekend and bank holiday bands are drawn, each with its name for a hover and in the table", async () => {
	const home = await homeOf();
	const { root } = await open();
	const bands = [...root.querySelectorAll("g.dash-band")];
	expect(bands.length).toBe(home.chart.bands.length);
	const titles = bands.map((b) => b.querySelector("title")?.textContent);
	expect(titles).toContain("Weekend");
	expect(titles).toContain("Bank holiday: Christmas Day");
	// Every band has a mark under it (not only a fill): taller and brighter for a holiday.
	expect(root.querySelectorAll(".dash-band-flag--holiday").length).toBe(
		home.chart.bands.filter((b) => b.kind === "holiday").length,
	);
	expect(root.querySelectorAll(".dash-band-flag--weekend").length).toBe(
		home.chart.bands.filter((b) => b.kind === "weekend").length,
	);
	const height = (selector: string) => Number(root.querySelector(selector)?.getAttribute("height"));
	expect(height(".dash-band-flag--holiday")).toBeGreaterThan(height(".dash-band-flag--weekend"));
	for (const band of bands) {
		const rect = band.querySelector("rect");
		expect(Number(rect?.getAttribute("width"))).toBeGreaterThan(0);
	}
});

test("payday markers: a filled triangle, and a hollow one for a mortgage payday", async () => {
	const home = await homeOf();
	const { root } = await open();
	expect(root.querySelectorAll("g.dash-payday").length).toBe(home.chart.paydays.length);
	expect(root.querySelectorAll("svg[role='img'] path.dash-payday-mark--mortgage").length).toBe(
		home.chart.paydays.filter((p) => p.mortgage).length,
	);
});

test("below zero: a hatched area, a cross and the words 'Below zero' on the chart, and a legend key", async () => {
	const { root } = await open({ as: "admin", scenario: "bad" });
	const svg = root.querySelector("svg[role='img']");
	expect(svg?.querySelector("pattern")).not.toBeNull();
	expect(svg?.querySelector("path.dash-below-area")?.getAttribute("fill")).toMatch(/^url\(#.+-hatch\)$/);
	expect(svg?.querySelector("path.dash-below-cross")).not.toBeNull();
	expect(svg?.querySelector("text.dash-text--below")?.textContent).toBe("Below zero");
	expect(svg?.querySelectorAll("path.dash-line--below").length).toBe(1);
	expect(root.querySelector(".dash-legend")?.textContent).toContain("Below zero");
});

/** "M x,y L x,y ..." as points. */
function pathPoints(d: string | null | undefined): { x: number; y: number }[] {
	return [...(d ?? "").matchAll(/(-?\d+\.?\d*),(-?\d+\.?\d*)/g)].map((m) => ({
		x: Number(m[1]),
		y: Number(m[2]),
	}));
}
const num = (el: Element | null | undefined, name: string): number => Number(el?.getAttribute(name));

/** The box the browser gives a drawn SVG element, in the picture's own pixels (its viewBox is 1:1 with them). */
function bboxOf(el: Element | null | undefined): Box | undefined {
	if (!(el instanceof SVGGraphicsElement)) return undefined;
	const { x, y, width, height } = el.getBBox();
	return { x, y, width, height };
}

/** The chart's labels and lines as the page drew them, for the placement checks. */
function chartParts(root: Element) {
	const svg = root.querySelector("svg[role='img']");
	const zero = svg?.querySelector("line.dash-zero");
	const cushion = svg?.querySelector("line.dash-cushion");
	const today = svg?.querySelector("line.dash-today-line");
	const cushionText = svg?.querySelector("text.dash-text--cushion");
	const cushionBox = bboxOf(cushionText);
	const plates = [...(svg?.querySelectorAll(".dash-below-label") ?? [])].map((g) => {
		const rect = g.querySelector("rect.dash-label-plate");
		return {
			words: g.querySelector("text") !== null,
			wordsBox: bboxOf(g.querySelector("text")),
			box: { x: num(rect, "x"), y: num(rect, "y"), width: num(rect, "width"), height: num(rect, "height") },
			g,
		};
	});
	const flat = (el: Element | null | undefined) => [
		{ x: num(el, "x1"), y: num(el, "y1") },
		{ x: num(el, "x2"), y: num(el, "y2") },
	];
	return {
		svg,
		balance: pathPoints(svg?.querySelector("path.dash-line:not(.dash-line--below)")?.getAttribute("d")),
		lines: { zero: flat(zero), cushion: flat(cushion), today: flat(today) },
		plot: { left: num(zero, "x1"), right: num(zero, "x2") },
		cushionBox,
		plates,
	};
}

/** Waits until the chart has measured itself: drawn at its box's width and at the page's text size. */
async function chartSettled(root: Element, rootSize: string | undefined) {
	if (rootSize !== undefined) document.documentElement.style.setProperty("font-size", rootSize, "important");
	await expect
		.poll(() => root.querySelector("svg[role='img']")?.getAttribute("width"))
		.toBe(String(root.querySelector(".dash-chart-box")?.clientWidth));
	await expect
		.poll(() => root.querySelector("text.dash-text--axis")?.getAttribute("font-size"))
		.toBe(rootSize === undefined ? "13" : "26");
}

/**
 * Every label the page drew, measured by the browser (the plate's rectangle, the words' own box), touches no line and
 * no other label and stays inside the plot.
 */
function expectLabelsClear(root: Element, rootSize: string | undefined, expectPlates: boolean) {
	const { balance, lines, plot, cushionBox, plates } = chartParts(root);
	expect(balance.length).toBe(90);
	if (expectPlates) expect(plates.length).toBeGreaterThan(0);
	const taken: Box[] = [];
	for (const { box, wordsBox, words } of plates) {
		const padded = { x: box.x - 1, y: box.y - 1, width: box.width + 2, height: box.height + 2 };
		expect(lineHitsBox(balance, padded), "the balance line").toBe(false);
		expect(lineHitsBox(lines.zero, padded), "the zero line").toBe(false);
		expect(lineHitsBox(lines.cushion, padded), "the cushion line").toBe(false);
		expect(lineHitsBox(lines.today, padded), "the today line").toBe(false);
		for (const other of taken) expect(boxesOverlap(box, other), "another label").toBe(false);
		if (cushionBox !== undefined) expect(boxesOverlap(box, cushionBox), "the cushion's words").toBe(false);
		expect(box.x).toBeGreaterThanOrEqual(plot.left);
		expect(box.x + box.width).toBeLessThanOrEqual(plot.right);
		taken.push(box);
		// The words themselves (their real box, not an estimate) sit inside the plate.
		if (words) {
			expect(wordsBox).toBeDefined();
			expect(wordsBox?.x).toBeGreaterThanOrEqual(box.x - 1);
			expect((wordsBox?.x ?? 0) + (wordsBox?.width ?? 0)).toBeLessThanOrEqual(box.x + box.width + 1);
			expect(wordsBox?.y).toBeGreaterThanOrEqual(box.y - 1);
			expect((wordsBox?.y ?? 0) + (wordsBox?.height ?? 0)).toBeLessThanOrEqual(box.y + box.height + 1);
		}
	}
	// The cushion's words (or just their amount, or nothing when there is no room) touch no line either.
	if (cushionBox !== undefined) {
		expect(lineHitsBox(balance, cushionBox), "the cushion's words sit on the balance line").toBe(false);
		expect(lineHitsBox(lines.zero, cushionBox), "the cushion's words sit on the zero line").toBe(false);
		expect(lineHitsBox(lines.cushion, cushionBox), "the cushion's words sit on their own line").toBe(false);
		expect(lineHitsBox(lines.today, cushionBox), "the cushion's words sit on the today line").toBe(false);
		for (const box of taken)
			expect(boxesOverlap(box, cushionBox), "a label over the cushion's words").toBe(false);
	} else {
		expect(rootSize, "the words are only left off when there is no room").toBeDefined();
	}
}

for (const [label, width, rootSize] of [
	["a phone", 390, undefined],
	["a desktop", 1280, undefined],
	["a phone with text at 200%", 390, "32px"],
] as const) {
	for (const scenario of ["bad", "tight", "empty"] as const) {
		test(`the below-zero label touches no line and no other label (${scenario}, ${label})`, async () => {
			await page.viewport(width, 900);
			const { root } = await open({ as: "admin", scenario });
			await chartSettled(root, rootSize);
			expectLabelsClear(root, rootSize, true);
		});
	}
	test(`the labels of two stretches below zero touch no line and no other label (${label})`, async () => {
		await page.viewport(width, 900);
		const root = mount(
			<div class="dash">
				<DashboardReady home={galleryDashboard("two-stretches")} />
			</div>,
		);
		await expect.element(page.getByRole("heading", { name: "Checking balance, next 90 days" })).toBeVisible();
		await chartSettled(root, rootSize);
		expect(chartParts(root).plates.length).toBeLessThanOrEqual(2);
		expectLabelsClear(root, rootSize, true);
		// At a phone's normal size and wider both stretches are labelled.
		if (rootSize === undefined) expect(chartParts(root).plates).toHaveLength(2);
	});
}

test("the below-zero label keeps its cross and its words on the plate, one label per stretch", async () => {
	const { root } = await open({ as: "admin", scenario: "bad" });
	const { plates } = chartParts(root);
	expect(plates).toHaveLength(1);
	const [only] = plates;
	expect(only?.words).toBe(true);
	const g = only?.g;
	expect(g?.querySelector("path.dash-below-cross")).not.toBeNull();
	const text = g?.querySelector("text");
	expect(text?.textContent).toBe("Below zero");
	// The words sit inside their plate.
	expect(num(text ?? null, "x")).toBeGreaterThan(only?.box.x ?? Infinity);
	expect(num(text ?? null, "y")).toBeLessThan((only?.box.y ?? 0) + (only?.box.height ?? 0));
});

test("a chart that never goes below zero draws no below-zero marks", async () => {
	const { root } = await open();
	const svg = root.querySelector("svg[role='img']");
	expect(
		svg?.querySelector(".dash-below-area, .dash-below-cross, .dash-text--below, .dash-line--below"),
	).toBeNull();
});

test("y-axis ticks are money from core's formatter, and x-axis month labels start with the first day's month", async () => {
	const { root } = await open();
	const labels = [...root.querySelectorAll("svg text.dash-text--axis")].map((t) => t.textContent);
	expect(labels).toEqual(expect.arrayContaining(["$0", "$10,000", "$20,000", "Dec"]));
	expect(labels.some((l) => l.startsWith("Jan"))).toBe(true);
});

test("the legend names every mark the chart uses, as words", async () => {
	const { root } = await open();
	const keys = [...root.querySelectorAll(".dash-legend li")].map((li) => li.textContent);
	expect(keys).toEqual([
		"Balance at the end of the day",
		"Cushion",
		"Weekend",
		"Bank holiday",
		"Payday",
		"Mortgage payday",
		"Below zero",
	]);
	for (const li of root.querySelectorAll(".dash-legend li > :first-child"))
		expect(li.getAttribute("aria-hidden")).toBe("true");
});

test("the chart fits its box at a phone width and at a desktop width, and is wider on the desktop", async () => {
	await page.viewport(390, 844);
	const phone = await open();
	const small = phone.root.querySelector("svg[role='img']");
	const box = small?.parentElement?.getBoundingClientRect();
	await expect.poll(() => small?.getBoundingClientRect().width).toBeLessThanOrEqual((box?.width ?? 0) + 1);
	const phoneWidth = small?.getBoundingClientRect().width ?? 0;
	expect(small?.getAttribute("viewBox")?.split(" ").slice(2).map(Number)).toEqual([
		Number(small?.getAttribute("width")),
		Number(small?.getAttribute("height")),
	]);
	phone.root.remove();
	await page.viewport(1280, 900);
	const desk = await open();
	const wide = desk.root.querySelector("svg[role='img']");
	await expect.poll(() => wide?.getBoundingClientRect().width ?? 0).toBeGreaterThan(phoneWidth + 200);
	// The app's page has a gutter of at least 1rem; the grid reaches half a gap (0.5rem) into it, never past it.
	desk.root.style.padding = "1rem";
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

test("the chart's labels follow the root text size, up to 200%", async () => {
	const { root } = await open();
	const size = () => root.querySelector("svg text.dash-text--axis")?.getAttribute("font-size");
	await expect.poll(size).toBe("13");
	document.documentElement.style.setProperty("font-size", "32px", "important");
	await expect.poll(size).toBe("26");
	document.documentElement.style.setProperty("font-size", "50px", "important");
	await expect.poll(() => root.querySelector("svg[role='img']")?.getAttribute("height")).toBe("480");
	expect(size()).toBe("26");
});

test("Show the numbers: a closed native details, a real table of every day with notes, opened by the keyboard", async () => {
	const home = await homeOf();
	const { root } = await open();
	const details = root.querySelector("details.dash-numbers");
	expect(details?.hasAttribute("open")).toBe(false);
	const summary = page.getByText("Show the numbers");
	await expect.element(summary).toBeVisible();
	html(summary.element()).focus();
	await userEvent.keyboard("{Enter}");
	expect(details?.hasAttribute("open")).toBe(true);
	const table = details?.querySelector("table");
	expect(table?.querySelector("caption")?.textContent).toBe("Checking balance at the end of each day");
	expect([...(table?.querySelectorAll("thead th") ?? [])].map((th) => th.textContent)).toEqual([
		"Day",
		"Ends at",
		"Notes",
	]);
	const rows = [...(table?.querySelectorAll("tbody tr") ?? [])];
	expect(rows.length).toBe(home.chart.points.length);
	expect(rows.at(0)?.textContent).toContain("Thu, Dec 3");
	expect(rows.at(0)?.textContent).toContain("Today");
	expect(rows.find((r) => r.textContent.startsWith("Fri, Dec 25"))?.textContent).toContain(
		"Bank holiday: Christmas Day",
	);
	for (const th of table?.querySelectorAll("tbody th") ?? []) expect(th.getAttribute("scope")).toBe("row");
});

test("the table marks a below-zero day in words, not only in colour", async () => {
	const { root } = await open({ as: "admin", scenario: "bad" });
	const first = root.querySelector("details.dash-numbers tbody tr");
	expect(first?.textContent).toContain("Below zero");
	expect(first?.classList.contains("dash-row--below")).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------
// Add a charge

test("the form's envelope options leave out another person's private envelope, and keep the admin's own", async () => {
	const optionsIn = (root: HTMLElement): string[] =>
		[...root.querySelectorAll<HTMLOptionElement>("select option")].map((o) => o.text);
	const member = await open({ as: "member" });
	expect(optionsIn(member.root)).toEqual([
		"No envelope",
		"Groceries",
		"Shopping",
		"Eating out",
		"Uncle Fester's gift",
	]);
	expect(optionsIn(member.root)).not.toContain("Private");
});

test("the admin's form offers his own private envelope by name", async () => {
	const { root } = await open({ as: "admin" });
	const labels = [...root.querySelectorAll<HTMLOptionElement>("select option")].map((o) => o.text);
	expect(labels).toContain("Gomez's train set");
});

test("the form's fields all have visible labels that are their names, native controls, and a decimal keypad", async () => {
	await open();
	await expect.element(page.getByLabelText("Amount")).toHaveAttribute("inputmode", "decimal");
	await expect.element(page.getByLabelText("What is it?")).toBeVisible();
	const day = page.getByLabelText("Which day?");
	await expect.element(day).toHaveAttribute("type", "date");
	await expect.element(day).toHaveValue("2026-12-03");
	await expect.element(day).toHaveAttribute("min", "2026-11-05");
	await expect.element(day).toHaveAttribute("max", "2027-04-02");
	await expect.element(page.getByLabelText("Which envelope?")).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
});

test("adding a charge: a green confirmation in a status region, focus on it, the form empty, the page updated", async () => {
	const { root, source } = await open();
	const eating = () =>
		[...root.querySelectorAll(".spend-envelope")].find((e) => e.textContent.includes("Eating out"));
	expect(eating()?.textContent).toContain("$48.50 left");
	await addCharge("12.50", "lunch", { envelope: "Eating out" });
	const status = root.querySelector("form [role='status']");
	await expect.element(page.getByText(/^Added \$12\.50/)).toBeVisible();
	expect(status?.querySelector(".hb-banner--good")).not.toBeNull();
	expect(document.activeElement).toBe(status);
	await expect.element(page.getByLabelText("Amount")).toHaveValue("");
	await expect.element(page.getByLabelText("What is it?")).toHaveValue("");
	await expect.element(page.getByLabelText("Which envelope?")).toHaveValue("");
	expect(source.writes()).toHaveLength(1);
	await expect.poll(() => eating()?.textContent).toContain("$36.00 left");
});

test("the status region exists before its words do (so they are announced)", async () => {
	const { root } = await open();
	const status = root.querySelector("form [role='status']");
	expect(status).not.toBeNull();
	expect(status?.textContent).toBe("");
});

test("a bad amount: the error is on the field (invalid and described by it), focus goes there, nothing is written", async () => {
	const { source } = await open();
	await addCharge("abc");
	const amount = page.getByLabelText("Amount");
	await expect.element(page.getByText(/^Enter an amount/)).toBeVisible();
	await expect.element(amount).toHaveAttribute("aria-invalid", "true");
	const described = amount.element().getAttribute("aria-describedby") ?? "";
	expect(described.split(" ").map((id) => document.getElementById(id)?.textContent ?? "")).toEqual(
		expect.arrayContaining([expect.stringMatching(/^Enter an amount/)]),
	);
	expect(document.activeElement).toBe(amount.element());
	expect(source.writes()).toEqual([]);
});

test("no day: the error is on the day field and focus goes there", async () => {
	await open();
	await addCharge("5", "lunch", { day: "" });
	await expect.element(page.getByText("Pick a day.")).toBeVisible();
	expect(document.activeElement).toBe(page.getByLabelText("Which day?").element());
	await expect.element(page.getByLabelText("Which day?")).toHaveAttribute("aria-invalid", "true");
});

test("a day the core refuses and a missing note come back as problems under 'Nothing was added'", async () => {
	const { source } = await open();
	await addCharge("5", "lunch", { day: "2020-01-01" });
	await expect.element(page.getByText("Nothing was added")).toBeVisible();
	await expect.element(page.getByText(/too far back/)).toBeVisible();
	await addCharge("5", "", { day: "2026-12-03" });
	await expect.element(page.getByText(/^Add a short note first/)).toBeVisible();
	expect(source.writes()).toEqual([]);
	expect(document.activeElement?.getAttribute("role")).toBe("status");
});

test("a server that can't be reached says nothing was added, in words", async () => {
	const source = createMockDataSource({ as: "admin" });
	vi.spyOn(source, "addCharge").mockRejectedValue(new Error("offline"));
	mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	await addCharge("5");
	await expect
		.element(page.getByText("Couldn't reach the server, so nothing was added. Try again."))
		.toBeVisible();
	await expect.element(page.getByLabelText("Amount")).toHaveValue("5");
});

test("pressing Add charge twice quickly writes once", async () => {
	const { source } = await open();
	await page.getByLabelText("Amount").fill("5");
	await page.getByLabelText("What is it?").fill("lunch");
	const button = page.getByRole("button", { name: "Add charge" }).element();
	html(button).click();
	html(button).click();
	await expect.element(page.getByText(/^Added \$5\.00/)).toBeVisible();
	expect(source.writes()).toHaveLength(1);
});

test("Enter in a field adds the charge (keyboard only)", async () => {
	const { source } = await open();
	await page.getByLabelText("Amount").fill("7");
	await userEvent.keyboard("{Tab}lunch{Enter}");
	await expect.element(page.getByText(/^Added \$7\.00/)).toBeVisible();
	expect(source.writes()).toHaveLength(1);
});

test("a stale page still adds (no spend check), and a charge from this page shows on Partner's too", async () => {
	const { source } = await open({ as: "admin", scenario: "stale" });
	await addCharge("40", "shoes");
	await expect.element(page.getByText(/^Added \$40\.00/)).toBeVisible();
	const partner = await source.partnerSnapshot();
	expect(partner.ledger.entries.some((e) => e.note === "shoes")).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------
// Keyboard, focus order and targets

test("the keyboard reaches every control in reading order, and nothing hidden", async () => {
	await open();
	if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
	const stops: string[] = [];
	for (let i = 0; i < 40; i++) {
		await userEvent.tab();
		const el = document.activeElement;
		if (el === null || el === document.body) break;
		const raw =
			el instanceof HTMLInputElement || el instanceof HTMLSelectElement
				? (el.labels?.[0]?.textContent ?? el.tagName)
				: el.textContent;
		// A flag has two answers: both are named "Flag answer" so the flags count as one run of stops. The price flag's admin question
		// (Yes, update the recurring amount / No, just this time) sits between them, and so does the probably-ended one (Yes, it ended / No, it's still going).
		const label = raw === "It's fine" || raw === "Remind me in a week" ? "Flag answer" : raw;
		// A native date field has a stop for each of month, day and year: one entry for the field.
		if (stops.at(-1) !== label.trim()) stops.push(label.trim());
	}
	// Every flag has its own two answers: one run of stops here, so they are counted once.
	expect(stops.slice(0, 18)).toEqual([
		"Edit dashboard",
		"Bank",
		"Open Bank",
		"Flag answer",
		"Yes, update the recurring amount",
		"No, just this time",
		"Flag answer",
		"Yes, it ended",
		"No, it's still going",
		"Flag answer",
		"Show the numbers",
		"Envelopes this week",
		"Amount",
		"What is it?",
		"Which day?",
		"Which envelope?",
		"Add charge",
		"Help",
	]);
});

test("every control is at least 44px by 44px at a phone and a desktop width", async () => {
	for (const [w, h] of [
		[390, 844],
		[1280, 900],
	] as const) {
		await page.viewport(w, h);
		const { root } = await open();
		const small = [...root.querySelectorAll("button, input, select, summary, a[href]")]
			.map((el) => ({ el, box: el.getBoundingClientRect() }))
			.filter(({ box }) => box.width > 0 && (box.height < 44 || box.width < 44))
			.map(({ el }) => el.textContent || el.tagName);
		expect(small, `${String(w)}px`).toEqual([]);
		root.remove();
	}
});

test("nothing scrolls sideways at a phone width, even with Show the numbers open", async () => {
	await page.viewport(390, 844);
	const { root } = await open({ as: "admin", scenario: "bad" });
	await page.getByText("Show the numbers").click();
	await page.getByRole("button", { name: "Envelopes this week" }).click();
	await page.getByText("More envelopes (2)").click();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	expect(root.getBoundingClientRect().width).toBeLessThanOrEqual(390);
});

test("the needs-a-note line has no icon-only meaning and is gone when nothing needs a note", async () => {
	const source = createMockDataSource({ as: "admin" });
	const real = source.dashboardSnapshot.bind(source);
	vi.spyOn(source, "dashboardSnapshot").mockImplementation(async () => {
		const snapshot = await real();
		return {
			...snapshot,
			ledger: {
				...snapshot.ledger,
				entries: snapshot.ledger.entries.filter((e) => !/venmo/i.test(e.note)),
			},
		};
	});
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	expect(root.querySelector(".dash-needs-note")).toBeNull();
	expect(root.textContent).not.toContain("Venmo");
});

// ---------------------------------------------------------------------------------------------------------------
// The backup fund on the Savings card (MR-400)

test("Savings shows the backup fund's progress for the admin: the sentence, and a bar that says the same", async () => {
	const { root } = await open();
	const card = root.querySelector(".dash-savings");
	expect(card?.querySelector(".dash-backup-text")?.textContent).toBe(
		"Backup fund: $8,150.00 of $10,000.00 (81%). $1,850.00 to go.",
	);
	const bar = card?.querySelector("progress");
	expect(bar?.getAttribute("aria-label")).toBe("Backup fund progress");
	expect(bar?.value).toBe(81);
	expect(bar?.max).toBe(100);
});

test("a Member's Savings has no backup fund line, and nothing is in her page's words", async () => {
	const { root } = await open({ as: "member" });
	expect(root.querySelector(".dash-backup")).toBeNull();
	expect(root.textContent).not.toContain("Backup fund");
});

test("the backup fund on the card in each answer: reached, savings not connected, and nothing when no target is set", async () => {
	const home = await homeOf();
	const withBackup = (backup: NonNullable<typeof home.savings.backup>) => ({
		...home,
		savings: { ...home.savings, backup },
	});
	const base = home.savings.backup;
	if (base === undefined) throw new Error("the demo has a target");
	const reached = mount(
		<DashboardReady
			home={withBackup({
				...base,
				state: "reached",
				percent: 100,
				remainingCents: 0,
				text: "Backup fund: $10,000.00 of $10,000.00 (100%). The target is reached.",
			})}
		/>,
	);
	expect(reached.querySelector(".dash-backup-text")?.textContent).toContain("The target is reached.");
	expect(reached.querySelector("progress")?.value).toBe(100);
	unmountAll();
	const unconnected = mount(
		<DashboardReady
			home={withBackup({
				...base,
				state: "no-savings",
				percent: 0,
				text: "Backup fund: savings isn't connected yet.",
			})}
		/>,
	);
	expect(unconnected.querySelector(".dash-backup-text")?.textContent).toBe(
		"Backup fund: savings isn't connected yet.",
	);
	expect(unconnected.querySelector("progress")).toBeNull();
	unmountAll();
	// No target in the snapshot (a Member's, or none set): the card has no backup fund part at all.
	const none = mount(<DashboardReady home={await homeOf({ as: "member" })} />);
	expect(none.querySelector(".dash-backup")).toBeNull();
});
