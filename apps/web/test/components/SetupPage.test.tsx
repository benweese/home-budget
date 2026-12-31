import { ENVELOPE_SKIP_BLOCKED_WORDS, envelopeSkip } from "@home-budget/core";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { mockOptionsFromSearch, type MockOptions } from "../../src/data/mock-options.ts";
import { NotForYou, SetupPage } from "../../src/pages/setup/SetupPage.tsx";
import { SetupBanner } from "../../src/pages/setup/SetupBanner.tsx";
import type { DismissStore } from "../../src/pages/setup/setup-banner-dismiss.ts";
import { SETUP_WORDS as W } from "../../src/pages/setup/setup-words.ts";
import { mount } from "./render.tsx";

/** A tab's storage that lives in memory. */
const fakeStore = (): DismissStore => {
	let held: string | null = null;
	return {
		read: () => held,
		write: (value) => {
			held = value;
		},
	};
};

const EMPTY = mockOptionsFromSearch("?setup=empty&as=admin", true);

async function open(options: MockOptions = EMPTY) {
	await page.viewport(402, 844);
	const source = createMockDataSource({ as: "admin", ...options });
	const root = mount(<SetupPage role="admin" source={source} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "Who is in the household" }))
		.toBeVisible();
	return { root, source };
}
// Built from parts so no phone-shaped number sits in the source.
const phoneDigits = ["555", "0142"].join("");
const button = (name: string | RegExp) => page.getByRole("button", { name });
const field = (name: string) => page.getByRole("textbox", { name, exact: false });
const status = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>("[data-setup-focus='status']");
	if (found === null) throw new Error("no status box");
	return found;
};

test("a new household walks through every step to done, saving through the pages' own writes", async () => {
	const { root, source } = await open();
	await expect.element(page.getByText(/^Step 1 of 6\./)).toBeVisible();
	// The checklist says each state in words.
	expect(root.textContent).toContain("1 of 5 steps are done.");
	await button(W.skip).click();

	// Step 2: the bank, with the Settings page's own token form.
	await expect.element(page.getByRole("heading", { level: 2, name: "Bank connection" })).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe("Bank connection");
	await page.getByLabelText("SimpleFIN setup token", { exact: false }).fill("aGVsbG8gd29ybGQgdG9rZW4gaGVyZQ");
	await page.getByRole("button", { name: /^Connect/ }).click();
	await expect.element(page.getByText(W.bankDone)).toBeVisible();
	await button(W.next).click();

	// Step 3: a paycheck.
	await expect.element(page.getByRole("heading", { level: 2, name: "Paydays" })).toBeVisible();
	await page.getByLabelText(W.paydayNext).fill("2026-12-11");
	await field(W.paydayAmount).fill("2100");
	await button(W.paydayAdd).click();
	await expect.element(page.getByText(W.paydayAddedTitle)).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(status(root));
	await button(W.next).click();

	// Step 4: the weekly amounts.
	await expect.element(page.getByRole("heading", { level: 2, name: "Envelopes" })).toBeVisible();
	await field("Groceries, each week").fill("225");
	await field("Shopping, each week").fill("90");
	await field("Eating out, each week").fill("75");
	await button(W.weeklySave).click();
	await expect.element(page.getByText(W.weeklySavedTitle)).toBeVisible();
	await button(W.next).click();

	// Step 5: the numbers, then Save and next goes on to the summary with the saved words still showing.
	await expect.element(page.getByRole("heading", { level: 2, name: "Settings" })).toBeVisible();
	await field("Household time zone").fill("America/Chicago");
	await field("Cushion in dollars").fill("500");
	await field("Escrow in dollars").fill("1500");
	await button(W.saveNext).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "All set" })).toBeVisible();
	// A new database has other required settings the wizard never asks for: it does not say everything is set up.
	await expect.element(page.getByText(W.doneStepsDone)).toBeVisible();
	expect(root.textContent).not.toContain(W.doneComplete);
	expect(root.textContent).toContain("5 of 5 steps are done.");
	expect(root.textContent).toContain("other settings still need a value");
	expect(root.textContent).toContain("Settings saved");
	// No link to another page here: the sidebar already reaches both (apps/web/CLAUDE.md, Navigation).
	expect(root.querySelector("a")).toBeNull();
	const settings = await source.settingsSnapshot();
	expect(settings.settings.find((s) => s.key === "cushion")?.rows.at(-1)?.value).toBe("50000");
});

