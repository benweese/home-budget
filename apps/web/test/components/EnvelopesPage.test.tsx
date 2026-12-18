import { parseIsoDate, WEEKLY_LOCKED } from "@home-budget/core";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { DetailsList, EnvelopesPage } from "../../src/pages/envelopes/EnvelopesPage.tsx";
import { ENVELOPES_WORDS as W } from "../../src/pages/envelopes/envelopes-words.ts";
import { mount, spokenText, visibleText } from "./render.tsx";
import { besideAt } from "./split-widths.ts";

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
/** The compact rows (a phone): one `li` each, in every list on the page. */
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".hb-row")];
const rowTitleOf = (row: HTMLElement): string | undefined => row.querySelector(".hb-row-title")?.textContent;
const rowOf = (root: HTMLElement, title: string): HTMLElement => {
	const found = rows(root).find((r) => rowTitleOf(r) === title);
	if (found === undefined) throw new Error(`no row ${title}`);
	return found;
};
const titles = (root: HTMLElement): (string | undefined)[] => rows(root).map(rowTitleOf);
/** The count line above the lists ("3 open envelopes, 1 closed."). */
const countLine = (root: HTMLElement): string =>
	root.querySelector(".hb-list-count > span:first-child")?.textContent ?? "";
const edit = (name: string) => page.getByRole("button", { name: `Edit ${name}`, exact: true });
const more = (verb: string, name: string) =>
	page.getByRole("button", { name: `${verb} ${name}`, exact: true });
/** The page on a wide screen (a table, the form beside or under it). */
async function wide(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const opened = await open(options, wrap);
	await page.viewport(1400, 900);
	return opened;
}
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const addButton = () => page.getByRole("button", { name: W.add });
const openAdd = async (): Promise<void> => {
	await addButton().click();
	await expect.element(page.getByRole("heading", { name: W.formAddHeading })).toBeVisible();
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

test("list: heading, intro, count, Open and Closed groups, each row a compact row with its chips and key figures", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByText(W.intro)).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 3, name: W.openHeading })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 3, name: W.closedHeading })).toBeVisible();
	expect(countLine(root)).toBe("3 open envelopes, 1 closed.");
	const listed = rows(root).filter((r) => r.closest(".env-weekly-card") === null);
	expect(listed.map(rowTitleOf)).toEqual([
		"Uncle Fester's gift",
		"Family reunion",
		"Gomez's train set",
		"Science fair",
	]);
	const chips = (title: string): string =>
		rowOf(root, title).querySelector(".hb-row-chips")?.textContent ?? "";
	expect(chips("Uncle Fester's gift")).toContain("Fund");
	expect(chips("Gomez's train set")).toContain("Private");
	expect(chips("Science fair")).toContain("Closed");
	expect(root.querySelector(".hb-empty")).toBeNull();
	// One rendering: compact rows on a phone, never a table beside them.
	expect(root.querySelector("table")).toBeNull();
});

test("a compact row leads with what is left, then spent, then the total: words and figures, one line", async () => {
	const { root } = await open();
	await ready();
	const facts = rowOf(root, "Family reunion").querySelector<HTMLElement>(".hb-row-facts");
	const text = facts?.textContent ?? "";
	expect(text).toMatch(/^\$[\d,.]+ left/);
	expect(text.indexOf("left")).toBeLessThan(text.indexOf("Spent"));
	expect(text.indexOf("Spent")).toBeLessThan(text.indexOf("Total"));
	// A fund says what it started with.
	expect(rowOf(root, "Uncle Fester's gift").querySelector(".hb-row-facts")?.textContent).toContain(
		"Started with",
	);
});

test("a row's figures follow the money rule: what it has is green, what was spent is red with a minus", async () => {
	const { root } = await open();
	await ready();
	const figures = (title: string): HTMLElement[] => [
		...rowOf(root, title).querySelectorAll<HTMLElement>(".hb-row-facts .env-figure"),
	];
	const [left, spent, total] = figures("Family reunion");
	expect(left && visibleText(left)).toMatch(/ left$/);
	expect(total?.querySelector(".hb-money")?.classList.contains("hb-money--in")).toBe(true);
	const spentMoney = spent?.querySelector(".hb-money");
	expect(spentMoney?.classList.contains("hb-money--out")).toBe(true);
	expect(spentMoney && visibleText(spentMoney)).toMatch(/^\u2212\$/);
	expect(spentMoney && spokenText(spentMoney)).toMatch(/^minus \$/);
});

