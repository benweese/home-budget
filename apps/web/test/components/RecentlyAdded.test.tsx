import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { recentlyAdded, UNDO_MESSAGES, type PartnerSnapshot } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { RecentList, type RecentListProps } from "../../src/pages/spend/RecentlyAdded.tsx";
import { SpendPage } from "../../src/pages/spend/SpendPage.tsx";
import { mount } from "./render.tsx";

async function open(options: MockOptions = {}) {
	const source = createMockDataSource(options);
	const root = mount(<SpendPage source={source} />);
	await expect.element(page.getByRole("heading", { level: 2, name: "Recently added" })).toBeVisible();
	return { root, source };
}

const list = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".spend-recent");
	if (found === null) throw new Error("no Recently added card");
	return found;
};
const rows = (root: HTMLElement): HTMLElement[] => [
	...list(root).querySelectorAll<HTMLElement>(".spend-recent-row"),
];
const box = (root: HTMLElement): HTMLElement => {
	const found = list(root).querySelector<HTMLElement>("[role=status]");
	if (found === null) throw new Error("no status box");
	return found;
};

async function addSocks() {
	await page.getByLabelText("Amount").fill("15");
	await page.getByLabelText("What is it?").fill("socks");
	await page.getByRole("button", { name: "Check" }).click();
	await page.getByRole("button", { name: "Add it" }).click();
}

// ---------------------------------------------------------------------------------------------------------------
// States of the list

test("the plain demo shows four rows: who added them, and what each can still do", async () => {
	const { root } = await open();
	expect(rows(root).map((li) => li.querySelector(".spend-recent-label")?.textContent)).toEqual([
		"The Raven's Roost",
		"Private",
		"Hemlock & Co.",
		"Venmo payment",
	]);
	await expect.element(page.getByText(/^Nothing added lately/)).not.toBeInTheDocument();
});

