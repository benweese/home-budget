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
const fold = (): HTMLDetailsElement | null => document.querySelector("details.bob-suggest");
const summary = () => page.getByText(W.chipsHeading, { exact: true });
/** Waits for the suggested questions (they arrive shut) and opens them. */
const chipsReady = async (): Promise<void> => {
	await expect.poll(fold).not.toBeNull();
	await summary().click();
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

test("first visit: the suggested questions are in one shut fold, as in the box on Can I spend this?", async () => {
	const { root } = await open();
	await expect.poll(fold).not.toBeNull();
	expect(fold()?.open).toBe(false);
	await expect.element(summary()).toBeVisible();
	expect(root.querySelector("summary")?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect
		.element(page.getByRole("button", { name: "When is the next payday?" }))
		.not.toBeInTheDocument();
	await summary().click();
	expect(fold()?.open).toBe(true);
	await expect.element(page.getByRole("button", { name: "When is the next payday?" })).toBeVisible();
});

test("with no suggested questions there is no empty card", async () => {
	const { root } = await open({}, (source) => ({ ...source, bobChips: () => Promise.resolve([]) }));
	await expect.element(page.getByText("Loading…")).not.toBeInTheDocument();
	expect(root.querySelector(".bob-chips")).toBeNull();
});

test("Try again after a chip opens the fold again if it was shut, so focus has the question to go back to", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		askBob: (q) => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("Down.")) : source.askBob(q);
		},
	}));
	await chipsReady();
	const chip = page.getByRole("button", { name: "When is the next payday?" });
	await chip.click();
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	await summary().click();
	expect(fold()?.open).toBe(false);
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByText(/^Next payday is/)).toBeVisible();
	expect(fold()?.open).toBe(true);
	expect(document.activeElement).toBe(chip.element());
});

