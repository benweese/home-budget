/**
 * The change-over to the Escrow split (MR-181), run by the hourly tick: once the Escrow is in force and a paycheck can carry the
 * "Mortgage to trust" transfers, each recurring item that is the old mortgage set-aside is ended (the day before today), so it
 * leaves the Recurring list instead of waiting for a person to end it. Each end is one `system` audit line (`auto: true`). Nothing is
 * deleted, no earlier day changes, and a tick with nothing to end writes nothing. The forecast already leaves these items out while
 * the split covers their month, so the money is never counted twice in the hour before this runs.
 */

import { mortgageSetAsideEnds } from "@home-budget/core";
import { persistAutoEnd } from "../api/recurring-writes.ts";
import { clockAt } from "../api/clock.ts";
import { loadHousehold } from "../api/load.ts";
import type { Db } from "../db/index.ts";
import { SETTING_KEYS, settingCentsHistory, settingList } from "../db/settings.ts";

/** Ends the set-aside items the split replaces. Returns how many it ended. */
export async function endMortgageSetAsides(db: Db, now: Date): Promise<number> {
	const household = await loadHousehold(db);
	const rows = household.settingRows;
	const clock = clockAt(now, false, rows);
	const ends = mortgageSetAsideEnds({
		today: clock.today,
		items: household.recurring,
		escrow: settingCentsHistory(rows, SETTING_KEYS.escrow),
		movements: household.movementRows,
		mortgageWords: settingList(rows, SETTING_KEYS.mortgageWords, clock.today),
	});
	let ended = 0;
	for (const end of ends) {
		const item = household.recurring.find((r) => r.id === end.id);
		if (item === undefined) continue;
		const before = { ...item };
		delete before.archivedAt;
		if (await persistAutoEnd(db, end.id, end.endOn, before, clock, "mortgage split")) ended++;
	}
	return ended;
}
