/**
 * Tag totals (MR-276): this month's money by defined tag, for the dashboard card. One view model: `tagTotalsView` reads the month's
 * entries, the tag list and the words that already mean something in notes, and gives the rows, the words and the figures the card
 * draws. It builds on `tagUsage` (MR-192), which counts an entry under every defined tag it carries (so rows overlap: a row is
 * summed, never the rows together). All money is whole cents; money out and money in stay apart.
 *
 * Privacy: an entry the viewer may not read (a Private purchase, or one drawing on another person's private envelope) is never
 * sorted by tag, because its note says nothing. Its amount is still counted, in one row called Private, with no tag name in it.
 */

import { formatMoney } from "./format.ts";
import { tagKey } from "./tags.ts";
import { tagUsage, type PickerTag, type TagUsageEntry, type TagWord } from "./defined-tags.ts";
import { compareDates, type IsoDate } from "./dates.ts";

/** Rows the card lists before it says how many more there are. */
export const TAG_TOTALS_ROWS = 8;
/** What the row for lines the viewer may not read is called. */
export const TAG_TOTALS_PRIVATE = "Private";

/** An entry as the card reads it: `hidden` says the viewer may not read what it is. */
export interface TagTotalsEntry extends TagUsageEntry {
	readonly hidden: boolean;
}

/** One tag's lines this month. */
export interface TagTotalRow {
	readonly tagId: string;
	/** The words people read ("Subscription"). */
	readonly label: string;
	readonly count: number;
	readonly outCents: number;
	readonly inCents: number;
	/** "3 lines, $41.00 out", with "$5.00 in" added when money came in under it. */
	readonly text: string;
}

/** The dashboard's Tag totals card (MR-276). */
export interface TagTotalsView {
	readonly state: "empty" | "ok";
	/** "December 2026, so far". */
	readonly rangeText: string;
	/** Most lines first (then by label), at most {@link TAG_TOTALS_ROWS}. */
	readonly rows: readonly TagTotalRow[];
	/** Tags used this month past the rows kept. */
	readonly moreCount: number;
	/** What went through lines the viewer may not read: counted, never named. */
	readonly private?: {
		readonly count: number;
		readonly outCents: number;
		readonly inCents: number;
		readonly text: string;
	};
	/** Lines this month with no defined tag. */
	readonly untaggedCount: number;
	/** Words used in notes that are not on the tag list. */
	readonly unlistedCount: number;
	/** The one line the card says when it has nothing to show. */
	readonly emptyText?: string;
}

const lines = (n: number): string => `${String(n)} ${n === 1 ? "line" : "lines"}`;

/** "3 lines, $41.00 out" (and ", $5.00 in"); money out is written without a sign here, the words say which way it went. */
export function tagFiguresText(count: number, outCents: number, inCents: number): string {
	const parts = [lines(count)];
	if (outCents > 0) parts.push(`${formatMoney(outCents)} out`);
	if (inCents > 0) parts.push(`${formatMoney(inCents)} in`);
	return parts.join(", ");
}

/** Totals a range's entries by defined tag; lines the viewer may not read are counted under Private. */
export function tagTotalsView(
	entries: readonly TagTotalsEntry[],
	defined: readonly PickerTag[],
	words: readonly TagWord[],
	range: { readonly from: IsoDate; readonly to: IsoDate },
	rangeText: string,
	/** Words used on purpose that aren't on the list (the Christmas buyers' tags): not counted as unlisted. */
	quiet: readonly string[] = [],
): TagTotalsView {
	const inRange = entries.filter(
		(e) => compareDates(e.date, range.from) >= 0 && compareDates(e.date, range.to) <= 0,
	);
	const hidden = inRange.filter((e) => e.hidden);
	const usage = tagUsage(
		inRange.filter((e) => !e.hidden),
		defined,
		range,
		words,
	);
	const all = usage.rows.map((r): TagTotalRow => ({
		tagId: r.tagId,
		label: r.label,
		count: r.count,
		outCents: r.outCents,
		inCents: r.inCents,
		text: tagFiguresText(r.count, r.outCents, r.inCents),
	}));
	const out = hidden.reduce((n, e) => n + (e.amountCents < 0 ? -e.amountCents : 0), 0);
	const into = hidden.reduce((n, e) => n + (e.amountCents > 0 ? e.amountCents : 0), 0);
	const rows = all.slice(0, TAG_TOTALS_ROWS);
	const empty = all.length === 0 && hidden.length === 0;
	return {
		state: empty ? "empty" : "ok",
		rangeText,
		rows,
		moreCount: all.length - rows.length,
		...(hidden.length === 0
			? {}
			: {
					private: {
						count: hidden.length,
						outCents: out,
						inCents: into,
						text: tagFiguresText(hidden.length, out, into),
					},
				}),
		untaggedCount: usage.untaggedCount,
		unlistedCount: usage.unlisted.filter((u) => !quiet.some((q) => tagKey(q) === tagKey(u.name))).length,
		...(empty
			? {
					emptyText:
						inRange.length === 0
							? "Nothing has been spent this month yet."
							: "No lines carry a tag from the tag list this month. Add a #tag from the list to a line's note.",
				}
			: {}),
	};
}
