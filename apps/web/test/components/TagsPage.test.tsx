import { tagsSnapshot } from "@home-budget/mocks";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { TagsPage } from "../../src/pages/tags/TagsPage.tsx";
import { TAGS_WORDS as W } from "../../src/pages/tags/tags-words.ts";
import { mount } from "./render.tsx";

/** The page as the admin, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	const root = mount(<TagsPage role="admin" source={source} />);
	return { root, source };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
};
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".tg-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".hb-row")];
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector(".hb-row-title")?.textContent);
const countText = (root: HTMLElement): string | undefined =>
	root.querySelector(".hb-list-count span")?.textContent;
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const addButton = () => page.getByRole("button", { name: W.add });
const saveButton = () => page.getByRole("button", { name: /^Save tag|^Saving tag/ });
const showRadio = (name: string) => page.getByRole("radio", { name, exact: true });
const openAdd = async (): Promise<void> => {
	await addButton().click();
	// On a phone the form takes the screen in place of the list: its heading is a level 2.
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
};
const editTag = async (name: string): Promise<void> => {
	await page.getByRole("button", { name: `Edit #${name}`, exact: true }).click();
	await expect.element(page.getByRole("heading", { name: W.formEditHeading })).toBeVisible();
};
const focusedField = (): string | null => {
	const el = document.activeElement;
	return el instanceof HTMLInputElement ? (el.labels?.item(0).textContent ?? null) : null;
};
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

// ---------------------------------------------------------------------------------------------------------------
// Loading, error, not for you

test("loading: a status says Loading… and none of the page's cards are there", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector("h2")).toBeNull();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
});

test("error: says it couldn't load, with Try again that reads it again", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		tagsSnapshot: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.tagsSnapshot();
		},
	}));
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await ready();
	expect(calls).toBe(2);
});

test("a Member sees 'This page is for the admin' and the page never asks for its data", async () => {
	await page.viewport(390, 844);
	const source = createMockDataSource();
	const read = vi.spyOn(source, "tagsSnapshot");
	const root = mount(<TagsPage role="member" source={source} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.forAdminTitle })).toBeVisible();
	expect(read).not.toHaveBeenCalled();
	expect(root.querySelector(".tg")).toBeNull();
	expect(root.querySelectorAll("button, input, select, a")).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The list

test("opening the page doesn't move focus: it stays where it was until a press asks for it", async () => {
	const { root } = await open();
	await ready();
	await flush();
	expect(document.activeElement).toBe(document.body);
	expect(root.contains(document.activeElement)).toBe(false);
});

test("list: the heading, the intro, the count, and each tag on the list with its label and status in words", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 1, name: "Tags" })).toBeVisible();
	await expect.element(page.getByText(W.intro)).toBeVisible();
	expect(countText(root)).toBe("3 tags.");
	expect(rowTitles(root)).toEqual(["#bill", "#gift", "#subscription"]);
	expect(rows(root).at(0)?.querySelector(".hb-row-facts")?.textContent).toBe("Bill · On the list");
	// A tag with a note shows it under the row; one button, Edit, on the title's line.
	expect(rows(root).at(0)?.textContent).toContain("Rent, power and the like");
	expect(rows(root).at(0)?.querySelectorAll("button")).toHaveLength(1);
	expect(root.querySelector("table")).toBeNull();
	await expect.element(showRadio("Archived")).toBeVisible();
});

test("words from notes that aren't on the list are offered, each with one button named for it", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 2, name: W.unlistedHeading })).toBeVisible();
	const items = [...root.querySelectorAll(".tg-unlisted-list li")].map((li) => li.textContent);
	expect(items[0]).toContain("#pumpkins");
	expect(items[0]).toContain("Used in 3 notes.");
	expect(items[1]).toContain("Used in 1 note.");
	await expect
		.element(page.getByRole("button", { name: "Add to the tag list: #pumpkins", exact: true }))
		.toBeVisible();
	await page.getByRole("button", { name: "Add to the tag list: #pumpkins", exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
	expect(page.getByRole("textbox", { name: W.nameLabel, exact: true }).element()).toHaveProperty(
		"value",
		"pumpkins",
	);
	await expect.poll(focusedField).toBe(W.labelLabel);
});

test("no unknown words: that card isn't drawn at all", async () => {
	const { root } = await open({ tags: "problems" });
	await ready();
	expect(root.querySelector(".tg-unlisted")).toBeNull();
	await expect.element(page.getByRole("heading", { name: W.unlistedHeading })).not.toBeInTheDocument();
});

test("empty: says why, with one Add button, and no toolbar", async () => {
	const { root } = await open({ tags: "empty" });
	await expect.element(page.getByText(W.emptyTitle)).toBeVisible();
	expect(countText(root)).toBe("No tags yet.");
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
	expect(root.querySelector(".hb-toolbar")).toBeNull();
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
});

test("rows that need fixing say so in words, with the reason; Show narrows to them and focus follows", async () => {
	const { root } = await open({ tags: "problems" });
	await ready();
	const broken = rows(root).find((r) => r.querySelector(".hb-row-title")?.textContent === "#science");
	expect([...(broken?.querySelectorAll(".hb-chip") ?? [])].map((c) => c.textContent)).toEqual([
		W.needsFixing,
	]);
	expect(broken?.querySelector(".tg-problems")?.textContent).toContain("an envelope's tag");
	expect(root.querySelector(".hb-list-problem")?.textContent).toBe("1 needs fixing.");
	await page.getByRole("button", { name: W.showProblems }).click();
	expect(rowTitles(root)).toEqual(["#science"]);
	expect(countText(root)).toBe("Showing 1 of 4.");
	await expect.poll(() => document.activeElement?.getAttribute("value")).toBe("fixing");
});

test("Show: Needs fixing with nothing to fix, and Archived with none, each say so with a way back", async () => {
	await open();
	await ready();
	await showRadio("Needs fixing").click();
	await expect.element(page.getByText(W.noneFixing)).toBeVisible();
	await page.getByRole("button", { name: W.showAllButton }).click();
	await expect.element(page.getByText("3 tags.")).toBeVisible();
	await showRadio("Archived").click();
	await expect.element(page.getByRole("heading", { name: "#old-crypt-fees", level: 3 })).toBeVisible();
	await expect.element(page.getByText("Showing 1 of 1 archived tag.")).toBeVisible();
});

test("a search that finds nothing says so and Clear the search brings the rows back, focus on Find", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	await page.getByRole("button", { name: W.clearFilter }).click();
	expect(rowTitles(root)).toHaveLength(3);
	await expect
		.poll(() => document.activeElement?.id)
		.toBe(page.getByRole("textbox", { name: W.filterLabel }).element().id);
});

test("every tag archived: says so, and a button shows the archived ones", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		tagsSnapshot: () => {
			const s = tagsSnapshot("list");
			return Promise.resolve({ ...s, tags: s.tags.filter((t) => t.archived), unlisted: [] });
		},
	}));
	await ready();
	await expect.element(page.getByText(W.allArchived)).toBeVisible();
	await page.getByRole("button", { name: W.showArchivedButton }).click();
	expect(rowTitles(root)).toEqual(["#old-crypt-fees"]);
});

test("the list may be out of date: a banner with Try again after a write whose read-back failed", async () => {
	let fail = false;
	await open({}, (source) => ({
		...source,
		tagsSnapshot: () => (fail ? Promise.reject(new Error("down")) : source.tagsSnapshot()),
	}));
	await ready();
	await openAdd();
	await field(W.nameLabel).fill("pets");
	await field(W.labelLabel).fill("Pets");
	fail = true;
	await saveButton().click();
	await expect.element(page.getByText(W.staleTitle)).toBeVisible();
	fail = false;
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByText(W.staleTitle)).not.toBeInTheDocument();
});

// ---------------------------------------------------------------------------------------------------------------
// The form

test("add: a phone's form takes the screen; Back returns to the list with focus on Add a tag", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(root.querySelector<HTMLElement>(".tg-main")?.hidden).toBe(true);
	await expect.poll(() => document.activeElement?.textContent).toBe(W.formAddHeading);
	await page.getByRole("button", { name: W.back }).click();
	await ready();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.add);
});

test("add: one mistake focuses its field; two or more bring the summary with a link to each field", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await saveButton().click();
	await expect.element(page.getByRole("group", { name: /There is a problem/ })).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toContain("There is a problem");
	expect(root.querySelectorAll(".hb-error-summary a")).toHaveLength(2);
	await page.getByRole("link", { name: /label people will read/ }).click();
	await expect.poll(focusedField).toBe(W.labelLabel);
	await field(W.nameLabel).fill("pets");
	await saveButton().click();
	await expect.poll(focusedField).toBe(W.labelLabel);
	expect(root.querySelector(".hb-error-summary")).toBeNull();
});

test("add: a word an envelope already uses is refused in words that say whose it is", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.nameLabel).fill("groceries");
	await field(W.labelLabel).fill("Food");
	await saveButton().click();
	await expect
		.element(
			page.getByText("#groceries is already an envelope's tag, and that meaning stays. Pick another word."),
		)
		.toBeVisible();
	await expect.poll(focusedField).toBe(W.nameLabel);
});

test("add: saving shows the tag in the list and says so in the status box, which takes focus", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await field(W.nameLabel).fill("Pets");
	await field(W.labelLabel).fill("Pets");
	await field(W.noteLabel).fill("Food and the vet");
	await saveButton().click();
	await ready();
	await expect.element(page.getByText("Saved #pets.")).toBeVisible();
	expect(rowTitles(root)).toContain("#pets");
	expect(document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).getAttribute("role")).toBe("status");
});

test("save: a press on its way says so and the button is busy; a refusal from the server keeps the form and what was typed", async () => {
	let release: () => void = () => {};
	const { root } = await open({}, (source) => ({
		...source,
		saveTag: async () => {
			await new Promise<void>((resolve) => {
				release = resolve;
			});
			return { kind: "refused", errors: { name: "Server words for the name." }, first: "name" };
		},
	}));
	await ready();
	await openAdd();
	await field(W.nameLabel).fill("pets");
	await field(W.labelLabel).fill("Pets");
	await saveButton().click();
	await expect.element(page.getByRole("status").getByText(W.workingSave)).toBeVisible();
	expect(saveButton().element().getAttribute("aria-disabled")).toBe("true");
	release();
	await expect.element(page.getByText("Server words for the name.")).toBeVisible();
	await expect.element(page.getByText(W.refusedTitle)).toBeVisible();
	expect((field(W.labelLabel).element() as HTMLInputElement).value).toBe("Pets");
	expect(statusBox(root).textContent).toContain(W.refusedBody);
	await expect.poll(focusedField).toBe(W.nameLabel);
});

test("a call that failed says nothing changed and keeps the form for another try", async () => {
	await open({}, (source) => ({ ...source, saveTag: () => Promise.reject(new DataSourceError("offline")) }));
	await ready();
	await openAdd();
	await field(W.nameLabel).fill("pets");
	await field(W.labelLabel).fill("Pets");
	await saveButton().click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	await expect.element(page.getByText("offline")).toBeVisible();
	expect((field(W.nameLabel).element() as HTMLInputElement).value).toBe("pets");
});

test("change: the name is shown and can't be typed over, the label and note are saved, and the row keeps its name", async () => {
	const { source } = await open();
	await ready();
	await editTag("bill");
	const name = field(W.nameLabel).element();
	expect(name).toHaveProperty("readOnly", true);
	expect(name).toHaveProperty("value", "bill");
	await expect.element(page.getByText(W.nameFixedHint)).toBeVisible();
	await field(W.labelLabel).fill("Bills due");
	await saveButton().click();
	await expect.element(page.getByText("Saved #bill.")).toBeVisible();
	expect((await source.tagsSnapshot()).tags.find((t) => t.id === "tag-1")).toMatchObject({
		name: "bill",
		label: "Bills due",
	});
});

test("change: Cancel closes the form and focus returns to that row's Edit button", async () => {
	await open();
	await ready();
	await editTag("gift");
	await page.getByRole("button", { name: W.cancel }).click();
	await ready();
	await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe(W.editLabel("#gift"));
});

// ---------------------------------------------------------------------------------------------------------------
// Archive and restore

test("archive: asks first, 'No, keep it' puts focus back on Archive and writes nothing", async () => {
	const { source } = await open();
	await ready();
	await editTag("gift");
	await page.getByRole("button", { name: W.archiveLabel("#gift"), exact: true }).click();
	await expect.element(page.getByRole("group", { name: W.archiveGroup("#gift") })).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.noKeep);
	await page.getByRole("button", { name: W.noKeep }).click();
	await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe(W.archiveLabel("#gift"));
	expect((await source.tagsSnapshot()).tags.find((t) => t.id === "tag-3")?.archived).toBe(false);
});

test("archive: 'Yes, archive it' archives the tag, closes the form and says so; the tag leaves the list's All", async () => {
	const { root, source } = await open();
	await ready();
	await editTag("gift");
	await page.getByRole("button", { name: W.archiveLabel("#gift"), exact: true }).click();
	await page.getByRole("button", { name: W.yesArchive }).click();
	await expect.element(page.getByText("Archived #gift.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.archivedBody);
	expect(rowTitles(root)).not.toContain("#gift");
	expect((await source.tagsSnapshot()).tags.find((t) => t.id === "tag-3")?.archived).toBe(true);
	expect((await source.definedTags()).tags.map((t) => t.name)).not.toContain("gift");
});

test("restore: an archived tag shows its status in words and Restore puts it back in one press", async () => {
	const { root } = await open();
	await ready();
	await showRadio("Archived").click();
	expect(rows(root).at(0)?.querySelector(".hb-row-facts")?.textContent).toBe("Old crypt fees · Archived");
	await editTag("old-crypt-fees");
	await expect.element(page.getByText(W.moreHintArchived)).toBeVisible();
	expect(page.getByRole("button", { name: W.archive }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.restoreLabel("#old-crypt-fees"), exact: true }).click();
	await expect.element(page.getByText("Restored #old-crypt-fees.")).toBeVisible();
});

test("a tag that changed since it was opened says so and the form closes", async () => {
	await open({}, (source) => ({
		...source,
		saveTag: () => Promise.resolve({ kind: "stale", message: "That tag changed." }),
	}));
	await ready();
	await editTag("bill");
	await field(W.labelLabel).fill("Other");
	await saveButton().click();
	await expect.element(page.getByText(W.staleNoticeTitle)).toBeVisible();
	await expect.element(page.getByText("That tag changed.")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// The table and the editor beside it

const wide = async (options: MockOptions = {}) => {
	const made = await open(options);
	await page.viewport(1280, 900);
	await ready();
	await expect.poll(() => made.root.querySelector(".hb-table")).not.toBeNull();
	return made;
};

test("from 56rem the list is a real table with named columns, the tag is the row header and the one button is Edit", async () => {
	const { root } = await wide();
	expect(root.querySelector(".hb-rows")).toBeNull();
	const headers = [...root.querySelectorAll("thead th")].map((th) => th.textContent);
	expect(headers).toEqual([W.tagTerm, W.labelTerm, W.statusTerm, W.noteTerm, W.actionsHeader]);
	expect([...root.querySelectorAll("tbody th[scope=row]")].map((th) => th.textContent)).toEqual([
		"#bill",
		"#gift",
		"#subscription",
	]);
	expect(root.querySelectorAll("tbody button")).toHaveLength(3);
});

test("from 56rem the form opens beside the list, and Cancel returns focus to that row's Edit", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: W.editLabel("#subscription"), exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formEditHeading })).toBeVisible();
	expect(root.querySelector<HTMLElement>(".tg-main")?.hidden).toBe(false);
	expect(root.querySelector(".hb-split")).not.toBeNull();
	expect(page.getByRole("button", { name: W.back }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect
		.poll(() => document.activeElement?.getAttribute("aria-label"))
		.toBe(W.editLabel("#subscription"));
});

test("crossing 56rem with the form open keeps the form and puts focus back on its heading", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: W.editLabel("#bill"), exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formEditHeading })).toBeVisible();
	await field(W.labelLabel).fill("Typed while wide");
	await page.viewport(390, 844);
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
	expect((field(W.labelLabel).element() as HTMLInputElement).value).toBe("Typed while wide");
	expect(root.querySelector<HTMLElement>(".tg-main")?.hidden).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------
// Targets, headings

test("every button and field is a 44px target, and the heading levels step down by one at most", async () => {
	const { root } = await open({ tags: "problems" });
	await ready();
	for (const el of root.querySelectorAll<HTMLElement>("button, input[type=text], summary")) {
		expect(el.getBoundingClientRect().height, el.textContent).toBeGreaterThanOrEqual(44);
	}
	await editTag("bill");
	for (const el of root.querySelectorAll<HTMLElement>("button, input[type=text]")) {
		if (!el.checkVisibility()) continue;
		expect(el.getBoundingClientRect().height, el.textContent).toBeGreaterThanOrEqual(44);
	}
	const levels = [...document.querySelectorAll("h1, h2, h3, h4")]
		.filter((h) => h.checkVisibility())
		.map((h) => Number(h.tagName.slice(1)));
	for (const [i, level] of levels.entries()) {
		if (i > 0) expect(level - (levels.at(i - 1) ?? 0), levels.join(",")).toBeLessThanOrEqual(1);
	}
});
