/**
 * The two snapshots the pages read, built from the household's rows: Partner's (`PartnerSnapshot`) and the
 * dashboard's (`DashboardSnapshot`, Partner's plus its own facts). Both are exactly core's plain-JSON types, so the
 * page hands them straight to core's view models; the Worker only loads rows, maps them (`model.ts`) and applies who
 * may see what (`privacy.ts`). No money rule lives here.
 *
 * Who sees what: a private envelope reaches everyone but its creator as an opaque id, the name `Private`, no tag and
 * `#private` in notes (same as every read route). The trust account is not in either snapshot. A Member's snapshot
 * carries the small pull facts only (`memberFreshness`: the last live run's time and one `trouble` flag): no mode, no
 * login state, no bank day, no last good pull of any kind, no last failure. Settings problems go to the Admin only.
 * The admin's phone number never leaves its Settings row: both roles get the ready-made text-message link.
 */

import {
	avatarOf,
	cleanDashboardLayout,
	layoutForRole,
	cleanDashboardOrder,
	entriesForSnapshot,
	HOUSEHOLD,
	memberFreshness,
	withTagAliases,
	type DashboardSnapshot,
	type Envelope,
	type FreshnessFacts,
	type FreshnessInput,
	type JobHealthFacts,
	type LedgerEntryFacts,
	type LedgerSnapshot,
	type MemberFreshnessFacts,
	type PartnerPerson,
	type PartnerSnapshot,
	type StoredLayout,
	type TagVocabulary,
} from "@home-budget/core";
import { SETTING_KEYS, settingCentsHistory, type HouseholdSettings } from "../db/settings.ts";
import { addedFactsOf } from "./added.ts";
import type { Clock, Viewer } from "./env.ts";
import type { Household } from "./load.ts";
import { familyLoanMovesOf, forecastInput } from "./model.ts";
import { hiddenNameOf, isHiddenClosedPlan, privacyFor, type Privacy } from "./privacy.ts";
import type { JobHealthRecord } from "./reconcile-data.ts";

/** The loaded rows a page snapshot is built from. */
export interface SnapshotInput {
	readonly household: Household;
	readonly clock: Clock;
	readonly viewer: Viewer;
	readonly settings: HouseholdSettings;
	readonly jobHealth: JobHealthRecord;
	/**
	 * Ids of entries with an audit line after the one that made them (`loadChangedEntryIds`). Hand it in for the two
	 * page reads: the snapshot then carries `added` (the facts "Recently added" reads). Left out for a write's own
	 * check, which doesn't need them.
	 */
	readonly changedEntryIds?: ReadonlySet<string>;
}

const epoch = (moment: string | null | undefined): number | undefined => {
	if (moment === null || moment === undefined) return undefined;
	const ms = Date.parse(moment);
	return Number.isNaN(ms) ? undefined : ms;
};

/** Everything the Worker knows about the pulls, as the Admin sees it. */
function fullPullFacts(input: SnapshotInput): FreshnessFacts {
	const { jobHealth, settings } = input;
	const row = jobHealth.row;
	const live = epoch(row?.lastGoodLiveRunAt);
	const good = epoch(row?.lastGoodPullAt);
	return {
		mode: settings.reconcileMode,
		needsReauth: row?.needsRelogin ?? false,
		...(live === undefined ? {} : { lastLiveOkAt: live }),
		...(good === undefined ? {} : { lastGoodPullAt: good }),
		...(jobHealth.checkingBankUpdatedOn === undefined ? {} : { bankDate: jobHealth.checkingBankUpdatedOn }),
	};
}

/** What the bank pulls look like, as the numbers' freshness is judged: all of it for an Admin, the small shape for a Member. */
function pullFacts(input: SnapshotInput): FreshnessInput {
	const facts = fullPullFacts(input);
	if (input.viewer.role === "admin") return facts;
	const { clock, settings } = input;
	return memberFreshness(facts, clock.now, clock.today, settings.timeZone);
}

/** The dashboard's job-health line also knows when the last pull failed (Admin only). */
function jobHealthFacts(input: SnapshotInput): JobHealthFacts | MemberFreshnessFacts {
	const facts = pullFacts(input);
	if ("trouble" in facts) return facts;
	const failed = epoch(input.jobHealth.row?.lastErrorAt);
	return { ...facts, ...(failed === undefined ? {} : { lastFailedAt: failed }) };
}

/**
 * Every envelope, and each person's tag and the household's: the tags before the viewer's privacy applies. The
 * Admin's Settings check reads this, so a private envelope's tag never counts as "nothing is tagged".
 */
function everyTag(household: Household): TagVocabulary {
	return {
		envelopes: household.envelopes.map((e) => ({ tag: e.tag, envelopeId: e.id })),
		owners: [
			...household.people.map((p) => ({ tag: p.tag, ownerId: p.id })),
			{ tag: HOUSEHOLD, ownerId: HOUSEHOLD },
		],
		...(household.debtTags.length === 0 ? {} : { debts: household.debtTags }),
	};
}

