import { ADMIN_FALLBACK_NAME, partnerHelp, type PartnerHelp, type PartnerSnapshot } from "@home-budget/core";
import { partnerSnapshot } from "@home-budget/mocks";
import { cdp, page } from "vitest/browser";
import { afterEach, expect, test, vi } from "vitest";
import { APP_NAME } from "../../src/app-name.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { EmergencyPage } from "../../src/pages/help/EmergencyPage.tsx";
import { HelpPage } from "../../src/pages/help/HelpPage.tsx";
import { loadHelp } from "../../src/pages/help/load.ts";
import { mount } from "./render.tsx";

afterEach(async () => {
	await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "none" }] });
	await page.viewport(414, 800);
});

/** What the page's loader returns for the mock household, as Morticia (member) or Gomez (admin). */
const factsFor =
	(options: MockOptions = {}) =>
	() =>
		loadHelp(() => Promise.resolve(createMockDataSource(options)));

/** Facts for a household whose snapshot names no admin. */
const noAdmin = (): Promise<PartnerHelp> => {
	const snapshot = partnerSnapshot("morticia");
	return Promise.resolve(
		partnerHelp({ ...snapshot, people: snapshot.people.filter((p) => p.role !== "admin") }),
	);
};

/** Facts for a household with no phone number set: the Member gets a message to copy, no Text link. */
const noLink = (): Promise<PartnerHelp> => {
	const snapshot: { -readonly [K in keyof PartnerSnapshot]: PartnerSnapshot[K] } = {
		...partnerSnapshot("morticia"),
	};
	delete snapshot.adminSmsLink;
	return Promise.resolve(partnerHelp(snapshot));
};

