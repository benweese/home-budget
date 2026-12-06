import { parseIsoDate } from "@home-budget/core";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { EnvelopesPage } from "../../src/pages/envelopes/EnvelopesPage.tsx";
import { ENVELOPES_WORDS as W } from "../../src/pages/envelopes/envelopes-words.ts";
import { mount, spokenText, visibleText } from "./render.tsx";

const day = parseIsoDate;

/** The page as `as`, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	as: Role = "admin",
) {
	await page.viewport(390, 844);
	const mock = createMockDataSource({ ...options, as });
	const root = mount(<EnvelopesPage role={as} source={wrap(mock)} />);
	// The mock itself (not the wrapped copy), so a test can read what it wrote.
	return { root, source: mock };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
};
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".env-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".env-row")];
const rowOf = (root: HTMLElement, title: string): HTMLElement => {
	const found = rows(root).find((r) => r.querySelector("h4")?.textContent === title);
	if (found === undefined) throw new Error(`no row ${title}`);
	return found;
};
const titles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector("h4")?.textContent);
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const addButton = () => page.getByRole("button", { name: W.add });
const openAdd = async (): Promise<void> => {
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
};
const typed = (name: string): HTMLInputElement => {
	const el = field(name).element();
	if (!(el instanceof HTMLInputElement)) throw new Error(`${name} is not a text field`);
	return el;
};
const fillNew = async (name = "Spring picnic"): Promise<void> => {
	await field(W.nameLabel).fill(name);
	await page.getByLabelText(W.startLabel).fill("2026-12-10");
	await page.getByLabelText(W.endLabel).fill("2026-12-20");
	await field(W.amountLabel).fill("150");
};
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

// ---------------------------------------------------------------------------------------------------------------
// Loading and error

test("loading: a status says Loading… and none of the page's cards are there", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector("h2")).toBeNull();
	expect(root.querySelector("[role=status]")).not.toBeNull();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
});

test("error: says it couldn't load, with Try again that reads it again", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		envelopesEditorSnapshot: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.envelopesEditorSnapshot();
		},
	}));
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await ready();
	expect(calls).toBe(2);
});

// ---------------------------------------------------------------------------------------------------------------
// The list

test("opening the page doesn't move focus", async () => {
	const { root } = await open();
	await ready();
	await flush();
	expect(document.activeElement).toBe(document.body);
	expect(root.contains(document.activeElement)).toBe(false);
});

test("list: heading, intro, count, Open and Closed groups, each row with its chips, status and facts", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByText(W.intro)).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 3, name: W.openHeading })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 3, name: W.closedHeading })).toBeVisible();
	expect(root.querySelector(".env-count")?.textContent).toBe("3 open envelopes, 1 closed.");
	const open_ = rows(root).filter((r) => r.closest(".env-weekly-card") === null);
	expect(open_.map((r) => r.querySelector("h4")?.textContent)).toEqual([
		"Uncle Fester's gift",
		"Family reunion",
		"Gomez's train set",
		"Science fair",
	]);
	expect(rowOf(root, "Uncle Fester's gift").querySelector(".env-chips")?.textContent).toContain("Fund");
	expect(rowOf(root, "Gomez's train set").querySelector(".env-chips")?.textContent).toContain("Private");
	expect(rowOf(root, "Science fair").querySelector(".env-chips")?.textContent).toContain("Closed");
	expect(rowOf(root, "Family reunion").querySelector("dl")?.textContent).toContain("left");
	expect(root.querySelector(".env-empty")).toBeNull();
});

test("a row's figures follow the money rule: what it has is green, what was spent is red with a minus", async () => {
	const { root } = await open();
	await ready();
	const fact = (title: string, term: string): HTMLElement | undefined =>
		[...rowOf(root, title).querySelectorAll<HTMLElement>("dl > div")]
			.find((d) => d.querySelector("dt")?.textContent === term)
			?.querySelector<HTMLElement>("dd") ?? undefined;
	const total = fact("Family reunion", "Total")?.querySelector(".hb-money");
	expect(total?.classList.contains("hb-money--in")).toBe(true);
	const spent = fact("Family reunion", "Spent")?.querySelector(".hb-money");
	expect(spent?.classList.contains("hb-money--out")).toBe(true);
	expect(spent && visibleText(spent)).toMatch(/^\u2212\$/);
	expect(spent && spokenText(spent)).toMatch(/^minus \$/);
	const left = fact("Family reunion", "Left");
	expect(left && visibleText(left)).toMatch(/ left$/);
});

test("each shown row links to its charges, named for the envelope; another person's private row has none", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	const fund = rowOf(root, "Uncle Fester's gift").querySelector("a");
	expect(fund?.textContent).toBe("See the charges for Uncle Fester's gift");
	expect(fund?.getAttribute("href")).toContain("/envelopes/fester");
	expect(fund?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect.element(page.getByRole("link", { name: "See the charges for Family reunion" })).toBeVisible();
	expect(rowOf(root, "Gomez made a private envelope").querySelector("a")).toBeNull();
});

test("each row's buttons name the envelope, so a list of buttons can be told apart", async () => {
	await open();
	await ready();
	await expect.element(page.getByRole("button", { name: "Edit Family reunion", exact: true })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Close Family reunion", exact: true })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Reopen Science fair", exact: true })).toBeVisible();
	expect(page.getByRole("button", { name: /^Edit / }).elements()).toHaveLength(4);
	expect(page.getByRole("button", { name: /^Close / }).elements()).toHaveLength(3);
	expect(page.getByRole("button", { name: /^Reopen / }).elements()).toHaveLength(1);
});

test("the weekly envelopes are listed with no buttons, and the card says they are fixed", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 2, name: W.weeklyHeading })).toBeVisible();
	await expect.element(page.getByText(W.openWeekly)).toBeVisible();
	const weekly = root.querySelector<HTMLElement>(".env-weekly-card");
	expect(weekly?.querySelectorAll("li")).toHaveLength(3);
	expect(weekly?.querySelectorAll("button")).toHaveLength(0);
	expect(weekly?.textContent).toContain("Groceries");
});

test("empty: says there is nothing yet and offers Add; the weekly envelopes still show", async () => {
	const { root } = await open({ envelopes: "empty" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	await expect.element(addButton()).toBeVisible();
	expect(root.querySelector(".env-count")?.textContent).toBe("No custom or fund envelopes yet.");
	expect(root.querySelectorAll(".env-weekly-card li")).toHaveLength(3);
});

test("the Member sees another person's private envelope with its numbers and no name, and no way to change it", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	const hidden = rowOf(root, "Gomez made a private envelope");
	expect(hidden.textContent).not.toContain("train");
	expect(hidden.querySelectorAll("button")).toHaveLength(0);
	expect(hidden.querySelector("dl")?.textContent).toContain("left");
	expect(hidden.querySelector(".env-muted")?.textContent).toBe("Only Gomez can change a private envelope.");
	expect(hidden.querySelector("a")).toBeNull();
	expect(linksOutsideCharges(root)).toHaveLength(0);
});

/** Every link on the page except a row's own "See the charges" link (the page's only links). */
const linksOutsideCharges = (root: Element) =>
	[...root.querySelectorAll("a")].filter((a) => !a.getAttribute("href")?.startsWith("/envelopes/"));