/**
 * The tags a note may use: every envelope the viewer may see, and each person's tag and the household's, with the
 * other spellings from the `tag_aliases` Setting beside their tags (a hidden envelope's tag, and any spelling of it, never gets here).
 */
function vocabularyFor(household: Household, privacy: Privacy, settings: HouseholdSettings): TagVocabulary {
	// The spellings go onto the whole vocabulary first: a spelling that repeats a hidden envelope's tag is then a clash and
	// is skipped, so it can't put that tag's text in the viewer's list. Only then do hidden envelopes drop out.
	const all = withTagAliases(everyTag(household), settings.tagAliases).vocabulary;
	return {
		envelopes: all.envelopes.filter((e) => !privacy.hides(e.envelopeId)),
		owners: all.owners,
		...(all.debts === undefined ? {} : { debts: all.debts }),
	};
}

const peopleOf = (household: Household): PartnerPerson[] =>
	household.people.flatMap((p) =>
		p.role === null ? [] : [{ id: p.id, name: p.name, role: p.role, avatar: avatarOf(p.avatar) }],
	);

/**
 * Another person's private envelope as the viewer may know it: an opaque id and the name `Private` (`Private plan` for a plan). A
 * closed private plan still has to be in the list (the forecast reads it: closed, it holds nothing), but the day it was closed is its
 * owner's: the day it began stands in, which closes it from the first day and so holds nothing either.
 */
const masked = (envelope: Envelope, privacy: Privacy): Envelope => {
	if (!privacy.hides(envelope.id)) return envelope;
	// A fund's corrections carry notes (MR-138) and its goal an amount, a day and a pace (MR-320): neither goes with a masked envelope.
	// eslint-disable-next-line @typescript-eslint/no-unused-vars -- taken out of the copy on purpose
	const { corrections: _notes, goal: _goal, ...rest } = envelope;
	const hidden = {
		...rest,
		id: privacy.id(envelope.id),
		name: hiddenNameOf(envelope),
		tag: privacy.id(envelope.id),
	};
	return isHiddenClosedPlan(privacy, envelope) && envelope.cadence.kind === "custom"
		? { ...hidden, closedOn: envelope.cadence.start }
		: hidden;
};

/** Nothing hidden: only for deciding what to store (a note that holds another person's private tag), never for an answer. */
const OPEN: Privacy = {
	hides: () => false,
	id: (id) => id,
	note: (note) => note,
	entryNote: (_id, note) => note,
	entryHidden: () => false,
};

/**
 * `masked: false` is for deciding what to store (see {@link OPEN}); `whole: true` keeps every entry, however old, instead of the
 * pages' window (`entriesForSnapshot`): only the admin's Find and fix reads it (MR-180), so an old locked line is found and
 * fixed by the same rules as a recent one. Never for a page's answer.
 */
export interface SnapshotOptions {
	readonly masked?: boolean;
	readonly whole?: boolean;
}

/** The "Can I spend this?" page's data, masked for the viewer; also what Bob and Discord read. */
export function partnerSnapshotOf(input: SnapshotInput, options: SnapshotOptions = {}): PartnerSnapshot {
	const { household, clock, viewer, settings } = input;
	const privacy = options.masked === false ? OPEN : privacyFor(household, viewer);
	// `forecastInput` also throws 409 `balance_unknown` when the bank hasn't reported checking yet.
	const ledger = forecastInput(household, clock.today, settings);
	return {
		viewerId: viewer.id,
		people: peopleOf(household),
		timeZone: settings.timeZone,
		cushionCents: settings.cushionCents,
		...(settings.sanityCapCents === undefined ? {} : { sanityCapCents: settings.sanityCapCents }),
		salesTaxPlace: settings.salesTaxPlace,
		...(settings.adminSmsLink === undefined ? {} : { adminSmsLink: settings.adminSmsLink }),
		freshness: pullFacts(input),
		tagVocabulary: vocabularyFor(household, privacy, settings),
		...(input.changedEntryIds === undefined
			? {}
			: {
					added: addedFactsOf({
						entries: household.entries,
						viewer,
						now: clock.now,
						changed: input.changedEntryIds,
					}),
				}),
		ledger: {
			openingCents: ledger.openingCents,
			recurring: ledger.recurring,
			...(ledger.mortgageMonthly === undefined ? {} : { mortgageMonthly: ledger.mortgageMonthly }),
			...(ledger.overrides === undefined || ledger.overrides.length === 0
				? {}
				: { overrides: ledger.overrides }),
			...(ledger.plannedCosts === undefined ? {} : { plannedCosts: ledger.plannedCosts }),
			// Only the entries the pages can read (`entriesForSnapshot`): a year of history is most of the response.
			entries: (options.whole === true
				? ledger.entries
				: entriesForSnapshot(ledger.entries, clock.today, ledger.envelopes)
			).map((e) => ({
				...e,
				note: privacy.entryNote(e.id, e.note),
				parts: e.parts.map((p) => ({ ...p, envelopeId: privacy.id(p.envelopeId) })),
			})),
			envelopes: ledger.envelopes.map((e) => masked(e, privacy)),
			moves: ledger.moves.map((m) => ({ ...m, from: privacy.id(m.from), to: privacy.id(m.to) })),
		},
	};
}

