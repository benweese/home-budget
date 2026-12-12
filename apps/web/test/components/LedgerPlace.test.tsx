import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { LEDGER_PLACE_WORDS } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { createDragState } from "../../src/move/drag-move.ts";
import { galleryLedger } from "../../src/gallery-ledger.ts";
import { DayColumn } from "../../src/pages/ledger/DayColumn.tsx";
import { dayTarget } from "../../src/pages/ledger/EntryButton.tsx";
import { mount } from "./render.tsx";

// Putting a line on a day and a place in it: dragged by its handle (a wide screen), or by the "Move to a day" form (any screen).
// Every state: idle, dragging, dropped, refused (locked, stale), the form open, moved, cancelled, and what is said.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(wrap: (source: DataSource) => DataSource = (s) => s, width = 1280) {
	await page.viewport(width, 900);
	const source = wrap(createMockDataSource({ as: "admin" }));
	const root = mount(<LedgerPage source={source} />);
	root.style.paddingInline = "var(--hb-gutter)";
	await expect.element(page.getByRole("button", { name: "Add a transaction" }).first()).toBeVisible();
	return root;
}

const dayOf = (root: HTMLElement, heading: string): HTMLElement => {
	const day = [...root.querySelectorAll<HTMLElement>(".ledger-day")].find(
		(d) => d.querySelector("h2")?.textContent === heading,
	);
	if (day === undefined) throw new Error(`no day ${heading}`);
	return day;
};
const namesIn = (day: HTMLElement): string[] =>
	[...day.querySelectorAll(".ledger-entry-name")].map((n) => n.textContent);
const live = (root: HTMLElement): string => root.querySelector(".ledger-live")?.textContent ?? "";
const turnOn = async () => {
	await page.getByRole("button", { name: "Reorder lines" }).click();
};
const grip = (day: HTMLElement, id: string): HTMLElement => {
	const found = day.querySelector<HTMLElement>(`[data-reorder-bar="${id}"] .ledger-grip`);
	if (found === null) throw new Error(`no handle on ${id}`);
	return found;
};
const WED = "Wed Dec 2";
const THU = "Thu Dec 3";
const SAT = "Sat Dec 5";
const ROOST = "led-054"; // The Raven's Roost, Pending, Wed Dec 2 (3rd of 3)
const LURCH = "led-055"; // Lurch Hardware, Thu Dec 3 (1st of 2)
const GLOOM = "led-056"; // Gloom Coffee, Thu Dec 3 (2nd of 2)
const LOCKED = "led-053"; // Nevermore Pharmacy, Posted and locked

