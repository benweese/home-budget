import { BOB_QUESTION_MAX, type BobAnswer } from "@home-budget/core";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { DEMO_FREE_TEXT_WORDS } from "../../src/data/mock-bob.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { BobPage } from "../../src/pages/bob/BobPage.tsx";
import { BobRoute } from "../../src/routes.tsx";
import { BOB_WORDS as W } from "../../src/pages/bob/bob-words.ts";
import { mount, spokenText } from "./render.tsx";

/** The page as `as`, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	as: Role = "admin",
	width = 402,
) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ ...options, as });
	const root = mount(<BobPage source={wrap(mock)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	return { root, source: mock };
}
/** A source that answers every question with `answer`. */
const answering =
	(answer: BobAnswer) =>
	(source: DataSource): DataSource => ({ ...source, askBob: () => Promise.resolve(answer) });
const chipsReady = async (): Promise<void> => {
	await expect.element(page.getByRole("button", { name: "When is the next payday?" })).toBeVisible();
};
const field = () => page.getByRole("textbox", { name: W.formLabel, exact: true });
const typed = (): HTMLInputElement => {
	const el = field().element();
	if (!(el instanceof HTMLInputElement)) throw new Error("not a text field");
	return el;
};
const submit = () => page.getByRole("button", { name: W.submit, exact: true });
const log = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>("[role=log]");
	if (found === null) throw new Error("no log");
	return found;
};
const turnsOf = (root: HTMLElement): HTMLElement[] => [
	...root.querySelectorAll<HTMLElement>(".bob-turns > li"),
];
const ask = async (text: string): Promise<void> => {
	await field().fill(text);
	await submit().click();
};

// ---------------------------------------------------------------------------------------------------------------
// The page as first seen

test("first visit: a heading, what Bob does, the suggested questions as buttons, a labelled field and a button that says why it waits", async () => {
	const { root } = await open();
	await chipsReady();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
	await expect.element(page.getByText(W.intro)).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.chipsHeading })).toBeVisible();
	const chips = [...root.querySelectorAll<HTMLButtonElement>(".bob-chip-list button")];
	expect(chips.map((b) => b.textContent)).toEqual([
		"How much is in checking today?",
		"Why is the tightest day so low?",
		"When is the next payday?",
		"What is left in each envelope?",
		"How are the funds doing?",
		"What bills are coming up?",
	]);
	// Native buttons that are 44px targets, in a real list.
	for (const chip of chips) expect(chip.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(root.querySelector(".bob-chip-list")?.tagName).toBe("UL");
	// The field has a visible label and a hint; it takes at most the core's limit.
	expect(typed().maxLength).toBe(BOB_QUESTION_MAX);
	expect(root.querySelector("label")?.textContent).toBe(W.formLabel);
	expect(spokenText(root.querySelector(".hb-hint") ?? root)).toBe(W.hint);
	// The button stays in place, aria-disabled, with its reason beside it and linked.
	const button = submit().element();
	expect(button.getAttribute("aria-disabled")).toBe("true");
	expect(root.querySelector(".hb-button-reason")?.textContent).toBe(W.submitEmpty);
	expect(button.getAttribute("aria-describedby")).toBe(root.querySelector(".hb-button-reason")?.id);
	expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	// Nothing asked yet.
	await expect.element(page.getByText(W.empty)).toBeVisible();
	expect(turnsOf(root)).toHaveLength(0);
});

test("the conversation sits in a polite log that is in the page before anything is said, and the question on its way is outside it", async () => {
	const { root } = await open();
	await chipsReady();
	const region = log(root);
	expect(region.getAttribute("aria-live")).toBe("polite");
	expect(region.getAttribute("aria-label")).toBe(W.transcriptLabel);
	expect(region.textContent).toBe("");
	expect(root.querySelector("[role=status].bob-status")).not.toBeNull();
});

test("the member is offered the member's two questions", async () => {
	const { root } = await open({}, (s) => s, "member");
	await expect.element(page.getByRole("button", { name: "When is the next payday?" })).toBeVisible();
	expect([...root.querySelectorAll(".bob-chip-list button")].map((b) => b.textContent)).toEqual([
		"When is the next payday?",
		"What is left in each envelope?",
	]);
});

test("the headings run h1, then h2 for the suggested questions and the conversation", async () => {
	const { root } = await open();
	await chipsReady();
	expect([...root.querySelectorAll("h1, h2, h3")].map((h) => `${h.tagName}:${h.textContent}`)).toEqual([
		`H1:${W.title}`,
		`H2:${W.chipsHeading}`,
		`H2:${W.transcriptHeading}`,
	]);
});

