import { RECEIPT_GIFT_WORDS, RECEIPT_WORDS } from "@home-budget/core";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import "../../src/pages/receipts/receipts.css";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { PHOTO_MAX_SIDE, prepareReceiptFile } from "../../src/pages/receipts/prepare-file.ts";
import { ReceiptsPage } from "../../src/pages/receipts/ReceiptsPage.tsx";
import { RECEIPTS_WORDS as W } from "../../src/pages/receipts/receipts-words.ts";
import { mount } from "./render.tsx";

/** The page as a person, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	width = 390,
) {
	await page.viewport(width, 844);
	const source = wrap(createMockDataSource({ as: "member", receipts: "list", ...options }));
	const root = mount(<ReceiptsPage source={source} />);
	return { root, source };
}
const heading = (name: string) => page.getByRole("heading", { level: 2, name, exact: true });
const ready = async (): Promise<void> => {
	await expect.element(heading(W.addHeading)).toBeVisible();
};
const button = (name: string | RegExp) => page.getByRole("button", { name });
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const statusText = (root: HTMLElement): string =>
	root.querySelector(".receipts-notice-box")?.textContent ?? "";
const cards = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".receipts-card")];
const picker = (root: HTMLElement): HTMLInputElement => {
	const input = root.querySelector<HTMLInputElement>('input[type="file"]');
	if (input === null) throw new Error("no file picker");
	return input;
};
const focused = (): string =>
	document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent.trim() ?? "";

/** A real photo of the given size, drawn here. */
async function photo(width: number, height: number): Promise<File> {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	canvas.getContext("2d")?.fillRect(0, 0, width / 2, height);
	const blob = await new Promise<Blob | null>((resolve) => {
		canvas.toBlob(resolve, "image/png");
	});
	if (blob === null) throw new Error("no picture");
	return new File([blob], "slip.png", { type: "image/png" });
}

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
		receipts: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.receipts();
		},
	}));
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await button("Try again").click();
	await ready();
});

test("empty: says so, and offers a photo or typing one in", async () => {
	const { root } = await open({ receipts: "empty" });
	await ready();
	await expect.element(heading(W.emptyTitle)).toBeVisible();
	await expect.element(page.getByLabelText(W.file)).toBeVisible();
	expect(picker(root).accept).toBe("image/*,application/pdf");
	await expect.element(button(W.type)).toBeVisible();
});

test("list: the ones to check come first, with what doesn't add up in words", async () => {
	const { root } = await open();
	await ready();
	await expect.element(heading(W.toCheck)).toBeVisible();
	await expect.element(heading(W.saved)).toBeVisible();
	expect(cards(root).map((c) => c.querySelector("h3")?.textContent)).toEqual([
		"Crypt Hardware",
		"Spooky Toys",
		"Old Apothecary",
	]);
	await expect.element(page.getByText(/The lines and tax add up to \$15\.00, \$3\.99 less/)).toBeVisible();
	await expect.element(page.getByText(/Paid by: .*Spooky Toys/)).toBeVisible();
	await expect.element(page.getByText("Receipt number: ST-204")).toBeVisible();
});

test("with nowhere to keep files, there is no picker, only typing", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		receipts: async () => ({ ...(await source.receipts()), storage: false }),
	}));
	await ready();
	await expect.element(page.getByText(W.noStorage)).toBeVisible();
	expect(root.querySelector('input[type="file"]')).toBeNull();
});

test("a photo is added, read, and opened to be checked; saving it lists it", async () => {
	const { root } = await open({ receipts: "empty" });
	await ready();
	await userEvent.upload(picker(root), await photo(40, 80));
	await expect.element(heading(W.checkHeading)).toBeVisible();
	await expect.element(page.getByText(W.read)).toBeVisible();
	await expect.element(field(W.store)).toHaveValue("Crypt Hardware");
	await expect.element(field(W.number)).toHaveValue("CH-31");
	await expect.element(page.getByRole("img", { name: W.pictureAlt })).toBeVisible();
	await expect.element(page.getByRole("group", { name: "Item 2" })).toBeVisible();
	expect(focused()).toBe(W.checkHeading);
	await button(W.save).click();
	await expect.element(page.getByText(W.savedNotice)).toBeVisible();
	await expect.element(heading(W.saved)).toBeVisible();
	expect(cards(root)).toHaveLength(1);
});

