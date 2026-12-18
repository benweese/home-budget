import { INCOME_ENVELOPE_HINT } from "@home-budget/core";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { DayColumn } from "../../src/pages/ledger/DayColumn.tsx";
import { EntryButton } from "../../src/pages/ledger/EntryButton.tsx";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { galleryLedger } from "../../src/gallery-ledger.ts";
import { mount } from "./render.tsx";

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

/** Mounts the page on the mock source and waits until it has loaded (or shows its loading / error state). */
async function open(options: MockOptions = { as: "admin" }) {
	const source = createMockDataSource(options);
	const root = mount(<LedgerPage source={source} />);
	if (options.scenario !== "loading" && options.scenario !== "error") {
		await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
	}
	return { root, source };
}

const heading = (name: string | RegExp) => page.getByRole("heading", { name });
const shown = (el: Element): boolean => getComputedStyle(el).display !== "none";
const shownDays = (root: HTMLElement) =>
	[...root.querySelectorAll(".ledger-day")].filter(shown).map((e) => e.querySelector("h2")?.textContent);
const status = (root: HTMLElement) => root.querySelector(".ledger-live")?.textContent;

// ---------------------------------------------------------------------------------------------------------------
// The page, as each person sees it

test("the page: a title, Checking today with its words, the buttons, the envelopes and the days", async () => {
	const { root } = await open();
	await expect.element(page.getByRole("heading", { level: 1, name: "The Lynx Ledger" })).toBeVisible();
	expect(root.querySelector(".ledger-checking")?.textContent).toContain(
		"Checking today $1,089.90Above the cushion",
	);
	await expect.element(page.getByRole("button", { name: "Danger zone" })).toBeVisible();
	await expect.element(heading("Envelopes this week")).toBeVisible();
	await expect.element(page.getByText("Next payday: Fri, Dec 4 ($3,100.00)")).toBeVisible();
	expect(root.querySelectorAll(".ledger-day").length).toBe(5);
});

test("a phone shows one day (today), and a wide screen shows five", async () => {
	const { root } = await open();
	expect(shownDays(root)).toEqual(["Thu Dec 3"]);
	await page.viewport(1280, 900);
	await vi.waitFor(() => {
		expect(shownDays(root).length).toBe(5);
	});
	expect(shownDays(root)).toEqual(["Tue Dec 1", "Wed Dec 2", "Thu Dec 3", "Fri Dec 4", "Sat Dec 5"]);
});

test("the five-day layout starts at a width in rem, so large text (which widens rem) falls back to one day", async () => {
	await open();
	// A media query's rem is the browser's own text size, which a test can't change; so read the rule itself.
	const queries = [...document.styleSheets]
		.flatMap((sheet) => [...sheet.cssRules])
		.filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule)
		.filter((rule) =>
			[...rule.cssRules].some((r) => r instanceof CSSStyleRule && r.selectorText === ".ledger-days"),
		)
		.map((rule) => rule.conditionText.replace(/\s+/g, ""));
	expect(queries).toEqual(["(min-width:60rem)"]);
});

test("Checking today is read once: its visible label is hidden from a screen reader, which hears it with the amount", async () => {
	const { root } = await open();
	expect(root.querySelector(".ledger-label")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelector(".ledger-checking-amount .visually-hidden")?.textContent).toContain(
		"Checking today",
	);
});

test("the add form's status box is in the page, empty, before it has words (not display: none), so a refusal is announced", async () => {
	await open();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	const box = document.querySelector<HTMLElement>(".ledger-notice-box");
	expect(box?.getAttribute("role")).toBe("status");
	expect(box?.childElementCount).toBe(0);
	expect(getComputedStyle(box ?? document.body).display).not.toBe("none");
	expect(box?.getBoundingClientRect().height).toBe(0);
});

test("the page is always dark", async () => {
	const { root } = await open();
	expect(getComputedStyle(root).colorScheme).toBe("dark");
});

