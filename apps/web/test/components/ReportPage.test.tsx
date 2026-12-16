import { BUG_REPORT_LIMITS, BUG_REPORT_PROBLEM_WORDS } from "@home-budget/core";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { ReportPage } from "../../src/pages/report/ReportPage.tsx";
import { REPORT_WORDS as W } from "../../src/pages/report/report-words.ts";
import { mount, unmountAll, visibleText } from "./render.tsx";

async function open(
	options: MockOptions = {},
	{
		as = "member",
		cameFrom = "/ledger",
		demo = false,
		wrap = (s: DataSource) => s,
		width = 402,
	}: {
		as?: Role;
		cameFrom?: string | undefined;
		demo?: boolean;
		wrap?: (s: DataSource) => DataSource;
		width?: number;
	} = {},
) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ ...options, as });
	const root = mount(<ReportPage source={wrap(mock)} cameFrom={cameFrom} demo={demo} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	// Whether it is set up is read first: wait for the card (or the resting note) to replace "Loading…".
	await expect.poll(() => root.querySelector(".report-card") !== null).toBe(true);
	return { root, mock };
}

const words = () => page.getByRole("textbox", { name: W.textLabel, exact: true });
const pageField = () => page.getByRole("textbox", { name: W.pageLabel, exact: true });
const send = () => page.getByRole("button", { name: W.send, exact: true });
const status = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>("[role=status].report-status");
	if (found === null) throw new Error("no status box");
	return found;
};

test("first visit: one heading, the plain note, a labelled field, the page filled in from where you came and a Send button", async () => {
	const { root } = await open();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
	await expect.element(page.getByText(W.intro)).toBeVisible();
	await expect.element(words()).toBeVisible();
	await expect.element(pageField()).toHaveValue("/ledger");
	await expect.element(send()).toBeVisible();
	// The note is on the page and read with the field.
	expect(visibleText(root)).toContain("Don't type account numbers or amounts.");
	const described = words().element().getAttribute("aria-describedby") ?? "";
	const hint = described
		.split(" ")
		.map((id) => root.ownerDocument.getElementById(id)?.textContent ?? "")
		.join(" ");
	expect(hint).toContain("Don't type account numbers or amounts.");
	expect(hint).toContain(`${String(BUG_REPORT_LIMITS.maxChars)} characters left.`);
	// The privacy sentence is read once: it is the paragraph above the field (which the field points at), not repeated in its hint.
	expect(root.textContent.split("Don't type account numbers or amounts.")).toHaveLength(2);
	expect(root.querySelector(".hb-hint")?.textContent).toBe(
		`${String(BUG_REPORT_LIMITS.maxChars)} characters left.`,
	);
	// The status box is in the page before it has words.
	expect(status(root).textContent).toBe("");
});

test("there is no page to fill in when the person did not come from one", async () => {
	await open({}, { cameFrom: "" });
	await expect.element(pageField()).toHaveValue("");
});

test("the counter counts what is typed, and the field stops at the limit", async () => {
	const { root } = await open();
	await words().fill("Hello");
	expect(visibleText(root)).toContain(`${String(BUG_REPORT_LIMITS.maxChars - 5)} characters left.`);
	await words().fill("x".repeat(BUG_REPORT_LIMITS.maxChars));
	expect(visibleText(root)).toContain(
		`You've reached the limit of ${String(BUG_REPORT_LIMITS.maxChars)} characters.`,
	);
	expect(words().element().getAttribute("maxlength")).toBe(String(BUG_REPORT_LIMITS.maxChars));
});

