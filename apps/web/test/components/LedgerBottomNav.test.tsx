import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { galleryLedger, galleryLedgerUi } from "../../src/gallery-ledger.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { LedgerReady, type LedgerActions } from "../../src/pages/ledger/LedgerView.tsx";
import { mount } from "./render.tsx";

// The arrows under the Lynx Ledger's days: where they sit and how they fit at the sizes the household uses (402px is the
// iPhone 16 Pro, 320px the narrowest phone), at 200% and 300% text, and what they say at an end of the ledger. What they
// DO (move a day, focus on the heading) is in `LedgerPage.test.tsx`. Real Chromium, real layout.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

/** The app's own side gutters (the shell sets them; the bare mount has none), so a phone's bar is as wide as it is for real. */
const gutters = (root: HTMLElement): HTMLElement => {
	if (window.innerWidth < 960) root.style.paddingInline = "min(1rem, 4vw)";
	return root;
};

async function open(): Promise<HTMLElement> {
	const root = gutters(mount(<LedgerPage source={createMockDataSource({ as: "admin" })} />));
	await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
	return root;
}

const END_REASON = "The ledger ends Sat Dec 5, 2 days after today.";

/** The page's view with the ledger's last day on show: the "later" buttons can't go on and say why. */
function mountAtEnd(): HTMLElement {
	const { view, form, adminName } = galleryLedger("default");
	const atEnd = {
		...view,
		nav: {
			...view.nav,
			dayAfter: { label: "Day after", available: false, reason: END_REASON },
			nextWeek: { label: "Next week", available: false, reason: END_REASON },
		},
	};
	const none = (): void => undefined;
	const actions = {
		go: none,
		jumpDanger: none,
		pick: none,
		typePick: none,
		toggleAdd: none,
		openAdd: none,
		closeAdd: none,
	} as unknown as LedgerActions;
	return gutters(
		mount(
			<LedgerReady view={atEnd} form={form} adminName={adminName} ui={galleryLedgerUi()} actions={actions} />,
		),
	);
}

const bar = (root: HTMLElement): HTMLElement => {
	const el = root.querySelector<HTMLElement>(".ledger-nav-bottom");
	if (el === null) throw new Error("no bottom bar");
	return el;
};
/** The bar's buttons that are drawn (a phone draws the day pair, a wide screen the week pair). */
const buttons = (root: HTMLElement): HTMLElement[] =>
	[...bar(root).querySelectorAll<HTMLElement>("button")].filter((b) => b.getClientRects().length > 0);
const boxes = (root: HTMLElement): DOMRect[] => buttons(root).map((b) => b.getBoundingClientRect());

/** Every drawn button is on screen, 44px tall, and the page does not scroll sideways because of the bar. */
function fits(width: number, root: HTMLElement, pageScroll = true): void {
	const all = boxes(root);
	expect(all).toHaveLength(2);
	for (const r of all) {
		expect(r.left).toBeGreaterThanOrEqual(-0.5);
		expect(r.right).toBeLessThanOrEqual(width + 0.5);
		expect(r.height).toBeGreaterThanOrEqual(44);
	}
	for (const b of buttons(root)) expect(b.scrollWidth).toBeLessThanOrEqual(b.clientWidth + 0.5);
	if (pageScroll) {
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	}
}

describe("the arrows under the days", () => {
	test("come after the days, so Tab reaches them after the day's lines, and the pair is the day pair on a phone", async () => {
		const root = await open();
		const days = root.querySelector(".ledger-days");
		expect((days?.compareDocumentPosition(bar(root)) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(buttons(root).map((b) => b.textContent.trim())).toEqual(["Earlier day", "Later day"]);
	});

	test("are the week pair on a wide screen", async () => {
		await page.viewport(1280, 900);
		const root = await open();
		expect(buttons(root).map((b) => b.textContent.trim())).toEqual(["Earlier week", "Later week"]);
		fits(1280, root);
	});

	// 402 is the household's phone, 320 the narrowest, 375 and 430 the other iPhones.
	test.each([320, 375, 402, 430])(
		"at %ipx: both arrows are on screen, side by side, whole words",
		async (width) => {
			await page.viewport(width, 900);
			const root = await open();
			fits(width, root);
			const [first, second] = boxes(root);
			expect(first && second && Math.abs(first.top - second.top) < 1).toBe(true);
			expect((first?.right ?? 0) <= (second?.left ?? 0) + 0.5).toBe(true);
		},
	);

	test.each([402, 1280])(
		"at %ipx and 200% text: nothing is cut off and nothing scrolls sideways",
		async (width) => {
			await page.viewport(width, 900);
			document.documentElement.style.setProperty("font-size", "200%", "important");
			const root = await open();
			fits(width, root);
		},
	);

	// A column too narrow for the words stacks the two buttons (a button's words are never broken to fit).
	test.each([
		[320, "200%"],
		[320, "300%"],
		[402, "300%"],
	])(
		"at %ipx and %s text: the arrows stack, one full-width button each, with their words whole",
		async (width, size) => {
			await page.viewport(width, 900);
			document.documentElement.style.setProperty("font-size", size, "important");
			const root = await open();
			// (The page's own "Lowest day ahead" line is wider than 320px at 300%: not this bar's, so only the bar is held here.)
			fits(width, root, false);
			const [first, second] = boxes(root);
			expect(first && second && second.top >= first.bottom - 0.5).toBe(true);
			expect(Math.abs((first?.width ?? 0) - (second?.width ?? 1))).toBeLessThan(1);
		},
	);

	test.each([320, 402])(
		"at %ipx at the end of the ledger: the arrow that can't go on says why in words anyone can read",
		async (width) => {
			await page.viewport(width, 900);
			const root = mountAtEnd();
			fits(width, root);
			// The pair that is not drawn (the week pair on a phone) has its reason too, so look at the drawn one.
			const drawn = [...bar(root).querySelectorAll(".hb-button-reason")].filter(
				(e) => e.getClientRects().length > 0,
			);
			expect(drawn.map((e) => e.textContent)).toEqual([END_REASON]);
			const r = drawn[0]?.getBoundingClientRect();
			expect(r?.left).toBeGreaterThanOrEqual(-0.5);
			expect(r?.right).toBeLessThanOrEqual(width + 0.5);
		},
	);
});