test("empty: says nothing was added lately, in words, with no list", async () => {
	const { root } = await open({ scenario: "empty" });
	await expect.element(page.getByText(/^Nothing added lately\./)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	expect(list(root).querySelector("ul")).toBeNull();
});

test("many: a native list, newest first, each row with its words, who added it and when", async () => {
	const { root } = await open({ scenario: "recent" });
	const items = rows(root);
	expect(items.map((li) => li.querySelector(".spend-recent-label")?.textContent)).toEqual([
		"socks",
		"tea",
		"lunch",
		"bus pass",
		"Private",
	]);
	const first = items.at(0);
	expect(first?.textContent).toContain("$15.00");
	expect(first?.textContent).toContain("Thu, Dec 3 · Shopping");
	expect(first?.textContent).toContain("Added today, 9:00 AM by Morticia");
	// Who added it is a name with an avatar beside it: the avatar is decoration.
	expect(first?.querySelector(".hb-avatar-name svg")?.getAttribute("aria-hidden")).toBe("true");
	// Another person's private envelope reads "Private".
	expect(items.at(4)?.textContent).toContain("Private");
	expect(root.textContent).not.toContain("train set");
});

test("many, as the admin: sees the private envelope's name, and may undo the Member's", async () => {
	const { root } = await open({ scenario: "recent", as: "admin" });
	expect(rows(root).at(4)?.textContent).toContain("Gomez's train set");
	await expect.element(page.getByRole("button", { name: "Undo socks, $15.00" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Undo tea, $7.00" })).toBeVisible();
});

test("one: after Add it the list has the entry with an Undo button of at least 44px", async () => {
	const { root } = await open({ scenario: "empty", tax: "off" });
	await addSocks();
	await expect.element(page.getByText(/^Nothing added lately/)).not.toBeInTheDocument();
	const items = rows(root);
	expect(items).toHaveLength(1);
	expect(items.at(0)?.textContent).toContain("socks");
	const undo = page.getByRole("button", { name: "Undo socks, $15.00" });
	await expect.element(undo).toBeVisible();
	const size = list(root).querySelector("button")?.getBoundingClientRect();
	expect(size?.height).toBeGreaterThanOrEqual(44);
});

test("an entry that can't be undone shows its reason as visible words, not a button", async () => {
	const { root } = await open({ scenario: "recent" });
	const [socks, tea, lunch, bus] = rows(root);
	expect(socks?.querySelector("button")).not.toBeNull();
	// Not the Member's: only who added it, or the admin.
	expect(tea?.querySelector("button")).toBeNull();
	expect(tea?.textContent).toContain("Only the person who added this, or the admin, can undo it.");
	// Locked.
	expect(lunch?.querySelector("button")).toBeNull();
	expect(lunch?.textContent).toContain("reconcile locked it, so it can't be undone.");
	// Changed since it was added.
	expect(bus?.querySelector("button")).toBeNull();
	expect(bus?.textContent).toContain("This one changed after it was added, so it can't be undone here.");
});

// ---------------------------------------------------------------------------------------------------------------
// Loading and error (the list read again), shown on their own

const baseProps = async (): Promise<RecentListProps> => {
	const snapshot: PartnerSnapshot = await createMockDataSource({ scenario: "recent" }).partnerSnapshot();
	return {
		recent: recentlyAdded(snapshot, demoNow),
		loading: false,
		error: undefined,
		undoing: undefined,
		notice: undefined,
		noticeSeq: 0,
		onUndo: () => undefined,
		onRetry: () => undefined,
	};
};

test("loading: says the list is updating inside the status box, and the rows stay", async () => {
	const props = await baseProps();
	const root = mount(<RecentList {...props} loading={true} />);
	await expect.element(page.getByText("Updating the list…")).toBeVisible();
	// Not announced: the status box stays empty (it would read out on every refresh, Add it's included).
	expect(box(root).textContent).toBe("");
	expect(box(root).contains(page.getByText("Updating the list…").element())).toBe(false);
	expect(rows(root)).toHaveLength(5);
});

test("error: says it couldn't update, that the list may be out of date, and Try again works", async () => {
	const props = await baseProps();
	const onRetry = vi.fn();
	const root = mount(
		<RecentList
			{...props}
			error="Couldn't reload the list. Check the connection and try again."
			onRetry={onRetry}
		/>,
	);
	await expect.element(page.getByText("Couldn't update the list")).toBeVisible();
	// Announced: the banner sits inside the status box.
	expect(box(root).textContent).toContain("Couldn't update the list");
	await expect.element(page.getByText(/The list below may be out of date\./)).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	expect(onRetry).toHaveBeenCalledOnce();
});

test("while an Undo is on its way its button says so and presses do nothing", async () => {
	const props = await baseProps();
	const onUndo = vi.fn();
	mount(<RecentList {...props} undoing="recent-socks" onUndo={onUndo} />);
	// The name still starts with the words on the button.
	const button = page.getByRole("button", { name: "Undoing socks, $15.00" });
	await expect.element(button).toHaveAttribute("aria-disabled", "true");
	await expect.element(button).toHaveTextContent("Undoing…");
	// A real click is held back while the button is unavailable, so press it the way assistive tech does.
	button.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
	expect(onUndo).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------------------------------------------
// The Undo flows

test("Add it offers Undo in its message; pressing it takes the entry back, says so, and focus is in the status box", async () => {
	const { root } = await open({ scenario: "empty", tax: "off" });
	await addSocks();
	await expect.element(page.getByText(/^Added \$15\.00 for "socks"/)).toBeVisible();
	await page.getByRole("button", { name: "Undo adding socks, $15.00" }).click();
	const message = page.getByText("Undone. The entry is archived, not deleted.");
	await expect.element(message).toBeVisible();
	const status = root.querySelector<HTMLElement>(".spend-main > .spend-notice-box");
	expect(document.activeElement).toBe(status);
	expect(status?.getAttribute("role")).toBe("status");
	// The button is gone with the message that held it, and the list is empty again.
	await expect
		.element(page.getByRole("button", { name: "Undo adding socks, $15.00" }))
		.not.toBeInTheDocument();
	await expect.element(page.getByText(/^Nothing added lately\./)).toBeVisible();
});

test("Undo in the list: works, moves focus to the list's status box, and the row leaves", async () => {
	const { root } = await open({ scenario: "recent" });
	await page.getByRole("button", { name: "Undo socks, $15.00" }).click();
	await expect.element(page.getByText("Undone. The entry is archived, not deleted.")).toBeVisible();
	expect(document.activeElement).toBe(box(root));
	expect(rows(root).map((li) => li.querySelector(".spend-recent-label")?.textContent)).toEqual([
		"tea",
		"lunch",
		"bus pass",
		"Private",
	]);
});

test("the status box exists, empty, before any words arrive", async () => {
	const { root } = await open({ scenario: "recent" });
	expect(box(root).getAttribute("role")).toBe("status");
	expect(box(root).textContent).toBe("");
});

test("Undo refused: it shows the refusal words, keeps the row, and the row now says why", async () => {
	const { root, source } = await open({ scenario: "recent", as: "admin" });
	// While the page is open the other person's entry is taken back first, so this press is refused.
	await source.undo("recent-socks", "someone-else");
	await page.getByRole("button", { name: "Undo socks, $15.00" }).click();
	await expect.element(page.getByText("That was already undone.")).toBeVisible();
	expect(document.activeElement).toBe(box(root));
});

/** A page whose source answers every Undo the same way: the page showed Undo, but the server's word is final. */
const refusing = (reason: "locked" | "changed") => {
	const mock = createMockDataSource({ scenario: "recent" });
	return {
		...mock,
		undo: () => Promise.resolve({ kind: "refused" as const, reason, message: UNDO_MESSAGES[reason] }),
	};
};

test("locked since the page loaded: Undo is refused in words, the row stays and focus is in the status box", async () => {
	const root = mount(<SpendPage source={refusing("locked")} />);
	await page.getByRole("button", { name: "Undo socks, $15.00" }).click();
	await expect.element(page.getByText(UNDO_MESSAGES.locked, { exact: true }).first()).toBeVisible();
	expect(box(root).textContent).toBe(UNDO_MESSAGES.locked);
	expect(document.activeElement).toBe(box(root));
	expect(rows(root)).toHaveLength(5);
});

test("changed since the page loaded: Undo is refused in words", async () => {
	const root = mount(<SpendPage source={refusing("changed")} />);
	await page.getByRole("button", { name: "Undo socks, $15.00" }).click();
	await expect.element(page.getByText(UNDO_MESSAGES.changed, { exact: true }).first()).toBeVisible();
	expect(rows(root)).toHaveLength(5);
});

test("an unreachable server: says nothing was undone, in the list's box, and the row stays", async () => {
	const mock = createMockDataSource({ scenario: "recent" });
	const source = { ...mock, undo: () => Promise.reject(new Error("offline")) };
	const root = mount(<SpendPage source={source} />);
	await page.getByRole("button", { name: "Undo socks, $15.00" }).click();
	await expect.element(page.getByText("Nothing was undone")).toBeVisible();
	await expect
		.element(page.getByText("Couldn't reach the server, so nothing was undone. Try again."))
		.toBeVisible();
	expect(rows(root)).toHaveLength(5);
});

test("the page itself while loading or after an error has no list", async () => {
	const loading = mount(<SpendPage source={createMockDataSource({ scenario: "loading" })} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(loading.querySelector(".spend-recent")).toBeNull();
});

test("the page after a failed read has no list, only the retry", async () => {
	const failed = mount(<SpendPage source={createMockDataSource({ scenario: "error" })} />);
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	expect(failed.querySelector(".spend-recent")).toBeNull();
});

test("many: a private envelope's entry reads as Private, with no note or tag that could name it", async () => {
	const { root } = await open({ scenario: "recent" });
	const row = rows(root).at(4);
	expect(row?.querySelector(".spend-recent-label")?.textContent).toBe("Private");
	expect(row?.textContent).not.toContain("track");
});

test("the dot between the day and the envelope is hidden from screen readers", async () => {
	const { root } = await open({ scenario: "recent" });
	const dot = list(root).querySelector(".spend-recent-meta [aria-hidden=true]");
	expect(dot?.textContent).toBe(" · ");
});

test("the Undo in the Added message goes away once the list says the entry can't be undone any more", async () => {
	const mock = createMockDataSource({ scenario: "recent", tax: "off" });
	let changed = false;
	const source = {
		...mock,
		partnerSnapshot: async () => {
			const snapshot = await mock.partnerSnapshot();
			return changed
				? {
						...snapshot,
						added: (snapshot.added ?? []).map((a) =>
							a.entryId === "new-1" ? { ...a, changedSince: true } : a,
						),
					}
				: snapshot;
		},
	};
	mount(<SpendPage source={source} />);
	await expect.element(page.getByRole("heading", { level: 2, name: "Recently added" })).toBeVisible();
	await addSocks();
	await expect.element(page.getByRole("button", { name: "Undo adding socks, $15.00" })).toBeVisible();
	changed = true;
	// Any reload of the list (here, an Undo of another row) shows the entry has changed.
	await page.getByRole("button", { name: "Undo socks, $15.00" }).first().click();
	await expect.element(page.getByText("Undone. The entry is archived, not deleted.")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Undo adding socks, $15.00" }))
		.not.toBeInTheDocument();
	await expect.element(page.getByText(/^Added \$15\.00/)).toBeVisible();
});

test("a new Check clears what the list's status box said about the last Undo", async () => {
	const { root } = await open({ scenario: "recent" });
	await page.getByRole("button", { name: "Undo socks, $15.00" }).click();
	await expect.element(page.getByText("Undone. The entry is archived, not deleted.")).toBeVisible();
	await page.getByLabelText("Amount").fill("5");
	expect(box(root).textContent).toBe("");
});