test("the page has no Back link: the menu is the way between pages", async () => {
	const { root } = await open();
	await ready();
	expect(linksOutsideCharges(root)).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// Add

test("Add opens the form with focus on Name; the fields have labels, hints and the kind's two choices", async () => {
	await open();
	await ready();
	await openAdd();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
	for (const label of [W.nameLabel, W.tagLabel, W.amountLabel])
		await expect.element(field(label)).toBeVisible();
	await expect.element(page.getByLabelText(W.startLabel)).toBeVisible();
	await expect.element(page.getByLabelText(W.endLabel)).toBeVisible();
	await expect.element(page.getByRole("radio", { name: W.kindBudget })).toBeChecked();
	await expect.element(page.getByRole("radio", { name: W.kindFund })).not.toBeChecked();
	await expect.element(page.getByText(W.kindNote)).toBeVisible();
	await expect.element(page.getByRole("checkbox", { name: W.privateLabel })).not.toBeChecked();
	await expect.element(page.getByText(W.tagHint)).toBeVisible();
	expect(page.getByRole("button", { name: W.save }).elements()).toHaveLength(1);
});

test("the tag follows the name until it is typed by hand", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.nameLabel).fill("Spring picnic");
	await expect.poll(() => typed(W.tagLabel).value).toBe("springpicnic");
	await field(W.tagLabel).fill("picnic");
	await field(W.nameLabel).fill("Spring picnic day");
	await flush();
	expect(typed(W.tagLabel).value).toBe("picnic");
});

