/** Words every page's Undo shares. A page's own words (what came back) sit in its `*-words.ts`. */
export const TOAST_WORDS = {
	/** The row was written to by someone (or another tab) after the change: putting the old values back would overwrite that. */
	changedSince: "It was changed again since, so nothing was put back.",
	/** The row is no longer there. */
	gone: "It isn't there any more, so nothing was put back.",
	/** The server refused the old values (they no longer pass its checks). */
	refused: "The old values are no longer allowed, so nothing was put back.",
	/** Said on a notice for a removal that keeps no way back. */
	noCopy: "Nothing is kept to bring it back.",
} as const;