test("the counter is spoken only as the limit gets close, and never on each key", async () => {
	const { root } = await open();
	const live = (): string =>
		root.querySelector<HTMLElement>("p.visually-hidden[aria-live=polite]")?.textContent ?? "?";
	// The live region is in the page before it has words, and is not a status box (those are for what a press said).
	expect(live()).toBe("");
	expect(root.querySelector("p.visually-hidden[aria-live=polite]")?.getAttribute("role")).toBeNull();
	const max = BUG_REPORT_LIMITS.maxChars;
	const at = async (left: number): Promise<string> => {
		await words().fill("x".repeat(max - left));
		return live();
	};
	expect(await at(500)).toBe("");
	expect(await at(101)).toBe("");
	expect(await at(100)).toBe("100 characters or fewer left.");
	expect(await at(99)).toBe("100 characters or fewer left.");
	expect(await at(21)).toBe("100 characters or fewer left.");
	expect(await at(20)).toBe("20 characters or fewer left.");
	expect(await at(1)).toBe("20 characters or fewer left.");
	expect(await at(0)).toBe(`You've reached the limit of ${String(max)} characters.`);
	// Back below the first warning, it says nothing again.
	expect(await at(300)).toBe("");
});

test("Send with nothing typed says so on the field, sends nothing and keeps focus there", async () => {
	const { root, mock } = await open();
	await send().click();
	await expect.element(page.getByText(BUG_REPORT_PROBLEM_WORDS.empty)).toBeVisible();
	expect(words().element().getAttribute("aria-invalid")).toBe("true");
	expect(root.ownerDocument.activeElement).toBe(words().element());
	expect(mock.bugReportsLogged()).toEqual([]);
});

test("a good report is sent, says the number it was logged under and offers another; the words are gone", async () => {
	const { root, mock } = await open();
	await words().fill("The Save button does nothing, and I lost $12.50 of typing.");
	await send().click();
	await expect.element(page.getByText("Report sent")).toBeVisible();
	expect(status(root).textContent).toContain("logged as #101");
	expect(root.ownerDocument.activeElement).toBe(status(root));
	expect(root.querySelector("textarea")).toBeNull();
	expect(mock.bugReportsLogged()).toEqual([
		{ number: 101, text: "The Save button does nothing, and I lost [amount] of typing.", page: "/ledger" },
	]);
	// Another report: a clean form, focus on the words.
	await page.getByRole("button", { name: W.another }).click();
	await expect.element(words()).toHaveValue("");
	expect(root.ownerDocument.activeElement).toBe(words().element());
});

test("both roles can send", async () => {
	for (const as of ["member", "admin"] as const) {
		unmountAll();
		const { root } = await open({}, { as });
		await words().fill("It broke");
		await send().click();
		await expect.element(page.getByText("Report sent")).toBeVisible();
		expect(status(root).textContent).toContain("#101");
	}
});

test("sending: the button says so and a second press does nothing", async () => {
	let sent = 0;
	let finish: () => void = () => {};
	const { root } = await open(
		{},
		{
			wrap: (source) => ({
				...source,
				sendBugReport: () => {
					sent += 1;
					return new Promise((resolve) => {
						finish = () => {
							resolve({ kind: "logged", number: 9 });
						};
					});
				},
			}),
		},
	);
	await words().fill("It broke");
	await send().click();
	await expect.element(page.getByRole("button", { name: W.sending, exact: true })).toBeVisible();
	expect(status(root).textContent).toContain(W.sendingStatus);
	expect(
		page.getByRole("button", { name: W.sending, exact: true }).element().getAttribute("aria-disabled"),
	).toBe("true");
	// A press while it is on its way does nothing (a real click would wait for an enabled button).
	const pressed = page.getByRole("button", { name: W.sending, exact: true }).element();
	if (!(pressed instanceof HTMLElement)) throw new Error("not a button");
	pressed.click();
	expect(sent).toBe(1);
	finish();
	await expect.element(page.getByText("Report sent")).toBeVisible();
});

test("too many reports this hour: said in words, the words stay in the box", async () => {
	const { root } = await open({ bugReport: "limit" });
	await words().fill("It broke");
	await send().click();
	await expect.element(page.getByText(W.limitTitle)).toBeVisible();
	expect(status(root).textContent).toContain(W.limitBody);
	await expect.element(words()).toHaveValue("It broke");
});