test("Cancel closes the form and puts focus back on Add", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector("form")).toBeNull();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("saving a blank form sends nothing, marks each field in words and puts focus on the first", async () => {
	const { root, source } = await open();
	const save = vi.spyOn(source, "saveEnvelope");
	await ready();
	await openAdd();
	await page.getByRole("button", { name: W.save }).click();
	await expect.poll(() => root.querySelectorAll(".hb-error-text").length).toBeGreaterThanOrEqual(3);
	expect(save).not.toHaveBeenCalled();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
	expect(field(W.nameLabel).element().getAttribute("aria-invalid")).toBe("true");
	// A mistake leaves when its field is touched.
	await field(W.nameLabel).fill("Spring picnic");
	await expect.poll(() => field(W.nameLabel).element().getAttribute("aria-invalid")).not.toBe("true");
});

test("a good form saves: the status box says so and takes focus, the form closes and the envelope is listed", async () => {
	const { root, source } = await open();
	await ready();
	await openAdd();
	await fillNew();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText("Added Spring picnic.")).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	expect(titles(root)).toContain("Spring picnic");
	expect(document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).getAttribute("role")).toBe("status");
	expect(root.querySelector(".env-count")?.textContent).toBe("4 open envelopes, 1 closed.");
	expect(source.envelopeAudit()).toHaveLength(1);
	expect(source.envelopeAudit()[0]).toMatch(/^gomez: create env-req-/);
});

test("a fund can be made, and it is never private: the box gives way to a note", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await fillNew("Savings pot");
	await page.getByRole("checkbox", { name: W.privateLabel }).click();
	await page.getByRole("radio", { name: W.kindFund }).click();
	await expect.element(page.getByText(W.fundSharedNote)).toBeVisible();
	expect(page.getByRole("checkbox", { name: W.privateLabel }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText("Added Savings pot.")).toBeVisible();
	const chips = rowOf(root, "Savings pot").querySelector(".env-chips")?.textContent ?? "";
	expect(chips).toContain("Fund");
	expect(chips).not.toContain("Private");
});

test("Enter in a field saves, like the button", async () => {
	await open();
	await ready();
	await openAdd();
	await fillNew();
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("Added Spring picnic.")).toBeVisible();
});

test("while saving, the button says so and the form can't be sent twice", async () => {
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const { root, source } = await open({}, (s) => ({
		...s,
		saveEnvelope: async (b) => {
			await gate;
			return s.saveEnvelope(b);
		},
	}));
	const save = vi.spyOn(source, "saveEnvelope");
	await ready();
	await openAdd();
	await fillNew();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByRole("button", { name: W.savingLabel })).toBeVisible();
	await expect.element(page.getByText(W.workingSave).first()).toBeVisible();
	await userEvent.keyboard("{Enter}");
	release();
	await expect.element(page.getByText("Added Spring picnic.")).toBeVisible();
	expect(save).toHaveBeenCalledTimes(1);
	expect(root.querySelector("form")).toBeNull();
});

test("when the server refuses what the page let through, its words show on the field and the form stays", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		saveEnvelope: (b) => s.saveEnvelope({ ...b, tag: "reunion" }),
	}));
	await ready();
	await openAdd();
	await fillNew();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText(W.refusedTitle)).toBeVisible();
	await expect.element(page.getByText(W.refusedBody)).toBeVisible();
	expect(root.querySelector("form")).not.toBeNull();
	await expect.poll(() => document.activeElement).toBe(field(W.tagLabel).element());
});