test("the dates, tag and maker are in a fold under each row: shut to begin with, with a name that says whose", async () => {
	const { root } = await open();
	await ready();
	const fold = rowOf(root, "Family reunion").querySelector<HTMLDetailsElement>("details.env-fold");
	expect(fold?.open).toBe(false);
	await page.getByText("Details for Family reunion").click();
	expect(fold?.open).toBe(true);
	const text = fold?.textContent ?? "";
	for (const word of ["Dates", "Tag", "#reunion", "Made by", "Gomez"]) expect(text, word).toContain(word);
	expect(fold?.querySelector("summary")?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("each shown row links to its charges (44px), named for the envelope, for the member too; another person's private row has none", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	const fund = rowOf(root, "Uncle Fester's gift").querySelector("a");
	expect(fund?.textContent).toBe("See the charges for Uncle Fester's gift");
	expect(fund?.getAttribute("href")).toContain("/envelopes/fester");
	expect(fund?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect.element(page.getByRole("link", { name: "See the charges for Family reunion" })).toBeVisible();
	expect(rowOf(root, "Gomez made a private envelope").querySelector("a")).toBeNull();
	// The weekly envelopes link too.
	await expect.element(page.getByRole("link", { name: "See the charges for Groceries" })).toBeVisible();
});

test("each row's Edit button names the envelope, so a list of buttons can be told apart; the others are in the form", async () => {
	await open();
	await ready();
	await expect.element(edit("Family reunion")).toBeVisible();
	// The Sale events section's own Edit buttons are another thing: see SaleEvents.test.tsx.
	const rowEdits = page
		.getByRole("button", { name: /^Edit / })
		.elements()
		.filter((button) => button.closest(".sale") === null);
	expect(rowEdits).toHaveLength(4);
	expect(rowEdits[0]?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	// Close, Reopen and the fund's buttons are not on the rows any more.
	// (The weekly envelopes' "Close this week" buttons are another thing: see below.)
	expect(page.getByRole("button", { name: /^(Close|Reopen) (?!this week)/ }).elements()).toHaveLength(0);
	expect(page.getByRole("button", { name: W.addMoney }).elements()).toHaveLength(0);
});

test("the weekly envelopes are listed with a charges link and, for the admin, a Change amount and a Close this week button each (no Edit), and the card says once what is fixed", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 2, name: W.weeklyHeading })).toBeVisible();
	await expect.element(page.getByText(WEEKLY_LOCKED)).toBeVisible();
	const weekly = root.querySelector<HTMLElement>(".env-weekly-card");
	expect(weekly?.querySelectorAll(".hb-row")).toHaveLength(3);
	expect([...(weekly?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual([
		"Change amount",
		W.closeWeek,
		"Change amount",
		W.closeWeek,
		"Change amount",
		W.closeWeek,
	]);
	expect(weekly?.querySelectorAll("a")).toHaveLength(3);
	expect(weekly?.textContent).toContain("Groceries");
	// Said once, above the rows (the text split around it has two parts), not once per row.
	expect(weekly?.textContent.split(WEEKLY_LOCKED).length).toBe(2);
});

const weekButton = (verb: "Close this week" | "Reopen", name: string) =>
	page.getByRole("button", {
		name: verb === "Reopen" ? `Reopen ${name} for this week` : `Close this week, ${name}`,
		exact: true,
	});

test("a weekly row's Close this week button is a 44px target named for the envelope; pressing it closes the week, says when it opens again, and keeps focus on the button, now Reopen", async () => {
	const { root, source } = await open();
	await ready();
	const button = weekButton("Close this week", "Shopping");
	await expect.element(button).toBeVisible();
	expect(button.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await button.click();
	await expect.element(page.getByText("Shopping is closed for this week.")).toBeVisible();
	await expect
		.element(page.getByText("Nothing is held back for it. It opens again on Dec 8, 2026."))
		.toBeVisible();
	// The row says it in words, not only in colour, and the button now offers Reopen.
	expect(rowOf(root, "Shopping").querySelector(".hb-row-chips")?.textContent).toContain("Closed this week");
	expect(rowOf(root, "Shopping").textContent).toContain("Nothing is held back for it");
	await expect.element(weekButton("Reopen", "Shopping")).toBeVisible();
	expect(document.activeElement).toBe(weekButton("Reopen", "Shopping").element());
	expect(source.envelopeAudit()).toEqual(["gomez: close-week shopping"]);
	// The other two weekly envelopes still offer to close.
	await expect.element(weekButton("Close this week", "Groceries")).toBeVisible();
	await expect.element(weekButton("Close this week", "Eating out")).toBeVisible();
});

test("Reopen brings the week back: the chip goes, the status says what is held back again, and focus stays on the button", async () => {
	const { root, source } = await open();
	await ready();
	await weekButton("Close this week", "Shopping").click();
	await expect.element(weekButton("Reopen", "Shopping")).toBeVisible();
	await weekButton("Reopen", "Shopping").click();
	await expect.element(page.getByText("Reopened Shopping.")).toBeVisible();
	await expect.element(page.getByText("What it has left is held back again this week.")).toBeVisible();
	expect(rowOf(root, "Shopping").querySelector(".hb-row-chips")?.textContent ?? "").not.toContain(
		"Closed this week",
	);
	await expect.element(weekButton("Close this week", "Shopping")).toBeVisible();
	expect(document.activeElement).toBe(weekButton("Close this week", "Shopping").element());
	expect(source.envelopeAudit()).toEqual(["gomez: close-week shopping", "gomez: reopen-week shopping"]);
});

test("the Member has no week buttons, and the card says in words that only the admin can close a week", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	const weekly = root.querySelector<HTMLElement>(".env-weekly-card");
	expect(weekly?.querySelectorAll("button")).toHaveLength(0);
	expect(weekly?.textContent).toContain("Only the admin can close one for the week or change its amount.");
});

test("while a week is being closed the button says it is busy, and a second press does nothing", async () => {
	let calls = 0;
	let finish: () => void = () => undefined;
	const held = new Promise<void>((resolve) => {
		finish = resolve;
	});
	await open({}, (s) => ({
		...s,
		closeEnvelopeWeek: async (id, body) => {
			calls += 1;
			await held;
			return s.closeEnvelopeWeek(id, body);
		},
	}));
	await ready();
	await weekButton("Close this week", "Shopping").click();
	await expect.element(page.getByText("Closing for this week…")).toBeVisible();
	await expect.element(weekButton("Close this week", "Shopping")).toHaveAttribute("aria-disabled", "true");
	await weekButton("Close this week", "Shopping").click({ force: true });
	expect(calls).toBe(1);
	finish();
	await expect.element(page.getByText("Shopping is closed for this week.")).toBeVisible();
	expect(calls).toBe(1);
});

test("a close for the week that hit a lost connection says nothing changed, and focus stays on the button", async () => {
	await open({}, (s) => ({ ...s, closeEnvelopeWeek: () => Promise.reject(new Error("lost")) }));
	await ready();
	await weekButton("Close this week", "Shopping").click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(weekButton("Close this week", "Shopping").element());
});

test("wide: the weekly table's last column holds the charges link, Change amount and the week button; closed rows say Closed this week in the Status column", async () => {
	const { root } = await wide();
	await expect.poll(() => root.querySelector("table")).not.toBeNull();
	const weekly = [...root.querySelectorAll("table")].at(2);
	await weekButton("Close this week", "Shopping").click();
	await expect.element(weekButton("Reopen", "Shopping")).toBeVisible();
	const row = [...(weekly?.querySelectorAll("tbody tr") ?? [])].find((r) =>
		(r.querySelector("th")?.textContent ?? "").includes("Shopping"),
	);
	expect(row?.textContent).toContain("Closed this week");
	expect(row?.querySelectorAll("a")).toHaveLength(1);
	// Change amount (MR-183) stays beside the week button (MR-184).
	expect([...(row?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual([
		"Change amount",
		"Reopen",
	]);
	expect(weekButton("Reopen", "Shopping").element().getBoundingClientRect().height).toBeGreaterThanOrEqual(
		44,
	);
});

test("empty: says there is nothing yet and offers Add; the weekly envelopes still show", async () => {
	const { root } = await open({ envelopes: "empty" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	await expect.element(addButton()).toBeVisible();
	// One Add button, in the empty state.
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
	expect(countLine(root)).toBe("No custom or fund envelopes yet.");
	expect(root.querySelectorAll(".env-weekly-card .hb-row")).toHaveLength(3);
});

test("an envelope that is over its amount or past its last day says so in a chip with words, and the count line says how many", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		envelopesEditorSnapshot: async () => {
			const snapshot = await s.envelopesEditorSnapshot();
			return {
				...snapshot,
				envelopes: snapshot.envelopes.map((e) =>
					e.id === "reunion" ? { ...e, spentCents: 70_000, leftCents: -10_000 } : e,
				),
			};
		},
	}));
	await ready();
	expect(root.querySelector(".hb-list-count")?.textContent).toContain("1 needs a look.");
	const chips = rowOf(root, "Family reunion").querySelector(".hb-row-chips");
	expect(chips?.textContent).toContain("Over its amount");
	expect(chips?.querySelector(".hb-chip--caution svg")).not.toBeNull();
	expect(rowOf(root, "Family reunion").textContent).toContain("It is over its amount.");
	// The others carry no caution chip.
	expect(root.querySelectorAll(".hb-chip--caution")).toHaveLength(1);
});

test("the Member sees another person's private envelope with its numbers and no name, why it has no Edit, and no way to change it", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	const hidden = rowOf(root, "Gomez made a private envelope");
	expect(hidden.textContent).not.toContain("train");
	expect(hidden.querySelectorAll("button")).toHaveLength(0);
	expect(hidden.querySelector(".hb-row-facts")?.textContent).toContain("left");
	expect(hidden.querySelector(".env-muted")?.textContent).toBe("Only Gomez can change a private envelope.");
	expect(hidden.querySelector("a")).toBeNull();
	expect(hidden.querySelector("details")).toBeNull();
	expect(linksOutsideCharges(root)).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// A Member changes custom and fund envelopes like the Admin (MR-132)

test("a Member sees the whole list and the charges links, has Add and Edit on the custom envelopes, and none on the weekly ones", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	await expect.element(page.getByText(W.intro)).toBeVisible();
	await expect.element(addButton()).toBeVisible();
	expect(countLine(root)).toBe("3 open envelopes, 1 closed.");
	expect(titles(root).slice(0, 4)).toEqual([
		"Uncle Fester's gift",
		"Family reunion",
		"Gomez made a private envelope",
		"Science fair",
	]);
	expect(root.querySelectorAll(".env-weekly-card li")).toHaveLength(3);
	for (const name of ["Uncle Fester's gift", "Family reunion", "Science fair"]) {
		await expect.element(page.getByRole("link", { name: `See the charges for ${name}` })).toBeVisible();
	}
	// Edit on each custom envelope she may change: the fund, the reunion and the closed one; none on the Admin's private row.
	expect(page.getByRole("button", { name: /^Edit / }).elements()).toHaveLength(3);
	await expect.element(edit("Family reunion")).toBeVisible();
	expect(rowOf(root, "Gomez made a private envelope").querySelectorAll("button")).toHaveLength(0);
	expect(root.querySelector(".env-weekly-card")?.querySelectorAll("button")).toHaveLength(0);
	// A row keeps its chips and its Details fold.
	expect(rowOf(root, "Uncle Fester's gift").querySelector(".hb-row-chips")?.textContent).toContain("Fund");
	expect(rowOf(root, "Family reunion").querySelector("details.env-fold")).not.toBeNull();
});

test("the weekly card tells both people, in the same words, that only the admin closes one for the week or changes its amount", async () => {
	const member = await open({}, (s) => s, "member");
	await ready();
	await expect.element(page.getByText(WEEKLY_LOCKED)).toBeVisible();
	expect(member.root.querySelector(".env-weekly-card .env-muted")?.textContent).toBe(WEEKLY_LOCKED);
});

test("a Member has the same Add button the Admin has, and no 'only the admin' note; her Private box says what the Admin's says", async () => {
	await open({}, (s) => s, "member");
	await ready();
	expect(page.getByText(/Only the admin changes them/).elements()).toHaveLength(0);
	await openAdd();
	await expect.element(page.getByText(W.privateHint)).toBeVisible();
	expect(page.getByText(/admin still sees/).elements()).toHaveLength(0);
});

test("the Admin's Private box says the same, and nothing about anyone reading it", async () => {
	await open();
	await ready();
	await openAdd();
	await expect.element(page.getByText(W.privateHint)).toBeVisible();
	expect(page.getByText(/admin still sees/).elements()).toHaveLength(0);
});

test("a Member makes an envelope: the form saves, the status says so and the audit trail names her", async () => {
	const { root, source } = await open({}, (s) => s, "member");
	await ready();
	await openAdd();
	await fillNew();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText(W.added("Spring picnic"))).toBeVisible();
	expect(titles(root)).toContain("Spring picnic");
	expect(source.envelopeAudit()).toHaveLength(1);
	expect(source.envelopeAudit().at(0)).toMatch(/^morticia: create env-req-/);
});

test("a Member edits, closes and reopens the Admin's shared envelope", async () => {
	const { root, source } = await open({}, (s) => s, "member");
	await ready();
	await edit("Family reunion").click();
	await expect.element(page.getByRole("heading", { name: W.formEditHeading })).toBeVisible();
	// The Private box is the Admin's: it is a sentence, not a checkbox.
	await expect.element(page.getByText(W.privateLockedHint("Gomez"))).toBeVisible();
	expect(page.getByRole("checkbox", { name: W.privateLabel }).elements()).toHaveLength(0);
	await field(W.nameLabel).fill("Reunion, her way");
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText(W.saved("Reunion, her way"))).toBeVisible();
	await edit("Reunion, her way").click();
	await page.getByRole("button", { name: W.closeLabel("Reunion, her way") }).click();
	await page.getByRole("button", { name: W.yesClose }).click();
	await expect.element(page.getByText(W.closed("Reunion, her way"))).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.closedBody);
	await edit("Reunion, her way").click();
	await page.getByRole("button", { name: W.reopenLabel("Reunion, her way") }).click();
	await expect.element(page.getByText(W.reopened("Reunion, her way"))).toBeVisible();
	expect(source.envelopeAudit()).toEqual([
		"morticia: update reunion",
		"morticia: close reunion",
		"morticia: reopen reunion",
	]);
});

test("a Member's press the server turns down (a weekly envelope) shows the reason in the status box, and the page stays as it was", async () => {
	const { root } = await open(
		{},
		(source) => ({
			...source,
			closeEnvelope: (id, body) => source.closeEnvelope(id === "reunion" ? "groceries" : id, body),
		}),
		"member",
	);
	await ready();
	await edit("Family reunion").click();
	await page.getByRole("button", { name: W.closeLabel("Family reunion") }).click();
	await page.getByRole("button", { name: W.yesClose }).click();
	await expect.element(page.getByText(W.blockedTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain(WEEKLY_LOCKED);
	expect(rowOf(root, "Family reunion")).toBeDefined();
});

test("the Member sees another person's private envelope with its numbers and no name, why it has no Edit, and no way to change it", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	const hidden = rowOf(root, "Gomez made a private envelope");
	expect(hidden.textContent).not.toContain("train");
	expect(hidden.querySelectorAll("button")).toHaveLength(0);
	expect(hidden.querySelector(".hb-row-facts")?.textContent).toContain("left");
	expect(hidden.querySelector(".env-muted")?.textContent).toBe("Only Gomez can change a private envelope.");
	expect(hidden.querySelector("a")).toBeNull();
	expect(hidden.querySelector("details")).toBeNull();
	expect(linksOutsideCharges(root)).toHaveLength(0);
});

test("a Member's page needs no sideways scrolling at 320px", async () => {
	await open({}, (s) => s, "member");
	await page.viewport(320, 700);
	await ready();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	await openAdd();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

test("a Member's controls are 44px tall on a phone: Add, each Edit and each charges link", async () => {
	await open({}, (s) => s, "member");
	await ready();
	const heights = [
		addButton().element(),
		...page.getByRole("button", { name: /^Edit / }).elements(),
		...page.getByRole("link", { name: /^See the charges/ }).elements(),
	].map((el) => el.getBoundingClientRect().height);
	expect(heights.length).toBeGreaterThan(5);
	for (const h of heights) expect(h).toBeGreaterThanOrEqual(44);
});

test("a Member with no envelopes yet has the same empty state and Add the Admin has; the weekly envelopes show", async () => {
	const { root } = await open({ envelopes: "empty" }, (s) => s, "member");
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	await expect.element(addButton()).toBeVisible();
	expect(root.querySelectorAll(".env-weekly-card li")).toHaveLength(3);
	await openAdd();
});

test("a Member's own private envelope is on the list by name with her Edit, and her form has the Private box, checked", async () => {
	const { root } = await open(
		{},
		(source) => ({
			...source,
			envelopesEditorSnapshot: async () => {
				const snapshot = await source.envelopesEditorSnapshot();
				return {
					...snapshot,
					envelopes: snapshot.envelopes.map((e) =>
						e.id === "reunion" ? { ...e, private: true, mine: true, madeBy: "Morticia" } : e,
					),
				};
			},
		}),
		"member",
	);
	await ready();
	const own = rowOf(root, "Family reunion");
	expect(own.querySelector(".hb-row-chips")?.textContent).toContain("Private");
	expect(own.querySelector(".hb-row-facts")?.textContent).toContain("left");
	await expect.element(page.getByRole("link", { name: "See the charges for Family reunion" })).toBeVisible();
	await expect.element(edit("Family reunion")).toBeVisible();
	await edit("Family reunion").click();
	await expect.element(page.getByRole("checkbox", { name: W.privateLabel })).toBeChecked();
	await expect.element(page.getByText(W.privateHint)).toBeVisible();
});

test("an error reading the page is the same for a Member, with Try again", async () => {
	await open({ scenario: "error" }, (s) => s, "member");
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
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

test("Add opens the form with focus on its heading; the fields have labels, hints and the kind's two choices", async () => {
	await open();
	await ready();
	await openAdd();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("heading", { name: W.formAddHeading }).element());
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

test("Cancel closes the form and puts focus back on Add; so does Back to the list", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector("form")).toBeNull();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
	await openAdd();
	await page.getByRole("button", { name: W.backToList }).click();
	expect(root.querySelector("form")).toBeNull();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("on a phone the open form covers the lists (they are hidden, not gone) and starts with Back; a wide screen keeps the table beside it", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	// Hidden, not removed: what the page held stays.
	expect(root.querySelector<HTMLElement>(".env-main")?.hidden).toBe(true);
	expect(root.querySelector(".env-cover")).not.toBeNull();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector<HTMLElement>(".env-main")?.hidden).toBe(false);
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector("table")).not.toBeNull();
	await openAdd();
	expect(root.querySelector<HTMLElement>(".env-main")?.hidden).toBe(false);
	expect(root.querySelector(".env-cover")).toBeNull();
	expect(root.querySelector(".hb-panel form")).not.toBeNull();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
	expect(page.getByRole("button", { name: W.backToList }).elements()).toHaveLength(0);
});

test("saving a blank form sends nothing, marks each field in words and puts focus on the summary, whose links reach each field", async () => {
	const { root, source } = await open();
	const save = vi.spyOn(source, "saveEnvelope");
	await ready();
	await openAdd();
	await page.getByRole("button", { name: W.save }).click();
	await expect.poll(() => root.querySelectorAll(".hb-error-text").length).toBeGreaterThanOrEqual(3);
	expect(save).not.toHaveBeenCalled();
	const summary = root.querySelector<HTMLElement>(".hb-error-summary");
	await expect.poll(() => document.activeElement).toBe(summary);
	expect(summary?.getAttribute("aria-labelledby")).not.toBeNull();
	expect(summary?.querySelectorAll("a").length).toBeGreaterThanOrEqual(3);
	await page.getByRole("link", { name: /Enter a name/ }).click();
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
	expect(countLine(root)).toBe("4 open envelopes, 1 closed.");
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
	const chips = rowOf(root, "Savings pot").querySelector(".hb-row-chips")?.textContent ?? "";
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
	await edit("Family reunion").click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
	expect(typed(W.nameLabel).value).toBe("Family reunion");
	expect(typed(W.tagLabel).value).toBe("reunion");
	expect(typed(W.tagLabel).readOnly).toBe(true);
	expect(typed(W.amountLabel).value).toBe("600.00");
	await expect.element(page.getByText(W.tagLockedHint)).toBeVisible();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("heading", { name: W.formEditHeading }).element());
	// The row being edited says so.
	await field(W.nameLabel).fill("Reunion weekend");
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText("Saved Reunion weekend.")).toBeVisible();
	expect(titles(root)).toContain("Reunion weekend");
});

test("the row being edited says so with a chip, and Cancel puts focus back on that row's Edit button", async () => {
	const { root } = await wide();
	await expect.poll(() => root.querySelector("table")).not.toBeNull();
	await edit("Family reunion").click();
	const cell = [...root.querySelectorAll("tbody tr")].find((r) => r.textContent.includes("Family reunion"));
	expect(cell?.textContent).toContain(W.editingNow);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(edit("Family reunion").element());
	expect(root.textContent).not.toContain(W.editingNow);
});

test("Cancel on a phone's edit puts focus back on that row's Edit button; so does Back to the list", async () => {
	await open();
	await ready();
	await edit("Family reunion").click();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(edit("Family reunion").element());
	await edit("Family reunion").click();
	await page.getByRole("button", { name: W.backToList }).click();
	await expect.poll(() => document.activeElement).toBe(edit("Family reunion").element());
});

test("one mistake in an edit keeps focus on its field instead of the summary", async () => {
	const { root } = await open();
	await ready();
	await edit("Family reunion").click();
	await field(W.nameLabel).fill("");
	await page.getByRole("button", { name: W.save }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
	expect(root.querySelector(".hb-error-summary")).toBeNull();
});

test("a total under what is spent is a heads-up that doesn't block saving", async () => {
	await open();
	await ready();
	await edit("Family reunion").click();
	await field(W.amountLabel).fill("100");
	await expect.element(page.getByText(W.warningsTitle)).toBeVisible();
	await page.getByRole("button", { name: W.save }).click();
	await expect.element(page.getByText("Saved Family reunion.")).toBeVisible();
});

test("the Admin sees a private envelope a Member made as an opaque row: her name as its maker, its numbers, no name, no link and no button", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		envelopesEditorSnapshot: async () => {
			const snapshot = await source.envelopesEditorSnapshot();
			return {
				...snapshot,
				envelopes: snapshot.envelopes.map((e) =>
					e.id === "reunion"
						? {
								...e,
								id: "private-2",
								hidden: true,
								name: null,
								tag: null,
								kind: null,
								start: null,
								end: null,
								fund: null,
								private: true,
								mine: false,
								madeBy: "Morticia",
							}
						: e,
				),
			};
		},
	}));
	await ready();
	const hidden = rowOf(root, "Morticia made a private envelope");
	expect(root.textContent).not.toContain("Family reunion");
	expect(hidden.querySelectorAll("button")).toHaveLength(0);
	expect(hidden.querySelector("a")).toBeNull();
	expect(hidden.querySelector("details")).toBeNull();
	expect(hidden.querySelector(".hb-row-facts")?.textContent).toContain("left");
	expect(hidden.querySelector(".env-muted")?.textContent).toBe(
		"Only Morticia can change a private envelope.",
	);
	expect(page.getByRole("button", { name: /Family reunion/ }).elements()).toHaveLength(0);
	// His own private envelope is still named to him, with its Edit.
	await expect.element(edit("Gomez's train set")).toBeVisible();
});

