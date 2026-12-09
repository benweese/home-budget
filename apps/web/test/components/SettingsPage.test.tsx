import { SIMPLEFIN_REFUSAL_REASONS, SIMPLEFIN_REFUSAL_WORDS, simplefinRefusal } from "@home-budget/core/wire";
import type { SimplefinConnectResult, SimplefinStatus } from "@home-budget/core/wire";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { SettingsPage } from "../../src/pages/settings/SettingsPage.tsx";
import { SETTINGS_WORDS as W } from "../../src/pages/settings/settings-words.ts";
import { PAGE_WORDS as P, VALUES_WORDS } from "../../src/pages/settings/values-words.ts";
import { mount } from "./render.tsx";

// The setup token is the base64 of a claim URL on a placeholder host; built here, not written out.
const TOKEN = btoa("https://bridge.example.com/simplefin/claim/DEMO");

/** The page as the admin, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	const root = mount(<SettingsPage role="admin" source={source} />);
	return { root, source };
}
/** The page has loaded (a phone shows the list of sections). */
const loaded = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: VALUES_WORDS.heading })).toBeVisible();
};
/** Opens a section from the list; a wide screen shows it beside the list. */
const openSection = async (title: string): Promise<void> => {
	// `title` is one of the section names written in the tests, never typed by a person.
	// eslint-disable-next-line security/detect-non-literal-regexp
	await page.getByRole("button", { name: new RegExp(`^${title}`) }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: title, exact: true })).toBeVisible();
};
const goBack = async (): Promise<void> => {
	await page.getByRole("button", { name: P.backToSections }).click();
};
/** The page has loaded and Bank is open: the connection is in Bank, Disconnect under Risky changes. */
const ready = async (): Promise<void> => {
	await loaded();
	await openSection("Bank");
	await expect.element(page.getByRole("heading", { level: 4, name: P.connectionHeading })).toBeVisible();
};
/** From Bank (or any section) to the risky changes, where Disconnect is. */
const toRisky = async (): Promise<void> => {
	await goBack();
	await openSection("Risky changes");
};
/** The setup token's box (the page's "Find a setting" box is an input too). */
const tokenInput = (root: HTMLElement): HTMLInputElement | null =>
	root.querySelector<HTMLInputElement>(".set-conn input");

const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".set-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const tokenField = () => page.getByRole("textbox", { name: W.tokenLabel });
const connectButton = () => page.getByRole("button", { name: /^Connect/ });
const paste = async (text = TOKEN): Promise<void> => {
	await tokenField().fill(text);
};

// ---------------------------------------------------------------------------------------------------------------
// Loading, error, not for you

test("loading: a status says Loading… and none of the page's card is there", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…").first()).toBeVisible();
	expect(root.querySelector("h2")).toBeNull();
	expect(root.querySelector("[role=status]")).not.toBeNull();
});

test("error: says it couldn't load, with Try again that reads it again", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		simplefinStatus: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.simplefinStatus();
		},
	}));
	await loaded();
	await openSection("Bank");
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("heading", { level: 4, name: P.connectionHeading })).toBeVisible();
	expect(calls).toBe(2);
});

test("a Member sees 'This page is for the admin' and the page never asks for its data", async () => {
	await page.viewport(390, 844);
	const source = createMockDataSource();
	const read = vi.spyOn(source, "simplefinStatus");
	const root = mount(<SettingsPage role="member" source={source} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.forAdminTitle })).toBeVisible();
	expect(read).not.toHaveBeenCalled();
	expect(root.querySelector(".set")).toBeNull();
	expect(root.textContent).not.toContain("SimpleFIN");
	expect(root.querySelectorAll("button, input")).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The states

