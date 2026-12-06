/**
 * Core's "Lowest day ahead: $364.95 on Mon Dec 14" in the three pieces the page draws: the label (on a line of its own),
 * the amount and the day (each kept whole when the line wraps). A sentence that doesn't have that shape comes back whole
 * as the label, so nothing is ever dropped.
 */
export function lowestLine(text: string): { label: string; amount: string; day: string } {
	const colon = text.indexOf(": ");
	const on = text.lastIndexOf(" on ");
	if (colon === -1 || on <= colon + 1) return { label: text, amount: "", day: "" };
	return { label: text.slice(0, colon + 1), amount: text.slice(colon + 2, on), day: text.slice(on + 1) };
}
