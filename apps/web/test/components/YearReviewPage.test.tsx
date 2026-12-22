import { demoNow } from "@home-budget/mocks";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { yearReviewStates } from "../../src/gallery-year-review.tsx";
import { YearReviewPage } from "../../src/pages/year-review/YearReviewPage.tsx";
import { YEAR_REVIEW_WORDS as W } from "../../src/pages/year-review/year-review-words.ts";
import { YearReviewRoute } from "../../src/routes.tsx";
import { mount, spokenText, unmountAll } from "./render.tsx";

// The Year in review page, on the mock household's history: each state of the page and of the seven insights, the year picker, what
// each person may read, and the way it holds up at a phone's width and at large text.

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
	const root = mount(<YearReviewPage source={wrap(source)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.insightsHeading })).toBeVisible();
	return { root, source };
}

const insight = (name: string) => page.getByRole("article", { name });
const TITLES = Object.values(W.insightTitles);

// ---------------------------------------------------------------------------------------------------------------
// States of the page

test("loading, then an error with Try again that reads it again", async () => {
	await page.viewport(402, 874);
	let tries = 0;
	const source = createMockDataSource({ as: "member", now: demoNow });
	const flaky: DataSource = {
		...source,
		getYearReview: (year) => {
			tries += 1;
			return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : source.getYearReview(year);
		},
	};
	mount(<YearReviewPage source={flaky} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Down.")).toBeVisible();
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.insightsHeading })).toBeVisible();
	expect(tries).toBe(2);
});

