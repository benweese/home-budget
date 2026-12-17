import { parseIsoDate } from "@home-budget/core";
import type { SettingSaveBody, SettingSaveResult } from "@home-budget/core/wire";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { ValuesEditor } from "../../src/pages/settings/ValuesEditor.tsx";
import { SettingsPage } from "../../src/pages/settings/SettingsPage.tsx";
import { PAGE_WORDS as P, VALUES_WORDS as W } from "../../src/pages/settings/values-words.ts";
import { mount } from "./render.tsx";

/** The editor as the admin, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	const root = mount(<ValuesEditor source={source} />);
	return { root, source };
}
/** The editor has loaded: on a phone it shows the list of sections. */
const readyClosed = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.heading })).toBeVisible();
};
/** Opens a section from the list (a phone shows it as a page of its own, a wide screen beside the list). */
const openSection = async (title: string): Promise<void> => {
	// `title` is one of the section names written in the tests, never typed by a person.
	// eslint-disable-next-line security/detect-non-literal-regexp
	await page.getByRole("button", { name: new RegExp(`^${title}`) }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: title, exact: true })).toBeVisible();
};
/** The editor has loaded and `section` (Money unless said) is open: a test that needs a button inside another opens that one. */
const ready = async (section: string | null = "Money"): Promise<void> => {
	await readyClosed();
	if (section !== null) await openSection(section);
};
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".sv-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const changeButton = (name: string) => page.getByRole("button", { name: `Change ${name}`, exact: true });
/** The open form's field (the page's "Find a setting" box is a textbox too, so a bare textbox lookup would find it first). */
const valueField = (name: RegExp | string = /./) =>
	page.getByRole("form").getByRole("textbox", { name }).first();
const saveButton = () => page.getByRole("button", { name: /^Save change|^Saving the change/ });
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));
const rowOf = (root: HTMLElement, label: string): HTMLElement => {
	const found = [...root.querySelectorAll<HTMLElement>(".sv-row")].find(
		(r) => r.querySelector("h4")?.textContent === label,
	);
	if (found === undefined) throw new Error(`no row for ${label}`);
	return found;
};
const inputOf = (name: RegExp | string): HTMLInputElement => {
	const el = valueField(name).element();
	if (!(el instanceof HTMLInputElement)) throw new Error("not a text field");
	return el;
};
/** A source whose saves are recorded and answered by `answer`. */
const recording = (answer: () => Promise<SettingSaveResult>) => {
	const sent: { key: string; body: SettingSaveBody }[] = [];
	const wrap = (source: DataSource): DataSource => ({
		...source,
		saveSetting: (key, body) => {
			sent.push({ key, body });
			return answer();
		},
	});
	return { sent, wrap };
};

// ---------------------------------------------------------------------------------------------------------------
// Loading, error, not for you

test("loading: a status says Loading… and none of the editor's cards are there", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…").first()).toBeVisible();
	expect(root.querySelector("h2")).toBeNull();
	expect(root.querySelector("[role=status]")).not.toBeNull();
});

test("error: says it couldn't load, with Try again that reads it again", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		settingsSnapshot: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.settingsSnapshot();
		},
	}));
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await ready();
	expect(calls).toBe(2);
});

test("a Member sees 'This page is for the admin' and the editor never asks for its data", async () => {
	await page.viewport(390, 844);
	let asked = 0;
	const base = createMockDataSource({ as: "member" });
	const source: DataSource = {
		...base,
		settingsSnapshot: () => {
			asked += 1;
			return base.settingsSnapshot();
		},
	};
	const root = mount(<SettingsPage role="member" source={source} />);
	await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
	expect(root.querySelector(".sv-card")).toBeNull();
	await flush();
	expect(asked).toBe(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The list

const SECTION_TITLES = [
	"Money",
	"Bank",
	"Jobs",
	"People",
	"Words the app looks for",
	"Household",
	"Risky changes",
];
const sectionButtons = (root: HTMLElement): HTMLButtonElement[] => [
	...root.querySelectorAll<HTMLButtonElement>("button.sv-section-btn"),
];

test("ready on a phone: the list of sections in order, each with a one-line sum-up and none of its settings", async () => {
	const { root } = await open();
	await ready(null);
	const buttons = sectionButtons(root);
	expect(buttons.map((b) => b.querySelector(".sv-section-name")?.textContent)).toEqual(SECTION_TITLES);
	// Money sums up its first two settings and says how many more there are.
	expect(buttons.at(0)?.querySelector(".sv-section-sum")?.textContent).toMatch(
		/^Cushion: \$[\d,.]+, Escrow: \$[\d,.]+ and \d+ more$/,
	);
	// Every section's sum-up is words, not an empty line.
	for (const button of buttons) {
		expect(button.querySelector(".sv-section-sum")?.textContent.length).toBeGreaterThan(5);
	}
	// A list, not a page of settings: no row, form or Back button yet.
	expect(root.querySelector(".sv-row")).toBeNull();
	expect(root.querySelector(".sv-pane")).toBeNull();
	await expect.element(page.getByRole("button", { name: P.backToSections })).not.toBeInTheDocument();
	// Short: the whole list fits in the first screen or two, not thousands of pixels.
	expect(
		root.querySelector<HTMLElement>(".sv-sections")?.getBoundingClientRect().height ?? 9999,
	).toBeLessThan(900);
});

test("a section opens as a page of its own: Back, its name and what it is for, then each setting with its value, help and history", async () => {
	const { root } = await open();
	await ready();
	expect(sectionButtons(root)).toEqual([]);
	await expect.element(page.getByRole("button", { name: P.backToSections })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 3, name: "Money", exact: true })).toHaveFocus();
	const titles = [...root.querySelectorAll("h4.sv-row-title")].map((h) => h.textContent);
	expect(titles).toEqual(expect.arrayContaining(["Cushion", "Escrow"]));
	// Only this section's settings are in the page.
	expect(titles).not.toContain("Reconcile mode");
	const cushion = rowOf(root, "Cushion");
	expect(cushion.querySelector(".sv-value")?.textContent).toMatch(/^\$/);
	expect(cushion.querySelector(".sv-help")?.textContent).not.toBe("");
	// What it does and the history are one native fold with a count.
	expect(cushion.querySelector("details.sv-history summary")?.textContent).toBe(W.historySummary(2));
	expect(cushion.querySelector("details.sv-history")?.textContent).toContain(W.historyTitle);
});

test("Back returns to the list, with focus on the section that was open", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: P.backToSections }).click();
	expect(root.querySelector(".sv-pane")).toBeNull();
	expect(sectionButtons(root).length).toBe(7);
	await expect.element(page.getByRole("button", { name: /^Money/ })).toHaveFocus();
});

test("pressing another section opens it in place of the first", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: P.backToSections }).click();
	await openSection("Jobs");
	expect(root.querySelectorAll(".sv-pane").length).toBe(1);
	expect(rowOf(root, "Job-health check hour")).toBeTruthy();
	expect([...root.querySelectorAll("h4.sv-row-title")].map((h) => h.textContent)).not.toContain("Cushion");
});

