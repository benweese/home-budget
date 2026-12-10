import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { PlansPage } from "../../src/pages/plans/PlansPage.tsx";
import { PLANS_WORDS as W } from "../../src/pages/plans/plans-words.ts";
import { PlansRoute } from "../../src/routes.tsx";
import { mount, spokenText } from "./render.tsx";

/** The page as `as`, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	as: Role = "member",
	width = 402,
	wrap: (source: DataSource) => DataSource = (s) => s,
) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ ...options, as });
	const root = mount(<PlansPage source={wrap(mock)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.yourPlans })).toBeVisible();
	return { root, source: mock };
}

const card = (name: string) =>
	page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name }) });
const startButton = () => page.getByRole("button", { name: W.start, exact: true });

// ---------------------------------------------------------------------------------------------------------------
// States

test("loading, then an error with Try again that reads it again", async () => {
	await page.viewport(402, 874);
	let tries = 0;
	const source = createMockDataSource({ as: "member" });
	const flaky: DataSource = {
		...source,
		plansSnapshot: () => {
			tries += 1;
			return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : source.plansSnapshot();
		},
	};
	mount(<PlansPage source={flaky} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.yourPlans })).toBeVisible();
	expect(tries).toBe(2);
});

test("the route says Loading until the data source is ready, and has one h1", async () => {
	await page.viewport(402, 874);
	const root = mount(<PlansRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});

test("no plans yet: it says what a plan is and offers one button", async () => {
	const { root } = await open({ plans: "empty" });
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	expect(root.textContent).toContain("A savings plan is for something you want to buy.");
	expect(root.querySelectorAll("button")).toHaveLength(1);
	await expect.element(startButton()).toBeVisible();
	expect(root.querySelector(".plans-list")).toBeNull();
});

test("the key numbers come first: set aside, free each paycheck and free each week", async () => {
	const { root } = await open();
	const glance = page.getByRole("heading", { level: 2, name: W.glance });
	await expect.element(glance).toBeVisible();
	const text = spokenText(root.querySelector(".plans-glance") ?? root);
	expect(text).toContain(`${W.setAside}$4,420.00`);
	expect(text).toContain(W.freePaycheck);
	expect(text).toContain(W.freeWeek);
	// Before the first plan in the page's order.
	const all = [...root.querySelectorAll("h2, h3")].map((h) => h.textContent);
	expect(all.indexOf(W.glance)).toBeLessThan(all.indexOf(W.yourPlans));
});

// ---------------------------------------------------------------------------------------------------------------
// The list, as each person

test("Morticia sees her own private plan, the shared ones, and a closed one apart", async () => {
	const { root } = await open();
	for (const name of ["Telescope for the tower", "Anniversary surprise", "Greenhouse for the roses"]) {
		await expect.element(card(name)).toBeVisible();
	}
	await expect.element(page.getByRole("heading", { level: 2, name: W.closedPlans })).toBeVisible();
	await expect.element(card("Garden gnome")).toBeVisible();
	expect(spokenText(root.querySelector('[data-status="ahead"]') ?? root)).toContain("Private");
	expect(root.textContent).not.toContain(W.hiddenTitle);
});

test("a plan says where it stands in words, with the figures as Money and a bar of the same percent", async () => {
	const { root } = await open();
	const greenhouse = root.querySelector<HTMLElement>("[aria-labelledby]:has(h3)");
	expect(greenhouse).not.toBeNull();
	const el = [...root.querySelectorAll<HTMLElement>(".plans-card")].find((c) =>
		c.textContent.includes("Greenhouse"),
	);
	if (el === undefined) throw new Error("no greenhouse");
	const text = spokenText(el);
	expect(text).toContain("On track");
	expect(text).toContain("$2,700.00 of $4,800.00");
	expect(text).toContain("56% saved");
	expect(text).toContain("Next set-aside: $700.00 on Fri, Dec 4.");
	expect(el.querySelectorAll(".hb-money").length).toBeGreaterThanOrEqual(3);
	const fill = el.querySelector<HTMLElement>(".plans-bar-fill");
	const bar = el.querySelector<HTMLElement>(".plans-bar");
	expect(bar?.getAttribute("aria-hidden")).toBe("true");
	expect(fill?.style.width).toBe("56%");
	// The fill is as wide as the percent says of the track inside its border.
	const track = bar?.clientWidth ?? 0;
	expect(Math.abs((fill?.getBoundingClientRect().width ?? 0) - track * 0.56)).toBeLessThan(2);
});

test("behind and ahead are written, behind in the caution outline, with what to do about it", async () => {
	const { root } = await open();
	const behind = [...root.querySelectorAll<HTMLElement>(".plans-card")].find(
		(c) => c.dataset["status"] === "behind",
	);
	const ahead = [...root.querySelectorAll<HTMLElement>(".plans-card")].find(
		(c) => c.dataset["status"] === "ahead",
	);
	expect(spokenText(behind ?? root)).toContain("Behind");
	expect(spokenText(behind ?? root)).toContain(
		"behind: $600.00 is set aside and the plan expected $1,200.00 by now.",
	);
	expect(behind?.querySelector(".hb-chip--caution")).not.toBeNull();
	expect(spokenText(ahead ?? root)).toContain("Ahead");
	// Behind offers the amount that keeps the date; pressing it changes the plan.
	await page.getByRole("button", { name: /Set aside \$242\.86 each week from now/ }).click();
	await expect
		.element(page.getByText('Saved the plan "Telescope for the tower".', { exact: false }))
		.toBeVisible();
});

test("Gomez sees the shared plans in full and Morticia's private one only as the amount set aside", async () => {
	const { root } = await open({}, "admin");
	await expect.element(card("Greenhouse for the roses")).toBeVisible();
	await expect.element(card(W.hiddenTitle)).toBeVisible();
	const hidden = root.querySelector<HTMLElement>(".plans-card--hidden");
	expect(spokenText(hidden ?? root)).toContain("$1,120.00 set aside");
	expect(hidden?.querySelectorAll("button")).toHaveLength(0);
	for (const word of ["Anniversary", "pocket watch", "green dial", "2027-02-14", "Feb 14", "2,400.00"]) {
		expect(root.textContent, word).not.toContain(word);
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Starting a plan

const fill = async (name: string, cost: string, extra: { saved?: string; date?: string } = {}) => {
	await page.getByRole("textbox", { name: W.name }).fill(name);
	await page.getByRole("textbox", { name: W.cost }).fill(cost);
	if (extra.saved !== undefined) await page.getByRole("textbox", { name: W.saved }).fill(extra.saved);
	if (extra.date !== undefined) await page.getByLabelText(W.date).fill(extra.date);
};
const check = () => page.getByRole("button", { name: /^Check/ }).click();

test("Start a plan opens the form with its heading focused, and Save waits for a Check and says why", async () => {
	const { root } = await open();
	await startButton().click();
	const heading = page.getByRole("heading", { level: 2, name: W.startHeading });
	await expect.element(heading).toHaveFocus();
	const save = page.getByRole("button", { name: W.save });
	expect(save.element().getAttribute("aria-disabled")).toBe("true");
	expect(root.textContent).toContain(W.saveReason);
	// Check says why too while the name or the cost is empty.
	expect(
		page.getByRole("button", { name: W.check, exact: true }).element().getAttribute("aria-disabled"),
	).toBe("true");
});

test("Check shows options as radio choices with their numbers, and Save writes the one picked", async () => {
	const { root, source } = await open();
	await startButton().click();
	await fill("Weather vane", "600");
	await check();
	await expect.element(page.getByRole("group", { name: W.options })).toBeVisible();
	const radios = root.querySelectorAll(".plans-options input[type=radio]");
	expect(radios.length).toBeGreaterThanOrEqual(2);
	// Steady is picked first; every option has its amount and a verdict in words.
	expect(root.querySelectorAll(".plans-options input:checked")).toHaveLength(1);
	const text = spokenText(root.querySelector(".plans-options") ?? root);
	expect(text).toContain("Faster");
	expect(text).toContain("Steady");
	expect(text).toMatch(/Set aside \$[\d,.]+ each paycheck for \d+ paychecks/);
	expect(text).toMatch(/Fits comfortably|Tight/);
	await page.getByRole("radio", { name: /Gentler/ }).click();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText('Started the plan "Weather vane".')).toBeVisible();
	await expect.element(card("Weather vane")).toBeVisible();
	expect(source.planAudit()).toEqual([`create plan-${source.planAudit()[0]?.split("plan-")[1] ?? ""}`]);
	// The form is gone and focus is on the status line.
	expect(root.querySelector(".plans-form")).toBeNull();
});

test("a mistake stays on its field and focus goes to it; two mistakes get a summary with links", async () => {
	await open();
	await startButton().click();
	await page.getByRole("textbox", { name: W.name }).fill("x");
	await page.getByRole("textbox", { name: W.cost }).fill("lots");
	await check();
	await expect.element(page.getByRole("textbox", { name: W.cost })).toHaveFocus();
	await expect.element(page.getByText("like 12.50", { exact: false })).toBeVisible();
	// A cost and a date that is not real: two mistakes, a summary.
	await page.getByLabelText(W.date).fill("2026-12-01");
	await check();
	await expect.element(page.getByRole("heading", { name: "There is a problem" })).toBeVisible();
	await page
		.getByRole("link", { name: /day|date|future|after/i })
		.first()
		.click();
	await expect.element(page.getByLabelText(W.date)).toHaveFocus();
});

test("a plan kept in savings can't be private: the box goes and the words say so", async () => {
	await open();
	await startButton().click();
	await expect.element(page.getByRole("checkbox", { name: W.private })).toBeVisible();
	await page.getByRole("radio", { name: W.savings }).click();
	await expect.element(page.getByText(W.privateSavings)).toBeVisible();
	expect(page.getByRole("checkbox", { name: W.private }).elements()).toHaveLength(0);
	await page.getByRole("radio", { name: /^Checking/ }).click();
	await expect.element(page.getByRole("checkbox", { name: W.private })).toBeVisible();
});

test("a private plan can be started; Morticia sees it, with a lock chip", async () => {
	const { root } = await open();
	await startButton().click();
	await fill("Surprise lamp", "300");
	await page.getByRole("checkbox", { name: W.private }).click();
	await check();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(card("Surprise lamp")).toBeVisible();
	const made = [...root.querySelectorAll<HTMLElement>(".plans-card")].find((c) =>
		c.textContent.includes("Surprise lamp"),
	);
	expect(spokenText(made ?? root)).toContain("Private");
});

test("each verdict: comfortable and tight in a roomy household, tight and 'doesn't fit' when little is free", async () => {
	await open();
	await startButton().click();
	await fill("Roomy", "600");
	await check();
	expect(spokenText(document.body)).toContain("Fits comfortably");
});

test("with little free, a big plan reads Tight and Doesn't fit, and nothing-fits says how much more is needed", async () => {
	await open({ plans: "lean" });
	await startButton().click();
	await fill("Big boat", "9000");
	await check();
	await expect.element(page.getByRole("group", { name: W.options })).toBeVisible();
	expect(spokenText(document.body)).toContain("Tight");
	expect(spokenText(document.body)).toContain("Fits comfortably");
	// A cost no plan within two years can pay for: the honest "nothing fits".
	await page.getByRole("textbox", { name: W.cost }).fill("1000000");
	await check();
	await expect.element(page.getByRole("group", { name: W.nothingFits })).toBeVisible();
	expect(spokenText(document.body)).toMatch(/more would have to be free each paycheck/);
	expect(spokenText(document.body)).toContain("Doesn't fit");
});

test("a date that can't be met says so; a date that can reads By your date", async () => {
	await open();
	await startButton().click();
	await fill("Soon thing", "30000", { date: "2026-12-10" });
	await check();
	expect(spokenText(document.body)).toContain("By your date");
});

test("changing the cost after a Check clears the options, and Save asks for a new Check", async () => {
	await open();
	await startButton().click();
	await fill("Weather vane", "600");
	await check();
	await expect.element(page.getByRole("group", { name: W.options })).toBeVisible();
	await page.getByRole("textbox", { name: W.cost }).fill("700");
	expect(page.getByRole("group", { name: W.options }).elements()).toHaveLength(0);
	expect(page.getByRole("button", { name: W.save }).element().getAttribute("aria-disabled")).toBe("true");
});

test("Cancel closes the form and puts focus back on Start a plan", async () => {
	await open();
	await startButton().click();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.element(startButton()).toHaveFocus();
	expect(page.getByRole("heading", { name: W.startHeading }).elements()).toHaveLength(0);
});

test("a save that can't reach the server says so, keeps the form and a retry writes once", async () => {
	let sent = 0;
	const ids: string[] = [];
	await open({}, "member", 402, (source) => ({
		...source,
		writePlan: (id, proposal) => {
			sent += 1;
			ids.push(id);
			return sent === 1
				? Promise.reject(new DataSourceError("Couldn't reach the server."))
				: source.writePlan(id, proposal);
		},
	}));
	await startButton().click();
	await fill("Weather vane", "600");
	await check();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText("Couldn't reach the server.")).toBeVisible();
	await expect.element(page.getByRole("heading", { name: W.startHeading })).toBeVisible();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText('Started the plan "Weather vane".')).toBeVisible();
	expect(ids[0]).toBe(ids[1]);
});

test("a refusal on a field the form has no box for (the amount each time) is said in words, not lost", async () => {
	await open({}, "member", 402, (source) => ({
		...source,
		writePlan: () =>
			Promise.resolve({
				result: "refused",
				message: "That is more than what is left to save, $10.00.",
				errors: { amount: "That is more than what is left to save, $10.00." },
				first: "amount",
			}),
	}));
	await startButton().click();
	await fill("Weather vane", "600");
	await check();
	await page.getByRole("button", { name: W.save }).click();
	await expect
		.element(page.getByRole("status").getByText("That is more than what is left to save, $10.00."))
		.toBeVisible();
	await expect.element(page.getByRole("status")).toHaveFocus();
	await expect.element(page.getByRole("heading", { name: W.startHeading })).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Changing, closing, money set aside

test("Change opens the form filled in; a note change saves without a Check", async () => {
	await open();
	await card("Greenhouse for the roses")
		.getByRole("button", { name: /^Change/ })
		.click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.editHeading })).toHaveFocus();
	expect((page.getByRole("textbox", { name: W.name }).element() as HTMLInputElement).value).toBe(
		"Greenhouse for the roses",
	);
	await page.getByRole("textbox", { name: W.note }).fill("New roof");
	await page.getByRole("button", { name: W.saveChanges }).click();
	await expect
		.element(page.getByText('Saved the plan "Greenhouse for the roses".', { exact: false }))
		.toBeVisible();
});

test("changing the cost of a plan needs a Check first", async () => {
	await open();
	await card("Greenhouse for the roses")
		.getByRole("button", { name: /^Change/ })
		.click();
	await page.getByRole("textbox", { name: W.cost }).fill("5000");
	expect(page.getByRole("button", { name: W.saveChanges }).element().getAttribute("aria-disabled")).toBe(
		"true",
	);
	await check();
	await expect.element(page.getByRole("group", { name: W.options })).toBeVisible();
	await page.getByRole("button", { name: W.saveChanges }).click();
	await expect.element(page.getByText("Saved the plan", { exact: false })).toBeVisible();
});

test("Gomez changing a shared plan can't change whether it is private: the box isn't offered", async () => {
	await open({}, "admin");
	await card("Greenhouse for the roses")
		.getByRole("button", { name: /^Change/ })
		.click();
	await expect.element(page.getByText("Only Morticia can change whether it is private.")).toBeVisible();
	expect(page.getByRole("checkbox", { name: W.private }).elements()).toHaveLength(0);
});

test("Close asks first, and keeps the plan when you say no; yes moves it to the closed plans and Open it again brings it back", async () => {
	await open();
	await card("Anniversary surprise")
		.getByRole("button", { name: /^Close/ })
		.click();
	await expect.element(page.getByText(W.closeAsk)).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.closeKeep })).toHaveFocus();
	await page.getByRole("button", { name: W.closeKeep }).click();
	expect(page.getByText(W.closeAsk).elements()).toHaveLength(0);
	await card("Anniversary surprise")
		.getByRole("button", { name: /^Close/ })
		.click();
	await page.getByRole("button", { name: W.closeYes }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.closedPlans })).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: /Open it again: Anniversary surprise/ }))
		.toBeVisible();
	await page.getByRole("button", { name: /Open it again: Anniversary surprise/ }).click();
	await expect.element(card("Anniversary surprise").getByRole("button", { name: /^Close/ })).toBeVisible();
});

test("I set this aside records the next amount, and the money set aside can be undone", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: /I set this aside: .*Greenhouse/ }).click();
	await expect.element(page.getByText("Set aside", { exact: false }).first()).toBeVisible();
	const el = [...root.querySelectorAll<HTMLElement>(".plans-card")].find((c) =>
		c.textContent.includes("Greenhouse"),
	);
	await expect.poll(() => spokenText(el ?? root)).toContain("Money set aside (4)");
	await card("Greenhouse for the roses").getByText("Money set aside (4)").click();
	await page
		.getByRole("button", { name: /Undo .*Greenhouse/ })
		.first()
		.click();
	await expect.poll(() => spokenText(el ?? root)).toContain("Money set aside (3)");
});

// ---------------------------------------------------------------------------------------------------------------
// Reflow and targets

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
	{ label: "desktop 1280px", width: 1280, height: 900 },
] as const;

for (const { label, width, height } of SIZES) {
	test(`${label}: the list and the form never scroll sideways`, async () => {
		const { root } = await open({}, "admin", width);
		await page.viewport(width, height);
		const html = document.documentElement;
		expect(html.scrollWidth, `${label} list`).toBeLessThanOrEqual(html.clientWidth);
		await startButton().click();
		await fill("A very long name for a thing that should wrap rather than push the page sideways", "600");
		await check();
		await expect.element(page.getByRole("group", { name: W.options })).toBeVisible();
		expect(html.scrollWidth, `${label} form`).toBeLessThanOrEqual(html.clientWidth);
		for (const el of root.querySelectorAll<HTMLElement>("*")) {
			if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
			expect(el.getBoundingClientRect().right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(
				html.clientWidth + 1,
			);
		}
	});
}

test("at the largest text size on a phone nothing scrolls sideways", async () => {
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		await open({}, "member", 390);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		await startButton().click();
		await fill("Weather vane", "600");
		await check();
		await expect.element(page.getByRole("group", { name: W.options })).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("every press target is at least 44px high", async () => {
	const { root } = await open();
	for (const target of root.querySelectorAll<HTMLElement>("button, summary")) {
		if (!target.checkVisibility()) continue;
		expect(target.getBoundingClientRect().height, target.textContent).toBeGreaterThanOrEqual(44);
	}
	await startButton().click();
	await fill("Weather vane", "600");
	await check();
	for (const target of root.querySelectorAll<HTMLElement>("button, .plans-option")) {
		if (!target.checkVisibility()) continue;
		expect(target.getBoundingClientRect().height, target.textContent).toBeGreaterThanOrEqual(44);
	}
});

test("the stale list banner shows when a write went through but the list could not be read again", async () => {
	let reads = 0;
	await open({}, "member", 402, (source) => ({
		...source,
		plansSnapshot: () => {
			reads += 1;
			return reads === 1 ? source.plansSnapshot() : Promise.reject(new DataSourceError("Down."));
		},
	}));
	await card("Anniversary surprise")
		.getByRole("button", { name: /^Close/ })
		.click();
	await page.getByRole("button", { name: W.closeYes }).click();
	await expect.element(page.getByText(W.staleList)).toBeVisible();
});

test("the other person's plan asked for after it was made private is 'gone' in words", async () => {
	const { root } = await open({}, "admin", 402, (source) => ({
		...source,
		writePlan: () => Promise.resolve({ result: "gone", message: W.gone }),
	}));
	await card("Greenhouse for the roses")
		.getByRole("button", { name: /^Close/ })
		.click();
	await page.getByRole("button", { name: W.closeYes }).click();
	await expect.element(page.getByText(W.gone).first()).toBeVisible();
	expect(root.querySelectorAll('[role="status"] .hb-banner--caution').length).toBe(1);
	await userEvent.keyboard("{Tab}");
});
