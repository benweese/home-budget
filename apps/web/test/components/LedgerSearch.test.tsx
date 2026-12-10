import { afterEach, expect, test, vi } from "vitest";
import { render } from "preact";
import { page, userEvent } from "vitest/browser";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import {
	SEARCH_BASE,
	SEARCH_DAYS,
	SEARCH_NO_ACTIONS,
	SEARCH_READY,
	searchStates,
} from "../../src/gallery-search.tsx";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { LedgerSearchPage } from "../../src/pages/ledger/search/LedgerSearchPage.tsx";
import {
	LedgerSearchView,
	type SearchActions,
	type SearchUi,
} from "../../src/pages/ledger/search/LedgerSearchView.tsx";
import { SEARCH_WORDS as W } from "../../src/pages/ledger/search/search-words.ts";
import { mount } from "./render.tsx";

// The Ledger's Search page (MR-196 to MR-199): each state of the pure view (made-up matches), then the whole page on the mock source.

afterEach(async () => {
	await page.viewport(414, 800);
});

/** The results heading ("12 matches, ..." or "No matches"): the form has an h2 of its own. */
const resultsHeading = () => page.getByRole("heading", { level: 2, name: /^(\d+ match|No matches)/ });

/** The heading levels in the page, in reading order. */
const outline = (): number[] =>
	[...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((h) => Number(h.tagName.slice(1)));

/** No heading skips a level going down (h1 then h3), and the first is an h1. */
const expectNoSkip = (levels: readonly number[]): void => {
	expect(levels.at(0)).toBe(1);
	levels.forEach((level, i) => {
		expect(level, `heading ${String(i)} of ${levels.join(",")}`).toBeLessThanOrEqual(
			(levels[i - 1] ?? 0) + 1,
		);
	});
};

function show(ui: SearchUi, actions: Partial<SearchActions> = {}): HTMLElement {
	return mount(<LedgerSearchView ui={ui} actions={{ ...SEARCH_NO_ACTIONS, ...actions }} />);
}

const adminPage = () =>
	mount(<LedgerSearchPage source={createMockDataSource({ now: demoNow, as: "admin" })} />);

test("the Find box is labelled, the filters fold is closed, and nothing is searched yet", async () => {
	const root = show(SEARCH_BASE);
	await expect.element(page.getByRole("search", { name: W.form })).toBeVisible();
	await expect.element(page.getByRole("textbox", { name: W.find })).toBeVisible();
	expect(root.querySelector("details")?.open).toBe(false);
	await expect.element(page.getByText(W.idle)).toBeVisible();
	expect(resultsHeading().elements().length).toBe(0);
	// The form has its own heading, so the page reads h1, h2 (this), then the results' h2.
	await expect.element(page.getByRole("heading", { level: 2, name: W.form })).toBeInTheDocument();
	// No Clear button while the form is empty.
	expect(page.getByRole("button", { name: W.clear }).elements().length).toBe(0);
});

test("More filters holds every field, each with a visible label, the tag with its hint", async () => {
	const root = show({ ...SEARCH_BASE, moreOpen: true });
	for (const label of [W.from, W.to, W.min, W.max, W.envelope, W.owner, W.status, W.tag]) {
		await expect.element(page.getByLabelText(label, { exact: true })).toBeVisible();
	}
	await expect.element(page.getByRole("group", { name: W.moneyLegend })).toBeVisible();
	expect(
		page
			.getByRole("radio")
			.elements()
			.map((r) => r.getAttribute("value")),
	).toEqual(["any", "out", "in"]);
	await expect.element(page.getByRole("checkbox", { name: W.recurring })).not.toBeChecked();
	await expect.element(page.getByLabelText(W.tag, { exact: true })).toHaveAccessibleDescription(W.tagHint);
	// The envelope select lists the choices core gave it, funds and closed ones too.
	const envelopes = [...(root.querySelectorAll("select")[0]?.options ?? [])].map((o) => o.textContent);
	expect(envelopes).toEqual(["Any envelope", "No envelope", "Groceries", "Gifts", "Beach trip (closed)"]);
});

test("the matches: a heading with the count and the totals, the days, each line's amount with its words", async () => {
	const root = show(SEARCH_READY);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "6 matches, $334.43 out, $3,115.00 in" }))
		.toBeVisible();
	expect(
		page
			.getByRole("heading", { level: 3 })
			.elements()
			.map((h) => h.textContent),
	).toEqual(["Thu, Dec 3, 2026", "Wed, Dec 2, 2026", "Thu, Nov 20, 2025"]);
	expect(root.querySelectorAll(".ls-line").length).toBe(6);
	const cake = root.querySelector("[data-entry-id='s-1']");
	expect(cake?.textContent).toContain("Cake for the bake sale #bfund");
	expect(cake?.textContent).toContain("Money out");
	expect(cake?.textContent).toContain("$42.18");
	expect(cake?.textContent).toContain("Charged");
	expect(cake?.textContent).toContain("Gifts");
	expect(cake?.textContent).toContain("Pugsley");
	// Money out wears a minus and red, money in has no sign and green: two colours, and the words.
	const out = cake?.querySelector(".hb-money");
	const income = root.querySelector("[data-entry-id='s-3'] .hb-money");
	expect(out?.textContent).toContain("−");
	expect(income?.textContent).not.toContain("−");
	expect(income?.textContent).toContain("Money in");
	expect(getComputedStyle(out as Element).color).not.toBe(getComputedStyle(income as Element).color);
	// A private line says so to a screen reader, a recurring one in words.
	expect(root.querySelector("[data-entry-id='s-2']")?.textContent).toContain(
		"Private transaction (the description is private)",
	);
	expect(root.querySelector("[data-entry-id='s-4']")?.textContent).toContain("Pending · Recurring");
	// Owners have an avatar and a name; a household line has none.
	expect(root.querySelectorAll(".ls-owner .hb-avatar").length).toBe(3);
	expect(root.querySelector("[data-entry-id='s-3'] .ls-owner")).toBeNull();
	expect(SEARCH_DAYS.flatMap((d) => d.lines)).toHaveLength(6);
});

