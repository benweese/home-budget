import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { partnerCheck } from "@home-budget/core";
import { demoNow, partnerSnapshot } from "@home-budget/mocks";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { SpendPage } from "../../src/pages/spend/SpendPage.tsx";
import { mount, spokenText, visibleText } from "./render.tsx";

afterEach(async () => {
	await page.viewport(414, 800);
});

/**
 * Mounts the page on the mock source and waits until it has loaded (or shows its loading / error state). The household here
 * has no sales tax (`tax: "off"`), so the answers below are about the amounts as typed; `openTaxed` is the household that adds
 * its default place's rate (MR-182), which the sales tax tests further down use.
 */
async function open(options: MockOptions = {}) {
	return openTaxed({ tax: "off", ...options });
}

/** The envelopes load folded on a phone: press the toggle (the page's own button) and wait until the cards are shown. */
async function expandEnvelopes() {
	const toggle = page.getByRole("button", { name: "Envelopes this week" });
	await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
}

async function openTaxed(options: MockOptions = {}) {
	const source = createMockDataSource(options);
	const root = mount(<SpendPage source={source} />);
	if (options.scenario !== "loading" && options.scenario !== "error") {
		await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	}
	return { root, source };
}

async function check(amount: string, note = "shoes", extra: { day?: string; envelope?: string } = {}) {
	await page.getByLabelText("Amount").fill(amount);
	await page.getByLabelText("What is it?").fill(note);
	if (extra.day !== undefined) {
		await page.getByRole("radio", { name: "Pick a day" }).click();
		await page.getByLabelText("Which day?").fill(extra.day);
	}
	if (extra.envelope !== undefined)
		await userEvent.selectOptions(page.getByLabelText("Which envelope?"), extra.envelope);
	await page.getByRole("button", { name: "Check" }).click();
}

/** The options of the "Which envelope?" list (the Move money lists are tested on their own). */
const optionsIn = (root: HTMLElement): string[] =>
	[...(root.querySelector(".spend-form:not(.spend-move) select")?.querySelectorAll("option") ?? [])].map(
		(o) => o.text,
	);

const heading = (name: string) => page.getByRole("heading", { name });

/** What a token's colour computes to: a probe element takes it, and its computed style is read back. */
function colourOf(token: string): string {
	const probe = document.createElement("span");
	probe.style.color = `var(${token})`;
	document.body.append(probe);
	const colour = getComputedStyle(probe).color;
	probe.remove();
	return colour;
}

// ---------------------------------------------------------------------------------------------------------------
// The page in each scenario

test("home: the title, the Updated line, the form, the envelopes, the next payday and what needs a note", async () => {
	const { root } = await open();
	await expect.element(page.getByRole("heading", { level: 1, name: "Can I spend this?" })).toBeVisible();
	await expect.element(page.getByText(/^Updated /)).toBeVisible();
	expect(root.textContent).not.toContain("out of date");
	await expect.element(page.getByLabelText("Amount")).toHaveAttribute("inputmode", "decimal");
	await expect.element(page.getByLabelText("What is it?")).toBeVisible();
	await expect.element(page.getByRole("radio", { name: "Today" })).toBeChecked();
	await expect.element(page.getByLabelText("Which envelope?")).toBeVisible();
	await expect.element(page.getByText(/^Fri, Dec 4, \$3,100\.00$/)).toBeVisible();
	await expect.element(heading("Needs a note")).toBeVisible();
	// The envelopes are folded on a phone: the cards show after the toggle is pressed.
	await expandEnvelopes();
	await expect.element(page.getByText("$127.60 left")).toBeVisible();
	await expect.element(page.getByText("of $245.00")).toBeVisible();
	await expect.element(page.getByText("More envelopes (2)")).toBeVisible();
});

test("on a phone the envelopes load folded: the toggle says so, the Open line is shown, the cards are hidden, and the toggle opens and closes them", async () => {
	const { root } = await open();
	const toggle = page.getByRole("button", { name: "Envelopes this week" });
	await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
	await expect.element(toggle).toHaveAttribute("aria-controls");
	await expect.element(page.getByText(/^Open \$505\.10 held back/)).toBeVisible();
	await expect.element(page.getByText("$127.60 left")).not.toBeVisible();
	// The answer's form and numbers stay on screen above the fold.
	await expect.element(page.getByLabelText("Amount")).toBeVisible();
	await expect.element(page.getByText(/^Fri, Dec 4, \$3,100\.00$/)).toBeVisible();
	// A 44px target.
	expect(root.querySelector(".spend-env-toggle")?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await toggle.click();
	await expect.element(page.getByText("$127.60 left")).toBeVisible();
	expect(root.querySelector(".spend-env-open")).toBeNull();
	await toggle.click();
	await expect.element(page.getByText("$127.60 left")).not.toBeVisible();
	await expect.element(page.getByText(/^Open \$505\.10 held back/)).toBeVisible();
});

test("a fresh visit is folded again: the choice is not saved", async () => {
	const first = await open();
	await expandEnvelopes();
	first.root.remove();
	await open();
	await expect
		.element(page.getByRole("button", { name: "Envelopes this week" }))
		.toHaveAttribute("aria-expanded", "false");
	expect(localStorage.length + sessionStorage.length).toBe(0);
});

test("the answer stays above the fold: the envelope it is about is named in the answer, with the envelopes folded", async () => {
	await open();
	await check("30", "shoes", { envelope: "Groceries" });
	await expect
		.element(page.getByRole("button", { name: "Envelopes this week" }))
		.toHaveAttribute("aria-expanded", "false");
	await expect.element(page.getByText(/^Groceries: \$[\d,.]+ left after this\.$/)).toBeVisible();
});

test("the member's page folds the envelopes too", async () => {
	await open({ as: "member" });
	await expect
		.element(page.getByRole("button", { name: "Envelopes this week" }))
		.toHaveAttribute("aria-expanded", "false");
});

test("on a wide screen Partner's envelopes have no toggle at all", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	await expect.element(page.getByText("$127.60 left")).toBeVisible();
	expect(root.querySelector(".spend-env-toggle")).toBeNull();
});

test("the envelope dropdown lists the admin's own private envelope, by name", async () => {
	const { root } = await open({ as: "admin" });
	expect(optionsIn(root)).toContain("Gomez's train set");
});

test("headings go h1, then h2s in reading order; no level is skipped", async () => {
	const { root } = await open();
	const levels = [...root.querySelectorAll("h1, h2, h3, h4")].map((h) => `${h.tagName} ${h.textContent}`);
	expect(levels).toEqual([
		"H1 Can I spend this?",
		"H2 Next payday",
		"H2 Envelopes this week",
		"H2 Move money",
		"H2 Needs a note",
		"H2 Recently added",
	]);
});

