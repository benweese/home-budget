/**
 * The mock of the Settings editor's table (dev and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers: a save is checked again by core's `settingFormCheck` on the mock's own rows (a refusal, a
 * stale save and an unknown key come back as answers; going live asks first and holds to it), and a good save adds a NEW row
 * (nothing is ever edited). The same request id answers the same way and writes once. The admin's phone number is masked in
 * every snapshot, like the Worker's. The table starts as `?settings=list|bare|scheduled` says. A Member's calls reject 403.
 */

import {
	parseIsoDate,
	SETTING_UNKNOWN_WORDS,
	settingFormCheck,
	settingsSnapshotOf,
	settingSpec,
	type SettingsSnapshot,
} from "@home-budget/core";
import type { SettingSaveBody, SettingSaveResult } from "@home-budget/core/wire";
import {
	settingPersonChoices,
	settingRows,
	type SettingRowRecord,
	type SettingsScenario,
} from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

export interface MockSettings {
	settingsSnapshot(): Promise<SettingsSnapshot>;
	saveSetting(key: string, body: SettingSaveBody): Promise<SettingSaveResult>;
	/** The rows as stored (the admin's number whole), for tests to look at. */
	storedSettings(): readonly SettingRowRecord[];
}

const NOT_FOR_YOU = "Only the admin can use the Settings page.";

export function createMockSettings(
	role: Role,
	start: SettingsScenario | undefined,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
	/** The household's today, on the mock's clock. */
	today: () => ReturnType<typeof parseIsoDate>,
	timeZone: string,
): MockSettings {
	let rows: readonly SettingRowRecord[] = settingRows(start ?? "list");
	/** Answers by request id, kept only for a press that wrote (a refusal can be pressed again with the same id). */
	const seen = new Map<string, SettingSaveResult>();
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const read = (): SettingsSnapshot =>
		settingsSnapshotOf({ today: today(), timeZone, people: settingPersonChoices(), rows });

	return {
		settingsSnapshot: () => guard() ?? Promise.resolve(read()),
		saveSetting: (key, body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seen.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			if (settingSpec(key) === undefined) {
				return Promise.resolve({ kind: "unknown", message: SETTING_UNKNOWN_WORDS });
			}
			const checked = settingFormCheck(read(), {
				key,
				value: body.value,
				effectiveFrom: body.effectiveFrom,
				expected: body.expected,
			});
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			// Going live is asked first, and the mock holds to it like the Worker: no "yes", nothing is written.
			if (checked.confirm !== undefined && body.confirmed !== true) {
				return Promise.resolve({ kind: "confirm", confirm: checked.confirm });
			}
			rows = [
				...rows,
				{
					key,
					effectiveFrom: checked.request.effectiveFrom,
					value: checked.stored,
					label: checked.label,
				},
			];
			const result: SettingSaveResult = { kind: "saved", key, effectiveFrom: checked.request.effectiveFrom };
			seen.set(body.requestId, result);
			return Promise.resolve(result);
		},
		storedSettings: () => rows,
	};
}