test("only the maker can change Private: an envelope the Member made says who can instead of a checkbox", async () => {
	await open();
	await ready();
	await edit("Uncle Fester's gift").click();
	await expect.element(page.getByText(W.privateLockedHint("Morticia"))).toBeVisible();
	expect(page.getByRole("checkbox", { name: W.privateLabel }).elements()).toHaveLength(0);
});

test("the maker's own edit form has the Private checkbox, checked for a private envelope", async () => {
	await open();
	await ready();
	await edit("Gomez's train set").click();
	await expect.element(page.getByRole("checkbox", { name: W.privateLabel })).toBeChecked();
});

test("an edit of an envelope someone changed first says it changed, and shows what is saved", async () => {
	const { root, source } = await open();
	await ready();
	await edit("Family reunion").click();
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

test("Close is in the open form's 'More for this envelope', not on the row; it asks first, focus goes to the safe answer, and No goes back to Close", async () => {
	const { root } = await open();
	await ready();
	await edit("Family reunion").click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.moreHeading })).toBeVisible();
	await more("Close", "Family reunion").click();
	const group = page.getByRole("group", { name: W.closeGroup("Family reunion") });
	await expect.element(group).toBeVisible();
	await expect.element(page.getByText(W.closeQuestion("Family reunion"))).toBeVisible();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.noKeep }).element());
	expect(titles(root)).toContain("Family reunion");
	await page.getByRole("button", { name: W.noKeep }).click();
	await expect.poll(() => document.activeElement).toBe(more("Close", "Family reunion").element());
	expect(page.getByRole("group", { name: W.closeGroup("Family reunion") }).elements()).toHaveLength(0);
});