test("searching: the state says so and the Search button is busy", async () => {
	show({ ...SEARCH_BASE, state: { kind: "loading" }, form: { ...SEARCH_BASE.form, text: "paper" } });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: W.searching }))
		.toHaveAttribute("aria-disabled", "true");
	expect(resultsHeading().elements().length).toBe(0);
});

test("a search that failed says so, with Try again", async () => {
	const retry = vi.fn();
	show({ ...SEARCH_BASE, state: { kind: "error", message: "Can't reach the server right now." } }, { retry });
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: W.tryAgain }));
	expect(retry).toHaveBeenCalledOnce();
});

test("no match: the heading says so, a sentence, and a Clear button that gets the lines back", async () => {
	const clear = vi.fn();
	const states = searchStates();
	const noMatch = states.find(([title]) => title === "Search: no match");
	if (noMatch === undefined) throw new Error("no state");
	const root = mount(<div>{noMatch[1]}</div>);
	await expect.element(page.getByRole("heading", { level: 2, name: "No matches" })).toBeVisible();
	await expect.element(page.getByText(W.noMatch)).toBeVisible();
	expect(root.querySelector(".ls-day")).toBeNull();
	root.remove();
	show(
		{
			...SEARCH_READY,
			days: [],
			found: {
				...(SEARCH_READY.found ?? never()),
				count: 0,
				countParts: ["No matches"],
				countText: "No matches",
			},
			shown: 0,
		},
		{ clear },
	);
	await userEvent.click(page.getByRole("button", { name: W.clearSearch }));
	expect(clear).toHaveBeenCalledOnce();
});

function never(): never {
	throw new Error("no matches in the state");
}

test("a Ledger with nothing in it: its own words, and no Clear button", async () => {
	show({
		...SEARCH_READY,
		form: SEARCH_BASE.form,
		days: [],
		found: {
			...(SEARCH_READY.found ?? never()),
			count: 0,
			countParts: ["No matches"],
			countText: "No matches",
		},
		shown: 0,
		narrowed: false,
	});
	await expect.element(page.getByText(W.emptyTitle)).toBeVisible();
	expect(page.getByRole("button", { name: /Clear/ }).elements().length).toBe(0);
});

