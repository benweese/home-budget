import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { EnvelopeCards, EnvelopeCardsView } from "../../src/pages/spend/EnvelopeCards.tsx";
import { galleryEnvelopes, type GalleryEnvelopes } from "../../src/gallery-envelopes.ts";
import { mount, visibleText } from "./render.tsx";

afterEach(async () => {
	await page.viewport(414, 800);
});

const PHONE = 414;
const DESKTOP = 1280;

/** The shared widget, read from the screen's width, on made-up facts. */
function widget(which: GalleryEnvelopes, startOpen = false): HTMLElement {
	const home = galleryEnvelopes(which);
	return mount(
		<section aria-labelledby="t">
			<EnvelopeCards home={home} titleId="t" {...(startOpen ? { startOpen } : {})} />
		</section>,
	);
}
/** The collapsed state's Open line is on screen as text: "Open $496.10", then its hidden words for a screen reader. */
async function expectOpen(amount: string): Promise<void> {
	await expect
		.poll(() => document.querySelector(".spend-env-open")?.textContent.replace(/\s+/g, " ").trim())
		.toBe(`Open ${amount} held back for this week's envelopes`);
	expect(shown(document.querySelector(".spend-env-open"))).toBe(true);
}
const toggle = () => page.getByRole("button", { name: "Envelopes this week" });
const shown = (el: Element | null): boolean =>
	el !== null && el.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true });

test("phone, collapsed by default: one toggle button, closed, with the Open total as text and no cards", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("week");
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "false");
	await expectOpen("$496.10");
	// The words, not only an arrow: the button's own text names it, and the arrow is decoration.
	expect(root.querySelector("button")?.textContent.trim()).toBe("Envelopes this week");
	expect(root.querySelector("button svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(shown(root.querySelector(".spend-envelopes"))).toBe(false);
	expect(shown(root.querySelector(".spend-more"))).toBe(false);
	// Read once, after the heading: the button is not described by it (a screen reader would hear it twice).
	expect(root.querySelector("button")?.hasAttribute("aria-describedby")).toBe(false);
	expect(root.querySelector(".spend-env-open")?.previousElementSibling?.matches("h2")).toBe(true);
	expect(root.querySelector(".visually-hidden + *, .spend-env-open .visually-hidden")?.textContent).toContain(
		"held back for this week's envelopes",
	);
});

test("phone: pressing the toggle opens the cards, and the total gives way to them; pressing again closes them; focus stays", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("week");
	await toggle().click();
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "true");
	await expect.element(page.getByText("$127.60 left")).toBeVisible();
	await expect.element(page.getByText("More envelopes (1)")).toBeVisible();
	expect(root.querySelector(".spend-env-open")).toBeNull();
	expect(root.querySelector("button")?.hasAttribute("aria-describedby")).toBe(false);
	expect(document.activeElement).toBe(root.querySelector("button"));
	// It controls the cards it opens.
	const controls = root.querySelector("button")?.getAttribute("aria-controls") ?? "";
	expect(root.ownerDocument.getElementById(controls)?.querySelector(".spend-envelopes")).not.toBeNull();
	await toggle().click();
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "false");
	await expectOpen("$496.10");
	expect(shown(root.querySelector(".spend-envelopes"))).toBe(false);
	expect(document.activeElement).toBe(root.querySelector("button"));
});

test("it works from the keyboard: Enter and Space on the focused button", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("week");
	root.querySelector("button")?.focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "true");
	await userEvent.keyboard(" ");
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "false");
});

test("startOpen: Partner's page opens the cards on a phone, with no Open line, and the toggle can still close them", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("week", true);
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "true");
	await expect.element(page.getByText("$127.60 left")).toBeVisible();
	expect(root.querySelector(".spend-env-open")).toBeNull();
	await toggle().click();
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "false");
	await expectOpen("$496.10");
});

test("the toggle's state belongs to one mount: a fresh mount is collapsed again", async () => {
	await page.viewport(PHONE, 800);
	widget("week");
	await toggle().click();
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "true");
	document.body.replaceChildren();
	widget("week");
	await expect.element(toggle()).toHaveAttribute("aria-expanded", "false");
	expect(localStorage.length + sessionStorage.length).toBe(0);
});

test("desktop width: no toggle and no Open line, one plain heading, the cards always shown (nothing is said twice)", async () => {
	await page.viewport(DESKTOP, 900);
	const root = widget("week");
	await expect.element(page.getByRole("heading", { level: 2, name: "Envelopes this week" })).toBeVisible();
	await expect.element(page.getByText("$127.60 left")).toBeVisible();
	expect(root.querySelector("button")).toBeNull();
	expect(root.querySelector("[aria-expanded]")).toBeNull();
	expect(root.querySelector(".spend-env-open")).toBeNull();
	expect(root.textContent).not.toContain("Open $");
	expect(root.querySelectorAll("h2").length).toBe(1);
	expect(root.textContent.split("Groceries").length - 1).toBe(1);
	// startOpen changes nothing here.
	root.remove();
	const again = widget("week", true);
	expect(again.querySelector("button")).toBeNull();
	await expect.element(page.getByText("$127.60 left").first()).toBeVisible();
});

