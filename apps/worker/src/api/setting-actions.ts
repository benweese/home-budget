/**
 * The Settings editor's three other writes (MR-121): turn an optional key off, edit a change that waits for a later day, and
 * remove one. Each is one function over core's check run on the Worker's OWN rows (never the page's say-so), so a refusal, a
 * stale save, a row that isn't waiting any more, and a question to confirm are 200 answers that write nothing. The caller
 * has already checked the person is the Admin (before the body was read).
 *
 * A repeat of a request id gets the first answer back and writes once; the same id for another change is a 409. The admin's
 * phone number is sensitive everywhere here: its request fingerprint leaves the value out (a repeat is compared with the
 * stored row), and its audit lines say only that a number changed.
 */

import {
	settingEditCheck,
	settingOffCheck,
	settingRemoveCheck,
	settingSpec,
	settingValueCheck,
	SETTING_STALE_WORDS,
	SETTING_UNKNOWN_WORDS,
	valueInForce,
	type IsoDate,
} from "@home-budget/core";
import {
	settingEditResultSchema,
	settingRemoveResultSchema,
	settingSaveResultSchema,
	type SettingEditBody,
	type SettingEditResult,
	type SettingOffBody,
	type SettingRemoveBody,
	type SettingRemoveResult,
	type SettingSaveResult,
} from "@home-budget/core/wire";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import {
	persistSetting,
	persistSettingEdit,
	persistSettingRemove,
	replaySetting,
	rowsText,
} from "./setting-writes.ts";
import { loadSettingsSnapshot } from "./settings-data.ts";

/** The request behind a turn off, edit or remove in the Settings editor (Admin only). */
export interface SettingActionContext {
	readonly db: Db;
	readonly viewer: Viewer;
	readonly clock: Clock;
}

const USED = "That request id was already used for something else. Make a new request.";

/** A sensitive value is never in the request text, so a repeat's typed value is compared with the row it wrote. */
async function sameStoredValue(
	db: Db,
	key: string,
	day: string,
	typed: string,
	spec: NonNullable<ReturnType<typeof settingSpec>>,
): Promise<void> {
	const check = settingValueCheck(spec, typed);
	const [row] = await db
		.select({ value: t.settings.value })
		.from(t.settings)
		.where(and(eq(t.settings.key, key), eq(t.settings.effectiveFrom, day)));
	if (!check.ok || row?.value !== check.stored) throw new ApiError(409, "conflict", USED);
}

/** Turn an optional key off from a day: a new row whose value is blank. */
export async function turnOffSetting(
	ctx: SettingActionContext,
	key: string,
	body: SettingOffBody,
): Promise<SettingSaveResult> {
	const { db, viewer, clock } = ctx;
	if (settingSpec(key) === undefined) return { kind: "unknown", message: SETTING_UNKNOWN_WORDS };
	const request = JSON.stringify(["off", key, body.effectiveFrom, body.expected]);
	const first = await replaySetting(db, body.requestId, viewer, request, settingSaveResultSchema);
	if (first !== undefined) return first;
	const { snapshot, rows } = await loadSettingsSnapshot(db, clock);
	const checked = settingOffCheck(snapshot, {
		key,
		effectiveFrom: body.effectiveFrom,
		expected: body.expected,
	});
	if (!checked.ok) {
		return checked.kind === "refused"
			? { kind: "refused", errors: checked.errors, first: checked.first }
			: { kind: checked.kind, message: checked.message };
	}
	const own = rows.filter((r) => r.key === key);
	const saved: SettingSaveResult = { kind: "saved", key, effectiveFrom: checked.request.effectiveFrom };
	const wrote = await persistSetting(db, {
		key,
		day: checked.request.effectiveFrom,
		value: "",
		label: checked.label,
		before: valueInForce(own, checked.request.effectiveFrom)?.value ?? null,
		sensitive: settingSpec(key)?.sensitive === true,
		rowCount: own.length,
		newest: own.at(-1)?.effectiveFrom ?? "none",
		requestId: body.requestId,
		request,
		viewer,
		clock,
		answer: saved,
	});
	if (wrote) return saved;
	const raced = await replaySetting(db, body.requestId, viewer, request, settingSaveResultSchema);
	return raced ?? { kind: "stale", message: SETTING_STALE_WORDS };
}