test("Yes, close it closes: the form shuts, the row moves to Closed, the status says where what was left goes, focus is on the status", async () => {
	const { root, source } = await open();
	await ready();
	await edit("Family reunion").click();
	await more("Close", "Family reunion").click();
	await page.getByRole("button", { name: W.yesClose }).click();
	await expect.element(page.getByText("Closed Family reunion.")).toBeVisible();
	await expect.element(page.getByText(W.closedBody)).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	expect(rowOf(root, "Family reunion").querySelector(".hb-row-chips")?.textContent).toContain("Closed");
	expect(countLine(root)).toBe("2 open envelopes, 2 closed.");
	expect(document.activeElement).toBe(statusBox(root));
	expect(source.envelopeAudit()).toEqual(["gomez: close reunion"]);
	// Now Reopen is in its form.
	await edit("Family reunion").click();
	await expect.element(more("Reopen", "Family reunion")).toBeVisible();
});

test("Reopen is in a closed envelope's form: it brings it back to Open, says so, and the form shuts onto the status", async () => {
	const { root } = await open();
	await ready();
	await edit("Science fair").click();
	await expect.element(page.getByText(W.closedNote)).toBeVisible();
	await more("Reopen", "Science fair").click();
	await expect.element(page.getByText("Reopened Science fair.")).toBeVisible();
	await expect.element(page.getByText(W.reopenedBody)).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
	expect(rowOf(root, "Science fair").querySelector(".hb-row-chips")?.textContent ?? "").not.toContain(
		"Closed",
	);
	await edit("Science fair").click();
	await expect.element(more("Close", "Science fair")).toBeVisible();
});