// ---------------------------------------------------------------------------------------------------------------
// Asking

test("a suggested question: Bob is thinking, the chips wait, then the answer lands in the log and focus stays on the chip", async () => {
	let release: (a: BobAnswer) => void = () => undefined;
	const { root } = await open({}, (source) => ({
		...source,
		askBob: (question) =>
			new Promise<BobAnswer>((resolve) => {
				release = resolve;
				expect(question).toBe("When is the next payday?");
			}),
	}));
	await chipsReady();
	const chip = page.getByRole("button", { name: "When is the next payday?" });
	await chip.click();
	await expect.element(page.getByText(W.thinking)).toBeVisible();
	// The status box says it; the question on its way is shown but is not in the log.
	expect(root.querySelector("[role=status].bob-status")?.textContent).toBe(W.thinking);
	expect(root.querySelector(".bob-turn--waiting .bob-question")?.textContent).toBe(
		"When is the next payday?",
	);
	expect(log(root).textContent).toBe("");
	// While waiting, the chips and the submit button say they can't act.
	for (const b of root.querySelectorAll(".bob-chip-list button"))
		expect(b.getAttribute("aria-disabled")).toBe("true");
	expect(root.querySelector(".hb-button-reason")?.textContent).toBe(W.submitBusy);
	release({ kind: "answer", text: "Next payday is Fri, Dec 4." });
	await expect.element(page.getByText("Next payday is Fri, Dec 4.")).toBeVisible();
	expect(root.querySelector("[role=status].bob-status")?.textContent).toBe("");
	expect(root.querySelector(".bob-turn--waiting")).toBeNull();
	expect(document.activeElement).toBe(chip.element());
	const [turn] = turnsOf(root);
	expect(turn?.textContent).toBe(`${W.you}When is the next payday?${W.bob}Next payday is Fri, Dec 4.`);
	expect(log(root).contains(turn ?? null)).toBe(true);
	for (const b of root.querySelectorAll(".bob-chip-list button"))
		expect(b.getAttribute("aria-disabled")).toBeNull();
});

test("a chip on the demo answers from the mock household's facts, with core's words", async () => {
	const { root } = await open();
	await chipsReady();
	await page.getByRole("button", { name: "How much is in checking today?" }).click();
	await expect.element(page.getByText("Checking today is $5,447.50.")).toBeVisible();
	// Plain text lines: each line of the answer is its own paragraph, in order, nothing recoloured or reformatted.
	const lines = [...root.querySelectorAll(".bob-words p")].map((p) => p.textContent);
	expect(lines.length).toBeGreaterThan(2);
	expect(lines[0]).toBe("Checking today is $5,447.50.");
	for (const p of root.querySelectorAll(".bob-words p")) expect(p.children).toHaveLength(0);
});

test("typing a question and pressing Enter asks it, clears the field and keeps focus in it", async () => {
	const { root } = await open();
	await chipsReady();
	await field().click();
	await userEvent.keyboard("Can I afford a vacation?{Enter}");
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	expect(document.activeElement).toBe(field().element());
	expect(typed().value).toBe("");
	expect(turnsOf(root)[0]?.textContent).toContain("Can I afford a vacation?");
});

test("the Ask Bob button asks too, and focus returns to the field", async () => {
	const { root } = await open();
	await chipsReady();
	await field().fill("A question typed in my own words");
	expect(submit().element().getAttribute("aria-disabled")).toBeNull();
	expect(root.querySelector(".hb-button-reason")).toBeNull();
	await submit().click();
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	expect(document.activeElement).toBe(field().element());
});

test("an empty field can't be asked: Enter and the button do nothing, and the reason stays on screen", async () => {
	let asked = 0;
	const { root } = await open({}, (source) => ({
		...source,
		askBob: (q) => {
			asked += 1;
			return source.askBob(q);
		},
	}));
	await chipsReady();
	await field().click();
	await userEvent.keyboard("{Enter}");
	await submit().click({ force: true });
	await field().fill("   ");
	await userEvent.keyboard("{Enter}");
	expect(asked).toBe(0);
	expect(root.querySelector(".hb-button-reason")?.textContent).toBe(W.submitEmpty);
	expect(turnsOf(root)).toHaveLength(0);
});

