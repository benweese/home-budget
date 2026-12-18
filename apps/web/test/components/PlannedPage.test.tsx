import type { PlannedCostsPage } from "@home-budget/core";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { PlannedPage, PlannedView, type PlannedUi } from "../../src/pages/planned/PlannedPage.tsx";
import { PLANNED_WORDS as W } from "../../src/pages/planned/planned-words.ts";
import { mount } from "./render.tsx";

/** The page as a person, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	as: "admin" | "member" = "admin",
) {
	await page.viewport(390, 844);
	const source = wrap(createMockDataSource({ as, planned: "list", ...options }));
	const root = mount(<PlannedPage source={source} />);
	return { root, source };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.needsHeading })).toBeVisible();
};
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const button = (name: string | RegExp) => page.getByRole("button", { name });
const cards = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".planned-card")];
const cardNamed = (root: HTMLElement, name: string): HTMLElement => {
	const found = cards(root).find((c) => c.querySelector(".planned-name")?.textContent === name);
	if (found === undefined) throw new Error(`no card named ${name}`);
	return found;
};
const answerOf = (root: HTMLElement, name: string): string | undefined =>
	cardNamed(root, name).querySelector(".hb-answer h3")?.textContent;
const statusText = (root: HTMLElement): string =>
	root.querySelector(".planned-notice-box")?.textContent ?? "";
const openAdd = async (): Promise<void> => {
	await button(W.add).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).toBeVisible();
};
const fill = async (name: string, amount: string): Promise<void> => {
	await field(W.name).fill(name);
	await field(W.amount).fill(amount);
};

// ---------------------------------------------------------------------------------------------------------------
// Loading, error, empty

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
		plannedCosts: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.plannedCosts();
		},
	}));
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await button("Try again").click();
	await ready();
	expect(calls).toBe(2);
});

test("empty: says nothing is planned and how to start, with the add button", async () => {
	const { root } = await open({ planned: "empty" });
	await expect.element(page.getByRole("heading", { level: 2, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyWords)).toBeVisible();
	await expect.element(button(W.add)).toBeVisible();
	expect(cards(root)).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The list and each answer

test("list: needs and wants apart, earliest day first, with the count and what the forecast counts", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByText("3 needs, 3 wants.")).toBeVisible();
	await expect.element(page.getByText(/needs? (is|are) counted in the next 90 days/)).toBeVisible();
	const names = cards(root).map((c) => c.querySelector(".planned-name")?.textContent);
	expect(names).toEqual([
		"Gargoyle repair",
		"Nevermore tuition",
		"Crypt insurance top-up",
		"Telescope for the tower",
		"Haunted pipe organ",
		"Chandelier",
	]);
	await expect.element(page.getByText(W.wantsNote)).toBeVisible();
});

test("a need says when the forecast counts it, and one with only an event says it is waiting for a day", async () => {
	const { root } = await open();
	await ready();
	expect(cardNamed(root, "Gargoyle repair").textContent).toContain("The forecast counts it");
	expect(cardNamed(root, "Crypt insurance top-up").textContent).toContain("Waiting for a day");
	expect(cardNamed(root, "Crypt insurance top-up").textContent).toContain("Policy renewal");
	expect(cardNamed(root, "Gargoyle repair").querySelector(".hb-answer")).toBeNull();
});

test("a want has an answer: Yes where the money is there, No where it is not, Needs a day with no day", async () => {
	const { root } = await open();
	await ready();
	expect(answerOf(root, "Telescope for the tower")).toBe("Yes");
	expect(answerOf(root, "Haunted pipe organ")).toBe("No");
	expect(answerOf(root, "Chandelier")).toBe("Needs a day");
	expect(cardNamed(root, "Telescope for the tower").querySelector(".hb-answer--good")).not.toBeNull();
	expect(cardNamed(root, "Haunted pipe organ").querySelector(".hb-answer--bad")).not.toBeNull();
	expect(cardNamed(root, "Chandelier").querySelector(".hb-answer--neutral")).not.toBeNull();
});

test("stale numbers: a banner says so", async () => {
	await open({ scenario: "stale" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 2, name: W.wantsHeading })).toBeVisible();
	expect(document.querySelector(".hb-banner")).not.toBeNull();
});

test("the other answers: Ask and Can't tell yet draw as a tight and a neutral card", async () => {
	await page.viewport(390, 844);
	const view: PlannedCostsPage = {
		today: "2026-12-05" as PlannedCostsPage["today"],
		viewer: { id: "gomez", name: "Gomez", role: "admin", avatar: null },
		admin: { id: "gomez", name: "Gomez", role: "admin", avatar: null },
		needs: [],
		wants: ["ask", "unknown"].map((answer, i) => ({
			id: `w${String(i)}`,
			name: answer === "ask" ? "Ask one" : "Unknown one",
			amountCents: 1_000,
			kind: "want" as const,
			kindText: "Want",
			whenText: "Sat, Dec 12",
			addedBy: { id: "gomez", name: "Gomez", role: "admin" as const, avatar: null },
			canChange: false,
			form: { name: "", amountText: "", kind: "want" as const, date: "", event: "" },
			answer:
				answer === "ask"
					? { answer: "ask" as const, headline: "Ask Gomez", reason: "The pot covers it." }
					: { answer: "unknown" as const, headline: "Can't tell yet", reason: "Past the forecast." },
		})),
		countText: "0 needs, 2 wants.",
		needsCountedCents: 0,
		empty: false,
		canAdd: true,
		full: false,
	};
	const ui: PlannedUi = {
		form: undefined,
		saving: false,
		notice: undefined,
		confirmingRemove: undefined,
		removing: undefined,
		stale: false,
		onAdd: () => undefined,
		onEdit: () => undefined,
		onField: () => undefined,
		onSave: () => undefined,
		onCancel: () => undefined,
		onGoToField: () => undefined,
		onAskRemove: () => undefined,
		onCancelRemove: () => undefined,
		onRemove: () => undefined,
		onRefresh: () => undefined,
	};
	const root = mount(
		<PlannedView
			state="ready"
			message=""
			view={view}
			ui={ui}
			focus={{ id: "status", seq: 0 }}
			onRetry={() => undefined}
		/>,
	);
	expect(answerOf(root, "Ask one")).toBe("Ask Gomez");
	expect(answerOf(root, "Unknown one")).toBe("Can't tell yet");
	expect(cardNamed(root, "Ask one").querySelector(".hb-answer--tight")).not.toBeNull();
	expect(cardNamed(root, "Unknown one").querySelector(".hb-answer--neutral")).not.toBeNull();
	// Not the adder's and not the admin's here: no change buttons.
	expect(root.querySelectorAll(".planned-actions")).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// Who may change what

test("the admin may change and remove every row", async () => {
	const { root } = await open();
	await ready();
	for (const card of cards(root)) {
		expect(card.textContent).toContain(W.edit);
		expect(card.textContent).toContain(W.remove);
	}
});

test("a member may change and remove only the rows they added", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	const mine = ["Nevermore tuition", "Haunted pipe organ", "Chandelier"];
	for (const card of cards(root)) {
		const name = card.querySelector(".planned-name")?.textContent ?? "";
		expect(card.querySelector(".planned-actions") !== null).toBe(mine.includes(name));
	}
});

// ---------------------------------------------------------------------------------------------------------------
// The form

test("add: the form shows each field; empty save puts a mistake on each field that needs one and focus on the first", async () => {
	await open({ planned: "empty" });
	await openAdd();
	await button(W.save).click();
	await expect.element(page.getByText("Enter what it is, like Gargoyle repair.").first()).toBeVisible();
	await expect.element(page.getByText("Pick need or want.").first()).toBeVisible();
	await expect.element(page.getByText("There is a problem")).toBeVisible();
	expect(
		document.activeElement?.getAttribute("data-planned-focus") ?? document.activeElement?.id,
	).toBeTruthy();
});

test("add: typing in a field clears its own mistake", async () => {
	await open({ planned: "empty" });
	await openAdd();
	await button(W.save).click();
	await expect.element(page.getByText("Enter what it is, like Gargoyle repair.").first()).toBeVisible();
	await field(W.name).fill("Mausoleum paint");
	await expect.element(page.getByText("Enter what it is, like Gargoyle repair.")).not.toBeInTheDocument();
});

test("add: a good form saves, closes, says Saved and shows the new row", async () => {
	const { root } = await open({ planned: "empty" });
	await openAdd();
	await fill("Mausoleum paint", "75.50");
	await page.getByRole("radio", { name: W.want, exact: true }).click();
	await page.getByLabelText(W.date).fill("2026-12-20");
	await button(W.save).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 3, name: "Mausoleum paint" })).toBeVisible();
	expect(statusText(root)).toContain(W.saved);
	expect(answerOf(root, "Mausoleum paint")).toBeDefined();
});

test("add: cancel closes the form and nothing is saved", async () => {
	const { root } = await open({ planned: "empty" });
	await openAdd();
	await fill("Mausoleum paint", "75.50");
	await button(W.cancel).click();
	await expect.element(button(W.add)).toBeVisible();
	expect(cards(root)).toHaveLength(0);
});

test("add: a refusal from the server is written on its field", async () => {
	await open({ planned: "empty" }, (source) => ({
		...source,
		savePlannedCost: () =>
			Promise.resolve({
				kind: "refused",
				errors: { amount: "Enter an amount above $0.00." },
				first: "amount",
			}),
	}));
	await openAdd();
	await fill("Mausoleum paint", "75.50");
	await page.getByRole("radio", { name: W.need, exact: true }).click();
	await page.getByLabelText(W.date).fill("2026-12-20");
	await button(W.save).click();
	await expect.element(page.getByText("Enter an amount above $0.00.")).toBeVisible();
});

test("a save that fails says so and keeps the form, and a retry reuses the request id", async () => {
	const ids: string[] = [];
	let fail = true;
	await open({ planned: "empty" }, (source) => ({
		...source,
		savePlannedCost: (body) => {
			ids.push(body.requestId);
			if (fail) {
				fail = false;
				return Promise.reject(new DataSourceError("Can't reach the server right now."));
			}
			return source.savePlannedCost(body);
		},
	}));
	await openAdd();
	await fill("Mausoleum paint", "75.50");
	await page.getByRole("radio", { name: W.need, exact: true }).click();
	await page.getByLabelText(W.date).fill("2026-12-20");
	await button(W.save).click();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).toBeVisible();
	await button(W.save).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	expect(ids).toHaveLength(2);
	expect(ids[0]).toBe(ids[1]);
});

test("a save refused because the list is full says so and keeps what was typed", async () => {
	await open({ planned: "empty" }, (source) => ({
		...source,
		savePlannedCost: () =>
			Promise.resolve({
				kind: "full",
				message: "The list holds at most 100 planned costs. Remove one first.",
			}),
	}));
	await openAdd();
	await fill("Mausoleum paint", "75.50");
	await page.getByRole("radio", { name: W.need, exact: true }).click();
	await page.getByLabelText(W.date).fill("2026-12-20");
	await button(W.save).click();
	await expect
		.element(page.getByText("The list holds at most 100 planned costs. Remove one first."))
		.toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).toBeVisible();
	await expect.element(field(W.name)).toHaveValue("Mausoleum paint");
});

test("change: the form opens filled in, and saving a new amount shows it", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: `${W.edit}: Gargoyle repair`, exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.editHeading })).toBeVisible();
	await expect.element(field(W.name)).toHaveValue("Gargoyle repair");
	await field(W.amount).fill("300.00");
	await button(W.saveChanges).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	expect(cardNamed(root, "Gargoyle repair").textContent).toContain("300.00");
});

test("change: saving without a change says nothing changed", async () => {
	await open();
	await ready();
	await page.getByRole("button", { name: `${W.edit}: Gargoyle repair`, exact: true }).click();
	await button(W.saveChanges).click();
	await expect.element(page.getByText(W.savedSame)).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Remove

test("remove: asks first, Keep it goes back, and nothing is removed", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: `${W.remove}: Chandelier`, exact: true }).click();
	await expect.element(page.getByText(W.removeAsk)).toBeVisible();
	await page.getByRole("button", { name: `${W.removeKeep}: Chandelier`, exact: true }).click();
	expect(cardNamed(root, "Chandelier")).toBeDefined();
	expect(root.textContent).not.toContain(W.removeAsk);
});

test("remove: Yes removes the row, says Removed and the want no longer shows", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: `${W.remove}: Chandelier`, exact: true }).click();
	await page.getByRole("button", { name: `${W.removeYes}: Chandelier`, exact: true }).click();
	await expect.element(page.getByText(W.removed)).toBeVisible();
	expect(cards(root).map((c) => c.querySelector(".planned-name")?.textContent)).not.toContain("Chandelier");
});

test("remove: a refusal from the server is said in the status", async () => {
	await open({}, (source) => ({
		...source,
		removePlannedCost: () =>
			Promise.resolve({ kind: "gone", message: "That planned cost isn't there any more." }),
	}));
	await ready();
	await page.getByRole("button", { name: `${W.remove}: Chandelier`, exact: true }).click();
	await page.getByRole("button", { name: `${W.removeYes}: Chandelier`, exact: true }).click();
	await expect.element(page.getByText("That planned cost isn't there any more.")).toBeVisible();
});

test("a list that can't be read again after a save says it may be out of date, and Read it again fixes that", async () => {
	let reads = 0;
	await open({}, (source) => ({
		...source,
		plannedCosts: () => {
			reads += 1;
			return reads === 2 ? Promise.reject(new DataSourceError("down")) : source.plannedCosts();
		},
	}));
	await ready();
	await page.getByRole("button", { name: `${W.remove}: Chandelier`, exact: true }).click();
	await page.getByRole("button", { name: `${W.removeYes}: Chandelier`, exact: true }).click();
	await expect.element(page.getByText(W.staleList)).toBeVisible();
	await button(W.readAgain).click();
	await expect.element(page.getByText(W.staleList)).not.toBeInTheDocument();
});