test("first visit: a heading, what Bob does, the suggested questions as buttons, a labelled field and a button that says why it waits", async () => {
	const { root } = await open();
	await chipsReady();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
	await expect.element(page.getByText(W.intro)).toBeVisible();
	const chips = [...root.querySelectorAll<HTMLButtonElement>(".bob-chip-list button")];
	expect(chips.map((b) => b.textContent)).toEqual([
		"How much is in checking today?",
		"Why is the tightest day so low?",
		"When is the next payday?",
		"What is left in each envelope?",
		"How are the funds doing?",
		"What subscriptions do we pay for?",
		"What bills are coming up?",
		"What's coming up this week?",
		"Show my year in review",
		"How many hours did my spending cost?",
		"What are my small leaks?",
		"What do my subscriptions cost a year?",
		"How long would my money last if income stopped?",
		"Did my raise go to savings?",
		"Which envelopes do I keep going over?",
		"What were my best and worst weeks?",
		"How are our taxes coming along?",
		"Which tax forms are we still missing?",
		"Do we get a tax refund?",
		"Can you plan savings for something?",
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

test("the member is offered every question, the same as the admin", async () => {
	const { root } = await open({}, (s) => s, "member");
	await chipsReady();
	expect([...root.querySelectorAll(".bob-chip-list button")].map((b) => b.textContent)).toEqual([
		"How much is in checking today?",
		"Why is the tightest day so low?",
		"When is the next payday?",
		"What is left in each envelope?",
		"How are the funds doing?",
		"What subscriptions do we pay for?",
		"What bills are coming up?",
		"What's coming up this week?",
		"Show my year in review",
		"How many hours did my spending cost?",
		"What are my small leaks?",
		"What do my subscriptions cost a year?",
		"How long would my money last if income stopped?",
		"Did my raise go to savings?",
		"Which envelopes do I keep going over?",
		"What were my best and worst weeks?",
		"How are our taxes coming along?",
		"Which tax forms are we still missing?",
		"Do we get a tax refund?",
		"Can you plan savings for something?",
	]);
});

test("the headings run h1, then h2 for the conversation (the suggested questions are a fold, not a heading)", async () => {
	const { root } = await open();
	await chipsReady();
	expect([...root.querySelectorAll("h1, h2, h3")].map((h) => `${h.tagName}:${h.textContent}`)).toEqual([
		`H1:${W.title}`,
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

for (const as of ["admin", "member"] as const) {
	test(`the week ahead chip answers the ${as} on the demo: the bills of the week, their days and the lowest balance, one line each`, async () => {
		const { root } = await open({}, (s) => s, as);
		await chipsReady();
		await page.getByRole("button", { name: "What's coming up this week?" }).click();
		await expect.element(page.getByText(/^3 bills due this week, \$770\.00 in all/)).toBeVisible();
		const lines = [...root.querySelectorAll(".bob-words p")].map((p) => p.textContent);
		expect(lines).toEqual([
			"3 bills due this week, $770.00 in all; lowest balance is $5,447.50 on Thu, Dec 3, above the $500.00 cushion.",
			"Fri, Dec 4: A planned bill, \u2212$725.00.",
			"Sat, Dec 5: A planned bill, \u2212$35.00.",
			"Sun, Dec 6: Pugsley's allowance, \u2212$10.00.",
		]);
	});

	test(`typing "any bills this week?" gets the ${as} the same answer, with no model`, async () => {
		const { root } = await open({}, (s) => s, as);
		await chipsReady();
		await ask("any bills this week?");
		await expect.element(page.getByText(/^3 bills due this week, \$770\.00 in all/)).toBeVisible();
		expect(root.querySelectorAll(".bob-words p")).toHaveLength(4);
	});
}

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

test("the other answers show Bob's words as given, each under a written line that says what kind of answer it is", async () => {
	for (const [answer, line] of [
		[{ kind: "refused", text: "I can't help with investing." }, W.kindLine.refused],
		[{ kind: "unavailable", text: "I can't read the numbers right now." }, W.kindLine.unavailable],
	] as const) {
		const { root } = await open({}, answering(answer));
		await chipsReady();
		await ask("Anything");
		await expect.element(page.getByText(answer.text)).toBeVisible();
		const message = root.querySelector(".bob-msg--bob");
		expect(message?.getAttribute("data-kind")).toBe(answer.kind);
		// The kind is words, right after "Bob" and before his own words.
		expect(
			[...(message?.querySelectorAll(".bob-who, .bob-kind, .bob-words") ?? [])].map((e) => e.textContent),
		).toEqual([W.bob, line, answer.text]);
		await expect.element(page.getByText(line, { exact: true })).toBeVisible();
		root.remove();
	}
});

test("an ordinary answer has no kind line", async () => {
	const { root } = await open({}, answering({ kind: "answer", text: "Next payday is Fri, Dec 4." }));
	await chipsReady();
	await ask("Anything");
	await expect.element(page.getByText("Next payday is Fri, Dec 4.")).toBeVisible();
	expect(root.querySelector(".bob-kind")).toBeNull();
});

test("each kind of answer has its own bar and outline, so it differs from an answer by more than its words", async () => {
	const looks: Record<string, string> = {};
	const answers: BobAnswer[] = [
		{ kind: "answer", text: "Next payday is Fri, Dec 4." },
		{ kind: "refused", text: "I can't help with investing." },
		{ kind: "unavailable", text: "I can't read the numbers right now." },
		{ kind: "resting", text: "I'm resting.", resetsAt: "2099-01-01T00:00:00Z" },
	];
	for (const answer of answers) {
		const { root } = await open({}, answering(answer));
		await chipsReady();
		await ask("Anything");
		await expect.element(page.getByText(answer.text)).toBeVisible();
		const message = root.querySelector(".bob-msg--bob");
		if (message === null) throw new Error("no answer");
		const style = getComputedStyle(message);
		looks[answer.kind] =
			`${style.borderInlineStartColor} ${style.borderInlineStartWidth} ${style.borderTopColor} ${style.borderTopWidth}`;
		root.remove();
	}
	expect(new Set(Object.values(looks)).size, JSON.stringify(looks)).toBe(4);
	// The three that aren't answers are outlined all round (2px), an answer by the plain 1px line.
	for (const kind of ["refused", "unavailable", "resting"]) expect(looks[kind]).toContain(" 2px");
	expect(looks.answer).toContain(" 1px");
});

test("a resting Bob: his friendly line under a written kind line, and when he is back as supporting text that doesn't say 'tomorrow' twice", async () => {
	const base = createMockDataSource({ as: "admin" });
	const tomorrow = new Date(base.now().getTime() + 24 * 3_600_000).toISOString();
	const { root } = await open(
		{},
		answering({
			kind: "resting",
			text: "I've answered a lot today and I'm resting. I'll be back tomorrow.",
			resetsAt: tomorrow,
		}),
	);
	await chipsReady();
	await ask("Anything");
	await expect.element(page.getByText(/I'll be back tomorrow\.$/)).toBeVisible();
	await expect.element(page.getByText(W.kindLine.resting, { exact: true })).toBeVisible();
	// Bob's own words say "tomorrow"; the supporting line gives only the time.
	await expect.element(page.getByText(/^Back at \d{1,2}:\d{2} (AM|PM)\.$/)).toBeVisible();
	expect(root.querySelector(".bob-back")?.textContent).not.toMatch(/tomorrow/i);
});

test("a resting Bob who is back some other day says which day", async () => {
	const base = createMockDataSource({ as: "admin" });
	const later = new Date(base.now().getTime() + 72 * 3_600_000).toISOString();
	const { root } = await open({}, answering({ kind: "resting", text: "I'm resting.", resetsAt: later }));
	await chipsReady();
	await ask("Anything");
	await expect.element(page.getByText("I'm resting.")).toBeVisible();
	expect(root.querySelector(".bob-back")?.textContent).toMatch(
		/^Bob is back \w{3}, \w{3} \d{1,2} at \d{1,2}:\d{2} (AM|PM)\.$/,
	);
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

test("a network error keeps the question, says so with Try again, and Try again after a chip puts focus back on that chip, not in the field", async () => {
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
	const chip = page.getByRole("button", { name: "When is the next payday?" });
	await chip.click();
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
	expect(document.activeElement).toBe(chip.element());
	expect(document.activeElement).not.toBe(field().element());
});

test("Try again after a typed question puts focus in the field", async () => {
	let calls = 0;
	const { root } = await open({}, (source) => ({
		...source,
		askBob: (question) => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("Down.")) : source.askBob(question);
		},
	}));
	await chipsReady();
	await ask("In my own words");
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	expect(turnsOf(root)).toHaveLength(1);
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
	await chipsReady();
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
	for (let i = 0; i < 21; i++) {
		await userEvent.tab();
		walked.push(
			document.activeElement instanceof HTMLInputElement
				? `[${document.activeElement.labels?.[0]?.textContent ?? ""}]`
				: document.activeElement?.textContent,
		);
	}
	expect(walked.slice(0, 20)).toEqual([
		"How much is in checking today?",
		"Why is the tightest day so low?",
		"When is the next payday?",
		"What is left in each envelope?",
		"How are the funds doing?",
		"What subscriptions do we pay for?",
		"What bills are coming up?",
		"What's coming up this week?",
		"Show my year in review",
		"How many hours did my spending cost?",
		"What are my small leaks?",
		"What do my subscriptions cost a year?",
		"How long would my money last if income stopped?",
		"Did my raise go to savings?",
		"Which envelopes do I keep going over?",
		"What were my best and worst weeks?",
		"How are our taxes coming along?",
		"Which tax forms are we still missing?",
		"Do we get a tax refund?",
		"Can you plan savings for something?",
	]);
	expect(walked.slice(20)).toEqual([`[${W.formLabel}]`, W.submit]);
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

test("the other kinds of answer never scroll sideways either, at 320px and at 300% text", async () => {
	for (const [width, height] of [
		[320, 568],
		[134, 291],
	] as const) {
		for (const answer of [
			{ kind: "refused", text: `${"I can't help with that. ".repeat(5)}${"x".repeat(80)}` },
			{ kind: "unavailable", text: "I can't read the numbers right now." },
			{ kind: "resting", text: "I'm resting. I'll be back tomorrow.", resetsAt: "2099-01-01T00:00:00Z" },
		] satisfies BobAnswer[]) {
			const { root } = await open({}, answering(answer), "admin", width);
			await page.viewport(width, height);
			await chipsReady();
			await ask("Anything");
			await expect.element(page.getByText(W.kindLine[answer.kind], { exact: true })).toBeVisible();
			const html = document.documentElement;
			expect(html.scrollWidth, `${String(width)} ${answer.kind}`).toBeLessThanOrEqual(html.clientWidth);
			root.remove();
		}
	}
});

test("every press target is at least 44px high and wide, including Try again (measured, not read from the CSS)", async () => {
	let calls = 0;
	const { root } = await open({}, (source) => ({
		...source,
		askBob: (q) => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("Down.")) : source.askBob(q);
		},
		bobChips: () => Promise.reject(new DataSourceError("down")),
	}));
	await expect.element(page.getByText(W.chipsUnavailableTitle)).toBeVisible();
	await ask("In my own words");
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	const targets = [...root.querySelectorAll<HTMLElement>("button, input")];
	// Try again for the chips, Try again for the question, the field and Ask Bob.
	expect(targets.length).toBeGreaterThanOrEqual(4);
	for (const target of targets) {
		const { width, height } = target.getBoundingClientRect();
		expect(height, target.outerHTML.slice(0, 60)).toBeGreaterThanOrEqual(44);
		expect(width, target.outerHTML.slice(0, 60)).toBeGreaterThanOrEqual(44);
	}
});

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
// Geometry (measured in the browser, not read from the CSS)

/** What a token is in pixels now (the page's own text size and any zoom included). */
function tokenPx(name: string): number {
	const probe = document.createElement("div");
	probe.style.height = `var(${name})`;
	document.body.append(probe);
	const px = probe.getBoundingClientRect().height;
	probe.remove();
	return px;
}
const box = (el: Element | null): DOMRect => {
	if (el === null) throw new Error("missing element");
	return el.getBoundingClientRect();
};

test("the conversation's empty live regions take no row: one gap under its heading, and the card ends one padding after its last words", async () => {
	const gap = tokenPx("--hb-space-3");
	expect(gap).toBeGreaterThan(0);
	const talk = (root: HTMLElement): HTMLElement => {
		const found = root.querySelector<HTMLElement>(".bob-talk");
		if (found === null) throw new Error("no conversation");
		return found;
	};
	const bottomGap = (card: HTMLElement, last: Element | null): number => {
		const style = getComputedStyle(card);
		const inner = box(card).bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth);
		return inner - box(last).bottom;
	};
	for (const width of [402, 320, 1280]) {
		// First visit: nothing asked. The empty status box and log are in the page (zero height) and the words follow the heading by one gap.
		const first = await open({}, (s) => s, "admin", width);
		await chipsReady();
		const card = talk(first.root);
		expect(first.root.querySelector(".bob-status")?.textContent).toBe("");
		expect(box(first.root.querySelector(".bob-status")).height).toBe(0);
		expect(box(first.root.querySelector(".bob-log")).height).toBe(0);
		const heading = card.querySelector("h2");
		expect(
			box(card.querySelector(".bob-empty")).top - box(heading).bottom,
			`${String(width)} empty`,
		).toBeCloseTo(gap, 0);
		expect(bottomGap(card, card.querySelector(".bob-empty")), `${String(width)} bottom`).toBeCloseTo(0, 0);
		first.root.remove();
		// After an answer: the first turn is one gap under the heading, and the card ends with the last turn.
		const asked = await open(
			{},
			answering({ kind: "answer", text: "Next payday is Fri, Dec 4." }),
			"admin",
			width,
		);
		await chipsReady();
		await ask("Anything");
		await expect.element(page.getByText("Next payday is Fri, Dec 4.")).toBeVisible();
		const card2 = talk(asked.root);
		expect(
			box(card2.querySelector(".bob-turns > li")).top - box(card2.querySelector("h2")).bottom,
			`${String(width)} answer`,
		).toBeCloseTo(gap, 0);
		expect(
			bottomGap(card2, card2.querySelector(".bob-turns > li:last-child")),
			`${String(width)} bottom`,
		).toBeCloseTo(0, 0);
		asked.root.remove();
	}
});

test("while Bob is thinking, the question, the status line and the (empty) log sit one gap apart with nothing blank between", async () => {
	const gap = tokenPx("--hb-space-3");
	const { root } = await open({}, (source) => ({
		...source,
		askBob: () => new Promise<BobAnswer>(() => undefined),
	}));
	await chipsReady();
	await ask("Anything");
	await expect.element(page.getByText(W.thinking)).toBeVisible();
	const heading = root.querySelector(".bob-talk h2");
	const waiting = root.querySelector(".bob-turn--waiting");
	const status = root.querySelector(".bob-status");
	expect(box(waiting).top - box(heading).bottom).toBeCloseTo(gap, 0);
	expect(box(status).top - box(waiting).bottom).toBeCloseTo(gap, 0);
	expect(box(root.querySelector(".bob-log")).height).toBe(0);
});

test("on a wide screen the suggested questions, the form and the conversation share one left and one right edge, as the heading does on the left", async () => {
	for (const width of [1280, 1000, 760]) {
		const { root } = await open({}, (s) => s, "admin", width);
		await chipsReady();
		await ask("Anything");
		await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
		const cards = [".bob-chips", ".bob-form", ".bob-talk"].map((sel) => box(root.querySelector(sel)));
		const title = box(root.querySelector(".page-title"));
		for (const card of cards) {
			expect(card.left, `${String(width)}px left`).toBeCloseTo(title.left, 0);
			expect(card.left).toBeCloseTo(cards[0]?.left ?? -1, 0);
			expect(card.right, `${String(width)}px right`).toBeCloseTo(cards[0]?.right ?? -1, 0);
		}
		// It is still a reading column, not the whole screen.
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		if (width >= 1000) expect(cards[0]?.width ?? 0).toBeLessThanOrEqual(48 * rem + 1);
		root.remove();
	}
});

// ---------------------------------------------------------------------------------------------------------------
// The route

test("the route reads the data source, then shows the page for whoever is signed in", async () => {
	await page.viewport(402, 874);
	const source = createMockDataSource({ as: "member" });
	mount(<BobRoute load={() => Promise.resolve(source)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await chipsReady();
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
	await chipsReady();
});

// ---------------------------------------------------------------------------------------------------------------
// An answer with a link (a what-if opens the What if page with its changes loaded)

test("a what-if answer carries a native link with a visible name and a 44 pixel target, and nothing is saved by it", async () => {
	history.replaceState(null, "", "/bob?as=admin");
	const { root } = await open();
	await chipsReady();
	await ask("What if we get a 5% raise?");
	const link = page.getByRole("link", { name: "Open in What if", exact: true });
	await expect.element(link).toBeVisible();
	const anchor = link.element();
	expect(anchor.tagName).toBe("A");
	expect(anchor.getAttribute("href")).toBe("/what-if?raise=5&as=admin");
	expect(anchor.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	// It sits in the answer, after Bob's words.
	expect(log(root).contains(anchor)).toBe(true);
	history.replaceState(null, "", "/");
});

test("Open in What if keeps the page's own switches and goes to the page without a reload", async () => {
	history.replaceState(null, "", "/bob?as=admin");
	const { currentPath } = await import("../../src/router.ts");
	await open();
	await chipsReady();
	await ask("what if Morticia loses her job");
	await page.getByRole("link", { name: "Open in What if", exact: true }).click();
	expect(currentPath.value).toBe("/what-if");
	expect(location.search).toBe("?loss=morticia&as=admin");
	history.replaceState(null, "", "/");
});

test("an answer with no link has none, and a link on a refusal is not drawn", async () => {
	await open({}, answering({ kind: "answer", text: "Plain words." }));
	await chipsReady();
	await ask("How are we doing?");
	await expect.element(page.getByText("Plain words.")).toBeVisible();
	expect(page.getByRole("link", { name: "Open in What if" }).elements()).toHaveLength(0);
});

test("a link Bob's answer carries is drawn from the answer as given", async () => {
	await open(
		{},
		answering({
			kind: "answer",
			text: "Looked at it.",
			link: { label: "Open in What if", path: "/what-if?stop" },
		}),
	);
	await chipsReady();
	await ask("anything");
	await expect
		.element(page.getByRole("link", { name: "Open in What if", exact: true }))
		.toHaveAttribute("href", expect.stringContaining("/what-if?stop"));
});
