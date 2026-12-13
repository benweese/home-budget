/**
 * Every word the Tags page says besides core's own (the list's counts and problems, the form's per-field errors). Plain sentences, no
 * sentence over 25 words, no money, no names but the ones passed in: never inline words in a component. A word that takes a name or a
 * number is a function of it.
 */

export const TAGS_WORDS = {
	title: "Tags",
	intro:
		"The tags on this list are the ones the household chose on purpose, like bill or subscription. A note still writes them as #tag, so splits and the bank import keep working.",
	forAdminTitle: "This page is for the admin",
	forAdminBody: "It isn't available to you. You can still pick tags when you add or change a transaction.",
	loadErrorTitle: "Couldn't load the page",
	unreadable: "Can't load the Tags page right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",

	// Undo after a save or an archive (the change notice's own words)
	undoneSave: (name: string) => `${name} is back as it was.`,
	undoneCreate: (name: string) => `${name} is archived. Its name stays on the list, under Archived.`,
	undoneArchive: (name: string) => `${name} is back on the list.`,
	undoneRestore: (name: string) => `${name} is archived again.`,

	// The list
	listHeading: "The list",
	filterLabel: "Find a tag (name, label or note)",
	showLegend: "Show",
	showAll: "All",
	showFixing: "Needs fixing",
	showArchivedChoice: "Archived",
	showProblems: "Show the ones that need fixing",
	noneFixing: "Nothing needs fixing.",
	noneFixingMatching: "Nothing that matches needs fixing.",
	noneArchived: "No tag is archived.",
	noneArchivedMatching: "No archived tag has those words.",
	allArchived: "Every tag is archived. Show them to restore one.",
	showArchivedButton: "Show archived tags",
	showAllButton: "Show all",
	showAllMatching: "Show all that match",
	noneShown: "No tag has those words.",
	clearFilter: "Clear the search",
	listCaption: "Tags, with their labels and what each is for",
	back: "Back to the list",
	editingNow: "Editing now",
	savedNow: "Saved now",
	actionsHeader: "Actions",
	tagTerm: "Tag",
	labelTerm: "Label",
	noteTerm: "Note",
	statusTerm: "Status",
	noNote: "No note",
	add: "Add a tag",
	emptyTitle: "No tags yet",
	emptyBody:
		"Add the words you want to use on purpose, like bill, subscription or gift. Then they show up as choices when you add or change a transaction.",
	needsFixing: "Needs fixing",
	staleTitle: "The list may be out of date",
	staleBody: "It couldn't be read again just now. Try again to see what is saved.",
	tryAgain: "Try again",

	// One row
	edit: "Edit",
	archive: "Archive",
	restore: "Restore",
	yesArchive: "Yes, archive it",
	noKeep: "No, keep it",
	archiving: "Archiving…",
	restoring: "Restoring…",

	// The form
	moreHeading: "Archive or restore this tag",
	moreHintListed:
		"Archive takes it out of the pickers. Notes that already say it keep their meaning, and it can be restored. Save any change first: archiving closes this form.",
	moreHintArchived:
		"This tag is archived: it is not offered in the pickers, and notes that say it still read it. Restore puts it back. Save any change first.",
	formAddHeading: "New tag",
	formEditHeading: "Change a tag",
	nameLabel: "Name",
	nameHint:
		"Lowercase letters and hyphens, like bill or eating-out. Notes write it as #name. Leave out the #.",
	nameFixedHint:
		"A tag's name can't change, because notes already write it. Change the label, or archive this tag and add a new one.",
	labelLabel: "Label",
	labelHint: "The words people read, like Subscription.",
	noteLabel: "Note",
	noteHint: "Optional. It says what the tag is for. It is for the admin; the app doesn't read it.",
	save: "Save tag",
	saving: "Saving…",
	savingLabel: "Saving tag",
	cancel: "Cancel",

	// Words in notes that aren't on the list
	unlistedHeading: "Used in notes, not on the list",
	unlistedIntro:
		"These words are in notes but aren't on the tag list, so they are still plain text. Add the ones you mean to keep.",
	unlistedAdd: "Add to the tag list",
	unlistedListLabel: "Words used in notes that are not on the tag list",

	// What a press says (in the status box)
	workingSave: "Saving…",
	refusedTitle: "Nothing was saved",
	refusedBody: "Fix the fields marked below, then save again.",
	problemTitle: "Nothing changed",
	goneTitle: "Already gone",
	staleNoticeTitle: "That tag changed",
	archivedBody: "It is out of the pickers. Notes that say it keep their meaning. Restore it any time.",
	restoredBody: "It is back in the pickers.",

	editLabel: (tag: string): string => `Edit ${tag}`,
	archiveLabel: (tag: string): string => `Archive ${tag}`,
	restoreLabel: (tag: string): string => `Restore ${tag}`,
	archiveQuestion: (tag: string): string =>
		`Archive ${tag}? It leaves the pickers. Notes that say it keep their meaning, and you can restore it.`,
	archiveGroup: (tag: string): string => `Archive ${tag}?`,
	saved: (tag: string): string => `Saved ${tag}.`,
	archived: (tag: string): string => `Archived ${tag}.`,
	archivedSame: (tag: string): string => `${tag} was already archived. Nothing changed.`,
	restored: (tag: string): string => `Restored ${tag}.`,
	restoredSame: (tag: string): string => `${tag} was already on the list. Nothing changed.`,
} as const;

/** One of core's problem phrases as a sentence: a capital letter first and a full stop last, whatever it had. */
export function sentence(phrase: string): string {
	const text = phrase.trim();
	if (text === "") return "";
	const first = text.charAt(0).toUpperCase() + text.slice(1);
	return /[.!?]$/.test(first) ? first : `${first}.`;
}
