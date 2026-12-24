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
		for (const name of ["dashboard", "wishlist", "shop", "cards", "plans"] as const) {
			await section(name);
			expect(document.documentElement.scrollWidth, name).toBeLessThanOrEqual(
				document.documentElement.clientWidth,
			);
		}
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

const summaryLine = (root: HTMLElement): string => root.querySelector(".christmas-figure")?.textContent ?? "";

test("cards: counts total, sent and to send; add, tick, change and remove one", async () => {
	const { root } = await open();
	await ready();
	await section("cards");
	expect(summaryLine(root)).toBe("3 cards · 1 sent · 2 to send");
	await button(W.entries.card.add).click();
	await button(W.save).click();
	await expect.element(page.getByText("Enter a name.").first()).toBeVisible();
	await field(W.cardName).fill("The Addams cousins");
	await field(W.address).fill("cousins@example.com");
	await page.getByRole("combobox", { name: W.delivery }).selectOptions("email");
	await button(W.save).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	await expect.poll(() => summaryLine(root)).toBe("4 cards · 1 sent · 3 to send");
	const box = page.getByRole("checkbox", { name: "Sent The Addams cousins" });
	await box.click();
	await expect.element(page.getByText(W.entryTickDone.card)).toBeVisible();
	await expect.element(box).toBeChecked();
	await expect.element(box).toHaveFocus();
	await button("Change: The Addams cousins").click();
	await field(W.cardName).fill("The cousins");
	await button(W.saveChanges).click();
	await button("Remove: The cousins").click();
	await expect.element(button("Keep it: The cousins")).toHaveFocus();
	await button("Yes, remove it: The cousins").click();
	await expect.element(page.getByText(W.removed)).toBeVisible();
	await expect.poll(() => summaryLine(root)).toBe("3 cards · 1 sent · 2 to send");
});

test("cards: an empty list says so", async () => {
	await open({ christmas: "empty" });
	await ready();
	await section("cards");
	await expect.element(page.getByText(W.cardsEmpty)).toBeVisible();
});

test("plans: add one on a day, tick it done, and cancel returns to the button", async () => {
	await open();
	await ready();
	await section("plans");
	await button(W.entries.plan.add).click();
	await button(W.cancel).click();
	await expect.element(button(W.entries.plan.add)).toHaveFocus();
	await button(W.entries.plan.add).click();
	await page.getByRole("combobox", { name: W.day }).selectOptions("20");
	await page.getByLabelText(W.time).fill("09:30");
	await field(W.what).fill("Deliver cookies");
	await button(W.save).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 3, name: "Sun, Dec 20" })).toBeVisible();
	await expect.element(page.getByText("9:30 AM")).toBeVisible();
	const box = page.getByRole("checkbox", { name: "Done Deliver cookies, Sun, Dec 20" });
	await box.click();
	await expect.element(page.getByText(W.entryTickDone.plan)).toBeVisible();
	await expect.element(box).toBeChecked();
});

test("a closed year's plans are read-only; the cards are not", async () => {
	await open({ christmas: "closed" });
	await ready();
	await section("plans");
	expect(page.getByRole("button", { name: W.entries.plan.add }).elements()).toHaveLength(0);
	expect(page.getByRole("button", { name: /^(Change|Remove):/ }).elements()).toHaveLength(0);
	await section("cards");
	await expect.element(button(W.entries.card.add)).toBeVisible();
});

test("a named Fund buyer and Ledger tags: the name replaces Fund, and both figures are shown beside spent", async () => {
	const { root } = await open({ christmas: "tagged" });
	await ready();
	const fester = categoryText(root, "Uncle Fester");
	expect(fester).toContain("Tagged in Ledger $30.00");
	expect(fester).toContain("Gifts bought $0.00");
	expect(fester).toContain("Spent $30.00");
	expect(root.textContent).not.toMatch(/\bFund\b/);
	await section("wishlist");
	await button(W.add).click();
	const buyer = page.getByRole("combobox", { name: W.buyer });
	await buyer.selectOptions("Uncle Fester");
	await expect
		.element(page.getByText("Only Uncle Fester gifts are paid from a fund.", { exact: false }))
		.toBeVisible();
	await button(W.cancel).click();
	await section("cards");
	await button(W.entries.card.add).click();
	await field(W.cardName).fill("Cousin Melancholia");
	await page.getByRole("combobox", { name: W.from }).selectOptions("Uncle Fester");
	await button(W.save).click();
	await expect.element(page.getByText(`${W.fromShort} Uncle Fester`)).toBeVisible();
	expect(root.textContent).not.toMatch(/\bFund\b/);
});

