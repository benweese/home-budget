/**
 * MR-255: what the bank last posted for a variable bill, the amount its planned lines follow. A charge stands for the item as the
 * flag rules read it (`chargeStandsForItem`: linked to the item, or linked to none and at a store with the item's name).
 */

import { compareDates, type IsoDate } from "../dates.ts";
import { chargeStandsForItem, chargesOf, type Charge } from "./shared.ts";
import type { FlagEntry, FlagRecurring } from "./types.ts";

/**
 * What the bank last posted for a variable bill, signed like the item (MR-255): the newest Posted charge, not after `today`, that
 * stands for the item. None when nothing posted stands for it. The Worker hands it to the forecast as `lastActualCents`.
 */
export function lastPostedCents(
	item: Pick<FlagRecurring, "id" | "name" | "amountCents">,
	entries: readonly FlagEntry[],
	today: IsoDate,
	items: readonly Pick<FlagRecurring, "id" | "name">[] = [],
): number | undefined {
	let best: Charge | undefined;
	for (const charge of chargesOf(entries, [], today)) {
		if (charge.entry.status !== "posted" || !chargeStandsForItem(item, charge, items)) continue;
		// Oldest first, so the last one that stands wins.
		if (best === undefined || compareDates(charge.entry.date, best.entry.date) >= 0) best = charge;
	}
	return best === undefined ? undefined : item.amountCents < 0 ? -best.cents : best.cents;
}
