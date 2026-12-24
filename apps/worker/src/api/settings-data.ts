/**
 * What the Settings editor reads (MR-121), built from the Settings table: one loader serves the page's read and the write's
 * re-check, so a save is checked against exactly the rows the page was shown a moment before. The sealed SimpleFIN row is
 * never selected (`ne(key, SIMPLEFIN_KEY)`, and core drops it again), and the columns are `settingColumns`, which leave the
 * sealed value out. The admin's phone number is masked by core on the way into the snapshot: the digits stay in the
 * rows this file returns and go no further.
 */

import {
	parseIsoDate,
	settingsSnapshotOf,
	type SettingChoice,
	type SettingsSnapshot,
} from "@home-budget/core";
import { and, asc, isNotNull, isNull, ne } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { SIMPLEFIN_KEY } from "../simplefin/store.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold } from "./load.ts";
import { tagWordsOf } from "./tags-data.ts";

/** One stored row of a setting, as the editor reads it. */
export interface StoredSetting {
	readonly key: string;
	readonly effectiveFrom: ReturnType<typeof parseIsoDate>;
	readonly value: string;
	readonly label: string;
	readonly notes: string;
}

/** Every Settings row except the sealed one, oldest first per key. A corrupt date throws (nothing here guesses). */
export async function loadStoredSettings(db: Db): Promise<StoredSetting[]> {
	const rows = await db
		.select(t.settingColumns)
		.from(t.settings)
		.where(ne(t.settings.key, SIMPLEFIN_KEY))
		.orderBy(asc(t.settings.key), asc(t.settings.effectiveFrom));
	return rows.map((r) => ({ ...r, effectiveFrom: parseIsoDate(r.effectiveFrom) }));
}

/** People with a login (a child has none, an archived person is gone): who the one key that names a person may name. */
export async function loadPersonChoices(db: Db): Promise<SettingChoice[]> {
	const rows = await db
		.select({ id: t.people.id, name: t.people.name })
		.from(t.people)
		.where(and(isNotNull(t.people.role), isNull(t.people.archivedAt)))
		.orderBy(asc(t.people.id));
	return rows.map((r) => ({ value: r.id, label: r.name }));
}

/** The page's data and the raw rows it was built from (the rows stay on the Worker). */
export async function loadSettingsSnapshot(
	db: Db,
	clock: Clock,
	viewer: Viewer,
): Promise<{ readonly snapshot: SettingsSnapshot; readonly rows: readonly StoredSetting[] }> {
	const [rows, people, household] = await Promise.all([
		loadStoredSettings(db),
		loadPersonChoices(db),
		loadHousehold(db, { entriesFrom: clock.today }),
	]);
	const snapshot = settingsSnapshotOf({
		today: clock.today,
		timeZone: clock.timeZone,
		people,
		rows,
		// The words a Christmas buyer's tag is checked against (MR-531), as this viewer may know them.
		tagWords: tagWordsOf(household, viewer, false),
	});
	return { snapshot, rows };
}
