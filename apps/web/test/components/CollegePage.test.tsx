import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { CollegePage } from "../../src/pages/college/CollegePage.tsx";
import { COLLEGE_WORDS as W } from "../../src/pages/college/college-words.ts";
import { CollegeRoute } from "../../src/routes.tsx";
import { mount, spokenText } from "./render.tsx";

/** The page as `as`, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	as: Role = "admin",
	width = 402,
	wrap: (source: DataSource) => DataSource = (s) => s,
) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ ...options, as });
	const root = mount(<CollegePage source={wrap(mock)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.kidsHeading })).toBeVisible();
	return { root, source: mock };
}

const card = (name: string) =>
	page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name, exact: true }) });
const addButton = () => page.getByRole("button", { name: W.add, exact: true });
const saveButton = () => page.getByRole("button", { name: W.save, exact: true });
const field = (label: string) => page.getByRole("textbox", { name: label, exact: true });
const text = (el: Element | null | undefined): string =>
	el === null || el === undefined ? "" : spokenText(el);
const cardText = (name: string): string => text(card(name).element());
const focused = () => document.activeElement;

const fillKid = async (name: string) => {
	await field(W.name).fill(name);
	await page.getByRole("combobox", { name: W.birthMonth }).selectOptions("4");
	await field(W.birthYear).fill("2015");
	await field(W.balance).fill("1000");
};

// ---------------------------------------------------------------------------------------------------------------
// States

test("loading, then an error with Try again that reads it again", async () => {
	await page.viewport(402, 874);
	let tries = 0;
	const source = createMockDataSource({ as: "member" });
	const flaky: DataSource = {
		...source,
		college: () => {
			tries += 1;
			return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : source.college();
		},
	};
	mount(<CollegePage source={flaky} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Down.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.kidsHeading })).toBeVisible();
	expect(tries).toBe(2);
});

test("an error with no words of its own says the page couldn't be read", async () => {
	await page.viewport(402, 874);
	const source = createMockDataSource({ as: "member" });
	mount(<CollegePage source={{ ...source, college: () => Promise.reject(new Error("boom")) }} />);
	await expect.element(page.getByText(W.unreadable)).toBeVisible();
});

test("the route says Loading until the data source is ready, and has one h1", async () => {
	await page.viewport(402, 874);
	const root = mount(<CollegeRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});

test("no kids yet: the admin is offered Add a kid, and there is nothing to total", async () => {
	const { root } = await open({ college: "empty" }, "admin");
	expect(root.textContent).toContain(W.emptyAdmin);
	expect(root.textContent).toContain(W.yearsNone);
	await expect.element(addButton()).toBeVisible();
	await expect
		.element(page.getByRole("heading", { level: 2, name: W.summaryHeading }))
		.not.toBeInTheDocument();
});

test("no kids yet, as a Member: no buttons and the Member's words", async () => {
	const { root } = await open({ college: "empty" }, "member");
	expect(root.textContent).toContain(W.emptyMember);
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

test("three kids: each card says when, the range, what covers it and the monthly saving", async () => {
	await open();
	const a = cardText("Kid A");
	expect(a).toContain("Four-year college (4 years)");
	expect(a).toContain("Born March 2012. Starts fall 2030: 4 school years, 2030–31 to 2033–34.");
	expect(a).toContain("Short, even at high growth");
	expect(a).toContain("$1,365.55 a month covers it all at 5.00% growth.");
	// A range has two ends.
	expect(a).toMatch(/Saved when college starts\$[\d,.]+ to \$[\d,.]+/);
	expect(a).toMatch(/Still to pay\$[\d,.]+ to \$[\d,.]+/);
	expect(a).not.toContain(W.leftTerm);

	const b = cardText("Kid B");
	expect(b).toContain("Depends on growth: short at low growth, covered at high growth");
	expect(b).toContain(W.shortTerm);
	expect(b).toContain(W.leftTerm);

	const c = cardText("Kid C");
	expect(c).toContain("Undecided");
	expect(c).toContain("Planned as a four-year college.");
});

test("the household's monthly figure and the years with two in college are said in words", async () => {
	const { root } = await open();
	const summary = text(root.querySelector(".college-summary"));
	expect(summary).toContain("Saving needed now to cover 3 kids at 5.00% growth: $2,382.21 a month.");
	expect(summary).toContain("Going in now: $700.00 a month.");
	expect(summary).toContain("Two kids are in college at once in 2032–33 and 2033–34.");
	expect(summary).toContain("3.00%, 5.00% and 7.00%");

	const shared = card("2032–33");
	expect(text(shared.element())).toContain("2 kids in college at once: Kid A and Kid B");
	expect(text(shared.element())).toContain(W.overlapChip);
	expect(text(shared.element())).toContain("Total cost$50,377.06");
	expect(text(shared.element())).toMatch(
		/Still to pay\$15,008\.95 at 5\.00% growth \(\$[\d,.]+ to \$[\d,.]+\)/,
	);
	expect(text(card("2030–31").element())).not.toContain(W.overlapChip);
	// A year between the second kid and the third has nothing to add up.
	expect(text(card("2034–35").element())).toContain("No one is in college");
	expect(text(card("2034–35").element())).not.toContain(W.costTerm);
});

test("the assumptions say where the starting numbers come from and that they can be changed", async () => {
	const { root } = await open();
	const box = text(root.querySelector(".college-assumptions"));
	expect(box).toContain("College Board 2026-27 national averages, before financial aid");
	expect(box).toContain(W.canChange);
	expect(box).toContain("$26,720.00");
	expect(box).toContain("$15,470.00");
	expect(box).not.toContain("Changed from the starting numbers");
});

test("a Member reads the same page with no buttons", async () => {
	const { root } = await open({}, "member");
	await expect.element(card("Kid A")).toBeVisible();
	expect(root.querySelectorAll("button")).toHaveLength(0);
	expect(root.textContent).toContain(W.adminCanChange);
});

test("in college now, finished and a start year set by hand", async () => {
	await open({ college: "edges" });
	expect(cardText("Kid A")).toContain("In college now.");
	expect(cardText("Kid A")).toContain("College has started, so monthly saving has stopped.");
	expect(cardText("Kid B")).toContain("College finished");
	expect(cardText("Kid B")).not.toContain(W.totalTerm);
	expect(cardText("Kid C")).toContain("Start year set by hand.");
});

// ---------------------------------------------------------------------------------------------------------------
// Adding and changing

test("Add a kid: the form covers the page, saving adds the kid and says so", async () => {
	const { root } = await open({ college: "empty" });
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).toHaveFocus();
	expect(root.querySelector<HTMLElement>(".college-main")?.checkVisibility()).toBe(false);
	await expect.element(page.getByRole("combobox", { name: W.goal })).toHaveValue("undecided");
	await expect.element(page.getByText("Planned as a four-year college.")).toBeVisible();
	await fillKid("Kid D");
	// The start year is worked out as the month and year are typed.
	await expect.element(page.getByText(W.startYearWorked("2033"))).toBeVisible();
	await saveButton().click();
	await expect.element(card("Kid D")).toBeVisible();
	await expect.element(page.getByRole("status").filter({ hasText: W.saved })).toHaveFocus();
});

test("Cancel puts focus back on the button that opened the form", async () => {
	await open();
	await addButton().click();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.element(addButton()).toHaveFocus();
	await page.getByRole("button", { name: "Change Kid B" }).click();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.element(page.getByRole("button", { name: "Change Kid B" })).toHaveFocus();
	await page.getByRole("button", { name: W.changeAssumptions }).click();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.element(page.getByRole("button", { name: W.changeAssumptions })).toHaveFocus();
});

test("every mistake is named on its field, with a summary whose links move focus, and typing clears it", async () => {
	await open({ college: "empty" });
	await addButton().click();
	await field(W.birthYear).fill("2027");
	await page.getByRole("combobox", { name: W.birthMonth }).selectOptions("1");
	await saveButton().click();
	const summary = page.getByRole("group", { name: /There is a problem/ });
	await expect.element(summary).toHaveFocus();
	await expect.element(field(W.name)).toHaveAttribute("aria-invalid", "true");
	await summary.getByRole("link", { name: "The birth month can't be in the future." }).click();
	await expect.element(field(W.birthYear)).toHaveFocus();
	await field(W.name).fill("Kid D");
	await expect.element(field(W.name)).not.toHaveAttribute("aria-invalid");
	await expect.element(field(W.birthYear)).toHaveAttribute("aria-invalid", "true");
});

test("one mistake takes focus to its field, with no summary", async () => {
	await open({ college: "empty" });
	await addButton().click();
	await fillKid("");
	await saveButton().click();
	await expect.element(field(W.name)).toHaveFocus();
	await expect.element(page.getByRole("group", { name: /There is a problem/ })).not.toBeInTheDocument();
});

test("two mistakes in the assumptions take focus to the summary, in the fields' order", async () => {
	await open();
	await page.getByRole("button", { name: W.changeAssumptions }).click();
	await field(W.increase).fill("20");
	await field(W.growth).fill("20");
	await saveButton().click();
	await expect.element(page.getByRole("group", { name: /There is a problem/ })).toHaveFocus();
});

const balanceDay = () => page.getByLabelText(W.balanceAsOf, { exact: true });

test("changing only the balance moves its day to today, on the field and once saved", async () => {
	await open();
	await page.getByRole("button", { name: "Change Kid B" }).click();
	await expect.element(balanceDay()).toHaveValue("2026-11-15");
	await field(W.balance).fill("22000");
	await expect.element(balanceDay()).toHaveValue("2026-12-03");
	// Back to the saved figure: nothing was read again, so the saved day is back.
	await field(W.balance).fill("21000.00");
	await expect.element(balanceDay()).toHaveValue("2026-11-15");
	await field(W.balance).fill("22000");
	await saveButton().click();
	await expect.element(card("Kid B")).toBeVisible();
	expect(cardText("Kid B")).toContain("529 balance $22,000.00 as of Dec 3, 2026.");
});

test("a balance day typed by hand is left as typed when the balance changes", async () => {
	await open();
	await page.getByRole("button", { name: "Change Kid B" }).click();
	await balanceDay().fill("2026-11-30");
	await field(W.balance).fill("22000");
	await expect.element(balanceDay()).toHaveValue("2026-11-30");
});

test("a year the balance already counts shows its note and no figures", async () => {
	await open({ college: "empty" });
	await addButton().click();
	await field(W.name).fill("Kid D");
	await page.getByRole("combobox", { name: W.birthMonth }).selectOptions("4");
	await field(W.birthYear).fill("2008");
	await field(W.balance).fill("1000");
	await saveButton().click();
	const year = () => text(card("2026–27").element());
	await expect.element(card("2026–27")).toBeVisible();
	expect(year()).toContain("This year's cost for Kid D is already counted in the balance.");
	expect(year()).toContain("1 kid in college: Kid D");
	for (const term of [W.costTerm, W.coveredTerm, W.toPayTerm]) expect(year()).not.toContain(term);
});

test("costs say which school year's prices they are in", async () => {
	const { root } = await open();
	expect(cardText("Kid A")).toContain("A school year costs $26,720.00 in 2026–27 prices.");
	const box = text(root.querySelector(".college-assumptions"));
	expect(box).toContain("$26,720.00 in 2026–27 prices");
	expect(box).toContain("$15,470.00 in 2026–27 prices");
	await page.getByRole("button", { name: W.changeAssumptions }).click();
	await expect.element(page.getByText(W.costHint("2026–27")).first()).toBeVisible();
});

test("Change fills the form with what is saved, and saves the change", async () => {
	await open();
	await page.getByRole("button", { name: "Change Kid B" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Change Kid B" })).toHaveFocus();
	await expect.element(field(W.balance)).toHaveValue("21000.00");
	await expect.element(page.getByRole("combobox", { name: W.goal })).toHaveValue("two_year");
	await field(W.name).fill("Kid E");
	await field(W.startYear).fill("2033");
	await saveButton().click();
	await expect.element(card("Kid E")).toBeVisible();
	expect(cardText("Kid E")).toContain("Starts fall 2033");
});

test("Remove asks first: Keep them is focused, Yes removes", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: "Remove Kid C" }).click();
	await expect.element(page.getByRole("button", { name: W.removeKeep })).toHaveFocus();
	await page.getByRole("button", { name: W.removeKeep }).click();
	await expect.element(page.getByRole("button", { name: "Remove Kid C" })).toHaveFocus();
	await page.getByRole("button", { name: "Remove Kid C" }).click();
	await page.getByRole("button", { name: W.removeYes("Kid C") }).click();
	await expect.element(card("Kid C")).not.toBeInTheDocument();
	await expect.element(page.getByText(W.removed("Kid C"))).toBeVisible();
	expect(root.textContent).toContain("Saving needed now to cover 2 kids");
});

test("the assumptions form refuses bad figures, then saves and the page follows", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: W.changeAssumptions }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.assumptionsFormHeading })).toHaveFocus();
	await field(W.growth).fill("20");
	await saveButton().click();
	await expect.element(field(W.growth)).toHaveFocus();
	await expect.element(page.getByText("Enter a yearly rate from 0% to 15%.")).toBeVisible();
	await field(W.growth).fill("6");
	await saveButton().click();
	await expect.element(page.getByText("Changed from the starting numbers.", { exact: false })).toBeVisible();
	expect(text(root.querySelector(".college-summary"))).toContain("4.00%, 6.00% and 8.00%");
});

test("Enter in a field saves the form", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: W.changeAssumptions }).click();
	await field(W.fourYear).fill("30000");
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => text(root.querySelector(".college-assumptions"))).toContain("$30,000.00");
});

// ---------------------------------------------------------------------------------------------------------------
// What can go wrong

test("a save that fails says so and the retry reuses the same request id", async () => {
	const ids: string[] = [];
	let fail = true;
	await open({ college: "empty" }, "admin", 402, (s) => ({
		...s,
		addCollegeKid: (body) => {
			ids.push(body.requestId);
			if (fail) {
				fail = false;
				return Promise.reject(new DataSourceError("The server didn't answer."));
			}
			return s.addCollegeKid(body);
		},
	}));
	await addButton().click();
	await fillKid("Kid D");
	await saveButton().click();
	await expect.element(page.getByText("The server didn't answer.")).toBeVisible();
	await expect.element(page.getByText(W.retryHint)).toBeVisible();
	await saveButton().click();
	await expect.element(card("Kid D")).toBeVisible();
	expect(ids).toHaveLength(2);
	expect(ids[1]).toBe(ids[0]);
});

test("an edit of the form after a failed save is a new request", async () => {
	const ids: string[] = [];
	await open({ college: "empty" }, "admin", 402, (s) => ({
		...s,
		addCollegeKid: (body) => {
			ids.push(body.requestId);
			return Promise.reject(new DataSourceError("Down."));
		},
	}));
	await addButton().click();
	await fillKid("Kid D");
	await saveButton().click();
	await expect.element(page.getByText("Down.")).toBeVisible();
	await field(W.name).fill("Kid E");
	await saveButton().click();
	await expect.poll(() => ids.length).toBe(2);
	expect(ids[1]).not.toBe(ids[0]);
});

test("a change to a kid someone else changed is refused as stale, and the page reads again", async () => {
	const { source } = await open();
	await page.getByRole("button", { name: "Change Kid A" }).click();
	const { snapshot, meta } = await source.college();
	const first = snapshot.kids.at(0);
	if (first === undefined) throw new Error("no kid");
	const { id, ...kid } = first;
	await source.editCollegeKid(id, {
		requestId: "other-press-1",
		basis: meta[id]?.basis ?? "",
		kid: { ...kid, name: "Kid Z" },
	});
	await field(W.name).fill("Kid Y");
	await saveButton().click();
	await expect.element(page.getByText(/This changed since you opened it/)).toBeVisible();
	await expect.element(card("Kid Z")).toBeVisible();
});

test("removing a kid someone else removed says so", async () => {
	const { source } = await open();
	await page.getByRole("button", { name: "Remove Kid A" }).click();
	const { snapshot, meta } = await source.college();
	const id = snapshot.kids.at(0)?.id ?? "";
	await source.removeCollegeKid(id, { requestId: "other-press-2", basis: meta[id]?.basis ?? "" });
	await page.getByRole("button", { name: W.removeYes("Kid A") }).click();
	await expect.element(page.getByText("That kid is not on the list any more.")).toBeVisible();
	await expect.element(card("Kid A")).not.toBeInTheDocument();
});

test("a remove that fails keeps the question and retries with the same id", async () => {
	const ids: string[] = [];
	await open({}, "admin", 402, (s) => ({
		...s,
		removeCollegeKid: (id, body) => {
			ids.push(body.requestId);
			return ids.length === 1 ? Promise.reject(new DataSourceError("Down.")) : s.removeCollegeKid(id, body);
		},
	}));
	await page.getByRole("button", { name: "Remove Kid C" }).click();
	await page.getByRole("button", { name: W.removeYes("Kid C") }).click();
	await expect.element(page.getByText(W.retryRemoveHint)).toBeVisible();
	await page.getByRole("button", { name: W.removeYes("Kid C") }).click();
	await expect.element(card("Kid C")).not.toBeInTheDocument();
	expect(ids[1]).toBe(ids[0]);
});

test("saved but not read again: the page says it may be out of date and offers to read it", async () => {
	let broken = false;
	await open({ college: "empty" }, "admin", 402, (s) => ({
		...s,
		college: () => (broken ? Promise.reject(new DataSourceError("Down.")) : s.college()),
	}));
	await addButton().click();
	await fillKid("Kid D");
	broken = true;
	await saveButton().click();
	await expect.element(page.getByText(W.staleList)).toBeVisible();
	await expect.element(card("Kid D")).not.toBeInTheDocument();
	broken = false;
	await page.getByRole("button", { name: W.readAgain }).click();
	await expect.element(card("Kid D")).toBeVisible();
});

test("a server refusal with no field is said in the status box", async () => {
	await open({ college: "empty" }, "admin", 402, (s) => ({
		...s,
		addCollegeKid: () =>
			Promise.resolve({ result: "refused", message: "The list is full.", errors: {}, first: null }),
	}));
	await addButton().click();
	await fillKid("Kid D");
	await saveButton().click();
	await expect.element(page.getByText("The list is full.")).toBeVisible();
});

test("two of the server's field words take focus to the summary", async () => {
	await open({ college: "empty" }, "admin", 402, (s) => ({
		...s,
		addCollegeKid: () =>
			Promise.resolve({
				result: "refused",
				message: "Check.",
				errors: { name: "That name is taken.", goal: "Pick a goal." },
				first: "name",
			}),
	}));
	await addButton().click();
	await fillKid("Kid D");
	await saveButton().click();
	await expect.element(page.getByRole("group", { name: /There is a problem/ })).toHaveFocus();
});

test("the server's field words land on the field", async () => {
	await open({ college: "empty" }, "admin", 402, (s) => ({
		...s,
		addCollegeKid: () =>
			Promise.resolve({
				result: "refused",
				message: "Check.",
				errors: { name: "That name is taken." },
				first: "name",
			}),
	}));
	await addButton().click();
	await fillKid("Kid D");
	await saveButton().click();
	await expect.element(page.getByText("That name is taken.")).toBeVisible();
	await expect.element(field(W.name)).toHaveFocus();
});

// ---------------------------------------------------------------------------------------------------------------
// Layout

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
	{ label: "desktop 1280px", width: 1280, height: 900 },
] as const;

const noOverflow = (root: HTMLElement, label: string): void => {
	const html = document.documentElement;
	expect(html.scrollWidth, label).toBeLessThanOrEqual(html.clientWidth);
	for (const el of root.querySelectorAll<HTMLElement>("*")) {
		if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
		expect(el.getBoundingClientRect().right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(
			html.clientWidth + 1,
		);
	}
};

for (const { label, width, height } of SIZES) {
	test(`${label}: the page and the forms never scroll sideways`, async () => {
		const { root } = await open({}, "admin", width);
		await page.viewport(width, height);
		noOverflow(root, `${label} list`);
		await addButton().click();
		await field(W.name).fill("A very long name that should wrap inside");
		await saveButton().click();
		noOverflow(root, `${label} form`);
		await page.getByRole("button", { name: W.cancel }).click();
		await page.getByRole("button", { name: W.changeAssumptions }).click();
		noOverflow(root, `${label} assumptions`);
		expect(focused()).not.toBeNull();
	});
}

test("at the largest text size on a phone nothing scrolls sideways", async () => {
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		const { root } = await open({}, "admin", 390);
		noOverflow(root, "310% list");
		await addButton().click();
		noOverflow(root, "310% form");
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("a kid takes the 529 account's last 4: four digits or nothing, and it is there on Change", async () => {
	await open({}, "admin");
	await page.getByRole("button", { name: "Change Kid A" }).click();
	const last4 = page.getByRole("textbox", { name: W.last4 });
	await last4.fill("12");
	await saveButton().click();
	await expect.element(last4).toBeInvalid();
	await last4.fill("0000");
	await saveButton().click();
	await expect.element(card("Kid A")).toBeVisible();
	await page.getByRole("button", { name: "Change Kid A" }).click();
	await expect.element(last4).toHaveValue("0000");
});

// ---------------------------------------------------------------------------------------------------------------
// Deposits read from the bank (MR-594)

test("a linked 529 says where its monthly figure is from, with the latest lines in a fold", async () => {
	const { root } = await open({}, "admin", 320);
	expect(cardText("Kid A")).toContain("$500.00 a month, by the bank's deposits.");
	expect(cardText("Kid A")).toContain(
		"Worked out from the bank's deposits, September 2026 to November 2026.",
	);
	const fold = root.querySelector<HTMLDetailsElement>(".bank-lines");
	expect(fold?.open).toBe(false);
	// The fold's name ends with the kid's, so a screen reader's list of them can be told apart.
	await page.getByText("Latest lines from the bank (6), Kid A").click();
	expect(fold?.open).toBe(true);
	await expect.element(page.getByText("Counted as a deposit").first()).toBeVisible();
	expect(cardText("Kid B")).not.toContain("by the bank's deposits");
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
});

test("a Member is told where the figure is from, and sent no bank line", async () => {
	const { root } = await open({}, "member");
	expect(cardText("Kid A")).toContain("by the bank's deposits");
	expect(root.querySelector(".bank-lines")).toBeNull();
});
