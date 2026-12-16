import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LookLater } from "../../src/pages/flags/LookLater.tsx";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// "Look at this later" (MR-248 to MR-250): ONE button in the Edit transaction form, its own status line, and the flag it raises on
// the line. The demo starts with one mark: Morticia's, on the Nevermore Pharmacy line of Wed, Dec 2.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(source: DataSource = createMockDataSource({ as: "admin" }), width = 414) {
	await page.viewport(width, 900);
	const root = mount(<LedgerPage source={source} />);
	root.style.paddingInline = "var(--hb-gutter)";
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	return root;
}
/** Shows Wed Dec 2, where the marked line is (a phone shows one day at a time). */
async function showMarkedDay(root: HTMLElement) {
	await page.getByLabelText("Pick a day").fill("2026-12-02");
	await userEvent.click(page.getByRole("button", { name: "Show this day" }));
	await vi.waitFor(() => {
		expect(chips(root)).toContain("Flag: look at this later");
	});
}
const entryButton = (name: string) => page.getByRole("button", { name: new RegExp(`^(Edit|View) ${name}`) }); // eslint-disable-line security/detect-non-literal-regexp -- fixed names in this file
const group = () => page.getByRole("group", { name: "Look at this later" });
const status = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-look-later-status]");
const chips = (root: HTMLElement) =>
	[...root.querySelectorAll(".ledger-flag-summary")].map((e) => e.textContent);