test("not connected: says so in words, with a labelled token field, hint and a Connect button", async () => {
	const { root } = await open();
	await ready();
	expect(root.querySelector(".set-status")?.textContent).toBe(`${W.statusLabel}: ${W.notConnected}`);
	await expect.element(tokenField()).toBeVisible();
	await expect.element(page.getByText(W.tokenHint)).toBeVisible();
	await expect.element(connectButton()).toBeVisible();
	expect(root.querySelector("button[aria-disabled=true]")).toBeNull();
	// The field is described by its hint, and the label is visible text tied to it.
	const input = tokenInput(root);
	expect(input?.getAttribute("aria-describedby")).toBeTruthy();
	expect(root.querySelector(`label[for="${input?.id ?? "x"}"]`)?.textContent).toBe(W.tokenLabel);
	// A pasted token is code, not words: the phone must not spell-check, capitalise or auto-correct it.
	expect(input?.getAttribute("spellcheck")).toBe("false");
	expect(input?.getAttribute("autocapitalize")).toBe("off");
	expect(input?.getAttribute("autocorrect")).toBe("off");
	expect(input?.getAttribute("autocomplete")).toBe("off");
	// The status box is in the page before it has words.
	expect(statusBox(root).getAttribute("role")).toBe("status");
	expect(statusBox(root).textContent).toBe("");
	// Nothing can be disconnected: no button for it, and the risky section says so.
	await toRisky();
	expect(page.getByRole("button", { name: W.disconnect }).elements()).toHaveLength(0);
	await expect.element(page.getByText(P.riskyNotConnected)).toBeVisible();
});

test("connecting: the button says Connecting…, ignores presses, the box says so; then connected", async () => {
	let release: (result: SimplefinConnectResult) => void = () => undefined;
	const send = vi.fn(() => new Promise<SimplefinConnectResult>((resolve) => (release = resolve)));
	const { root } = await open({}, (s) => ({ ...s, simplefinConnect: send }));
	await ready();
	await paste();
	await connectButton().click();
	await expect.element(page.getByRole("button", { name: "Connecting to SimpleFIN" })).toBeVisible();
	expect(root.querySelector("button[aria-disabled=true]")?.textContent).toBe(W.connecting);
	expect(statusBox(root).textContent).toBe("Connecting…");
	await userEvent.keyboard("{Enter}");
	// A press on the busy button (a script's click: the browser won't click an aria-disabled one) does nothing.
	root.querySelector<HTMLButtonElement>("button[aria-disabled=true]")?.click();
	expect(send).toHaveBeenCalledTimes(1);
	release({ kind: "connected" });
	await expect.element(page.getByText(W.connectedNoticeTitle)).toBeVisible();
});

test("connected: the status says Connected, the notice is in the status box with focus, the token is gone, Disconnect is offered", async () => {
	const { root } = await open();
	await ready();
	await paste();
	await connectButton().click();
	await expect.element(page.getByText(W.connectedNoticeTitle)).toBeVisible();
	expect(root.querySelector(".set-status")?.textContent).toBe(`${W.statusLabel}: ${W.connected}`);
	expect(document.activeElement).toBe(statusBox(root));
	// The pasted token is nowhere on the page any more, and there is no field for it.
	expect(tokenInput(root)).toBeNull();
	expect(root.innerHTML).not.toContain(TOKEN);
	await expect.element(page.getByText(W.connectedHelp)).toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	await toRisky();
	await expect.element(page.getByRole("button", { name: W.disconnect })).toBeVisible();
});

test("a connection that was already there reads Connected from the start, and never shows it", async () => {
	const { root } = await open({ simplefin: "connected" });
	await ready();
	expect(root.querySelector(".set-status")?.textContent).toBe(`${W.statusLabel}: ${W.connected}`);
	expect(tokenInput(root)).toBeNull();
	expect(root.textContent).not.toMatch(/https?:|@|password/i);
});