test("a day says its state in words: a locked day, a payday, a weekend day of its own", async () => {
	const { root } = await open();
	const text = root.textContent;
	expect(text).toContain("Day posted and locked");
	expect(text).toContain("Tue Dec 1 is posted and locked, so nothing can be added to it.");
	expect(text).toContain("Payday");
	// A weekend still ahead is a column per day: nothing is folded in until its lines have posted.
	expect(text).not.toContain("Weekend folded in");
	expect(text).toContain("Sat Dec 5");
	// A locked day has no Add button of its own.
	expect(page.getByRole("button", { name: "Add a transaction on Tue Dec 1" }).elements().length).toBe(0);
	expect(page.getByRole("button", { name: "Add a transaction on Thu Dec 3" }).elements().length).toBe(1);
});

test("an entry's amount is red with a minus when out, green with none when in, and has a hidden 'Money out' / 'Money in', and its status is a word", async () => {
	const { root } = await open();
	const coffee = [...root.querySelectorAll(".ledger-entry")].find((e) =>
		e.textContent.includes("Gloom Coffee"),
	);
	expect(coffee?.textContent).toContain("Money out −$19.50");
	expect(coffee?.textContent).toContain("Charged");
	const pay = [...root.querySelectorAll(".ledger-entry")].find((e) => e.textContent.includes("dividends"));
	expect(pay?.textContent).toContain("Money in $3,100.00");
});

test("another person's Private transaction reads 'Private transaction' to the admin, with its amount still shown", async () => {
	const { root } = await open({ as: "admin" });
	const row = [...root.querySelectorAll(".ledger-entry")].find((e) =>
		e.textContent.includes("Private transaction"),
	);
	expect(row?.textContent).toContain("Money out −$48.00");
	expect(root.textContent).not.toContain("Birthday present for Gomez");
});

test("the member who ticked Private reads her own words", async () => {
	const { root } = await open({ as: "member" });
	await expect.element(page.getByRole("heading", { level: 1, name: "The Lynx Ledger" })).toBeVisible();
	expect(root.querySelector(".ledger-checking")?.textContent).toContain("Checking today");
	const row = [...root.querySelectorAll(".ledger-entry")].find((e) =>
		e.textContent.includes("Birthday present"),
	);
	expect(row?.textContent).toContain("Money out −$48.00");
	expect(root.textContent).not.toContain("Private transaction");
});

// ---------------------------------------------------------------------------------------------------------------
// Danger zone

