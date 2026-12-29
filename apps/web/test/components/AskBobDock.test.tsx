import { BOB_QUESTION_MAX, type BobAnswer } from "@home-budget/core";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { App } from "../../src/App.tsx";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { DEMO_FREE_TEXT_WORDS } from "../../src/data/mock-bob.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { AskBobDock } from "../../src/pages/bob/AskBobDock.tsx";
import { bobChatFor } from "../../src/pages/bob/bob-chat.ts";
import { DockContext } from "../../src/pages/bob/dock-context.ts";
import { DOCK_WORDS as D } from "../../src/pages/bob/bob-dock-words.ts";
import { BOB_WORDS as W } from "../../src/pages/bob/bob-words.ts";
import { routes } from "../../src/routes.tsx";
import { switchDemoTo } from "../../src/demo-switch.ts";
import { navigate } from "../../src/router.ts";
import { mount, spokenText } from "./render.tsx";

afterEach(async () => {
	history.replaceState(null, "", "/");
	await page.viewport(414, 800);
	document.documentElement.style.removeProperty("font-size");
});

/** The box on its own under a heading, as a page with the registry flag draws it. */
async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	as: Role = "admin",
	width = 402,
) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ ...options, as });
	const source = wrap(mock);
	const root = mount(
		<DockContext.Provider value={true}>
			<h1>A page</h1>
			<AskBobDock source={source} onSaved={() => undefined} />
			<p>The page's own first card</p>
		</DockContext.Provider>,
	);
	await expect.element(page.getByRole("textbox", { name: D.label, exact: true })).toBeVisible();
	return { root, source: mock };
}
const answering =
	(answer: BobAnswer) =>
	(source: DataSource): DataSource => ({ ...source, askBob: () => Promise.resolve(answer) });
const field = () => page.getByRole("textbox", { name: D.label, exact: true });
const askButton = () => page.getByRole("button", { name: D.ask, exact: true });
const status = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".bob-dock-status");
	if (found === null) throw new Error("no status");
	return found;
};
const ask = async (text: string): Promise<void> => {
	await field().fill(text);
	await askButton().click();
};
const openFold = async (): Promise<void> => {
	await page.getByText(W.chipsHeading, { exact: true }).click();
};

// ---------------------------------------------------------------------------------------------------------------
// Idle

test("idle: a labelled field, one Ask button, a hint, a shut fold of suggestions and an empty status in the page before it has words", async () => {
	const { root } = await open();
	const section = root.querySelector("section.bob-dock");
	expect(section?.getAttribute("aria-labelledby")).not.toBeNull();
	expect(root.querySelector("label")?.textContent).toBe(D.label);
	expect(spokenText(root.querySelector(".hb-hint") ?? root)).toBe(D.hint);
	await expect.element(askButton()).toBeVisible();
	expect(status(root).getAttribute("role")).toBe("status");
	expect(status(root).textContent).toBe("");
	// Nothing in the box is a heading: the page's own h1 stays the only one.
	expect(root.querySelectorAll("h1,h2,h3")).toHaveLength(1);
	// The suggestions sit in one native fold, shut.
	await expect.poll(() => root.querySelector("details.bob-suggest")).not.toBeNull();
	expect(root.querySelector("details")?.open).toBe(false);
	await expect.element(page.getByText(W.chipsHeading, { exact: true })).toBeVisible();
});

test("it doesn't take focus when the page loads", async () => {
	const { root } = await open();
	expect(root.contains(document.activeElement) && document.activeElement !== document.body).toBe(false);
});

test("it draws nothing unless the page's route has the flag", () => {
	const root = mount(<AskBobDock source={createMockDataSource({})} onSaved={() => undefined} />);
	expect(root.querySelector(".bob-dock")).toBeNull();
	expect(root.textContent).toBe("");
});

test("the registry flags exactly the pages that have the box, and never Help, Emergency or the editors", () => {
	const flagged = routes.filter((route) => route.askBobDock === true).map((route) => route.path);
	expect(flagged.sort()).toEqual(["/dashboard", "/envelopes", "/ledger", "/spend"]);
});

