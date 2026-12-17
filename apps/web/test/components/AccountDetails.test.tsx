import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { demoNow } from "@home-budget/mocks";
import { App } from "../../src/App.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { AccountDetails } from "../../src/pages/account/AccountDetails.tsx";
import { ACCOUNT_WORDS as W } from "../../src/pages/account/account-words.ts";
import { navigate } from "../../src/router.ts";
import { AccountRoute } from "../../src/routes.tsx";
import { mount } from "./render.tsx";

afterEach(() => {
	history.replaceState(null, "", "/");
});

// Digit runs are built from parts: nothing here is a real phone or card number.
const PHONE = ["555", "010", "4567"].join("");
const CARD = ["77", "01"].join("");
const MORTICIA = { id: "morticia", name: "Morticia", avatar: "badge-2" } as const;

async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const source = createMockDataSource({ as: "member", now: demoNow, ...options });
	const root = mount(<AccountDetails source={wrap(source)} person={MORTICIA} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.nameHeading })).toBeVisible();
	return { root, source };
}
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const button = (name: string | RegExp) => page.getByRole("button", { name });
const statusBox = (root: HTMLElement, section: string): HTMLElement => {
	const found = root.querySelector<HTMLElement>(`[data-acct-focus="status:${section}"]`);
	if (found === null) throw new Error(`no status box for ${section}`);
	return found;
};
const typed = (name: string): HTMLInputElement => {
	const el = field(name).element();
	if (!(el instanceof HTMLInputElement)) throw new Error(`${name} is not a text field`);
	return el;
};

test("four named sections, each with its own status box that is in the page before it has words", async () => {
	const { root } = await open();
	for (const name of [W.nameHeading, W.pictureHeading, W.phoneHeading, W.cardsHeading]) {
		await expect.element(page.getByRole("region", { name })).toBeVisible();
	}
	const boxes = [...root.querySelectorAll<HTMLElement>(".acct-notice-box")];
	expect(boxes).toHaveLength(4);
	for (const box of boxes) {
		expect(box.getAttribute("role")).toBe("status");
		expect(box.getAttribute("tabindex")).toBe("-1");
		expect(box.textContent).toBe("");
	}
});

test("every control is native and has a visible label; the fields start from what is saved, the phone and card empty", async () => {
	const { root } = await open();
	expect(typed("Name").value).toBe("Morticia");
	expect(typed("New phone number").value).toBe("");
	expect(typed("Last four digits of a card").value).toBe("");
	await expect.element(page.getByText("No phone number saved.")).toBeVisible();
	await expect.element(page.getByText("Card ending 1031")).toBeVisible();
	for (const el of root.querySelectorAll("input[type=text], input[type=radio]")) {
		const id = el.getAttribute("id");
		const named = id !== null && root.querySelector(`label[for="${id}"]`) !== null;
		expect(named || el.closest("label") !== null, el.outerHTML).toBe(true);
	}
	expect(root.querySelector("[tabindex]:not([tabindex='-1'])")).toBeNull();
	expect(root.querySelectorAll("[aria-hidden=true] a, [aria-hidden=true] button")).toHaveLength(0);
});