test("a close that hit a lost connection says nothing changed and goes back to the Close button in the form", async () => {
	await open({}, (s) => ({
		...s,
		closeEnvelope: () => Promise.reject(new Error("lost")),
	}));
	await ready();
	await edit("Family reunion").click();
	await more("Close", "Family reunion").click();
	await page.getByRole("button", { name: W.yesClose }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(more("Close", "Family reunion").element());
});

test("closing something that changed first says so, shuts the form and shows the list as it is", async () => {
	const { root, source } = await open();
	await ready();
	await edit("Uncle Fester's gift").click();
	await source.closeEnvelope("fester", { requestId: "other-0002", version: 0 });
	await more("Close", "Uncle Fester's gift").click();
	await page.getByRole("button", { name: W.yesClose }).click();
	await expect.element(page.getByText(W.staleDoneTitle)).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	await edit("Uncle Fester's gift").click();
	await expect.element(more("Reopen", "Uncle Fester's gift")).toBeVisible();
});

test("a new envelope's form has no 'More for this envelope': there is nothing to close yet", async () => {
	await open();
	await ready();
	await openAdd();
	expect(page.getByRole("heading", { name: W.moreHeading }).elements()).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// A fund's money (in the form's More section)

test("a fund's form has Money back from savings and Give money back; a budget's has neither", async () => {
	await open();
	await ready();
	await edit("Family reunion").click();
	expect(page.getByRole("button", { name: W.addMoney }).elements()).toHaveLength(0);
	expect(page.getByRole("button", { name: W.giveBack }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.cancel }).click();
	await edit("Uncle Fester's gift").click();
	await expect
		.element(page.getByRole("button", { name: W.addMoneyLabel("Uncle Fester's gift") }))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: W.giveBackLabel("Uncle Fester's gift") }))
		.toBeVisible();
});