test("both people are offered every suggested question in the fold", async () => {
	for (const as of ["admin", "member"] as const) {
		const { root } = await open({}, (s) => s, as);
		await openFold();
		await expect.element(page.getByRole("button", { name: "What bills are coming up?" })).toBeVisible();
		const chips = [...root.querySelectorAll<HTMLButtonElement>(".bob-suggest button")];
		expect(
			chips.map((b) => b.textContent),
			as,
		).toEqual([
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
		for (const chip of chips) expect(chip.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		mountedCleanup();
	}
});
function mountedCleanup(): void {
	for (const el of document.body.querySelectorAll("body > div")) el.remove();
}

test("Enter while Bob is still answering asks nothing more and keeps what was typed", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		askBob: () => {
			calls += 1;
			return new Promise<BobAnswer>(() => undefined);
		},
	}));
	await ask("First question");
	await expect.element(page.getByText(W.thinking)).toBeVisible();
	await field().fill("Second question");
	await field().click();
	await userEvent.keyboard("{Enter}");
	expect(calls).toBe(1);
	expect((field().element() as HTMLInputElement).value).toBe("Second question");
	expect(document.querySelector(".bob-dock-status")?.textContent).toBe(W.thinking);
});

test("a question that failed on one page is still there on the next, with Ask again", async () => {
	const mock = createMockDataSource({ as: "admin" });
	const source: DataSource = { ...mock, askBob: () => Promise.reject(new DataSourceError("Down.")) };
	await bobChatFor(source).ask("When is the next payday?");
	const root = mount(
		<DockContext.Provider value={true}>
			<AskBobDock source={source} onSaved={() => undefined} />
		</DockContext.Provider>,
	);
	await expect.element(page.getByRole("button", { name: D.askAgain })).toBeVisible();
	expect(status(root).textContent).toContain("Down.");
});

/** What a token is in pixels now. */
function tokenPx(name: string): number {
	const probe = document.createElement("div");
	probe.style.height = `var(${name})`;
	document.body.append(probe);
	const px = probe.getBoundingClientRect().height;
	probe.remove();
	return px;
}

test("the empty status takes no row: the fold sits one gap under the form, and an answer sits between them with one gap each side", async () => {
	const { root } = await open({}, answering({ kind: "answer", text: "Next payday is Fri, Dec 4." }));
	await expect.element(page.getByText(W.chipsHeading, { exact: true })).toBeVisible();
	const gap = tokenPx("--hb-space-3");
	const form = root.querySelector(".bob-dock-form")?.getBoundingClientRect();
	const fold = root.querySelector("details")?.getBoundingClientRect();
	expect(Math.round((fold?.top ?? 0) - (form?.bottom ?? 0))).toBe(Math.round(gap));
	await ask("When?");
	await expect.element(page.getByText("Next payday is Fri, Dec 4.")).toBeVisible();
	const formNow = root.querySelector(".bob-dock-form")?.getBoundingClientRect();
	const statusNow = status(root).getBoundingClientRect();
	const actions = root.querySelector(".bob-dock-actions")?.getBoundingClientRect();
	const foldNow = root.querySelector("details")?.getBoundingClientRect();
	expect(Math.round(statusNow.top - (formNow?.bottom ?? 0))).toBe(Math.round(gap));
	expect(Math.round((actions?.top ?? 0) - statusNow.bottom)).toBe(Math.round(gap));
	expect(Math.round((foldNow?.top ?? 0) - (actions?.bottom ?? 0))).toBe(Math.round(gap));
});

// ---------------------------------------------------------------------------------------------------------------
// Thinking, answers and every kind of answer

test("thinking: the status says so, the Ask button waits, then the answer lands in the status and focus stays on the field", async () => {
	let release: (a: BobAnswer) => void = () => undefined;
	const { root } = await open({}, (source) => ({
		...source,
		askBob: () =>
			new Promise<BobAnswer>((resolve) => {
				release = resolve;
			}),
	}));
	await field().fill("When is payday?");
	await askButton().click();
	await expect.element(page.getByText(W.thinking)).toBeVisible();
	expect(status(root).textContent).toBe(W.thinking);
	expect(askButton().element().getAttribute("aria-disabled")).toBe("true");
	release({ kind: "answer", text: "Next payday is Fri, Dec 4." });
	await expect.element(page.getByText("Next payday is Fri, Dec 4.")).toBeVisible();
	expect(status(root).textContent).toContain("Next payday is Fri, Dec 4.");
	expect(status(root).textContent).toContain("When is payday?");
	expect(document.activeElement).toBe(field().element());
	expect((field().element() as HTMLInputElement).value).toBe("");
	// The answer has no kind line (it is an answer), and a way on and a way out.
	expect(root.querySelector(".bob-kind")).toBeNull();
	await expect.element(page.getByRole("button", { name: D.closeLabel })).toBeVisible();
});