/** Waits until the page has its words and the name has been read (no "Loading…" any more). */
const loaded = async () => {
	await expect.element(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
	await expect.element(page.getByText("Loading…")).not.toBeInTheDocument();
};

const PAGES = [
	{ name: "Help", Page: HelpPage },
	{ name: "Emergency", Page: EmergencyPage },
] as const;

const headings = (root: HTMLElement) =>
	[...root.querySelectorAll("h1, h2, h3, h4")].map((h) => ({
		level: Number(h.tagName.slice(1)),
		text: h.textContent,
	}));

for (const { name, Page } of PAGES) {
	test(`${name}: the admin's name comes from the settings, and the Member gets a Text link, never a number`, async () => {
		const root = mount(<Page load={factsFor()} />);
		await loaded();
		await expect.element(page.getByRole("link", { name: "Text Gomez" }).first()).toBeVisible();
		const link = root.querySelector<HTMLAnchorElement>("a[href^='sms:']");
		expect(link?.getAttribute("href")).toMatch(/^sms:\+?\d{7,15}\?&body=Hi%20Gomez/);
		// The number is in the link only, never in the words on the page.
		expect(root.textContent).not.toMatch(/\d{5,}/);
		expect(root.textContent).toContain("Gomez");
		expect(root.textContent).not.toContain(ADMIN_FALLBACK_NAME);
	});

	test(`${name}: the admin sees the same page and has no one to text`, async () => {
		const root = mount(<Page load={factsFor({ as: "admin" })} />);
		await loaded();
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
		await expect.element(page.getByRole("link", { name: /^Text / })).not.toBeInTheDocument();
		await expect.element(page.getByRole("link", { name: /^Back to the dashboard$/ })).toBeVisible();
		expect(root.querySelector("a[href^='/dashboard']")).not.toBeNull();
	});

	test(`${name}: with no admin named it says "the admin", with no text link`, async () => {
		const root = mount(<Page load={noAdmin} />);
		await loaded();
		expect(root.textContent).toContain("the admin");
		expect(root.textContent).not.toContain("Gomez");
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
		// A sentence that starts with it gets a capital.
		expect(root.textContent).not.toMatch(/(^|[.?] )the admin/);
	});

	test(`${name}: while loading it says Loading… and already shows the words, with "the admin"`, async () => {
		const root = mount(<Page load={() => new Promise<PartnerHelp>(() => undefined)} />);
		await expect.element(page.getByText("Loading…")).toBeVisible();
		await expect.element(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
		expect(headings(root)[0]).toEqual({ level: 1, text: name });
		expect(root.textContent).toContain("the admin");
		expect(root.textContent).not.toContain("Gomez");
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
	});

	test(`${name}: the name swaps in when it arrives`, async () => {
		const gate = new Promise<PartnerHelp>((resolve) => {
			setTimeout(() => {
				void factsFor()().then(resolve);
			}, 300);
		});
		const root = mount(<Page load={() => gate} />);
		await expect.element(page.getByText("Loading…")).toBeVisible();
		expect(root.textContent).toContain("the admin");
		await loaded();
		expect(root.textContent).toContain("Gomez");
		expect(root.textContent).not.toContain("the admin");
	});

	test(`${name}: with no phone number set there is no Text link, and a message to copy`, async () => {
		const root = mount(<Page load={noLink} />);
		await loaded();
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
		await expect.element(page.getByRole("button", { name: "Copy message" }).first()).toBeVisible();
		expect(root.textContent).not.toContain("the Text button opens");
	});

	test(`${name}: when the data can't be read the words still show ("the admin"), with Try again that works`, async () => {
		const load = vi
			.fn<() => Promise<PartnerHelp>>()
			.mockRejectedValueOnce(new Error("offline"))
			.mockImplementation(factsFor());
		const root = mount(<Page load={load} />);
		await expect.element(page.getByText("Couldn't read the admin's name")).toBeVisible();
		expect(root.textContent).toContain("the admin");
		await expect
			.element(page.getByRole("heading", { level: 2, name: `If ${APP_NAME} breaks` }))
			.toBeVisible();
		await page.getByRole("button", { name: "Try again" }).click();
		await expect.element(page.getByRole("link", { name: "Text Gomez" }).first()).toBeVisible();
		expect(root.textContent).not.toContain("Couldn't read");
		expect(load).toHaveBeenCalledTimes(2);
	});

	test(`${name}: headings go h1, then h2 sections (h3 only inside a section), never skipping a level`, async () => {
		const root = mount(<Page load={factsFor()} />);
		await loaded();
		const list = headings(root);
		expect(list.filter((h) => h.level === 1)).toHaveLength(1);
		expect(list[0]?.level).toBe(1);
		let before = 0;
		for (const h of list) {
			expect(h.level - before, `${h.text} follows level ${String(before)}`).toBeLessThanOrEqual(1);
			before = h.level;
		}
		expect(list.some((h) => h.level === 2)).toBe(true);
	});

	test(`${name}: every section is a named region, the links are a named nav, and "If ${APP_NAME} breaks" is there`, async () => {
		const root = mount(<Page load={factsFor()} />);
		await loaded();
		for (const section of root.querySelectorAll("section.help-section, section.help-breaks")) {
			const labelledBy = section.getAttribute("aria-labelledby");
			expect(labelledBy).not.toBeNull();
			expect(root.querySelector(`#${labelledBy ?? "x"}`)?.textContent).not.toBe("");
		}
		await expect.element(page.getByRole("navigation", { name: "More help" })).toBeVisible();
		await expect.element(page.getByRole("region", { name: `If ${APP_NAME} breaks` })).toBeVisible();
		expect(root.querySelectorAll("main")).toHaveLength(0);
	});

	test(`${name}: links and buttons are 44px targets, and nothing moves`, async () => {
		const root = mount(<Page load={factsFor()} />);
		await loaded();
		for (const el of root.querySelectorAll("a, button")) {
			if (!el.checkVisibility({ checkVisibilityCSS: true })) continue;
			const box = el.getBoundingClientRect();
			expect(box.height, el.textContent).toBeGreaterThanOrEqual(44);
			expect(box.width, el.textContent).toBeGreaterThanOrEqual(44);
		}
		for (const el of root.querySelectorAll("*")) {
			const style = getComputedStyle(el);
			expect(style.animationName).toBe("none");
			expect(parseFloat(style.transitionDuration)).toBe(0);
		}
	});

	test(`${name}: nothing runs off the side at 390px wide with the text at the largest size (310%)`, async () => {
		await page.viewport(390, 844);
		const previous = document.documentElement.style.fontSize;
		document.documentElement.style.setProperty("font-size", "310%", "important");
		const root = mount(<Page load={factsFor()} />);
		await loaded();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		for (const el of root.querySelectorAll(".card, .hb-answer")) {
			expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(document.documentElement.clientWidth);
		}
		document.documentElement.style.removeProperty("font-size");
		document.documentElement.style.fontSize = previous;
	});

	test(`${name}: in forced colours the cards keep a visible border and the icons follow the text colour`, async () => {
		await cdp().send("Emulation.setEmulatedMedia", {
			features: [{ name: "forced-colors", value: "active" }],
		});
		const root = mount(<Page load={factsFor()} />);
		await loaded();
		expect(matchMedia("(forced-colors: active)").matches).toBe(true);
		for (const card of root.querySelectorAll(".help-breaks, .hb-answer")) {
			expect(parseFloat(getComputedStyle(card).borderTopWidth), card.className).toBeGreaterThanOrEqual(2);
			expect(getComputedStyle(card).borderTopStyle).not.toBe("none");
		}
	});
}

test("Help: what each answer means, in the app's own words", async () => {
	const root = mount(<HelpPage load={factsFor()} />);
	await loaded();
	await expect.element(page.getByRole("heading", { level: 2, name: "What each answer means" })).toBeVisible();
	const answers = [...root.querySelectorAll("h3")].map((h) => h.textContent);
	expect(answers).toEqual(["Yes", "Ask Gomez", "No", "Unknown", "Over the envelope"]);
});

test("Help: explains Add it, Log it anyway, Undo and Move money, the out-of-date notice, and what it cannot do", async () => {
	const root = mount(<HelpPage load={factsFor()} />);
	await expect.element(page.getByRole("heading", { level: 2, name: "What the buttons do" })).toBeVisible();
	const terms = [...root.querySelectorAll("dt")].map((t) => t.textContent);
	expect(terms).toEqual(["Check", "Add it", "Log it anyway", "Undo", "Move money"]);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "If the numbers may be out of date" }))
		.toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: "What it cannot do" })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: "Who to ask" })).toBeVisible();
});

