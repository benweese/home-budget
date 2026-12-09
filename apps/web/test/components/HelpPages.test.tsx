import { ADMIN_FALLBACK_NAME, partnerHelp, type PartnerHelp, type PartnerSnapshot } from "@home-budget/core";
import { partnerSnapshot } from "@home-budget/mocks";
import { cdp, page } from "vitest/browser";
import { afterEach, expect, test, vi } from "vitest";
import { APP_NAME } from "../../src/app-name.ts";
import { AnswerCard } from "../../src/components/AnswerCard.tsx";
import type { Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { EmergencyPage } from "../../src/pages/help/EmergencyPage.tsx";
import { HelpPage } from "../../src/pages/help/HelpPage.tsx";
import { loadHelp, loadRole } from "../../src/pages/help/load.ts";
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

/** Who is looking, from the session alone (as the pages read it). */
const roleFor =
	(options: MockOptions = {}) =>
	(): Promise<Role> =>
		Promise.resolve(createMockDataSource(options))
			.then((source) => source.session())
			.then((session) => session.role);

/** Both loaders for the mock household, as Morticia (member, the default) or Gomez (admin). */
const props = (options: MockOptions = {}) => ({ load: factsFor(options), loadRole: roleFor(options) });

/** Reads that never finish, and that fail: the states of an app that is slow or down. */
const never = <T,>(): Promise<T> => new Promise<T>(() => undefined);
const fails = <T,>(): Promise<T> => Promise.reject(new Error("offline"));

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

/** Where the links at the end of a page go (the path only: the address also carries the mock's switches). */
const morePaths = (root: HTMLElement) =>
	[...root.querySelectorAll<HTMLAnchorElement>(".help-more a")].map((a) => new URL(a.href).pathname);

/** A line only the admin's version of each page says. */
const ADMIN_WORDS = {
	Help: "You are the admin, so the others ask you.",
	Emergency: "If you need the household emergency plan",
} as const;

const headings = (root: HTMLElement) =>
	[...root.querySelectorAll("h1, h2, h3, h4")].map((h) => ({
		level: Number(h.tagName.slice(1)),
		text: h.textContent,
	}));

for (const { name, Page } of PAGES) {
	test(`${name}: the admin's name comes from the settings, and the Member gets a Text link, never a number`, async () => {
		const root = mount(<Page {...props()} />);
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
		const root = mount(<Page {...props({ as: "admin" })} />);
		await loaded();
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
		await expect.element(page.getByRole("link", { name: /^Text / })).not.toBeInTheDocument();
		expect(root.textContent).not.toContain("Back to");
		expect(root.querySelector("a[href^='/dashboard']")).toBeNull();
	});

	test(`${name}: with no admin named it says "the admin", with no text link`, async () => {
		const root = mount(<Page load={noAdmin} loadRole={roleFor()} />);
		await loaded();
		expect(root.textContent).toContain("the admin");
		expect(root.textContent).not.toContain("Gomez");
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
		// A sentence that starts with it gets a capital.
		expect(root.textContent).not.toMatch(/(^|[.?] )the admin/);
	});

	test(`${name}: while loading it says Loading… and already shows the words, with "the admin"`, async () => {
		const root = mount(<Page load={never<PartnerHelp>} loadRole={roleFor()} />);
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
		const root = mount(<Page load={() => gate} loadRole={roleFor()} />);
		await expect.element(page.getByText("Loading…")).toBeVisible();
		expect(root.textContent).toContain("the admin");
		await loaded();
		expect(root.textContent).toContain("Gomez");
		expect(root.textContent).not.toContain("the admin");
	});

	test(`${name}: with no phone number set there is no Text link, and a message to copy`, async () => {
		const root = mount(<Page load={noLink} loadRole={roleFor()} />);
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
		const root = mount(<Page load={load} loadRole={roleFor()} />);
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
		const root = mount(<Page {...props()} />);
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
		const root = mount(<Page {...props()} />);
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
		const root = mount(<Page {...props()} />);
		await loaded();
		// Only what takes no room at all (display: none, such as the desktop-only Copy button on a phone) is left out: an
		// element that is hidden in some other way still takes room, so it is held to 44px too.
		let measured = 0;
		for (const el of root.querySelectorAll("a, button")) {
			if (el.getClientRects().length === 0) continue;
			measured += 1;
			const box = el.getBoundingClientRect();
			expect(box.height, el.textContent).toBeGreaterThanOrEqual(44);
			expect(box.width, el.textContent).toBeGreaterThanOrEqual(44);
		}
		expect(measured).toBeGreaterThanOrEqual(2);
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
		const root = mount(<Page {...props()} />);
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
		const root = mount(<Page {...props()} />);
		await loaded();
		expect(matchMedia("(forced-colors: active)").matches).toBe(true);
		for (const card of root.querySelectorAll(".help-breaks, .hb-answer")) {
			expect(parseFloat(getComputedStyle(card).borderTopWidth), card.className).toBeGreaterThanOrEqual(2);
			expect(getComputedStyle(card).borderTopStyle).not.toBe("none");
		}
	});

	test(`${name}: an admin whose name is still loading already gets the admin's words`, async () => {
		const root = mount(<Page load={never<PartnerHelp>} loadRole={roleFor({ as: "admin" })} />);
		await expect.element(page.getByText("Loading…")).toBeVisible();
		expect(root.textContent).not.toContain("Back to");
		expect(morePaths(root)).toHaveLength(1);
		expect(root.textContent).not.toContain("Back to Can I spend this?");
		await vi.waitFor(() => {
			expect(root.textContent).toContain(ADMIN_WORDS[name]);
		});
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
	});

	test(`${name}: an admin whose name could not be read keeps the admin's words, and Try again works`, async () => {
		const load = vi
			.fn<() => Promise<PartnerHelp>>()
			.mockImplementationOnce(fails<PartnerHelp>)
			.mockImplementation(factsFor({ as: "admin" }));
		const root = mount(<Page load={load} loadRole={roleFor({ as: "admin" })} />);
		await expect.element(page.getByText("Couldn't read the admin's name")).toBeVisible();
		expect(root.textContent).not.toContain("Back to");
		expect(morePaths(root)).toHaveLength(1);
		await vi.waitFor(() => {
			expect(root.textContent).toContain(ADMIN_WORDS[name]);
		});
		expect(root.textContent).not.toContain("Back to Can I spend this?");
		await page.getByRole("button", { name: "Try again" }).click();
		await expect.element(page.getByText("Couldn't read the admin's name")).not.toBeInTheDocument();
		expect(root.textContent).toContain(ADMIN_WORDS[name]);
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
		expect(load).toHaveBeenCalledTimes(2);
	});

	test(`${name}: a member whose name could not be read keeps the member's words`, async () => {
		const root = mount(<Page load={fails<PartnerHelp>} loadRole={roleFor()} />);
		await expect.element(page.getByText("Couldn't read the admin's name")).toBeVisible();
		expect(root.textContent).not.toContain("Back to");
		expect(morePaths(root)).toHaveLength(1);
		expect(root.textContent).not.toContain(ADMIN_WORDS[name]);
	});

	test(`${name}: when nothing can be read, nobody is assumed to be an admin or a member`, async () => {
		const root = mount(<Page load={fails<PartnerHelp>} loadRole={fails<Role>} />);
		await expect.element(page.getByText("Couldn't read the admin's name")).toBeVisible();
		expect(root.textContent).not.toContain("Back to");
		expect(morePaths(root)).toHaveLength(1);
		expect(root.textContent).not.toContain(ADMIN_WORDS[name]);
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
	});

	test(`${name}: a second admin has no Text button, and is told so (the words never promise one)`, async () => {
		const base = partnerSnapshot("morticia");
		const two: PartnerSnapshot = {
			...base,
			viewerId: "ada",
			people: [...base.people, { id: "ada", name: "Ada", role: "admin", avatar: null }],
		};
		const root = mount(
			<Page load={() => Promise.resolve(partnerHelp(two))} loadRole={() => Promise.resolve<Role>("admin")} />,
		);
		await loaded();
		expect(root.querySelector("a[href^='sms:']")).toBeNull();
		await expect.element(page.getByRole("link", { name: /^Text / })).not.toBeInTheDocument();
		await expect.element(page.getByRole("button", { name: "Copy message" })).not.toBeInTheDocument();
		expect(root.textContent).not.toContain("the Text button opens your messages");
		expect(root.textContent).toContain(ADMIN_WORDS[name]);
		expect(root.textContent).not.toContain("Back to");
	});
}

test("Help: what each answer means, in the app's own words", async () => {
	const root = mount(<HelpPage {...props()} />);
	await loaded();
	await expect.element(page.getByRole("heading", { level: 2, name: "What each answer means" })).toBeVisible();
	const answers = [...root.querySelectorAll("h3")].map((h) => h.textContent);
	expect(answers).toEqual(["Yes", "Ask Gomez", "No", "Unknown", "Over the envelope"]);
});

test("Help: explains Add it, Log it anyway, Undo and Move money, the out-of-date notice, and what it cannot do", async () => {
	const root = mount(<HelpPage {...props()} />);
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
	const root = mount(<HelpPage load={noLink} loadRole={roleFor()} />);
	await loaded();
	expect(root.textContent).toContain("Copy the message and send it the way you usually do");
	expect(root.textContent).not.toContain("On a phone, the Text button opens your messages");
});

test("Help: the admin is told they are the admin, and the Member is told who to ask", async () => {
	const member = mount(<HelpPage {...props()} />);
	await expect.element(page.getByText("Gomez is the person to ask.", { exact: false })).toBeVisible();
	expect(member.textContent).toContain("On a phone, the Text button opens your messages");
	expect(member.textContent).not.toContain("You are the admin");
});

test("Help: the admin's page says so", async () => {
	const root = mount(<HelpPage {...props({ as: "admin" })} />);
	await expect.element(page.getByText("You are the admin, so the others ask you.")).toBeVisible();
	expect(root.textContent).not.toContain("is the person to ask");
});

test("Help: the card's last step opens the Emergency page; the Emergency page's card does not link to itself", async () => {
	const help = mount(<HelpPage {...props()} />);
	await expect.element(page.getByRole("link", { name: "Open the Emergency page" })).toBeVisible();
	expect(help.querySelectorAll("a[href^='/emergency']").length).toBeGreaterThanOrEqual(2);
});

test("Emergency (member): five steps in order, pointing to the household emergency password vault and naming nothing", async () => {
	const root = mount(<EmergencyPage {...props()} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "If Gomez cannot be reached" }))
		.toBeVisible();
	const steps = [...root.querySelectorAll(".help-emergency ol > li")].map((li) => li.textContent);
	expect(steps).toHaveLength(5);
	expect(steps.join(" ")).toContain("household emergency password vault");
	expect(steps.join(" ")).toContain("household emergency plan");
	expect(root.querySelectorAll("a[href^='/emergency']")).toHaveLength(0);
	expect(root.textContent).not.toMatch(/https?:|\.com|1Password|Bitwarden|LastPass/i);
});

