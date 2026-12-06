import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import type { Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { EmergencyPage } from "../../src/pages/help/EmergencyPage.tsx";
import { HelpPage } from "../../src/pages/help/HelpPage.tsx";
import { loadHelp } from "../../src/pages/help/load.ts";
import { SpendPage } from "../../src/pages/spend/SpendPage.tsx";
import { navigate } from "../../src/router.ts";
import { mount } from "./render.tsx";

// The Help and Emergency links line up with the page's left edge: the WORDS start where the page's title starts, although
// each link is a 44px target with side padding of its own (the list is pulled back by that padding, `help.css`). Measured in
// Chromium at the desktop widths and a phone; the CSS text is in `help-css.test.ts`.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

/** The left edge of an element's first words (not of its box: a link has padding). */
function textLeft(el: Element): number {
	const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
	if (node === null) throw new Error("no words");
	const range = document.createRange();
	range.selectNodeContents(node);
	return range.getBoundingClientRect().left;
}
const first = (root: HTMLElement, selector: string): Element => {
	const el = root.querySelector(selector);
	if (el === null) throw new Error(`no ${selector}`);
	return el;
};

const source = () => Promise.resolve(createMockDataSource());
const helpProps = {
	load: () => loadHelp(source),
	loadRole: (): Promise<Role> => source().then((s) => s.session().then((session) => session.role)),
};
const pages = [
	["Partner's page", () => mount(<SpendPage source={createMockDataSource()} />), ".help-links a"],
	[
		"the dashboard",
		() => mount(<DashboardPage source={createMockDataSource({ as: "admin" })} />),
		".help-links a",
	],
	["Help", () => mount(<HelpPage {...helpProps} />), ".help-more a"],
	["Emergency", () => mount(<EmergencyPage {...helpProps} />), ".help-more a"],
] as const;

describe("the first word of the footer links starts at the page's left edge", () => {
	for (const width of [1280, 1440, 390]) {
		for (const [name, show, link] of pages) {
			test(`${name} at ${String(width)}px`, async () => {
				await page.viewport(width, 900);
				const root = show();
				await expect.element(page.getByRole("link", { name: /^(Help|Emergency)$/ }).last()).toBeVisible();
				const title = first(root, "h1").getBoundingClientRect().left;
				const words = textLeft(first(root, link));
				expect(
					Math.abs(words - title),
					`the words start ${String(words - title)}px from the title's edge`,
				).toBeLessThan(0.5);
				// The box is pulled out of the edge by exactly its own side padding (so the words, not the box, are on it).
				const link_ = first(root, link);
				const pad = Number.parseFloat(getComputedStyle(link_).paddingLeft);
				expect(Math.abs(link_.getBoundingClientRect().left - (title - pad))).toBeLessThan(0.5);
			});
		}
	}

	test("it still holds at 200% text (the padding and the pull-back are the same rem value)", async () => {
		await page.viewport(1280, 900);
		document.documentElement.style.setProperty("font-size", "200%", "important");
		const root = mount(<SpendPage source={createMockDataSource()} />);
		await expect.element(page.getByRole("navigation", { name: "Help and emergency" })).toBeVisible();
		const title = first(root, "h1").getBoundingClientRect().left;
		expect(Math.abs(textLeft(first(root, ".help-links a")) - title)).toBeLessThan(0.5);
	});
});

test("in the app at 390px the pulled-out box of the first link stays on the screen", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("navigation", { name: "Help and emergency" })).toBeVisible();
	const box = first(root, ".help-links a").getBoundingClientRect();
	expect(box.left).toBeGreaterThanOrEqual(0);
	// ... and the words line up with the page's title, in the real shell's gutter.
	expect(
		Math.abs(textLeft(first(root, ".help-links a")) - first(root, "h1").getBoundingClientRect().left),
	).toBeLessThan(0.5);
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
});

describe("the links stay 44px targets", () => {
	test("the short word 'Help' is still 44 wide and high, with its word at the left, not centred in the box", async () => {
		await page.viewport(1280, 900);
		const root = mount(<SpendPage source={createMockDataSource()} />);
		await expect.element(page.getByRole("navigation", { name: "Help and emergency" })).toBeVisible();
		for (const a of root.querySelectorAll(".help-links a")) {
			const box = a.getBoundingClientRect();
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(box.width).toBeGreaterThanOrEqual(44);
		}
		const help = first(root, ".help-links a");
		const pad = Number.parseFloat(getComputedStyle(help).paddingLeft);
		expect(pad).toBeGreaterThan(0);
		expect(Math.abs(textLeft(help) - (help.getBoundingClientRect().left + pad))).toBeLessThan(0.5);
	});
});