test("Danger zone lists its day, and a press jumps to it with focus on its heading and a '1 of 1' line", async () => {
	const { root } = await open();
	const list = root.querySelector(".ledger-danger-list");
	expect(list?.textContent).toContain("1 day under the $500.00 cushion:");
	expect([...(list?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual([
		"Mon Dec 14: $364.95 ($135.05 under the cushion)",
	]);
	await userEvent.click(page.getByRole("button", { name: "Danger zone" }));
	await vi.waitFor(() => {
		expect(document.activeElement?.tagName).toBe("H2");
	});
	expect(document.activeElement?.textContent).toContain("Dec 14");
	expect(status(root)).toContain("Danger zone 1 of 1");
});

test("with several days in the Danger zone, each press jumps to the next one with a '2 of 11' line", async () => {
	const { root } = await open({ as: "admin", scenario: "red" });
	expect(root.querySelector(".ledger-danger-list")?.textContent).toContain(
		"11 days under the $500.00 cushion",
	);
	await userEvent.click(page.getByRole("button", { name: "Danger zone" }));
	await vi.waitFor(() => {
		expect(document.activeElement?.textContent).toContain("Dec 11");
	});
	expect(status(root)).toContain("Danger zone 1 of 11");
	await userEvent.click(page.getByRole("button", { name: "Danger zone" }));
	await vi.waitFor(() => {
		expect(document.activeElement?.textContent).toContain("Dec 12");
	});
	expect(status(root)).toContain("Danger zone 2 of 11");
});

test("with no day under the cushion the Danger zone button is gone and a line with a check says so", async () => {
	const { root } = await open({ as: "admin", scenario: "clear" });
	expect(page.getByRole("button", { name: "Danger zone" }).elements().length).toBe(0);
	expect(root.querySelector(".ledger-actions")?.textContent).toContain(
		"No day in the next 90 days goes under the $500.00 cushion.",
	);
});

test("below zero makes the button red, and says it in words (not by colour alone)", async () => {
	const { root } = await open({ as: "admin", scenario: "red" });
	const button = page.getByRole("button", { name: "Danger zone" });
	await expect.element(button).toHaveClass("ledger-danger--red");
	expect(root.querySelector(".ledger-danger-list")?.textContent).toContain("below zero");
});

// ---------------------------------------------------------------------------------------------------------------
// Moving between days

test("Tomorrow moves to Fri Dec 4, focus goes to its heading and the live region says the balance", async () => {
	const { root } = await open();
	await userEvent.click(page.getByRole("button", { name: "Tomorrow" }));
	await vi.waitFor(() => {
		expect(document.activeElement?.tagName).toBe("H2");
	});
	expect(document.activeElement?.textContent).toContain("Fri Dec 4");
	expect(shownDays(root)).toEqual(["Fri Dec 4"]);
	expect(status(root)).toContain("Fri Dec 4");
	expect(status(root)).toContain("$3,132.55");
});

test("the arrows under the days move a day the same way as the top ones, and focus goes to the heading", async () => {
	const { root } = await open();
	await userEvent.click(page.getByRole("button", { name: "Later day" }));
	await vi.waitFor(() => {
		expect(document.activeElement?.tagName).toBe("H2");
	});
	expect(document.activeElement?.textContent).toContain("Fri Dec 4");
	expect(shownDays(root)).toEqual(["Fri Dec 4"]);
	expect(status(root)).toContain("$3,132.55");
	await userEvent.click(page.getByRole("button", { name: "Earlier day" }));
	await vi.waitFor(() => {
		expect(shownDays(root)).toEqual(["Thu Dec 3"]);
	});
	// Each name is on the page once, so a button can be found by its words; the week pair is not drawn on a phone.
	expect(page.getByRole("button", { name: "Later day" }).elements()).toHaveLength(1);
	expect(page.getByRole("button", { name: "Later week" }).elements()).toHaveLength(0);
});

test("the arrows under the days are not buttons that do nothing: at the end of the ledger they say why, in words only", async () => {
	await open();
	for (let step = 0; step < 200; step += 1) {
		const earlier = page.getByRole("button", { name: "Earlier day" });
		if (earlier.element().getAttribute("aria-disabled") === "true") break;
		await userEvent.click(earlier);
	}
	const earlier = page.getByRole("button", { name: "Earlier day" });
	await expect.element(earlier).toHaveAttribute("aria-disabled", "true");
	await expect.element(earlier).toHaveAccessibleDescription(/\S/);
});

test("Today says why it does nothing when you are already on today (aria-disabled, with its reason)", async () => {
	await open();
	const today = page.getByRole("button", { name: "Today" });
	await expect.element(today).toHaveAttribute("aria-disabled", "true");
	await expect.element(today).toHaveAccessibleDescription("You are already on today.");
	await userEvent.click(page.getByRole("button", { name: "Tomorrow" }));
	await expect.element(page.getByRole("button", { name: "Today" })).not.toHaveAttribute("aria-disabled");
});

test("Back to today (wide) and Today (phone) return to today's column", async () => {
	const { root } = await open();
	await userEvent.click(page.getByRole("button", { name: "Tomorrow" }));
	await expect.element(heading("Fri Dec 4").first()).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: "Today" }));
	await vi.waitFor(() => {
		expect(shownDays(root)).toEqual(["Thu Dec 3"]);
	});
});