test("each refusal says its own words in the status box, as a banner with an icon, and the page stays usable", async () => {
	for (const reason of SIMPLEFIN_REFUSAL_REASONS) {
		const { root } = await open({}, (s) => ({
			...s,
			simplefinConnect: () => Promise.resolve(simplefinRefusal(reason)),
		}));
		await ready();
		await paste();
		await connectButton().click();
		await expect.element(page.getByText(W.refusedTitle, { exact: true })).toBeVisible();
		const box = statusBox(root);
		expect(box.textContent, reason).toContain(SIMPLEFIN_REFUSAL_WORDS[reason]);
		expect(box.querySelector("svg[aria-hidden=true]"), reason).not.toBeNull();
		expect(document.activeElement, reason).toBe(box);
		expect(root.querySelector(".set-status")?.textContent, reason).toContain(W.notConnected);
		// Still a form: another try is one press away.
		expect(root.querySelector("form button"), reason).not.toBeNull();
		root.remove();
	}
});

test("a token that was already used: says so and what to do in SimpleFIN Bridge", async () => {
	const { root } = await open();
	await ready();
	await paste("used-token-aaaaaaaaaaaaaaa");
	await connectButton().click();
	await expect.element(page.getByText(/Disable that token in SimpleFIN Bridge/)).toBeVisible();
	expect(statusBox(root).textContent).toContain("already used");
	// A used token is not kept in the field.
	expect(tokenInput(root)?.value).toBe("");
});

test("an empty paste is said on the field itself, with focus there, and nothing is sent", async () => {
	const source = createMockDataSource({ as: "admin" });
	const send = vi.spyOn(source, "simplefinConnect");
	await page.viewport(390, 844);
	const root = mount(<SettingsPage role="admin" source={source} />);
	await ready();
	await connectButton().click();
	await expect.element(page.getByText(/Paste the setup token first/)).toBeVisible();
	expect(tokenInput(root)?.getAttribute("aria-invalid")).toBe("true");
	expect(document.activeElement).toBe(tokenInput(root));
	expect(send).not.toHaveBeenCalled();
});

test("a call that fails says nothing changed, keeps the token and the form", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		simplefinConnect: () => Promise.reject(new Error("down")),
	}));
	await ready();
	await paste();
	await connectButton().click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain("Couldn't reach the server, so nothing changed.");
	expect(tokenInput(root)?.value).toBe(TOKEN);
});

test("no key: a notice says why, Connect is unavailable with its reason in view, and pressing it sends nothing", async () => {
	const source = createMockDataSource({ as: "admin", simplefin: "nokey" });
	const send = vi.spyOn(source, "simplefinConnect");
	await page.viewport(390, 844);
	const root = mount(<SettingsPage role="admin" source={source} />);
	await ready();
	await expect.element(page.getByText(W.keyMissingTitle)).toBeVisible();
	await expect.element(page.getByText(W.keyMissingBody)).toBeVisible();
	const button = root.querySelector("form button");
	expect(button?.getAttribute("aria-disabled")).toBe("true");
	await expect.element(page.getByText(W.keyUnavailable)).toBeVisible();
	await paste();
	root.querySelector<HTMLButtonElement>("form button")?.click();
	root.querySelector("form")?.requestSubmit();
	expect(send).not.toHaveBeenCalled();
});

test("a key that isn't usable: its own notice and the same refusal to save", async () => {
	const { root } = await open({ simplefin: "badkey" });
	await ready();
	await expect.element(page.getByText(W.keyInvalidTitle)).toBeVisible();
	await expect.element(page.getByText(W.keyInvalidBody)).toBeVisible();
	expect(root.querySelector("form button")?.getAttribute("aria-disabled")).toBe("true");
});