describe("dragging a line by its handle to another day (a wide screen)", () => {
	test("dropped on a line of another day, it lands in that line's place and says the day and the place", async () => {
		const root = await open();
		await turnOn();
		await userEvent.dragAndDrop(
			grip(dayOf(root, WED), ROOST),
			dayOf(root, THU).querySelector<HTMLElement>(`[data-reorder-id="${LURCH}"]`) as HTMLElement,
		);
		await vi.waitFor(() => {
			expect(namesIn(dayOf(root, THU))).toEqual(["The Raven's Roost", "Lurch Hardware", "Gloom Coffee"]);
		});
		expect(namesIn(dayOf(root, WED))).toEqual(["Hearse insurance", "Nevermore Pharmacy"]);
		expect(live(root)).toBe("Moved The Raven's Roost to Thu Dec 3, position 1 of 3.");
		// Nothing is left held or marked, and the day move has its Undo on the status line.
		expect(root.querySelector(".ledger-entry--held")).toBeNull();
		expect(root.querySelector(".ledger-entry--over")).toBeNull();
		expect(root.querySelector(".ledger-day--drop")).toBeNull();
		await expect.element(page.getByRole("button", { name: /Undo moving The Raven's Roost/ })).toBeVisible();
	});

	test("dropped on the empty part of another day, it goes to the end of that day", async () => {
		const root = await open();
		await turnOn();
		const top = dayOf(root, SAT).querySelector<HTMLElement>(".ledger-day-top");
		if (top === null) throw new Error("no day top");
		await userEvent.dragAndDrop(grip(dayOf(root, THU), LURCH), top);
		await vi.waitFor(() => {
			expect(namesIn(dayOf(root, SAT))).toContain("Lurch Hardware");
		});
		expect(namesIn(dayOf(root, THU))).toEqual(["Gloom Coffee"]);
		expect(live(root)).toMatch(/^Moved Lurch Hardware to Sat Dec 5, position \d of \d\.$/);
	});

	test("a bank-confirmed line has a handle for its own day, but a drop on another day does nothing", async () => {
		const root = await open();
		await turnOn();
		await userEvent.dragAndDrop(
			grip(dayOf(root, WED), LOCKED),
			dayOf(root, THU).querySelector<HTMLElement>(`[data-reorder-id="${LURCH}"]`) as HTMLElement,
		);
		expect(namesIn(dayOf(root, THU))).toEqual(["Lurch Hardware", "Gloom Coffee"]);
		expect(namesIn(dayOf(root, WED))).toEqual([
			"Hearse insurance",
			"Nevermore Pharmacy",
			"The Raven's Roost",
		]);
	});

	test("a day that is posted and locked takes nothing dropped on it", async () => {
		const root = await open();
		await turnOn();
		const tue = dayOf(root, "Tue Dec 1");
		const line = tue.querySelector<HTMLElement>("[data-reorder-id]");
		if (line === null) throw new Error("no line on Dec 1");
		await userEvent.dragAndDrop(grip(dayOf(root, THU), LURCH), line);
		expect(namesIn(dayOf(root, THU))).toEqual(["Lurch Hardware", "Gloom Coffee"]);
		expect(tue.getAttribute("data-ledger-open")).toBe("false");
	});

	test("a drop that the server refuses puts nothing on the day and says so", async () => {
		const root = await open((source) => ({
			...source,
			editTransaction: () => Promise.reject(new DataSourceError("")),
		}));
		await turnOn();
		await userEvent.dragAndDrop(
			grip(dayOf(root, WED), ROOST),
			dayOf(root, THU).querySelector<HTMLElement>(`[data-reorder-id="${LURCH}"]`) as HTMLElement,
		);
		await vi.waitFor(() => {
			expect(live(root)).toMatch(/^Couldn't reach the server, so nothing was moved/);
		});
		expect(namesIn(dayOf(root, THU))).toEqual(["Lurch Hardware", "Gloom Coffee"]);
	});
});

describe("a drag in progress is drawn", () => {
	test("the line held has a dashed outline, the line it is over and the day it is over a brand one", () => {
		const { view } = galleryLedger("default");
		const days = view.columns.filter((c) => c.order.movable.length >= 1).slice(0, 2);
		const [first, second] = days;
		if (first === undefined || second === undefined) throw new Error("need two days");
		const held = first.order.movable[0] ?? "";
		const over = second.order.movable[0] ?? "";
		const drag = createDragState();
		drag.dragging.value = held;
		drag.over.value = over;
		const reorder = {
			drag,
			onStep: () => {},
			onOnto: () => {},
			onDay: () => {},
			onReset: () => {},
			place: {
				onOpen: () => {},
				onDay: () => {},
				onPosition: () => {},
				onMove: () => {},
				onCancel: () => {},
				openId: undefined,
				form: undefined,
				error: "",
			},
		};
		const root = mount(
			<div class="ledger">
				<div class="ledger-days">
					{days.map((day) => (
						<DayColumn
							key={day.key}
							day={day}
							focused
							onAdd={() => {}}
							onOpenEntry={() => {}}
							reorder={reorder}
						/>
					))}
				</div>
			</div>,
		);
		expect(root.querySelectorAll(".ledger-entry--held")).toHaveLength(1);
		expect(
			root.querySelector(".ledger-entry--held")?.querySelector(`[data-entry-id="${held}"]`),
		).not.toBeNull();
		expect(root.querySelectorAll(".ledger-entry--over")).toHaveLength(1);
		expect(
			root.querySelector(".ledger-entry--over")?.querySelector(`[data-entry-id="${over}"]`),
		).not.toBeNull();
		expect(getComputedStyle(root.querySelector(".ledger-entry--over") as Element).outlineStyle).toBe("solid");
		expect(getComputedStyle(root.querySelector(".ledger-entry--held") as Element).outlineStyle).toBe(
			"dashed",
		);
		drag.over.value = dayTarget(second.key);
		return vi.waitFor(() => {
			expect(root.querySelector(".ledger-entry--over")).toBeNull();
			expect(root.querySelectorAll(".ledger-day--drop")).toHaveLength(1);
			expect(root.querySelector(".ledger-day--drop")?.getAttribute("data-ledger-day")).toBe(second.key);
		});
	});
});

describe("the Move to a day form", () => {
	test("opens under the line, takes focus to Day, and offers the days that take it and the places in the day", async () => {
		const root = await open();
		await turnOn();
		await page.getByRole("button", { name: "Move to a day, Gloom Coffee, 2 of 2" }).click();
		const group = page.getByRole("group", { name: "Move Gloom Coffee" });
		await expect.element(group).toBeVisible();
		const day = page.getByLabelText(LEDGER_PLACE_WORDS.day);
		await expect.element(day).toHaveFocus();
		const dayOptions = [
			...(root.querySelectorAll<HTMLSelectElement>("[data-place-form] select")[0]?.options ?? []),
		];
		expect(dayOptions.map((o) => o.textContent)).toEqual([
			"Wed Dec 2",
			"Thu Dec 3",
			"Fri Dec 4",
			"Sat Dec 5",
		]);
		const placeOptions = [
			...(root.querySelectorAll<HTMLSelectElement>("[data-place-form] select")[1]?.options ?? []),
		];
		expect(placeOptions.map((o) => o.textContent)).toEqual(["1 of 2, first", "2 of 2, after Lurch Hardware"]);
		// The days that take nothing are said, not hidden without a word.
		expect(root.querySelector("[data-place-form]")?.textContent).toContain(
			"Not listed: Tue Dec 1 (posted and locked).",
		);
		// Move says why it can't yet: the pick is where the line already is.
		expect(root.querySelector("[data-place-form]")?.textContent).toContain(LEDGER_PLACE_WORDS.already);
	});

	test("picks a day and a place, Move puts the line there, says so, closes, and gives focus to the line", async () => {
		const root = await open();
		await turnOn();
		await page.getByRole("button", { name: "Move to a day, Gloom Coffee, 2 of 2" }).click();
		await page.getByLabelText(LEDGER_PLACE_WORDS.day).selectOptions("2026-12-05");
		await page.getByLabelText(LEDGER_PLACE_WORDS.position).selectOptions("1");
		await page.getByRole("button", { name: "Move Gloom Coffee" }).click();
		await vi.waitFor(() => {
			expect(namesIn(dayOf(root, SAT)).at(0)).toBe("Gloom Coffee");
		});
		expect(live(root)).toBe("Moved Gloom Coffee to Sat Dec 5, position 1 of 3.");
		expect(root.querySelector("[data-place-form]")).toBeNull();
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-entry-id")).toBe(GLOOM);
		});
	});

	test("a place in its own day reorders, with no day move", async () => {
		const root = await open();
		await turnOn();
		await page.getByRole("button", { name: "Move to a day, Gloom Coffee, 2 of 2" }).click();
		await page.getByLabelText(LEDGER_PLACE_WORDS.position).selectOptions("1");
		await page.getByRole("button", { name: "Move Gloom Coffee" }).click();
		await vi.waitFor(() => {
			expect(namesIn(dayOf(root, THU))).toEqual(["Gloom Coffee", "Lurch Hardware"]);
		});
		expect(live(root)).toBe("Moved Gloom Coffee to Thu Dec 3, position 1 of 2.");
	});

	test("Cancel and Escape close it and give focus back to the button that opened it", async () => {
		const root = await open();
		await turnOn();
		const opener = page.getByRole("button", { name: "Move to a day, Gloom Coffee, 2 of 2" });
		await opener.click();
		await page.getByRole("button", { name: "Cancel, Gloom Coffee" }).click();
		expect(root.querySelector("[data-place-form]")).toBeNull();
		await expect.element(opener).toHaveFocus();
		await opener.click();
		await userEvent.keyboard("{Escape}");
		expect(root.querySelector("[data-place-form]")).toBeNull();
		await expect.element(opener).toHaveFocus();
	});

	test("a refused move stays open with the reason in the form", async () => {
		const root = await open((source) => ({
			...source,
			editTransaction: () => Promise.resolve({ ok: false, kind: "refused", message: "That day changed." }),
		}));
		await turnOn();
		await page.getByRole("button", { name: "Move to a day, Gloom Coffee, 2 of 2" }).click();
		await page.getByLabelText(LEDGER_PLACE_WORDS.day).selectOptions("2026-12-05");
		await page.getByRole("button", { name: "Move Gloom Coffee" }).click();
		// Said once: the form draws the reason, the page's live region speaks it, and nothing in the form is a second alert.
		await expect
			.element(page.getByText("Not moved. That day changed.", { exact: true }).first())
			.toBeVisible();
		expect(root.querySelector("[data-place-form] .ledger-place-error")?.textContent).toContain(
			"Not moved. That day changed.",
		);
		expect(root.querySelector("[data-place-form] [role=alert]")).toBeNull();
		expect(root.querySelector(".ledger-live")?.textContent).toBe("Not moved. That day changed.");
		expect(root.querySelector("[data-place-form]")).not.toBeNull();
		expect(namesIn(dayOf(root, THU))).toEqual(["Lurch Hardware", "Gloom Coffee"]);
	});

	test("a bank-confirmed line is offered only its own day", async () => {
		const root = await open();
		await turnOn();
		await page.getByRole("button", { name: "Move to a day, Nevermore Pharmacy, 2 of 3" }).click();
		const dayOptions = [
			...(root.querySelectorAll<HTMLSelectElement>("[data-place-form] select")[0]?.options ?? []),
		];
		expect(dayOptions.map((o) => o.textContent)).toEqual(["Wed Dec 2"]);
		expect(root.querySelector("[data-place-form]")?.textContent).toContain(LEDGER_PLACE_WORDS.cantLeave);
	});

	test("only one form is open at a time, and Done reordering closes it", async () => {
		const root = await open();
		await turnOn();
		await page.getByRole("button", { name: "Move to a day, Gloom Coffee, 2 of 2" }).click();
		await page.getByRole("button", { name: "Move to a day, Lurch Hardware, 1 of 2" }).click();
		expect(root.querySelectorAll("[data-place-form]")).toHaveLength(1);
		expect(root.querySelector("[data-place-form]")?.getAttribute("data-place-form")).toBe(LURCH);
		await page.getByRole("button", { name: "Done reordering" }).click();
		expect(root.querySelector("[data-place-form]")).toBeNull();
	});
});

describe("on a phone (one day on show)", () => {
	test("the form moves a line to another day with no drag, and the page stays inside the screen", async () => {
		const root = await open(undefined, 402);
		await turnOn();
		await page
			.getByRole("button", { name: /^Move to a day, / })
			.first()
			.click();
		const other = [...root.querySelectorAll<HTMLOptionElement>("[data-place-form] select option")]
			.map((o) => o.value)
			.find((v) => v !== root.querySelector<HTMLSelectElement>("[data-place-form] select")?.value);
		if (other === undefined) throw new Error("no other day");
		await page.getByLabelText(LEDGER_PLACE_WORDS.day).selectOptions(other);
		const edge = document.documentElement.clientWidth;
		for (const el of root.querySelectorAll("[data-place-form], [data-place-form] *")) {
			expect(el.getBoundingClientRect().right, el.className).toBeLessThanOrEqual(edge);
		}
		await page
			.getByRole("button", { name: /^Move [A-Z]/ })
			.last()
			.click();
		await vi.waitFor(() => {
			expect(live(root)).toMatch(/^Moved .+ to \w{3} Dec \d, position \d+ of \d+\.$/);
		});
	});

	test("the handle and every button are 44px", async () => {
		const root = await open(undefined, 402);
		await turnOn();
		await page
			.getByRole("button", { name: /^Move to a day, / })
			.first()
			.click();
		const box = root.querySelector<HTMLElement>("[data-place-form]");
		if (box === null) throw new Error("no form");
		for (const part of [...box.querySelectorAll("button"), ...box.querySelectorAll("select")]) {
			const rect = part.getBoundingClientRect();
			expect(rect.height, part.textContent).toBeGreaterThanOrEqual(44);
			expect(rect.width, part.textContent).toBeGreaterThanOrEqual(44);
		}
	});
});

describe.each([320, 402] as const)("at %ipx", (width) => {
	test.each(["100%", "200%", "300%"] as const)("and %s text, the form fits the screen", async (size) => {
		document.documentElement.style.setProperty("font-size", size, "important");
		const root = await open(undefined, width);
		await turnOn();
		await page
			.getByRole("button", { name: /^Move to a day, / })
			.first()
			.click();
		const edge = document.documentElement.clientWidth;
		for (const el of root.querySelectorAll("[data-place-form], [data-place-form] *")) {
			expect(
				el.getBoundingClientRect().right,
				`${String(width)}px ${size}: ${el.className}`,
			).toBeLessThanOrEqual(edge);
		}
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(edge);
	});
});

describe("a wide screen at 300% zoom is a 427px screen: one day, so nothing is dragged across days", () => {
	test("the form is the way, and it fits", async () => {
		const root = await open(undefined, 427);
		await turnOn();
		const shown = [...root.querySelectorAll<HTMLElement>(".ledger-day")].filter(
			(d) => d.getClientRects().length > 0,
		);
		expect(shown).toHaveLength(1);
		await page
			.getByRole("button", { name: /^Move to a day, / })
			.first()
			.click();
		expect(root.querySelector("[data-place-form]")).not.toBeNull();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
});

describe("the days and lines carry what a drag reads", () => {
	test("every day says whether it takes a drop, and every line which day it is on", async () => {
		const root = await open();
		await turnOn();
		expect(dayOf(root, "Tue Dec 1").getAttribute("data-ledger-open")).toBe("false");
		expect(dayOf(root, THU).getAttribute("data-ledger-open")).toBe("true");
		expect(
			dayOf(root, THU).querySelector(`[data-reorder-id="${LURCH}"]`)?.getAttribute("data-reorder-day"),
		).toBe("2026-12-03");
	});
});