describe("the marked line on the demo", () => {
	test("says 'Flag: look at this later' under the line, with the reason and both answers when opened", async () => {
		const root = await open();
		await showMarkedDay(root);
		const line = [...root.querySelectorAll(".ledger-flag-summary")].find(
			(s) => s.textContent === "Flag: look at this later",
		);
		expect(line?.closest("button")).toBeNull();
		await userEvent.click(page.getByText("Flag: look at this later"));
		await expect
			.element(page.getByText("Morticia marked Nevermore Pharmacy to look at later."))
			.toBeVisible();
		await expect.element(page.getByText("Worth a look").first()).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /^It's fine: Marked to look at later/ }))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /^Remind me in a week: Marked to look at later/ }))
			.toBeVisible();
	});

	test("its Edit form says it is marked and offers to take the mark off, and It's fine does not take the mark off", async () => {
		const root = await open();
		await showMarkedDay(root);
		await userEvent.click(entryButton("Nevermore Pharmacy"));
		await expect.element(group()).toBeVisible();
		await expect.element(page.getByText("Now: marked to look at later.")).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Take the mark off: Nevermore Pharmacy" }))
			.toBeVisible();
		// Answer the flag "It's fine" from the line: the flag is gone, the mark is not.
		await userEvent.click(page.getByText("Flag: look at this later"));
		await userEvent.click(page.getByRole("button", { name: /^It's fine: Marked to look at later/ }));
		await vi.waitFor(() => {
			expect(chips(root)).not.toContain("Flag: look at this later");
		});
		await expect.element(page.getByText("Now: marked to look at later.")).toBeVisible();
		await expect.element(page.getByRole("button", { name: /^Take the mark off/ })).toBeVisible();
	});
});

describe("the Edit transaction form's group", () => {
	test("has one labelled group and ONE button, and the Ledger's list has no mark button of its own", async () => {
		const root = await open();
		expect(page.getByRole("button", { name: /Mark to look at later/ }).elements()).toHaveLength(0);
		await userEvent.click(entryButton("Lurch Hardware"));
		await expect.element(group()).toBeVisible();
		expect(
			page.getByRole("button", { name: /^(Mark to look at later|Take the mark off)/ }).elements(),
		).toHaveLength(1);
		const button = page.getByRole("button", { name: "Mark to look at later: Lurch Hardware" });
		await expect.element(button).toBeVisible();
		// The name starts with the visible words, and the state is in words beside the button.
		expect(button.element().textContent).toBe("Mark to look at later");
		await expect.element(page.getByText("Now: not marked.")).toBeVisible();
		// Its own status line is on the page before it has words, and the button is a native, 44px, type=button one.
		const live = status(root);
		expect(live?.getAttribute("role")).toBe("status");
		expect(live?.textContent).toBe("");
		expect(button.element().getAttribute("type")).toBe("button");
		expect(button.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	});

	test("pressing it marks the line: the status line says so, the words change, focus stays, the flag appears, the line is unchanged", async () => {
		const root = await open();
		await userEvent.click(entryButton("Lurch Hardware"));
		const lineBefore = root.querySelector<HTMLElement>(
			".ledger-entry--open .ledger-entry-button",
		)?.textContent;
		const button = page.getByRole("button", { name: "Mark to look at later: Lurch Hardware" });
		button.element().focus();
		await userEvent.click(button);
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain("Marked to look at later.");
		});
		await expect
			.element(page.getByRole("button", { name: "Take the mark off: Lurch Hardware" }))
			.toBeVisible();
		await expect.element(page.getByText("Now: marked to look at later.")).toBeVisible();
		expect(document.activeElement?.textContent).toBe("Take the mark off");
		await vi.waitFor(() => {
			expect(chips(root).filter((c) => c === "Flag: look at this later")).toHaveLength(2);
		});
		expect(root.querySelector<HTMLElement>(".ledger-entry--open .ledger-entry-button")?.textContent).toBe(
			lineBefore,
		);
		// Taking it off: the flag goes, focus stays on the button.
		await userEvent.click(page.getByRole("button", { name: "Take the mark off: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain("The mark is off.");
		});
		await expect.element(page.getByText("Now: not marked.")).toBeVisible();
		expect(document.activeElement?.textContent).toBe("Mark to look at later");
		await vi.waitFor(() => {
			expect(chips(root).filter((c) => c === "Flag: look at this later")).toHaveLength(1);
		});
	});

	test("a failed press says so in words, changes nothing, and pressing again reuses the request id (one write)", async () => {
		const good = createMockDataSource({ as: "admin" });
		const ids: string[] = [];
		let failNext = true;
		const source: DataSource = {
			...good,
			markEntryForLater: (entryId, marked, requestId) => {
				ids.push(requestId);
				if (failNext) {
					failNext = false;
					return Promise.reject(new DataSourceError("Can't reach the server right now."));
				}
				return good.markEntryForLater(entryId, marked, requestId);
			},
		};
		const root = await open(source);
		await userEvent.click(entryButton("Lurch Hardware"));
		await userEvent.click(page.getByRole("button", { name: "Mark to look at later: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain("Can't reach the server right now.");
		});
		expect(status(root)?.className).toContain("look-later-status--failed");
		await expect.element(page.getByText("Now: not marked.")).toBeVisible();
		await userEvent.click(page.getByRole("button", { name: "Mark to look at later: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain("Marked to look at later.");
		});
		expect(ids).toHaveLength(2);
		expect(ids[1]).toBe(ids[0]);
	});

	test("while a press is on its way the button waits (aria-disabled, still focusable) and a second press does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: () => void = () => undefined;
		const calls: string[] = [];
		const source: DataSource = {
			...good,
			markEntryForLater: async (entryId, marked, requestId) => {
				calls.push(requestId);
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return good.markEntryForLater(entryId, marked, requestId);
			},
		};
		const root = await open(source);
		await userEvent.click(entryButton("Lurch Hardware"));
		const button = page.getByRole("button", { name: "Mark to look at later: Lurch Hardware" });
		await userEvent.click(button);
		await vi.waitFor(() => {
			expect(button.element().getAttribute("aria-disabled")).toBe("true");
		});
		// A busy button is not clickable for a user (Playwright waits for it); a stray click event is ignored all the same.
		const element = button.element();
		if (element instanceof HTMLElement) element.click();
		expect(calls).toHaveLength(1);
		release();
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain("Marked to look at later.");
		});
		expect(
			page
				.getByRole("button", { name: "Take the mark off: Lurch Hardware" })
				.element()
				.getAttribute("aria-disabled"),
		).toBeNull();
	});

	test("a line the Ledger no longer has says so and writes nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		const source: DataSource = {
			...good,
			markEntryForLater: () =>
				Promise.resolve({
					kind: "unknown",
					message: "That transaction isn't on the Ledger any more. Nothing was changed.",
				}),
		};
		const root = await open(source);
		await userEvent.click(entryButton("Lurch Hardware"));
		await userEvent.click(page.getByRole("button", { name: "Mark to look at later: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain("isn't on the Ledger any more");
		});
		await expect.element(page.getByText("Now: not marked.")).toBeVisible();
	});

	test("a Member can mark too", async () => {
		const root = await open(createMockDataSource({ as: "member" }));
		await userEvent.click(entryButton("Lurch Hardware"));
		await userEvent.click(page.getByRole("button", { name: "Mark to look at later: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain("Marked to look at later.");
		});
	});

	test("without the flags (they could not be read) the group is not drawn, and the form is still the form", async () => {
		const good = createMockDataSource({ as: "admin" });
		const root = await open({
			...good,
			flagsSnapshot: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
		});
		await userEvent.click(entryButton("Lurch Hardware"));
		await expect.element(page.getByRole("textbox", { name: "Amount" })).toBeVisible();
		expect(root.querySelector("[data-look-later]")).toBeNull();
	});
});

describe("the group on its own", () => {
	const base = {
		busy: false,
		status: "",
		failed: false,
		lineName: "Graveside Grocer",
		onPress: () => undefined,
	};

	test("names the line in the button and keeps the visible words first", () => {
		const root = mount(<LookLater {...base} marked={false} />);
		const button = root.querySelector("button");
		expect(button?.getAttribute("aria-label")).toBe("Mark to look at later: Graveside Grocer");
		expect(button?.textContent).toBe("Mark to look at later");
		const marked = mount(<LookLater {...base} marked />);
		expect(marked.querySelector("button")?.getAttribute("aria-label")).toBe(
			"Take the mark off: Graveside Grocer",
		);
	});

	test("a failure is words and an icon, not colour alone", () => {
		const root = mount(
			<LookLater
				{...base}
				marked={false}
				failed
				status="Couldn't save the mark, so nothing changed. Try again."
			/>,
		);
		const live = root.querySelector("[data-look-later-status]");
		expect(live?.querySelector("svg, .hb-icon")).not.toBeNull();
		expect(live?.textContent).toContain("Couldn't save the mark");
	});
});

describe.each([320, 402] as const)("at %ipx", (width) => {
	test.each(["100%", "200%", "300%"] as const)(
		"and %s text, nothing in the group sticks out past the screen",
		async (size) => {
			document.documentElement.style.setProperty("font-size", size, "important");
			const root = await open(createMockDataSource({ as: "admin" }), width);
			await showMarkedDay(root);
			await userEvent.click(entryButton("Nevermore Pharmacy"));
			await expect.element(group()).toBeVisible();
			const fieldset = root.querySelector<HTMLElement>("[data-look-later]");
			const right = fieldset?.getBoundingClientRect().right ?? 0;
			expect(right).toBeLessThanOrEqual(window.innerWidth + 1);
			for (const el of fieldset?.querySelectorAll<HTMLElement>("*") ?? []) {
				expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth + 1);
			}
		},
	);
});