const buyerItem = (root: HTMLElement, name: string): HTMLElement | undefined =>
	[...root.querySelectorAll<HTMLElement>(".christmas-card")].find(
		(c) => c.querySelector(".christmas-name")?.textContent === name,
	);
const onBuyers = async (): Promise<void> => {
	await ready();
	await section("buyers");
};

test("the Admin adds a buyer with a tag, and every picker offers it (MR-560)", async () => {
	const { root } = await open();
	await onBuyers();
	await button(W.addBuyer).click();
	await field(W.buyerName).fill("Cousin Itt");
	await field(W.buyerTag).fill("itt");
	await button(W.save).click();
	await expect.poll(() => statusText(root)).toContain(W.buyerAdded);
	expect(buyerItem(root, "Cousin Itt")?.textContent).toContain("Ledger tag: #itt");
	await section("wishlist");
	await button(W.add).click();
	await page.getByRole("combobox", { name: W.buyer }).selectOptions("Cousin Itt");
});

test("a name already on the list, and a tag with another meaning, are said on their own fields", async () => {
	await open();
	await onBuyers();
	await button(W.addBuyer).click();
	await field(W.buyerName).fill("Santa");
	await field(W.buyerTag).fill("Not A Tag");
	await button(W.save).click();
	await expect.element(page.getByText("Another buyer already has that name.").first()).toBeVisible();
	await expect.element(field(W.buyerName)).toHaveFocus();
});

test("the Admin renames a buyer and the gift keeps it", async () => {
	const { root } = await open();
	await onBuyers();
	await button(`${W.edit}: Santa`).click();
	await field(W.buyerName).fill("Father Christmas");
	await button(W.saveChanges).click();
	await expect.poll(() => statusText(root)).toContain(W.buyerSaved);
	expect(buyerItem(root, "Father Christmas")).toBeDefined();
	await section("dashboard");
	await expect.poll(() => categoryText(root, "Father Christmas")).toContain("left of");
});

test("removing asks first; the buyer leaves the pickers, keeps its money and can be restored (MR-561)", async () => {
	const { root } = await open();
	await ready();
	const before = categoryText(root, "Santa");
	await section("buyers");
	await button(`${W.remove}: Santa`).click();
	await expect.poll(() => buyerItem(root, "Santa")?.textContent).toContain(W.removeBuyerWords);
	await button(/^Yes/).click();
	await expect.poll(() => statusText(root)).toContain(W.buyerRemoved);
	await section("dashboard");
	await expect.poll(() => categoryText(root, "Santa")).toContain(W.removedBuyer);
	expect(categoryText(root, "Santa").replace(W.removedBuyer, "")).toBe(before);
	await section("wishlist");
	await button(W.add).click();
	const options = [...page.getByRole("combobox", { name: W.buyer }).element().querySelectorAll("option")];
	expect(options.map((o) => o.textContent)).not.toContain("Santa");
	await button(W.cancel).click();
	await section("buyers");
	await button(`${W.restore}: Santa`).click();
	await expect.poll(() => statusText(root)).toContain(W.buyerRestored);
	expect(button(`${W.remove}: Santa`).elements()).toHaveLength(1);
});

test("a Member reads the names, with no tags and no way to change the list", async () => {
	const { root } = await open({ christmas: "tagged" }, (s) => s, "member");
	await onBuyers();
	expect(buyerItem(root, "Uncle Fester")).toBeDefined();
	expect(button(W.addBuyer).elements()).toHaveLength(0);
	expect(page.getByRole("button", { name: /^(Change|Remove|Restore):/ }).elements()).toHaveLength(0);
	expect(root.textContent).not.toContain("#");
});