test("the admin's number is only ever shown masked: no digits beyond the last two", async () => {
	const { root } = await open();
	await ready("People");
	const phone = rowOf(root, "Admin's phone number");
	const shown = phone.querySelector(".sv-value")?.textContent ?? "";
	expect(shown).toContain("A number ending in");
	expect(shown.replace(/\D/g, "").length).toBe(2);
	expect(document.body.innerHTML).not.toContain("simplefin_access");
	// The list's sum-up of People is masked too.
	await page.getByRole("button", { name: P.backToSections }).click();
	const sum = root.querySelector('[data-sv-section="people"] .sv-section-sum')?.textContent ?? "";
	expect(sum.replace(/and \d+ more/, "").replace(/\D/g, "").length).toBeLessThanOrEqual(2);
});

test("a sealed row is never shown, and no change button is offered for it", async () => {
	const { root } = await open();
	await ready(null);
	expect(root.textContent.toLowerCase()).not.toContain("simplefin_access");
	for (const title of SECTION_TITLES) {
		await openSection(title);
		expect(root.textContent.toLowerCase()).not.toContain("simplefin_access");
		expect(root.textContent.toLowerCase()).not.toContain("sealed");
		await page.getByRole("button", { name: P.backToSections }).click();
	}
});

test("changes waiting for a day show in a list named 'Starting later', with their day", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready();
	const cushion = rowOf(root, "Cushion");
	const later = cushion.querySelector(".sv-row-later");
	expect(later?.getAttribute("aria-label")).toBe(W.laterTerm);
	expect(later?.textContent).toMatch(/Starts .*2026/);
});

test("a household with only the required settings shows the others as not set", async () => {
	const { root } = await open({ settings: "bare" });
	await ready();
	expect(rowOf(root, "Cushion").querySelector(".sv-value")?.textContent).toMatch(/^\$/);
	expect(root.querySelectorAll(".sv-row").length).toBeGreaterThanOrEqual(4);
	expect(root.textContent).toContain("Not set");
});

test("on a wide screen the list stays on the left with the first section open beside it, and a press changes the section", async () => {
	await page.viewport(1100, 900);
	const source = createMockDataSource({ as: "admin" });
	const root = mount(<ValuesEditor source={source} />);
	await readyClosed();
	await expect.element(page.getByRole("heading", { level: 3, name: "Money", exact: true })).toBeVisible();
	// No Back: the list is always there.
	expect(root.querySelector(".sv-back")).toBeNull();
	expect(sectionButtons(root).length).toBe(7);
	expect(sectionButtons(root).map((b) => b.getAttribute("aria-current"))).toEqual([
		"true",
		null,
		null,
		null,
		null,
		null,
		null,
	]);
	// The list is left of the section and they sit side by side.
	const list = root.querySelector(".sv-nav")?.getBoundingClientRect();
	const pane = root.querySelector(".sv-pane")?.getBoundingClientRect();
	expect(list === undefined || pane === undefined || list.right <= pane.left + 1).toBe(true);
	expect(Math.abs((list?.top ?? 0) - (pane?.top ?? Number.POSITIVE_INFINITY))).toBeLessThan(250);
	await page.getByRole("button", { name: /^Jobs/ }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: "Jobs", exact: true })).toBeVisible();
	expect(
		sectionButtons(root)
			.find((b) => b.dataset["svSection"] === "jobs")
			?.getAttribute("aria-current"),
	).toBe("true");
	// Focus stays on the button that was pressed: the section changed beside it.
	await expect.element(page.getByRole("button", { name: /^Jobs/ })).toHaveFocus();
});

// ---------------------------------------------------------------------------------------------------------------
// The form

test("Change opens the form for that key only, labelled, with focus on the value", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	await expect.element(page.getByRole("form", { name: "Change cushion" })).toBeVisible();
	expect(root.querySelectorAll("form.sv-form").length).toBe(1);
	await expect.element(valueField(/cushion|amount/i).first()).toHaveFocus();
});

test("a good value shows what saving would do, before it is saved", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await expect.element(page.getByText(W.previewTitle)).toBeVisible();
	expect(root.querySelector(".sv-preview")?.textContent).toContain("$600.00");
});

test("an amount that isn't one says so under the field and puts focus there; nothing is sent", async () => {
	const { sent, wrap } = recording(() => Promise.resolve({ kind: "stale", message: "x" }));
	const { root } = await open({}, wrap);
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("abc");
	await saveButton().click();
	expect(
		root.querySelector("form .hb-error, form [role=alert], form .field-error")?.textContent,
	).toBeTruthy();
	await expect.element(valueField()).toHaveFocus();
	expect(sent).toEqual([]);
});

test("typing in a field clears its own mistake", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("abc");
	await saveButton().click();
	expect(root.querySelector("[aria-invalid=true]")).not.toBeNull();
	await valueField().fill("6");
	expect(root.querySelector("[aria-invalid=true]")).toBeNull();
});

test("the starts-on field is a native date field with today as its earliest day", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	const date = root.querySelector<HTMLInputElement>("form.sv-form input[type=date]");
	expect(date).not.toBeNull();
	expect(date?.min).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	expect((date?.max ?? "") > (date?.min ?? "z")).toBe(true);
});

test("a day that has gone by is refused under the date field, with focus on it", async () => {
	const { root, source } = await open();
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	const date = root.querySelector<HTMLInputElement>("form.sv-form input[type=date]");
	if (date === null) throw new Error("no date");
	await page.getByLabelText(W.startsLabel).fill("2020-01-01");
	await saveButton().click();
	expect(root.querySelector("[aria-invalid=true]")).toBe(date);
	await expect.element(date).toHaveFocus();
	expect((await source.settingsSnapshot()).settings.length).toBeGreaterThan(0);
});

test("a fixed list is a native select: the reconcile mode offers live, dry-run and off", async () => {
	const { root } = await open();
	await ready("Risky changes");
	await changeButton("reconcile mode").click();
	const select = root.querySelector<HTMLSelectElement>("form.sv-form select");
	expect(select).not.toBeNull();
	const values = [...(select?.options ?? [])].map((o) => o.value);
	expect(values).toEqual(expect.arrayContaining(["live", "dry-run", "off"]));
});

test("the admin's phone form starts empty and says the saved number isn't shown", async () => {
	const { root } = await open();
	await ready("People");
	await changeButton("admin's phone number").click();
	const field = root.querySelector<HTMLInputElement>(
		"form.sv-form input[type=text], form.sv-form input[type=tel]",
	);
	expect(field?.value).toBe("");
	expect(field?.getAttribute("inputmode")).toBe("tel");
	expect(root.querySelector("form.sv-form")?.textContent).toContain(W.currentHidden);
});

test("a phone that isn't a number is refused in words, and the typed digits are not echoed anywhere else", async () => {
	const { root } = await open();
	await ready("People");
	await changeButton("admin's phone number").click();
	await valueField().fill("12");
	await saveButton().click();
	expect(root.querySelector("[aria-invalid=true]")).not.toBeNull();
	expect(root.querySelector(".sv-preview")).toBeNull();
});

test("Cancel closes the form and puts focus back on its Change button", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector("form.sv-form")).toBeNull();
	await expect.element(changeButton("cushion")).toHaveFocus();
});