test("one heading at every width, named Envelopes this week, and the section is named by it", async () => {
	for (const width of [PHONE, DESKTOP]) {
		await page.viewport(width, 900);
		const root = widget("week");
		expect([...root.querySelectorAll("h1, h2, h3")].map((h) => h.textContent.trim())).toEqual([
			"Envelopes this week",
		]);
		await expect.element(page.getByRole("region", { name: "Envelopes this week" })).toBeVisible();
		root.remove();
	}
});

test("a screen that is made wider drops the toggle at once, and narrower brings it back", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("week");
	expect(root.querySelector("button")).not.toBeNull();
	await page.viewport(DESKTOP, 900);
	await expect.poll(() => root.querySelector("button")).toBeNull();
	await expect.element(page.getByText("$127.60 left")).toBeVisible();
	await page.viewport(PHONE, 800);
	await expect.poll(() => root.querySelector("button")).not.toBeNull();
});

test("the boundary is 60rem: just under it has the toggle, from it has none", async () => {
	await page.viewport(959, 800);
	const under = widget("week");
	expect(under.querySelector("button")).not.toBeNull();
	under.remove();
	await page.viewport(960, 800);
	const from = widget("week");
	expect(from.querySelector("button")).toBeNull();
});

test("the toggle is a 44px target on the whole heading row", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("week");
	const button = root.querySelector("button");
	expect(button?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(button?.getBoundingClientRect().width ?? 0).toBeGreaterThan(200);
});