test("a PDF is offered to download rather than drawn", async () => {
	const { root } = await open({ receipts: "empty" });
	await ready();
	await userEvent.upload(picker(root), new File(["%PDF-1.4 x"], "slip.pdf", { type: "application/pdf" }));
	const link = page.getByRole("link", { name: W.pdfLink });
	await expect.element(link).toBeVisible();
	await expect.element(link).toHaveAttribute("download", "receipt.pdf");
	expect(root.querySelector("img.receipts-picture")).toBeNull();
});

test("a file that is neither is refused in words", async () => {
	const { root } = await open();
	await ready();
	// The picker's `accept` is a hint only: a person can still choose "All files".
	await userEvent.upload(picker(root), new File(["hello"], "note.txt", { type: "text/plain" }));
	await expect.poll(() => statusText(root)).toContain("isn't a photo or a PDF");
	expect(root.querySelector(".receipts-form")).toBeNull();
});

test("typing one in: every mistake is listed and linked, then fixed and saved", async () => {
	const { root } = await open({ receipts: "empty" });
	await ready();
	await button(W.type).click();
	await expect.element(heading(W.typeHeading)).toBeVisible();
	await button(W.saveTyped).click();
	const summary = page.getByRole("group", { name: /There is a problem/ });
	await expect.element(summary).toBeVisible();
	await expect.element(summary.getByRole("link", { name: RECEIPT_WORDS.total })).toBeVisible();
	await expect.element(summary).toHaveFocus();
	await summary.getByRole("link", { name: RECEIPT_WORDS.date }).click();
	expect(document.activeElement?.getAttribute("type")).toBe("date");
	await field(W.store).fill("Night Market");
	await page.getByLabelText(W.date, { exact: true }).fill("2026-12-01");
	await field(W.total).fill("5.00");
	await button(W.saveTyped).click();
	await expect.element(page.getByText(W.savedNotice)).toBeVisible();
	expect(cards(root)).toHaveLength(1);
});

test("items are added and removed, each in its own group, and focus follows", async () => {
	await open({ receipts: "empty" });
	await ready();
	await button(W.type).click();
	await button(W.addLine).click();
	const second = page.getByRole("group", { name: "Item 2" });
	await expect.element(second.getByRole("textbox", { name: W.lineText })).toHaveFocus();
	await button("Remove item 2").click();
	await expect.element(second).not.toBeInTheDocument();
	await expect.element(button(W.addLine)).toHaveFocus();
	await button("Remove item 1").click();
	await expect.element(page.getByText(W.noLines)).toBeVisible();
});

test("lines that don't add up are flagged as you type, and need the box to save", async () => {
	await open({ receipts: "empty" });
	await ready();
	await button(W.type).click();
	await field(W.store).fill("Night Market");
	await page.getByLabelText(W.date, { exact: true }).fill("2026-12-01");
	await field(W.total).fill("5.00");
	await field(W.lineText).fill("Candle");
	await field(W.linePrice).fill("4.00");
	await expect
		.element(page.getByText(/add up to \$4\.00, \$1\.00 less than the total of \$5\.00/))
		.toBeVisible();
	await button(W.saveTyped).click();
	await expect.element(page.getByText(RECEIPT_WORDS.gap)).toBeVisible();
	const box = page.getByRole("checkbox", { name: W.gapAccept });
	await expect.element(box).toHaveFocus();
	await box.click();
	await button(W.saveTyped).click();
	await expect.element(page.getByText(W.savedNotice)).toBeVisible();
});

test("the charge picker puts the likely one first and keeps the pick", async () => {
	await open();
	await ready();
	await button(/^Check it: Crypt Hardware/).click();
	const select = page.getByRole("combobox", { name: W.charge });
	await expect.element(select).toBeVisible();
	await expect.element(select).toHaveValue("");
	await expect
		.element(page.getByRole("option", { name: /^Looks like it: .*Crypt Hardware/ }))
		.toBeInTheDocument();
	await select.selectOptions("charge-hardware");
	await button(W.save).click();
	await expect.element(page.getByText(/Paid by: .*Crypt Hardware/)).toBeVisible();
});

test("changing a saved one, then Cancel, returns focus to its button", async () => {
	await open();
	await ready();
	await button(/^Change: Spooky Toys/).click();
	await expect.element(heading(W.changeHeading)).toBeVisible();
	await expect.element(button(W.saveChanges)).toBeVisible();
	await button(W.cancel).click();
	await expect.element(button(/^Change: Spooky Toys/)).toHaveFocus();
});