test("a step can be skipped and entered again, and back returns to the step before", async () => {
	const { root } = await open();
	await button(W.skip).click();
	await button(W.back).click();
	await expect
		.element(page.getByRole("heading", { level: 2, name: "Who is in the household" }))
		.toBeVisible();
	await button(W.skip).click();
	await button(W.skip).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Paydays" })).toBeVisible();
	// The checklist on the summary takes you to any step.
	await button(W.skip).click();
	await button(W.skip).click();
	await button(W.skip).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "All set" })).toBeVisible();
	await expect.element(page.getByText(W.doneIncomplete)).toBeVisible();
	await page.getByRole("button", { name: W.goToStep("Open", 3, "Paydays") }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Paydays" })).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(root.querySelector("h2"));
});

test("a mistake is said on its field with focus there, and several at once go to the summary", async () => {
	await open();
	await button(W.skip).click();
	await button(W.skip).click();
	await page.getByLabelText(W.paydayWho).selectOptions("");
	await button(W.paydayAdd).click();
	const summary = page.getByRole("group", { name: /There is a problem/ });
	await expect.poll(() => document.activeElement).toBe(summary.element());
	await page.getByRole("link", { name: /Pick who gets this paycheck/ }).click();
	await expect.poll(() => document.activeElement).toBe(page.getByLabelText(W.paydayWho).element());
	await page.getByLabelText(W.paydayWho).selectOptions("gomez");
	await page.getByLabelText(W.paydayNext).fill("2026-12-11");
	await button(W.paydayAdd).click();
	await expect.poll(() => document.activeElement).toBe(field(W.paydayAmount).element());
	await expect.element(page.getByText("Enter an amount in dollars and cents, like 12.50.")).toBeVisible();
});

test("the starter ideas fill the envelope form and send focus to the total", async () => {
	await open();
	for (let i = 0; i < 3; i += 1) await button(W.skip).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Envelopes" })).toBeVisible();
	await page.getByRole("button", { name: W.customStarter("Summer trip") }).click();
	expect((field(W.customName).element() as HTMLInputElement).value).toBe("Summer trip");
	await expect.poll(() => document.activeElement).toBe(field(W.customTotal).element());
	await field(W.customTotal).fill("500");
	await button(W.customAdd).click();
	await expect.element(page.getByText(W.customAddedTitle)).toBeVisible();
	await expect.element(page.getByText(W.customCount(1))).toBeVisible();
});

test("the admin's phone number is never shown back", async () => {
	const { root } = await open();
	await field("Admin's phone number").fill(phoneDigits);
	await button(W.saveNext).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Bank connection" })).toBeVisible();
	await button(W.back).click();
	expect(root.textContent).not.toContain(phoneDigits);
	expect(root.textContent).toContain("A number ending in 42");
	expect((field("Admin's phone number").element() as HTMLInputElement).value).toBe("");
});

test("a household that is already set up shows every step done", async () => {
	const { root } = await open(mockOptionsFromSearch("?setup=done&as=admin", true));
	expect(root.textContent).toContain("5 of 5 steps are done.");
	await button(W.skip)
		.click()
		.catch(() => undefined);
});

test("only a household with nothing missing is told everything is set up", async () => {
	const { root } = await open(mockOptionsFromSearch("?setup=done&as=admin", true));
	// A done step offers Next where an open one offers Skip for now.
	for (let i = 0; i < 5; i += 1) await button(/^(Skip for now|Next)$/).click();
	await expect.element(page.getByText(W.doneComplete)).toBeVisible();
	expect(root.textContent).not.toContain("still need a value");
});

test("a step's heading carries the step and the count as its description, so a screen reader hears them with it", async () => {
	const { root } = await open();
	const heading = root.querySelector("h2");
	const where = root.querySelector(".setup-where");
	expect(where?.textContent).toMatch(/^Step 1 of 6\. /);
	expect(heading?.getAttribute("aria-describedby")).toBe(where?.id);
	expect(where?.id).not.toBe("");
});