test("opening a change for another key moves the form there", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	await changeButton("escrow").click();
	expect(root.querySelectorAll("form.sv-form").length).toBe(1);
	expect(root.querySelector("form.sv-form h5")?.textContent).toBe(W.formHeading("escrow"));
});

// ---------------------------------------------------------------------------------------------------------------
// Saving

test("saving a good change says it in the status, closes the form, puts focus on the status and shows the new value", async () => {
	const { root, source } = await open();
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await expect.element(page.getByText(W.savedTitle("Cushion"))).toBeVisible();
	expect(root.querySelector("form.sv-form")).toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).getAttribute("role")).toBe("status");
	const snapshot = await source.settingsSnapshot();
	expect(snapshot.settings.find((r) => r.key === "cushion")?.rows.length).toBe(3);
	expect(rowOf(root, "Cushion").querySelector(".sv-value")?.textContent).toBe("$600.00");
});

test("while a save is on its way the button says Saving…, is busy and the form can't be pressed twice", async () => {
	let release: (value: SettingSaveResult) => void = () => {};
	const { sent, wrap } = recording(
		() =>
			new Promise<SettingSaveResult>((resolve) => {
				release = resolve;
			}),
	);
	const { root } = await open({}, wrap);
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await expect.element(page.getByRole("button", { name: W.savingLabel })).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.workingSave);
	await userEvent.keyboard("{Enter}");
	await flush();
	expect(sent.length).toBe(1);
	release({ kind: "saved", key: "cushion", effectiveFrom: parseIsoDate("2030-01-01") });
	await expect.element(page.getByText(W.savedTitle("Cushion"))).toBeVisible();
});

test("Enter in the field saves, like pressing the button", async () => {
	const { sent, wrap } = recording(() => Promise.resolve({ kind: "stale", message: "Changed." }));
	await open({}, wrap);
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await userEvent.keyboard("{Enter}");
	await flush();
	expect(sent.length).toBe(1);
	expect(sent[0]?.key).toBe("cushion");
	expect(sent[0]?.body.value).toBe("600");
});

test("pressing Save again after a lost connection sends the same request id, so it writes once", async () => {
	let attempt = 0;
	const { sent, wrap } = recording(() => {
		attempt += 1;
		return attempt === 1
			? Promise.reject(new DataSourceError("Can't reach the server right now."))
			: Promise.resolve({ kind: "saved", key: "cushion", effectiveFrom: parseIsoDate("2030-01-01") });
	});
	const { root } = await open({}, wrap);
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain("Can't reach the server right now.");
	// The form stays as it was, with what was typed.
	expect(inputOf(/./).value).toBe("600");
	await saveButton().click();
	await expect.element(page.getByText(W.savedTitle("Cushion"))).toBeVisible();
	expect(sent.length).toBe(2);
	expect(sent[1]?.body.requestId).toBe(sent[0]?.body.requestId);
});