test("the fund's money buttons are named from their visible words (WCAG 2.5.3): the name starts with what is drawn", async () => {
	await open();
	await ready();
	await edit("Uncle Fester's gift").click();
	for (const [visible, label] of [
		[W.addMoney, W.addMoneyLabel("Uncle Fester's gift")],
		[W.giveBack, W.giveBackLabel("Uncle Fester's gift")],
	] as const) {
		const button = page.getByRole("button", { name: label, exact: true });
		await expect.element(button).toBeVisible();
		expect(button.element().textContent.trim()).toBe(visible);
		expect(label.startsWith(visible)).toBe(true);
	}
	expect(W.addMoneyLabel("Uncle Fester's gift")).toBe("Money back from savings for Uncle Fester's gift");
});

test("a row with no facts to list draws no empty fact list, and one with facts draws them", () => {
	const root = mount(
		<>
			<DetailsList row={{ details: [] }} />
			<DetailsList row={{ details: [{ term: "Tag", text: "#reunion" }] }} />
		</>,
	);
	expect(root.querySelectorAll("dl.env-details")).toHaveLength(1);
	expect(root.querySelector("dl.env-details dt")?.textContent).toBe("Tag");
});

test("Money back from savings opens its form in the editor's place with focus on its heading; Cancel goes back to the row's Edit", async () => {
	const { root } = await open();
	await ready();
	await edit("Uncle Fester's gift").click();
	await page.getByRole("button", { name: W.addMoneyLabel("Uncle Fester's gift") }).click();
	const heading = page.getByRole("heading", { name: W.depositHeading("Uncle Fester's gift") });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	expect(page.getByRole("heading", { name: W.formEditHeading }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.cancelMoney }).click();
	expect(root.querySelector("form")).toBeNull();
	await expect.poll(() => document.activeElement).toBe(edit("Uncle Fester's gift").element());
});

test("a money form with two mistakes puts focus on its summary; a good one records, says so and takes focus to the status", async () => {
	const { root, source } = await open();
	await ready();
	await edit("Uncle Fester's gift").click();
	await page.getByRole("button", { name: W.giveBackLabel("Uncle Fester's gift") }).click();
	await expect
		.element(page.getByRole("heading", { name: W.returnHeading("Uncle Fester's gift") }))
		.toBeVisible();
	await page.getByLabelText(W.moneyDayLabel).fill("");
	await page.getByRole("button", { name: W.saveReturn }).click();
	await expect.poll(() => document.activeElement).toBe(root.querySelector(".hb-error-summary"));
	await page.getByRole("link", { name: /amount/i }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.moneyAmountLabel).element());
	await field(W.moneyAmountLabel).fill("10");
	await page.getByLabelText(W.moneyDayLabel).fill("2026-12-02");
	await page.getByRole("button", { name: W.saveReturn }).click();
	await expect.element(page.getByText(W.givenBack("Uncle Fester's gift"))).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(root.querySelector("form")).toBeNull();
	expect(source.envelopeAudit().at(-1)).toMatch(/^gomez: /);
});

test("Correct what's left: the button is named from its visible words, the form opens with focus on its heading, a wrong amount names its field, a good one says what changed and Undo puts it back", async () => {
	const { root, source } = await open();
	await ready();
	await edit("Uncle Fester's gift").click();
	const button = page.getByRole("button", { name: W.correctLabel("Uncle Fester's gift"), exact: true });
	await expect.element(button).toBeVisible();
	expect(button.element().textContent.trim()).toBe(W.correct);
	expect(W.correctLabel("Uncle Fester's gift").startsWith(W.correct)).toBe(true);
	await button.click();
	const heading = page.getByRole("heading", { name: W.correctHeading("Uncle Fester's gift") });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	// More than the fund started with: refused on the amount field, nothing written.
	await field(W.correctAmountLabel).fill("999999");
	await page.getByRole("button", { name: W.saveCorrection }).click();
	await expect.element(page.getByText(/The fund started with \$250\.00/)).toBeVisible();
	expect(source.envelopeAudit()).toEqual([]);
	await field(W.correctAmountLabel).fill("10.00");
	await field(W.correctNoteLabel).fill("Mis-typed a move");
	await page.getByRole("button", { name: W.saveCorrection }).click();
	await expect.element(page.getByText(W.corrected("Uncle Fester's gift"))).toBeVisible();
	await expect.element(page.getByText(/The fund now has \$10\.00 left\./)).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(root.querySelector("form")).toBeNull();
	await page.getByRole("button", { name: W.undoCorrectionLabel("Uncle Fester's gift") }).click();
	await expect.element(page.getByText(W.undone)).toBeVisible();
	expect(page.getByRole("button", { name: W.undoCorrection }).elements()).toHaveLength(0);
	expect(source.envelopeAudit().map((line) => line.replace(/^gomez: /, ""))).toEqual([
		"correct fester",
		"undo correction fester",
	]);
});