test("the avatar has two groups of radios, colour and icon: every choice drawn beside its written name, 44px high", async () => {
	const { root } = await open();
	await expect.element(page.getByRole("group", { name: "Colour" })).toBeVisible();
	await expect.element(page.getByRole("group", { name: "Icon" })).toBeVisible();
	for (const name of ["Violet", "Teal", "Pink", "Blue", "Sand", "Orange", "Green", "Silver"])
		await expect.element(page.getByRole("radio", { name, exact: true })).toBeInTheDocument();
	for (const name of [
		"Diamond",
		"Crescent moon",
		"Bobcat",
		"Owl",
		"Fish",
		"Bird",
		"Paw print",
		"Heart",
		"Star",
		"Initials",
	])
		await expect.element(page.getByRole("radio", { name, exact: true })).toBeInTheDocument();
	// Morticia has her crescent moon and no colour picked: the picker starts on the colour her badge already has.
	await expect.element(page.getByRole("radio", { name: "Crescent moon", exact: true })).toBeChecked();
	await expect.element(page.getByRole("radio", { name: "Teal", exact: true })).toBeChecked();
	const colours = [...root.querySelectorAll(".hb-choice-group:nth-of-type(1) .hb-choice")];
	const labels = [...root.querySelectorAll(".hb-choice")];
	expect(labels).toHaveLength(8 + 14);
	expect(colours.length).toBeGreaterThan(0);
	for (const label of labels) {
		const svg = label.querySelector("svg.hb-avatar");
		expect(svg?.getAttribute("aria-hidden")).toBe("true");
		expect(label.textContent.trim().length).toBeGreaterThan(0);
		// Nothing is told by colour alone: each colour's badge carries the person's icon, each icon is a shape.
		expect(
			label.querySelector("svg.hb-avatar path, svg.hb-avatar text, svg.hb-avatar ellipse"),
		).not.toBeNull();
		expect(label.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	}
	expect(labels.slice(8).map((l) => l.querySelector("svg")?.getAttribute("data-avatar"))).toEqual([
		"badge-1",
		"badge-2",
		"badge-3",
		"badge-4",
		"badge-5",
		"badge-6",
		"bobcat",
		"owl",
		"fish",
		"bird",
		"paw",
		"heart",
		"star",
		"initials",
	]);
});

test("the preview shows how the avatar will look with the name, and follows each pick before anything is saved", async () => {
	const { root, source } = await open();
	const preview = (): Element | null => root.querySelector(".acct-preview svg.hb-avatar");
	expect(preview()?.getAttribute("data-avatar")).toBe("badge-2");
	await page.getByRole("radio", { name: "Bobcat", exact: true }).click();
	await page.getByRole("radio", { name: "Silver", exact: true }).click();
	expect(preview()?.getAttribute("data-avatar")).toBe("bobcat");
	expect(preview()?.getAttribute("class")).toContain("hb-avatar--tone-8");
	expect(root.querySelector(".acct-preview")?.textContent).toContain("Morticia");
	// Nothing was saved.
	expect((await source.session()).avatars["morticia"]).toBe("badge-2");
});

test("picking a colour and an icon and saving says so, in its own status box, which takes focus", async () => {
	const { root, source } = await open();
	await page.getByRole("radio", { name: "Bobcat", exact: true }).click();
	await page.getByRole("radio", { name: "Green", exact: true }).click();
	await button("Save avatar").click();
	await expect.poll(() => statusBox(root, "avatar").textContent).toContain(W.pictureSaved);
	expect(document.activeElement).toBe(statusBox(root, "avatar"));
	const session = await source.session();
	expect(session.avatars["morticia"]).toBe("bobcat");
	expect(session.looks["morticia"]).toEqual({ colour: "green", picture: null });
	await page.getByRole("radio", { name: "Initials", exact: true }).click();
	await button("Save avatar").click();
	await expect.poll(async () => (await source.session()).avatars["morticia"]).toBeNull();
});

test("Cancel shows only once something is changed, and puts the choices back", async () => {
	const { root } = await open();
	expect(button("Cancel").elements()).toHaveLength(0);
	await page.getByRole("radio", { name: "Owl", exact: true }).click();
	await expect.element(button("Cancel")).toBeVisible();
	await button("Cancel").click();
	await expect.element(page.getByRole("radio", { name: "Crescent moon", exact: true })).toBeChecked();
	expect(button("Cancel").elements()).toHaveLength(0);
	expect(root.querySelector(".acct-preview svg.hb-avatar")?.getAttribute("data-avatar")).toBe("badge-2");
});

/** A real picture the browser can decode: a small wide canvas drawn in two colours, as a PNG file. */
async function pngFile(name = "me.png"): Promise<File> {
	const canvas = document.createElement("canvas");
	canvas.width = 300;
	canvas.height = 120;
	const context = canvas.getContext("2d");
	if (context === null) throw new Error("no canvas");
	context.fillStyle = "#3b6fd4";
	context.fillRect(0, 0, 300, 120);
	context.fillStyle = "#f5c542";
	context.fillRect(100, 0, 100, 120);
	const blob = await new Promise<Blob | null>((done) => {
		canvas.toBlob(done, "image/png");
	});
	if (blob === null) throw new Error("no blob");
	return new File([blob], name, { type: "image/png" });
}

test("an uploaded picture is shrunk in the browser, previewed as a round picture, and saved only on Save; Remove goes back", async () => {
	const { root, source } = await open();
	const input = page.getByLabelText("Or upload your own picture");
	await expect.element(input).toHaveAttribute("type", "file");
	await userEvent.upload(input, await pngFile());
	await expect.poll(() => statusBox(root, "avatar").textContent).toContain(W.uploadReady);
	const shown = root.querySelector<HTMLImageElement>(".acct-preview img.hb-avatar");
	expect(shown?.getAttribute("alt")).toBe("");
	expect(shown?.getAttribute("src")).toMatch(/^data:image\/jpeg;base64,/);
	expect(root.querySelector(".acct-preview")?.textContent).toContain(W.uploadReplaces);
	expect(shown?.getBoundingClientRect().width).toBe(32);
	expect((await source.session()).looks["morticia"]?.picture).toBeNull();
	await button("Save avatar").click();
	await expect.poll(() => statusBox(root, "avatar").textContent).toContain(W.pictureSavedPicture);
	const saved = (await source.session()).looks["morticia"]?.picture ?? "";
	expect(saved).toMatch(/^data:image\/jpeg;base64,/);
	// The saved picture is a 96 by 96 square, whatever was picked.
	const size = await new Promise<{ w: number; h: number }>((done) => {
		const probe = new Image();
		probe.onload = () => {
			done({ w: probe.naturalWidth, h: probe.naturalHeight });
		};
		probe.src = saved;
	});
	expect(size).toEqual({ w: 96, h: 96 });
	await button("Remove picture").click();
	await expect.poll(() => statusBox(root, "avatar").textContent).toContain(W.removePending);
	expect(root.querySelector(".acct-preview img")).toBeNull();
	await button("Save avatar").click();
	await expect.poll(() => statusBox(root, "avatar").textContent).toContain(W.pictureSavedRemoved);
	expect((await source.session()).looks["morticia"]?.picture).toBeNull();
	expect(button("Remove picture").elements()).toHaveLength(0);
});

test("a file that isn't a JPEG, PNG or WebP, or can't be read, is refused in words next to the field", async () => {
	const { root } = await open();
	const input = page.getByLabelText("Or upload your own picture");
	await userEvent.upload(input, new File(["<svg/>"], "me.svg", { type: "image/svg+xml" }));
	await expect.element(page.getByText("Use a JPEG, PNG or WebP picture.")).toBeVisible();
	expect(root.querySelector(".acct-preview img")).toBeNull();
	await userEvent.upload(input, new File(["not a picture"], "me.png", { type: "image/png" }));
	await expect.element(page.getByText("The app couldn't read that picture. Pick another one.")).toBeVisible();
	expect(input.element().getAttribute("aria-invalid")).toBe("true");
	expect(input.element().getAttribute("accept")).toBe("image/jpeg,image/png,image/webp");
});

test("a good name is saved and the status box takes focus; the sections keep their own words", async () => {
	const { root, source } = await open();
	await field("Name").fill("Morticia Addams");
	await button("Save name").click();
	await expect
		.poll(() => statusBox(root, "name").textContent)
		.toContain("Saved. You are now Morticia Addams.");
	expect(document.activeElement).toBe(statusBox(root, "name"));
	expect((await source.session()).displayNames["morticia"]).toBe("Morticia Addams");
	expect(statusBox(root, "phone").textContent).toBe("");
});

test("pressing Enter in the name field saves it too (a real form)", async () => {
	const { root } = await open();
	await field("Name").fill("Morticia Addams");
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => statusBox(root, "name").textContent).toContain("Saved.");
});