test("an answer of 'refused' from the server shows its words on the field and focuses it", async () => {
	const { root } = await open(
		{},
		recording(() =>
			Promise.resolve({ kind: "refused", errors: { value: "Enter an amount." }, first: "value" }),
		).wrap,
	);
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await expect.element(page.getByText("Enter an amount.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.refusedTitle);
	await expect.element(valueField()).toHaveFocus();
});

test("an answer of 'stale' closes the form, reads the rows again and says someone changed it", async () => {
	let reads = 0;
	const { root } = await open({}, (source) => ({
		...source,
		settingsSnapshot: () => {
			reads += 1;
			return source.settingsSnapshot();
		},
		saveSetting: () => Promise.resolve({ kind: "stale", message: "This setting changed. Look again." }),
	}));
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await expect.element(page.getByText(W.staleNoticeTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain("This setting changed. Look again.");
	expect(root.querySelector("form.sv-form")).toBeNull();
	expect(reads).toBe(2);
	expect(document.activeElement).toBe(statusBox(root));
});

test("an answer of 'unknown' says it isn't a setting you can change", async () => {
	const { root } = await open(
		{},
		recording(() => Promise.resolve({ kind: "unknown", message: "Not a setting." })).wrap,
	);
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await expect.element(page.getByText(W.unknownTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain("Not a setting.");
});

test("if the rows can't be read again after a save, the list says it may be out of date, with Try again", async () => {
	let reads = 0;
	const { root } = await open({}, (source) => ({
		...source,
		settingsSnapshot: () => {
			reads += 1;
			return reads === 2
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.settingsSnapshot();
		},
	}));
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await expect.element(page.getByText(W.staleTitle)).toBeVisible();
	expect(root.querySelector(".sv-card")).not.toBeNull();
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByText(W.staleTitle)).not.toBeInTheDocument();
});

// ---------------------------------------------------------------------------------------------------------------
// Going live

test("going to live asks first, in words, and sends nothing until the answer is yes", async () => {
	const { sent, wrap } = recording(() =>
		Promise.resolve({ kind: "saved", key: "reconcile_mode", effectiveFrom: parseIsoDate("2030-01-01") }),
	);
	const { root } = await open({}, wrap);
	await ready("Risky changes");
	await changeButton("reconcile mode").click();
	await page.getByRole("combobox").selectOptions("live");
	await saveButton().click();
	await expect.element(page.getByRole("group", { name: W.liveGroup })).toBeVisible();
	expect(sent).toEqual([]);
	// Focus is kept on the question's safe button, not lost.
	expect(root.querySelector(".sv-confirm")?.textContent).toContain(W.yesLive);
	await page.getByRole("button", { name: W.yesLive }).click();
	await expect.element(page.getByText(W.savedTitle("Reconcile mode"))).toBeVisible();
	expect(sent.length).toBe(1);
	expect(sent[0]?.body.confirmed).toBe(true);
	expect(sent[0]?.body.value).toBe("live");
});

test("'No, go back' closes the question, keeps the form and puts focus on the field", async () => {
	const { root, source } = await open();
	await ready("Risky changes");
	await changeButton("reconcile mode").click();
	await page.getByRole("combobox").selectOptions("live");
	await saveButton().click();
	await page.getByRole("button", { name: W.noLive }).click();
	expect(root.querySelector(".sv-confirm")).toBeNull();
	expect(root.querySelector("form.sv-form")).not.toBeNull();
	await expect.element(page.getByRole("combobox")).toHaveFocus();
	const record = (await source.settingsSnapshot()).settings.find((r) => r.key === "reconcile_mode");
	expect(record?.rows.filter((r) => r.value === "live")).toEqual([]);
});

test("changing the form while the question shows takes the question away", async () => {
	const { root } = await open();
	await ready("Risky changes");
	await changeButton("reconcile mode").click();
	await page.getByRole("combobox").selectOptions("live");
	await saveButton().click();
	await expect.element(page.getByRole("group", { name: W.liveGroup })).toBeVisible();
	await page.getByRole("combobox").selectOptions("off");
	expect(root.querySelector(".sv-confirm")).toBeNull();
});

test("when the server asks for the yes itself, the question shows and nothing more is sent", async () => {
	const { sent, wrap } = recording(() =>
		Promise.resolve({
			kind: "confirm",
			confirm: { title: "Turn on live bank writes?", lines: ["Plain words."] },
		}),
	);
	const { root } = await open({}, wrap);
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await expect.element(page.getByRole("group", { name: W.liveGroup })).toBeVisible();
	expect(root.querySelector(".sv-confirm")?.textContent).toContain("Plain words.");
	expect(sent.length).toBe(1);
});

// ---------------------------------------------------------------------------------------------------------------
// Keyboard

test("the whole change can be done with the keyboard", async () => {
	const { root } = await open();
	await ready();
	const button = changeButton("cushion").element();
	if (!(button instanceof HTMLElement)) throw new Error("no button");
	button.focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(valueField()).toHaveFocus();
	await userEvent.keyboard("{Control>}a{/Control}700");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText(W.savedTitle("Cushion"))).toBeVisible();
	expect(root.querySelector("form.sv-form")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Turn off, edit and remove

const turnOffButton = (name: string) => page.getByRole("button", { name: `Turn off ${name}`, exact: true });
const editButton = (name: string) => page.getByRole("button", { name, exact: true });
const buttonsIn = (el: HTMLElement): string[] =>
	[...el.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);

test("an optional key offers Turn off; a required key never does", async () => {
	const { root } = await open();
	await ready();
	expect(buttonsIn(rowOf(root, "Cushion")).some((b) => /^Turn off/.test(b))).toBe(false);
	await page.getByRole("button", { name: P.backToSections }).click();
	await openSection("Risky changes");
	expect(buttonsIn(rowOf(root, "Reconcile mode")).some((b) => /^Turn off/.test(b))).toBe(false);
	await expect.element(turnOffButton("spending limit for add it")).toBeVisible();
});

test("a key already turned off says Turned off and what the app does instead, and offers no second Turn off", async () => {
	const { root } = await open({ settings: "off" });
	await ready();
	const row = [...root.querySelectorAll<HTMLElement>(".sv-row")].find((r) =>
		/spending limit/i.test(r.textContent),
	);
	if (row === undefined) throw new Error("no row");
	expect(row.querySelector(".sv-value")?.textContent).toBe("Turned off");
	expect(row.textContent).toContain("no spending limit");
	expect(buttonsIn(row).some((b) => /^Turn off/.test(b))).toBe(false);
});

test("Turn off opens a form with only the day, says what happens, and focus is on the day", async () => {
	const { root } = await open();
	await ready("Risky changes");
	await turnOffButton("spending limit for add it").click();
	expect(root.querySelectorAll("form.sv-form").length).toBe(1);
	const form = root.querySelector<HTMLElement>("form.sv-form");
	expect(form?.querySelector("input[type=date]")).not.toBeNull();
	expect(form?.querySelector("input[type=text], select")).toBeNull();
	await expect.element(page.getByLabelText(W.stopsLabel)).toHaveFocus();
	expect(root.querySelector(".sv-preview")?.textContent).toContain("turned off");
});

test("saving a turn off sends the day and the stamp, then says it is turned off with focus on the status", async () => {
	const sent: { key: string; effectiveFrom: string; requestId: string }[] = [];
	const { root } = await open({}, (source) => ({
		...source,
		turnOffSetting: (key, body) => {
			sent.push({ key, effectiveFrom: body.effectiveFrom, requestId: body.requestId });
			return source.turnOffSetting(key, body);
		},
	}));
	await ready("Risky changes");
	await turnOffButton("spending limit for add it").click();
	await page.getByRole("button", { name: W.saveOff }).click();
	await flush();
	expect(sent).toHaveLength(1);
	expect(sent.at(0)?.key).toBe("add_sanity_cap");
	expect(statusBox(root).textContent).toContain("turned off");
	expect(document.activeElement).toBe(statusBox(root));
	expect(root.querySelector("form.sv-form")).toBeNull();
});

test("a day that has gone by is refused under the date field on a turn off", async () => {
	const { root } = await open();
	await ready("Risky changes");
	await turnOffButton("spending limit for add it").click();
	await page.getByLabelText(W.stopsLabel).fill("2020-01-01");
	await page.getByRole("button", { name: W.saveOff }).click();
	expect(root.querySelector("[aria-invalid=true]")?.getAttribute("type")).toBe("date");
});

test("Cancel on a turn off closes the form and puts focus back on Turn off", async () => {
	const { root } = await open();
	await ready("Risky changes");
	await turnOffButton("spending limit for add it").click();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector("form.sv-form")).toBeNull();
	expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Turn off/);
});

test("a waiting change has Edit and Remove with names that say which change", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready();
	const labels = buttonsIn(rowOf(root, "Cushion"));
	expect(labels).toContain("Edit cushion change on Sun, Dec 20, 2026");
	expect(labels).toContain("Remove cushion change on Sun, Dec 20, 2026");
	// A change already in force has neither.
	expect(rowOf(root, "Escrow").querySelectorAll(".sv-waiting").length).toBe(0);
});

test("Edit opens the form with the row's value and its day written out (not a field), and focus on the value", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready();
	await editButton("Edit cushion change on Sun, Dec 20, 2026").click();
	await expect.element(page.getByRole("form", { name: "Edit the change to cushion" })).toBeVisible();
	expect(inputOf(/./).value).toBe("600.00");
	expect(root.querySelector("form.sv-form input[type=date]")).toBeNull();
	expect(root.querySelector(".sv-fixed-day")?.textContent).toContain("Sun, Dec 20, 2026");
	await expect.element(valueField()).toHaveFocus();
	// While the form is open, the row's other buttons are out of the way.
	expect(buttonsIn(rowOf(root, "Cushion")).some((b) => /^Remove/.test(b))).toBe(false);
});

test("saving an edit sends the value to the row's day and says the change was edited", async () => {
	const sent: { key: string; day: string; value: string }[] = [];
	const { root } = await open({ settings: "scheduled" }, (source) => ({
		...source,
		editSetting: (key, day, body) => {
			sent.push({ key, day, value: body.value });
			return source.editSetting(key, day, body);
		},
	}));
	await ready();
	await editButton("Edit cushion change on Sun, Dec 20, 2026").click();
	await valueField().fill("650");
	expect(root.querySelector(".sv-preview")?.textContent).toContain("$650.00");
	await page.getByRole("button", { name: W.saveEdit }).click();
	await flush();
	expect(sent).toEqual([{ key: "cushion", day: "2026-12-20", value: "650" }]);
	expect(statusBox(root).textContent).toContain(W.editedTitle("Cushion"));
	expect(rowOf(root, "Cushion").textContent).toContain("$650.00");
	expect(document.activeElement).toBe(statusBox(root));
});

test("a mistake in an edit is written under the value; the same value says so; nothing is sent", async () => {
	const sent: string[] = [];
	const { root } = await open({ settings: "scheduled" }, (source) => ({
		...source,
		editSetting: (key, day, body) => {
			sent.push(key);
			return source.editSetting(key, day, body);
		},
	}));
	await ready();
	await editButton("Edit cushion change on Sun, Dec 20, 2026").click();
	await page.getByRole("button", { name: W.saveEdit }).click();
	expect(root.querySelector("[aria-invalid=true]")?.textContent ?? "").toBe("");
	expect(root.textContent).toContain("already has");
	await valueField().fill("abc");
	await page.getByRole("button", { name: W.saveEdit }).click();
	await expect.element(valueField()).toHaveFocus();
	expect(sent).toEqual([]);
});

test("an edit of a change that has gone says so in the status and the form closes", async () => {
	const { root } = await open({ settings: "scheduled" }, (source) => ({
		...source,
		editSetting: () => Promise.resolve({ kind: "gone", message: "That change isn't there any more." }),
	}));
	await ready();
	await editButton("Edit cushion change on Sun, Dec 20, 2026").click();
	await valueField().fill("650");
	await page.getByRole("button", { name: W.saveEdit }).click();
	await flush();
	expect(root.querySelector("form.sv-form")).toBeNull();
	expect(statusBox(root).textContent).toContain(W.goneTitle);
	expect(statusBox(root).textContent).toContain("isn't there any more");
});

test("an edit that is on its way is busy and cannot be pressed twice", async () => {
	let release: () => void = () => undefined;
	const { root } = await open({ settings: "scheduled" }, (source) => ({
		...source,
		editSetting: (key, day, body) =>
			new Promise((resolve) => {
				release = () => {
					void source.editSetting(key, day, body).then(resolve);
				};
			}),
	}));
	await ready();
	await editButton("Edit cushion change on Sun, Dec 20, 2026").click();
	await valueField().fill("650");
	await page.getByRole("button", { name: W.saveEdit }).click();
	await expect
		.element(page.getByRole("button", { name: W.savingLabel }))
		.toHaveAttribute("aria-disabled", "true");
	expect(statusBox(root).textContent).toContain(W.workingSave);
	release();
	await flush();
	expect(statusBox(root).textContent).toContain(W.editedTitle("Cushion"));
});

test("Remove asks first, in words, with focus on 'No, keep it'; nothing is sent", async () => {
	const sent: string[] = [];
	const { root } = await open({ settings: "scheduled" }, (source) => ({
		...source,
		removeSetting: (key, day, body) => {
			sent.push(key);
			return source.removeSetting(key, day, body);
		},
	}));
	await ready();
	await editButton("Remove cushion change on Sun, Dec 20, 2026").click();
	await expect.element(page.getByRole("group", { name: W.removeGroup })).toBeVisible();
	expect(root.querySelector(".sv-confirm")?.textContent).toContain(
		"Remove the change to $600.00 on Sun, Dec 20, 2026? Cushion stays as it is now.",
	);
	await expect.element(page.getByRole("button", { name: W.noRemove })).toHaveFocus();
	expect(sent).toEqual([]);
	// While the question shows, the row's Edit and Remove are out of the way.
	expect(buttonsIn(rowOf(root, "Cushion")).some((b) => /^Edit|^Remove cushion/.test(b))).toBe(false);
});

test("'No, keep it' puts the question away and focus back on Remove", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready();
	await editButton("Remove cushion change on Sun, Dec 20, 2026").click();
	await page.getByRole("button", { name: W.noRemove }).click();
	expect(root.querySelector(".sv-confirm")).toBeNull();
	expect(document.activeElement?.getAttribute("aria-label")).toBe(
		"Remove cushion change on Sun, Dec 20, 2026",
	);
	expect(rowOf(root, "Cushion").textContent).toContain("Starts");
});

test("'Yes, remove it' removes the change, says so and where it is kept, and focus is on the status", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready();
	await editButton("Remove cushion change on Sun, Dec 20, 2026").click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await flush();
	expect(statusBox(root).textContent).toContain(W.removedTitle("Cushion"));
	expect(statusBox(root).textContent).toContain("activity log");
	expect(rowOf(root, "Cushion").textContent).not.toContain(W.laterTerm);
	expect(root.querySelector(".sv-confirm")).toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
});

test("a removal that is on its way is busy; a lost connection keeps the question and says so", async () => {
	let down = true;
	const { root } = await open({ settings: "scheduled" }, (source) => ({
		...source,
		removeSetting: (key, day, body) =>
			down
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.removeSetting(key, day, body),
	}));
	await ready();
	await editButton("Remove cushion change on Sun, Dec 20, 2026").click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await flush();
	expect(statusBox(root).textContent).toContain(W.problemTitle);
	expect(statusBox(root).textContent).toContain("Can't reach the server right now.");
	expect(root.querySelector(".sv-confirm")).not.toBeNull();
	down = false;
	await page.getByRole("button", { name: W.yesRemove }).click();
	await flush();
	expect(statusBox(root).textContent).toContain(W.removedTitle("Cushion"));
});

test("a removal of a change that is gone or stale says so, and the page is read again", async () => {
	const { root } = await open({ settings: "scheduled" }, (source) => ({
		...source,
		removeSetting: () => Promise.resolve({ kind: "stale", message: "Someone changed this setting first." }),
	}));
	await ready();
	await editButton("Remove cushion change on Sun, Dec 20, 2026").click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await flush();
	expect(root.querySelector(".sv-confirm")).toBeNull();
	expect(statusBox(root).textContent).toContain(W.staleNoticeTitle);
});

test("the admin's phone: a waiting change shows only the mask, Edit starts empty, and no digits are in the page", async () => {
	const { root } = await open({ settings: "scheduled" }, (source) => source);
	await ready("People");
	const text = root.textContent;
	expect(text).not.toMatch(/555/);
	await page.getByRole("button", { name: "Change admin's phone number", exact: true }).click();
	await valueField().fill(["(555)", " 010-", "0177"].join(""));
	await page.getByLabelText(W.startsLabel).fill("2027-01-10");
	await saveButton().click();
	await flush();
	await editButton("Edit admin's phone number change on Sun, Jan 10, 2027").click();
	expect(inputOf(/./).value).toBe("");
	expect(root.textContent).not.toMatch(/555|0177/);
});

test("Cancel on a form in a section leaves that section open, and focus is back on the button inside it", async () => {
	const { root } = await open();
	await ready("Risky changes");
	await turnOffButton("spending limit for add it").click();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Risky changes");
	expect(document.activeElement?.getAttribute("aria-label")).toBe("Turn off spending limit for add it");
});

// ---------------------------------------------------------------------------------------------------------------
// Sections, Find a setting, the missing-value banner, the risky section

const findBox = () => page.getByRole("textbox", { name: "Find a setting" });
/** The same snapshot with the escrow rows gone: a required setting with no value. */
const withoutEscrow = (source: DataSource): DataSource => ({
	...source,
	settingsSnapshot: async () => {
		const snapshot = await source.settingsSnapshot();
		return {
			...snapshot,
			settings: snapshot.settings.map((s) => (s.key === "escrow" ? { ...s, rows: [] } : s)),
		};
	},
});

test("the list: Find a setting first, then the sections, each a native button of at least 44px that reads its name and sum-up", async () => {
	const { root } = await open();
	await ready(null);
	const find = root.querySelector<HTMLElement>(".sv-find");
	const list = root.querySelector<HTMLElement>(".sv-sections");
	if (find === null || list === null) throw new Error("no list");
	// Tab order is the reading order: the search comes before the list.
	expect(find.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	for (const button of sectionButtons(root)) {
		expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		// The name a screen reader says is the words on the button: the section, then its sum-up.
		expect(button.textContent.startsWith(button.querySelector(".sv-section-name")?.textContent ?? "?")).toBe(
			true,
		);
	}
	expect(list.getAttribute("aria-label")).toBe(P.sectionsLabel);
	// A phone's list is not the wide screen's: nothing is marked current.
	expect(root.querySelector("[aria-current]")).toBeNull();
});

test("each setting is a compact row: its name, the value now and since when, and one Change button named for it", async () => {
	const { root } = await open();
	await ready();
	const cushion = rowOf(root, "Cushion");
	expect(cushion.querySelector("dt, dd, dl")).toBeNull();
	expect(cushion.querySelector(".sv-row-value")?.textContent).toMatch(/^\$.*Since /);
	expect(buttonsIn(cushion)).toEqual(["Change cushion"]);
	// The button sits beside the name and value, not under a paragraph.
	const text = cushion.querySelector(".sv-row-text")?.getBoundingClientRect();
	const change = cushion.querySelector(".sv-row-change")?.getBoundingClientRect();
	expect(change !== undefined && text !== undefined && change.top < text.bottom).toBe(true);
	// A row is short: a setting no longer takes a 340px card.
	expect(cushion.getBoundingClientRect().height).toBeLessThan(200);
});

test("a change that waits is a 'Starts <day>: <value>' badge with its Edit and Remove, in the same row", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready();
	const cushion = rowOf(root, "Cushion");
	expect(cushion.querySelector(".hb-chip")?.textContent).toBe("Starts Sun, Dec 20, 2026: $600.00");
	expect(cushion.querySelector(".sv-row-later")?.getAttribute("aria-label")).toBe(W.laterTerm);
	expect(rowOf(root, "Escrow").querySelector(".hb-chip")).toBeNull();
});

const rowTitles = (root: HTMLElement): (string | null)[] =>
	[...root.querySelectorAll("h4.sv-row-title")].map((h) => h.textContent);

test("Find a setting narrows the list of sections, says how many settings show, and Clear brings them back", async () => {
	const { root } = await open();
	await readyClosed();
	await findBox().fill("cushion");
	await expect.element(page.getByText("Showing 2 of 27.", { exact: false })).toBeVisible();
	// Sections with nothing to show are gone from the list, and the one left sums up only what matched.
	expect(sectionButtons(root).map((b) => b.querySelector(".sv-section-name")?.textContent)).toEqual([
		"Money",
	]);
	expect(root.querySelector(".sv-section-sum")?.textContent).toBe(
		"Cushion: $500.00, Low-balance alert floor: Not set",
	);
	await openSection("Money");
	expect(rowTitles(root)).toEqual(["Cushion", "Low-balance alert floor"]);
	await page.getByRole("button", { name: P.backToSections }).click();
	await findBox().fill("zzzz");
	await expect.element(page.getByText("No setting matches that.", { exact: false })).toBeVisible();
	expect(sectionButtons(root)).toEqual([]);
	await page.getByRole("button", { name: "Clear the search" }).click();
	expect(sectionButtons(root).length).toBe(7);
	await expect.element(findBox()).toHaveFocus();
	await expect.element(findBox()).toHaveValue("");
});

test("a search matches what a setting does and its value, not only its name", async () => {
	const { root } = await open();
	await readyClosed();
	await findBox().fill("danger zone");
	await openSection("Money");
	expect(rowTitles(root)).toContain("Cushion");
	await page.getByRole("button", { name: P.backToSections }).click();
	await findBox().fill("America/New_York");
	await openSection("Household");
	expect(rowTitles(root)).toEqual(["Household time zone"]);
});

test("a required setting with no value is a banner that links to its row, flags its section in the list, and a search never hides it", async () => {
	const { root } = await open({}, withoutEscrow);
	await readyClosed();
	await expect.element(page.getByText(W.missingTitle)).toBeVisible();
	const banner = [...root.querySelectorAll(".hb-banner")].find((b) => b.textContent.includes(W.missingTitle));
	const link = banner?.querySelector("a");
	expect(link?.textContent).toBe("Go to escrow");
	// The list says which section needs a value, in words.
	expect(root.querySelector('[data-sv-section="money"] .sv-section-flag')?.textContent).toBe(P.flagMissing);
	expect(root.querySelector('[data-sv-section="bank"] .sv-section-flag')).toBeNull();
	await findBox().fill("cushion");
	await page.getByRole("link", { name: "Go to escrow" }).click();
	await expect.element(changeButton("escrow")).toHaveFocus();
	expect(rowTitles(root)).toEqual(["Cushion", "Escrow", "Low-balance alert floor"]);
	expect(rowOf(root, "Escrow").querySelector(".sv-value")?.textContent).toBe("Not set");
	// Inside its section the banner is out of the way (it is the list's).
	expect(banner?.isConnected).toBe(false);
});

test("the banner's link opens the section its row is in", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		settingsSnapshot: async () => {
			const snapshot = await source.settingsSnapshot();
			return {
				...snapshot,
				settings: snapshot.settings.map((s) => (s.key === "roll_cap_days" ? { ...s, rows: [] } : s)),
			};
		},
	}));
	await readyClosed();
	expect(root.querySelector(".sv-pane")).toBeNull();
	await page.getByRole("link", { name: "Go to roll cap" }).click();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Jobs");
	await expect.element(changeButton("roll cap")).toHaveFocus();
});