test("more matches: how many are shown, a Show more button, and a failed one says so", async () => {
	const more = vi.fn();
	const states = searchStates();
	expect(states.map(([t]) => t)).toContain("Search: more matches to show");
	show({ ...SEARCH_READY, hasMore: true, moreError: W.moreFailed }, { more });
	await expect.element(page.getByText("Showing 6 of 6.")).toBeVisible();
	await expect.element(page.getByText(W.moreFailed)).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: W.more }));
	expect(more).toHaveBeenCalledOnce();
});

test("mistakes: one is on its field; two are in the summary, each a link to its field", async () => {
	const one = show({
		...SEARCH_BASE,
		moreOpen: true,
		errors: { min: "Enter an amount in dollars and cents, like 12.50." },
	});
	await expect
		.element(page.getByLabelText(W.min, { exact: true }))
		.toHaveAccessibleDescription(/Enter an amount in dollars and cents/);
	await expect.element(page.getByLabelText(W.min, { exact: true })).toHaveAttribute("aria-invalid", "true");
	expect(one.querySelector(".hb-error-summary")).toBeNull();
	one.remove();
	const two = show({
		...SEARCH_BASE,
		moreOpen: true,
		errors: {
			to: "The last day can't be before the first day.",
			max: "The largest amount can't be less than the smallest.",
		},
	});
	const links = [...two.querySelectorAll(".hb-error-summary a")].map((a) => a.textContent);
	expect(links).toEqual([
		"The last day can't be before the first day.",
		"The largest amount can't be less than the smallest.",
	]);
	await userEvent.click(page.getByRole("link", { name: /The largest amount/ }));
	expect(document.activeElement).toBe(page.getByLabelText(W.max, { exact: true }).element());
});

test("typing, choosing and pressing Search send the fields and the press", async () => {
	const setField = vi.fn();
	const search = vi.fn();
	const setMoreOpen = vi.fn();
	show({ ...SEARCH_BASE, form: { ...SEARCH_BASE.form, text: "x" } }, { setField, search, setMoreOpen });
	await userEvent.fill(page.getByRole("textbox", { name: W.find }), "gloom");
	expect(setField).toHaveBeenLastCalledWith("text", "gloom");
	await userEvent.click(page.getByText(W.moreFilters));
	expect(setMoreOpen).toHaveBeenLastCalledWith(true);
	await userEvent.fill(page.getByLabelText(W.min, { exact: true }), "12.50");
	expect(setField).toHaveBeenLastCalledWith("min", "12.50");
	await userEvent.click(page.getByRole("radio", { name: "Money out" }));
	expect(setField).toHaveBeenLastCalledWith("direction", "out");
	await userEvent.selectOptions(page.getByLabelText(W.envelope, { exact: true }), "none");
	expect(setField).toHaveBeenLastCalledWith("envelope", "none");
	await userEvent.selectOptions(page.getByLabelText(W.owner, { exact: true }), "household");
	expect(setField).toHaveBeenLastCalledWith("owner", "household");
	await userEvent.selectOptions(page.getByLabelText(W.status, { exact: true }), "pending");
	expect(setField).toHaveBeenLastCalledWith("status", "pending");
	await userEvent.click(page.getByRole("checkbox", { name: W.recurring }));
	expect(setField).toHaveBeenLastCalledWith("recurring", true);
	// Enter in the Find box presses Search.
	await userEvent.click(page.getByRole("textbox", { name: W.find }));
	await userEvent.keyboard("{Enter}");
	expect(search).toHaveBeenCalledOnce();
	// Clear shows once something is typed.
	await expect.element(page.getByRole("button", { name: W.clear })).toBeVisible();
});

test("the amount fields say what to type: dollars with a point, no minus sign", async () => {
	show({ ...SEARCH_BASE, moreOpen: true });
	for (const label of [W.min, W.max]) {
		await expect
			.element(page.getByLabelText(label, { exact: true }))
			.toHaveAccessibleDescription(W.amountHint);
	}
	expect(W.amountHint).toMatch(/dollars/);
	expect(W.amountHint).toMatch(/12\.50/);
	expect(W.amountHint).toMatch(/minus/);
});