test("the general write limit says its own calm words, not the hourly report limit, and the words stay", async () => {
	const calm =
		"That's a lot of changes in a short time. Nothing was lost. Wait about 13 seconds and try again.";
	const { root } = await open(
		{},
		{
			wrap: (source) => ({
				...source,
				sendBugReport: () =>
					Promise.reject(new DataSourceError(calm, { status: 429, code: "too_many_requests" })),
			}),
		},
	);
	await words().fill("It broke");
	await send().click();
	await expect.element(page.getByText(W.busyTitle)).toBeVisible();
	expect(status(root).textContent).toContain(calm);
	expect(status(root).textContent).not.toContain(W.limitBody);
	expect(status(root).textContent).not.toContain(W.unreachableTitle);
	await expect.element(words()).toHaveValue("It broke");
});

test("GitHub not taking it: said in words, nothing saved, the words stay", async () => {
	const { root } = await open({ bugReport: "fail" });
	await words().fill("It broke");
	await send().click();
	await expect.element(page.getByText(W.failedTitle)).toBeVisible();
	expect(status(root).textContent).toContain(W.keptWords);
	await expect.element(words()).toHaveValue("It broke");
	expect(root.ownerDocument.activeElement).toBe(status(root));
});

test("no connection while sending: said in words, the words stay", async () => {
	await open(
		{},
		{
			wrap: (source) => ({
				...source,
				sendBugReport: () => Promise.reject(new Error("down")),
			}),
		},
	);
	await words().fill("It broke");
	await send().click();
	await expect.element(page.getByText(W.unreachableTitle)).toBeVisible();
	await expect.element(words()).toHaveValue("It broke");
});

test("words that are only numbers are refused on the field, in core's words", async () => {
	await open();
	await words().fill("1234567");
	await send().click();
	await expect.element(page.getByText(BUG_REPORT_PROBLEM_WORDS["nothing-left"])).toBeVisible();
	await expect.element(words()).toHaveValue("1234567");
});

test("not set up: a resting note, no form, nothing to press", async () => {
	const { root } = await open({ bugReport: "off" });
	await expect.element(page.getByText(W.offTitle)).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	expect(root.querySelector("textarea")).toBeNull();
	expect(visibleText(root)).toContain("Don't type account numbers or amounts.");
	// The resting note is in the focusable status box too.
	expect(status(root).textContent).toContain(W.offTitle);
	expect(status(root).tabIndex).toBe(-1);
});

test("found not to be set up when sending: the form gives way to the resting note, and focus goes to it", async () => {
	const { root } = await open(
		{},
		{ wrap: (source) => ({ ...source, sendBugReport: () => Promise.resolve({ kind: "off" }) }) },
	);
	await words().fill("It broke");
	await send().click();
	await expect.element(page.getByText(W.offTitle)).toBeVisible();
	expect(root.ownerDocument.activeElement).toBe(status(root));
});

test("the demo says nothing is sent anywhere", async () => {
	const { root } = await open({}, { demo: true });
	expect(visibleText(root)).toContain(W.demoNote);
});

test("the status can't be read: Loading, then an error with Try again", async () => {
	await page.viewport(402, 874);
	const mock = createMockDataSource({ as: "member" });
	let tries = 0;
	const source: DataSource = {
		...mock,
		bugReportStatus: () => {
			tries += 1;
			return tries === 1 ? Promise.reject(new Error("down")) : mock.bugReportStatus();
		},
	};
	mount(<ReportPage source={source} cameFrom="/ledger" demo={false} />);
	await expect.element(page.getByText(W.loadError)).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(words()).toBeVisible();
});

test("at 320px and 300% text nothing scrolls sideways", async () => {
	const { root } = await open({}, { width: 320 });
	root.ownerDocument.documentElement.style.fontSize = "300%";
	await words().fill("x".repeat(400));
	expect(root.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(
		root.ownerDocument.documentElement.clientWidth,
	);
	root.ownerDocument.documentElement.style.fontSize = "";
});

test("every control is at least 44px tall", async () => {
	const { root } = await open();
	for (const control of root.querySelectorAll<HTMLElement>("textarea, input, button")) {
		expect(control.getBoundingClientRect().height, control.outerHTML.slice(0, 60)).toBeGreaterThanOrEqual(44);
	}
});
