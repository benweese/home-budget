import { addDays, parseIsoDate, type Reminder, type RemindersData } from "@home-budget/core";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { createFlagsController, type FlagsSource } from "../../src/pages/flags/flags-controller.ts";
import { FlagsCard } from "../../src/pages/flags/FlagsCard.tsx";
import { clearDueReminders } from "../../src/pages/reminders/reminders-count.ts";
import { mount } from "./render.tsx";

afterEach(async () => {
	clearDueReminders();
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

const today = parseIsoDate("2026-12-03");
const rem = (id: string, text: string, date: string, done = false): Reminder => ({
	id,
	text,
	date: parseIsoDate(date),
	done,
	createdBy: "morticia",
});

/** The mock household with these reminders (the mock's own day is Thu, Dec 3). */
function withReminders(
	reminders: readonly Reminder[],
	flagsOff = false,
	data: () => Promise<RemindersData> = () => Promise.resolve({ today, reminders }),
): DataSource {
	const source = createMockDataSource({ as: "admin" });
	return {
		...source,
		reminders: data,
		...(flagsOff
			? {
					flagsSnapshot: async () => ({ ...(await source.flagsSnapshot()), flags: [], moreCount: 0 }),
				}
			: {}),
	};
}

async function open(source: FlagsSource, width = 414) {
	await page.viewport(width, 900);
	const flags = createFlagsController(source);
	const root = mount(<FlagsCard flags={flags} />);
	root.style.paddingInline = "var(--hb-gutter)";
	void flags.start();
	void flags.startReminders();
	await vi.waitFor(() => {
		expect(flags.load.value.kind).toBe("ready");
	});
	return { root, flags };
}
const section = () => page.getByRole("region", { name: "Reminders due" });

describe("the Flags card's Reminders due section (MR-475)", () => {
	test("none due: no section, and the flag list is as it was", async () => {
		const { root } = await open(
			withReminders([
				rem("up", "Renew the hearse parking permit", "2026-12-11"),
				rem("done", "Done", "2026-12-01", true),
			]),
		);
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-item")).not.toBeNull();
		});
		expect(root.textContent).not.toContain("Reminders due");
		expect(root.querySelector("a")).toBeNull();
	});

	test("one due today: its words and status, a link to Reminders, below the flags and above nothing else", async () => {
		const { root } = await open(withReminders([rem("a", "Call the crypt insurance guy", "2026-12-03")]));
		await expect.element(section()).toBeVisible();
		await expect.element(page.getByRole("heading", { name: "Reminders due", level: 3 })).toBeVisible();
		const items = section().getByRole("listitem");
		await expect.element(items).toHaveLength(1);
		expect(items.first().element().textContent).toContain("Due today");
		expect(items.first().element().textContent).toContain("Call the crypt insurance guy");
		const link = page.getByRole("link", { name: "Open Reminders" });
		expect(link.element().tagName).toBe("A");
		expect(link.element().getAttribute("href")).toMatch(/^\/reminders(\?|$)/);
		const box = link.element().getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.width).toBeGreaterThanOrEqual(44);
		// Read-only here: no button ticks it off.
		expect(section().element().querySelector("button")).toBeNull();
		// Below the flag list.
		const flagList = root.querySelector(".flag-list");
		const sectionNode = section().element();
		expect(flagList?.compareDocumentPosition(sectionNode)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	});

	test("overdue says by how many days in words, oldest first, and none that are only coming", async () => {
		await open(
			withReminders([
				rem("late", "Cancel the cauldron-polish trial", "2026-11-28"),
				rem("today", "Call the crypt insurance guy", "2026-12-03"),
				rem("up", "Renew the hearse parking permit", "2026-12-11"),
			]),
		);
		const items = section().getByRole("listitem");
		await expect.element(items).toHaveLength(2);
		expect(items.nth(0).element().textContent).toContain("Overdue by 5 days");
		expect(items.nth(0).element().textContent).toContain("Cancel the cauldron-polish trial");
		expect(items.nth(1).element().textContent).toContain("Due today");
		await expect.element(page.getByText("Renew the hearse parking permit")).not.toBeInTheDocument();
	});

	test("more than five: lists five and counts the rest", async () => {
		await open(
			withReminders(
				Array.from({ length: 7 }, (_, i) => rem(`r${String(i)}`, `Thing ${String(i)}`, "2026-12-03")),
			),
		);
		await expect.element(section().getByRole("listitem")).toHaveLength(5);
		await expect.element(page.getByText("And 2 more in Reminders.")).toBeVisible();
	});

	test("no flags but reminders due: the card doesn't claim there is nothing to look at", async () => {
		const { root } = await open(
			withReminders([rem("a", "Call the crypt insurance guy", "2026-12-03")], true),
		);
		await expect.element(section()).toBeVisible();
		await expect.element(page.getByText("No flags to answer.")).toBeVisible();
		expect(root.textContent).not.toContain("Nothing looks off");
	});

	test("no flags and no reminders due: it still says nothing looks off", async () => {
		const { root } = await open(withReminders([], true));
		await expect.element(page.getByText("Nothing looks off.")).toBeVisible();
		expect(root.textContent).not.toContain("Reminders due");
	});

	test("a read that fails shows nothing extra and no error", async () => {
		const { root } = await open(withReminders([], false, () => Promise.reject(new Error("boom"))));
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-item")).not.toBeNull();
		});
		expect(root.textContent).not.toContain("Reminders");
		expect(root.textContent).not.toContain("boom");
		expect(root.querySelector("[role=alert]")).toBeNull();
	});

	test("a read still on its way shows nothing extra, then the section", async () => {
		let release: (data: RemindersData) => void = () => undefined;
		const { root } = await open(
			withReminders(
				[],
				false,
				() =>
					new Promise<RemindersData>((resolve) => {
						release = resolve;
					}),
			),
		);
		expect(root.textContent).not.toContain("Reminders due");
		release({ today, reminders: [rem("a", "Call the crypt insurance guy", "2026-12-03")] });
		await expect.element(section()).toBeVisible();
	});

	test("a source with no reminders shows no section", async () => {
		const full = createMockDataSource({ as: "admin" });
		const without: FlagsSource = {
			flagsSnapshot: () => full.flagsSnapshot(),
			dismissFlag: (id, requestId, until) => full.dismissFlag(id, requestId, until),
			undoDismissFlag: (id, requestId) => full.undoDismissFlag(id, requestId),
			markEntryForLater: (id, marked, requestId) => full.markEntryForLater(id, marked, requestId),
		};
		const { root } = await open(without);
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-item")).not.toBeNull();
		});
		expect(root.textContent).not.toContain("Reminders due");
	});

	test("a reminder due after tomorrow isn't listed even a day early", async () => {
		await open(withReminders([rem("t", "Tomorrow's thing", addDays(today, 1))]));
		await expect.element(page.getByText("Tomorrow's thing")).not.toBeInTheDocument();
	});

	test("320px and 300% text: nothing pushes the card sideways and the link stays 44px tall", async () => {
		document.documentElement.style.fontSize = "300%";
		const { root } = await open(
			withReminders([
				rem("a", "Call the crypt insurance guy about the very long renewal form", "2026-11-28"),
			]),
			320,
		);
		await expect.element(section()).toBeVisible();
		expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
		const box = page.getByRole("link", { name: "Open Reminders" }).element().getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
	});
});

