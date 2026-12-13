/**
 * Every word "Tidy up with Bob" says on the Aliases page besides core's own (the plan's lines, the refusals' reasons and the
 * server's resting and error words, which come through as they are). Plain sentences, none over 25 words, no money: never
 * inline words in a component. A word that takes a name or a number is a function of it.
 */

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
const listOf = (words: readonly string[]): string =>
	words.length <= 2 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;

export const TIDY_WORDS = {
	/** The change notice after a tidy (what it was about, and why it has no Undo). */
	toastSubject: "the tidy-up",
	cantUndo:
		"Merged rows are archived and the bank names it added stay; change them on the list if you need to.",
	heading: "Tidy up with Bob",
	intro:
		"Bob can read your alias names, and bank names no alias catches yet. He suggests which are the same place, so each place has one alias.",
	sends:
		"What is sent to Bob's model: alias names and their bank spellings, and recent bank names no alias catches. No amounts, no people, no envelopes, and nothing tied to a private envelope.",
	onlyProposes:
		"Bob only suggests. Nothing changes until you tick a group and confirm. The suggestions are not saved anywhere: they stay in this page until you leave it.",
	allowance: "It uses the same daily allowance as Ask Bob.",
	start: "Tidy up with Bob",
	tryAgain: "Try again",
	close: "Close",

	running: "Bob is reading the aliases. This can take up to a minute.",
	runningNext: "Bob is reading the next batch. This can take up to a minute.",
	restingTitle: "Bob is resting",
	unavailableTitle: "Bob can't help right now",
	junkTitle: "Bob's answer couldn't be used",
	unreachableTitle: "Couldn't reach the server",
	unreachable: "Couldn't reach the server, so nothing was changed. Try again.",
	snapshotUnreadable:
		"Couldn't read the alias list to describe the suggestions. Nothing was changed. Try again.",

	nothingTitle: "Nothing to tidy",
	nothingBody: "Bob found no aliases or bank names in this batch that are the same place.",
	nothingLeft: "No suggestions are left in this batch.",
	nextBatch: "Run again for the next batch",
	allDone: "That was the last batch.",

	proposalsTitle: (groups: number): string => `Bob suggests ${plural(groups, "group", "groups")}`,
	proposalsLead:
		"Tick the groups that really are one place, fix the name if it needs it, then apply. Skip any that are wrong.",
	batchLine: (looked: number, remaining: number): string =>
		remaining === 0
			? `Bob looked at ${plural(looked, "name", "names")}, the last of them.`
			: `Bob looked at ${plural(looked, "name", "names")}. ${plural(remaining, "more is", "more are")} left for another batch.`,
	batchMore: "When you are done with these, run again for the next batch.",
	dropped: (n: number): string =>
		`Bob also suggested ${plural(n, "group", "groups")} that didn't check out, and ${n === 1 ? "it was" : "they were"} thrown away.`,
	tickAll: "Tick every group",
	untickAll: "Untick every group",
	apply: "Apply the ticked groups",
	applyReason: "Tick at least one group first.",
	throwAway: "Throw these suggestions away",

	groupHeading: (n: number, of: number): string => `Group ${String(n)} of ${String(of)}`,
	merge: "Merge these",
	mergeSeen: (name: string): string => name,
	nameLabel: "Name for this place",
	nameHint: "The one alias will have this name.",
	membersLabel: "In this group",
	aliasMember: (
		merchant: string,
		match: string,
		envelope: string,
		owner: string,
		cardPayment: boolean,
	): string =>
		`Alias "${merchant}" (Match: ${match}). Envelope: ${envelope}. Owner: ${owner}.${cardPayment ? " Card payment." : ""}`,
	goneMember: "An alias that is already gone",
	bankMember: (name: string): string => `Bank name "${name}"`,
	onlyBank: "Only bank names, so ticking this makes a new alias.",
	factsNote: "The envelope and owner of each alias come from your own list. They were not sent to Bob.",
	disagreeTitle: (fields: readonly string[]): string => `These disagree on ${listOf(fields)}`,
	disagreeBody: (fields: readonly string[], envelope: string, owner: string): string => {
		const gives = [
			...(fields.includes("envelope") ? [`envelope ${envelope}`] : []),
			...(fields.includes("owner") ? [`owner ${owner}`] : []),
		];
		return [
			...(gives.length > 0
				? [
						`If you merge them, the alias gets ${listOf(gives)}. That is the choice most of them share, and a tie goes to the alias with the shortest Match.`,
					]
				: []),
			...(fields.includes("card payment")
				? ["An alias with another Card payment setting stays as its own row."]
				: []),
			"This group is not ticked. Check it, then tick it yourself.",
		].join(" ");
	},
	tickAllHeld: (n: number): string =>
		`${plural(n, "group that disagrees is", "groups that disagree are")} left unticked by this button. Tick ${n === 1 ? "it" : "them"} yourself.`,
	cantApply: (reason: string): string => `Can't be applied as it is: ${reason}`,
	skip: "Skip this group",
	skipLabel: (name: string): string => `Skip this group: ${name}`,
	skipped: "Skipped.",

	checking: "Checking the ticked groups against the alias list.",
	confirmHeading: "Check before applying",
	confirmSummary: (archives: number, spellings: number, creates: number): string => {
		const parts = [
			`archive ${plural(archives, "alias", "aliases")}`,
			`add ${plural(spellings, "spelling", "spellings")}`,
			...(creates > 0 ? [`make ${plural(creates, "new alias", "new aliases")}`] : []),
		];
		return `This will ${parts.join(", ")}.`;
	},
	confirmNothing: "None of the ticked groups can be applied as they are, so nothing will change.",
	confirmEarlier: "Earlier entries are not changed. Only the alias list is.",
	confirmCountHeading: (groups: number): string => `${plural(groups, "group", "groups")} will be applied`,
	confirmRefusedHeading: "These can't be applied and will be left alone",
	confirmGroup: (name: string): string => name,
	confirmYes: "Yes, tidy these groups",
	confirmYesOne: "Yes, tidy this group",
	back: "Go back",

	applying: (at: number, of: number): string => `Tidying group ${String(at)} of ${String(of)}.`,
	appliedTitle: "Tidy-up finished",
	appliedTitleProblem: "Tidy-up finished, with some groups left undone",
	appliedSummary: (done: number, archives: number, spellings: number, creates: number): string => {
		const parts = [
			`${plural(archives, "alias", "aliases")} archived`,
			`${plural(spellings, "spelling", "spellings")} added`,
			...(creates > 0 ? [`${plural(creates, "new alias", "new aliases")} made`] : []),
		];
		return `${plural(done, "group", "groups")} done: ${parts.join(", ")}.`;
	},
	nothingDone: "No group was applied.",
	outcomeDone: (name: string, archives: number, spellings: number, created: boolean): string =>
		`${name}: done. ${plural(archives, "alias", "aliases")} archived, ${plural(spellings, "spelling", "spellings")} added${created ? ", one new alias made" : ""}.`,
	outcomePartial: (name: string, reason: string, leftover: readonly string[]): string =>
		`${name}: merged, but ${leftover.length === 0 ? "the name was not saved" : `the bank names were not added: ${leftover.map((n) => `"${n}"`).join(", ")}`}. ${reason} The group is still listed above, so you can try again.`,
	outcomeFailed: (name: string, reason: string): string => `${name}: not done. ${reason}`,
	outcomeNotTried: (name: string): string =>
		`${name}: not tried, because a step before it failed. It is still ticked.`,
	problemBanner: "Fix what is listed below on the Aliases list, or run the tidy-up again.",
	moreLeft: "More groups are still waiting above.",
	reachedEnd: "The rest of the aliases are unchanged.",
	unreachableMidway: "Couldn't reach the server. Check the Aliases list before trying again.",
} as const;

/** The reason a refused merge gives, as one sentence (core's words end with a full stop already). */
export function reasonSentence(reason: string): string {
	const text = reason.trim();
	if (text === "") return "It was refused.";
	return /[.!?]$/.test(text) ? text : `${text}.`;
}