test("remove asks first; Keep it returns to Remove, and Yes takes it away", async () => {
	const { root } = await open();
	await ready();
	await button(/^Remove: Spooky Toys/).click();
	await expect.element(page.getByText(W.removeAsk)).toBeVisible();
	await expect.element(button(/^Keep it: Spooky Toys/)).toHaveFocus();
	await button(/^Keep it: Spooky Toys/).click();
	await expect.element(button(/^Remove: Spooky Toys/)).toHaveFocus();
	await button(/^Remove: Spooky Toys/).click();
	await button(/^Yes, remove it: Spooky Toys/).click();
	await expect.element(page.getByText(W.removed)).toBeVisible();
	expect(cards(root)).toHaveLength(2);
});

test("one nobody has read offers to have it read", async () => {
	let down = true;
	const { root } = await open({ receipts: "empty" }, (source) => ({
		...source,
		readReceipt: (id, body) =>
			down
				? Promise.resolve({ kind: "resting", message: "Resting for today." })
				: source.readReceipt(id, body),
	}));
	await ready();
	await userEvent.upload(picker(root), await photo(10, 10));
	await expect.element(page.getByText("Resting for today.")).toBeVisible();
	await button(W.cancel).click();
	down = false;
	await button(/^Have Bob read it/).click();
	await expect.element(field(W.store)).toHaveValue("Crypt Hardware");
});

test("a list that can't be read after a save says so, with a button to read it again", async () => {
	let down = false;
	await open({}, (source) => ({
		...source,
		receipts: () => (down ? Promise.reject(new Error("no")) : source.receipts()),
	}));
	await ready();
	await button(/^Check it: Crypt Hardware/).click();
	down = true;
	await button(W.save).click();
	await expect.element(page.getByText(W.staleList)).toBeVisible();
	down = false;
	await button(W.refreshList).click();
	await expect.element(page.getByText(W.staleList)).not.toBeInTheDocument();
});

test("fits 320px with nothing scrolling sideways, and every control is at least 44px tall", async () => {
	const { root } = await open({}, (s) => s, 320);
	await ready();
	const fits = (): boolean => document.documentElement.scrollWidth <= 320;
	const tall = (): number[] =>
		[...root.querySelectorAll<HTMLElement>("button, input:not([type='checkbox']), select")]
			.filter((el) => el.offsetParent !== null)
			.map((el) => el.getBoundingClientRect().height)
			.filter((height) => height < 44);
	expect(fits()).toBe(true);
	expect(tall()).toEqual([]);
	await button(/^Check it: Crypt Hardware/).click();
	await expect.element(heading(W.checkHeading)).toBeVisible();
	expect(fits()).toBe(true);
	expect(tall()).toEqual([]);
});

test("a big photo is drawn smaller and sent as a new JPEG; a broken one is said", async () => {
	const ready = await prepareReceiptFile(await photo(3000, 4000));
	if (!ready.ok) throw new Error(ready.message);
	expect(ready.type).toBe("image/jpeg");
	const picture = await createImageBitmap(
		new Blob([Uint8Array.from(atob(ready.data), (c) => c.charCodeAt(0))], { type: "image/jpeg" }),
	);
	expect([picture.width, picture.height]).toEqual([1500, PHOTO_MAX_SIDE]);
	const broken = new File(["not a picture"], "x.jpg", { type: "image/jpeg" });
	expect(await prepareReceiptFile(broken)).toEqual({ ok: false, message: W.fileUnreadable });
});

/* Marking gifts bought from a receipt (MR-507). */

const giftsButton = () => button(/^Mark gifts bought: Spooky Toys/);
const item = (n: 1 | 2) => page.getByRole("group", { name: n === 1 ? /^Item 1: / : /^Item 2: / });
const pickIn = (n: 1 | 2) => item(n).getByRole("combobox", { name: W.giftPick });
const priceIn = (n: 1 | 2) => item(n).getByRole("textbox", { name: W.giftPrice });
const openGifts = async (
	options: MockOptions = {},
	wrap?: (source: DataSource) => DataSource,
	width = 390,
) => {
	const opened = await open({ christmas: "list", ...options }, wrap, width);
	await ready();
	await giftsButton().click();
	await expect.element(heading(W.giftsHeading)).toBeVisible();
	return opened;
};

test("gifts: only a saved receipt with items offers it", async () => {
	await open({ christmas: "list" });
	await ready();
	await expect.element(giftsButton()).toBeVisible();
	await expect.element(button(/^Mark gifts bought: Old Apothecary/)).toBeVisible();
	await expect.element(button(/^Mark gifts bought: Crypt Hardware/)).not.toBeInTheDocument();
});