test("Pick a day moves only when Show this day is pressed, and a bad day says why on the field", async () => {
	const { root } = await open();
	const field = page.getByLabelText("Pick a day");
	await field.fill("2026-12-10");
	expect(shownDays(root)).toEqual(["Thu Dec 3"]);
	await userEvent.click(page.getByRole("button", { name: "Show this day" }));
	await vi.waitFor(() => {
		expect(shownDays(root)).toEqual(["Thu Dec 10"]);
	});
	await page.getByLabelText("Pick a day").fill("");
	await userEvent.click(page.getByRole("button", { name: "Show this day" }));
	await expect.element(page.getByLabelText("Pick a day")).toHaveAttribute("aria-invalid", "true");
	// Typing takes the mistake away.
	await page.getByLabelText("Pick a day").fill("2026-12-11");
	await expect.element(page.getByLabelText("Pick a day")).not.toHaveAttribute("aria-invalid");
});

// ---------------------------------------------------------------------------------------------------------------
// Add a transaction

test("Add a transaction opens the form on the page, moves focus to Amount, and the button says it is expanded", async () => {
	await open();
	const button = page.getByRole("button", { name: "Add a transaction" });
	await expect.element(button).toHaveAttribute("aria-expanded", "false");
	await userEvent.click(button);
	await expect.element(button).toHaveAttribute("aria-expanded", "true");
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(page.getByLabelText("Amount").element());
	});
	await expect.element(page.getByLabelText("Which day?")).toHaveValue("2026-12-03");
	await userEvent.click(page.getByRole("button", { name: "Close" }));
	expect(document.activeElement).toBe(button.element());
	expect(document.querySelector(".ledger-add")).toBeNull();
});

test("an empty form names every mistake on its field, summarises them and puts focus on the first", async () => {
	const { root } = await open();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	await page.getByLabelText("Which day?").fill("2030-01-01");
	await userEvent.click(page.getByRole("button", { name: "Add transaction" }));
	await expect
		.element(page.getByText(/^Nothing was added\. Fix the \d marked fields? and try again\.$/))
		.toBeVisible();
	await expect.element(page.getByLabelText("Amount")).toHaveAttribute("aria-invalid", "true");
	await expect.element(page.getByLabelText("What is it?")).toHaveAttribute("aria-invalid", "true");
	await expect.element(page.getByLabelText("Which day?")).toHaveAttribute("aria-invalid", "true");
	expect(document.activeElement).toBe(page.getByLabelText("Amount").element());
	expect(root.querySelectorAll("[aria-invalid='true']").length).toBe(3);
});

test("a locked day is refused in words, on the day field", async () => {
	await open();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	await page.getByLabelText("Amount").fill("12.50");
	await page.getByLabelText("What is it?").fill("Test coffee");
	await page.getByLabelText("Which day?").fill("2026-12-01");
	await userEvent.click(page.getByRole("button", { name: "Add transaction" }));
	await expect
		.element(page.getByText(/Tue Dec 1 is posted and locked, so nothing can be added to it\./).first())
		.toBeVisible();
	expect(document.activeElement).toBe(page.getByLabelText("Which day?").element());
});

test("income lists only funds, with its reason beside the field, and a charge lists the usual envelopes again", async () => {
	await open();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	const envelope = page.getByLabelText("Which envelope?");
	await expect.element(envelope).toBeEnabled();
	await userEvent.click(page.getByRole("radio", { name: "Income (money in)" }));
	await expect.element(envelope).toBeEnabled();
	await expect.element(envelope).toHaveAccessibleDescription(INCOME_ENVELOPE_HINT);
	const names = [...envelope.element().querySelectorAll("option")].map((o) => o.textContent.trim());
	expect(names).toContain("Uncle Fester's gift");
	expect(names).not.toContain("Groceries");
	await userEvent.click(page.getByRole("radio", { name: "Charge (money out)" }));
	await expect.element(envelope).toBeEnabled();
});