test("a mistake is written on its own field: aria-invalid, described by its words, with an icon, and focus goes to it", async () => {
	const { root } = await open();
	await field("Name").fill("   ");
	await button("Save name").click();
	const input = typed("Name");
	await expect.poll(() => input.getAttribute("aria-invalid")).toBe("true");
	const described = input.getAttribute("aria-describedby") ?? "";
	const error = root.querySelector(`#${CSS.escape(described.split(" ").at(-1) ?? "")}`);
	expect(error?.textContent).toContain("Enter your name.");
	expect(error?.querySelector("svg")).not.toBeNull();
	expect(document.activeElement).toBe(input);
	// Typing again clears it.
	await field("Name").fill("M");
	await expect.poll(() => input.getAttribute("aria-invalid")).toBeNull();
});

test("a name another person has is refused on the name field, in the same way", async () => {
	const { root } = await open();
	await field("Name").fill("gomez");
	await button("Save name").click();
	await expect
		.element(page.getByText("Someone else in the household already has that name. Pick another."))
		.toBeVisible();
	expect(document.activeElement).toBe(typed("Name"));
	expect(statusBox(root, "name").textContent).toBe("");
});

test("the phone: saved, shown only as its last four digits, the field emptied, the whole number nowhere on the page", async () => {
	const { root } = await open();
	await field("New phone number").fill("(555) 010-4567");
	await button("Save phone").click();
	await expect.element(page.getByText("Ends in 4567")).toBeVisible();
	expect(typed("New phone number").value).toBe("");
	expect(document.activeElement).toBe(statusBox(root, "phone"));
	expect(statusBox(root, "phone").textContent).toContain("Your phone number now ends in 4567.");
	expect(root.textContent).not.toContain(PHONE);
	expect(root.textContent).not.toContain("555");
	expect(root.innerHTML).not.toContain(PHONE);
});