/** The Settings problems the Admin's warnings list: what reading the rows found, and the tag spellings that clash. */
function settingsProblemsOf(input: SnapshotInput): string[] {
	const { household, settings } = input;
	return [...settings.settingsProblems, ...withTagAliases(everyTag(household), settings.tagAliases).problems];
}

/** The viewer's own saved order of the dashboard's cards: only known cards, each once; none when nothing usable is stored. */
function dashboardOrderOf(input: SnapshotInput): readonly string[] {
	const stored = input.household.people.find((p) => p.id === input.viewer.id)?.dashboardOrder;
	if (stored === undefined || stored === null) return [];
	try {
		return cleanDashboardOrder(JSON.parse(stored));
	} catch {
		return [];
	}
}

/** The viewer's own saved layouts of the dashboard: only what core reads as usable; none when nothing is. */
function dashboardLayoutOf(input: SnapshotInput): StoredLayout {
	const stored = input.household.people.find((p) => p.id === input.viewer.id)?.dashboardLayout;
	if (stored === undefined || stored === null) return {};
	try {
		return layoutForRole(cleanDashboardLayout(JSON.parse(stored)), input.viewer.role);
	} catch {
		return {};
	}
}

/** The dashboard's data: {@link partnerSnapshotOf} plus the dashboard's own facts. */
export function dashboardSnapshotOf(input: SnapshotInput, options: SnapshotOptions = {}): DashboardSnapshot {
	const { household } = input;
	const order = dashboardOrderOf(input);
	const layout = dashboardLayoutOf(input);
	const problems = input.viewer.role === "admin" ? settingsProblemsOf(input) : [];
	const savings = household.accounts.find((a) => a.role === "savings");
	const savedAt = epoch(savings?.asOf);
	const familyLoanMoves = familyLoanMovesOf(household);
	return {
		...partnerSnapshotOf(input, options),
		freshness: jobHealthFacts(input),
		escrow: settingCentsHistory(household.settingRows, SETTING_KEYS.escrow),
		...(savings?.balanceCents == null || savedAt === undefined
			? {}
			: { savings: { cents: savings.balanceCents, asOfAt: savedAt } }),
		familyLoanOwed:
			household.familyLoanDebt === undefined
				? []
				: [{ from: household.familyLoanDebt.balanceAsOf, cents: household.familyLoanDebt.balanceCents }],
		...(input.viewer.role !== "admin" || input.settings.backupFundTargetCents === undefined
			? {}
			: { backupFundTargetCents: input.settings.backupFundTargetCents }),
		...(household.familyLoanDebt === undefined ? {} : { familyLenderName: household.familyLoanDebt.name }),
		...(familyLoanMoves.length === 0 ? {} : { familyLoanMoves }),
		...(problems.length === 0 ? {} : { settingsProblems: problems }),
		...(order.length === 0 ? {} : { dashboardOrder: order }),
		...(layout.wide === undefined && layout.phone === undefined ? {} : { dashboardLayout: layout }),
	};
}

/**
 * What the Lynx Ledger reads: the dashboard's snapshot plus the facts about each entry (who made it, who it belongs to, who
 * ticked Private, whether the bank confirmed it). Every Private description someone else ticked is already withheld (the
 * `entryNote` of the viewer's `Privacy`, so every other read hides it the same way), and the amounts, days, statuses and
 * envelopes stay.
 */
export function ledgerSnapshotOf(input: SnapshotInput, options: SnapshotOptions = {}): LedgerSnapshot {
	const privacy = options.masked === false ? OPEN : privacyFor(input.household, input.viewer);
	const facts = input.household.entries.map((e): LedgerEntryFacts => ({
		entryId: e.id,
		source: e.source,
		confirmed: e.confirmed,
		...(e.previousAmountCents === undefined ? {} : { previousAmountCents: e.previousAmountCents }),
		...(e.owner === HOUSEHOLD ? {} : { ownerId: e.owner }),
		...(e.createdBy === undefined ? {} : { createdBy: e.createdBy }),
		...(e.privateBy === undefined ? {} : { privateBy: e.privateBy }),
		...(e.neededNote === true ? { neededNote: true } : {}),
		// A person's note on someone else's Private line is theirs: it never leaves (core withholds it too).
		...(e.userNote === undefined || privacy.entryHidden(e.id) ? {} : { userNote: privacy.note(e.userNote) }),
		...(e.unlocked === true ? { unlocked: true } : {}),
		...(e.movementKind === undefined ? {} : { movement: true }),
		...(e.movementKind === "savings in" ? { savingsIn: true } : {}),
		...(e.postedOn === undefined ? {} : { postedOn: e.postedOn }),
		...(e.sortOrder === undefined ? {} : { sortOrder: e.sortOrder }),
	}));
	return { ...dashboardSnapshotOf(input, options), entryFacts: facts };
}
