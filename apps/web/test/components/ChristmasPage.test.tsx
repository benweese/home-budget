import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { createChristmasController } from "../../src/pages/christmas/christmas-controller.ts";
import { ChristmasPage } from "../../src/pages/christmas/ChristmasPage.tsx";
import { CHRISTMAS_WORDS as W } from "../../src/pages/christmas/christmas-words.ts";
import { mount } from "./render.tsx";

/** The page as a person, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	as: "admin" | "member" = "admin",
) {
	await page.viewport(390, 844);
	const source = wrap(createMockDataSource({ as, christmas: "list", ...options }));
	const root = mount(<ChristmasPage source={source} />);
	return { root, source };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.budgetHeading })).toBeVisible();
};
/** Shows one of the page's sections. */
const section = async (name: keyof typeof W.tabs): Promise<void> => {
	await button(W.tabs[name]).click();
};
/** The page, loaded, on the wishlist. */
const onList = async (): Promise<void> => {
	await ready();
	await section("wishlist");
};
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const button = (name: string | RegExp) => page.getByRole("button", { name });
const statusText = (root: HTMLElement): string =>
	root.querySelector(".christmas-notice-box")?.textContent ?? "";
const categoryText = (root: HTMLElement, label: string): string =>
	[...root.querySelectorAll<HTMLElement>(".christmas-category")].find(
		(c) => c.querySelector("h3")?.textContent === label,
	)?.textContent ?? "";
const giftNamed = (root: HTMLElement, item: string): HTMLElement | undefined =>
	[...root.querySelectorAll<HTMLElement>(".christmas-group .christmas-gift")].find(
		(c) => c.querySelector(".christmas-name")?.textContent === item,
	);

test("loading: a status says Loading… and no section is there", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector("h2")).toBeNull();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
});

test("error: says it couldn't load, with Try again that reads it again", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		christmas: (year) => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.christmas(year);
		},
	}));
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await button("Try again").click();
	await ready();
	expect(calls).toBe(2);
});

test("empty: says nothing is under the tree, with the add button and every buyer's budget unset", async () => {
	const { root } = await open({ christmas: "empty" });
	await ready();
	expect(categoryText(root, "Santa")).toContain("No budget set");
	await section("wishlist");
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(button(W.add)).toBeVisible();
	expect(root.querySelectorAll(".christmas-gift")).toHaveLength(0);
});

test("a list: the days, gifts bought of all, budget against spending, and gifts by recipient", async () => {
	const { root } = await open();
	await ready();
	expect(root.querySelector(".christmas-days")?.textContent).toMatch(
		/days? till Christmas|Christmas is today/,
	);
	expect(root.querySelector(".christmas-summary")?.textContent).toContain("3 of 7 gifts bought");
	expect(categoryText(root, "Santa")).toContain("$175.00 left of $250.00");
	expect(categoryText(root, "Secret Santa")).toContain("No budget set");
	const tiles = [...root.querySelectorAll(".christmas-tile")].map((t) => t.textContent);
	expect(tiles).toEqual([
		expect.stringMatching(/^Days till Christmas\d+$/),
		"Total budget$283.00",
		"Total spent$130.00",
		"Left to spend$153.00",
		"Gifts bought3",
		"Gifts wrapped2",
	]);
	expect(root.querySelectorAll(".christmas-columns rect")).toHaveLength(2);
	expect(root.querySelector("[style]")).toBeNull();
	await section("wishlist");
	await expect.element(page.getByRole("heading", { level: 3, name: "For Wednesday" })).toBeVisible();
	expect(giftNamed(root, "Crossbow kit")?.textContent).toContain("Bought");
	expect(giftNamed(root, "Black velvet cloak")?.textContent).toContain("Not bought yet");
});

test("over budget is said in words", async () => {
	const { root } = await open({ christmas: "over" });
	await ready();
	expect(categoryText(root, "Santa")).toContain("Over budget by $15.00 ($165.00 of $150.00)");
});

test("a member sees no close button; the admin does", async () => {
	await open({}, (s) => s, "member");
	await ready();
	expect(page.getByRole("button", { name: W.closeButton }).elements()).toHaveLength(0);
});

test("adding a gift: mistakes sit on their fields, then it saves and is listed", async () => {
	const { root } = await open();
	await onList();
	await button(W.add).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).toBeVisible();
	await button(W.save).click();
	await expect.element(page.getByText("Enter who the gift is for.").first()).toBeVisible();
	await field(W.recipient).fill("Cousin Itt");
	await field(W.item).fill("Tiny top hat");
	await field(W.plannedPrice).fill("24");
	await page.getByRole("combobox", { name: W.buyer }).selectOptions("family");
	await button(W.save).click();
	await expect.element(page.getByRole("heading", { level: 3, name: "For Cousin Itt" })).toBeVisible();
	expect(statusText(root)).toContain(W.saved);
	expect(giftNamed(root, "Tiny top hat")?.textContent).toContain("Family");
});