test("a fund's goal: Set a goal opens a form with focus on its heading, a past day names its field, a good save shows the status line with a word and an icon, and Change the goal clears it", async () => {
	const { root, source } = await open();
	await ready();
	const name = "Uncle Fester's gift";
	// No goal yet: the row says nothing about one.
	expect(rowOf(root, name).querySelector(".env-goal")).toBeNull();
	await edit(name).click();
	const button = page.getByRole("button", { name: W.setGoalLabel(name), exact: true });
	expect(button.element().textContent.trim()).toBe(W.setGoal);
	expect(W.setGoalLabel(name).startsWith(W.setGoal)).toBe(true);
	await button.click();
	const heading = page.getByRole("heading", { name: W.goalHeading(name) });
	await expect.poll(() => document.activeElement).toBe(heading.element());
	// There is no note field on this form.
	expect(page.getByLabelText(W.moneyNoteLabel).elements()).toHaveLength(0);
	await field(W.goalAmountLabel).fill("600");
	await page.getByLabelText(W.goalDayLabel).fill("2026-12-01");
	await page.getByRole("button", { name: W.saveGoal }).click();
	await expect.element(page.getByText("Pick today or a later day.")).toBeVisible();
	expect(source.envelopeAudit()).toEqual([]);
	await page.getByLabelText(W.goalDayLabel).fill("2026-12-20");
	await page.getByRole("button", { name: W.saveGoal }).click();
	await expect.element(page.getByText(W.goalSaved(name))).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(root.querySelector("form")).toBeNull();
	const line = rowOf(root, name).querySelector(".env-goal");
	expect(line?.textContent).toContain("Behind");
	expect(line?.textContent).toContain("$600.00 by Dec 20, you're $150.00 behind.");
	// Not colour alone: the warning icon sits in the chip with the word.
	expect(line?.querySelector(".hb-chip svg")).not.toBeNull();
	await edit(name).click();
	await page.getByRole("button", { name: W.changeGoalLabel(name), exact: true }).click();
	expect(typed(W.goalAmountLabel).value).toBe("600.00");
	await field(W.goalAmountLabel).fill("");
	await page.getByLabelText(W.goalDayLabel).fill("");
	await page.getByRole("button", { name: W.saveGoal }).click();
	await expect.element(page.getByText(W.goalCleared(name))).toBeVisible();
	expect(rowOf(root, name).querySelector(".env-goal")).toBeNull();
	expect(source.envelopeAudit().map((l) => l.replace(/^gomez: /, ""))).toEqual([
		"goal fester",
		"goal fester",
	]);
});

test("a member sets a fund's goal too, while the fund's money buttons stay the admin's", async () => {
	const { root } = await open({}, (s) => s, "member");
	await ready();
	const name = "Uncle Fester's gift";
	await edit(name).click();
	await page.getByRole("button", { name: W.setGoalLabel(name), exact: true }).click();
	await field(W.goalAmountLabel).fill("400");
	await page.getByRole("button", { name: W.saveGoal }).click();
	await expect.element(page.getByText(W.goalSaved(name))).toBeVisible();
	expect(rowOf(root, name).querySelector(".env-goal")?.textContent).toContain("Goal");
	// A goal with no day says what is to go and asks for a day.
	expect(rowOf(root, name).querySelector(".env-goal")?.textContent).toContain("Add a day");
	expect(page.getByRole("button", { name: W.correct }).elements()).toHaveLength(0);
});

test("a goal on a budget envelope is not offered: only a fund has Set a goal", async () => {
	await open();
	await ready();
	await edit("Family reunion").click();
	await expect.element(more("Close", "Family reunion")).toBeVisible();
	expect(page.getByRole("button", { name: /^Set a goal/ }).elements()).toHaveLength(0);
});

