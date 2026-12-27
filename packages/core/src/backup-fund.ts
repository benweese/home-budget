/**
 * The backup fund (MR-400): the part of savings that is nobody's purpose but "if things go wrong", and how far it is from the target
 * the admin set. Pure: nothing here reads or writes a database, and nothing here moves money. Savings is the bank's own balance;
 * money held for a purpose (a fund, MR-135) sits in savings too, so it is taken off before anything counts toward the backup fund:
 * **backup fund = savings − what the open funds still hold**, never below 0. A savings plan's holder (MR-220) is not read.
 *
 * The words say what is held against the target in whole dollars and cents, the share in whole percent (rounded down, so "100%" is
 * only ever said of a target that is reached), and what is still to go. Integer cents throughout.
 */

import type { IsoDate } from "./dates.ts";
import { type Envelope, type EnvelopeEntry, type EnvelopeMove, envelopeSummary } from "./envelopes.ts";
import { formatMoney } from "./format.ts";
import { fundTally } from "./fund.ts";

/** The most a target may be, in cents (the same ceiling as a fund's total). */
export const BACKUP_FUND_TARGET_MAX_CENTS = 100_000_000;

/** What the view model needs. */
export interface BackupFundFacts {
	/** The admin's target, in cents; none = not set. */
	readonly targetCents?: number | undefined;
	/** The savings account's balance, in cents; none = the bank hasn't reported it. */
	readonly savingsCents?: number | undefined;
	/** What the open funds still hold, in cents (see {@link fundsHeldCents}). */
	readonly fundsHeldCents: number;
}

/** Where the backup fund (MR-400) stands against the admin's target. */
export type BackupFundState = "no-target" | "no-savings" | "building" | "reached";

/** The backup fund worked out and worded (MR-400). */
export interface BackupFundView {
	readonly state: BackupFundState;
	readonly targetCents: number;
	/** What counts toward the backup fund: savings less the funds' money, never below 0. 0 when savings is unknown. */
	readonly heldCents: number;
	/** What is still to reach: 0 once the target is reached or when there is no target. */
	readonly remainingCents: number;
	/** Whole percent of the target held, rounded down, at most 100. 0 when there is no target. */
	readonly percent: number;
	/** What the open funds hold inside savings, as given. */
	readonly fundsHeldCents: number;
	/** The status in one sentence; empty when there is no target and no savings to say anything about. */
	readonly text: string;
	/** The status word a chip shows: "Reached", "Building", "No target"; empty when savings is not known. */
	readonly label: string;
}

/** The words, in one place so the app, the mock and the docs agree. */
export const BACKUP_FUND_WORDS = {
	noTarget: "Backup fund: no target set. Set one in Settings.",
	noSavings: "Backup fund: savings isn't connected yet.",
	label: { reached: "Reached", building: "Building", none: "No target" },
} as const;

/** The most the open funds hold, summed: each open fund's left, when above 0 (a fund that is over holds nothing in savings). */
export function fundsHeldCents(
	envelopes: readonly Envelope[],
	entries: readonly EnvelopeEntry[],
	moves: readonly EnvelopeMove[],
	today: IsoDate,
): number {
	let held = 0;
	for (const envelope of envelopes) {
		if (envelope.kind !== "fund" || envelope.closedOn !== undefined || envelope.plan === true) continue;
		if (envelope.cadence.kind !== "custom") continue;
		const figures = envelopeSummary(envelope, envelope.cadence.start, today, entries, moves, envelopes)?.fund;
		if (figures === undefined) continue;
		held += Math.max(0, fundTally(figures).tally);
	}
	return held;
}

/** Whether a typed or stored target is usable: whole cents from 1 to {@link BACKUP_FUND_TARGET_MAX_CENTS}. */
export const backupFundTargetOk = (cents: number): boolean =>
	Number.isInteger(cents) && cents >= 1 && cents <= BACKUP_FUND_TARGET_MAX_CENTS;

/** Where the backup fund stands against its target. */
export function backupFundView(facts: BackupFundFacts): BackupFundView {
	const target =
		facts.targetCents !== undefined && backupFundTargetOk(facts.targetCents) ? facts.targetCents : 0;
	const savings = facts.savingsCents;
	const known = savings !== undefined;
	const held = savings === undefined ? 0 : Math.max(0, savings - facts.fundsHeldCents);
	const base = { targetCents: target, heldCents: held, fundsHeldCents: facts.fundsHeldCents };
	if (target === 0) {
		return {
			...base,
			state: "no-target",
			remainingCents: 0,
			percent: 0,
			text: BACKUP_FUND_WORDS.noTarget,
			label: known ? BACKUP_FUND_WORDS.label.none : "",
		};
	}
	if (!known) {
		return {
			...base,
			state: "no-savings",
			remainingCents: target,
			percent: 0,
			text: BACKUP_FUND_WORDS.noSavings,
			label: "",
		};
	}
	// Under the target here, so the share is under 100.
	const percent = Math.floor((held * 100) / target);
	if (held >= target) {
		return {
			...base,
			state: "reached",
			remainingCents: 0,
			percent: 100,
			text: `Backup fund: ${formatMoney(held)} of ${formatMoney(target)} (100%). The target is reached.`,
			label: BACKUP_FUND_WORDS.label.reached,
		};
	}
	return {
		...base,
		state: "building",
		remainingCents: target - held,
		percent,
		text: `Backup fund: ${formatMoney(held)} of ${formatMoney(target)} (${String(percent)}%). ${formatMoney(target - held)} to go.`,
		label: BACKUP_FUND_WORDS.label.building,
	};
}