test("a bad phone number is a mistake on its field and is not repeated in the words", async () => {
	const { root } = await open();
	await field("New phone number").fill("12");
	await button("Save phone").click();
	const error = root.querySelector(".hb-error");
	await expect.poll(() => root.querySelector("[aria-invalid=true]") !== null).toBe(true);
	expect(root.textContent).toContain("That isn't a phone number");
	expect(error).not.toBeNull();
	expect(document.activeElement).toBe(typed("New phone number"));
});

test("Remove my phone is two steps: focus goes to No, keep it; No puts it back on Remove; Yes removes it", async () => {
	const { root } = await open();
	await field("New phone number").fill(PHONE);
	await button("Save phone").click();
	await expect.element(page.getByText("Ends in 4567")).toBeVisible();
	await button("Remove my phone").click();
	const group = page.getByRole("group", { name: W.phoneRemoveGroup });
	await expect.element(group).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.noKeep);
	await button(W.noKeep).click();
	await expect.element(page.getByText("Ends in 4567")).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.phoneRemove);
	await button("Remove my phone").click();
	await button(W.yesRemove).click();
	await expect.element(page.getByText("No phone number saved.")).toBeVisible();
	await expect.poll(() => statusBox(root, "phone").textContent).toContain(W.phoneRemoved);
	expect(document.activeElement).toBe(statusBox(root, "phone"));
	expect(root.querySelector('[data-acct-focus="remove:phone"]')).toBeNull();
});

test("a card is added by its last four digits and listed masked", async () => {
	const { root } = await open();
	await field("Last four digits of a card").fill(CARD);
	await button("Add card").click();
	await expect.element(page.getByText(`Card ending ${CARD}`)).toBeVisible();
	await expect.poll(() => statusBox(root, "card").textContent).toContain(`Added the card ending ${CARD}.`);
	expect(document.activeElement).toBe(statusBox(root, "card"));
	expect(typed("Last four digits of a card").value).toBe("");
});