test("gifts: pick one, its price is filled in, mark it, and the Christmas list has it bought", async () => {
	const { root, source } = await openGifts();
	await expect.element(pickIn(2)).toBeVisible();
	await expect.poll(() => focused()).toBe(W.giftsHeading);
	expect(root.querySelector<HTMLElement>(".receipts-main")?.hidden).toBe(true);
	// No price is asked for until a gift is picked.
	await expect.element(priceIn(1)).not.toBeInTheDocument();
	await pickIn(1).selectOptions("xmas-2");
	await expect.element(priceIn(1)).toHaveValue("23.83");
	await button(W.giftsSave).click();
	await expect.poll(() => statusText(root)).toContain("Marked 1 gift bought.");
	await expect.element(page.getByRole("link", { name: W.christmasLink })).toBeVisible();
	await expect.element(heading(W.saved)).toBeVisible();
	expect((await source.christmas()).gifts.find((g) => g.id === "xmas-2")).toMatchObject({
		actualCents: 2_383,
		store: "Spooky Toys",
	});
	await giftsButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.giftsMarkedHeading })).toBeVisible();
	await expect.element(page.getByText("Wednesday: Black velvet cloak, $23.83")).toBeVisible();
});

test("gifts: a receipt whose every item has its gift says so", async () => {
	await openGifts();
	await pickIn(1).selectOptions("xmas-2");
	await pickIn(2).selectOptions("xmas-4");
	await button(W.giftsSave).click();
	await giftsButton().click();
	await expect.element(page.getByText(W.giftsAllMarked)).toBeVisible();
	await expect.element(page.getByRole("combobox", { name: W.giftPick })).not.toBeInTheDocument();
});

test("gifts: nothing picked is said on the first item; two mistakes are listed and linked", async () => {
	await openGifts();
	await button(W.giftsSave).click();
	await expect.element(item(1).getByText(RECEIPT_GIFT_WORDS.none)).toBeVisible();
	await expect.element(pickIn(1)).toHaveFocus();
	await pickIn(1).selectOptions("xmas-2");
	await pickIn(2).selectOptions("xmas-2");
	await priceIn(1).fill("nope");
	await button(W.giftsSave).click();
	const summary = page.getByRole("group", { name: /There is a problem/ });
	await expect.element(summary).toHaveFocus();
	await summary.getByRole("link", { name: `Item 2: ${RECEIPT_GIFT_WORDS.twice}` }).click();
	await expect.element(pickIn(2)).toHaveFocus();
});

test("gifts: Cancel goes back to the receipt's button", async () => {
	await openGifts();
	await button(W.cancel).click();
	await expect.element(heading(W.saved)).toBeVisible();
	await expect.element(giftsButton()).toHaveFocus();
});

test("gifts: reading says so", async () => {
	await openGifts({}, (source) => ({ ...source, receiptGifts: () => new Promise(() => undefined) }));
	await expect.element(page.getByText(W.giftsLoading)).toBeVisible();
});

test("gifts: a list that can't be read says so and can be tried again", async () => {
	let down = true;
	await openGifts({}, (source) => ({
		...source,
		receiptGifts: (id) =>
			down ? Promise.reject(new DataSourceError("Can't reach the server.")) : source.receiptGifts(id),
	}));
	await expect.element(page.getByText(W.giftsFailed)).toBeVisible();
	down = false;
	await button(W.giftsRetry).click();
	await expect.element(pickIn(1)).toBeVisible();
});

test("gifts: a closed season says why, with the way back", async () => {
	await openGifts({ christmas: "closed" });
	await expect.element(page.getByText("Christmas 2026 is closed, so its gifts can't change.")).toBeVisible();
	await button(W.giftsBack).click();
	await expect.element(heading(W.saved)).toBeVisible();
});

test("gifts: an empty Christmas list says there is nothing to mark", async () => {
	await openGifts({ christmas: "empty" });
	await expect.element(page.getByText(W.giftsNone(2026))).toBeVisible();
	await expect.element(page.getByRole("link", { name: W.christmasLink })).toBeVisible();
	await button(W.giftsBack).click();
});

test("gifts: fits 320px with nothing scrolling sideways, and every control is at least 44px tall", async () => {
	const { root } = await openGifts({}, undefined, 320);
	await pickIn(1).selectOptions("xmas-2");
	await expect.element(priceIn(1)).toBeVisible();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
	const short = [...root.querySelectorAll<HTMLElement>("button, input, select, a")]
		.filter((el) => el.offsetParent !== null)
		.map((el) => el.getBoundingClientRect().height)
		.filter((height) => height < 44);
	expect(short).toEqual([]);
});