test("the route says Loading until the data source is ready, and has one h1", async () => {
	await page.viewport(402, 874);
	const root = mount(<YearReviewRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});

test("a full year: the numbers first, then the seven insights, then envelopes, stores and funds, in heading order", async () => {
	const { root } = await open();
	const headings = [...root.querySelectorAll("h1, h2, h3, h4")].map((h) => [h.tagName, h.textContent]);
	const levels = headings.map(([tag]) => Number((tag ?? "H0").slice(1)));
	// A heading is never more than one level below the one before it.
	levels.forEach((level, i) => {
		expect(level - (levels[i - 1] ?? 0), String(headings[i])).toBeLessThanOrEqual(1);
	});
	const h2 = [...root.querySelectorAll("h2")].map((h) => h.textContent);
	expect(h2).toEqual([
		W.headlineHeading,
		W.insightsHeading,
		W.envelopesHeading,
		W.storesHeading,
		W.fundsHeading,
	]);
	const h3 = [...root.querySelectorAll(".yr-cards h3")].map((h) => h.textContent);
	expect(h3).toEqual(TITLES);
	// The year so far, and an average month (fifteen months of history, so no note about a partial year).
	await expect.element(page.getByText("Spent 2026 so far")).toBeVisible();
	await expect.element(page.getByText(W.perMonth)).toBeVisible();
	expect(root.textContent).not.toContain(W.partialTitle);
	expect(root.textContent).not.toContain(W.emptyTitle);
});

test("each insight leads with its sentence and shows its figures under it, every figure through Money", async () => {
	const { root } = await open({}, "admin");
	for (const title of TITLES) {
		await expect.element(insight(title)).toBeVisible();
	}
	for (const card of root.querySelectorAll(".yr-card")) {
		const sentence = card.querySelector(".yr-sentence");
		expect(sentence?.textContent ?? "").not.toBe("");
		const figures = card.querySelector("dl, ul");
		expect(figures, card.querySelector("h3")?.textContent ?? "").not.toBeNull();
		// The sentence comes before the figures in the page's order.
		expect(sentence?.compareDocumentPosition(figures ?? card) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	}
	for (const dd of root.querySelectorAll(".yr-figure dd")) {
		// A figure that is money is drawn by Money: it has its own amount element, never bare text with a dollar sign.
		if (dd.textContent.includes("$")) expect(dd.querySelector(".hb-amount"), dd.textContent).not.toBeNull();
	}
});

test("the hours a week not set: plain words say where an admin sets it, with no link, and both people see it", async () => {
	for (const as of ["member", "admin"] as const) {
		const { root } = await open({ yearReview: "no-hours" }, as);
		const card = insight(W.insightTitles["true-hourly-cost"]);
		await expect.element(card).toBeVisible();
		await expect.element(card.getByText(W.stateWords["needs-setting"])).toBeVisible();
		await expect.element(card.getByText(/Hours worked in a week/)).toBeVisible();
		const el = root.querySelector(".yr-card--needs-setting");
		expect(el?.querySelector("a, button"), as).toBeNull();
		expect(el?.textContent).toContain("Settings");
		expect(el?.textContent).toContain("Household");
		expect(el?.querySelector("dl")).toBeNull();
		unmountAll();
	}
});

test("one month on record: the insights that need more say so in words, and the figures that can be shown are", async () => {
	const { root } = await open({ yearReview: "one-month" });
	await expect.element(page.getByText(W.partialTitle)).toBeVisible();
	const notEnough = root.querySelectorAll(".yr-card--not-enough-history");
	expect(notEnough.length).toBeGreaterThan(0);
	for (const card of notEnough) {
		expect(card.textContent).toContain(W.stateWords["not-enough-history"]);
		expect(card.querySelector("dl")).toBeNull();
	}
	// Less than 28 days: no made-up average month.
	await expect.element(page.getByText(W.perMonthNeeds)).toBeVisible();
});

test("a history that began part-way through says so and says since when", async () => {
	const { root } = await open({ yearReview: "partial" });
	await expect.element(page.getByText(W.partialTitle)).toBeVisible();
	expect(root.querySelector(".hb-banner")?.textContent).toContain("since Sep 1, 2026");
});

test("no history yet: one note, the insights saying what each needs, and no empty tables", async () => {
	const { root } = await open({ yearReview: "empty" });
	await expect.element(page.getByText(W.emptyTitle)).toBeVisible();
	expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([W.insightsHeading]);
	expect(root.querySelectorAll(".yr-card").length).toBe(7);
});

// ---------------------------------------------------------------------------------------------------------------
// The year picker

test("the picker is a native select of the years with history, newest first, and picking one loads it", async () => {
	const { root } = await open();
	const select = page.getByRole("combobox", { name: W.yearLabel });
	await expect.element(select).toBeVisible();
	const options = [...root.querySelectorAll("select option")].map((o) => o.textContent);
	expect(options).toEqual(["2026 (so far)", "2025"]);
	await select.selectOptions("2025");
	await expect.element(page.getByText("Spent 2025")).toBeVisible();
	expect(root.querySelector("select")?.value).toBe("2025");
	await expect.element(page.getByText(W.partialTitle)).toBeVisible();
	await expect.poll(() => root.querySelector(".yr-status")?.textContent).toBe("Showing 2025.");
});

test("a household with a history from this year only has no picker to choose from", async () => {
	const { root } = await open({ yearReview: "partial" });
	expect(root.querySelector("select")).toBeNull();
});

test("a year that fails to load keeps the picker, and Try again asks for the same year", async () => {
	await page.viewport(402, 874);
	const base = createMockDataSource({ as: "member", now: demoNow });
	const asked: (number | undefined)[] = [];
	const flaky: DataSource = {
		...base,
		getYearReview: (year) => {
			asked.push(year);
			return year === 2025 && asked.filter((y) => y === 2025).length === 1
				? Promise.reject(new DataSourceError("Down."))
				: base.getYearReview(year);
		},
	};
	const root = mount(<YearReviewPage source={flaky} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.insightsHeading })).toBeVisible();
	await page.getByRole("combobox", { name: W.yearLabel }).selectOptions("2025");
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	expect(root.querySelector("select")).not.toBeNull();
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.element(page.getByText("Spent 2025")).toBeVisible();
	expect(asked).toEqual([undefined, 2025, 2025]);
});