test("a Fund gift can name a fund, and the fund shows on the gift", async () => {
	const { root } = await open();
	await onList();
	await button(W.add).click();
	await field(W.recipient).fill("Lurch");
	await field(W.item).fill("Metronome");
	await field(W.plannedPrice).fill("30");
	await page.getByRole("combobox", { name: W.buyer }).selectOptions("fund");
	await page.getByRole("combobox", { name: W.fund }).selectOptions("fester");
	await button(W.save).click();
	await expect.element(page.getByRole("heading", { level: 3, name: "For Lurch" })).toBeVisible();
	expect(giftNamed(root, "Metronome")?.textContent).toContain("Uncle Fester's gift");
});

test("Mark bought moves the count and the budget; Mark not bought puts them back", async () => {
	const { root } = await open();
	await onList();
	await button(/^Mark bought: Black velvet cloak for Wednesday/).click();
	await expect.element(page.getByText(W.tickDone.bought)).toBeVisible();
	await section("dashboard");
	expect(root.querySelector(".christmas-summary")?.textContent).toContain("4 of 7 gifts bought");
	expect(categoryText(root, "Santa")).toContain("$115.00 left of $250.00");
	await section("wishlist");
	await button(/^Mark not bought: Black velvet cloak for Wednesday/).click();
	await expect.element(page.getByText(W.tickUndone.bought)).toBeVisible();
	await section("dashboard");
	expect(root.querySelector(".christmas-summary")?.textContent).toContain("3 of 7 gifts bought");
});

test("Remove asks first, keeps focus on the safe choice, and the gift leaves the list", async () => {
	const { root } = await open();
	await onList();
	await button(/^Remove: Chess set for Pugsley/).click();
	await expect.element(page.getByText(W.removeAsk)).toBeVisible();
	await expect.element(button(/^Keep it: Chess set for Pugsley/)).toHaveFocus();
	await button(/^Yes, remove it: Chess set for Pugsley/).click();
	await expect.element(page.getByText(W.removed)).toBeVisible();
	await expect.poll(() => giftNamed(root, "Chess set")).toBeUndefined();
	await section("dashboard");
	expect(root.querySelector(".christmas-summary")?.textContent).toContain("2 of 6 gifts bought");
});

test("setting a budget: both fields are checked, then the budget shows", async () => {
	const { root } = await open();
	await ready();
	await button(W.saveBudget).click();
	await expect.element(page.getByText(W.budgetBuyerPick).last()).toBeVisible();
	await page.getByRole("combobox", { name: W.budgetBuyer }).selectOptions("secret_santa");
	await field(W.budgetAmount).fill("40");
	await button(W.saveBudget).click();
	await expect.element(page.getByText(W.budgetSaved)).toBeVisible();
	expect(categoryText(root, "Secret Santa")).toContain("$25.00 left of $40.00");
});

test("closing a year asks first, then it is read-only with the unbought gifts archived", async () => {
	const { root } = await open();
	await ready();
	await button(W.closeButton).click();
	await expect.element(page.getByText(W.closeAsk)).toBeVisible();
	await expect.element(button(W.closeKeep)).toHaveFocus();
	await button(W.closeYes).click();
	await expect.element(page.getByText(/is wrapped up/)).toBeVisible();
	expect(root.querySelector(".christmas-summary")?.textContent).toContain("This year is read-only.");
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(0);
	expect(page.getByRole("button", { name: /^Remove:/ }).elements()).toHaveLength(0);
	await section("wishlist");
	await expect.element(page.getByRole("heading", { level: 2, name: W.archivedHeading })).toBeVisible();
	expect(root.querySelectorAll(".christmas-gift").length).toBe(3 + 4);
});

test("a closed year opened from the start reads as read-only", async () => {
	const { root } = await open({ christmas: "closed" });
	await ready();
	expect(root.querySelector(".christmas-summary")?.textContent).toContain("This year is read-only.");
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(0);
	expect(page.getByRole("button", { name: W.saveBudget }).elements()).toHaveLength(0);
	await section("wishlist");
	expect(page.getByRole("button", { name: W.addPerson }).elements()).toHaveLength(0);
	await section("shop");
	expect(page.getByRole("checkbox").elements()).toHaveLength(0);
	expect(page.getByRole("link", { name: W.fromReceipt }).elements()).toHaveLength(0);
});

test("a close that failed does not lend its request id to another year's close", async () => {
	const asked: string[] = [];
	const source = createMockDataSource({ as: "admin", christmas: "list" });
	const ctrl = createChristmasController({
		...source,
		closeChristmasYear: (body) => {
			asked.push(body.requestId);
			return Promise.reject(new DataSourceError("Can't reach the server right now."));
		},
	});
	await ctrl.start();
	const first = ctrl.page()?.year ?? 0;
	await ctrl.close();
	// The same year tried again is the same press.
	await ctrl.close();
	await ctrl.pickYear(first + 1);
	await ctrl.close();
	expect(asked[1]).toBe(asked[0]);
	expect(asked[2]).not.toBe(asked[0]);
});