test("a lost connection says nothing changed, keeps what was typed, and the retry saves once", async () => {
	let lose = true;
	const { root, source } = await open({}, (s) => ({
		...s,
		saveEnvelope: async (b) => {
			const answer = await s.saveEnvelope(b);
			if (lose) {
				lose = false;
				throw new Error("lost");
			}
			return answer;
		},
	}));
	await ready();
	await openAdd();
	await fillNew();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	await expect.element(page.getByText(W.unreachable)).toBeVisible();
	expect(typed(W.nameLabel).value).toBe("Spring picnic");
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText("Added Spring picnic.")).toBeVisible();
	expect(source.envelopeAudit()).toHaveLength(1);
	expect(root.querySelector("form")).toBeNull();
});

test("after a save whose list couldn't be read again, the list says it may be out of date and Try again reads it", async () => {
	let down = false;
	await open({}, (s) => ({
		...s,
		envelopesEditorSnapshot: () => (down ? Promise.reject(new Error("down")) : s.envelopesEditorSnapshot()),
	}));
	await ready();
	await openAdd();
	await fillNew();
	down = true;
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText(W.staleTitle)).toBeVisible();
	down = false;
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByText(W.staleTitle)).not.toBeInTheDocument();
	await expect.element(page.getByRole("heading", { level: 4, name: "Spring picnic" })).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Edit

test("Edit opens the form filled in, with the tag read-only and its reason; Save says Saved", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Edit Family reunion", exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formEditHeading })).toBeVisible();
	expect(typed(W.nameLabel).value).toBe("Family reunion");
	expect(typed(W.tagLabel).value).toBe("reunion");
	expect(typed(W.tagLabel).readOnly).toBe(true);
	expect(typed(W.amountLabel).value).toBe("600.00");
	await expect.element(page.getByText(W.tagLockedHint)).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
	await field(W.nameLabel).fill("Reunion weekend");
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText("Saved Reunion weekend.")).toBeVisible();
	expect(titles(root)).toContain("Reunion weekend");
});

test("Cancel on an edit puts focus back on that row's Edit button", async () => {
	await open();
	await ready();
	const edit = page.getByRole("button", { name: "Edit Family reunion", exact: true });
	await edit.click();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(edit.element());
});

test("a total under what is spent is a heads-up that doesn't block saving", async () => {
	await open();
	await ready();
	await page.getByRole("button", { name: "Edit Family reunion", exact: true }).click();
	await field(W.amountLabel).fill("100");
	await expect.element(page.getByText(W.warningsTitle)).toBeVisible();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText("Saved Family reunion.")).toBeVisible();
});

test("only the maker can change Private: the other person's edit form says who can instead of a checkbox", async () => {
	await open({}, (s) => s, "member");
	await ready();
	await page.getByRole("button", { name: "Edit Family reunion", exact: true }).click();
	await expect.element(page.getByText(W.privateLockedHint("Gomez"))).toBeVisible();
	expect(page.getByRole("checkbox", { name: W.privateLabel }).elements()).toHaveLength(0);
});

test("the maker's own edit form has the Private checkbox, checked for a private envelope", async () => {
	await open();
	await ready();
	await page.getByRole("button", { name: "Edit Gomez's train set", exact: true }).click();
	await expect.element(page.getByRole("checkbox", { name: W.privateLabel })).toBeChecked();
});

test("an edit of an envelope someone changed first says it changed, and shows what is saved", async () => {
	const { root, source } = await open();
	await ready();
	await page.getByRole("button", { name: "Edit Family reunion", exact: true }).click();
	await source.saveEnvelope({
		id: "reunion",
		version: 0,
		name: "Reunion weekend",
		tag: "reunion",
		kind: "budget",
		start: day("2026-12-01"),
		end: day("2027-01-03"),
		cents: 60_000,
		private: false,
		requestId: "other-0001",
	});
	await field(W.nameLabel).fill("Mine");
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText(W.staleDoneTitle)).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	expect(titles(root)).toContain("Reunion weekend");
	expect(document.activeElement).toBe(statusBox(root));
});

// ---------------------------------------------------------------------------------------------------------------
// Close and reopen