test("the card: five steps in order, and the text step holds the Text link for a Member", async () => {
	const root = mount(<HelpPage {...props()} />);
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

test("Emergency (admin): its own heading and four steps, not 'try the admin again'", async () => {
	const root = mount(<EmergencyPage {...props({ as: "admin" })} />);
	await loaded();
	await expect
		.element(page.getByRole("heading", { level: 2, name: "If you need the household emergency plan" }))
		.toBeVisible();
	const steps = [...root.querySelectorAll(".help-emergency ol > li")].map((li) => li.textContent);
	expect(steps).toHaveLength(4);
	expect(root.textContent).not.toContain("Try Gomez");
	expect(root.textContent).not.toContain("Back to");
});

test("Help: there is no Back link for anyone, only the way to Emergency (the menu goes everywhere else)", async () => {
	const member = mount(<HelpPage {...props()} />);
	await loaded();
	expect([...member.querySelectorAll(".help-more a")].map((a) => a.textContent)).toEqual(["Emergency"]);
	const admin = mount(<HelpPage {...props({ as: "admin" })} />);
	await loaded();
	expect([...admin.querySelectorAll(".help-more a")].map((a) => a.textContent)).toEqual(["Emergency"]);
});

test("the card for the admin has no one to text", async () => {
	const root = mount(<EmergencyPage {...props({ as: "admin" })} />);
	await loaded();
	await expect.element(page.getByRole("region", { name: `If ${APP_NAME} breaks` })).toBeVisible();
	const steps = [...root.querySelectorAll(".help-breaks ol > li")].map(
		(li) => li.querySelector("strong")?.textContent,
	);
	expect(steps[2]).toBe("Look at the Bank line.");
	expect(steps[3]).toBe("Check for a failed pull.");
	expect(root.querySelector(".help-breaks a[href^='sms:']")).toBeNull();
});

test("Help: each example card says Example, to the eye and in its name, so it can't be taken for a real answer", async () => {
	const root = mount(<HelpPage {...props()} />);
	await loaded();
	const cards = [...root.querySelectorAll(".hb-answer")];
	expect(cards).toHaveLength(5);
	for (const card of cards) {
		const label = card.querySelector(".hb-answer-example");
		expect(label?.textContent).toBe("Example");
		expect(card.firstElementChild).toBe(label);
		expect(card.getAttribute("role")).toBe("group");
		expect(label?.checkVisibility({ checkVisibilityCSS: true })).toBe(true);
	}
	await expect.element(page.getByRole("group", { name: "Example Yes", exact: true })).toBeVisible();
	await expect.element(page.getByRole("group", { name: "Example Ask Gomez", exact: true })).toBeVisible();
	expect(root.textContent).toContain("They are examples, not an answer about a purchase.");
});

test("an answer card with no example label (Partner's page) has no label and no group", () => {
	const root = mount(<AnswerCard tone="good" heading="Yes" />);
	expect(root.querySelector(".hb-answer-example")).toBeNull();
	expect(root.querySelector(".hb-answer")?.getAttribute("role")).toBeNull();
	expect(root.querySelector(".hb-answer")?.getAttribute("aria-labelledby")).toBeNull();
});

for (const role of ["member", "admin"] as const) {
	test(`Emergency (${role}): says it is for money and app trouble, and to call the local emergency number if someone is in danger`, async () => {
		const root = mount(<EmergencyPage {...props(role === "admin" ? { as: "admin" } : {})} />);
		await loaded();
		const intro = [...root.querySelectorAll(".help-safety")].map((p) => p.textContent);
		expect(intro).toEqual([
			"This page is for money and app trouble. If someone is in danger, call your local emergency number first.",
		]);
		const section = [...root.querySelectorAll("section")].find(
			(el) => el.querySelector("h2")?.textContent === "Why the vault, and not this page",
		);
		expect(section?.textContent).toContain(
			"If someone is hurt or in danger, call your local emergency number. Do not look for the vault first.",
		);
		// The safety line comes before the steps.
		const first = root.querySelector(".help-safety");
		const steps = root.querySelector(".help-emergency");
		expect(first?.compareDocumentPosition(steps ?? document.body)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	});
}

test("Emergency: with no vault or plan there is a step that touches no money, for the member and the admin", async () => {
	const member = mount(<EmergencyPage {...props()} />);
	await loaded();
	const steps = [...member.querySelectorAll(".help-emergency ol > li")].map((li) => li.textContent);
	expect(steps[1]).toContain("If your household has one, open the household emergency password vault");
	expect(steps[3]).toBe(
		"If there is no vault or no plan, keep trying Gomez. Until you reach Gomez, do not spend from an envelope that says Ask.",
	);
	expect(steps[4]).toContain("Do not guess");
	const admin = mount(<EmergencyPage {...props({ as: "admin" })} />);
	await expect
		.element(page.getByText("If there is no vault or no plan, write down what you see", { exact: false }))
		.toBeVisible();
	const adminSteps = [...admin.querySelectorAll(".help-emergency ol > li")].map((li) => li.textContent);
	expect(adminSteps[2]).toContain("Ask another person in the household to look with you.");
});

test("the card: step 3 names the line each role really has (Updated on Partner's page, Bank on the dashboard)", async () => {
	const member = mount(<HelpPage {...props()} />);
	await loaded();
	const memberStep = member.querySelectorAll(".help-breaks ol > li")[2];
	expect(memberStep?.querySelector("strong")?.textContent).toBe("Look at the Updated line.");
	expect(memberStep?.textContent).toContain(
		"On the “Can I spend this?” page, find it near the top. If it shows an old day",
	);
	expect(memberStep?.textContent).not.toMatch(/\u201D\s+If/);
	const admin = mount(<EmergencyPage {...props({ as: "admin" })} />);
	await expect.element(page.getByText("Look at the Bank line.")).toBeVisible();
	const adminStep = admin.querySelectorAll(".help-breaks ol > li")[2];
	expect(adminStep?.textContent).toContain("It is on your dashboard");
	expect(adminStep?.textContent).not.toContain("Updated");
});

test("the card: 'Open the Emergency page' is on a line of its own under the step, not inside the running text", async () => {
	const root = mount(<HelpPage {...props()} />);
	await loaded();
	const link = root.querySelector<HTMLAnchorElement>(".help-breaks a[href^='/emergency']");
	expect(link).not.toBeNull();
	const own = link?.closest("p");
	expect(own?.className).toBe("help-step-link");
	expect(own?.textContent).toBe("Open the Emergency page");
	const step = link?.closest("li");
	const words = step?.querySelector("strong");
	expect(step?.contains(own ?? null)).toBe(true);
	expect(link?.getBoundingClientRect().top ?? 0).toBeGreaterThanOrEqual(
		words?.getBoundingClientRect().bottom ?? 0,
	);
	expect(getComputedStyle(own ?? document.body).display).toBe("block");
});

test("loadRole reads who is looking from the session alone: it answers when the snapshot can't be read", async () => {
	const brokenSnapshot = (options: MockOptions) => ({
		...createMockDataSource(options),
		partnerSnapshot: fails<PartnerSnapshot>,
	});
	await expect(loadRole(() => Promise.resolve(brokenSnapshot({ as: "admin" })))).resolves.toBe("admin");
	await expect(loadRole(() => Promise.resolve(brokenSnapshot({})))).resolves.toBe("member");
	await expect(loadHelp(() => Promise.resolve(brokenSnapshot({ as: "admin" })))).rejects.toThrow("offline");
	// No session either: it fails, and the page then assumes nobody.
	await expect(loadRole(() => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
});

test("Help: a 'Jump to' list names every section, and each link goes to its own heading", async () => {
	const root = mount(<HelpPage {...props()} />);
	await loaded();
	const nav = page.getByRole("navigation", { name: "Jump to" });
	await expect.element(nav).toBeVisible();
	const links = [...root.querySelectorAll<HTMLAnchorElement>(".hb-section-index a")];
	expect(links.map((a) => a.textContent)).toEqual([
		"Answers",
		"Buttons",
		"Old numbers",
		"Notes",
		"Who to ask",
		"Limits",
		"If it breaks",
	]);
	const headingsOfRegions = [...root.querySelectorAll("section.help-section h2, section.help-breaks h2")];
	expect(links).toHaveLength(headingsOfRegions.length);
	links.forEach((link, index) => {
		const target = root.querySelector(link.getAttribute("href") ?? "#none");
		expect(target, link.textContent).toBe(headingsOfRegions[index]);
	});
	// The list comes right after the intro and before the first section, so it is the first thing Tab meets after the menu.
	const order = [...root.querySelectorAll(".help-intro, .hb-section-index, section")];
	expect(order[0]?.className).toBe("help-intro");
	expect(order[1]?.className).toContain("hb-section-index");
});

test("Help: pressing a Jump to link puts focus on that section's heading and brings it into view", async () => {
	await page.viewport(402, 800);
	const root = mount(<HelpPage {...props()} />);
	await loaded();
	await page.getByRole("link", { name: "If it breaks" }).click();
	const heading = root.querySelector<HTMLElement>("section.help-breaks h2");
	expect(document.activeElement).toBe(heading);
	expect(heading?.getAttribute("tabindex")).toBe("-1");
	const box = heading?.getBoundingClientRect();
	expect(box?.top ?? -1).toBeGreaterThanOrEqual(0);
	expect(box?.bottom ?? 9999).toBeLessThanOrEqual(800);
	expect(location.hash).toBe("");
});

test("Help: the Jump to links are a wrapping row of 44px targets at every width, never a sideways scroll", async () => {
	for (const [width, scale] of [
		[1280, 1],
		[402, 1],
		[320, 1],
		[320, 3],
	] as const) {
		await page.viewport(width, 800);
		document.documentElement.style.fontSize = `${String(16 * scale)}px`;
		const root = mount(<HelpPage {...props()} />);
		try {
			await loaded();
			const nav = root.querySelector<HTMLElement>(".hb-section-index");
			expect(nav, `${String(width)}px at ${String(scale)}x`).not.toBeNull();
			for (const link of root.querySelectorAll(".hb-section-index a")) {
				const box = link.getBoundingClientRect();
				expect(box.height).toBeGreaterThanOrEqual(44);
				expect(box.right, link.textContent).toBeLessThanOrEqual(document.documentElement.clientWidth + 0.5);
			}
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
				document.documentElement.clientWidth + 1,
			);
			// A row, not a column, even on a wide screen: the page is one narrow column and seven stacked links would push the text down.
			const tops = new Set(
				[...root.querySelectorAll(".hb-section-index a")].map((a) =>
					Math.round(a.getBoundingClientRect().top),
				),
			);
			if (width >= 402 && scale === 1) expect(tops.size).toBeLessThan(5);
		} finally {
			document.documentElement.style.fontSize = "";
			root.remove();
		}
	}
});

test("Help: with forced colours the Jump to links keep their words and 44px boxes", async () => {
	await page.viewport(402, 800);
	await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
	const root = mount(<HelpPage {...props()} />);
	await loaded();
	const links = [...root.querySelectorAll(".hb-section-index a")];
	expect(links).toHaveLength(7);
	for (const link of links) expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("Emergency: it is short, so it has no Jump to list", async () => {
	mount(<EmergencyPage {...props()} />);
	await loaded();
	await expect.element(page.getByRole("navigation", { name: "Jump to" })).not.toBeInTheDocument();
});
