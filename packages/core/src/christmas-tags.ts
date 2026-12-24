/**
 * What the Ledger's tagged lines add up to for each Christmas buyer (MR-532). The tags are the buyer list's (`christmas-buyers.ts`).
 * Pure: the lines, the tags and the year come in. Counting is read-only: a buyer's tag never moves envelope, fund or debt money.
 */

import { compareDates, type IsoDate } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import { noteTags, partCents, tagKey } from "./tags.ts";

/** Each buyer's Ledger tag, by the buyer's id. */
export type ChristmasTags = Readonly<Record<string, string>>;

/** What a Ledger line is read for. The caller leaves out the lines the viewer may not read. */
export interface ChristmasTaggedLine {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly status: EntryStatus;
	readonly note: string;
	/** A person's note on the line (MR-270): read only when the line's own note has no buyer's tag. */
	readonly userNote?: string;
}

/**
 * What one note gives each buyer of a line of `size` cents. A tag with an amount (`#santa:20`) takes that much. A bare tag takes what
 * is left after every amount written in the note (any tag's); of several bare buyers the first named takes it. Never more than the
 * line in all, so one charge is never counted twice.
 */
function partsOf(note: string, size: number, buyerOf: ReadonlyMap<string, string>) {
	const found = noteTags(note);
	const written = found.reduce((total, t) => total + (partCents(t.part) ?? 0), 0);
	const named = new Map<string, number>();
	let bare: string | undefined;
	let left = size;
	for (const tag of found) {
		const buyer = buyerOf.get(tagKey(tag.name));
		if (buyer === undefined) continue;
		if (tag.part === "") {
			bare ??= buyer;
			continue;
		}
		const cents = Math.min(partCents(tag.part) ?? 0, left);
		left -= cents;
		if (cents > 0) named.set(buyer, (named.get(buyer) ?? 0) + cents);
	}
	if (bare !== undefined && !named.has(bare)) {
		// Never more than `left`: every amount taken above is also in `written`.
		const rest = size - written;
		if (rest > 0) named.set(bare, rest);
	}
	return named;
}

/**
 * For each buyer with a tag: money out less money back, over the lines dated in calendar year `year` that carry it, never below $0.00.
 * A Planned line hasn't happened. A buyer with no tag is left out.
 */
export function christmasTaggedCents(
	lines: readonly ChristmasTaggedLine[],
	tags: ChristmasTags,
	year: number,
): Record<string, number> {
	const buyerOf = new Map<string, string>();
	const totals = new Map<string, number>();
	for (const [buyer, tag] of Object.entries(tags)) {
		buyerOf.set(tagKey(tag), buyer);
		totals.set(buyer, 0);
	}
	if (buyerOf.size === 0) return {};
	const first = `${String(year)}-01-01` as IsoDate;
	const last = `${String(year)}-12-31` as IsoDate;
	for (const line of lines) {
		if (line.status === "planned" || line.amountCents === 0) continue;
		if (compareDates(line.date, first) < 0 || compareDates(line.date, last) > 0) continue;
		const size = Math.abs(line.amountCents);
		let parts = partsOf(line.note, size, buyerOf);
		if (parts.size === 0 && line.userNote !== undefined) parts = partsOf(line.userNote, size, buyerOf);
		const sign = line.amountCents < 0 ? 1 : -1;
		for (const [buyer, cents] of parts) totals.set(buyer, (totals.get(buyer) ?? 0) + sign * cents);
	}
	return Object.fromEntries([...totals].map(([buyer, cents]) => [buyer, Math.max(0, cents)]));
}