test("the answer of an older pick never replaces the newer one", async () => {
	await page.viewport(402, 874);
	const base = createMockDataSource({ as: "member", now: demoNow });
	const held: Record<number, () => void> = {};
	const slow: DataSource = {
		...base,
		getYearReview: (year) =>
			year === 2025
				? new Promise((resolve) => {
						held[2025] = () => {
							void base.getYearReview(2025).then(resolve);
						};
					})
				: base.getYearReview(year),
	};
	mount(<YearReviewPage source={slow} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.insightsHeading })).toBeVisible();
	await page.getByRole("combobox", { name: W.yearLabel }).selectOptions("2025");
	await page.getByRole("combobox", { name: W.yearLabel }).selectOptions("2026");
	await expect.element(page.getByText("Spent 2026 so far")).toBeVisible();
	held[2025]?.();
	await new Promise((r) => setTimeout(r, 50));
	await expect.element(page.getByText("Spent 2026 so far")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Who may read what

test("a Member never reads the Admin's private envelope by name, and the Admin never reads hers", async () => {
	const member = await open({}, "member");
	expect(member.root.textContent).not.toMatch(/train set|Model Rail/i);
	expect(member.root.textContent).toContain("Private");
	unmountAll();
	const admin = await open({}, "admin");
	expect(admin.root.textContent).not.toMatch(/Surprise gifts|Secret admirer/i);
});

test("the totals are the same for both people", async () => {
	const totals = async (as: Role) => {
		const view = await createMockDataSource({ as, now: demoNow }).getYearReview();
		return view.totalCents;
	};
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

test("a screen reader hears 'minus' for spending, and the year's status is a polite status", async () => {
	const { root } = await open();
	const spent = root.querySelector(".yr-figure dd .hb-money--out");
	expect(spent).not.toBeNull();
	expect(spokenText(spent ?? root)).toMatch(/^minus \$/);
	expect(root.querySelector(".yr-status")?.getAttribute("role")).toBe("status");
});

// ---------------------------------------------------------------------------------------------------------------
// The gallery's states say what they are

test("each state on /gallery shows what its caption says", () => {
	const shown = (title: string): HTMLElement => {
		const found = yearReviewStates().find((s) => s.title.startsWith(title));
		if (found === undefined) throw new Error(title);
		return mount(<>{found.node}</>);
	};
	const states = (root: HTMLElement): string[] =>
		[...root.querySelectorAll(".yr-card")].map((c) => c.className.replace(/.*yr-card--/, ""));
	expect(states(shown("A full year"))).toEqual(Array(7).fill("figures"));
	unmountAll();
	expect(states(shown("The hours a week not set"))[0]).toBe("needs-setting");
	unmountAll();
	expect(states(shown("One month on record"))).toContain("not-enough-history");
	unmountAll();
	expect(shown("A history that began part-way").textContent).toContain(W.partialTitle);
	unmountAll();
	expect(shown("No history yet").textContent).toContain(W.emptyTitle);
	unmountAll();
	expect(shown("A past year").textContent).toContain("Spent 2025");
	unmountAll();
	expect(shown("Loading another year").querySelector("select")).not.toBeNull();
	unmountAll();
	expect(shown("Couldn't load").textContent).toContain(W.tryAgain);
});

test("the gallery's sample is never the mock household", () => {
	const text = yearReviewStates()
		.map((s) => mount(<>{s.node}</>).textContent)
		.join(" ");
	expect(text).not.toMatch(/Graveside|Gomez|Morticia|Addams|Raven/);
});

// ---------------------------------------------------------------------------------------------------------------
// Why money came out of savings

test("the savings reasons section names each reason, the lines with none and the private ones, and is left out when none came out", async () => {
	const withReasons = (source: DataSource): DataSource => ({
		...source,
		getYearReview: async (year) => {
			const view = await source.getYearReview(year);
			return {
				...view,
				savingsReasons: {
					rows: [{ reason: "Car repair", cents: 50_000, count: 2, sharePercent: 80 }],
					otherCents: 3_000,
					otherCount: 1,
					noReasonCents: 5_000,
					noReasonCount: 1,
					privateCents: 4_000,
					privateCount: 1,
					totalCents: 62_000,
					count: 5,
					sentence: "$620.00 came out of savings 5 times so far in 2026.",
				},
			};
		},
	});
	await open({}, "member", 402, withReasons);
	await expect.element(page.getByRole("heading", { level: 2, name: W.savingsHeading })).toBeVisible();
	for (const text of ["Car repair", W.savingsOther, W.savingsNoReason, W.savingsPrivate])
		await expect.element(page.getByText(text, { exact: true })).toBeVisible();
	await expect.element(page.getByText("2 times", { exact: true })).toBeVisible();
});

test("no savings section when nothing came out of savings", async () => {
	await open({});
	expect(document.body.textContent).not.toContain(W.savingsHeading);
});
