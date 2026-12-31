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
const card = () => page.getByRole("region", { name: "To do" });
const reminderRows = (root: HTMLElement) => [...root.querySelectorAll(".flag-item--reminder")];
const link = () => page.getByRole("link", { name: "Open Reminders" });
const undoButton = (text: string) => page.getByRole("button", { name: `Undo. ${text}` });

describe("reminders on the To do card (MR-475)", () => {
	test("none due: no reminder rows and no link", async () => {
		const { root } = await open(
			withReminders([
				rem("up", "Renew the hearse parking permit", "2026-12-11"),
				rem("done", "Done", "2026-12-01", true),
			]),
		);
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-item")).not.toBeNull();
		});
		expect(reminderRows(root)).toHaveLength(0);
		expect(root.querySelector("a")).toBeNull();
	});

	test("one due today: a row in the one list with its status, two 44px answers and a link to Reminders", async () => {
		const { root } = await open(withReminders([rem("a", "Call the crypt insurance guy", "2026-12-03")]));
		await expect.element(card()).toBeVisible();
		await expect
			.element(page.getByRole("heading", { name: "Call the crypt insurance guy", level: 3 }))
			.toBeVisible();
		expect(reminderRows(root)).toHaveLength(1);
		expect(reminderRows(root)[0]?.textContent).toContain("Due today");
		expect(root.querySelectorAll(".flag-list")).toHaveLength(1);
		expect(link().element().getAttribute("href")).toMatch(/^\/reminders(\?|$)/);
		for (const element of [link().element(), ...(reminderRows(root)[0]?.querySelectorAll("button") ?? [])]) {
			expect(element.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		}
	});

	test("overdue says by how many days, oldest first, below the Check soon flags and above the rest", async () => {
		const { root, flags } = await open(
			withReminders([
				rem("late", "Cancel the cauldron-polish trial", "2026-11-28"),
				rem("today", "Call the crypt insurance guy", "2026-12-03"),
				rem("up", "Renew the hearse parking permit", "2026-12-11"),
			]),
		);
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(2);
		});
		expect(reminderRows(root)[0]?.textContent).toContain("Overdue by 5 days");
		expect(reminderRows(root)[1]?.textContent).toContain("Due today");
		expect(root.textContent).not.toContain("Renew the hearse parking permit");
		const state = flags.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		const high = state.view.flags.filter((f) => f.severity === "high").length;
		const items = [...root.querySelectorAll(".flag-list > li")];
		expect(items.findIndex((li) => li === reminderRows(root)[0])).toBe(high);
	});

	test("Mark done takes the row off, moves focus to its Undo, and Undo brings it back", async () => {
		const source = createMockDataSource({ as: "admin", reminders: "list" });
		const { root } = await open(source);
		await vi.waitFor(() => {
			expect(reminderRows(root).length).toBeGreaterThan(0);
		});
		const text = reminderRows(root)[0]?.querySelector("h3")?.textContent ?? "";
		const before = reminderRows(root).length;
		await page.getByRole("button", { name: `Mark done: ${text}` }).click();
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(before - 1);
		});
		await expect.element(undoButton(`Done: ${text}.`)).toHaveFocus();
		await undoButton(`Done: ${text}.`).click();
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(before);
		});
		await expect.element(page.getByRole("button", { name: `Mark done: ${text}` })).toHaveFocus();
	});

	test("Remind me in a week moves the day a week on, and Undo puts an overdue one back as due today", async () => {
		const source = createMockDataSource({ as: "admin", reminders: "list" });
		const { root } = await open(source);
		await vi.waitFor(() => {
			expect(reminderRows(root).length).toBeGreaterThan(0);
		});
		const first = (await source.reminders()).reminders.filter((r) => !r.done && r.date < today)[0];
		if (first === undefined) throw new Error("the mock has no overdue reminder");
		await page.getByRole("button", { name: `Remind me in a week: ${first.text}` }).click();
		const line = `Moved to Thu, Dec 10: ${first.text}.`;
		await expect.element(undoButton(line)).toBeVisible();
		const dayOf = async () => (await source.reminders()).reminders.find((r) => r.id === first.id)?.date;
		expect(await dayOf()).toBe("2026-12-10");
		await undoButton(line).click();
		await expect.element(page.getByRole("button", { name: `Mark done: ${first.text}` })).toBeVisible();
		expect(await dayOf()).toBe(today);
	});

	test("a press that can't be saved keeps the row and says so beside it", async () => {
		const source = createMockDataSource({ as: "admin", reminders: "list" });
		const { root } = await open({
			...source,
			setReminderDone: () => Promise.reject(new Error("boom")),
		});
		await vi.waitFor(() => {
			expect(reminderRows(root).length).toBeGreaterThan(0);
		});
		const before = reminderRows(root).length;
		reminderRows(root)[0]?.querySelector("button")?.click();
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("Couldn't save that, so the reminder is still here. Try again.");
		expect(reminderRows(root)).toHaveLength(before);
		expect(root.textContent).not.toContain("boom");
	});

	const oneDue = () => [rem("a", "Call the crypt insurance guy", "2026-12-03")];
	const gone = { kind: "gone", message: "That reminder is gone." } as const;
	const alertHasFocus = async () => {
		await expect.element(page.getByRole("alert")).toHaveTextContent(gone.message);
		await expect.poll(() => document.activeElement?.textContent ?? "").toContain(gone.message);
	};

	test("Mark done on a reminder that is gone says so and keeps focus on the words", async () => {
		let reminders: readonly Reminder[] = oneDue();
		const { root } = await open({
			...withReminders([], false, () => Promise.resolve({ today, reminders })),
			setReminderDone: () => {
				reminders = [];
				return Promise.resolve(gone);
			},
		});
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(1);
		});
		reminderRows(root)[0]?.querySelector("button")?.click();
		await alertHasFocus();
		expect(reminderRows(root)).toHaveLength(0);
	});

	test("a refused Undo is said on screen, with focus on the words", async () => {
		let reminders: readonly Reminder[] = oneDue();
		const { root } = await open({
			...withReminders([], false, () => Promise.resolve({ today, reminders })),
			setReminderDone: (_id, body) => {
				reminders = [];
				return Promise.resolve(body.done ? { kind: "done", done: true, changed: true } : gone);
			},
		});
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(1);
		});
		reminderRows(root)[0]?.querySelector("button")?.click();
		await undoButton("Done: Call the crypt insurance guy.").click();
		await alertHasFocus();
	});

	test("two presses in a row write once", async () => {
		const source = withReminders(oneDue());
		const done = vi.fn(() => new Promise<never>(() => undefined));
		const save = vi.fn(() => new Promise<never>(() => undefined));
		const { root } = await open({ ...source, setReminderDone: done, saveReminder: save });
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(1);
		});
		const [markDone] = reminderRows(root)[0]?.querySelectorAll("button") ?? [];
		markDone?.click();
		markDone?.click();
		await expect.poll(() => done.mock.calls.length).toBe(1);
		expect(save).not.toHaveBeenCalled();
	});

	test("Remind me in a week pressed twice writes once", async () => {
		const save = vi.fn(() => new Promise<never>(() => undefined));
		const { root } = await open({ ...withReminders(oneDue()), saveReminder: save });
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(1);
		});
		const later = reminderRows(root)[0]?.querySelectorAll("button")[1];
		later?.click();
		later?.click();
		await expect.poll(() => save.mock.calls.length).toBe(1);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(save).toHaveBeenCalledTimes(1);
	});

	test("Undo of a move that now sorts past the five says where it went, with focus on that line", async () => {
		const source = createMockDataSource({ as: "admin", reminders: "list" });
		const data = await source.reminders();
		const reminders = [
			rem("first", "Thing zero", "2026-11-01"),
			...Array.from({ length: 5 }, (_, i) => rem(`r${String(i)}`, `Thing ${String(i + 1)}`, "2026-11-20")),
		];
		let current: readonly Reminder[] = reminders;
		const { root } = await open({
			...source,
			reminders: () => Promise.resolve({ ...data, reminders: current }),
			saveReminder: (body) => {
				current = current.map((r) => (r.id === body.id ? { ...r, date: body.date } : r));
				return Promise.resolve({ kind: "saved", id: "first", change: "edited" });
			},
		});
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(5);
		});
		await page.getByRole("button", { name: "Remind me in a week: Thing zero" }).click();
		await undoButton("Moved to Thu, Dec 10: Thing zero.").click();
		const line = "Brought back: Thing zero. It is due today, listed in Reminders.";
		await expect.poll(() => document.activeElement?.textContent ?? "").toBe(line);
		await expect.element(page.getByText(line).first()).toBeVisible();
	});

	test("more than five: lists five and counts the rest", async () => {
		await open(
			withReminders(
				Array.from({ length: 7 }, (_, i) => rem(`r${String(i)}`, `Thing ${String(i)}`, "2026-12-03")),
			),
		);
		await vi.waitFor(() => {
			expect(document.querySelectorAll(".flag-item--reminder")).toHaveLength(5);
		});
		await expect.element(page.getByText("And 2 more in Reminders.")).toBeVisible();
	});

	test("no flags but reminders due: the card doesn't claim there is nothing to do", async () => {
		const { root } = await open(
			withReminders([rem("a", "Call the crypt insurance guy", "2026-12-03")], true),
		);
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(1);
		});
		expect(root.textContent).not.toContain("Nothing to do");
	});

	test("no flags and no reminders due: it says there is nothing to do", async () => {
		await open(withReminders([], true));
		await expect.element(page.getByText("Nothing to do.")).toBeVisible();
	});

	test("a read that fails shows nothing extra and no error", async () => {
		const { root } = await open(withReminders([], false, () => Promise.reject(new Error("boom"))));
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-item")).not.toBeNull();
		});
		expect(reminderRows(root)).toHaveLength(0);
		expect(root.textContent).not.toContain("boom");
		expect(root.querySelector("[role=alert]")).toBeNull();
	});

	test("a read still on its way shows nothing extra, then the rows", async () => {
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
		expect(reminderRows(root)).toHaveLength(0);
		release({ today, reminders: [rem("a", "Call the crypt insurance guy", "2026-12-03")] });
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(1);
		});
	});

	test("a source with no reminders shows no reminder rows", async () => {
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
		expect(reminderRows(root)).toHaveLength(0);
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
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(1);
		});
		expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
		const box = page.getByRole("link", { name: "Open Reminders" }).element().getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
	});
});

describe("the Social Security estimate reminder on the same list (MR-548)", () => {
	const due = (as: "admin" | "member", reminders: readonly Reminder[] = []): DataSource => ({
		...createMockDataSource({ as, retirement: "due" }),
		reminders: () => Promise.resolve({ today, reminders }),
	});
	const ssa = () => page.getByRole("heading", { name: "Pull Social Security estimates from ssa.gov" });

	test("the admin sees it, with no Reminders link when there is no reminder of their own", async () => {
		const { root } = await open(due("admin"));
		await expect.element(ssa()).toBeVisible();
		expect(root.querySelector('a[href^="/reminders"]')).toBeNull();
	});

	test("it is listed above the household's own reminders, which keep their link", async () => {
		const { root } = await open(due("admin", [rem("a", "Call the crypt insurance guy", "2026-12-03")]));
		await expect.element(ssa()).toBeVisible();
		await vi.waitFor(() => {
			expect(reminderRows(root)).toHaveLength(1);
		});
		const row = reminderRows(root)[0];
		if (row === undefined) throw new Error("no reminder row");
		const before = ssa().element().compareDocumentPosition(row);
		expect(before & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		await expect.element(link()).toBeVisible();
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