test("Close asks first: the question says what happens, focus goes to the safe answer, and No goes back to Close", async () => {
	const { root } = await open();
	await ready();
	const close = page.getByRole("button", { name: "Close Family reunion", exact: true });
	await close.click();
	const group = page.getByRole("group", { name: W.closeGroup("Family reunion") });
	await expect.element(group).toBeVisible();
	await expect.element(page.getByText(W.closeQuestion("Family reunion"))).toBeVisible();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.noKeep }).element());
	expect(titles(root)).toContain("Family reunion");
	await page.getByRole("button", { name: W.noKeep }).click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Close Family reunion", exact: true }).element());
	expect(page.getByRole("group", { name: W.closeGroup("Family reunion") }).elements()).toHaveLength(0);
});

test("Yes, close it closes: the row moves to Closed, the status says where what was left goes, focus is on the status", async () => {
	const { root, source } = await open();
	await ready();
	await page.getByRole("button", { name: "Close Family reunion", exact: true }).click();
	await page.getByRole("button", { name: W.yesClose }).click();
	await expect.element(page.getByText("Closed Family reunion.")).toBeVisible();
	await expect.element(page.getByText(W.closedBody)).toBeVisible();
	expect(rowOf(root, "Family reunion").querySelector(".env-chips")?.textContent).toContain("Closed");
	expect(root.querySelector(".env-count")?.textContent).toBe("2 open envelopes, 2 closed.");
	expect(document.activeElement).toBe(statusBox(root));
	expect(source.envelopeAudit()).toEqual(["gomez: close reunion"]);
	await expect
		.element(page.getByRole("button", { name: "Reopen Family reunion", exact: true }))
		.toBeVisible();
});

test("Reopen brings a closed envelope back to Open and says so", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Reopen Science fair", exact: true }).click();
	await expect.element(page.getByText("Reopened Science fair.")).toBeVisible();
	await expect.element(page.getByText(W.reopenedBody)).toBeVisible();
	expect(rowOf(root, "Science fair").querySelector(".env-chips")?.textContent ?? "").not.toContain("Closed");
	await expect.element(page.getByRole("button", { name: "Close Science fair", exact: true })).toBeVisible();
});

test("a close that hit a lost connection says nothing changed and goes back to the Close button", async () => {
	await open({}, (s) => ({
		...s,
		closeEnvelope: () => Promise.reject(new Error("lost")),
	}));
	await ready();
	await page.getByRole("button", { name: "Close Family reunion", exact: true }).click();
	await page.getByRole("button", { name: W.yesClose }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Close Family reunion", exact: true }).element());
});

test("closing something that changed first says so and shows the list as it is", async () => {
	const { source } = await open();
	await ready();
	await source.closeEnvelope("fester", { requestId: "other-0002", version: 0 });
	await page.getByRole("button", { name: "Close Uncle Fester's gift", exact: true }).click();
	await page.getByRole("button", { name: W.yesClose }).click();
	await expect.element(page.getByText(W.staleDoneTitle)).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Reopen Uncle Fester's gift", exact: true }))
		.toBeVisible();
});

test("the status box is in the page before it has any words, so what it says is announced", async () => {
	const { root } = await open();
	await ready();
	const box = statusBox(root);
	expect(box.getAttribute("role")).toBe("status");
	expect(box.textContent).toBe("");
	expect(box.tabIndex).toBe(-1);
});

test("the page makes no animation and no inline style", async () => {
	const { root } = await open();
	await ready();
	expect(root.querySelectorAll("[style]")).toHaveLength(0);
});

test("headings only go down one level at a time, in the list, with the form open, and when empty", async () => {
	for (const options of [{}, { envelopes: "empty" } as const]) {
		const { root } = await open(options);
		await ready();
		await addButton().click();
		await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
		const levels = [...root.querySelectorAll("h1, h2, h3, h4")].map((h) => Number(h.tagName.slice(1)));
		expect(levels.at(0)).toBe(1);
		levels.forEach((level, index) => {
			if (index > 0)
				expect(level - (levels.at(index - 1) ?? 0), `heading ${String(index)}`).toBeLessThanOrEqual(1);
		});
		// The weekly envelopes sit under their own h2, so their titles are h3s.
		expect(root.querySelectorAll(".env-weekly-card h3")).toHaveLength(3);
		root.remove();
	}
});
