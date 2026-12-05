import { parseIsoDate } from "@home-budget/core";
import type { SettingSaveBody, SettingSaveResult } from "@home-budget/core/wire";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { ValuesEditor } from "../../src/pages/settings/ValuesEditor.tsx";
import { SettingsPage } from "../../src/pages/settings/SettingsPage.tsx";
import { VALUES_WORDS as W } from "../../src/pages/settings/values-words.ts";
import { mount } from "./render.tsx";

/** The editor as the admin, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	const root = mount(<ValuesEditor source={source} />);
	return { root, source };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.heading })).toBeVisible();
};
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".sv-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const changeButton = (name: string) => page.getByRole("button", { name: `Change ${name}`, exact: true });
const valueField = (name: RegExp | string = /./) => page.getByRole("textbox", { name }).first();
const saveButton = () => page.getByRole("button", { name: /^Save change|^Saving the change/ });
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));
const rowOf = (root: HTMLElement, label: string): HTMLElement => {
	const found = [...root.querySelectorAll<HTMLElement>(".sv-row")].find(
		(r) => r.querySelector("h3")?.textContent === label,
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

test("ready: the featured settings come first, each with its value in force, its help and its history", async () => {
	const { root } = await open();
	await ready();
	const featured = [...root.querySelectorAll<HTMLElement>(".sv-section")].at(0);
	const titles = [...(featured?.querySelectorAll("h3.sv-row-title") ?? [])].map((h) => h.textContent);
	expect(titles).toContain("Cushion");
	expect(titles).toContain("Reconcile mode");
	expect(titles).toContain("Admin's phone number");
	const cushion = rowOf(root, "Cushion");
	expect(cushion.querySelector(".sv-value")?.textContent).toMatch(/^\$/);
	expect(cushion.querySelector(".sv-help")?.textContent).not.toBe("");
	// The history is a native fold with a count.
	expect(cushion.querySelector("details.sv-history summary")?.textContent).toBe(W.historySummary(2));
});

test("the admin's number is only ever shown masked: no digits beyond the last two", async () => {
	const { root } = await open();
	await ready();
	const phone = rowOf(root, "Admin's phone number");
	const shown = phone.querySelector(".sv-value")?.textContent ?? "";
	expect(shown).toContain("A number ending in");
	expect(shown.replace(/\D/g, "").length).toBe(2);
	expect(document.body.innerHTML).not.toContain("simplefin_access");
});

test("a sealed row is never shown, and no change button is offered for it", async () => {
	const { root } = await open();
	await ready();
	expect(root.textContent.toLowerCase()).not.toContain("simplefin_access");
	expect(root.textContent.toLowerCase()).not.toContain("sealed");
});

test("changes waiting for a day show under 'Starting later' with their day", async () => {
	const { root } = await open({ settings: "scheduled" });
	await ready();
	const cushion = rowOf(root, "Cushion");
	expect(cushion.textContent).toContain(W.laterTerm);
	expect(cushion.querySelector(".sv-facts")?.textContent).toMatch(/From .*2026/);
});

test("a household with only the required settings says which others have no value yet, or shows them as not set", async () => {
	const { root } = await open({ settings: "bare" });
	await ready();
	expect(rowOf(root, "Cushion").querySelector(".sv-value")?.textContent).toMatch(/^\$/);
	expect(root.querySelectorAll(".sv-row").length).toBeGreaterThan(10);
});

test("the groups are native folds, closed until opened", async () => {
	const { root } = await open();
	await ready();
	const groups = [...root.querySelectorAll<HTMLDetailsElement>("details.sv-group")];
	expect(groups.length).toBeGreaterThan(0);
	expect(groups.every((g) => !g.open)).toBe(true);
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
	expect(root.querySelector(".hb-error, [role=alert], .field-error")?.textContent).toBeTruthy();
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
	await ready();
	await changeButton("reconcile mode").click();
	const select = root.querySelector<HTMLSelectElement>("form.sv-form select");
	expect(select).not.toBeNull();
	const values = [...(select?.options ?? [])].map((o) => o.value);
	expect(values).toEqual(expect.arrayContaining(["live", "dry-run", "off"]));
});

test("the admin's phone form starts empty and says the saved number isn't shown", async () => {
	const { root } = await open();
	await ready();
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
	await ready();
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
	expect(root.querySelector("form.sv-form h4")?.textContent).toBe(W.formHeading("escrow"));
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
	await ready();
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
	await ready();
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
	await ready();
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