test("the newest turn is on top, each is a question and an answer, and the log holds all of them", async () => {
	const { root } = await open();
	await chipsReady();
	await page.getByRole("button", { name: "When is the next payday?" }).click();
	await expect.element(page.getByText(/^Next payday is/)).toBeVisible();
	await ask("Something in my own words");
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	const turns = turnsOf(root);
	expect(turns).toHaveLength(2);
	expect(turns[0]?.textContent).toContain("Something in my own words");
	expect(turns[1]?.textContent).toContain("When is the next payday?");
	expect(turns.every((t) => log(root).contains(t))).toBe(true);
	// Who speaks is written: "You asked" then "Bob".
	expect([...(turns[0]?.querySelectorAll(".bob-who") ?? [])].map((w) => w.textContent)).toEqual([
		W.you,
		W.bob,
	]);
});

test("a question and an answer are shown as text: markup in either is never turned into elements", async () => {
	const answer: BobAnswer = { kind: "answer", text: "<img src=x onerror=alert(1)>\n<b>bold</b> & more" };
	const { root } = await open({}, answering(answer));
	await chipsReady();
	await ask("<script>alert(1)</script> <i>hi</i>");
	await expect.element(page.getByText("<b>bold</b> & more")).toBeVisible();
	expect(root.querySelector(".bob-turns img, .bob-turns b, .bob-turns i, .bob-turns script")).toBeNull();
	expect(turnsOf(root)[0]?.textContent).toContain("<script>alert(1)</script> <i>hi</i>");
});

test("a multi-line answer keeps its lines: one paragraph each, in order", async () => {
	const text = "First line.\nSecond line.\n\nThird line.";
	const { root } = await open({}, answering({ kind: "answer", text }));
	await chipsReady();
	await ask("Anything");
	await expect.element(page.getByText("Third line.")).toBeVisible();
	expect([...root.querySelectorAll(".bob-words p")].map((p) => p.textContent)).toEqual([
		"First line.",
		"Second line.",
		"Third line.",
	]);
});

test("the other answers show Bob's words as given: refused, unavailable and the demo's own words", async () => {
	for (const answer of [
		{ kind: "refused", text: "I can't help with investing." },
		{ kind: "unavailable", text: "I can't read the numbers right now." },
	] as const) {
		const { root } = await open({}, answering(answer));
		await chipsReady();
		await ask("Anything");
		await expect.element(page.getByText(answer.text)).toBeVisible();
		expect(root.querySelector("[data-kind]")?.getAttribute("data-kind")).toBe(answer.kind);
		root.remove();
	}
});

test("a resting Bob: his friendly line, and when he is back on the household's clock", async () => {
	const base = createMockDataSource({ as: "admin" });
	const resetsAt = new Date(base.now().getTime() + 24 * 3_600_000).toISOString();
	const { root } = await open(
		{},
		answering({ kind: "resting", text: "I've answered a lot today and I'm resting.", resetsAt }),
	);
	await chipsReady();
	await ask("Anything");
	await expect.element(page.getByText("I've answered a lot today and I'm resting.")).toBeVisible();
	await expect
		.element(page.getByText(/^Bob is back (today|tomorrow) at \d{1,2}:\d{2} (AM|PM)\.$/))
		.toBeVisible();
	expect(root.querySelector(".bob-back")).not.toBeNull();
});

test("a resting Bob whose time can't be told still shows his line, with nothing made up", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		partnerSnapshot: () => Promise.reject(new DataSourceError("down")),
		askBob: () =>
			Promise.resolve({ kind: "resting", text: "I'm resting.", resetsAt: "2099-01-01T00:00:00Z" }),
	}));
	await chipsReady();
	await ask("Anything");
	await expect.element(page.getByText("I'm resting.")).toBeVisible();
	expect(root.querySelector(".bob-back")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Errors

test("a network error keeps the question, says so with Try again, and Try again sends it again with focus in the field", async () => {
	let calls = 0;
	const { root } = await open({}, (source) => ({
		...source,
		askBob: (question) => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.askBob(question);
		},
	}));
	await chipsReady();
	await page.getByRole("button", { name: "When is the next payday?" }).click();
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	expect(root.querySelector(".bob-turn--waiting .bob-question")?.textContent).toBe(
		"When is the next payday?",
	);
	expect(root.querySelector(".bob-status")?.getAttribute("role")).toBe("status");
	expect(turnsOf(root)).toHaveLength(0);
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByText(/^Next payday is/)).toBeVisible();
	expect(calls).toBe(2);
	expect(root.querySelector(".bob-turn--waiting")).toBeNull();
	expect(document.activeElement).toBe(field().element());
});

test("the suggested questions failing doesn't stop the field, and Try again reads them", async () => {
	let calls = 0;
	const { root } = await open({}, (source) => ({
		...source,
		bobChips: () => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("down")) : source.bobChips();
		},
	}));
	await expect.element(page.getByText(W.chipsUnavailableTitle)).toBeVisible();
	expect(root.querySelector(".bob-chip-list")).toBeNull();
	await ask("A question typed in my own words");
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByRole("button", { name: "When is the next payday?" })).toBeVisible();
});