/** Change the value of a change that waits for a later day. */
export async function editSetting(
	ctx: SettingActionContext,
	key: string,
	day: IsoDate,
	body: SettingEditBody,
): Promise<SettingEditResult> {
	const { db, viewer, clock } = ctx;
	const spec = settingSpec(key);
	if (spec === undefined) return { kind: "unknown", message: SETTING_UNKNOWN_WORDS };
	const request = JSON.stringify([
		"edit",
		key,
		day,
		spec.sensitive ? null : body.value.trim(),
		body.expected,
	]);
	const first = await replaySetting(db, body.requestId, viewer, request, settingEditResultSchema);
	if (first !== undefined) {
		if (spec.sensitive && first.kind === "saved") await sameStoredValue(db, key, day, body.value, spec);
		return first;
	}
	const { snapshot, rows } = await loadSettingsSnapshot(db, clock);
	const checked = settingEditCheck(snapshot, {
		key,
		value: body.value,
		effectiveFrom: day,
		expected: body.expected,
	});
	if (!checked.ok) {
		return checked.kind === "refused"
			? { kind: "refused", errors: checked.errors, first: checked.first }
			: { kind: checked.kind, message: checked.message };
	}
	// Going live is asked first, and the server holds to it: no "yes" in the body, nothing is written.
	if (checked.confirm !== undefined && body.confirmed !== true) {
		return { kind: "confirm", confirm: checked.confirm };
	}
	const own = rows.filter((r) => r.key === key);
	const was = own.find((r) => r.effectiveFrom === day);
	const saved: SettingEditResult = { kind: "saved", key, effectiveFrom: day };
	const wrote = await persistSettingEdit(db, {
		key,
		day,
		value: checked.stored,
		label: checked.label,
		before: was?.value ?? "",
		sensitive: spec.sensitive,
		stamp: rowsText(own),
		today: snapshot.today,
		requestId: body.requestId,
		request,
		viewer,
		clock,
		answer: saved,
	});
	if (wrote) return saved;
	const raced = await replaySetting(db, body.requestId, viewer, request, settingEditResultSchema);
	return raced ?? { kind: "stale", message: SETTING_STALE_WORDS };
}

/** Take back a change that waits for a later day (its row is kept in the audit log, then removed). */
export async function removeSetting(
	ctx: SettingActionContext,
	key: string,
	day: IsoDate,
	body: SettingRemoveBody,
): Promise<SettingRemoveResult> {
	const { db, viewer, clock } = ctx;
	const spec = settingSpec(key);
	if (spec === undefined) return { kind: "unknown", message: SETTING_UNKNOWN_WORDS };
	const request = JSON.stringify(["remove", key, day, body.expected]);
	const first = await replaySetting(db, body.requestId, viewer, request, settingRemoveResultSchema);
	if (first !== undefined) return first;
	const { snapshot, rows } = await loadSettingsSnapshot(db, clock);
	const checked = settingRemoveCheck(snapshot, { key, effectiveFrom: day, expected: body.expected });
	if (!checked.ok) return { kind: checked.kind, message: checked.message };
	const own = rows.filter((r) => r.key === key);
	const was = own.find((r) => r.effectiveFrom === day);
	const removed: SettingRemoveResult = { kind: "removed", key, effectiveFrom: day };
	const wrote = await persistSettingRemove(db, {
		key,
		day,
		label: checked.label,
		before: was?.value ?? "",
		sensitive: spec.sensitive,
		stamp: rowsText(own),
		today: snapshot.today,
		requestId: body.requestId,
		request,
		viewer,
		clock,
		answer: removed,
	});
	if (wrote) return removed;
	const raced = await replaySetting(db, body.requestId, viewer, request, settingRemoveResultSchema);
	return raced ?? { kind: "stale", message: SETTING_STALE_WORDS };
}
