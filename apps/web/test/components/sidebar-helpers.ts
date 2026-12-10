import { expect } from "vitest";
import { page } from "vitest/browser";

/** Presses the header's Menu button (a phone, or any screen under 74rem) and waits for the panel to be open and drawn. */
export async function openPanel(root: HTMLElement): Promise<HTMLDialogElement> {
	await page.getByRole("button", { name: "Menu" }).click();
	await expect.poll(() => root.querySelector("dialog.site-panel")?.hasAttribute("open")).toBe(true);
	const dialog = root.querySelector("dialog.site-panel");
	if (!(dialog instanceof HTMLDialogElement)) throw new Error("no menu panel");
	await expect.poll(() => dialog.querySelector("nav[aria-label='Switch page'] a") !== null).toBe(true);
	return dialog;
}

/** True when the element is drawn (not display: none, not in a closed dialog or details). */
export const shown = (el: Element | null): boolean =>
	el !== null && el.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true });

/** The words of the links in a navigation landmark, in page order. */
export const linkTexts = (root: ParentNode, nav: string): (string | null)[] =>
	[...root.querySelectorAll(`nav[aria-label="${nav}"] a`)].filter(shown).map((a) => a.textContent);