test("a suggestion that would write something has its Confirm and Cancel right in the box, and takes focus", async () => {
	const { root } = await open(
		{},
		answering({
			kind: "proposal",
			text: "Here is the charge I would add. Nothing is saved until you confirm.",
			choices: [{ id: "p1", label: "Add the charge", text: "Add $12.50 at Corner Market on Groceries." }],
			expiresAt: "2026-12-03T15:15:00.000Z",
		}),
	);
	await ask("add a charge of $12.50 at Corner Market on Groceries");
	const heading = page.getByRole("heading", { level: 2, name: W.proposal.heading });
	await expect.element(heading).toBeVisible();
	expect(document.activeElement).toBe(heading.element());
	expect(status(root).textContent).toContain("Here is the charge I would add.");
	expect(root.querySelector(".bob-kind")?.textContent).toBe(W.kindLine.proposal);
	for (const name of [W.proposal.confirm, W.proposal.cancel]) {
		await expect.element(page.getByRole("button", { name, exact: true })).toBeVisible();
	}
});

test("the counter joins the hint only near the limit, and says when the limit is reached", async () => {
	const { root } = await open();
	const hint = (): string => root.querySelector(".hb-field > .hb-hint")?.textContent ?? "";
	await field().fill("x".repeat(BOB_QUESTION_MAX - 51));
	expect(hint()).toBe(D.hint);
	await field().fill("x".repeat(BOB_QUESTION_MAX - 50));
	expect(hint()).toBe(`${D.hint} ${W.limit(50)}`);
	await field().fill("x".repeat(BOB_QUESTION_MAX + 20));
	expect(hint()).toBe(`${D.hint} ${W.limit(0)}`);
});

test("a resting Bob who is back some other day says which day", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		askBob: () =>
			Promise.resolve({
				kind: "resting",
				text: "I'm resting.",
				resetsAt: new Date(source.now().getTime() + 72 * 3_600_000).toISOString(),
			}),
	}));
	await ask("anything");
	await expect.element(page.getByText(/^Bob is back \w{3}, \w{3} \d{1,2} at /)).toBeVisible();
	expect(status(root).textContent).toContain("I'm resting.");
});

test("an ordinary answer has no kind line; refused, unavailable and resting each differ by outline as well as words", async () => {
	const looks: string[] = [];
	for (const answer of [
		{ kind: "answer", text: "Plain." },
		{ kind: "refused", text: "No." },
		{ kind: "unavailable", text: "Not now." },
		{ kind: "resting", text: "Later.", resetsAt: "2099-01-01T00:00:00Z" },
	] satisfies BobAnswer[]) {
		const { root } = await open({}, answering(answer));
		await ask("anything");
		await expect.element(page.getByText(answer.text, { exact: true })).toBeVisible();
		const message = root.querySelector(".bob-msg--bob");
		if (message === null) throw new Error("no answer");
		const style = getComputedStyle(message);
		looks.push(`${style.borderInlineStartWidth} ${style.borderInlineStartColor}`);
		expect(root.querySelector(".bob-kind") === null, answer.kind).toBe(answer.kind === "answer");
		mountedCleanup();
	}
	expect(new Set(looks).size).toBe(4);
});

test("the fold's summary is a Tab stop before its questions, and Enter and Space work it and them", async () => {
	const { root } = await open();
	await expect.poll(() => root.querySelector("summary")).not.toBeNull();
	root.querySelector("summary")?.focus();
	await userEvent.keyboard("{Enter}");
	expect(root.querySelector("details")?.open).toBe(true);
	await userEvent.tab();
	const first = root.querySelector(".bob-suggest button");
	expect(document.activeElement).toBe(first);
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText(/^Checking today is/)).toBeVisible();
	await userEvent.keyboard(" ");
	await expect.poll(() => root.querySelectorAll(".bob-dock-turn")).toHaveLength(1);
});

