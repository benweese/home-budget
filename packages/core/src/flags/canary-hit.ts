/**
 * MR-246, a canary token was caught: Bob was about to send the model something that held one of the household's canary tokens,
 * and didn't. The Worker keeps one audit line per catch (when, which channel, the token's first 3 characters, never the token) and
 * hands them in as `canaryHits`. One flag per household day, however many catches that day, so a loop of them can't fill the card. The id holds the day's count, so an answer ("It's fine" or a reminder) hides what was caught so far and a LATER catch the same day is a new flag.
 * Always high: a token only turns up where something leaked. It is about no charge and carries no amount.
 */

import { compareDates } from "../dates.ts";
import { formatDay } from "../format.ts";
import { canaryPrefix } from "../bob/canary.ts";
import { flagId, plural, rawFlag } from "./shared.ts";
import type { FlagCanaryHit, FlagsInput, RawFlag } from "./types.ts";

/** "Bob stopped 2 model calls because they held a canary token (they start "fak", "zzz") on Thu, Dec 3. Nothing was sent to the model." */
export function canaryHitReason(
	count: number,
	prefixes: readonly string[],
	day: FlagCanaryHit["date"],
): string {
	const starts = prefixes.map((p) => `"${p}"`).join(", ");
	const held = count === 1 ? "it held a canary token (it starts" : "they held a canary token (they start";
	return `Bob stopped ${plural(count, "model call")} because ${held} ${starts}) on ${formatDay(day)}. Nothing was sent to the model.`;
}

/** Flags, once per day, that text holding a canary token was about to reach the model (MR-246). */
export function canaryHitFlags(input: FlagsInput): RawFlag[] {
	const byDay = new Map<FlagCanaryHit["date"], FlagCanaryHit[]>();
	for (const hit of input.canaryHits ?? []) byDay.set(hit.date, [...(byDay.get(hit.date) ?? []), hit]);
	const out: RawFlag[] = [];
	for (const [date, hits] of [...byDay].sort(([a], [b]) => compareDates(a, b))) {
		const prefixes = [...new Set(hits.map((hit) => canaryPrefix(hit.prefix)))].sort();
		out.push(
			rawFlag({
				rule: "canary-hit",
				severity: "high",
				id: flagId("canary-hit", date, String(hits.length)),
				date,
				amountCents: 0,
				subject: { entryIds: [] },
				facts: { rule: "canary-hit", count: hits.length, prefixes },
				name: "Canary token",
				privateOwners: [],
				reasonFor: () => canaryHitReason(hits.length, prefixes, date),
			}),
		);
	}
	return out;
}
