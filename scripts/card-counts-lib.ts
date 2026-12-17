/**
 * Dashboard tests that count cards with a number typed into the test (`querySelectorAll(".grid-stack-item")` then
 * `toHaveLength(10)`). The number is how many cards a default dashboard has today; add a widget and every such test
 * breaks for a reason that has nothing to do with what it checks. The fix is to derive the number (from the layout
 * functions in core) and not to type it.
 *
 * This is a ratchet: the tests that already do it are listed in the test with how many literals each holds. A new
 * literal fails; so does a fixed one that is still listed (lower the list). A count of 0 is "none", not a card count.
 *
 * It is a line scan, so it is leaky on purpose: a call Prettier wrapped over several lines, `[...querySelectorAll()]`,
 * and a count read into a variable first are not seen. It catches the usual form, which is how the 7 below were typed.
 */

export interface Literal {
	readonly line: number;
	readonly selector: string;
	readonly count: number;
}

/** The selectors that stand for "one dashboard card" or "one of its controls". */
export const CARD_SELECTORS = [
	".grid-stack-item",
	".dash-edit-select",
	"[data-arrange-bar]",
	".dash-tile",
	".dash-w",
	"[data-edit-hide]",
] as const;

const escapeForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Lines like `expect(root.querySelectorAll(".dash-tile")).toHaveLength(4)` (also `.length).toBe(4)`), one entry each. */
export function hardCodedCardCounts(text: string): Literal[] {
	const found: Literal[] = [];
	for (const [i, line] of text.split("\n").entries()) {
		for (const selector of CARD_SELECTORS) {
			// eslint-disable-next-line security/detect-non-literal-regexp -- the selector is escaped
			const pattern = new RegExp(
				`querySelectorAll\\(["'\`]${escapeForRegExp(selector)}["'\`]\\)\\)?(?:\\.length\\)\\.toBe|\\)\\.toHaveLength|\\.toHaveLength)\\((\\d+)\\)`,
			);
			const count = pattern.exec(line)?.[1];
			if (count !== undefined && Number(count) > 0)
				found.push({ line: i + 1, selector, count: Number(count) });
		}
	}
	return found;
}