describe("the Social Security estimate reminder in the same section (MR-548)", () => {
	const due = (as: "admin" | "member", reminders: readonly Reminder[] = []): DataSource => ({
		...createMockDataSource({ as, retirement: "due" }),
		reminders: () => Promise.resolve({ today, reminders }),
	});

	test("the admin sees it, with no Reminders link when there is no reminder of their own", async () => {
		const { root } = await open(due("admin"));
		await expect.element(section()).toBeVisible();
		const items = section().getByRole("listitem");
		await expect.element(items).toHaveLength(1);
		expect(items.first().element().textContent).toContain("Due");
		expect(items.first().element().textContent).toContain("Pull Social Security estimates from ssa.gov");
		expect(root.querySelector(".flag-reminders a")).toBeNull();
	});

	test("it is listed first, above the household's own reminders, which keep their link", async () => {
		await open(due("admin", [rem("a", "Call the crypt insurance guy", "2026-12-03")]));
		const items = section().getByRole("listitem");
		await expect.element(items).toHaveLength(2);
		expect(items.nth(0).element().textContent).toContain("ssa.gov");
		expect(items.nth(1).element().textContent).toContain("Call the crypt insurance guy");
		await expect.element(page.getByRole("link", { name: "Open Reminders" })).toBeVisible();
	});

	test("the member is not asked", async () => {
		const { root } = await open(due("member"));
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-item")).not.toBeNull();
		});
		expect(root.textContent).not.toContain("ssa.gov");
	});

	test("this year's estimates entered: nothing is asked", async () => {
		const { root } = await open({
			...createMockDataSource({ as: "admin" }),
			reminders: () => Promise.resolve({ today, reminders: [] }),
		});
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-item")).not.toBeNull();
		});
		expect(root.textContent).not.toContain("ssa.gov");
	});

	test("with no flags, the card doesn't claim there is nothing to look at", async () => {
		const source = due("admin");
		await open({
			...source,
			flagsSnapshot: async () => ({ ...(await source.flagsSnapshot()), flags: [], moreCount: 0 }),
		});
		await expect.element(page.getByText("No flags to answer.")).toBeVisible();
		await expect.element(page.getByText(/ssa\.gov/)).toBeVisible();
	});

	test("a retirement read that fails says nothing", async () => {
		const { root } = await open({
			...due("admin"),
			retirement: () => Promise.reject(new Error("boom")),
		});
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-item")).not.toBeNull();
		});
		expect(root.textContent).not.toContain("ssa.gov");
		expect(root.textContent).not.toContain("boom");
	});
});