test("a Member is told the page is for the admin, with nothing of the household", async () => {
	await page.viewport(402, 844);
	const root = mount(<NotForYou />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.forAdminTitle })).toBeVisible();
	expect(root.textContent).not.toContain("Groceries");
});

test("a failed read says so with Try again", async () => {
	await page.viewport(402, 844);
	const source = createMockDataSource({ ...EMPTY, as: "member" });
	mount(<SetupPage role="admin" source={source} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("the banner shows to the admin of a new household and not to a member or a set-up one", async () => {
	await page.viewport(402, 844);
	const admin = mount(
		<SetupBanner source={createMockDataSource({ as: "admin", ...EMPTY })} store={fakeStore()} />,
	);
	await expect.element(page.getByText("Finish setting up")).toBeVisible();
	expect(admin.textContent).toContain("paydays and envelopes");
	await expect.element(page.getByRole("link", { name: W.bannerLink })).toBeVisible();
	const done = mount(<SetupBanner source={createMockDataSource({ as: "admin" })} store={fakeStore()} />);
	const member = mount(
		<SetupBanner source={createMockDataSource({ ...EMPTY, as: "member" })} store={fakeStore()} />,
	);
	await new Promise((r) => setTimeout(r, 200));
	expect(done.textContent).toBe("");
	expect(member.textContent).toBe("");
});

test("the banner never reads the bank, and one failed read does not hide it", async () => {
	await page.viewport(402, 844);
	const mock = createMockDataSource({ as: "admin", ...EMPTY });
	const asked: string[] = [];
	const source = {
		...mock,
		settingsSnapshot: () => {
			asked.push("settings");
			return mock.settingsSnapshot();
		},
		simplefinStatus: () => {
			asked.push("bank");
			return Promise.reject(new Error("no key on this deployment"));
		},
		recurringSnapshot: () => Promise.reject(new Error("down")),
	};
	const root = mount(<SetupBanner source={source} store={fakeStore()} />);
	await expect.element(page.getByText("Finish setting up")).toBeVisible();
	// The paychecks could not be read, so only the envelopes are called missing.
	expect(root.textContent).toContain("Still to do: envelopes.");
	expect(asked).toEqual(["settings"]);
});

/** A new household that has already said not to ask about envelopes: only paydays are left. */
async function declinedSource() {
	const source = createMockDataSource({ as: "admin", ...EMPTY });
	const skip = envelopeSkip(await source.settingsSnapshot());
	if (skip.kind !== "save") throw new Error("nothing to skip");
	const { key, ...body } = skip.request;
	await source.saveSetting(key, { ...body, requestId: "banner-declined-0001" });
	return source;
}

test("Don't ask about envelopes is saved in Settings, so a new visit on another device does not ask", async () => {
	await page.viewport(402, 844);
	const source = createMockDataSource({ as: "admin", ...EMPTY });
	const store = fakeStore();
	const root = mount(<SetupBanner source={source} store={store} />);
	await button(W.skipEnvelopes).click();
	await expect.element(page.getByText("Still to do: paydays.", { exact: false })).toBeVisible();
	expect(root.textContent).not.toContain("Still to do: paydays and envelopes");
	await expect.element(button(W.bannerDismiss)).toBeVisible();
	// It is said, and focus goes to what was said.
	await expect.element(page.getByRole("status")).toHaveTextContent(W.envelopesSkipped);
	expect(document.activeElement?.textContent).toBe(W.envelopesSkipped);
	const saved = (await source.settingsSnapshot()).settings.find((r) => r.key === "setup_envelopes");
	expect(saved?.rows.map((r) => r.value)).toEqual(["skip"]);
	// Nothing about it is kept on the device: a clean store says the same.
	expect(store.read()).toBeNull();
	const elsewhere = mount(<SetupBanner source={source} store={fakeStore()} />);
	await new Promise((r) => setTimeout(r, 200));
	expect(elsewhere.textContent).toContain("Still to do: paydays.");
	expect(elsewhere.textContent).not.toContain("envelopes");
});

test("a Don't ask that can't be saved says so and keeps the notice", async () => {
	await page.viewport(402, 844);
	const source = {
		...createMockDataSource({ as: "admin", ...EMPTY }),
		saveSetting: () => Promise.reject(new Error("down")),
	};
	const root = mount(<SetupBanner source={source} store={fakeStore()} />);
	await button(W.skipEnvelopes).click();
	await expect.element(page.getByRole("alert")).toHaveTextContent(W.bannerSkipFailed);
	expect(root.textContent).toContain("paydays and envelopes");
});

test("a Don't ask on a day the reminder was already changed says to try tomorrow, and saves nothing", async () => {
	await page.viewport(402, 844);
	const source = createMockDataSource({ as: "admin", ...EMPTY });
	const { today } = await source.settingsSnapshot();
	await source.saveSetting("setup_envelopes", {
		requestId: "banner-ask-0001",
		value: "ask",
		effectiveFrom: today,
		expected: "0@none",
	});
	const root = mount(<SetupBanner source={source} store={fakeStore()} />);
	await button(W.skipEnvelopes).click();
	await expect.element(page.getByRole("alert")).toHaveTextContent(ENVELOPE_SKIP_BLOCKED_WORDS);
	expect(root.textContent).toContain("paydays and envelopes");
});

test("a Don't ask that was lost on the way is saved by pressing again", async () => {
	await page.viewport(402, 844);
	const mock = createMockDataSource({ as: "admin", ...EMPTY });
	let down = true;
	const source = {
		...mock,
		saveSetting: (...args: Parameters<typeof mock.saveSetting>) =>
			down ? Promise.reject(new Error("down")) : mock.saveSetting(...args),
	};
	mount(<SetupBanner source={source} store={fakeStore()} />);
	await button(W.skipEnvelopes).click();
	await expect.element(page.getByRole("alert")).toBeVisible();
	down = false;
	await button(W.skipEnvelopes).click();
	await expect.element(page.getByRole("status")).toHaveTextContent(W.envelopesSkipped);
});

test("a step's Don't ask that can't be saved says so and stays on the step", async () => {
	const mock = createMockDataSource({ as: "admin", ...EMPTY });
	const source = { ...mock, saveSetting: () => Promise.reject(new Error("down")) };
	await page.viewport(402, 844);
	const root = mount(<SetupPage role="admin" source={source} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "Who is in the household" }))
		.toBeVisible();
	for (let i = 0; i < 3; i += 1) await button(W.skip).click();
	await button(W.skipEnvelopes).click();
	await expect.poll(() => status(root).textContent).toContain(W.problemTitle);
	await expect.element(button(W.skipEnvelopes)).toBeVisible();
});

test("the envelopes step's Don't ask is saved and moves on, and the step then reads as done", async () => {
	const { source } = await open();
	for (let i = 0; i < 3; i += 1) await button(W.skip).click();
	await button(W.skipEnvelopes).click();
	await expect.element(page.getByText(W.envelopesSkipped)).toBeVisible();
	const saved = (await source.settingsSnapshot()).settings.find((r) => r.key === "setup_envelopes");
	expect(saved?.rows.map((r) => r.value)).toEqual(["skip"]);
	await button(W.back).click();
	await expect.element(button(W.next)).toBeVisible();
	await expect.element(button(W.skipEnvelopes)).not.toBeInTheDocument();
});

test("Not now puts the notice away on this device, hands focus to the page, and it is back only when something else is missing", async () => {
	await page.viewport(402, 844);
	const store = fakeStore();
	const main = document.createElement("main");
	main.id = "main";
	main.tabIndex = -1;
	document.body.append(main);
	const root = mount(<SetupBanner source={await declinedSource()} store={store} />);
	await expect.element(page.getByText("Finish setting up")).toBeVisible();
	await page.getByRole("button", { name: W.bannerDismiss }).click();
	expect(root.textContent).toBe("");
	expect(document.activeElement).toBe(main);
	expect(store.read()).toContain("Still to do: paydays.");
	// Another page, the same device: still away. Another thing missing (a different store value): back.
	const again = mount(<SetupBanner source={await declinedSource()} store={store} />);
	await new Promise((r) => setTimeout(r, 200));
	expect(again.textContent).toBe("");
	const other = fakeStore();
	other.write("Still to do: paydays and envelopes. The spend check is only as good as these.");
	mount(<SetupBanner source={await declinedSource()} store={other} />);
	await expect.element(page.getByText("Finish setting up")).toBeVisible();
	main.remove();
});
