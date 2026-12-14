import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { TagChips } from "../../src/pages/ledger/TagChips.tsx";
import { LedgerSearchPage } from "../../src/pages/ledger/search/LedgerSearchPage.tsx";
import { searchTagRequest, takeSearchTag } from "../../src/pages/ledger/search/search-tag.ts";
import { currentPath } from "../../src/router.ts";
import { mount } from "./render.tsx";

// Tag chips under a Ledger line (MR-275): links outside the line's button that open the Search page for the tag.

const CHIPS = [
	{ tagId: "tag-3", label: "Gift", query: "gift" },
	{ tagId: "tag-1", label: "Bill", query: "Bill" },
];

afterEach(async () => {
	searchTagRequest.value = undefined;
	history.replaceState(null, "", "/");
	await page.viewport(414, 800);
});

test("a chip is a link named for its tag, to the Search page for the word as the note spells it", async () => {
	const root = mount(<TagChips chips={CHIPS} />);
	const links = [...root.querySelectorAll("a")];
	expect(links.map((a) => a.textContent.trim())).toEqual([
		"Gift tag, search the Ledger for it",
		"Bill tag, search the Ledger for it",
	]);
	// The address keeps the page's other query (the mock switches, here the test harness's own) and adds the tag.
	const hrefs = links.map((a) => new URL(a.getAttribute("href") ?? "", location.href));
	expect(hrefs.map((u) => u.pathname)).toEqual(["/ledger/search", "/ledger/search"]);
	expect(hrefs.map((u) => u.searchParams.get("tag"))).toEqual(["gift", "Bill"]);
	expect(
		hrefs.every((u) => [...new URLSearchParams(location.search).keys()].every((k) => u.searchParams.has(k))),
	).toBe(true);
	// The name starts with the visible word (SC 2.5.3).
	await expect.element(page.getByRole("link", { name: /^Gift/ })).toBeVisible();
	expect(root.querySelector("ul")?.getAttribute("aria-label")).toBe("Tags");
});

test("a line with no chips draws nothing", () => {
	const root = mount(<TagChips chips={[]} />);
	expect(root.querySelector("ul")).toBeNull();
});

test.each([402, 320])(
	"each chip is at least 44px wide and tall, and wraps without clipping, at %ipx",
	async (width) => {
		await page.viewport(width, 800);
		const many = Array.from({ length: 8 }, (_, i) => ({
			tagId: `t${String(i)}`,
			label: `A rather long tag label ${String(i)}`,
			query: "x",
		}));
		const root = mount(<TagChips chips={many} />);
		for (const a of root.querySelectorAll("a")) {
			const box = a.getBoundingClientRect();
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(box.right).toBeLessThanOrEqual(width);
		}
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
	},
);

test("a plain click goes to the Search page in the app and leaves the tag for it to take", async () => {
	const root = mount(<TagChips chips={CHIPS} />);
	expect(root.querySelector("a")).not.toBeNull();
	await userEvent.click(page.getByRole("link", { name: /^Gift/ }));
	expect(searchTagRequest.value).toBe("gift");
	expect(currentPath.value).toBe("/ledger/search");
});

test("takeSearchTag reads the pending request once, else the address's tag, and nothing for a blank one", () => {
	searchTagRequest.value = "gift";
	expect(takeSearchTag("?tag=other")).toBe("gift");
	expect(searchTagRequest.value).toBeUndefined();
	expect(takeSearchTag("?as=admin&tag=bill")).toBe("bill");
	expect(takeSearchTag("?tag=%20%20")).toBeUndefined();
	expect(takeSearchTag("?as=admin")).toBeUndefined();
});

test("the Search page opens already searched for the asked tag, with More filters open", async () => {
	searchTagRequest.value = "gift";
	const source = createMockDataSource({ as: "admin", now: demoNow });
	mount(<LedgerSearchPage source={source} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: /^(\d+ match|No matches)/ }))
		.toBeVisible();
	await expect.element(page.getByLabelText("Tag")).toHaveValue("gift");
	expect(searchTagRequest.value).toBeUndefined();
});