test("the count and the Couldn't load more message live in status boxes that are always in the page", () => {
	// No more to load: both boxes are there, and empty.
	const root = show(SEARCH_READY);
	const empty = [...root.querySelectorAll<HTMLElement>("[role='status']")].filter(
		(el) => el.classList.contains("ls-showing") || el.classList.contains("ls-more-status"),
	);
	expect(empty.map((el) => el.className)).toEqual(["ls-showing", "ls-more-status hb-error"]);
	expect(empty.map((el) => el.textContent)).toEqual(["", ""]);
	root.remove();
	// More to load, one failed: the same two boxes hold the words.
	const more = show({ ...SEARCH_READY, hasMore: true, moreError: W.moreFailed });
	const boxes = [...more.querySelectorAll<HTMLElement>(".ls-showing, .ls-more-status")];
	expect(boxes.map((el) => el.getAttribute("role"))).toEqual(["status", "status"]);
	expect(boxes.map((el) => el.textContent)).toEqual(["Showing 6 of 6.", W.moreFailed]);
});

test("the Couldn't load more box is the same element before and after the message, so it is announced", () => {
	const root = show({ ...SEARCH_READY, hasMore: true });
	const box = root.querySelector(".ls-more-status");
	expect(box?.textContent).toBe("");
	// The page draws again with the failure (the same container, as a signal change does): the box is kept, and now says it.
	render(
		<LedgerSearchView
			ui={{ ...SEARCH_READY, hasMore: true, moreError: W.moreFailed }}
			actions={SEARCH_NO_ACTIONS}
		/>,
		root,
	);
	expect(root.querySelector(".ls-more-status")).toBe(box);
	expect(box?.textContent).toBe(W.moreFailed);
	expect(box?.getAttribute("role")).toBe("status");
	// And the count box likewise, when the pages run out and "Showing" goes quiet.
	const showing = root.querySelector(".ls-showing");
	render(<LedgerSearchView ui={{ ...SEARCH_READY, hasMore: false }} actions={SEARCH_NO_ACTIONS} />, root);
	expect(root.querySelector(".ls-showing")).toBe(showing);
	expect(showing?.textContent).toBe("");
});

test("headings: the form has an h2 of its own, so the levels run h1, h2, h3 and never skip", async () => {
	adminPage();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByRole("textbox", { name: W.find })).toBeVisible();
	expectNoSkip(outline());
	expect(outline()).toEqual([1, 2]);
	// Two mistakes: the summary is an h3 under the form's h2.
	await userEvent.click(page.getByText(W.moreFilters));
	await userEvent.fill(page.getByLabelText(W.from, { exact: true }), "2026-12-01");
	await userEvent.fill(page.getByLabelText(W.to, { exact: true }), "2026-11-01");
	await userEvent.fill(page.getByLabelText(W.min, { exact: true }), "x");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	await expect.element(page.getByRole("heading", { level: 3, name: "There is a problem" })).toBeVisible();
	expect(outline()).toEqual([1, 2, 3]);
	expectNoSkip(outline());
});

test("headings: the matches add an h2 for the results and an h3 for each day", () => {
	const root = mount(
		<div>
			<h1>{W.title}</h1>
			<LedgerSearchView ui={SEARCH_READY} actions={SEARCH_NO_ACTIONS} />
		</div>,
	);
	expectNoSkip(outline());
	expect(outline()).toEqual([1, 2, 2, 3, 3, 3]);
	root.remove();
});

test("a day is a plain block with an h3, not a landmark: the results are the only region", () => {
	const root = show(SEARCH_READY);
	expect(root.querySelectorAll("section").length).toBe(1);
	expect(root.querySelectorAll(".ls-day").length).toBe(3);
	for (const day of root.querySelectorAll(".ls-day")) expect(day.tagName).toBe("DIV");
	expect(page.getByRole("region").elements().length).toBe(1);
});

