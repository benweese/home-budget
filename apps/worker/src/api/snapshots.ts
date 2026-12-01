/**
 * The two snapshots the pages read, built from the household's rows: Partner's (`PartnerSnapshot`) and the
 * dashboard's (`DashboardSnapshot`, Partner's plus its own facts). Both are exactly core's plain-JSON types, so the
 * page hands them straight to core's view models; the Worker only loads rows, maps them (`model.ts`) and applies who
 * may see what (`privacy.ts`). No money rule lives here.
 *
 * Who sees what: a private envelope reaches everyone but its creator as an opaque id, the name `Private`, no tag and
 * `#private` in notes (same as every read route). The trust account is not in either snapshot. A Member's snapshot
 * leaves out the bank-pull detail (the last pull of any kind and the last failure); the facts core needs to judge
 * "may be out of date" stay.
 */

import {
	HOUSEHOLD,
	type DashboardSnapshot,
	type Envelope,
	type FreshnessFacts,
	type JobHealthFacts,
	type PartnerPerson,
	type PartnerSnapshot,
	type TagVocabulary,
} from "@home-budget/core";
import { SETTING_KEYS, settingCentsHistory, type HouseholdSettings } from "../db/settings.ts";
import type { Clock, Viewer } from "./env.ts";
import type { Household } from "./load.ts";
import { forecastInput } from "./model.ts";
import { PRIVATE_NAME, privacyFor, type Privacy } from "./privacy.ts";
import type { JobHealthRecord } from "./reconcile-data.ts";

export interface SnapshotInput {
	readonly household: Household;
	readonly clock: Clock;
	readonly viewer: Viewer;
	readonly settings: HouseholdSettings;
	readonly jobHealth: JobHealthRecord;
}

const epoch = (moment: string | null | undefined): number | undefined => {
	if (moment === null || moment === undefined) return undefined;
	const ms = Date.parse(moment);
	return Number.isNaN(ms) ? undefined : ms;
};

/** What the bank pulls look like, as the numbers' freshness is judged. A Member gets no pull detail. */
function pullFacts(input: SnapshotInput): FreshnessFacts {
	const { jobHealth, settings, viewer } = input;
	const row = jobHealth.row;
	const live = epoch(row?.lastGoodLiveRunAt);
	const good = viewer.role === "admin" ? epoch(row?.lastGoodPullAt) : undefined;
	return {
		mode: settings.reconcileMode,
		needsReauth: row?.needsRelogin ?? false,
		...(live === undefined ? {} : { lastLiveOkAt: live }),
		...(good === undefined ? {} : { lastGoodPullAt: good }),
		...(jobHealth.checkingBankUpdatedOn === undefined ? {} : { bankDate: jobHealth.checkingBankUpdatedOn }),
	};
}

/** The dashboard's job-health line also knows when the last pull failed (Admin only). */
function jobHealthFacts(input: SnapshotInput): JobHealthFacts {
	const failed = input.viewer.role === "admin" ? epoch(input.jobHealth.row?.lastErrorAt) : undefined;
	return { ...pullFacts(input), ...(failed === undefined ? {} : { lastFailedAt: failed }) };
}

/** The tags a note may use: every envelope the viewer may see, and each person's tag and the household's. */
function vocabularyFor(household: Household, privacy: Privacy): TagVocabulary {
	return {
		envelopes: household.envelopes
			.filter((e) => !privacy.hides(e.id))
			.map((e) => ({ tag: e.tag, envelopeId: e.id })),
		owners: [
			...household.people.map((p) => ({ tag: p.tag, ownerId: p.id })),
			{ tag: HOUSEHOLD, ownerId: HOUSEHOLD },
		],
	};
}

const peopleOf = (household: Household): PartnerPerson[] =>
	household.people.flatMap((p) => (p.role === null ? [] : [{ id: p.id, name: p.name, role: p.role }]));

/** Another person's private envelope as the viewer may know it: an opaque id and the name `Private`. */
const masked = (envelope: Envelope, privacy: Privacy): Envelope =>
	privacy.hides(envelope.id)
		? { ...envelope, id: privacy.id(envelope.id), name: PRIVATE_NAME, tag: privacy.id(envelope.id) }
		: envelope;

/** Nothing hidden: only for deciding what to store (a note that holds another person's private tag), never for an answer. */
const OPEN: Privacy = { hides: () => false, id: (id) => id, note: (note) => note };

export function partnerSnapshotOf(
	input: SnapshotInput,
	options: { readonly masked?: boolean } = {},
): PartnerSnapshot {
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
		freshness: pullFacts(input),
		tagVocabulary: vocabularyFor(household, privacy),
		ledger: {
			openingCents: ledger.openingCents,
			recurring: ledger.recurring,
			setAside: ledger.setAside,
			entries: ledger.entries.map((e) => ({
				...e,
				note: privacy.note(e.note),
				parts: e.parts.map((p) => ({ ...p, envelopeId: privacy.id(p.envelopeId) })),
			})),
			envelopes: ledger.envelopes.map((e) => masked(e, privacy)),
			moves: ledger.moves.map((m) => ({ ...m, from: privacy.id(m.from), to: privacy.id(m.to) })),
		},
	};
}

export function dashboardSnapshotOf(input: SnapshotInput): DashboardSnapshot {
	const { household } = input;
	const savings = household.accounts.find((a) => a.role === "savings");
	const savedAt = epoch(savings?.asOf);
	return {
		...partnerSnapshotOf(input),
		freshness: jobHealthFacts(input),
		escrow: settingCentsHistory(household.settingRows, SETTING_KEYS.escrow),
		...(savings?.balanceCents == null || savedAt === undefined
			? {}
			: { savings: { cents: savings.balanceCents, asOfAt: savedAt } }),
		familyLoanOwed: settingCentsHistory(household.settingRows, SETTING_KEYS.familyLoanOwed),
	};
}
