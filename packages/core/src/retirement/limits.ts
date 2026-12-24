/**
 * The IRS contribution limits (MR-547), one row per tax year. To add a year: copy the newest row, take the figures from the IRS news
 * release for that year and put the release's address in `source`. Nothing else in the app holds a limit.
 *
 * Money is integer cents. Employer money does not count toward any of these.
 */

export interface ContributionLimits {
	readonly year: number;
	/** The most one person may defer into 401(k) and 403(b) plans from their own pay. */
	readonly workplaceCents: number;
	/** Extra allowed at age 50 and over. */
	readonly catchUp50Cents: number;
	/** At ages 60 to 63 this is allowed INSTEAD of the age 50 amount. */
	readonly catchUp60to63Cents: number;
	/** The most one person may put into IRAs. */
	readonly iraCents: number;
	/** Extra allowed into IRAs at age 50 and over. */
	readonly iraCatchUp50Cents: number;
	readonly source: string;
}

/** Oldest year first. */
export const CONTRIBUTION_LIMITS: readonly ContributionLimits[] = [
	{
		year: 2026,
		workplaceCents: 2_450_000,
		catchUp50Cents: 800_000,
		catchUp60to63Cents: 1_125_000,
		iraCents: 750_000,
		iraCatchUp50Cents: 110_000,
		source: "https://www.irs.gov/newsroom/401k-limit-increases-to-24500-for-2026-ira-limit-increases-to-7500",
	},
	{
		year: 2027,
		workplaceCents: 2_550_000,
		catchUp50Cents: 850_000,
		catchUp60to63Cents: 1_175_000,
		iraCents: 750_000,
		iraCatchUp50Cents: 110_000,
		source: "https://www.irs.gov/newsroom/401k-limit-increases-to-25500-for-2027-ira-limit-remains-7500",
	},
];

/** The year's own limits, or the newest ones when the table has no row for it (the page then says which year's it shows). */
export function contributionLimitsFor(year: number): ContributionLimits {
	const own = CONTRIBUTION_LIMITS.find((row) => row.year === year);
	const newest = CONTRIBUTION_LIMITS.at(-1);
	const found = own ?? newest;
	if (found === undefined) throw new Error("The contribution limits table is empty.");
	return found;
}

/** The most a person of this age (at December 31) may put into this kind of account from their own money. */
export function contributionLimitCents(
	kind: "workplace" | "ira",
	ageAtEndOfYear: number,
	limits: ContributionLimits,
): number {
	if (kind === "ira") return limits.iraCents + (ageAtEndOfYear >= 50 ? limits.iraCatchUp50Cents : 0);
	if (ageAtEndOfYear >= 60 && ageAtEndOfYear <= 63) return limits.workplaceCents + limits.catchUp60to63Cents;
	return limits.workplaceCents + (ageAtEndOfYear >= 50 ? limits.catchUp50Cents : 0);
}
