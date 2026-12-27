/**
 * The words of Find and fix (MR-180), in one place so a test can hold them and a page never writes its own. Plain English, no
 * jargon; an amount is never in a sentence made here (the page draws it with its sign and colour).
 */

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** Find and fix's fixed words. */
export const FIND_WORDS = {
	/** The Ledger's button, and the panel's own title. */
	button: "Find and fix",
	title: "Find and fix",
	intro:
		"Search every line, old ones too, then put the lines you pick in one envelope. Only the envelope changes: no amount, day or lock.",
	close: "Close",
	searchLabel: "Find lines",
	q: { label: "Words in the note or the merchant", hint: "Every word has to be there." },
	tag: { label: "Tags", hint: "Like #bfund or #xmas. A line with any one of them matches." },
	from: { label: "From day" },
	to: { label: "To day" },
	envelope: { label: "Envelope" },
	direction: { label: "Money" },
	search: "Search",
	searching: "Searching…",
	loadErrorTitle: "Couldn't search",
	showMore: "Show more lines",
	loadingMore: "Loading more lines…",
	moreFailed: "Couldn't load more lines. Try again.",
	none: "No lines match. Try fewer words, a wider range of days, or a different envelope.",
	cannotFix: "Can't be fixed here:",
	selectNone: "None of the lines shown can be fixed here.",
	apply: {
		title: "Put them in an envelope",
		label: "Envelope for the lines picked",
		pick: "Pick an envelope",
		noEnvelope: "No envelope",
		missing: "Pick an envelope first, or No envelope.",
		review: "Review the change",
		hint: "Only envelopes that covered the day of every line are listed first. One that covered only some of them says how many; the others are skipped.",
	},
	applying: "Fixing the lines…",
	undoing: "Putting them back…",
	undo: "Undo this batch",
	undoHint: "Good for 30 minutes, and only for a line nobody has changed since.",
	skippedTitle: "Skipped",
	resultTitle: "Result",
	dismiss: "Done",
	unreachable: "Couldn't reach the server, so nothing was fixed. Try again.",
	undoUnreachable: "Couldn't reach the server, so nothing was undone. Try again.",
	staleList: "The list below may be out of date. Search again to read it fresh.",
} as const;

/** "42 lines found", "1 line found", "No lines found"; with a page cut short, "showing 50". */
export function resultsHeading(total: number, shown: number): string {
	if (total === 0) return "No lines found";
	return shown < total
		? `${plural(total, "line", "lines")} found, showing ${String(shown)}`
		: `${plural(total, "line", "lines")} found`;
}

/** The live count of what is picked: "3 lines picked". */
export const pickedCount = (n: number): string => `${plural(n, "line", "lines")} picked`;

/** "Select all 12 shown". */
export const selectAllLabel = (n: number): string => `Select all ${String(n)} shown`;

/** The hint under Select all when some of the lines shown can't be fixed here. */
export const cannotCount = (n: number): string =>
	`${plural(n, "line shown can't", "lines shown can't")} be fixed here, so ${n === 1 ? "it has" : "they have"} no box.`;