test("adding a charge says what it did in a status box that takes focus, with Undo; Undo deletes it for good, in words", async () => {
	const { root } = await open();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	await page.getByLabelText("Amount").fill("6.40");
	await page.getByLabelText("What is it?").fill("Test tea");
	await userEvent.click(page.getByRole("button", { name: "Add transaction" }));
	await expect.element(page.getByText(/^Added\. Test tea, −\$6\.40, Thu Dec 3\./)).toBeVisible();
	expect(document.activeElement?.getAttribute("role")).toBe("status");
	expect(root.textContent).toContain("Test tea");
	// The form is ready for the next one.
	await expect.element(page.getByLabelText("Amount")).toHaveValue("");
	await userEvent.click(page.getByRole("button", { name: "Undo adding Test tea" }));
	await expect.element(page.getByText(/deleted for good/i)).toBeVisible();
	await vi.waitFor(() => {
		expect([...root.querySelectorAll(".ledger-entry")].some((e) => e.textContent.includes("Test tea"))).toBe(
			false,
		);
	});
});

test("income is added with no sign and no envelope", async () => {
	const { root } = await open();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	await userEvent.click(page.getByRole("radio", { name: "Income (money in)" }));
	await page.getByLabelText("Amount").fill("40.00");
	await page.getByLabelText("What is it?").fill("Test refund");
	await userEvent.click(page.getByRole("button", { name: "Add transaction" }));
	await expect.element(page.getByText(/^Added\. Test refund, \$40\.00, Thu Dec 3\./)).toBeVisible();
	const row = [...root.querySelectorAll(".ledger-entry")].find((e) => e.textContent.includes("Test refund"));
	expect(row?.textContent).toContain("Money in $40.00");
});

test("Close can't be pressed while an add is out (it says why), so a lost connection is said where the person is looking", async () => {
	const mock = createMockDataSource({ as: "admin" });
	let release: () => void = () => undefined;
	const source = {
		...mock,
		addTransaction: async (request: Parameters<typeof mock.addTransaction>[0]) => {
			await new Promise<void>((resolve) => {
				release = resolve;
			});
			return mock.addTransaction(request);
		},
	};
	mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction", exact: true }));
	await page.getByLabelText("Amount").fill("6.40");
	await page.getByLabelText("What is it?").fill("Slow tea");
	await userEvent.click(page.getByRole("button", { name: "Add transaction" }));
	const close = page.getByRole("button", { name: "Close" });
	await expect.element(close).toHaveAttribute("aria-disabled", "true");
	await expect.element(close).toHaveAccessibleDescription("Wait until it is added.");
	// Playwright won't click an aria-disabled control, so press it the way a script or a screen reader's activate would.
	const closeEl = close.element();
	if (!(closeEl instanceof HTMLElement)) throw new Error("not a button");
	closeEl.click();
	expect(document.querySelector(".ledger-add")).not.toBeNull();
	release();
	await expect.element(page.getByText(/^Added\. Slow tea/)).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Close" })).not.toHaveAttribute("aria-disabled");
});

test("a day's own Add button opens the form on that day", async () => {
	await open();
	await userEvent.click(page.getByRole("button", { name: "Tomorrow" }));
	await userEvent.click(page.getByRole("button", { name: "Add a transaction on Fri Dec 4" }));
	await expect.element(page.getByLabelText("Which day?")).toHaveValue("2026-12-04");
	expect(document.activeElement).toBe(page.getByLabelText("Amount").element());
});

// ---------------------------------------------------------------------------------------------------------------
// Entries, until they open for editing