test("at the largest text size (310%) the heading's words wrap inside the button and nothing pokes out, collapsed or open", async () => {
	await page.viewport(390, 844);
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		const root = widget("week");
		const pokesOut = () => {
			const edge = root.getBoundingClientRect().right + 1;
			return [...root.querySelectorAll("*")]
				.filter((el) => shown(el) && el.getBoundingClientRect().right > edge)
				.map((el) => el.className);
		};
		expect(pokesOut()).toEqual([]);
		const button = root.querySelector("button");
		expect(button?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		await toggle().click();
		expect(pokesOut()).toEqual([]);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("over-spent: the red amount and alert icon show when open, and the Open total holds nothing for it", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("over");
	await expectOpen("$395.00");
	await toggle().click();
	await expect.element(page.getByText(/\$55\.00 left/)).toBeVisible();
	const card = root.querySelector(".spend-envelope--over");
	expect(card && visibleText(card)).toContain("−$55.00 left");
	expect(root.querySelector(".spend-envelope--over svg")?.getAttribute("aria-hidden")).toBe("true");
});

test("closed for the week: the cards say Closed this week in words with a padlock, say what was spent, and the Open total leaves them out (phone and wide)", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("closed");
	await expectOpen("$377.60");
	await toggle().click();
	const cards = [...root.querySelectorAll(".spend-envelope--closed")];
	expect(cards).toHaveLength(2);
	for (const card of cards) {
		expect(visibleText(card)).toContain("Closed this week");
		// The words are the signal; the padlock beside them is decoration.
		expect(card.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
		// No "left": a closed envelope promises nothing.
		expect(visibleText(card)).not.toContain("left");
	}
	// Shopping spent nothing, so it says nothing is held back; Eating out says what was spent.
	expect(visibleText(cards[0] ?? document.body)).toContain("Nothing is held back");
	expect(visibleText(cards[1] ?? document.body)).toContain("$26.50 spent");
	// Wide: the same cards, no toggle.
	await page.viewport(DESKTOP, 800);
	await expect.poll(() => document.querySelector(".spend-env-toggle")).toBeNull();
	expect(root.querySelectorAll(".spend-envelope--closed")).toHaveLength(2);
});

test("closed and over: still red with a minus and the alert icon, and it says it is closed", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("closed-over", true);
	const card = root.querySelector(".spend-envelope--over");
	expect(card?.classList.contains("spend-envelope--closed")).toBe(false);
	expect(card && visibleText(card)).toContain("−$55.00 left");
	expect(card && visibleText(card)).toContain("closed this week");
	expect(card?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
});

test("no amount set: the card says Not set up and who to ask, and adds nothing to the Open total", async () => {
	await page.viewport(PHONE, 800);
	widget("no-amount");
	await expectOpen("$197.60");
	await toggle().click();
	await expect.element(page.getByText("Not set up")).toBeVisible();
	await expect.element(page.getByText("Ask Sample 1 to set the weekly amount")).toBeVisible();
});

test("numbers that may be out of date: As of shows with the heading even when collapsed, and the open cards are dimmed", async () => {
	await page.viewport(PHONE, 800);
	const root = widget("stale");
	await expect.element(page.getByText("As of Tue, Dec 1").first()).toBeVisible();
	expect(root.querySelector(".spend-envelope--dimmed")).not.toBeNull();
	expect(shown(root.querySelector(".spend-envelope--dimmed"))).toBe(false);
	await toggle().click();
	expect(root.querySelectorAll(".spend-envelope--dimmed").length).toBe(4);
	expect(shown(root.querySelector(".spend-envelope--dimmed"))).toBe(true);
});

test("numbers that may be out of date: the collapsed Open line is dimmed like the cards; fresh numbers are not", async () => {
	await page.viewport(PHONE, 800);
	const stale = widget("stale");
	const staleAmount = stale.querySelector(".spend-env-open strong");
	expect(stale.querySelector(".spend-env-open")?.classList.contains("spend-env-open--dimmed")).toBe(true);
	const muted = getComputedStyle(stale).getPropertyValue("--hb-color-text-muted");
	expect(muted).not.toBe("");
	const fresh = widget("week");
	expect(fresh.querySelector(".spend-env-open")?.classList.contains("spend-env-open--dimmed")).toBe(false);
	// The dimmed amount is a different colour from the fresh one.
	expect(getComputedStyle(staleAmount ?? stale).color).not.toBe(
		getComputedStyle(fresh.querySelector(".spend-env-open strong") ?? fresh).color,
	);
});

test("a private envelope: its owner sees its name, the other person sees Private, and both get the same total", async () => {
	await page.viewport(PHONE, 800);
	const owner = widget("private-owner", true);
	expect(owner.textContent).toContain("Sample surprise");
	// The owner's card carries the name and a Private tag; the other person's is named Private and has no tag.
	expect(owner.querySelectorAll(".spend-tag").length).toBe(1);
	owner.remove();
	const other = widget("private-other", true);
	expect(other.textContent).not.toContain("Sample surprise");
	expect(other.textContent).toContain("Private");
	expect(other.querySelectorAll(".spend-tag").length).toBe(0);
	other.remove();
	for (const which of ["private-owner", "private-other"] as const) {
		const collapsed = widget(which);
		await expectOpen("$796.10");
		collapsed.remove();
	}
});

test("the total shown is core's, to the cent, for every state", () => {
	const states: readonly GalleryEnvelopes[] = [
		"week",
		"over",
		"closed",
		"closed-over",
		"no-amount",
		"private-owner",
		"private-other",
		"stale",
	];
	const expected = ["$496.10", "$395.00", "$377.60", "$395.00", "$197.60", "$796.10", "$796.10", "$496.10"];
	expect(states.map((s) => galleryEnvelopes(s).envelopes.openText)).toEqual(expected);
});

test("no envelopes at all: the same note at every width, no toggle and no Open total", async () => {
	for (const width of [PHONE, DESKTOP]) {
		await page.viewport(width, 900);
		const root = widget("empty");
		await expect
			.element(page.getByText("No envelopes are set up yet. Ask Sample 1 to add them."))
			.toBeVisible();
		expect(root.querySelector("button")).toBeNull();
		expect(root.textContent).not.toContain("Open $");
		root.remove();
	}
});

test("the pure view takes the width as a prop (the gallery shows both layouts at any screen width)", async () => {
	await page.viewport(DESKTOP, 900);
	const home = galleryEnvelopes("week");
	const phone = mount(<EnvelopeCardsView home={home} titleId="p" narrow />);
	expect(phone.querySelector("button[aria-expanded='false']")).not.toBeNull();
	const wide = mount(<EnvelopeCardsView home={home} titleId="w" narrow={false} />);
	expect(wide.querySelector("button")).toBeNull();
});

test("each card's name is a link to the envelope's charges, on the weekly cards and the custom ones", async () => {
	await page.viewport(DESKTOP, 800);
	const root = widget("week");
	const links = [...root.querySelectorAll<HTMLAnchorElement>("a.spend-envelope-link")];
	expect(links.map((a) => a.textContent)).toEqual(
		links.map((a) => `${a.textContent.split(",")[0] ?? ""}, see the charges`),
	);
	expect(links.map((a) => a.getAttribute("href")?.startsWith("/envelopes/"))).toEqual(links.map(() => true));
	expect(links.length).toBe(root.querySelectorAll(".spend-envelope").length);
	// The card is the target: the link's box is 44px and its overlay covers the card.
	for (const a of links) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	const card = root.querySelector(".spend-envelope");
	const over = getComputedStyle(card?.querySelector("a") ?? document.body, "::after");
	expect(over.position).toBe("absolute");
});
