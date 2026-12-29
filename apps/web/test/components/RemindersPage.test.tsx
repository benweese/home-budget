import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import "../../src/pages/reminders/reminders.css";
import { App } from "../../src/App.tsx";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { navigate } from "../../src/router.ts";
import { clearDueReminders } from "../../src/pages/reminders/reminders-count.ts";
import { RemindersPage } from "../../src/pages/reminders/RemindersPage.tsx";
import { REMINDERS_WORDS as W } from "../../src/pages/reminders/reminders-words.ts";
import { mount } from "./render.tsx";

afterEach(() => {
	clearDueReminders();
});

/** The page as a person, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	as: "admin" | "member" = "admin",
	width = 390,
) {
	await page.viewport(width, 844);
	const source = wrap(createMockDataSource({ as, reminders: "list", ...options }));
	const root = mount(<RemindersPage source={source} />);
	return { root, source };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.openHeading })).toBeVisible();
};
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const button = (name: string | RegExp) => page.getByRole("button", { name });
const cards = (root: HTMLElement): HTMLElement[] => [
	...root.querySelectorAll<HTMLElement>(".reminders-card"),
];
const cardNamed = (root: HTMLElement, text: string): HTMLElement => {
	const found = cards(root).find((c) => c.querySelector(".reminders-text")?.textContent === text);
	if (found === undefined) throw new Error(`no card named ${text}`);
	return found;
};
const statusText = (root: HTMLElement): string =>
	root.querySelector(".reminders-notice-box")?.textContent ?? "";
const openAdd = async (): Promise<void> => {
	await button(W.add).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).toBeVisible();
};
const dayField = (root: HTMLElement): HTMLInputElement => {
	const input = root.querySelector<HTMLInputElement>('input[type="date"]');
	if (input === null) throw new Error("no day field");
	return input;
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
		reminders: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.reminders();
		},
	}));
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await button("Try again").click();
	await ready();
	expect(calls).toBe(2);
});

test("empty: says there are no reminders and how to start, with the add button", async () => {
	const { root } = await open({ reminders: "empty" });
	await expect.element(page.getByRole("heading", { level: 2, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyWords)).toBeVisible();
	await expect.element(button(W.add)).toBeVisible();
	await expect.element(page.getByText("Nothing due.")).toBeVisible();
	expect(cards(root)).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The list and each state

test("list: what is due, then open reminders oldest day first, then the done ones apart", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByText("2 due or overdue.")).toBeVisible();
	await expect.element(page.getByText("3 open, 1 done.")).toBeVisible();
	expect(cards(root).map((c) => c.querySelector(".reminders-text")?.textContent)).toEqual([
		"Cancel the cauldron-polish trial",
		"Call the crypt insurance guy",
		"Renew the hearse parking permit",
		"Return the library book on poisons",
	]);
	await expect.element(page.getByRole("heading", { level: 2, name: W.doneHeading })).toBeVisible();
});

test("each state is said in words: overdue, due today, coming and done", async () => {
	const { root } = await open();
	await ready();
	const words = (text: string) => cardNamed(root, text).querySelector(".hb-chip")?.textContent;
	expect(words("Cancel the cauldron-polish trial")).toBe("Overdue by 5 days");
	expect(words("Call the crypt insurance guy")).toBe("Due today");
	expect(words("Renew the hearse parking permit")).toBe("Due in 8 days");
	expect(words("Return the library book on poisons")).toBe("Done");
	// Overdue and due draw as a caution outline; the words carry the meaning, the colour only adds.
	expect(
		cardNamed(root, "Cancel the cauldron-polish trial").querySelector(".hb-chip--caution"),
	).not.toBeNull();
	expect(cardNamed(root, "Call the crypt insurance guy").querySelector(".hb-chip--caution")).not.toBeNull();
	expect(
		cardNamed(root, "Renew the hearse parking permit").querySelector(".hb-chip--neutral"),
	).not.toBeNull();
	expect(
		cardNamed(root, "Return the library book on poisons").querySelector(".hb-chip--neutral"),
	).not.toBeNull();
	expect(cardNamed(root, "Call the crypt insurance guy").textContent).toContain("Thu, Dec 3");
});

test("the member sees the same list and the same buttons: the list is shared", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	expect(cards(root)).toHaveLength(4);
	for (const card of cards(root)) {
		expect(card.querySelectorAll("button").length).toBe(3);
	}
	await expect.element(button(W.add)).toBeVisible();
});

test("a full list says so and offers no add button", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		reminders: async () => {
			const data = await source.reminders();
			const first = data.reminders.at(0);
			if (first === undefined) throw new Error("no fixture");
			return {
				...data,
				reminders: Array.from({ length: 200 }, (_, i) => ({ ...first, id: `r-${String(i)}` })),
			};
		},
	}));
	await ready();
	await expect.element(page.getByText(W.fullWords)).toBeVisible();
	expect(root.querySelector('[data-reminders-focus="add"] button')).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Adding

test("add: the form shows each field with a visible label; an empty save puts a mistake on each field and focus on the first", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await expect.element(field(W.text)).toBeVisible();
	await expect.element(page.getByText(W.date, { exact: true })).toBeVisible();
	await button(W.save).click();
	await expect
		.element(page.getByText("Enter what to remember, like Cancel the trial.").first())
		.toBeVisible();
	await expect.element(page.getByText("Pick the day it is for.").first()).toBeVisible();
	await expect
		.poll(() =>
			document.activeElement?.closest("[data-reminders-focus]")?.getAttribute("data-reminders-focus"),
		)
		.toBe("field:text");
	expect(root.querySelectorAll("[aria-invalid='true']").length).toBe(2);
});

test("add: typing in a field clears its own mistake", async () => {
	await open();
	await ready();
	await openAdd();
	await button(W.save).click();
	await expect
		.element(page.getByText("Enter what to remember, like Cancel the trial.").first())
		.toBeVisible();
	await field(W.text).fill("Call the insurance guy");
	await expect
		.poll(() => document.body.textContent.includes("Enter what to remember, like Cancel the trial."))
		.toBe(false);
	expect(document.body.textContent).toContain("Pick the day it is for.");
});

test("add: a good form saves, closes, says Saved and shows the new reminder in its place", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await field(W.text).fill("Call the insurance guy");
	await page.getByLabelText(W.date).fill("2026-12-08");
	await button(W.save).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).not.toBeInTheDocument();
	expect(cards(root).map((c) => c.querySelector(".reminders-text")?.textContent)).toContain(
		"Call the insurance guy",
	);
	expect(cardNamed(root, "Call the insurance guy").querySelector(".hb-chip")?.textContent).toBe(
		"Due in 5 days",
	);
});

test("add: a day in the past is refused on its field with core's words", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.text).fill("Too late");
	await page.getByLabelText(W.date).fill("2026-12-02");
	await button(W.save).click();
	await expect.element(page.getByText("Pick today or a later day.").first()).toBeVisible();
});

test("add: more than 200 characters is stopped at the field", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	const input = root.querySelector<HTMLInputElement>('input[maxlength="200"]');
	expect(input).not.toBeNull();
});

test("add: cancel closes the form, nothing is saved, and focus goes back to Add", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await field(W.text).fill("Never saved");
	await button(W.cancel).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).not.toBeInTheDocument();
	expect(cards(root)).toHaveLength(4);
	await expect.poll(() => document.activeElement?.textContent).toBe(W.add);
});

test("a save that fails says so and keeps the form, and a retry reuses the request id", async () => {
	const ids: string[] = [];
	let fail = true;
	await open({}, (source) => ({
		...source,
		saveReminder: (body) => {
			ids.push(body.requestId);
			return fail
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.saveReminder(body);
		},
	}));
	await ready();
	await openAdd();
	await field(W.text).fill("Try twice");
	await page.getByLabelText(W.date).fill("2026-12-09");
	await button(W.save).click();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await expect.element(field(W.text)).toHaveValue("Try twice");
	fail = false;
	await button(W.save).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	expect(ids[1]).toBe(ids[0]);
});

// ---------------------------------------------------------------------------------------------------------------
// Changing, ticking off, removing

test("change: the form opens filled in, and saving a new text shows it", async () => {
	const { root } = await open();
	await ready();
	await button(`${W.edit}: Renew the hearse parking permit`).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.editHeading })).toBeVisible();
	await expect.element(field(W.text)).toHaveValue("Renew the hearse parking permit");
	expect(dayField(root).value).toBe("2026-12-11");
	await field(W.text).fill("Renew the parking permit");
	await button(W.saveChanges).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	expect(cardNamed(root, "Renew the parking permit")).toBeDefined();
});

test("change: saving without a change says nothing changed", async () => {
	await open();
	await ready();
	await button(`${W.edit}: Renew the hearse parking permit`).click();
	await button(W.saveChanges).click();
	await expect.element(page.getByText(W.savedSame)).toBeVisible();
});

test("change: an overdue reminder keeps its old day when only its words change", async () => {
	const { root } = await open();
	await ready();
	await button(`${W.edit}: Cancel the cauldron-polish trial`).click();
	await field(W.text).fill("Cancel the polish trial");
	await button(W.saveChanges).click();
	await expect.element(page.getByText(W.saved)).toBeVisible();
	expect(cardNamed(root, "Cancel the polish trial").querySelector(".hb-chip")?.textContent).toBe(
		"Overdue by 5 days",
	);
});

test("mark done: the reminder moves to Done, the count falls, and Put back returns it", async () => {
	const { root } = await open();
	await ready();
	await button(`${W.markDone}: Call the crypt insurance guy`).click();
	await expect.element(page.getByText(W.markedDone)).toBeVisible();
	await expect.element(page.getByText("1 due or overdue.")).toBeVisible();
	expect(cardNamed(root, "Call the crypt insurance guy").querySelector(".hb-chip")?.textContent).toBe("Done");
	await button(`${W.putBack}: Call the crypt insurance guy`).click();
	await expect.element(page.getByText(W.markedOpen)).toBeVisible();
	await expect.element(page.getByText("2 due or overdue.")).toBeVisible();
	await expect.poll(() => document.activeElement?.getAttribute("data-reminders-focus")).toBe("status");
});

test("mark done: a failure is said in the status and the reminder stays where it was", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		setReminderDone: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
	}));
	await ready();
	await button(`${W.markDone}: Call the crypt insurance guy`).click();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	expect(cardNamed(root, "Call the crypt insurance guy").querySelector(".hb-chip")?.textContent).toBe(
		"Due today",
	);
});

test("remove: asks first, Keep it goes back, and nothing is removed", async () => {
	const { root } = await open();
	await ready();
	await button(`${W.remove}: Cancel the cauldron-polish trial`).click();
	await expect.element(page.getByText(W.removeAsk)).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.removeKeep);
	await button(`${W.removeKeep}: Cancel the cauldron-polish trial`).click();
	await expect.element(page.getByText(W.removeAsk)).not.toBeInTheDocument();
	expect(cards(root)).toHaveLength(4);
	await expect.poll(() => document.activeElement?.textContent).toBe(W.remove);
});

test("remove: Yes removes the reminder, says Removed and the count falls", async () => {
	const { root } = await open();
	await ready();
	await button(`${W.remove}: Cancel the cauldron-polish trial`).click();
	await button(`${W.removeYes}: Cancel the cauldron-polish trial`).click();
	await expect.element(page.getByText(W.removed)).toBeVisible();
	expect(cards(root)).toHaveLength(3);
	await expect.element(page.getByText("1 due or overdue.")).toBeVisible();
});

test("remove: a refusal from the server is said in the status", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		removeReminder: () => Promise.resolve({ kind: "gone", message: "That reminder isn't there any more." }),
	}));
	await ready();
	await button(`${W.remove}: Cancel the cauldron-polish trial`).click();
	await button(`${W.removeYes}: Cancel the cauldron-polish trial`).click();
	await expect.element(page.getByText("That reminder isn't there any more.")).toBeVisible();
	expect(statusText(root)).toContain("isn't there any more");
});

test("a list that can't be read again after a write says it may be out of date, and Read it again fixes that", async () => {
	let reads = 0;
	await open({}, (source) => ({
		...source,
		reminders: () => {
			reads += 1;
			return reads > 1 && reads < 3 ? Promise.reject(new DataSourceError("Down.")) : source.reminders();
		},
	}));
	await ready();
	await button(`${W.markDone}: Call the crypt insurance guy`).click();
	await expect.element(page.getByText(W.staleList)).toBeVisible();
	await button(W.readAgain).click();
	await expect.element(page.getByText(W.staleList)).not.toBeInTheDocument();
});

// ---------------------------------------------------------------------------------------------------------------
// The sidebar's count

test("due reminders count on the Dashboard link with the flags, and Bills and dates has no badge of its own", async () => {
	await page.viewport(1280, 900);
	history.replaceState(null, "", "/spend?as=admin&reminders=list");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	const link = (name: string) =>
		[...root.querySelectorAll('nav[aria-label="Switch page"] a')].find((a) => a.textContent.startsWith(name));
	const flags = await createMockDataSource({ as: "admin" }).flagsSnapshot();
	const total = flags.flags.length + flags.moreCount + 2;
	await expect
		.poll(() => link("Dashboard")?.querySelector(".sidebar-badge")?.textContent)
		.toBe(String(total));
	expect(link("Dashboard")?.querySelector(".visually-hidden")?.textContent).toBe(`, ${String(total)} to do`);
	expect(link("Bills and dates")?.querySelector(".sidebar-badge")).toBeNull();
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
});

// ---------------------------------------------------------------------------------------------------------------
// Sizes

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
	{ label: "desktop 1280px", width: 1280, height: 900 },
] as const;

for (const { label, width, height } of SIZES) {
	test(`${label}: the list and the form never scroll sideways`, async () => {
		const { root } = await open({}, (s) => s, "admin", width);
		await page.viewport(width, height);
		await ready();
		const html = document.documentElement;
		expect(html.scrollWidth, `${label} list`).toBeLessThanOrEqual(html.clientWidth);
		await button(W.add).click();
		await field(W.text).fill(
			"A very long reminder that should wrap rather than push the page sideways when it is read",
		);
		await button(W.save).click();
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
		await open({}, (s) => s, "admin", 390);
		await ready();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		await button(W.add).click();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("every press target is at least 44px high, and every button's name starts with its visible words", async () => {
	const { root } = await open();
	await ready();
	for (const target of root.querySelectorAll<HTMLElement>("button")) {
		expect(target.getBoundingClientRect().height, target.textContent).toBeGreaterThanOrEqual(43.5);
		const label = target.getAttribute("aria-label");
		if (label !== null) expect(label.startsWith(target.textContent.trim()), label).toBe(true);
	}
});