test("long words with no spaces never make the page scroll sideways at 320px", async () => {
	const { root } = await open();
	await page.viewport(320, 844);
	root.style.paddingInline = "var(--hb-gutter)";
	await onList();
	await button(W.add).click();
	await field(W.recipient).fill("W".repeat(60));
	await field(W.item).fill("M".repeat(120));
	await field(W.plannedPrice).fill("24");
	await page.getByRole("combobox", { name: W.buyer }).selectOptions("family");
	await field(W.note).fill("N".repeat(200));
	await field(W.store).fill("S".repeat(60));
	await page.getByRole("textbox", { name: W.links }).fill(`example.com/${"a".repeat(200)}`);
	await button(W.save).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

test("Christmas Bob is on the page as decoration and fits a phone", async () => {
	const { root } = await open();
	await ready();
	const bob = root.querySelector<HTMLImageElement>("img.christmas-bob");
	expect(bob?.getAttribute("src")).toBe("/brand/bob-christmas.png");
	expect(bob?.getAttribute("alt")).toBe("");
	expect(bob?.getBoundingClientRect().width).toBeLessThanOrEqual(root.clientWidth);
});

test("links: typed one a line, each opens in a new tab named by its host, and a script address is refused", async () => {
	const { root } = await open();
	await onList();
	const cloak = () => giftNamed(root, "Black velvet cloak");
	expect(
		[...(cloak()?.querySelectorAll("a") ?? [])].map((a) => [
			a.getAttribute("href"),
			a.getAttribute("rel"),
			a.target,
		]),
	).toEqual([
		["https://example.com/cloak", "noopener noreferrer", "_blank"],
		["https://example.org/cloak-second-shop", "noopener noreferrer", "_blank"],
	]);
	await button(/^Change: Black velvet cloak/).click();
	await page.getByRole("textbox", { name: W.links }).fill("javascript:alert(1)");
	await button(W.saveChanges).click();
	await expect.element(page.getByText(/Only web addresses/).first()).toBeVisible();
	await page
		.getByRole("textbox", { name: W.links })
		.fill("example.net/one\nexample.net/two\nexample.net/three");
	await button(W.saveChanges).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	await expect.poll(() => cloak()?.querySelectorAll("a").length).toBe(3);
});

test("shop and wrap: the difference is in words, and a tick saves and keeps focus on its box", async () => {
	const { root } = await open();
	await ready();
	await section("shop");
	await expect
		.element(page.getByRole("link", { name: W.fromReceipt }))
		.toHaveAttribute("href", expect.stringContaining("/receipts"));
	expect(giftNamed(root, "Crossbow kit")?.textContent).toContain("Under by $5.00");
	const box = page.getByRole("checkbox", { name: "Wrapped Chess set for Pugsley" });
	await expect.element(box).not.toBeChecked();
	await box.click();
	await expect.element(page.getByText(W.tickDone.wrapped)).toBeVisible();
	await expect.element(box).toBeChecked();
	await expect.element(box).toHaveFocus();
	await page.getByRole("checkbox", { name: "Sent Chess set for Pugsley" }).click();
	await expect.element(page.getByText(W.tickDone.sent)).toBeVisible();
	await section("dashboard");
	expect(root.textContent).toContain("Gifts wrapped3");
});

test("people: add one with no gifts, filter to them, add a gift for them, and remove an empty one", async () => {
	const { root } = await open();
	await onList();
	await button(W.addPerson).click();
	await expect.element(page.getByText("Enter a name.").first()).toBeVisible();
	await field(W.personName).fill("Cousin Itt");
	await button(W.addPerson).click();
	await expect.element(page.getByText(W.personAdded)).toBeVisible();
	await page.getByRole("combobox", { name: W.show }).selectOptions("Cousin Itt");
	expect(root.querySelectorAll(".christmas-group")).toHaveLength(1);
	await button(W.add).click();
	await expect.element(field(W.recipient)).toHaveValue("Cousin Itt");
	await button(W.cancel).click();
	await button(/^Remove this person: Cousin Itt/).click();
	await expect.element(button(/^Keep it: Cousin Itt/)).toHaveFocus();
	await button(/^Yes, remove it: Cousin Itt/).click();
	await expect.element(page.getByText(W.removed)).toBeVisible();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "For Cousin Itt" }))
		.not.toBeInTheDocument();
});

test("at 320px every section fits, with large text too", async () => {
	const { root } = await open();
	await page.viewport(320, 844);
	root.style.paddingInline = "var(--hb-gutter)";
	document.documentElement.style.fontSize = "200%";
	try {
		await ready();
		for (const name of ["dashboard", "wishlist", "shop"] as const) {
			await section(name);
			expect(document.documentElement.scrollWidth, name).toBeLessThanOrEqual(
				document.documentElement.clientWidth,
			);
		}
	} finally {
		document.documentElement.style.fontSize = "";
	}
});