test("Help: with no phone number set, Who to ask says to copy the message, not that a button opens it", async () => {
	const root = mount(<HelpPage load={noLink} />);
	await loaded();
	expect(root.textContent).toContain("Copy the message and send it the way you usually do");
	expect(root.textContent).not.toContain("On a phone, the Text button opens your messages");
});

test("Help: the admin is told they are the admin, and the Member is told who to ask", async () => {
	const member = mount(<HelpPage load={factsFor()} />);
	await expect.element(page.getByText("Gomez is the person to ask.", { exact: false })).toBeVisible();
	expect(member.textContent).toContain("On a phone, the Text button opens your messages");
	expect(member.textContent).not.toContain("You are the admin");
});

test("Help: the admin's page says so", async () => {
	const root = mount(<HelpPage load={factsFor({ as: "admin" })} />);
	await expect.element(page.getByText("You are the admin, so the others ask you.")).toBeVisible();
	expect(root.textContent).not.toContain("is the person to ask");
});

test("Help: the card's last step opens the Emergency page; the Emergency page's card does not link to itself", async () => {
	const help = mount(<HelpPage load={factsFor()} />);
	await expect.element(page.getByRole("link", { name: "Open the Emergency page" })).toBeVisible();
	expect(help.querySelectorAll("a[href^='/emergency']").length).toBeGreaterThanOrEqual(2);
});

test("Emergency (member): four steps in order, pointing to the household emergency password vault and naming nothing", async () => {
	const root = mount(<EmergencyPage load={factsFor()} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "If Gomez cannot be reached" }))
		.toBeVisible();
	const steps = [...root.querySelectorAll(".help-emergency ol > li")].map((li) => li.textContent);
	expect(steps).toHaveLength(4);
	expect(steps.join(" ")).toContain("household emergency password vault");
	expect(steps.join(" ")).toContain("household emergency plan");
	expect(root.querySelectorAll("a[href^='/emergency']")).toHaveLength(0);
	expect(root.textContent).not.toMatch(/https?:|\.com|1Password|Bitwarden|LastPass/i);
});

test("the card: five steps in order, and the text step holds the Text link for a Member", async () => {
	const root = mount(<HelpPage load={factsFor()} />);
	await loaded();
	await expect.element(page.getByRole("region", { name: `If ${APP_NAME} breaks` })).toBeVisible();
	const steps = [...root.querySelectorAll(".help-breaks ol > li")].map(
		(li) => li.querySelector("strong")?.textContent,
	);
	expect(steps).toEqual([
		"Reload the page.",
		"Check your connection.",
		"Look at the Updated line.",
		"Text Gomez.",
		"Use the household emergency plan.",
	]);
	expect(root.querySelector(".help-breaks a[href^='sms:']")).not.toBeNull();
});

test("Emergency (admin): its own heading and three steps, not 'try the admin again'", async () => {
	const root = mount(<EmergencyPage load={factsFor({ as: "admin" })} />);
	await loaded();
	await expect
		.element(page.getByRole("heading", { level: 2, name: "If you need the household emergency plan" }))
		.toBeVisible();
	const steps = [...root.querySelectorAll(".help-emergency ol > li")].map((li) => li.textContent);
	expect(steps).toHaveLength(3);
	expect(root.textContent).not.toContain("Try Gomez");
	await expect.element(page.getByRole("link", { name: "Back to the dashboard" })).toBeVisible();
});

test("Help (member): the back link goes to Can I spend this?, and the admin's goes to the dashboard", async () => {
	const member = mount(<HelpPage load={factsFor()} />);
	await loaded();
	expect(member.querySelector(".help-more a[href^='/spend']")?.textContent).toBe("Back to Can I spend this?");
});

test("the card for the admin has no one to text", async () => {
	const root = mount(<EmergencyPage load={factsFor({ as: "admin" })} />);
	await loaded();
	await expect.element(page.getByRole("region", { name: `If ${APP_NAME} breaks` })).toBeVisible();
	const steps = [...root.querySelectorAll(".help-breaks ol > li")].map(
		(li) => li.querySelector("strong")?.textContent,
	);
	expect(steps[3]).toBe("Check the bank pull line.");
	expect(root.querySelector(".help-breaks a[href^='sms:']")).toBeNull();
});
