import { demoNow } from "@home-budget/mocks";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { recapStates } from "../../src/gallery-recap.tsx";
import { RecapPage } from "../../src/pages/recap/RecapPage.tsx";
import { RECAP_PAGE_WORDS as W } from "../../src/pages/recap/recap-words.ts";
import { RecapRoute } from "../../src/routes.tsx";
import { mount, spokenText, unmountAll } from "./render.tsx";

// The Monthly recap page, on the mock household's history: each state of the page, the month picker and the owner filter, what each
// person may read, and the way it holds up at a phone's width and at large text.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

/** The page as `as`, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	as: Role = "member",
	width = 402,
	wrap: (source: DataSource) => DataSource = (s) => s,
) {
	await page.viewport(width, 874);
	const source = createMockDataSource({ ...options, as, now: demoNow });
	const root = mount(<RecapPage source={wrap(source)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByRole("combobox", { name: W.monthLabel })).toBeVisible();
	return { root, source };
}

// ---------------------------------------------------------------------------------------------------------------
// States of the page

test("loading, then an error with Try again that reads it again", async () => {
	await page.viewport(402, 874);
	let tries = 0;
	const source = createMockDataSource({ as: "member", now: demoNow });
	const flaky: DataSource = {
		...source,
		getRecap: (ask) => {
			tries += 1;
			return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : source.getRecap(ask);
		},
	};
	mount(<RecapPage source={flaky} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Down.")).toBeVisible();
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.envelopesHeading })).toBeVisible();
	expect(tries).toBe(2);
});

test("the route says Loading until the data source is ready, and has one h1", async () => {
	await page.viewport(402, 874);
	const root = mount(<RecapRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});

test("a full recap: the summary first, then envelopes, stores, Flex and who spent it, in heading order", async () => {
	const { root } = await open();
	const levels = [...root.querySelectorAll("h1, h2, h3, h4")].map((h) => Number(h.tagName.slice(1)));
	levels.forEach((level, i) => {
		expect(level - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1);
	});
	expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
		"November 2026",
		W.envelopesHeading,
		W.storesHeading,
		W.flexHeading,
		W.whoHeading,
		W.cardLimitHeading,
	]);
	// The sentence comes first; the figures come from core.
	expect(root.querySelector(".rc-sentence")?.textContent).toMatch(
		/^The household spent \$[\d,.]+ in November 2026, /,
	);
	expect(root.textContent).not.toContain(W.notEnoughTitle);
	expect(root.textContent).not.toContain(W.partialTitle);
	expect(root.textContent).not.toContain(W.currentTitle);
});

test("who spent it is a list with words, not a colour or a chart: each person's amount, share and change", async () => {
	const { root } = await open({}, "admin");
	const section = [...root.querySelectorAll("section")].find(
		(s) => s.querySelector("h2")?.textContent === W.whoHeading,
	);
	const rows = [...(section?.querySelectorAll("ul > li") ?? [])];
	expect(rows.length).toBeGreaterThanOrEqual(3);
	expect(section?.querySelector("canvas, svg:not(.hb-avatar)")).toBeNull();
	for (const row of rows) {
		const note = row.querySelector(".rc-row-note")?.textContent ?? "";
		expect(note, row.textContent).toMatch(/\d+% of the month/);
		expect(note, row.textContent).toMatch(/purchase/);
		expect(note, row.textContent).toMatch(/Average: /);
		// The amount is drawn by Money, with its minus.
		expect(row.querySelector(".rc-row-amount .hb-money--out")).not.toBeNull();
	}
	// A person is named beside their avatar; the household is plain words.
	expect(rows.some((r) => r.querySelector(".hb-avatar-name") !== null)).toBe(true);
	expect(rows.some((r) => r.querySelector(".rc-row-name")?.textContent === "Household")).toBe(true);
});

test("a sentence that names a person is left out of the summary: people are named only beside an avatar", async () => {
	const { root } = await open({}, "admin");
	const summary = root.querySelector("section");
	expect(summary?.textContent).not.toMatch(/spent the most/);
	expect(root.textContent).toContain("Gomez");
});

test("a short history sets last month against two months, and says so", async () => {
	const { root } = await open({ recap: "short" });
	expect(root.querySelector(".rc-sentence")?.textContent).toContain("2-month average");
	expect(root.textContent).toContain("The 2-month average");
});

test("one month on record: last month has no history, the page says so in one note and shows no empty tables", async () => {
	const { root } = await open({ recap: "one-month" });
	await expect.element(page.getByText(W.noHistoryTitle)).toBeVisible();
	expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([W.cardLimitHeading]);
});

test("nothing spent says so, and a history that began part-way says since when", async () => {
	const nothing = await open({ recap: "empty" });
	await expect.element(page.getByText(W.nothingSpentTitle)).toBeVisible();
	expect(nothing.root.querySelectorAll(".rc-row").length).toBe(0);
	unmountAll();
	const thin = await open({ recap: "thin" });
	await expect.element(page.getByText(W.partialTitle)).toBeVisible();
	await expect.element(page.getByText(W.notEnoughTitle)).toBeVisible();
	expect(thin.root.textContent).not.toContain("-month average");
});

test("the recap says it can't tell which card paid, in words", async () => {
	const { root } = await open();
	expect(root.textContent).toContain("not which card");
});

// ---------------------------------------------------------------------------------------------------------------
// The month picker and the owner filter

test("the month picker is a native select of the months with history, newest first, and picking one loads it", async () => {
	const { root } = await open();
	const select = page.getByRole("combobox", { name: W.monthLabel });
	const options = [...(root.querySelectorAll("select")[0]?.querySelectorAll("option") ?? [])].map(
		(o) => o.textContent,
	);
	expect(options.at(0)).toBe("December 2026 (so far)");
	expect(options.at(1)).toBe("November 2026");
	expect(options.length).toBeLessThanOrEqual(12);
	expect(root.querySelectorAll("select")[0]?.value).toBe("2026-11");
	await select.selectOptions("2026-12");
	await expect.element(page.getByText(W.currentTitle)).toBeVisible();
	expect(root.querySelectorAll("select")[0]?.value).toBe("2026-12");
	await expect
		.poll(() => root.querySelector(".rc-status")?.textContent)
		.toBe("Showing December 2026, Everyone.");
});

test("the owner filter offers everyone, each person and the household, and limits every section to the one picked", async () => {
	const { root } = await open({}, "admin");
	const select = page.getByRole("combobox", { name: W.ownerLabel });
	const options = [...(root.querySelectorAll("select")[1]?.querySelectorAll("option") ?? [])].map(
		(o) => o.textContent,
	);
	expect(options).toEqual([W.everyone, "Gomez", "Morticia", "Wednesday", "Pugsley", "Household"]);
	await select.selectOptions("morticia");
	await expect.element(page.getByText("Showing November 2026, Morticia.")).toBeInTheDocument();
	expect(root.querySelector(".rc-showing .hb-avatar-name")?.textContent).toContain("Morticia");
	const who = [...root.querySelectorAll("section")].find(
		(s) => s.querySelector("h2")?.textContent === W.whoHeading,
	);
	expect(who?.querySelectorAll("ul > li")).toHaveLength(1);
	expect(who?.textContent).toContain(W.whoOnly);
	await select.selectOptions("household");
	await expect
		.poll(() => root.querySelector(".rc-status")?.textContent)
		.toBe("Showing November 2026, Household.");
	expect(root.querySelector(".rc-showing")).toBeNull();
	await select.selectOptions("");
	await expect
		.poll(() => root.querySelector(".rc-status")?.textContent)
		.toBe("Showing November 2026, Everyone.");
});

test("picking a month keeps the owner, and the pickers stay when a read fails", async () => {
	await page.viewport(402, 874);
	const base = createMockDataSource({ as: "member", now: demoNow });
	const asked: (string | undefined)[] = [];
	const flaky: DataSource = {
		...base,
		getRecap: (ask) => {
			asked.push(`${ask?.month ?? ""}|${ask?.ownerId ?? ""}`);
			return ask?.month === "2026-10" && asked.filter((a) => a === "2026-10|morticia").length === 1
				? Promise.reject(new DataSourceError("Down."))
				: base.getRecap(ask);
		},
	};
	const root = mount(<RecapPage source={flaky} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.envelopesHeading })).toBeVisible();
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("morticia");
	await page.getByRole("combobox", { name: W.monthLabel }).selectOptions("2026-10");
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	expect(root.querySelectorAll("select")).toHaveLength(2);
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.envelopesHeading })).toBeVisible();
	expect(asked).toEqual(["|", "|morticia", "2026-10|morticia", "2026-10|morticia"]);
});

// ---------------------------------------------------------------------------------------------------------------
// Who may read what

test("a Member never reads the Admin's private envelope by name, and the Admin never reads hers", async () => {
	const member = await open({}, "member");
	expect(member.root.textContent).not.toMatch(/train set|Model Rail/i);
	unmountAll();
	const admin = await open({}, "admin");
	expect(admin.root.textContent).not.toMatch(/Surprise gifts|Secret admirer|Hush Hush/i);
	expect(admin.root.textContent).toContain("Private");
});

test("the totals are the same for both people", async () => {
	const totals = async (as: Role) => (await createMockDataSource({ as, now: demoNow }).getRecap()).totalCents;
	expect(await totals("member")).toBe(await totals("admin"));
});

// ---------------------------------------------------------------------------------------------------------------
// Reflow, targets and the screen reader

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "desktop 1280px", width: 1280, height: 900 },
] as const;
const TEXT = ["100%", "200%", "300%"] as const;

for (const { label, width, height } of SIZES) {
	for (const text of TEXT) {
		test(`${label} at ${text} text: nothing scrolls sideways`, async () => {
			document.documentElement.style.setProperty("font-size", text, "important");
			const { root } = await open({}, "admin", width);
			await page.viewport(width, height);
			const html = document.documentElement;
			expect(html.scrollWidth, `${label} ${text}`).toBeLessThanOrEqual(html.clientWidth);
			for (const el of root.querySelectorAll<HTMLElement>("*")) {
				if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
				expect(
					el.getBoundingClientRect().right,
					`${label} ${text}: ${el.tagName} ${el.className}`,
				).toBeLessThanOrEqual(html.clientWidth + 1);
			}
		});
	}
}

test("every press target is at least 44px high", async () => {
	const { root } = await open();
	for (const target of root.querySelectorAll<HTMLElement>("button, select, summary, a")) {
		if (!target.checkVisibility()) continue;
		expect(target.getBoundingClientRect().height, target.textContent).toBeGreaterThanOrEqual(44);
	}
});

test("the two pickers come before the figures in the page's order, and have names", async () => {
	const { root } = await open();
	const selects = [...root.querySelectorAll("select")];
	expect(selects).toHaveLength(2);
	for (const select of selects) {
		expect(select.compareDocumentPosition(root.querySelector("section") ?? select)).toBe(
			Node.DOCUMENT_POSITION_FOLLOWING,
		);
		expect(root.querySelector(`label[for="${select.id}"]`)?.textContent ?? "").not.toBe("");
	}
});

test("a screen reader hears 'minus' for spending, and the month's status is a polite status", async () => {
	const { root } = await open();
	const spent = root.querySelector(".rc-figure dd .hb-money--out");
	expect(spent).not.toBeNull();
	expect(spokenText(spent ?? root)).toMatch(/^minus \$/);
	expect(root.querySelector(".rc-status")?.getAttribute("role")).toBe("status");
});

// ---------------------------------------------------------------------------------------------------------------
// The gallery's states say what they are

test("each state on /gallery shows what its caption says", () => {
	const shown = (title: string): HTMLElement => {
		const found = recapStates().find((s) => s.title.startsWith(title));
		if (found === undefined) throw new Error(title);
		return mount(<>{found.node}</>);
	};
	expect(shown("A full recap").textContent).toContain(W.whoHeading);
	unmountAll();
	expect(shown("One person only").querySelector(".rc-showing")?.textContent).toContain("Sample Bee");
	unmountAll();
	expect(shown("A month still going").textContent).toContain(W.currentTitle);
	unmountAll();
	expect(shown("A short history").textContent).toContain("2-month average");
	unmountAll();
	expect(shown("Not enough earlier months").textContent).toContain(W.notEnoughTitle);
	unmountAll();
	expect(shown("A history that began part-way").textContent).toContain(W.partialTitle);
	unmountAll();
	expect(shown("Nothing was spent").textContent).toContain(W.nothingSpentTitle);
	unmountAll();
	expect(shown("No history for the month").textContent).toContain(W.noHistoryTitle);
	unmountAll();
	expect(shown("Loading another month").querySelector("select")).toBeNull();
	unmountAll();
	expect(shown("Couldn't load").textContent).toContain(W.tryAgain);
});

test("the gallery's sample is never the mock household", () => {
	const text = recapStates()
		.map((s) => mount(<>{s.node}</>).textContent)
		.join(" ");
	expect(text).not.toMatch(/Graveside|Gomez|Morticia|Addams|Raven/);
});