test("the envelopes come above the spend check, in the Sheet's order: payday, envelopes, then the form", async () => {
	const { root } = await open();
	const payday = root.querySelector(".spend-payday");
	const envelopes = root.querySelector(".spend-envelopes-card");
	const form = root.querySelector("form");
	const notes = root.querySelector(".spend-notes");
	const before = (a: Element | null, b: Element | null) =>
		a !== null && b !== null && Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
	expect(before(payday, envelopes)).toBe(true);
	expect(before(envelopes, form)).toBe(true);
	expect(before(form, notes)).toBe(true);
});

async function openAtPhoneWidth(options: MockOptions = {}) {
	await page.viewport(390, 844);
	const source = createMockDataSource({ tax: "off", ...options });
	const root = mount(<SpendPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	// Whatever padding the harness's cards have (it differs by what the app shell stylesheet adds), the card row gets
	// the 327.6px it has on a real 390px phone.
	root.style.width = "327.6px";
	const row = root.querySelector(".spend-envelopes");
	if (row) root.style.width = `${String(327.6 + root.clientWidth - row.clientWidth)}px`;
	return root;
}

test("on a phone width the open envelopes stack, one full-width card per row (none squeezed three across)", async () => {
	// The cards get the width they really get on a 390px phone: the screen less the shell's side gutters and the
	// section card's padding (4vw, 15.6px, four times).
	const root = await openAtPhoneWidth();
	await expandEnvelopes();
	const list = root.querySelector(".spend-envelopes-card > div > .spend-envelopes");
	const cards = [...(list?.querySelectorAll(":scope > .spend-envelope") ?? [])];
	expect(cards).toHaveLength(3);
	const box = list?.getBoundingClientRect();
	const rects = cards.map((c) => c.getBoundingClientRect());
	// One per row: each starts below the one before ...
	expect(rects.every((r, i) => i === 0 || r.top >= (rects.at(i - 1)?.bottom ?? 0))).toBe(true);
	// ... and each is the list's whole width.
	for (const r of rects) {
		expect(Math.round(r.left)).toBe(Math.round(box?.left ?? -1));
		expect(Math.round(r.right)).toBe(Math.round(box?.right ?? -1));
	}
	expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
});

test("an envelope card is a dark inner card with its own outline inside the outlined envelopes card", async () => {
	const { root } = await open();
	const inner = getComputedStyle(root.querySelector(".spend-envelope") ?? root);
	const card = getComputedStyle(root.querySelector(".spend-envelopes-card") ?? root);
	expect(inner.backgroundColor).toBe(colourOf("--hb-color-bg"));
	expect(inner.borderTopWidth).toBe("1px");
	expect(inner.borderTopColor).toBe(colourOf("--hb-color-border"));
	expect(card.backgroundColor).toBe(colourOf("--hb-color-surface-raised"));
	expect(inner.backgroundColor).not.toBe(card.backgroundColor);
});

test("on a desktop width a slim payday strip and the Envelopes card are full width on top, then two equal columns: the form and the side column", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	const rect = (selector: string) => root.querySelector(selector)?.getBoundingClientRect();
	const payday = rect(".spend-payday");
	const envelopes = rect(".spend-envelopes-card");
	const form = rect(".spend-form:not(.spend-move)");
	const move = rect(".spend-move");
	const recent = rect(".spend-recent");
	if (!payday || !envelopes || !form || !move || !recent) throw new Error("a card is missing");
	// Payday is a strip over the envelopes, both the page's full width, with the page's own two edges.
	expect(envelopes.top).toBeGreaterThan(payday.bottom - 1);
	expect(Math.round(payday.left)).toBe(Math.round(envelopes.left));
	expect(Math.round(payday.right)).toBe(Math.round(envelopes.right));
	expect(payday.height).toBeLessThan(envelopes.height);
	// Under it: the form on the left, Move money on the right, same top, and the same two edges as the row above.
	expect(form.top).toBeGreaterThan(envelopes.bottom - 1);
	expect(Math.round(form.top)).toBe(Math.round(move.top));
	expect(form.right).toBeLessThanOrEqual(move.left);
	expect(Math.round(form.left)).toBe(Math.round(envelopes.left));
	expect(Math.round(move.right)).toBe(Math.round(envelopes.right));
	expect(Math.abs(form.width - move.width)).toBeLessThan(2);
	// Recently added is last: under both columns, as wide as the page (the top row's edges), and last in the reading order.
	expect(Math.round(recent.left)).toBe(Math.round(envelopes.left));
	expect(Math.round(recent.right)).toBe(Math.round(envelopes.right));
	expect(recent.top).toBeGreaterThan(form.bottom - 1);
	expect(recent.top).toBeGreaterThan(move.bottom - 1);
	expect(recent.top).toBeGreaterThan(
		(root.querySelector(".spend-notes")?.getBoundingClientRect().bottom ?? Infinity) - 1,
	);
	const order = [
		".spend-payday",
		".spend-envelopes-card",
		".spend-form:not(.spend-move)",
		".spend-move",
		".spend-notes",
		".spend-recent",
	]
		.map((selector) => root.querySelector(selector))
		.filter((el): el is Element => el !== null);
	expect(order).toHaveLength(6);
	for (const [i, el] of order.entries()) {
		const next = order[i + 1];
		if (next) expect(Boolean(el.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
	}
	// On a wide screen the open cards are one row.
	const cards = [
		...root.querySelectorAll(".spend-envelopes-card > div > .spend-envelopes > .spend-envelope"),
	];
	expect(new Set(cards.map((c) => Math.round(c.getBoundingClientRect().top))).size).toBe(1);
});

test("on a phone width the page is one column in reading order: payday, envelopes, form, move money, needs a note, recently added", async () => {
	const root = await openAtPhoneWidth();
	const tops = [
		".spend-payday",
		".spend-envelopes-card",
		".spend-form:not(.spend-move)",
		".spend-move",
		".spend-notes",
		".spend-recent",
	].map((selector) => root.querySelector(selector)?.getBoundingClientRect());
	for (const [i, r] of tops.entries()) {
		if (!r) throw new Error("a card is missing");
		const next = tops[i + 1];
		if (next) expect(next.top).toBeGreaterThanOrEqual(r.bottom - 1);
		expect(Math.round(r.left)).toBe(Math.round(tops[0]?.left ?? -1));
	}
});

test("an over envelope in a narrow card keeps its amount whole and inside the card", async () => {
	const root = await openAtPhoneWidth({ scenario: "over" });
	const over = root.querySelector(".spend-over");
	const amount = over?.querySelector(".hb-money");
	expect(amount && visibleText(amount)).toMatch(/^\u2212\$[\d,.]+$/);
	expect(over && visibleText(over)).toMatch(/^\u2212\$[\d,.]+ left$/);
	// The amount is never split across lines (the word "over" may wrap) ...
	const range = document.createRange();
	range.selectNodeContents(amount ?? root);
	const rects = [...range.getClientRects()].filter((r) => r.width > 1);
	// On one line the boxes (the drawn minus, the figure) sit within a pixel or two; a wrap would move one down a line.
	const tops = rects.map((r) => r.top);
	expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(5);
	// ... and nothing pokes out of its card.
	for (const card of root.querySelectorAll(".spend-envelope")) {
		expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
	}
});

test("with large text the envelope cards stay stacked instead of squeezing, and nothing scrolls sideways", async () => {
	await page.viewport(390, 844);
	document.documentElement.style.fontSize = "200%";
	try {
		const root = await openAtPhoneWidth();
		const cards = [
			...root.querySelectorAll(".spend-envelopes-card > div > .spend-envelopes > .spend-envelope"),
		];
		const rects = cards.map((c) => c.getBoundingClientRect());
		const list = root
			.querySelector(".spend-envelopes-card > div > .spend-envelopes")
			?.getBoundingClientRect();
		// Still one per row, each as wide as the list: nothing squeezes in beside another.
		expect(rects.every((r, i) => i === 0 || r.top >= (rects.at(i - 1)?.bottom ?? 0))).toBe(true);
		for (const r of rects) expect(Math.round(r.width)).toBe(Math.round(list?.width ?? -1));
		expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

test("the envelope select lists No envelope, then every open envelope she may use, from the view model", async () => {
	const { root } = await open();
	expect(optionsIn(root)).toEqual([
		"No envelope",
		"Groceries",
		"Shopping",
		"Eating out",
		"Uncle Fester's gift",
	]);
	// Gomez's private envelope is not offered to her, though its card shows as Private.
	expect(root.textContent).toContain("Private");
});

test("pick a day offers a native date input within the view model's limits", async () => {
	await open();
	await page.getByRole("radio", { name: "Pick a day" }).click();
	const input = page.getByLabelText("Which day?");
	await expect.element(input).toHaveAttribute("type", "date");
	await expect.element(input).toHaveAttribute("min", "2026-11-05");
	await expect.element(input).toHaveAttribute("max", "2027-04-02");
});

test("loading: a plain Loading… line, no form yet", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	expect(root.querySelector("[role='status']")?.textContent).toBe("Loading…");
});

test("error: words and Try again (which asks again)", async () => {
	const source = createMockDataSource({ scenario: "error" });
	const read = vi.spyOn(source, "partnerSnapshot");
	mount(<SpendPage source={source} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	expect(read).toHaveBeenCalledTimes(1);
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.poll(() => read.mock.calls.length).toBe(2);
});

test("stale: the amber banner in words, the Updated line, and every card dimmed with As of", async () => {
	const { root } = await open({ scenario: "stale" });
	await expect.element(page.getByText("Numbers may be out of date — ask Gomez.")).toBeVisible();
	await expect.element(page.getByText(/^Updated Tue, Dec 1/)).toBeVisible();
	const asOf = [...root.querySelectorAll(".spend-envelope-asof")].map((e) => e.textContent);
	expect(asOf.length).toBeGreaterThanOrEqual(5);
	expect(new Set(asOf)).toEqual(new Set(["As of Tue, Dec 1"]));
	expect(root.querySelectorAll(".spend-envelope--dimmed").length).toBe(asOf.length);
});

test("Next payday also says what checking holds today: the same figure the dashboard and the Ledger show, for the member and the admin", async () => {
	for (const as of ["member", "admin"] as const) {
		const { root } = await open({ as });
		const strip = root.querySelector(".spend-payday");
		expect(strip?.textContent).toContain("Checking today: $5,447.50");
		// Money in is green, with no sign; a balance is read without "Money in", and there are no "As of" words while fresh.
		expect(strip?.querySelector(".spend-checking .hb-money--in")?.textContent).toBe("$5,447.50");
		expect(strip?.querySelector(".spend-asof")).toBeNull();
		root.remove();
	}
});

test("below zero the balance is red with a minus and a screen reader hears 'minus'", async () => {
	const { root } = await open({ scenario: "bad" });
	const money = root.querySelector(".spend-payday .spend-checking .hb-money");
	expect(money?.className).toContain("hb-money--out");
	expect(money?.textContent.startsWith("\u2212")).toBe(true);
	expect(spokenText(money ?? root)).toContain("minus");
});

test("stale: the balance says As of, like the cards; and with no payday set up it still shows", async () => {
	const stale = await open({ scenario: "stale" });
	expect(stale.root.querySelector(".spend-payday .spend-asof")?.textContent).toBe(" (As of Tue, Dec 1)");
	stale.root.remove();
	const { root } = await open({ scenario: "empty" });
	expect(root.querySelector(".spend-payday")?.textContent).toContain("Not set up yet.");
	expect(root.querySelector(".spend-payday")?.textContent).toContain("Checking today:");
});

test("empty: no payday set up, nothing needs a note, no more envelopes", async () => {
	const { root } = await open({ scenario: "empty" });
	await expect.element(page.getByText("Not set up yet.")).toBeVisible();
	expect(root.textContent).not.toContain("Needs a note");
	expect(root.textContent).not.toContain("More envelopes");
	await expandEnvelopes();
	await expect.element(page.getByText("$127.60 left")).toBeVisible();
});

test("over: the envelope says how much over, with an icon and words", async () => {
	const { root } = await open({ scenario: "over" });
	// "left" with the minus (never "−$12.40 over", a double negative); the icon and the written "Over budget" say over.
	const card = root.querySelector(".spend-envelope--over");
	expect(card && visibleText(card)).toContain("−$12.40 left");
	expect(card && spokenText(card)).toContain("Over budget, minus $12.40 left");
	expect(card?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
});

test("the admin's own page has no Text button (nobody to text) and shows the private envelope by name", async () => {
	const { root } = await open({ as: "admin", scenario: "stale" });
	await check("40");
	await expect.element(heading("Ask Gomez")).toBeVisible();
	expect(root.querySelector("a[href^='sms:']")).toBeNull();
	expect(root.textContent).not.toContain("Copy message");
});

test("the expand control lists the open custom envelopes", async () => {
	const { root } = await open();
	const details = root.querySelector("details");
	expect(details?.open).toBe(false);
	await expandEnvelopes();
	await page.getByText("More envelopes (2)").click();
	expect(details?.open).toBe(true);
	expect(details?.querySelectorAll("li").length).toBe(2);
});

// ---------------------------------------------------------------------------------------------------------------
// Every answer

test("Yes: icon and words, the reason, and Add it with what it will write", async () => {
	const { root } = await open();
	await check("40");
	await expect.element(page.getByRole("heading", { level: 2, name: "Yes" })).toBeVisible();
	expect(root.querySelector(".hb-answer--good svg")?.getAttribute("aria-hidden")).toBe("true");
	await expect.element(page.getByText(/Lowest it gets is/)).toBeVisible();
	await expect.element(page.getByText('Add $40.00 for "shoes" on Thu, Dec 3.')).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Add it" })).toBeVisible();
	expect(root.querySelector("a[href^='sms:']")).toBeNull();
});

test("Yes with an envelope says what is left in it", async () => {
	await open();
	await check("12.50", "lunch", { envelope: "Eating out" });
	await expect.element(page.getByText(/Eating out: \$36.00 left after this/)).toBeVisible();
});

test("Ask: words, the reason, a Text link to the admin, and Add it", async () => {
	const { root } = await open();
	await check("7100", "car repair", { day: "2026-12-05" });
	await expect.element(page.getByRole("heading", { level: 2, name: "Ask Gomez" })).toBeVisible();
	await expect
		.element(page.getByText(/^You'd need \$456.60 from the mortgage pot by Sun, Dec 13/))
		.toBeVisible();
	const link = page.getByRole("link", { name: "Text Gomez" });
	expect(link.element().getAttribute("href")).toMatch(/^sms:\+?\d+\?&body=/);
	expect(root.querySelector(".hb-answer--tight svg")).not.toBeNull();
	await expect.element(page.getByRole("button", { name: "Add it" })).toBeVisible();
});

test("Ask because the numbers are stale: Add it still logs", async () => {
	await open({ scenario: "stale" });
	await check("40");
	await expect.element(heading("Ask Gomez")).toBeVisible();
	await expect.element(page.getByRole("link", { name: "Text Gomez" })).toBeVisible();
	await page.getByRole("button", { name: "Add it" }).click();
	await expect.element(page.getByText('Added $40.00 for "shoes" on Thu, Dec 3.')).toBeVisible();
});

test("No: cross and words, the reason with the next payday; Add it asks 'Already spent it? Log it anyway?'", async () => {
	const { source } = await open({ scenario: "lock" });
	await check("20");
	await expect.element(page.getByRole("heading", { level: 2, name: "No" })).toBeVisible();
	await expect.element(page.getByText(/Next payday is Fri, Dec 4/)).toBeVisible();
	await page.getByRole("button", { name: "Add it" }).click();
	await expect.element(page.getByText("Already spent it? Log it anyway?")).toBeVisible();
	await page.getByRole("button", { name: "Cancel" }).click();
	expect(source.writes()).toHaveLength(0);
	await page.getByRole("button", { name: "Add it" }).click();
	await page.getByRole("button", { name: "Log it anyway" }).click();
	await expect.element(page.getByText(/^Added \$20.00/)).toBeVisible();
	expect(source.writes()).toHaveLength(1);
});

test("Unknown: question mark and words, Ask <admin>, Text link", async () => {
	const { root } = await open({ scenario: "unknown" });
	await check("30", "gift", { day: "2027-03-20" });
	await expect.element(page.getByRole("heading", { level: 2, name: "Unknown" })).toBeVisible();
	await expect.element(page.getByText(/isn't set up that far ahead/)).toBeVisible();
	expect(root.querySelector(".hb-answer--neutral svg")).not.toBeNull();
	await expect.element(page.getByRole("link", { name: "Text Gomez" })).toBeVisible();
});

test("a pull offer: a question, one Yes per envelope, No thanks; Add it waits for the choice", async () => {
	const { root } = await open({ scenario: "over" });
	await check("30", "snacks", { envelope: "Groceries" });
	await expect.element(page.getByRole("heading", { level: 2, name: "Over the envelope" })).toBeVisible();
	await expect.element(page.getByText(/Pull \$42.40 from another envelope\?/)).toBeVisible();
	const yes = root.querySelectorAll(".spend-offers button");
	expect([...yes].map((b) => b.textContent)).toEqual([
		"Yes, take $42.40 from Shopping ($78.00 left)",
		"Yes, take $42.40 from Eating out ($48.50 left)",
		"No thanks",
	]);
	expect(root.textContent).not.toContain("Add it");
});

test("accepting a pull says what moves; Add it writes the entry and the move", async () => {
	const { source } = await open({ scenario: "over" });
	await check("30", "snacks", { envelope: "Groceries" });
	await page.getByRole("button", { name: /^Yes, take \$42.40 from Shopping/ }).click();
	await expect
		.element(page.getByText("Okay: $42.40 moves from Shopping to Groceries when you add it."))
		.toBeVisible();
	await page.getByRole("button", { name: "Add it" }).click();
	await expect.element(page.getByText(/and moved \$42.40 from Shopping/)).toBeVisible();
	expect(source.writes()).toHaveLength(1);
	expect(source.moves()).toHaveLength(1);
	await expandEnvelopes();
	await expect.element(page.getByText("$35.60 left")).toBeVisible();
});

test("No thanks to a pull is the declined result: Yes, with Add it and no move", async () => {
	const { source } = await open({ scenario: "over" });
	await check("30", "snacks", { envelope: "Groceries" });
	await page.getByRole("button", { name: "No thanks" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Yes" })).toBeVisible();
	await page.getByRole("button", { name: "Add it" }).click();
	await expect.element(page.getByText(/^Added \$30.00 for "snacks"/)).toBeVisible();
	expect(source.moves()).toHaveLength(0);
});

test("a past day is logged where it happened: the answer says which week", async () => {
	await open();
	await check("10", "lunch", { day: "2026-11-25", envelope: "Eating out" });
	await expect.element(page.getByText(/It goes in Eating out for the week of/)).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Problems, Add it, needs a note

test("the numbers changed while the pull offer was open: nothing is added, a caution banner says so, and the new answer is shown", async () => {
	const source = createMockDataSource({ scenario: "over", tax: "off" });
	const answer = partnerCheck(
		partnerSnapshot(),
		{ amountCents: 2_000, note: "snacks", date: "2026-12-03" },
		demoNow,
	);
	if (!answer.ok) throw new Error("no answer");
	source.addEntry = () =>
		Promise.resolve({
			kind: "changed",
			message: "The envelopes changed, so nothing was added.",
			check: answer,
		});
	const writes = vi.spyOn(source, "moveBetweenEnvelopes");
	const root = mount(<SpendPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	await check("30", "snacks", { envelope: "Groceries" });
	await expect.element(heading("Over the envelope")).toBeVisible();
	await page
		.getByRole("button", { name: /^Yes, take/ })
		.first()
		.click();
	await page.getByRole("button", { name: "Add it" }).click();
	await expect.poll(() => root.querySelector(".hb-banner--caution")).not.toBeNull();
	const caution = root.querySelector(".hb-banner--caution");
	expect(caution?.textContent).toContain("The envelopes changed, so nothing was added.");
	// Words and an icon, not colour alone; the new answer is on the page.
	expect(caution?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelector(".hb-answer")).not.toBeNull();
	expect(writes).not.toHaveBeenCalled();
});

test("a bad amount is said on the field, with an icon, and nothing is answered", async () => {
	const { root } = await open();
	await check("abc");
	await expect.element(page.getByText("Enter an amount in dollars and cents, like 12.50.")).toBeVisible();
	await expect.element(page.getByLabelText("Amount")).toHaveAttribute("aria-invalid", "true");
	expect(root.querySelector(".hb-answer")).toBeNull();
});

test("a day the core refuses is said in words", async () => {
	await open();
	await check("10", "lunch", { day: "2020-01-01" });
	await expect.element(page.getByText("That day is too far back to add here.")).toBeVisible();
});

test("a missing note blocks Add it, and the reason is shown next to the button", async () => {
	await open();
	await check("40", "");
	const add = page.getByRole("button", { name: "Add it" });
	await expect.element(add).toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByText("Add a short note first, so you know what it was.")).toBeVisible();
});

test("editing a field takes the old answer away", async () => {
	const { root } = await open();
	await check("40");
	await expect.element(heading("Yes")).toBeVisible();
	await page.getByLabelText("Amount").fill("41");
	expect(root.querySelector(".hb-answer")).toBeNull();
});

test("Add it: a status says what was added, the form is empty, the numbers moved, focus is on the status", async () => {
	const { root } = await open();
	await check("40");
	await page.getByRole("button", { name: "Add it" }).click();
	const status = page.getByRole("status").filter({ hasText: 'Added $40.00 for "shoes" on Thu, Dec 3.' });
	await expect.element(status).toBeVisible();
	expect(document.activeElement).toBe(status.element());
	await expect.element(page.getByLabelText("Amount")).toHaveValue("");
	await expect.element(page.getByLabelText("What is it?")).toHaveValue("");
	expect(root.querySelector(".hb-answer")).toBeNull();
});

test("Needs a note: each row has a labelled box and Save; a saved row leaves and a status says so", async () => {
	const { root } = await open();
	const rows = () => root.querySelectorAll(".spend-note-row");
	expect(rows().length).toBe(2);
	const box = page.getByLabelText(/^What was the Venmo payment for\? \(sent \$20\.00/);
	await expect.element(box).toBeVisible();
	await page.getByRole("button", { name: /^Save note for Venmo, sent/ }).click();
	await expect.element(page.getByText("Type what it was for.")).toBeVisible();
	expect(rows().length).toBe(2);
	await box.fill("swim lessons");
	await page.getByRole("button", { name: /^Save note for Venmo, sent/ }).click();
	await expect.element(page.getByText("Saved: Venmo - swim lessons")).toBeVisible();
	expect(rows().length).toBe(1);
	expect(document.activeElement?.getAttribute("role")).toBe("status");
});

test("Needs a note: saving the last row leaves the confirmation and 'That's all of them.'", async () => {
	await open();
	await expect.element(page.getByText("What were these Venmo payments for?")).toBeVisible();
	await page.getByLabelText(/^What was the Venmo payment for\? \(sent/).fill("rent share");
	await page.getByRole("button", { name: /^Save note for Venmo, sent/ }).click();
	await expect.element(page.getByText(/^Saved: Venmo - rent share/)).toBeVisible();
	await page.getByLabelText(/^What was the Venmo payment for\? \(received/).fill("rent share");
	await page.getByRole("button", { name: /^Save note for Venmo, received/ }).click();
	await expect.element(page.getByText(/^Saved: Venmo - rent share/)).toBeVisible();
	await expect.element(page.getByText("That's all of them.")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Focus, keyboard, targets, Copy message

test("after Check, focus moves to the answer's heading", async () => {
	await open();
	await check("40");
	const h = page.getByRole("heading", { level: 2, name: "Yes" });
	await expect.element(h).toBeVisible();
	expect(document.activeElement).toBe(h.element());
});

test("after choosing on a pull offer, focus returns to the answer's heading", async () => {
	await open({ scenario: "over" });
	await check("30", "snacks", { envelope: "Groceries" });
	await page.getByRole("button", { name: "No thanks" }).click();
	const h = page.getByRole("heading", { level: 2, name: "Yes" });
	await expect.element(h).toBeVisible();
	expect(document.activeElement).toBe(h.element());
});

test("keyboard only: type an amount and a note, Enter checks, Tab reaches Add it, Enter adds", async () => {
	await open();
	page.getByLabelText("Amount").element().focus();
	await userEvent.keyboard("40");
	await userEvent.tab();
	await userEvent.keyboard("shoes{Enter}");
	const h = page.getByRole("heading", { level: 2, name: "Yes" });
	await expect.element(h).toBeVisible();
	expect(document.activeElement).toBe(h.element());
	await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("Add it");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText(/^Added \$40.00/)).toBeVisible();
});

test("keyboard only: the When? choice moves with the arrow keys and Pick a day reveals the date", async () => {
	await open();
	page.getByRole("radio", { name: "Today" }).element().focus();
	await userEvent.keyboard("{ArrowRight}");
	await expect.element(page.getByRole("radio", { name: "Pick a day" })).toBeChecked();
	await expect.element(page.getByLabelText("Which day?")).toBeVisible();
});

test("every button, input and select on the page is a 44px target (answer, offers and notes showing)", async () => {
	const { root } = await open({ scenario: "over" });
	await check("30", "snacks", { envelope: "Groceries" });
	await expect.element(heading("Over the envelope")).toBeVisible();
	const small = [...root.querySelectorAll("button, input:not([type='radio']), select, summary, a[href]")]
		.map((el) => ({ el, box: el.getBoundingClientRect() }))
		.filter(({ box }) => box.width > 0 && (box.height < 44 || box.width < 44))
		.map(({ el }) => el.textContent || el.tagName);
	expect(small).toEqual([]);
});

test("Copy message shows at desktop widths, copies the message and says so", async () => {
	await page.viewport(1280, 900);
	const written = vi.fn(() => Promise.resolve());
	vi.spyOn(navigator.clipboard, "writeText").mockImplementation(written);
	await open({ scenario: "stale" });
	await check("40");
	const copy = page.getByRole("button", { name: "Copy message" });
	await expect.element(copy).toBeVisible();
	await copy.click();
	await expect.element(page.getByText("Message copied.")).toBeVisible();
	expect(written).toHaveBeenCalledWith("Numbers may be out of date — can I spend $40.00 on shoes?");
});

test("Copy message says so when copying isn't allowed", async () => {
	await page.viewport(1280, 900);
	vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
	await open({ scenario: "stale" });
	await check("40");
	await page.getByRole("button", { name: "Copy message" }).click();
	await expect.element(page.getByText(/Couldn't copy/)).toBeVisible();
});

test("on a phone width the Text link stays and Copy message is hidden", async () => {
	await page.viewport(390, 844);
	const { root } = await open({ scenario: "stale" });
	await check("40");
	await expect.element(page.getByRole("link", { name: "Text Gomez" })).toBeVisible();
	const copy = [...root.querySelectorAll("button")].find((b) => b.textContent === "Copy message");
	expect(copy).toBeDefined();
	expect(copy ? getComputedStyle(copy.parentElement?.parentElement ?? copy).display : "").toBe("none");
});

// ---------------------------------------------------------------------------------------------------------------
// Focus when a button turns into something else, and live regions that exist before their words

test("No: Add it hands focus to the 'Already spent it?' question, and Cancel hands it back to Add it", async () => {
	await open({ scenario: "lock" });
	await check("20");
	await page.getByRole("button", { name: "Add it" }).click();
	const question = page.getByText("Already spent it? Log it anyway?");
	await expect.element(question).toBeVisible();
	expect(document.activeElement).toBe(question.element().closest("p"));
	await page.getByRole("button", { name: "Cancel" }).click();
	const add = page.getByRole("button", { name: "Add it" });
	await expect.element(add).toBeVisible();
	expect(document.activeElement).toBe(add.element());
});

test("Log it anyway: focus ends on the confirmation, not on the page body", async () => {
	await open({ scenario: "lock" });
	await check("20");
	await page.getByRole("button", { name: "Add it" }).click();
	await page.getByRole("button", { name: "Log it anyway" }).click();
	const status = page.getByRole("status").filter({ hasText: /^Added \$20.00/ });
	await expect.element(status).toBeVisible();
	expect(document.activeElement).toBe(status.element());
});

test("Try again: focus moves to the status box, which says Loading…, instead of being lost", async () => {
	await open({ scenario: "error" });
	const retry = page.getByRole("button", { name: "Try again" });
	await expect.element(retry).toBeVisible();
	retry.element().focus();
	await retry.click();
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	await expect.poll(() => document.activeElement?.classList.contains("load-status")).toBe(true);
});

test("the live regions for loading, errors and problems exist before their words do", async () => {
	const { root } = await open();
	// The form's problems box is there, empty, before any problem.
	const box = root.querySelector("form [role='status']");
	expect(box).not.toBeNull();
	expect(box?.textContent).toBe("");
	await check("10", "lunch", { day: "2020-01-01" });
	await expect.element(page.getByText("That day is too far back to add here.")).toBeVisible();
	expect(root.querySelector("form [role='status']")).toBe(box);
	// The loading / error box too: it is a status region even when it holds nothing.
	expect(root.querySelector(".load-status[role='status']")).not.toBeNull();
});

test("a bad amount puts focus on the Amount field; a missing day on the date field", async () => {
	await open();
	await check("abc");
	const amount = page.getByLabelText("Amount");
	await expect.element(amount).toHaveAttribute("aria-invalid", "true");
	expect(document.activeElement).toBe(amount.element());
	await page.getByLabelText("Amount").fill("5");
	await page.getByRole("radio", { name: "Pick a day" }).click();
	await page.getByLabelText("Which day?").fill("");
	await page.getByRole("button", { name: "Check" }).click();
	const day = page.getByLabelText("Which day?");
	await expect.element(page.getByText("Pick a day.")).toBeVisible();
	expect(document.activeElement).toBe(day.element());
});

// ---------------------------------------------------------------------------------------------------------------
// The freshness / needs-a-note / Text checklist, one test per line of it

test("Updated line: never updated says so, in words, with the stale banner and 'Not updated yet' on the cards", async () => {
	const mock = createMockDataSource();
	const never: typeof mock = {
		...mock,
		partnerSnapshot: async () => ({ ...(await mock.partnerSnapshot()), freshness: { trouble: false } }),
	};
	const root = mount(<SpendPage source={never} />);
	await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	expect(root.querySelector(".spend-updated")?.textContent).toBe("Not updated yet");
	await expect.element(page.getByText("Numbers may be out of date — ask Gomez.")).toBeVisible();
	expect(new Set([...root.querySelectorAll(".spend-envelope-asof")].map((e) => e.textContent))).toEqual(
		new Set(["Not updated yet"]),
	);
});

test("Updated line: fresh numbers say when, and there is no stale banner", async () => {
	const { root } = await open();
	expect(root.querySelector(".spend-updated")?.textContent).toMatch(/^Updated today, \d{1,2}:\d{2} [AP]M$/);
	expect(root.querySelector(".hb-banner")).toBeNull();
});

test("Needs a note: a saved note keeps the payment's tags and its amount, and writes '<App> - <what>'", async () => {
	const { source } = await open();
	await page.getByLabelText(/^What was the Venmo payment for\? \(received/).fill("rent share");
	await page.getByRole("button", { name: /^Save note for Venmo, received/ }).click();
	await expect.element(page.getByText("Saved: Venmo - rent share #household")).toBeVisible();
	const saved = (await source.partnerSnapshot()).ledger.entries.find((e) => e.id === "pay-2");
	expect(saved).toMatchObject({ note: "Venmo - rent share #household", amountCents: 6_500 });
});

test("Needs a note: a save that can't reach the server says so on the box, keeps the words and the row", async () => {
	const mock = createMockDataSource();
	const root = mount(
		<SpendPage source={{ ...mock, saveNote: () => Promise.reject(new Error("offline")) }} />,
	);
	await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	const box = page.getByLabelText(/^What was the Venmo payment for\? \(sent \$20\.00/);
	await box.fill("swim lessons");
	await page.getByRole("button", { name: /^Save note for Venmo, sent/ }).click();
	await expect
		.element(page.getByText("Couldn't reach the server, so the note wasn't saved. Try again."))
		.toBeVisible();
	await expect.element(box).toHaveAttribute("aria-invalid", "true");
	await expect.element(box).toHaveValue("swim lessons");
	expect(root.querySelectorAll(".spend-note-row")).toHaveLength(2);
});

test("Needs a note: only Venmo is a payment app (no Zelle), and a member's page has the boxes", async () => {
	const { root } = await open();
	expect(root.querySelector(".spend-notes")?.textContent).toContain("Venmo");
	expect(root.textContent).not.toContain("Zelle");
});

test("Text link: the prefilled message is on the link, the app sends nothing, and Gomez has none to himself", async () => {
	const { root } = await open({ scenario: "stale" });
	await check("40");
	const href = page.getByRole("link", { name: "Text Gomez" }).element().getAttribute("href") ?? "";
	expect(href).toMatch(/^sms:\+?\d{7,15}\?&body=/);
	expect(decodeURIComponent(href.split("&body=")[1] ?? "")).toBe(
		"Numbers may be out of date — can I spend $40.00 on shoes?",
	);
	expect(root.querySelector("form[action]")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Sales tax (MR-182): the household's rate is added to the price unless the box says "No sales tax on this"

const taxBox = () => page.getByRole("checkbox", { name: "No sales tax on this (for example groceries)" });

/** The answer's price lines as the eye reads them: each name with its figure. */
const priceLines = (root: HTMLElement): string[] =>
	[...(root.querySelector(".spend-price")?.querySelectorAll(":scope > div") ?? [])].map((row) =>
		visibleText(row),
	);

test("tax on: the box is there, unticked and described; the answer shows price, sales tax and total, and the verdict is about the total", async () => {
	const { root } = await openTaxed();
	await expect.element(taxBox()).not.toBeChecked();
	await expect
		.element(taxBox())
		.toHaveAccessibleDescription(
			"Tick this for things with no sales tax, for example groceries. Otherwise 7.25% sales tax is added to the amount.",
		);
	await check("40");
	await expect.element(heading("Yes")).toBeVisible();
	expect(priceLines(root)).toEqual(["Price$40.00", "Sales tax (Lincoln, NE 7.25%)$2.90", "Total$42.90"]);
	// The figures are Money, drawn plain, and the page says the total again where Add it will write it.
	expect(root.querySelectorAll(".spend-price .hb-money--plain")).toHaveLength(3);
	await expect
		.element(page.getByText('Add $42.90 ($40.00 plus $2.90 sales tax) for "shoes" on Thu, Dec 3.'))
		.toBeVisible();
});

const placeList = () => page.getByRole("combobox", { name: "Where are you buying this?" });

test("the place list: labelled, native, 44px, starting on the household's default place with every place and its rate", async () => {
	const { root } = await openTaxed();
	const list = placeList().element();
	expect(list.tagName).toBe("SELECT");
	expect(list.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect.element(placeList()).toHaveValue("lincoln-ne");
	expect([...list.querySelectorAll("option")].map((o) => o.text)).toEqual([
		"Lincoln, NE (7.25%)",
		"Omaha, NE (7%)",
		"Sioux Falls, SD (6.2%)",
		"Council Bluffs, IA (7%)",
	]);
	// It sits with the tax box, after "Which envelope?", and is reached by keyboard in that order.
	page.getByLabelText("Which envelope?").element().focus();
	await userEvent.tab();
	expect(document.activeElement).toBe(list);
	await userEvent.tab();
	expect(document.activeElement).toBe(taxBox().element());
	// The list is in the check form, right after "Which envelope?" and before the box.
	const form = root.querySelector(".spend-form:not(.spend-move)");
	const order = [...(form?.querySelectorAll("select, input[type='checkbox']") ?? [])];
	expect(order.slice(-3)).toEqual([
		page.getByLabelText("Which envelope?").element(),
		list,
		taxBox().element(),
	]);
});

test("the place list starts on the household's own default place, whichever it is", async () => {
	await openTaxed({ place: "council-bluffs-ia" });
	await expect.element(placeList()).toHaveValue("council-bluffs-ia");
	await check("40");
	await expect.element(heading("Yes")).toBeVisible();
	await expect.element(page.getByText("Sales tax (Council Bluffs, IA 7%)")).toBeVisible();
});

describe.each([
	// place id, label, rate text, price $40.00 -> tax, total, groceries taxed
	["lincoln-ne", "Lincoln, NE", "7.25%", "$2.90", "$42.90", false],
	["omaha-ne", "Omaha, NE", "7%", "$2.80", "$42.80", false],
	["sioux-falls-sd", "Sioux Falls, SD", "6.2%", "$2.48", "$42.48", true],
	["council-bluffs-ia", "Council Bluffs, IA", "7%", "$2.80", "$42.80", false],
] as const)("buying in %s", (id, label, rate, tax, total, groceriesTaxed) => {
	test("the answer works the tax at that place and names it next to Sales tax", async () => {
		const { root, source } = await openTaxed();
		await userEvent.selectOptions(placeList(), id);
		await check("40");
		await expect.element(heading("Yes")).toBeVisible();
		expect(priceLines(root)).toEqual(["Price$40.00", `Sales tax (${label} ${rate})${tax}`, `Total${total}`]);
		await page.getByRole("button", { name: "Add it" }).click();
		await expect
			.element(page.getByText(`Added ${total} ($40.00 plus ${tax} sales tax) for "shoes" on Thu, Dec 3.`))
			.toBeVisible();
		expect(source.writes().map((w) => w.plan.entry.amountCents)).toEqual([
			-Number(total.replace(/[$.]/g, "")),
		]);
		// The list is back on the household's place for the next purchase.
		await expect.element(placeList()).toHaveValue("lincoln-ne");
	});

	test("the box says what the state does with groceries, and is never ticked for you", async () => {
		await openTaxed();
		await userEvent.selectOptions(placeList(), id);
		const box = page.getByRole("checkbox", {
			name: groceriesTaxed ? "No sales tax on this" : "No sales tax on this (for example groceries)",
			exact: true,
		});
		await expect.element(box).not.toBeChecked();
		await expect
			.element(box)
			.toHaveAccessibleDescription(
				groceriesTaxed
					? `South Dakota taxes groceries, so tick this only for things that really are tax free. Otherwise ${rate} sales tax is added to the amount.`
					: `Tick this for things with no sales tax, for example groceries. Otherwise ${rate} sales tax is added to the amount.`,
			);
	});

	test("no sales tax on this here: the tax is None, the place is still said by the list", async () => {
		const { root } = await openTaxed();
		await userEvent.selectOptions(placeList(), id);
		root.querySelector<HTMLInputElement>("input[type='checkbox']")?.click();
		await check("40");
		expect(priceLines(root)).toEqual(["Price$40.00", "Sales taxNone", "Total$40.00"]);
		await expect.element(placeList()).toHaveValue(id);
	});
});

test("changing the place takes the old answer away, like any other field", async () => {
	const { root } = await openTaxed();
	await check("40");
	await expect.element(heading("Yes")).toBeVisible();
	await userEvent.selectOptions(placeList(), "omaha-ne");
	expect(root.querySelector(".hb-answer")).toBeNull();
});

test("changing the place keeps a ticked box ticked (the person said it, the app does not take it back)", async () => {
	await openTaxed();
	await taxBox().click();
	await userEvent.selectOptions(placeList(), "sioux-falls-sd");
	await expect
		.element(page.getByRole("checkbox", { name: "No sales tax on this", exact: true }))
		.toBeChecked();
});

test("tax on: the price lines come first in the answer, before the reason", async () => {
	const { root } = await openTaxed();
	await check("40");
	const body = root.querySelector(".hb-answer-body");
	expect(body?.firstElementChild?.classList.contains("spend-price")).toBe(true);
	await expect
		.element(
			page
				.getByRole("group", { name: "Price with sales tax" })
				.or(page.getByLabelText("Price with sales tax")),
		)
		.toBeVisible();
});

test("tax off: ticking the box shows no tax, says so, and the total is the price", async () => {
	const { root, source } = await openTaxed();
	await taxBox().click();
	await expect.element(taxBox()).toBeChecked();
	await check("40");
	expect(priceLines(root)).toEqual(["Price$40.00", "Sales taxNone", "Total$40.00"]);
	await expect.element(page.getByText('Add $40.00 (no sales tax) for "shoes" on Thu, Dec 3.')).toBeVisible();
	await page.getByRole("button", { name: "Add it" }).click();
	await expect
		.element(page.getByText('Added $40.00 (no sales tax) for "shoes" on Thu, Dec 3.'))
		.toBeVisible();
	expect(source.writes().map((w) => w.plan.entry.amountCents)).toEqual([-4_000]);
	// The form is empty again, and so is the box: the next purchase pays the tax unless it says otherwise.
	await expect.element(taxBox()).not.toBeChecked();
});

test("tax on: Add it writes the total", async () => {
	const { source } = await openTaxed();
	await check("40");
	await page.getByRole("button", { name: "Add it" }).click();
	await expect
		.element(page.getByText('Added $42.90 ($40.00 plus $2.90 sales tax) for "shoes" on Thu, Dec 3.'))
		.toBeVisible();
	expect(source.writes().map((w) => w.plan.entry.amountCents)).toEqual([-4_290]);
});

test("changing the box takes the old answer away, like any other field", async () => {
	const { root } = await openTaxed();
	await check("40");
	await expect.element(heading("Yes")).toBeVisible();
	await taxBox().click();
	expect(root.querySelector(".hb-answer")).toBeNull();
});

test("a household with no sales tax: no place list, no box, no price lines, no words about tax", async () => {
	const { root } = await open();
	await expect.element(page.getByLabelText("Amount")).toBeVisible();
	expect(root.textContent).not.toContain("Where are you buying this?");
	expect(root.querySelector("input[type='checkbox']")).toBeNull();
	await check("40");
	await expect.element(heading("Yes")).toBeVisible();
	expect(root.querySelector(".spend-price")).toBeNull();
	await expect.element(page.getByText('Add $40.00 for "shoes" on Thu, Dec 3.')).toBeVisible();
	expect(root.textContent).not.toMatch(/sales tax/i);
});

test("empty: before anything is checked there is no answer and no price lines, only the box", async () => {
	const { root } = await openTaxed();
	expect(root.querySelector(".hb-answer")).toBeNull();
	expect(root.querySelector(".spend-price")).toBeNull();
	await expect.element(taxBox()).toBeVisible();
});

test("error: an amount that can't be read says so on the field and shows no price lines", async () => {
	const { root } = await openTaxed();
	await check("abc");
	await expect.element(page.getByText("Enter an amount in dollars and cents, like 12.50.")).toBeVisible();
	expect(root.querySelector(".spend-price")).toBeNull();
});

test("the box is one native checkbox, a 44px target, reachable by keyboard and toggled with Space", async () => {
	const { root } = await openTaxed();
	const box = taxBox().element();
	expect(box.tagName).toBe("INPUT");
	const rect = box.getBoundingClientRect();
	expect(rect.height).toBeGreaterThanOrEqual(44);
	page.getByLabelText("Which envelope?").element().focus();
	await userEvent.tab();
	expect(document.activeElement).toBe(placeList().element());
	await userEvent.tab();
	expect(document.activeElement).toBe(box);
	await userEvent.keyboard(" ");
	await expect.element(taxBox()).toBeChecked();
	expect(root.querySelectorAll("input[type='checkbox']")).toHaveLength(1);
});

test("the place list and the box wrap and stay whole at 320px with large text", async () => {
	await page.viewport(320, 700);
	document.documentElement.style.fontSize = "200%";
	try {
		const { root } = await openTaxed();
		await userEvent.selectOptions(placeList(), "sioux-falls-sd");
		await expect.element(placeList()).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		const list = placeList().element();
		expect(list.getBoundingClientRect().right).toBeLessThanOrEqual(document.documentElement.clientWidth);
		expect(root.textContent).toContain("South Dakota taxes groceries");
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

test("with large text the price lines wrap instead of scrolling sideways, and every figure stays whole", async () => {
	await page.viewport(320, 700);
	document.documentElement.style.fontSize = "200%";
	try {
		const { root } = await openTaxed();
		await check("1234.56");
		await expect.element(heading("Yes")).toBeVisible();
		const lines = root.querySelector(".spend-price");
		expect(lines).not.toBeNull();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		for (const row of lines?.querySelectorAll(":scope > div") ?? []) {
			expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
		}
	} finally {
		document.documentElement.style.fontSize = "";
	}
});