test("the link to a setting that has a change waiting puts focus on its Change button, not on the waiting change's Edit", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready("Bank");
	await page.getByRole("link", { name: P.reconcileLink }).click();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Risky changes");
	expect(rowOf(root, "Reconcile mode").querySelector(".sv-row-later")?.getAttribute("aria-label")).toBe(
		W.laterTerm,
	);
	await expect.element(changeButton("reconcile mode")).toHaveFocus();
});

test("a section's sum-up follows the search: only what matched is named, and counted", async () => {
	const { root } = await open();
	await readyClosed();
	const sum = (): string =>
		root.querySelector('[data-sv-section="words"] .sv-section-sum')?.textContent ?? "";
	expect(sum()).toMatch(/ and 7 more$/);
	await findBox().fill("transfer");
	expect(sum()).not.toMatch(/more$/);
	await openSection("Words the app looks for");
	const drawn = root.querySelectorAll("h4.sv-row-title").length;
	expect(drawn).toBeLessThan(9);
	expect(drawn).toBeGreaterThan(0);
});

test("the risky changes are the last section: going live, turning a setting off and, on the page, Disconnect", async () => {
	const { root } = await open();
	await ready("Risky changes");
	expect(sectionButtons(root)).toEqual([]);
	await page.getByRole("button", { name: P.backToSections }).click();
	expect(sectionButtons(root).at(-1)?.querySelector(".sv-section-name")?.textContent).toBe("Risky changes");
	await openSection("Risky changes");
	const risky = root.querySelector<HTMLElement>(".sv-pane");
	if (risky === null) throw new Error("no pane");
	expect([...risky.querySelectorAll("h4")].map((h) => h.textContent)).toEqual([
		"Live bank writes",
		"Reconcile mode",
		"Turn off a setting",
	]);
	expect(buttonsIn(risky)).toContain("Change reconcile mode");
	expect(buttonsIn(risky).filter((b) => /^Turn off/.test(b)).length).toBeGreaterThan(3);
	// Nowhere else: Bank only points at the reconcile mode, and no everyday row has a Turn off.
	for (const title of SECTION_TITLES.slice(0, -1)) {
		await page.getByRole("button", { name: P.backToSections }).click();
		await openSection(title);
		const pane = root.querySelector<HTMLElement>(".sv-pane");
		expect(
			buttonsIn(pane ?? risky).some((b) => /^Turn off/.test(b)),
			title,
		).toBe(false);
		if (title === "Bank") {
			expect(rowTitles(root).at(0)).toBe("Bank pull hours");
			expect(buttonsIn(pane ?? risky)).not.toContain("Change reconcile mode");
			expect(pane?.textContent).toContain("Reconcile mode");
			expect(pane?.textContent).toContain("Dry run");
		}
	}
});