test("the suggested questions loading: a status says Loading… and the field is there", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector(".bob-chip-list")).toBeNull();
	await expect.element(field()).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// The question field

test("the counter shows only near the limit, and says when the limit is reached", async () => {
	const { root } = await open();
	await chipsReady();
	const hint = (): string => root.querySelector(".hb-field > .hb-hint")?.textContent ?? "";
	await field().fill("x".repeat(BOB_QUESTION_MAX - 51));
	expect(hint()).toBe(W.hint);
	await field().fill("x".repeat(BOB_QUESTION_MAX - 50));
	expect(hint()).toBe(`${W.hint} 50 characters left.`);
	await field().fill("x".repeat(BOB_QUESTION_MAX - 1));
	expect(hint()).toBe(`${W.hint} 1 character left.`);
	await field().fill("x".repeat(BOB_QUESTION_MAX + 20));
	expect(hint()).toBe(`${W.hint} ${W.limit(0)}`);
	expect(typed().value).toHaveLength(BOB_QUESTION_MAX);
});

// ---------------------------------------------------------------------------------------------------------------
// Keyboard and focus order

test("Tab goes through the suggested questions, then the field, then the button, then on: one stop each, in the order drawn", async () => {
	const { root } = await open();
	await chipsReady();
	await field().fill("Something typed");
	const first = root.querySelector<HTMLElement>(".bob-chip-list button");
	first?.focus();
	const walked: (string | null | undefined)[] = [document.activeElement?.textContent];
	for (let i = 0; i < 7; i++) {
		await userEvent.tab();
		walked.push(
			document.activeElement instanceof HTMLInputElement
				? `[${document.activeElement.labels?.[0]?.textContent ?? ""}]`
				: document.activeElement?.textContent,
		);
	}
	expect(walked.slice(0, 6)).toEqual([
		"How much is in checking today?",
		"Why is the tightest day so low?",
		"When is the next payday?",
		"What is left in each envelope?",
		"How are the funds doing?",
		"What bills are coming up?",
	]);
	expect(walked.slice(6)).toEqual([`[${W.formLabel}]`, W.submit]);
});

test("a chip is pressed with the keyboard: Enter and Space both ask", async () => {
	const { root } = await open();
	await chipsReady();
	const chip = page.getByRole("button", { name: "When is the next payday?" });
	chip.element().focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText(/^Next payday is/)).toBeVisible();
	await userEvent.keyboard(" ");
	await expect.poll(() => turnsOf(root).length).toBe(2);
});

// ---------------------------------------------------------------------------------------------------------------
// Reflow

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
] as const;

for (const { label, width, height } of SIZES) {
	test(`${label}: a long answer and a long unbroken question never scroll sideways`, async () => {
		const long = "Groceries: $127.60 left, of $245.00, through Sunday. ".repeat(6);
		await open({}, answering({ kind: "answer", text: `${long}\n${"x".repeat(120)}` }), "admin", width);
		await page.viewport(width, height);
		await chipsReady();
		await ask("y".repeat(200));
		await expect.element(page.getByText(long.trim())).toBeVisible();
		const root = document.documentElement;
		expect(root.scrollWidth, label).toBeLessThanOrEqual(root.clientWidth);
		for (const el of document.querySelectorAll<HTMLElement>("body *")) {
			if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
			expect(el.getBoundingClientRect().right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(
				root.clientWidth + 1,
			);
		}
	});
}

test("at the largest text size on a phone nothing scrolls sideways", async () => {
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		await open({}, (s) => s, "admin", 390);
		await chipsReady();
		await ask("What about everything at the largest text size?");
		await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

// ---------------------------------------------------------------------------------------------------------------
// The route

test("the route reads the data source, then shows the page for whoever is signed in", async () => {
	await page.viewport(402, 874);
	const source = createMockDataSource({ as: "member" });
	mount(<BobRoute load={() => Promise.resolve(source)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "What is left in each envelope?" })).toBeVisible();
});

test("the route says it couldn't load the page, with Try again, when the data source can't be made", async () => {
	await page.viewport(402, 874);
	let calls = 0;
	const source = createMockDataSource({ as: "admin" });
	mount(
		<BobRoute
			load={() => {
				calls += 1;
				return calls === 1 ? Promise.reject(new Error("no")) : Promise.resolve(source);
			}}
		/>,
	);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("button", { name: "When is the next payday?" })).toBeVisible();
});