test("a match reads in order, with a pause between the name, amount, status, envelope and owner", () => {
	const root = show(SEARCH_READY);
	const cake = root.querySelector<HTMLElement>("[data-entry-id='s-1']");
	const read = (cake?.textContent ?? "").replace(/\s+/g, " ");
	expect(read).toMatch(/^Cake for the bake sale #bfund, .*\$42\.18, Charged, Gifts, .*Pugsley$/);
	// The pauses are for a screen reader only.
	const pauses = [...(cake?.querySelectorAll(".visually-hidden") ?? [])].filter(
		(el) => el.textContent === ", ",
	);
	expect(pauses.length).toBe(4);
	// A recurring one keeps its words together, and a household line (no owner) ends after the envelope.
	const recurring = (root.querySelector("[data-entry-id='s-4']")?.textContent ?? "").replace(/\s+/g, " ");
	expect(recurring).toMatch(/Pending · Recurring, /);
	const household = (root.querySelector("[data-entry-id='s-3']")?.textContent ?? "").replace(/\s+/g, " ");
	expect(household).not.toMatch(/, $/);
});

// ---------------------------------------------------------------------------------------------------------------
// The whole page, on the mock source

test("the page: type, press Search, read the matches; focus lands on the results heading", async () => {
	adminPage();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await userEvent.fill(page.getByRole("textbox", { name: W.find }), "gloom coffee");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	const heading = resultsHeading();
	await expect.element(heading).toBeVisible();
	expect(heading.element().textContent).toBe("24 matches, $719.40 out, $0.00 in");
	expect(document.activeElement).toBe(heading.element());
});

test("the page: More filters narrows by owner, money, status and amount, and Clear gives the lines back", async () => {
	adminPage();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await userEvent.click(page.getByText(W.moreFilters));
	await userEvent.selectOptions(page.getByLabelText(W.owner, { exact: true }), "morticia");
	await userEvent.click(page.getByRole("radio", { name: "Money out" }));
	await userEvent.selectOptions(page.getByLabelText(W.status, { exact: true }), "posted");
	await userEvent.fill(page.getByLabelText(W.min, { exact: true }), "40");
	await userEvent.fill(page.getByLabelText(W.max, { exact: true }), "100");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	const heading = resultsHeading();
	await expect.poll(() => heading.element().textContent).toMatch(/^\d+ matches?, \$[\d,.]+ out, \$0\.00 in$/);
	const lines = [...document.querySelectorAll<HTMLElement>(".ls-line")];
	expect(lines.length).toBeGreaterThan(0);
	for (const line of lines) {
		expect(line.textContent).toContain("Morticia");
		expect(line.textContent).toContain("Posted");
		expect(line.textContent).toContain("Money out");
	}
	await userEvent.click(page.getByRole("button", { name: W.clear }));
	await expect.poll(() => resultsHeading().element().textContent).toMatch(/^155 matches/);
	expect(document.activeElement).toBe(page.getByRole("textbox", { name: W.find }).element());
	expect((page.getByLabelText(W.min, { exact: true }).element() as HTMLInputElement).value).toBe("");
});

test("the page: no match offers Clear the search, which puts the lines back and focus on the Find box", async () => {
	adminPage();
	await userEvent.fill(page.getByRole("textbox", { name: W.find }), "zebra");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByRole("heading", { level: 2, name: "No matches" })).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: W.clearSearch }));
	await expect.poll(() => resultsHeading().element().textContent).toMatch(/^155 matches/);
	expect(document.activeElement).toBe(page.getByRole("textbox", { name: W.find }).element());
});

test("the page: a mistake opens More filters and puts focus on the field", async () => {
	adminPage();
	await userEvent.click(page.getByText(W.moreFilters));
	await userEvent.fill(page.getByLabelText(W.min, { exact: true }), "twelve");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	const field = page.getByLabelText(W.min, { exact: true });
	await expect.element(field).toHaveAttribute("aria-invalid", "true");
	expect(document.activeElement).toBe(field.element());
});

test("the page: Show more reads the next fifty and the last one sends focus to the heading", async () => {
	adminPage();
	await userEvent.click(page.getByRole("button", { name: W.search }));
	await expect.element(page.getByText("Showing 50 of 155.")).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: W.more }));
	await expect.element(page.getByText("Showing 100 of 155.")).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: W.more }));
	await expect.element(page.getByText("Showing 150 of 155.")).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: W.more }));
	await expect.element(page.getByRole("button", { name: W.more })).not.toBeInTheDocument();
	expect(document.querySelectorAll(".ls-line").length).toBe(155);
	expect(document.activeElement).toBe(resultsHeading().element());
});

