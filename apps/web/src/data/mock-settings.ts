/**
 * The mock of the Settings editor's table (dev and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers: a save is checked again by core's `settingFormCheck` on the mock's own rows (a refusal, a
 * stale save and an unknown key come back as answers; going live asks first and holds to it), and a good save adds a NEW row
 * (nothing is ever edited). The same request id answers the same way and writes once. The admin's phone number is masked in
 * every snapshot, like the Worker's. The table starts as `?settings=list|bare|scheduled|off` says. A Member's calls reject 403.
 */

import {
	parseIsoDate,
	SETTING_UNKNOWN_WORDS,
	settingEditCheck,
	settingFormCheck,
	settingOffCheck,
	settingRemoveCheck,
	settingsSnapshotOf,
	settingSpec,
	type SettingsSnapshot,
	type TagWord,
} from "@home-budget/core";
import type {
	SettingEditBody,
	SettingEditResult,
	SettingOffBody,
	SettingRemoveBody,
	SettingRemoveResult,
	SettingSaveBody,
	SettingSaveResult,
} from "@home-budget/core/wire";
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
	turnOffSetting(key: string, body: SettingOffBody): Promise<SettingSaveResult>;
	editSetting(key: string, day: string, body: SettingEditBody): Promise<SettingEditResult>;
	removeSetting(key: string, day: string, body: SettingRemoveBody): Promise<SettingRemoveResult>;
	/** The rows as stored (the admin's number whole), for tests to look at and for the Christmas mock. */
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
	/** Rows the scenario starts with besides its own, and the words notes already give a meaning. */
	extra: {
		readonly rows?: readonly SettingRowRecord[];
		readonly tagWords?: () => readonly TagWord[];
	} = {},
): MockSettings {
	let rows: readonly SettingRowRecord[] = [...settingRows(start ?? "list"), ...(extra.rows ?? [])];
	/** Answers by request id, kept only for a press that wrote (a refusal can be pressed again with the same id). */
	const seen = new Map<string, SettingSaveResult>();
	const seenEdits = new Map<string, SettingEditResult>();
	const seenRemoves = new Map<string, SettingRemoveResult>();
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const read = (): SettingsSnapshot =>
		settingsSnapshotOf({
			today: today(),
			timeZone,
			people: settingPersonChoices(),
			rows,
			...(extra.tagWords === undefined ? {} : { tagWords: extra.tagWords() }),
		});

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
		turnOffSetting: (key, body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seen.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = settingOffCheck(read(), {
				key,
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
			rows = [
				...rows,
				{ key, effectiveFrom: checked.request.effectiveFrom, value: "", label: checked.label },
			];
			const result: SettingSaveResult = { kind: "saved", key, effectiveFrom: checked.request.effectiveFrom };
			seen.set(body.requestId, result);
			return Promise.resolve(result);
		},
		editSetting: (key, day, body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenEdits.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = settingEditCheck(read(), {
				key,
				value: body.value,
				effectiveFrom: day,
				expected: body.expected,
			});
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			if (checked.confirm !== undefined && body.confirmed !== true) {
				return Promise.resolve({ kind: "confirm", confirm: checked.confirm });
			}
			rows = rows.map((r) =>
				r.key === key && r.effectiveFrom === checked.request.effectiveFrom
					? { ...r, value: checked.stored }
					: r,
			);
			const result: SettingEditResult = { kind: "saved", key, effectiveFrom: checked.request.effectiveFrom };
			seenEdits.set(body.requestId, result);
			return Promise.resolve(result);
		},
		removeSetting: (key, day, body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenRemoves.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = settingRemoveCheck(read(), { key, effectiveFrom: day, expected: body.expected });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			rows = rows.filter((r) => !(r.key === key && r.effectiveFrom === checked.request.effectiveFrom));
			const result: SettingRemoveResult = {
				kind: "removed",
				key,
				effectiveFrom: checked.request.effectiveFrom,
			};
			seenRemoves.set(body.requestId, result);
			return Promise.resolve(result);
		},
		storedSettings: () => rows,
	};
}
