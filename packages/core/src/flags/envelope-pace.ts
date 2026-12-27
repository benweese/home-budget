/**
 * MR-244, an envelope that may run out: an open budget envelope, weekly (this week) or custom (inside its dates), judged from the
 * numbers the envelope cards already show. Two ways to be flagged, the first one that fits:
 *  - Pace: after at least three days of the period (and before its last day) the spending so far, carried on in a straight line
 *    for the days of the period, would pass what the envelope holds (its amount with this period's moves) by more than 10%.
 *    Over 25% is high.
 *  - Planned: what is left can't cover the charges already planned (status Planned, after today, in the period) against it.
 * An envelope already over its amount is not flagged (its card says so); neither is one under $20.00, a fund (it is a tally of
 * given money, not a pace), a closed one, a period of under a week, or one with no amount in force. When the entries are only a
 * window of the record, an envelope that began before it is not judged either (some of its spending is out of sight).
 */

import { daysBetween, compareDates, type IsoDate } from "../dates.ts";
import { envelopePeriod, envelopeSummary, isOpenOn, type Envelope } from "../envelopes.ts";
import { formatDay } from "../format.ts";
import { flagId, money, rawFlag } from "./shared.ts";
import type { FlagLimits, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/** How serious a spending pace is, from how far over the envelope it is heading (MR-244). */
export const paceSeverity = (overPercent: number, limits: FlagLimits): FlagSeverity =>
	overPercent >= limits.envelopePace.highPercent ? "high" : "medium";

/** "Groceries has used $150.00 of $225.00 in 3 of 7 days. At that pace it ends near $350.00." */
export const paceReason = (
	name: string | undefined,
	spent: number,
	budget: number,
	elapsed: number,
	total: number,
	projected: number,
): string =>
	`${name ?? "A private envelope"} has used ${money(spent)} of ${money(budget)} in ${String(elapsed)} of ${String(total)} days. At that pace it ends near ${money(projected)}.`;

/** "Groceries has $20.00 left, and $45.00 is already planned through Mon, Dec 7." */
export const plannedReason = (
	name: string | undefined,
	left: number,
	planned: number,
	periodEnd: IsoDate,
): string =>
	`${name ?? "A private envelope"} has ${money(left)} left, and ${money(planned)} is already planned through ${formatDay(periodEnd)}.`;

/** Flags envelopes likely to run out before their period ends (MR-244). */
export function envelopePaceFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	return input.envelopes.flatMap((envelope) => flagsForEnvelope(envelope, input, limits));
}

function flagsForEnvelope(envelope: Envelope, input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.envelopePace;
	if (envelope.kind !== "budget" || !isOpenOn(envelope, input.today)) return [];
	const period = envelopePeriod(envelope, input.today);
	if (period === undefined) return [];
	// The entries are a window: an envelope that began before it has spending nobody can see here, so it is not judged.
	if (input.entriesFrom !== undefined && compareDates(period.start, input.entriesFrom) < 0) return [];
	const total = daysBetween(period.start, period.end) + 1;
	const elapsed = daysBetween(period.start, input.today) + 1;
	if (total < 7 || elapsed < rule.minElapsedDays || elapsed >= total) return [];
	const summary = envelopeSummary(
		envelope,
		input.today,
		input.today,
		input.entries,
		input.moves,
		input.envelopes,
	);
	if (summary?.budget === undefined || summary.left === undefined) return [];
	const { left } = summary;
	// What it holds this period: its amount and what moves added or took (a move is part of "left").
	const holds = summary.budget + summary.moved;
	if (holds < rule.minBudgetCents || summary.spent >= holds) return [];

	const projected = Math.round((summary.spent * total) / elapsed);
	const overPercent = ((projected - holds) * 100) / holds;
	const planned = input.entries.reduce((sum, entry) => {
		if (entry.status !== "planned" || entry.amountCents >= 0) return sum;
		if (compareDates(entry.date, input.today) <= 0 || compareDates(entry.date, period.end) > 0) return sum;
		return sum + entry.parts.filter((p) => p.envelopeId === envelope.id).reduce((n, p) => n + p.cents, 0);
	}, 0);

	const common = {
		rule: "envelope-pace" as const,
		id: flagId("envelope-pace", envelope.id, period.start),
		date: input.today,
		subject: { entryIds: [], envelopeId: envelope.id },
		name: envelope.name,
		privateOwners: envelope.private ? [envelope.createdBy] : [],
	};
	if (projected * 100 > holds * (100 + rule.marginPercent)) {
		return [
			rawFlag({
				...common,
				severity: paceSeverity(overPercent, limits),
				amountCents: -(projected - holds),
				facts: {
					rule: "envelope-pace",
					basis: "pace",
					spentCents: summary.spent,
					budgetCents: holds,
					leftCents: left,
					expectedCents: projected,
					elapsedDays: elapsed,
					totalDays: total,
				},
				reasonFor: (name) => paceReason(name, summary.spent, holds, elapsed, total, projected),
			}),
		];
	}
	if (planned > left) {
		return [
			rawFlag({
				...common,
				severity: "medium",
				amountCents: -(planned - left),
				facts: {
					rule: "envelope-pace",
					basis: "planned",
					spentCents: summary.spent,
					budgetCents: holds,
					leftCents: left,
					expectedCents: planned,
					elapsedDays: elapsed,
					totalDays: total,
				},
				reasonFor: (name) => plannedReason(name, left, planned, period.end),
			}),
		];
	}
	return [];
}