test("a suggested question answers from the mock household's facts and focus stays on that question", async () => {
	const { root } = await open();
	await openFold();
	const chip = page.getByRole("button", { name: "When is the next payday?" });
	await chip.click();
	await expect.element(page.getByText(/^Next payday/)).toBeVisible();
	expect(status(root).textContent).toContain("When is the next payday?");
	expect(document.activeElement).toBe(chip.element());
});

test("a multi-line answer keeps its lines, and markup in a question or answer is never turned into elements", async () => {
	const { root } = await open(
		{},
		answering({ kind: "answer", text: "Line one\nLine two <b>x</b>\nLine three" }),
	);
	await ask("<img src=x onerror=alert(1)>");
	await expect.element(page.getByText("Line three")).toBeVisible();
	const paragraphs = [...root.querySelectorAll(".bob-dock-turn .bob-words p, .bob-dock-turn .bob-words > *")];
	expect(spokenText(status(root))).toContain("Line one");
	expect(paragraphs.length).toBeGreaterThanOrEqual(3);
	expect(root.querySelector(".bob-dock-turn img, .bob-dock-turn b")).toBeNull();
	expect(status(root).textContent).toContain("<img src=x onerror=alert(1)>");
});

test("the other kinds of answer have a written kind line", async () => {
	for (const [answer, line] of [
		[{ kind: "refused", text: "I can't help with investing." }, W.kindLine.refused],
		[{ kind: "unavailable", text: "I can't read the numbers right now." }, W.kindLine.unavailable],
	] as const) {
		await open({}, answering(answer));
		await ask("Anything");
		await expect.element(page.getByText(line, { exact: true })).toBeVisible();
		await expect.element(page.getByText(answer.text)).toBeVisible();
		mountedCleanup();
	}
});

test("a resting Bob: his line, the kind line and when he is back", async () => {
	const base = createMockDataSource({ as: "admin" });
	const tomorrow = new Date(base.now().getTime() + 24 * 3_600_000).toISOString();
	const { root } = await open(
		{},
		answering({ kind: "resting", text: "I'm resting. I'll be back tomorrow.", resetsAt: tomorrow }),
	);
	await ask("Anything");
	await expect.element(page.getByText(W.kindLine.resting, { exact: true })).toBeVisible();
	await expect.element(page.getByText(/^Back at \d{1,2}:\d{2} (AM|PM)\.$/)).toBeVisible();
	expect(root.querySelector(".bob-back")?.textContent).not.toMatch(/tomorrow/i);
});

test("the demo answers a typed question with the words that say it needs the real app (no model in the demo)", async () => {
	await open();
	await ask("Can I afford a boat?");
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
});

test("an empty Ask puts the reason on the field and focus in it; typing clears it", async () => {
	const { root } = await open();
	await askButton().click();
	await expect.element(page.getByText(D.empty)).toBeVisible();
	expect(document.activeElement).toBe(field().element());
	expect(field().element().getAttribute("aria-invalid")).toBe("true");
	expect(field().element().getAttribute("aria-describedby")).toContain(
		root.querySelector(".hb-error-text")?.id ?? "missing",
	);
	expect(status(root).textContent).toBe("");
	await field().fill("x");
	expect(root.querySelector(".hb-error-text")).toBeNull();
	expect(field().element().getAttribute("aria-invalid")).toBeNull();
});

test("pressing Enter in the field asks", async () => {
	await open();
	await field().fill("How is the weather in the tower?");
	await field().click();
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	expect(document.activeElement).toBe(field().element());
});

// ---------------------------------------------------------------------------------------------------------------
// Failures

test("a network error says so with Ask again; Ask again after a typed question returns focus to the field and answers", async () => {
	let calls = 0;
	const { root } = await open({}, (source) => ({
		...source,
		askBob: (question) => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("Down.")) : source.askBob(question);
		},
	}));
	await ask("In my own words");
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	expect(status(root).textContent).toContain("Down.");
	expect(root.querySelector(".bob-dock-turn")).toBeNull();
	await page.getByRole("button", { name: D.askAgain }).click();
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	expect(calls).toBe(2);
	expect(document.activeElement).toBe(field().element());
});

test("Ask again after a suggested question returns focus to that question", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		askBob: (question) => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("Down.")) : source.askBob(question);
		},
	}));
	await openFold();
	const chip = page.getByRole("button", { name: "When is the next payday?" });
	await chip.click();
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	await page.getByRole("button", { name: D.askAgain }).click();
	await expect.element(page.getByText(/^Next payday/)).toBeVisible();
	expect(document.activeElement).toBe(chip.element());
});