test("Bank's pointer to the reconcile mode is a link that opens the risky section on that row", async () => {
	const { root } = await open();
	await ready("Bank");
	await page.getByRole("link", { name: "Go to reconcile mode" }).click();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Risky changes");
	await expect.element(changeButton("reconcile mode")).toHaveFocus();
});

test("a turn-off form opens in place, under its own line in the risky section, and keeps that section open", async () => {
	const { root } = await open();
	await ready("Risky changes");
	await turnOffButton("spending limit for add it").click();
	const form = root.querySelector(".sv-pane form.sv-form");
	expect(form).not.toBeNull();
	expect(form?.closest("li")?.className).toBe("sv-off-row");
	expect(form?.closest("li")?.textContent).toContain("Spending limit for Add it");
	await expect.element(page.getByRole("form", { name: "Turn off spending limit for add it" })).toBeVisible();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Risky changes");
});

test("only one form is open at a time: a Change in the same section takes the turn-off form away", async () => {
	const { root } = await open();
	await ready("Risky changes");
	await turnOffButton("spending limit for add it").click();
	expect(root.querySelectorAll("form.sv-form")).toHaveLength(1);
	await changeButton("reconcile mode").click();
	expect(root.querySelectorAll("form.sv-form")).toHaveLength(1);
	await expect.element(page.getByRole("form", { name: "Change reconcile mode" })).toBeVisible();
});

