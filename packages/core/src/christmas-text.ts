/** How the Christmas pages read typed words: shared by the gift list and the other Christmas lists. */

const NOT_PLAIN_TEXT = /[\p{C}\p{Zl}\p{Zp}]/u;

/** Spaces trimmed and runs of whitespace made one: the page does it and the Worker does it again. */
export const tidyChristmasText = (text: string): string => text.trim().replace(/\s+/g, " ");

/** Tidies typed words and checks them: the cleaned `text`, or the `problem` to show (`empty` is the words for a blank). */
export function plainText(
	text: string,
	max: number,
	empty: string,
): { readonly text: string } | { readonly problem: string } {
	const tidy = tidyChristmasText(text);
	if (tidy === "") return { problem: empty };
	if (NOT_PLAIN_TEXT.test(tidy)) return { problem: "Use plain letters, numbers and punctuation." };
	if (tidy.length > max) return { problem: `Use at most ${String(max)} characters.` };
	return { text: tidy };
}
