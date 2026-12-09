import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { APP_NAME } from "../../src/app-name.ts";
import { SiteHeader } from "../../src/components/SiteHeader.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// At the largest text sizes on the smallest phone (320px at 300% and 310%) a word or a figure may move to the next line,
// but never break in the middle (Budget Bob's name, the Ledger's Checking today figure). Real layout in Chromium.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

const SIZES = ["200%", "300%", "310%"] as const;

/** The words of `el` that the browser drew on more than one line (a word broken in the middle gives one box per line). */
function brokenWords(el: Element): string[] {
	const broken: string[] = [];
	const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const text = node.textContent ?? "";
		for (const match of text.matchAll(/\S+/g)) {
			const range = document.createRange();
			range.setStart(node, match.index);
			range.setEnd(node, match.index + match[0].length);
			const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
			if (tops.size > 1) broken.push(match[0]);
		}
	}
	return broken;
}

test.each(SIZES)(
	"at 320px and %s text the app's name has every word whole (it drops under the mark if it must), never broken mid-word",
	async (size) => {
		await page.viewport(320, 800);
		document.documentElement.style.setProperty("font-size", size, "important");
		const root = mount(
			<SiteHeader links={[]} accountLinks={[]} known={false} person={undefined} failed={false} demo />,
		);
		const name = root.querySelector(".app-name");
		if (name === null) throw new Error("no app name");
		expect(name.textContent).toBe(APP_NAME);
		expect(brokenWords(name)).toEqual([]);
		const clientWidth = document.documentElement.clientWidth;
		expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(clientWidth + 0.5);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
	},
);

test.each([
	[320, "100%"],
	[320, "200%"],
	[390, "200%"],
	[402, "100%"],
	[800, "100%"],
	[1280, "100%"],
] as const)(
	"at %ipx and %s text the name sits beside the mark, wrapping between its words if it must",
	async (width, size) => {
		await page.viewport(width, 800);
		document.documentElement.style.setProperty("font-size", size, "important");
		const root = mount(
			<SiteHeader links={[]} accountLinks={[]} known={false} person={undefined} failed={false} demo />,
		);
		const mark = root.querySelector(".site-brand-mark")?.getBoundingClientRect();
		const name = root.querySelector(".app-name")?.getBoundingClientRect();
		if (mark === undefined || name === undefined) throw new Error("no brand");
		expect(name.left).toBeGreaterThanOrEqual(mark.right - 0.5);
		expect(name.top).toBeLessThan(mark.bottom);
		// From 40rem the brand is a grid track that sizes to its content: the name keeps its one line there.
		if (width >= 800) expect(name.height).toBeLessThan(40);
	},
);

test.each([
	[320, "200%"],
	[320, "300%"],
	[320, "310%"],
	[390, "200%"],
	[390, "300%"],
] as const)("at %ipx and %s text the Ledger's Checking today figure stays whole", async (width, size) => {
	{
		await page.viewport(width, 844);
		document.documentElement.style.setProperty("font-size", size, "important");
		const root = mount(<LedgerPage source={createMockDataSource({ as: "admin" })} />);
		root.style.paddingInline = "var(--hb-gutter)";
		await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
		const amount = root.querySelector(".ledger-checking-amount");
		const card = root.querySelector(".ledger-checking");
		if (amount === null || card === null) throw new Error("no checking card");
		const label = `${String(width)}px ${size}`;
		const visible = [...amount.childNodes].filter(
			(n) => !(n instanceof Element && n.classList.contains("visually-hidden")),
		);
		const range = document.createRange();
		range.setStartBefore(visible[0] ?? amount);
		range.setEndAfter(visible.at(-1) ?? amount);
		const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
		expect(tops.size, `${label}: the figure is on one line`).toBe(1);
		// Inside the card's content box (not into its padding or outline).
		const style = getComputedStyle(card);
		const edge =
			card.getBoundingClientRect().right -
			Number.parseFloat(style.paddingRight) -
			Number.parseFloat(style.borderRightWidth);
		for (const r of range.getClientRects()) expect(r.right, label).toBeLessThanOrEqual(edge + 0.5);
		// (The page's own sideways scroll at this size is the Lowest day ahead line's, checked with that line.)
	}
});

test("at 402px and normal text the figure keeps its full size", async () => {
	await page.viewport(402, 874);
	const root = mount(<LedgerPage source={createMockDataSource({ as: "admin" })} />);
	root.style.paddingInline = "var(--hb-gutter)";
	await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
	const amount = root.querySelector(".ledger-checking-amount");
	if (amount === null) throw new Error("no figure");
	expect(getComputedStyle(amount).fontSize).toBe("40px");
});

test.each([
	[320, "300%"],
	[320, "310%"],
	[390, "300%"],
])(
	"at %ipx and %s text a long negative figure (eleven characters, in the card's own markup) stays on one line",
	async (width, size) => {
		await page.viewport(width, 844);
		document.documentElement.style.setProperty("font-size", size, "important");
		const root = mount(
			<div style={{ paddingInline: "var(--hb-gutter)" }}>
				<div class="card ledger-checking">
					<p class="ledger-checking-amount">{"\u2212$12,089.90"}</p>
				</div>
			</div>,
		);
		const amount = root.querySelector(".ledger-checking-amount");
		const card = root.querySelector(".ledger-checking");
		if (amount === null || card === null) throw new Error("no figure");
		const range = document.createRange();
		range.selectNodeContents(amount);
		expect(new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size).toBe(1);
		const style = getComputedStyle(card);
		const edge =
			card.getBoundingClientRect().right -
			Number.parseFloat(style.paddingRight) -
			Number.parseFloat(style.borderRightWidth);
		for (const r of range.getClientRects()) expect(r.right).toBeLessThanOrEqual(edge + 0.5);
	},
);