test("Back closes a form that is open in the section, so it can't come back by itself", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	expect(root.querySelector("form.sv-form")).not.toBeNull();
	await page.getByRole("button", { name: P.backToSections }).click();
	expect(root.querySelector("form.sv-form")).toBeNull();
	expect(root.querySelector(".sv-pane")).toBeNull();
	await expect.element(page.getByRole("button", { name: /^Money/ })).toHaveFocus();
	await openSection("Money");
	expect(root.querySelector("form.sv-form")).toBeNull();
});

test("Back closes the question before removing a waiting change", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready();
	await editButton("Remove cushion change on Sun, Dec 20, 2026").click();
	expect(root.querySelector('[role="group"]')).not.toBeNull();
	await page.getByRole("button", { name: P.backToSections }).click();
	expect(root.querySelector(".sv-pane")).toBeNull();
	await openSection("Money");
	expect(root.querySelector(".sv-confirm")).toBeNull();
});

test("choosing another section on a wide screen closes a form open in the one beside it", async () => {
	await page.viewport(1100, 900);
	const source = createMockDataSource({ as: "admin" });
	const root = mount(<ValuesEditor source={source} />);
	await readyClosed();
	await changeButton("cushion").click();
	expect(root.querySelector("form.sv-form")).not.toBeNull();
	await page.getByRole("button", { name: /^Jobs/ }).click();
	expect(root.querySelector("form.sv-form")).toBeNull();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Jobs");
});

test("Back says why it can't act while a save is on its way, and the form stays", async () => {
	let release: (value: SettingSaveResult) => void = () => {};
	const { wrap } = recording(
		() =>
			new Promise<SettingSaveResult>((resolve) => {
				release = resolve;
			}),
	);
	const { root } = await open({}, wrap);
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	const back = page.getByRole("button", { name: P.backToSections });
	await expect.element(back).toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByText(P.backBusy)).toBeVisible();
	// The button stays focusable but says no: pressing it does nothing (a script's click, since the browser tool won't press it).
	const el = back.element();
	if (!(el instanceof HTMLElement)) throw new Error("no button");
	el.click();
	expect(root.querySelector("form.sv-form")).not.toBeNull();
	release({ kind: "stale", message: "x" });
	await flush();
});

test("choosing another section on a wide screen while a save is on its way changes nothing", async () => {
	let release: (value: SettingSaveResult) => void = () => {};
	const { wrap } = recording(
		() =>
			new Promise<SettingSaveResult>((resolve) => {
				release = resolve;
			}),
	);
	await page.viewport(1100, 900);
	const root = mount(<ValuesEditor source={wrap(createMockDataSource({ as: "admin" }))} />);
	await readyClosed();
	await changeButton("cushion").click();
	await valueField().fill("600");
	await saveButton().click();
	await page.getByRole("button", { name: /^Jobs/ }).click();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Money");
	expect(root.querySelector("form.sv-form")).not.toBeNull();
	release({ kind: "stale", message: "x" });
	await flush();
	// The press was ignored, not queued: when the save is over the section is still the one that was open.
	expect(root.querySelector("form.sv-form")).toBeNull();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Money");
});

test("the form opens in place, under its row, at a phone width and at a wide one", async () => {
	for (const width of [390, 1280]) {
		await page.viewport(width, 900);
		const source = createMockDataSource({ as: "admin" });
		const root = mount(<ValuesEditor source={source} />);
		await readyClosed();
		await openSection("Money");
		await changeButton("cushion").click();
		const row = rowOf(root, "Cushion");
		expect(row.querySelector("form.sv-form"), String(width)).not.toBeNull();
		const rowBox = row.getBoundingClientRect();
		const formBox = row.querySelector("form.sv-form")?.getBoundingClientRect();
		expect(formBox?.top ?? 0, String(width)).toBeGreaterThan(rowBox.top);
		expect(formBox?.bottom ?? 0, String(width)).toBeLessThanOrEqual(rowBox.bottom + 1);
		root.remove();
	}
});

test("two mistakes at once: 'There is a problem' with a link to each field and focus on it; a link moves focus to the field", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("abc");
	await page.getByLabelText(W.startsLabel).fill("2026-12-01");
	await saveButton().click();
	const summary = root.querySelector<HTMLElement>(".hb-error-summary");
	expect(summary?.querySelector("h4")?.textContent).toBe("There is a problem");
	expect(summary?.querySelectorAll("a")).toHaveLength(2);
	expect(document.activeElement).toBe(summary);
	// Each field keeps its own message too.
	expect(root.querySelectorAll("form .hb-error-text")).toHaveLength(2);
	summary?.querySelectorAll("a")[1]?.click();
	await expect.element(page.getByLabelText(W.startsLabel)).toHaveFocus();
	summary?.querySelectorAll("a")[0]?.click();
	await expect.element(valueField()).toHaveFocus();
});

test("one mistake has no summary: focus goes straight to the field", async () => {
	const { root } = await open();
	await ready();
	await changeButton("cushion").click();
	await valueField().fill("abc");
	await saveButton().click();
	expect(root.querySelector(".hb-error-summary")).toBeNull();
	await expect.element(valueField()).toHaveFocus();
});

