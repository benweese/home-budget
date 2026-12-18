/**
 * Every word the Sale events section says besides core's own (the rows' sentences, the per-field errors and the answers to a save).
 * Plain sentences, no money, no names but the ones passed in: never inline words in a component.
 */

export const SALE_EVENTS_WORDS = {
	heading: "Sale events",
	intro:
		"A sale event is a one-off sale with its own budget, like Black Friday. Write its #word in a purchase's note, or tick it under Tags, and the purchase draws the budget down. Going over is a heads-up, never a stop.",
	loadErrorTitle: "Couldn't load the sale events",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",

	// A row
	wordLabel: "Word",
	usedLabel: (name: string): string => `Share of the ${name} budget spent`,
	edit: "Edit",
	editLabel: (name: string): string => `Edit ${name}`,

	// The form
	add: "Add a sale event",
	addHeading: "Add a sale event",
	editHeading: (name: string): string => `Change ${name}`,
	nameLabel: "Name",
	nameHint: "Like Black Friday.",
	tagLabel: "Word to tag purchases with",
	tagHint:
		"Letters and hyphens only, like black-friday. A purchase whose note has #black-friday draws this budget down. It can't change after you save.",
	startLabel: "First day",
	endLabel: "Last day",
	budgetFieldLabel: "Budget",
	budgetHint: "Dollars and cents, like 400.00.",
	save: "Save sale event",
	saving: "Saving…",
	savingLabel: "Saving the sale event",
	cancel: "Cancel",

	// What a press says
	working: "Saving the sale event…",
	created: (name: string): string => `${name} is added.`,
	edited: (name: string): string => `${name} is changed.`,
	same: "That is already how it is saved. Nothing changed.",
	refusedTitle: "That sale event can't be saved",
	refusedBody: "Fix the field marked below and save again.",
	goneTitle: "That sale event is gone",
	staleTitle: "It changed first",
	problemTitle: "Nothing changed",
} as const;