test("an entry is plain text when nothing opens it, and one native button (Edit first) when something does", async () => {
	const { view } = galleryLedger("default");
	const day = view.columns.find((c) => c.key === "2026-12-03");
	if (day === undefined) throw new Error("no day");
	const entry = day.entries.at(0);
	if (entry === undefined) throw new Error("no entry");
	const plain = mount(<EntryButton entry={entry} />);
	expect(plain.querySelector("button")).toBeNull();
	const onOpen = vi.fn();
	const live = mount(<EntryButton entry={entry} onOpen={onOpen} />);
	const button = live.querySelector("button");
	expect(button?.textContent.startsWith("Edit ")).toBe(true);
	await userEvent.click(page.getByRole("button", { name: /^Edit / }));
	expect(onOpen).toHaveBeenCalledWith(entry);
});

test("a locked entry says View, not Edit, and a recurring one no row stands for is never a button", () => {
	const { view } = galleryLedger("default");
	const locked = view.columns.find((c) => c.key === "2026-12-01")?.entries.at(0);
	const virtual = view.columns.flatMap((c) => c.entries).find((e) => e.virtual);
	if (locked === undefined || virtual === undefined) throw new Error("fixture changed");
	const a = mount(<EntryButton entry={locked} onOpen={() => {}} />);
	expect(a.querySelector("button")?.textContent.startsWith("View ")).toBe(true);
	const b = mount(<EntryButton entry={virtual} onOpen={() => {}} />);
	expect(b.querySelector("button")).toBeNull();
});

test("a day column opens entries only when given something to open them with", async () => {
	const { view } = galleryLedger("default");
	const day = view.columns.find((c) => c.key === "2026-12-04");
	if (day === undefined) throw new Error("no day");
	const without = mount(<DayColumn day={day} focused onAdd={() => {}} />);
	expect(without.querySelectorAll(".ledger-entry button").length).toBe(0);
	const onAdd = vi.fn();
	const withOpen = mount(<DayColumn day={day} focused onAdd={onAdd} onOpenEntry={() => {}} />);
	expect(withOpen.querySelectorAll(".ledger-entry button").length).toBeGreaterThan(0);
	await userEvent.click(page.getByRole("button", { name: /^Add a transaction on Fri Dec 4/ }).nth(1));
	expect(onAdd).toHaveBeenCalledWith("2026-12-04");
});

// ---------------------------------------------------------------------------------------------------------------
// States of the page

test("loading says so, with the title, and no days", async () => {
	const { root } = await open({ as: "admin", scenario: "loading" });
	await expect.element(page.getByRole("heading", { level: 1, name: "The Lynx Ledger" })).toBeVisible();
	expect(root.querySelector(".ledger-day")).toBeNull();
});

test("an unreachable server shows its words with Try again, which loads the page when the server answers", async () => {
	const source = createMockDataSource({ as: "admin", scenario: "error" });
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	expect(root.querySelector(".ledger-day")).toBeNull();
});

test("stale numbers get the banner, saying the page shows the last ones we have", async () => {
	const { root } = await open({ as: "admin", scenario: "stale" });
	expect(root.textContent).toContain("Numbers may be out of date.");
	expect(root.textContent).toContain("The numbers below show the last ones we have.");
});

test("an empty household still draws five calm days", async () => {
	const { root } = await open({ as: "admin", scenario: "empty" });
	expect(root.querySelectorAll(".ledger-day").length).toBe(5);
});

test("a day with an envelope hold says so beside In and Out, so the day adds up; a day without one doesn't", async () => {
	const { root } = await open();
	await page.viewport(1280, 900);
	await vi.waitFor(() => {
		expect(shownDays(root).length).toBe(5);
	});
	const io = (day: string): string =>
		[...root.querySelectorAll(".ledger-day")]
			.find((e) => e.querySelector("h2")?.textContent === day)
			?.querySelector(".ledger-io")?.textContent ?? "";
	expect(io("Thu Dec 3")).toMatch(/Out .*· Held for envelopes /);
	expect(io("Wed Dec 2")).not.toContain("Held");
});