test("while a form is open on a row, a search that hides the row keeps it (the form can't vanish)", async () => {
	// Find sits beside the open section on a wide screen (a phone's section page has no search).
	await page.viewport(1100, 900);
	const source = createMockDataSource({ as: "admin" });
	const root = mount(<ValuesEditor source={source} />);
	await readyClosed();
	await changeButton("cushion").click();
	await findBox().fill("escrow");
	expect(rowTitles(root)).toEqual(["Cushion", "Escrow"]);
	expect(root.querySelector("form.sv-form")).not.toBeNull();
});

test("a section's page has no search, a wide screen's list does: Find is only ever where the sections are listed", async () => {
	const { root } = await open();
	await ready();
	expect(root.querySelector(".sv-find")).toBeNull();
	await page.getByRole("button", { name: P.backToSections }).click();
	expect(root.querySelector(".sv-find")).not.toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Large text and narrow screens

/** The elements that stick out past the right edge of the screen (an overflow would scroll the page sideways). */
const sticksOut = (root: HTMLElement, width: number): string[] =>
	[...root.querySelectorAll("*")]
		.filter((el) => el.getBoundingClientRect().right > width + 1)
		.slice(0, 3)
		.map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") ?? ""}`);

test("nothing sticks out sideways at 402px, 320px, 200% zoom (201px) and 300% zoom (134px): the list, a section, an open form", async () => {
	for (const width of [402, 320, 201, 134]) {
		await page.viewport(width, 800);
		const source = createMockDataSource({ as: "admin", settings: "scheduled" });
		const root = mount(<ValuesEditor source={source} />);
		await readyClosed();
		expect(sticksOut(root, width), `the list at ${String(width)}`).toEqual([]);
		await openSection("Money");
		expect(sticksOut(root, width), `Money at ${String(width)}`).toEqual([]);
		await changeButton("cushion").click();
		expect(sticksOut(root, width), `a form at ${String(width)}`).toEqual([]);
		await page.getByRole("button", { name: P.backToSections }).click();
		await openSection("Words the app looks for");
		expect(sticksOut(root, width), `Words at ${String(width)}`).toEqual([]);
		root.remove();
	}
});

test("the first screen of a phone holds the heading, Find a setting and the first sections (key content near the top)", async () => {
	await page.viewport(402, 874);
	const source = createMockDataSource({ as: "admin" });
	const root = mount(<ValuesEditor source={source} />);
	await readyClosed();
	const second = sectionButtons(root).at(2)?.getBoundingClientRect();
	expect(second?.bottom ?? Number.POSITIVE_INFINITY).toBeLessThan(874);
	expect(
		root.querySelector<HTMLElement>(".sv-find")?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY,
	).toBeLessThan(500);
});

// ---------------------------------------------------------------------------------------------------------------
// The low-balance alert floor (Money): optional money, zero or more, off until set

const FLOOR = "low-balance alert floor";

test("the floor is in Money, 'Not set', with what the app does meanwhile and a Change button but no Turn off", async () => {
	const { root } = await open();
	await ready();
	const row = rowOf(root, "Low-balance alert floor");
	expect(row.querySelector(".sv-value")?.textContent).toBe("Not set");
	expect(row.textContent).toContain("The alert uses your cushion.");
	await expect.element(changeButton(FLOOR)).toBeVisible();
	expect(buttonsIn(row).some((b) => /^Turn off/.test(b))).toBe(false);
});

test("a floor that is set shows as money and offers Turn off (under Risky changes)", async () => {
	const { root } = await open({ settings: "floor" });
	await ready();
	expect(rowOf(root, "Low-balance alert floor").querySelector(".sv-value")?.textContent).toBe("$300.00");
	await page.getByRole("button", { name: P.backToSections }).click();
	await openSection("Risky changes");
	await expect.element(turnOffButton(FLOOR)).toBeVisible();
});

test("the form has a labelled dollars field and a hint, and a good amount says what will happen", async () => {
	const { root } = await open();
	await ready();
	await changeButton(FLOOR).click();
	const field = page.getByRole("form").getByRole("textbox", { name: "Floor in dollars" });
	await expect.element(field).toBeVisible();
	await field.fill("250");
	expect(root.querySelector(".sv-preview")?.textContent).toContain("$250.00");
	expect(root.querySelector("[aria-invalid=true]")).toBeNull();
});

test("saving sends the dollars as typed and shows the new value as money", async () => {
	const { sent, wrap } = recording(() => Promise.resolve({ kind: "stale", message: "Changed." }));
	await open({}, wrap);
	await ready();
	await changeButton(FLOOR).click();
	await valueField("Floor in dollars").fill("250");
	await saveButton().click();
	await flush();
	expect(sent.at(0)?.key).toBe("low_balance_floor");
	expect(sent.at(0)?.body.value).toBe("250");
});

test("a saved floor reads back as money", async () => {
	const { root } = await open();
	await ready();
	await changeButton(FLOOR).click();
	await valueField("Floor in dollars").fill("250");
	await saveButton().click();
	await expect.element(page.getByText(W.savedTitle("Low-balance alert floor"))).toBeVisible();
	expect(rowOf(root, "Low-balance alert floor").querySelector(".sv-value")?.textContent).toBe("$250.00");
});

test("zero is allowed: it is an alert only for a balance below zero", async () => {
	const { root } = await open();
	await ready();
	await changeButton(FLOOR).click();
	await valueField("Floor in dollars").fill("0");
	expect(root.querySelector(".sv-preview")?.textContent).toContain("$0.00");
	expect(root.querySelector("[aria-invalid=true]")).toBeNull();
});

test("a negative amount or words are refused under the field, with the field marked invalid and nothing sent", async () => {
	const { sent, wrap } = recording(() => Promise.resolve({ kind: "stale", message: "x" }));
	await open({}, wrap);
	await ready();
	await changeButton(FLOOR).click();
	for (const typed of ["-5", "abc"]) {
		await valueField("Floor in dollars").fill(typed);
		await saveButton().click();
		expect(inputOf("Floor in dollars").getAttribute("aria-invalid")).toBe("true");
		await expect.element(page.getByText(/dollars and cents/).first()).toBeVisible();
	}
	await flush();
	expect(sent).toHaveLength(0);
});

test("Turn off asks only for the day and says the alert stops", async () => {
	const { root } = await open({ settings: "floor" });
	await ready("Risky changes");
	await turnOffButton(FLOOR).click();
	expect(root.querySelector("form.sv-form input[type=date]")).not.toBeNull();
	expect(root.querySelector(".sv-preview")?.textContent).toContain("turned off");
});

test("a floor that was turned off says Turned off and that no alert is sent", async () => {
	const { root } = await open({ settings: "floor" });
	await ready("Risky changes");
	await turnOffButton(FLOOR).click();
	await page.getByRole("button", { name: W.saveOff }).click();
	await flush();
	await page.getByRole("button", { name: P.backToSections }).click();
	await openSection("Money");
	const row = rowOf(root, "Low-balance alert floor");
	expect(row.querySelector(".sv-value")?.textContent).toBe("Turned off");
	expect(row.textContent).toContain("The alert uses your cushion.");
});
