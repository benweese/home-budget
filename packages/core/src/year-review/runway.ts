/**
 * How long money lasts at a given past pace (MR-297), in tenths of a week. The what-if runway (`runwayWeeks` in `what-if.ts`, MR-303) is a different rule: whole weeks at the forecast's net burn, income counted.
 */

/**
 * Weeks that `spendableCents` lasts when `weeklySpendCents` goes out each week, in whole tenths of a week, rounded down (so the
 * figure never promises more than there is). 0 when there is nothing to spend; undefined when nothing goes out in a week (there
 * is no pace to run at).
 */
export function runwayTenthsAtPace(spendableCents: number, weeklySpendCents: number): number | undefined {
	if (weeklySpendCents <= 0) return undefined;
	if (spendableCents <= 0) return 0;
	return Math.floor((spendableCents * 10) / weeklySpendCents);
}