test("Ask again after a suggested question opens the fold again if it was shut, and returns focus there", async () => {
	let calls = 0;
	const { root } = await open({}, (source) => ({
		...source,
		askBob: (question) => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("Down.")) : source.askBob(question);
		},
	}));
	await openFold();
	const chip = page.getByRole("button", { name: "When is the next payday?" });
	await chip.click();
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	await openFold();
	expect(root.querySelector("details")?.open).toBe(false);
	await page.getByRole("button", { name: D.askAgain }).click();
	await expect.element(page.getByText(/^Next payday/)).toBeVisible();
	expect(root.querySelector("details")?.open).toBe(true);
	expect(document.activeElement).toBe(chip.element());
});

test("the suggested questions failing doesn't stop the field, and Load the questions again reads them", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		bobChips: () => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("down")) : source.bobChips();
		},
	}));
	await expect.element(page.getByText(D.chipsUnavailable)).toBeVisible();
	await ask("In my own words");
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	await page.getByRole("button", { name: D.chipsRetry }).click();
	await expect.element(page.getByText(W.chipsHeading, { exact: true })).toBeVisible();
});

test("the suggested questions loading: the field is there and nothing else is drawn for them", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(field()).toBeVisible();
	expect(root.querySelector(".bob-suggest")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Close and keep talking

test("Close clears the answer and puts focus back in the field", async () => {
	const { root } = await open({}, answering({ kind: "answer", text: "Next payday is Fri, Dec 4." }));
	await ask("When?");
	await expect.element(page.getByText("Next payday is Fri, Dec 4.")).toBeVisible();
	await page.getByRole("button", { name: D.closeLabel }).click();
	await expect.poll(() => status(root).textContent).toBe("");
	expect(root.querySelector(".bob-dock-actions")).toBeNull();
	expect(document.activeElement).toBe(field().element());
});

test("the Close button's name starts with its visible word", () => {
	expect(D.closeLabel.startsWith(D.close)).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------
// In the app: where it sits

const PLACED = ["/spend", "/dashboard", "/ledger", "/envelopes"] as const;

for (const as of ["admin", "member"] as const) {
	for (const path of PLACED) {
		test(`${as} on ${path}: the box is right under the one h1, before the page's first card, and is the only one`, async () => {
			history.replaceState(null, "", `${path}?as=${as}`);
			navigate(path, { replace: true });
			const root = mount(<App />);
			await expect.element(field()).toBeVisible();
			const main = root.querySelector("main");
			const h1 = main?.querySelector("h1");
			const dock = main?.querySelector(".bob-dock");
			expect(main?.querySelectorAll(".bob-dock")).toHaveLength(1);
			expect(h1?.nextElementSibling).toBe(dock);
			expect(document.activeElement?.closest(".bob-dock")).toBeNull();
		});
	}
}

test("on Can I spend this? the box sits above the check form, and Check is still one button with that name", async () => {
	history.replaceState(null, "", "/spend?as=member");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("button", { name: "Check", exact: true })).toBeVisible();
	const dock = root.querySelector(".bob-dock");
	const form = root.querySelector(".spend-form");
	expect(dock !== null && form !== null).toBe(true);
	expect(
		(dock?.compareDocumentPosition(form ?? dock) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
	).toBeGreaterThan(0);
	// With the fold shut no suggested question shares the name "Check".
	expect(page.getByRole("button", { name: "Check" }).elements()).toHaveLength(1);
});

for (const path of ["/help", "/emergency", "/settings", "/account", "/reconcile", "/aliases"] as const) {
	test(`${path} has no docked box`, async () => {
		history.replaceState(null, "", `${path}?as=admin`);
		navigate(path, { replace: true });
		const root = mount(<App />);
		await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
		expect(root.querySelector(".bob-dock")).toBeNull();
	});
}

test("the old Ask Bob address goes to Can I spend this?, with its switches, and Back doesn't return to it", async () => {
	history.replaceState(null, "", "/bob?as=member");
	navigate("/bob?as=member", { replace: true });
	const before = history.length;
	mount(<App />);
	await expect.poll(() => location.pathname).toBe("/spend");
	expect(location.search).toBe("?as=member");
	expect(history.length).toBe(before);
	await expect.element(field()).toBeVisible();
});

test("nothing in the app links to the old page: not the menu, the tab bar or the box", async () => {
	history.replaceState(null, "", "/spend?as=admin");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await ask("In my own words");
	await expect.element(page.getByText(DEMO_FREE_TEXT_WORDS)).toBeVisible();
	const links = [...root.querySelectorAll("a")].map((a) => new URL(a.href).pathname);
	expect(links).toContain("/ledger");
	expect(links).not.toContain("/bob");
});

test("switching the demo to the other person starts a new conversation: nothing the admin asked is in the Member's box", async () => {
	history.replaceState(null, "", "/spend?as=admin");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(field()).toBeVisible();
	await ask("What the admin asked");
	await expect.element(page.getByText("What the admin asked")).toBeVisible();
	switchDemoTo("member");
	await expect.poll(() => location.search).toBe("?as=member");
	await expect.element(field()).toBeVisible();
	await expect.element(page.getByText("What the admin asked")).not.toBeInTheDocument();
	expect(root.querySelector(".bob-dock-turn")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Fit: nothing scrolls sideways; every target is 44px

const SIZES = [
	{ label: "402px", width: 402, text: undefined },
	{ label: "320px", width: 320, text: undefined },
	{ label: "320px at 300% text", width: 320, text: "300%" },
	{ label: "1280px", width: 1280, text: undefined },
] as const;

for (const { label, width, text } of SIZES) {
	test(`${label}: every state fits the width, and every target is at least 44px`, async () => {
		if (text !== undefined) document.documentElement.style.setProperty("font-size", text, "important");
		const long = "Groceries: $127.60 left, of $245.00, through Sunday. ".repeat(6);
		const { root } = await open(
			{},
			answering({ kind: "answer", text: `${long}\n${"x".repeat(120)}` }),
			"admin",
			width,
		);
		await openFold();
		await ask("y".repeat(200));
		await expect.element(page.getByText(long.trim())).toBeVisible();
		const html = document.documentElement;
		expect(html.scrollWidth, label).toBeLessThanOrEqual(html.clientWidth);
		for (const el of root.querySelectorAll<HTMLElement>(".bob-dock *")) {
			if (!el.checkVisibility()) continue;
			expect(el.getBoundingClientRect().right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(
				html.clientWidth + 1,
			);
		}
		const targets = root.querySelectorAll<HTMLElement>(
			".bob-dock button, .bob-dock summary, .bob-dock a, .bob-dock input",
		);
		for (const target of targets) {
			if (!target.checkVisibility()) continue;
			expect(target.getBoundingClientRect().height, `${label}: ${target.tagName}`).toBeGreaterThanOrEqual(44);
		}
	});
}

test("a failure and the other answers fit at 320px at 300% text too", async () => {
	document.documentElement.style.setProperty("font-size", "300%", "important");
	await open(
		{},
		(source) => ({
			...source,
			askBob: () => Promise.reject(new DataSourceError("Can't reach the server right now. ".repeat(4))),
		}),
		"member",
		320,
	);
	await ask("A question");
	await expect.element(page.getByText(W.errorTitle)).toBeVisible();
	const html = document.documentElement;
	expect(html.scrollWidth).toBeLessThanOrEqual(html.clientWidth);
});

test("while Bob is thinking the status holds one short line and nothing else", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		askBob: () => new Promise<BobAnswer>(() => undefined),
	}));
	await ask("Hold on");
	await expect.element(page.getByText(W.thinking)).toBeVisible();
	expect(root.querySelector(".bob-dock-actions")).toBeNull();
	expect(root.querySelector(".bob-dock-turn")).toBeNull();
});

test("a what-if answer in the box has the link too, as a native link", async () => {
	await open(
		{},
		answering({
			kind: "answer",
			text: "Tried it.",
			link: { label: "Open in What if", path: "/what-if?raise=5" },
		}),
	);
	await field().fill("what if we get a 5% raise");
	await askButton().click();
	const link = page.getByRole("link", { name: "Open in What if", exact: true });
	await expect.element(link).toBeVisible();
	expect(link.element().getAttribute("href")).toBe("/what-if?raise=5");
	expect(link.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});