test("the page: a member searches, and never reads the words of another person's Private line", async () => {
	mount(<LedgerSearchPage source={createMockDataSource({ now: demoNow, as: "member" })} />);
	await userEvent.fill(page.getByRole("textbox", { name: W.find }), "birthday present");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	await expect.poll(() => resultsHeading().element().textContent).toMatch(/^1 match,/);
	expect(document.body.textContent).toContain("Birthday present for Gomez");
	document.body.replaceChildren();
	adminPage();
	await userEvent.fill(page.getByRole("textbox", { name: W.find }), "birthday present");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	await expect.element(page.getByRole("heading", { level: 2, name: "No matches" })).toBeVisible();
	expect(document.body.textContent).not.toContain("Birthday present");
});

test("the page: when the ledger can't be read it says so, with Try again", async () => {
	mount(<LedgerSearchPage source={createMockDataSource({ now: demoNow, as: "admin", scenario: "error" })} />);
	await expect.element(page.getByText(W.loadingTitle)).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.tryAgain })).toBeVisible();
	expect(page.getByRole("search").elements().length).toBe(0);
});

test("the Ledger has a Search link to the page, for both people", async () => {
	for (const as of ["admin", "member"] as const) {
		const root = mount(<LedgerPage source={createMockDataSource({ now: demoNow, as })} />);
		const link = page.getByRole("link", { name: W.link, exact: true });
		await expect.element(link).toBeVisible();
		expect(link.element().getAttribute("href")).toMatch(/^\/ledger\/search(\?|$)/);
		root.remove();
	}
});

test("the page has no link to another page: the Menu is the one way, so no Back to the Ledger", async () => {
	adminPage();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	expect(page.getByRole("link").elements().length).toBe(0);
	expect(document.body.textContent).not.toMatch(/Back to/i);
	await userEvent.click(page.getByRole("button", { name: W.search }));
	await expect.element(resultsHeading()).toBeVisible();
	expect(page.getByRole("link").elements().length).toBe(0);
});

test("the page: 12,50 in an amount is refused in words, not read as $1,250, and 12.50 is fine", async () => {
	adminPage();
	await userEvent.click(page.getByText(W.moreFilters));
	await userEvent.fill(page.getByLabelText(W.min, { exact: true }), "12,50");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	const field = page.getByLabelText(W.min, { exact: true });
	await expect.element(field).toHaveAttribute("aria-invalid", "true");
	await expect.element(field).toHaveAccessibleDescription(/Use a point for the cents, like 12\.50\./);
	expect(document.activeElement).toBe(field.element());
	expect(resultsHeading().elements().length).toBe(0);
	await userEvent.fill(field, "12.50");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	await expect.element(resultsHeading()).toBeVisible();
});

test("the page: a tag of only marks is a mistake on the Tag field, not every line", async () => {
	adminPage();
	await userEvent.click(page.getByText(W.moreFilters));
	await userEvent.fill(page.getByLabelText(W.tag, { exact: true }), "#");
	await userEvent.click(page.getByRole("button", { name: W.search }));
	const field = page.getByLabelText(W.tag, { exact: true });
	await expect.element(field).toHaveAttribute("aria-invalid", "true");
	await expect.element(field).toHaveAccessibleDescription(/Type a word from a #tag/);
	expect(resultsHeading().elements().length).toBe(0);
});

// ---------------------------------------------------------------------------------------------------------------
// Reflow and targets: one test per width (a loop of widths and states in one test is too slow for CI)

const noSideways = (label: string): void => {
	const root = document.documentElement;
	expect(root.scrollWidth, label).toBeLessThanOrEqual(root.clientWidth);
	for (const el of document.querySelectorAll<HTMLElement>("body *")) {
		if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
		expect(el.getBoundingClientRect().right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(
			root.clientWidth + 1,
		);
	}
};

const WIDTHS = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
] as const;

for (const { label, width, height } of WIDTHS) {
	test(`${label}: the form with More filters open and the matches never scroll sideways, and each control is 44px`, async () => {
		await page.viewport(width, height);
		const root = show({ ...SEARCH_READY, moreOpen: true, hasMore: true, moreError: W.moreFailed });
		noSideways(label);
		for (const el of root.querySelectorAll<HTMLElement>(
			"input:not([type='checkbox']):not([type='radio']), select, button, summary, .hb-check, .hb-choice",
		)) {
			expect(
				el.getBoundingClientRect().height,
				`${label}: ${el.outerHTML.slice(0, 60)}`,
			).toBeGreaterThanOrEqual(43.5);
		}
	});
}