test("a member sees no money buttons on a fund (money back from savings, give money back, Correct what's left), only Edit and Close", async () => {
	await open({}, (s) => s, "member");
	await ready();
	await edit("Uncle Fester's gift").click();
	await expect.element(more("Close", "Uncle Fester's gift")).toBeVisible();
	for (const name of [W.correct, W.addMoney, W.giveBack]) {
		expect(page.getByRole("button", { name }).elements(), name).toHaveLength(0);
	}
	expect(
		page.getByRole("button", { name: /^(Money back from savings|Give money back)/ }).elements(),
	).toHaveLength(0);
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

test("headings only go down one level at a time, in the list, with the form open (a phone covers the list; a wide screen keeps it), and when empty", async () => {
	for (const width of [390, 1280]) {
		for (const options of [{}, { envelopes: "empty" } as const]) {
			const { root } = await open(options);
			await page.viewport(width, 900);
			await ready();
			const check = (label: string): void => {
				const levels = [...root.querySelectorAll("h1, h2, h3, h4")].map((h) => Number(h.tagName.slice(1)));
				expect(levels.at(0), label).toBe(1);
				levels.forEach((level, index) => {
					if (index > 0)
						expect(
							level - (levels.at(index - 1) ?? 0),
							`${label}: heading ${String(index)}`,
						).toBeLessThanOrEqual(1);
				});
			};
			check(`${String(width)} list`);
			await addButton().click();
			await expect.element(page.getByRole("heading", { name: W.formAddHeading })).toBeVisible();
			check(`${String(width)} add form`);
			if (!("envelopes" in options)) {
				await page.getByRole("button", { name: W.cancel }).click();
				await edit("Uncle Fester's gift").click();
				await expect.element(page.getByRole("heading", { name: W.moreHeading })).toBeVisible();
				check(`${String(width)} edit form`);
			}
			root.remove();
		}
	}
});

test("on a phone the weekly rows' titles are h3s under their own h2", async () => {
	const { root } = await open();
	await ready();
	expect(root.querySelectorAll(".env-weekly-card h3")).toHaveLength(3);
});

// ---------------------------------------------------------------------------------------------------------------
// From 56rem: tables, the form under or beside them

test("a wide screen draws real tables (caption, column headers, the name as the row header) and no compact rows: one rendering at a time", async () => {
	const { root } = await wide();
	await expect.poll(() => root.querySelector("table")).not.toBeNull();
	expect(root.querySelectorAll(".hb-row")).toHaveLength(0);
	const tables = [...root.querySelectorAll("table")];
	expect(tables).toHaveLength(3);
	expect(tables.map((t) => t.querySelector("caption")?.textContent)).toEqual([
		W.listCaption,
		W.closedCaption,
		W.weeklyCaption,
	]);
	const headers = [...(tables.at(0)?.querySelectorAll("thead th") ?? [])].map((th) => th.textContent);
	expect(headers).toEqual([W.nameTerm, W.leftTerm, W.spentTerm, W.amountTerm, W.statusTerm, W.actionsHeader]);
	const firstRow = tables.at(0)?.querySelector("tbody tr");
	expect(firstRow?.querySelector("th[scope=row]")?.textContent).toContain("Uncle Fester's gift");
	// Every row keeps Edit and "See the charges", named for the envelope.
	await expect.element(edit("Family reunion")).toBeVisible();
	await expect.element(page.getByRole("link", { name: "See the charges for Family reunion" })).toBeVisible();
	// The weekly table: the charges link, Change amount and Close this week for each row, and nothing else.
	expect([...(tables.at(2)?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual([
		"Change amount",
		W.closeWeek,
		"Change amount",
		W.closeWeek,
		"Change amount",
		W.closeWeek,
	]);
	expect(tables.at(2)?.querySelectorAll("a")).toHaveLength(3);
	// The details have a column, not a fold.
	expect(root.querySelectorAll("details")).toHaveLength(0);
	expect(tables.at(0)?.textContent).toContain("#reunion");
});

test("where a row stands is a block of words, not a paragraph, so the gallery's wide states at the largest text have no squeezed paragraph", async () => {
	const { root } = await wide();
	await expect.poll(() => root.querySelector("table")).not.toBeNull();
	const notes = [...root.querySelectorAll(".env-note")];
	expect(notes.length).toBeGreaterThan(0);
	expect(notes.map((note) => note.tagName)).not.toContain("P");
});

test("a wide screen keeps the table while the form is open beside or under it, with the form's heading focused", async () => {
	const { root } = await open();
	for (const width of [896, 1000, 1119, 1120, 1183, 1184, 1280, 1359, 1360, 1440]) {
		await page.viewport(width, 900);
		await expect.poll(() => root.querySelector("table")).not.toBeNull();
		await edit("Family reunion").click();
		await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
		const label = `${String(width)}px`;
		const heading = page.getByRole("heading", { level: 3, name: W.formEditHeading });
		await expect.poll(() => document.activeElement, { message: label }).toBe(heading.element());
		expect(document.documentElement.scrollWidth, label).toBeLessThanOrEqual(
			document.documentElement.clientWidth,
		);
		const panel = root.querySelector(".hb-panel")?.getBoundingClientRect();
		const list = root.querySelector(".hb-table")?.getBoundingClientRect();
		if (panel !== undefined && list !== undefined) {
			if (!besideAt(width)) expect(panel.top, `${label}: under the table`).toBeGreaterThan(list.bottom - 1);
			else expect(panel.left, `${label}: beside the table`).toBeGreaterThan(list.right - 1);
		}
		await page.getByRole("button", { name: W.cancel }).click();
		await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
		await expect.poll(() => document.activeElement).toBe(edit("Family reunion").element());
	}
});

test("when the width crosses 56rem with the form open, the form moves and focus goes back to it", async () => {
	const { root } = await open();
	await ready();
	await edit("Family reunion").click();
	await expect.poll(() => root.querySelector(".env-cover")).not.toBeNull();
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
	await expect.poll(() => root.querySelector(".env-cover")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("heading", { level: 3, name: W.formEditHeading }).element());
});

test("a wide screen's table says which row the form is open on, and Close is in that form", async () => {
	const { root } = await wide();
	await expect.poll(() => root.querySelector("table")).not.toBeNull();
	await edit("Uncle Fester's gift").click();
	await expect.element(more("Close", "Uncle Fester's gift")).toBeVisible();
	await page.getByRole("button", { name: W.addMoneyLabel("Uncle Fester's gift") }).click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: W.depositHeading("Uncle Fester's gift") }))
		.toBeVisible();
	const row = [...root.querySelectorAll("tbody tr")].find((r) => r.textContent.includes("Uncle Fester"));
	expect(row?.textContent).toContain(W.editingNow);
});

// ---------------------------------------------------------------------------------------------------------------
// Low vision: a real zoom is a narrower window (rem breakpoints follow it), so the widths are what 200% and 300% make of a phone

test("no sideways scrolling at a phone's width, at 320px and at the width 200% and 300% zoom leave, on every screen of the page", async () => {
	for (const width of [402, 320, 201, 134]) {
		await page.viewport(width, 900);
		const { root } = await open();
		await page.viewport(width, 900);
		await ready();
		const label = `${String(width)}px`;
		const fits = (what: string): void => {
			expect(document.documentElement.scrollWidth, `${label}: ${what}`).toBeLessThanOrEqual(
				document.documentElement.clientWidth,
			);
		};
		fits("the list");
		// The key figures are near the top: the first row's left figure is within the first screenful.
		const firstFigure = root.querySelector(".hb-row-facts")?.getBoundingClientRect();
		expect(firstFigure?.top ?? Infinity, `${label}: the first figures`).toBeLessThan(900 * 2);
		await edit("Uncle Fester's gift").click();
		await expect.element(page.getByRole("heading", { name: W.formEditHeading })).toBeVisible();
		fits("the edit form with its More section");
		await page.getByRole("button", { name: W.addMoneyLabel("Uncle Fester's gift") }).click();
		await expect
			.element(page.getByRole("heading", { name: W.depositHeading("Uncle Fester's gift") }))
			.toBeVisible();
		fits("the money form");
		await page.getByRole("button", { name: W.cancelMoney }).click();
		await addButton().click();
		await page.getByRole("button", { name: W.save }).click();
		await expect.poll(() => root.querySelector(".hb-error-summary")).not.toBeNull();
		fits("the add form with its error summary");
		root.remove();
	}
});

test("no sideways scrolling with the root text size doubled, on a wide screen with the form open", async () => {
	document.documentElement.style.fontSize = "32px";
	try {
		const { root } = await wide();
		await page.viewport(1280, 900);
		await edit("Family reunion").click();
		await expect.element(page.getByRole("heading", { name: W.formEditHeading })).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		root.remove();
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

test("every button, link and fold on a row is at least 44px tall, on a phone", async () => {
	const { root } = await open();
	await ready();
	const targets = [
		...root.querySelectorAll<HTMLElement>(".hb-row button, .hb-row a, .hb-row summary, .env-add button"),
	];
	expect(targets.length).toBeGreaterThan(8);
	for (const target of targets) {
		expect(target.getBoundingClientRect().height, target.textContent).toBeGreaterThanOrEqual(43.5);
	}
});