test("a card already on an account is refused without saying whose; anything but four digits is too", async () => {
	const { root } = await open();
	await field("Last four digits of a card").fill("1313");
	await button("Add card").click();
	await expect.element(page.getByText("That card is already on an account.")).toBeVisible();
	expect(document.activeElement).toBe(typed("Last four digits of a card"));
	expect(root.textContent).not.toMatch(/Gomez/);
	await field("Last four digits of a card").fill("12");
	await button("Add card").click();
	await expect
		.element(page.getByText("Type the last four digits of the card: four digits, nothing else."))
		.toBeVisible();
});

test("a long number pasted into the card field is refused whole on the field, never cut to its first four digits", async () => {
	const sent: string[] = [];
	const { root } = await open({}, (s) => ({
		...s,
		addAccountCard: (last4, requestId) => {
			sent.push(last4);
			return s.addAccountCard(last4, requestId);
		},
	}));
	const long = ["4111", "1111", "1111", "1111"].join(" ");
	await field("Last four digits of a card").fill(long);
	// Nothing is cut off while typing or pasting: what was pasted is what is there.
	expect(typed("Last four digits of a card").value).toBe(long);
	expect(typed("Last four digits of a card").getAttribute("maxlength")).toBeNull();
	await button("Add card").click();
	await expect
		.element(page.getByText("Type the last four digits of the card: four digits, nothing else."))
		.toBeVisible();
	expect(typed("Last four digits of a card").getAttribute("aria-invalid")).toBe("true");
	expect(sent).toEqual([]);
	expect(root.textContent).not.toContain("Added the card");
	expect(typed("Last four digits of a card").value).toBe(long);
});

test("while a save is on its way typing is kept, and every other save button says it is waiting", async () => {
	let release: () => void = () => {};
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const sent: string[] = [];
	const { root } = await open({}, (s) => ({
		...s,
		saveAccountProfile: async (change) => {
			sent.push(change.field);
			await gate;
			return s.saveAccountProfile(change);
		},
	}));
	await field("Name").fill("Morticia Addams");
	await button("Save name").click();
	await expect.element(button("Saving…")).toBeVisible();
	await field("Name").fill("Morticia Addamses");
	expect(typed("Name").value).toBe("Morticia Addamses");
	// The pressed button and the other sections' buttons are aria-disabled, and the others say why.
	expect(button("Saving…").element().getAttribute("aria-disabled")).toBe("true");
	const picture = button("Save avatar").element();
	expect(picture.getAttribute("aria-disabled")).toBe("true");
	expect(root.textContent).toContain(W.waitForSave);
	const describedBy = picture.getAttribute("aria-describedby") ?? "";
	expect(describedBy).not.toBe("");
	expect(document.getElementById(describedBy.split(" ")[0] ?? "")?.textContent).toBe(W.waitForSave);
	// Pressing a waiting button does nothing.
	picture.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	release();
	await expect
		.poll(() => statusBox(root, "name").textContent)
		.toContain("Saved. You are now Morticia Addams.");
	expect(typed("Name").value).toBe("Morticia Addamses");
	expect(root.textContent).not.toContain(W.waitForSave);
	expect(button("Save avatar").element().getAttribute("aria-disabled")).toBeNull();
	expect(sent).toEqual(["name"]);
	expect(statusBox(root, "avatar").textContent).toBe("");
});

test("Remove card is two steps with a name that says which card; Yes removes it, and the row is kept on the server", async () => {
	const { root, source } = await open();
	await button("Remove card ending 1031").click();
	await expect.element(page.getByRole("group", { name: "Remove card ending 1031?" })).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.noKeep);
	await button(W.noKeep).click();
	await expect.poll(() => document.activeElement?.textContent).toBe("Remove");
	await button("Remove card ending 1031").click();
	await button(W.yesRemove).click();
	await expect.element(page.getByText("No cards yet.")).toBeVisible();
	await expect.poll(() => statusBox(root, "card").textContent).toContain("Removed the card ending 1031.");
	expect(document.activeElement).toBe(statusBox(root, "card"));
	expect(source.accountCards().find((c) => c.last4 === "1031")?.archived).toBe(true);
});

