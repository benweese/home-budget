import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { Gallery } from "../../src/Gallery.tsx";
import { mount } from "./render.tsx";

/** The name of a landmark made by `aria-labelledby`: the texts of the elements it points at, joined. */
function nameOf(el: Element, doc: Document): string {
	return (el.getAttribute("aria-labelledby") ?? "")
		.split(/\s+/)
		.map((id) => (doc.getElementById(id)?.textContent ?? "").trim())
		.join(" ")
		.trim();
}

const LANDMARKS = "section[aria-labelledby], form[aria-labelledby], [role='region'][aria-labelledby]";

test("every named landmark on the gallery has its own name (axe: landmark-unique), though a view is shown many times", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Component gallery" })).toBeVisible();
	const names = [...root.querySelectorAll(LANDMARKS)].map(
		(el) => `${el.tagName.toLowerCase()}:${nameOf(el, document)}`,
	);
	expect(names.length).toBeGreaterThan(60);
	const seen = new Set<string>();
	for (const name of names) {
		expect(seen.has(name), `two landmarks are named "${name}"`).toBe(false);
		seen.add(name);
	}
	// Every name is made of the view's own heading and then the state's caption.
	expect(names.some((n) => n.includes("Recently added Nothing added lately"))).toBe(true);
	expect(names.some((n) => n.includes("Needs you Items waiting, every kind"))).toBe(true);
});

test("every id on the gallery is used once (the repeated views must not share ids)", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Component gallery" })).toBeVisible();
	const ids = [...root.querySelectorAll("[id]")].map((el) => el.id);
	const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
	expect(dupes).toEqual([]);
});

test("each state of the dashboard has a visible caption, and its verdict in words", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Component gallery" })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-dash']");
	const states = [...(section?.querySelectorAll(".gallery-state") ?? [])];
	expect(states.map((s) => s.querySelector(".gallery-state-title")?.textContent)).toEqual([
		"You're okay, with Groceries over its week",
		"It's tight: one day below zero",
		"Not okay: a long stretch below zero",
		"Not okay: two stretches below zero",
		"Nothing to judge yet: no paycheck is set up",
		"Not okay: no paycheck is set up, but the account is below zero today",
		"Nothing to judge yet: the bank was never read",
		"Nothing to judge yet: only dry-run pulls have worked",
		"Nothing to judge yet: Partner's variant, the bank was never read",
		"Numbers that may be out of date",
		"Partner's variant (Reconcile unavailable)",
		"A dry-run setting with a failed pull",
		"Savings, Owed to family and the escrow target not set up",
	]);
	const verdicts = states.map((s) => s.querySelector(".hb-answer-heading")?.textContent.trim());
	expect(verdicts).toEqual([
		"You're okay",
		"It's tight",
		"Not okay",
		"Not okay",
		"Nothing to judge yet",
		"Not okay",
		"Nothing to judge yet",
		"Nothing to judge yet",
		"Nothing to judge yet",
		"You're okay",
		"You're okay",
		"You're okay",
		"You're okay",
	]);
	// The below-zero labels: one for the long stretch, two for the two stretches, none where it never goes below zero.
	const labels = states.map((s) => s.querySelectorAll(".dash-below-label").length);
	expect(labels).toEqual([0, 1, 1, 2, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
	// Each neutral state says what is missing, and an overdrawn account with no paycheck keeps its real reason.
	expect(states[4]?.textContent).toContain("No paycheck is set up yet");
	expect(states[5]?.textContent).toContain("Below zero 90 days from today on");
	expect(states[6]?.textContent).toContain("The bank hasn't been read yet");
	expect(states[7]?.textContent).toContain("No live bank pull has worked yet");
	expect(states[8]?.textContent).toContain("The bank hasn't been read yet");
	// Groceries is over its week in the first state, in words.
	expect(states[0]?.textContent).toContain("over");
});

test("the gallery names every state of the pages it holds (Recently added, Move money, Reconcile, Settings, Aliases, dashboard)", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Component gallery" })).toBeVisible();
	const count = (heading: string) =>
		root.querySelector(`section[aria-labelledby='${heading}']`)?.querySelectorAll(".gallery-state").length;
	expect(count("g-recent")).toBe(7);
	expect(count("g-move")).toBe(8);
	expect(count("g-reconcile")).toBe(17);
	expect(count("g-settings")).toBe(15);
	expect(count("g-aliases")).toBe(28);
	expect(count("g-dash")).toBe(13);
});

test("the Aliases states show every kind of catch and every answer of Try a bank line, each in words", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Component gallery" })).toBeVisible();
	const section = root.querySelector("section[aria-labelledby='g-aliases']");
	const text = section?.textContent ?? "";
	for (const words of [
		"Becomes Acorn Bakery.",
		"Another alias wins: Maple Fuel.",
		"Tied with another alias for a different merchant",
		"A money movement wins: mortgage payback.",
		"from the alias",
		"A money movement: mortgage payback.",
		"Two aliases tie for different merchants",
		"No alias fits.",
		"Paste a bank line to see what the aliases make of it.",
		"Needs fixing",
		"No aliases yet",
	]) {
		expect(text, words).toContain(words);
	}
	expect(text).toContain("It stops matching bank lines.");
	expect(text).toContain("The list may be out of date");
});

test("showing the gallery moves no focus, though several states have a status box", async () => {
	const root = mount(<Gallery />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Component gallery" })).toBeVisible();
	expect(root.contains(document.activeElement)).toBe(false);
});