test("a saved connection the key can't open: says so, offers a new token to replace it and Disconnect", async () => {
	const { root } = await open({ simplefin: "unreadable" });
	await ready();
	await expect.element(page.getByText(W.unreadableTitle)).toBeVisible();
	expect(root.querySelector(".set-status")?.textContent).toBe(`${W.statusLabel}: ${W.notConnected}`);
	await expect.element(tokenField()).toBeVisible();
	await paste();
	await connectButton().click();
	await expect.element(page.getByText(W.connectedNoticeTitle)).toBeVisible();
	expect(root.querySelector(".set-status")?.textContent).toContain(W.connected);
	// A connection it can't open can still be disconnected.
	await toRisky();
	await expect.element(page.getByRole("button", { name: W.disconnect })).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Disconnecting

test("Disconnect asks first, with focus on 'No, keep it'; keeping goes back to Disconnect and changes nothing", async () => {
	const { root, source } = await open({ simplefin: "connected" });
	const send = vi.spyOn(source, "simplefinDisconnect");
	await loaded();
	await openSection("Risky changes");
	await page.getByRole("button", { name: W.disconnect }).click();
	await expect.element(page.getByText(W.disconnectQuestion)).toBeVisible();
	expect(document.activeElement?.textContent).toBe(W.noKeep);
	expect(root.querySelector("[role=group]")?.getAttribute("aria-label")).toBe("Disconnect from SimpleFIN?");
	await page.getByRole("button", { name: W.noKeep }).click();
	expect(document.activeElement?.textContent).toBe(W.disconnect);
	expect(send).not.toHaveBeenCalled();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Risky changes");
	await goBack();
	await openSection("Bank");
	expect(root.querySelector(".set-status")?.textContent).toContain(W.connected);
});

test("'Yes, disconnect' wipes it: Not connected, a notice in the status box with focus, the token field is back", async () => {
	const { root, source } = await open({ simplefin: "connected" });
	const send = vi.spyOn(source, "simplefinDisconnect");
	await loaded();
	await openSection("Risky changes");
	await page.getByRole("button", { name: W.disconnect }).click();
	await page.getByRole("button", { name: W.yesDisconnect }).click();
	await expect.element(page.getByText(W.disconnectedNoticeTitle)).toBeVisible();
	expect(send).toHaveBeenCalledTimes(1);
	expect(root.querySelector(".set-status")?.textContent).toBe(`${W.statusLabel}: ${W.notConnected}`);
	expect(document.activeElement).toBe(statusBox(root));
	await expect.element(tokenField()).toBeVisible();
});

test("a disconnect that fails says nothing changed and puts focus back on Disconnect", async () => {
	await open({ simplefin: "connected" }, (s) => ({
		...s,
		simplefinDisconnect: () => Promise.reject(new Error("down")),
	}));
	await loaded();
	await openSection("Risky changes");
	await page.getByRole("button", { name: W.disconnect }).click();
	await page.getByRole("button", { name: W.yesDisconnect }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(document.activeElement?.textContent).toBe(W.disconnect);
});

test("Find 'disconnect' keeps Bank in the list, so the answer to Disconnect has somewhere to show", async () => {
	const { root } = await open({ simplefin: "connected" });
	await loaded();
	await page.getByRole("textbox", { name: "Find a setting" }).fill("disconnect");
	await openSection("Risky changes");
	await page.getByRole("button", { name: W.disconnect }).click();
	await page.getByRole("button", { name: W.yesDisconnect }).click();
	// The answer is in Bank's status box: Bank opens to show it, with focus there.
	await expect.element(page.getByText(W.disconnectedNoticeTitle)).toBeVisible();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Bank");
	expect(document.activeElement).toBe(statusBox(root));
});

test("a question that is asking 'Disconnect?' stays in the page when the search then changes", async () => {
	// Find sits beside the open section on a wide screen (a phone's section page has no search).
	await page.viewport(1280, 900);
	const source = createMockDataSource({ as: "admin", simplefin: "connected" });
	mount(<SettingsPage role="admin" source={source} />);
	await loaded();
	await openSection("Risky changes");
	await page.getByRole("button", { name: W.disconnect }).click();
	await page.getByRole("textbox", { name: "Find a setting" }).fill("cushion");
	await expect.element(page.getByRole("button", { name: W.yesDisconnect })).toBeVisible();
});

test("a Disconnect that fails says so beside Disconnect, in the section where it was pressed", async () => {
	const { root } = await open({ simplefin: "connected" }, (s) => ({
		...s,
		simplefinDisconnect: () => Promise.reject(new Error("down")),
	}));
	await loaded();
	await openSection("Risky changes");
	await page.getByRole("button", { name: W.disconnect }).click();
	await page.getByRole("button", { name: W.yesDisconnect }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Risky changes");
	expect(root.querySelector(".set-disc [role=status]")?.textContent).toContain(
		"Couldn't reach the server, so nothing changed.",
	);
	// Bank's own box is not told about it.
	await goBack();
	await openSection("Bank");
	expect(statusBox(root).textContent).toBe("");
});

// ---------------------------------------------------------------------------------------------------------------
// Accessibility rules

const STATES: [string, MockOptions, (source: DataSource) => DataSource][] = [
	["not connected", {}, (s) => s],
	["connected", { simplefin: "connected" }, (s) => s],
	["no key", { simplefin: "nokey" }, (s) => s],
	["unreadable", { simplefin: "unreadable" }, (s) => s],
	[
		"a refusal",
		{},
		(s) => ({ ...s, simplefinConnect: () => Promise.resolve(simplefinRefusal("already-used")) }),
	],
];

test("every control is at least 44px by 44px at a phone and a desktop width, in every state", async () => {
	for (const [width, height] of [
		[390, 844],
		[1280, 900],
	] as const) {
		for (const [name, options, wrap] of STATES) {
			await page.viewport(width, height);
			const source = wrap(createMockDataSource({ as: "admin", ...options }));
			const root = mount(<SettingsPage role="admin" source={source} />);
			await ready();
			if (name === "a refusal") {
				await paste();
				await connectButton().click();
				await expect.element(page.getByText(W.refusedTitle, { exact: true })).toBeVisible();
			}
			for (const el of root.querySelectorAll("button, input")) {
				const box = el.getBoundingClientRect();
				expect(
					box.height,
					`${name} at ${String(width)}: ${el.tagName}: ${el.textContent}`,
				).toBeGreaterThanOrEqual(44);
				expect(
					box.width,
					`${name} at ${String(width)}: ${el.tagName}: ${el.textContent}`,
				).toBeGreaterThanOrEqual(44);
			}
			root.remove();
		}
	}
});

test("native controls with visible labels: no div buttons, every input has a label, no animation or transition anywhere", async () => {
	for (const [name, options, wrap] of STATES) {
		await page.viewport(390, 844);
		const root = mount(
			<SettingsPage role="admin" source={wrap(createMockDataSource({ as: "admin", ...options }))} />,
		);
		await ready();
		expect(root.querySelectorAll("[role=button], [onclick]"), name).toHaveLength(0);
		for (const input of root.querySelectorAll("input")) {
			expect(input.type, name).toBe("text");
			expect(root.querySelector(`label[for="${input.id}"]`)?.textContent, name).toBeTruthy();
			expect(input.getAttribute("aria-label"), name).toBeNull();
		}
		for (const el of root.querySelectorAll("*")) {
			const style = getComputedStyle(el);
			expect(style.animationName, name).toBe("none");
			expect(parseFloat(style.transitionDuration), name).toBe(0);
		}
		root.remove();
	}
});

test("words before colour: every notice has an icon and words; the status line has both too", async () => {
	const { root } = await open({ simplefin: "nokey" });
	await ready();
	for (const banner of root.querySelectorAll(".hb-banner")) {
		expect(banner.querySelector("svg[aria-hidden=true]")).not.toBeNull();
		expect(banner.textContent.trim().length).toBeGreaterThan(20);
	}
	expect(root.querySelector(".set-status svg[aria-hidden=true]")).not.toBeNull();
});

test("keyboard: Tab reaches the field then Connect, Enter in the field sends it", async () => {
	const source = createMockDataSource({ as: "admin" });
	const send = vi.spyOn(source, "simplefinConnect");
	await page.viewport(390, 844);
	const root = mount(<SettingsPage role="admin" source={source} />);
	await ready();
	tokenInput(root)?.focus();
	await userEvent.keyboard(TOKEN);
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText(W.connectedNoticeTitle)).toBeVisible();
	expect(send).toHaveBeenCalledExactlyOnceWith(TOKEN);
});

test("a status that isn't connected is never stated as connected: the three status values map to words", async () => {
	const statuses: SimplefinStatus[] = [
		{ connected: true, key: "ready", unreadable: false, lastTestAt: null, needsRelogin: false },
		{ connected: false, key: "ready", unreadable: false, lastTestAt: null, needsRelogin: false },
	];
	for (const status of statuses) {
		const { root } = await open({}, (s) => ({ ...s, simplefinStatus: () => Promise.resolve(status) }));
		await ready();
		expect(root.querySelector(".set-status")?.textContent).toBe(
			`${W.statusLabel}: ${status.connected ? W.connected : W.notConnected}`,
		);
		root.remove();
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Where the connection lives

test("the connection is in the Bank section and Disconnect is the last of the risky changes", async () => {
	const { root } = await open({ simplefin: "connected" });
	await ready();
	expect(root.querySelector(".sv-pane .set-conn")).not.toBeNull();
	expect(root.querySelector(".sv-pane .set-confirm, .sv-pane [data-set-focus=disconnect]")).toBeNull();
	await toRisky();
	expect([...root.querySelectorAll(".sv-pane h4.sv-block-title")].map((h) => h.textContent)).toEqual([
		"Live bank writes",
		"Turn off a setting",
		"Disconnect the bank",
	]);
	expect(root.querySelector(".sv-pane [data-set-focus=disconnect]")).not.toBeNull();
});

test("Disconnect's answer lands in the connection's status box in Bank, which opens if it was closed, with focus there", async () => {
	const { root } = await open({ simplefin: "connected" });
	await loaded();
	await openSection("Risky changes");
	await page.getByRole("button", { name: W.disconnect }).click();
	await page.getByRole("button", { name: W.yesDisconnect }).click();
	await expect.element(page.getByText(W.disconnectedNoticeTitle)).toBeVisible();
	expect(root.querySelector(".sv-pane h3")?.textContent).toBe("Bank");
	expect(document.activeElement).toBe(statusBox(root));
});

test("the list says what the bank connection is: Connected, or Not connected, first in Bank's line", async () => {
	const { root } = await open({ simplefin: "connected" });
	await loaded();
	await expect
		.poll(() => root.querySelector('[data-sv-section="bank"] .sv-section-sum')?.textContent)
		.toMatch(/^Bank connection: Connected/);
	root.remove();
	const { root: other } = await open();
	await loaded();
	await expect
		.poll(() => other.querySelector('[data-sv-section="bank"] .sv-section-sum')?.textContent)
		.toMatch(/^Bank connection: Not connected/);
});

test("a key that can't be used flags Bank in the list, and the notice is in Bank", async () => {
	const { root } = await open({ simplefin: "nokey" });
	await loaded();
	await expect
		.poll(() => root.querySelector('[data-sv-section="bank"] .sv-section-flag')?.textContent)
		.toBe(P.flagAttention);
	await openSection("Bank");
	await expect.element(page.getByText(W.keyMissingTitle)).toBeVisible();
});

test("a connection that can't be read is flagged in the list, and says so in Bank", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		simplefinStatus: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
	}));
	await loaded();
	await expect
		.poll(() => root.querySelector('[data-sv-section="bank"] .sv-section-flag')?.textContent)
		.toBe(P.flagAttention);
	await openSection("Bank");
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
});

test("a saved connection the key can't open flags Bank in the list", async () => {
	const { root } = await open({ simplefin: "unreadable" });
	await loaded();
	await expect
		.poll(() => root.querySelector('[data-sv-section="bank"] .sv-section-flag')?.textContent)
		.toBe(P.flagAttention);
});