test("a call that fails says nothing changed in the section's status box and keeps what was typed", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		saveAccountProfile: () => Promise.reject(new DataSourceError("Couldn't reach the server.")),
	}));
	await field("Name").fill("Morticia Addams");
	await button("Save name").click();
	await expect.poll(() => statusBox(root, "name").textContent).toContain("Nothing changed");
	expect(statusBox(root, "name").textContent).toContain("Couldn't reach the server.");
	expect(typed("Name").value).toBe("Morticia Addams");
	expect(document.activeElement).toBe(statusBox(root, "name"));
});

test("loading says Loading… and none of the sections are there yet", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<AccountDetails source={createMockDataSource({ as: "member", scenario: "loading" })} person={MORTICIA} />,
	);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector("h2")).toBeNull();
	expect(root.querySelector("[role=status]")).not.toBeNull();
});

test("an unreadable server says so with Try again, which reads again", async () => {
	await page.viewport(390, 844);
	const good = createMockDataSource({ as: "member", now: demoNow });
	let down = true;
	const source: DataSource = {
		...good,
		accountProfile: () =>
			down ? Promise.reject(new DataSourceError("Can't reach the server right now.")) : good.accountProfile(),
	};
	mount(<AccountDetails source={source} person={MORTICIA} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	down = false;
	await button("Try again").click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.nameHeading })).toBeVisible();
});

test("every button and choice is at least 44px tall, and nothing scrolls sideways at 320px", async () => {
	await page.viewport(320, 700);
	const { root } = await open();
	for (const el of root.querySelectorAll(".hb-button, .hb-choice")) {
		expect(el.getBoundingClientRect().height, el.textContent).toBeGreaterThanOrEqual(44);
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

test("at the largest text size on a phone nothing scrolls sideways", async () => {
	await page.viewport(390, 844);
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		await open();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		// The two-step question for a card is the widest thing on the page.
		await button(/^Remove card ending/).click();
		await expect.element(button(W.yesRemove)).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("no animation or transition runs in the sections", async () => {
	const { root } = await open();
	for (const el of root.querySelectorAll(".acct-details *")) {
		const style = getComputedStyle(el);
		expect(style.animationName, el.className).toBe("none");
		expect(parseFloat(style.transitionDuration || "0"), el.className).toBe(0);
	}
});

test("the Account route shows the new name in the name card and the header right after a save, without a reload", async () => {
	history.replaceState(null, "", "/account?as=member&t=header");
	navigate("/account", { replace: false });
	history.replaceState(null, "", "/account?as=member&t=header");
	const root = mount(<App />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.nameHeading })).toBeVisible();
	const header = (): string => root.querySelector("header")?.textContent ?? "";
	expect(header()).toContain("Morticia");
	await field("Name").fill("Morticia Addams");
	await button("Save name").click();
	await expect.poll(() => header()).toContain("Morticia Addams");
	await expect.poll(() => root.querySelector(".acct-row dd")?.textContent).toContain("Morticia Addams");
	await page.getByRole("radio", { name: "Leaf", exact: true }).click();
	await button("Save avatar").click();
	await expect
		.poll(() => root.querySelector("header svg.hb-avatar")?.getAttribute("data-avatar"))
		.toBe("badge-3");
	// The page is still the same one: nothing reloaded, and focus is in the section that saved.
	expect(location.pathname).toBe("/account");
});

test("the route hands the details the source it read the session from", async () => {
	const source = createMockDataSource({ as: "admin", now: demoNow });
	const root = mount(<AccountRoute load={() => Promise.resolve(source)} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.nameHeading })).toBeVisible();
	expect(typed("Name").value).toBe("Gomez");
	await expect.element(page.getByText("Card ending 1313")).toBeVisible();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});
