/** Every word the envelope charges page says that the view model (core's `envelopeCharges`) does not already say. */
export const CHARGES_WORDS = {
	/** The h1 until the envelope is read. */
	loadingTitle: "Envelope",
	notFoundTitle: "Envelope not found",
	/** Why the page can't be read. */
	loadError: "Couldn't load this envelope",
	loadErrorMessage: "Check the connection and try again.",
	/** The link out of a not-found page: the Envelopes page is in the Menu, so this is only a shortcut. */
	toEnvelopes: "See all envelopes",
	previous: "Previous week",
	next: "Next week",
	weekGroup: "Week",
	nextReason: "This is the latest week.",
	counted: "Counted",
	countedFund: "Money in and out",
	countedIntro: "These are the lines in the totals above.",
	notCounted: "Not counted",
	notCountedIntro: "These are in this period but not in the totals above.",
	/** The visually hidden words before an amount, so the sign and the colour are not all that says which way it went. */
	moneyOut: "Money out: ",
	moneyIn: "Money in: ",
	heldBack: (text: string) => `The forecast still holds back ${text} for it.`,
	/** The admin's Undo on a fund's correction (MR-138). */
	undo: "Undo",
	undoLabel: (name: string, day: string): string => `Undo ${name} on ${day}`,
	undoing: "Undoing…",
	undoNotReread: "The list couldn't be read again just now. Reload the page to see it.",
	undoFailed: "Couldn't reach the server, so nothing changed. Try again.",
	/** For another person's private envelope. */
	privateTitle: "A private envelope",
	privateBody: (maker: string | undefined) =>
		maker === undefined
			? "Only the person who made this envelope can see its name and what is charged to it. The totals are the household's."
			: `${maker} made this envelope private. Only ${maker} can see its name and what is charged to it. The totals are the household's.`,
} as const;
