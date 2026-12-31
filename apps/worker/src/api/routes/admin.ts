/**
 * The routes only an Admin may call: Settings, the Reconcile page, the recurring / alias / card / money-movement
 * lists, SimpleFIN status and a weekly envelope's amounts. Every one starts with its guard (`requireAdmin`), so a
 * Member is refused (403) before the request's inputs are even looked at. The writes that come with later work are
 * listed in `API_ROUTES` and registered at the bottom: they refuse a Member (403) and answer an Admin 501, so the
 * guard is covered now and nothing is written.
 */

import {
	RECURRING_STALE_WORDS,
	ALIAS_APPLY_CAP,
	bankAccountFacts,
	aliasFormCheck,
	aliasMergeCheck,
	cardEndCheck,
	cardRemoveCheck,
	cardSaveCheck,
	CARD_STALE_WORDS,
	isLocked,
	movementFormCheck,
	parseIsoDate,
	parseReconcileItemId,
	planReconcileAction,
	recurringEndCheck,
	recurringRemoveCheck,
	recurringSaveCheck,
	type RecurringSaveRequest,
	maskedSettingValue,
	settingFormCheck,
	settingSpec,
	settingValueCheck,
	SETTING_STALE_WORDS,
	SETTING_UNKNOWN_WORDS,
	valueInForce,
} from "@home-budget/core";
import {
	ALIAS_GONE_WORDS,
	aliasApplyPreviewBodySchema,
	aliasApplyPreviewResultSchema,
	aliasMergeBodySchema,
	aliasMergePreviewBodySchema,
	aliasMergePreviewResultSchema,
	aliasMergeResultSchema,
	aliasRemoveBodySchema,
	aliasRemoveResultSchema,
	aliasSaveBodySchema,
	aliasSaveResultSchema,
	aliasesSnapshotSchema,
	cardEndBodySchema,
	cardEndResultSchema,
	cardRemoveBodySchema,
	cardRemoveResultSchema,
	cardSaveBodySchema,
	cardSaveResultSchema,
	cardsSnapshotSchema,
	MOVEMENT_GONE_WORDS,
	movementRemoveBodySchema,
	movementRemoveResultSchema,
	movementSaveBodySchema,
	movementSaveResultSchema,
	movementsSnapshotSchema,
	reconcileActionBodySchema,
	reconcileActionResultSchema,
	reconcileUndoBodySchema,
	auditHistoryPageSchema,
	auditHistoryQuerySchema,
	recurringEndBodySchema,
	recurringEndResultSchema,
	recurringRemoveBodySchema,
	recurringRemoveResultSchema,
	recurringSaveBodySchema,
	recurringSaveResultSchema,
	recurringSnapshotSchema,
	settingEditBodySchema,
	settingOffBodySchema,
	settingRemoveBodySchema,
	settingSaveBodySchema,
	settingSaveResultSchema,
	settingsSnapshotSchema,
	simplefinRefusal,
	simplefinTokenRequestSchema,
	type AliasApplyPreviewResult,
	type AliasMergePreviewResult,
	type AliasMergeResult,
	type AliasRemoveResult,
	type AliasSaveResult,
	type CardEndResult,
	type CardRemoveResult,
	type CardSaveResult,
	type MovementRemoveResult,
	type MovementSaveResult,
	type ReconcileActionResult,
	type RecurringEndResult,
	type RecurringRemoveResult,
	type RecurringSaveResult,
	type SettingSaveResult,
	type SimplefinConnectResult,
	type SimplefinDisconnectResult,
	type SimplefinStatus,
} from "@home-budget/core/wire";
import { and, asc, desc, eq, isNull, ne } from "drizzle-orm";
import { Hono } from "hono";
import { kindFromColumns } from "../../db/map.ts";
import * as t from "../../db/schema.ts";
import { API_ROUTES } from "../access.ts";
import { loadAliasesSnapshot, readApply, readMergeApply, recordOfRequest } from "../aliases-data.ts";
import { applyWriteOf, persistAliasMerge } from "../alias-merge-writes.ts";
import {
	aliasIdFor,
	appliedFor,
	fieldsOf,
	persistAliasChange,
	persistAliasRemove,
	persistNewAlias,
	replayAlias,
	type AliasApplyWrite,
} from "../alias-writes.ts";
import {
	movementFieldsOf,
	movementIdFor,
	persistMovementChange,
	persistMovementRemove,
	persistNewMovement,
	replayMovement,
} from "../movement-writes.ts";
import { loadMovementsSnapshot } from "../movements-data.ts";
import { requireAdmin } from "../auth.ts";
import {
	cardIdFor,
	persistCardEdit,
	persistCardEnd,
	persistCardRemove,
	persistNewCard,
	replayCard,
} from "../card-writes.ts";
import { loadCardsSnapshot } from "../cards-data.ts";
import { loadRecurringSnapshot } from "../recurring-data.ts";
import {
	persistItemEdit,
	persistItemEnd,
	persistItemRemove,
	persistNewItem,
	persistRuleChange,
	recurringIdFor,
	replayRecurring,
} from "../recurring-writes.ts";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { persistReconcileAction, replayByRequest } from "../item-writes.ts";
import { loadHousehold } from "../load.ts";
import { loadSettingsSnapshot } from "../settings-data.ts";
import { editSetting, removeSetting, turnOffSetting } from "../setting-actions.ts";
import { persistSetting, replaySetting } from "../setting-writes.ts";
import { smallBody } from "./pages.ts";
import {
	jobHealthView,
	loadJobHealth,
	loadReconcileLists,
	runView,
	type PullView,
	type ReconcileResponse,
} from "../reconcile-data.ts";
import {
	checkParams,
	dateParam,
	emptyQuery,
	idParam,
	keyDayParam,
	keyParam,
	reconcileQuery,
	validate,
} from "../schemas.ts";
import { entryViews, settingsOn } from "../views.ts";
import { pullNow } from "../../pull/now.ts";
import { loadAuditHistory } from "../audit-history-data.ts";
import { loadUndo, undoLastReconcile } from "../reconcile-undo.ts";
import { claimSetupToken } from "../../simplefin/claim.ts";
import { loadSettingsKey, openText, sealText } from "../../simplefin/sealed.ts";
import { loadSealed, saveSealed, SIMPLEFIN_KEY, wipeSealed } from "../../simplefin/store.ts";

/** Setting rows grouped by key: the value in force today and every value it has had. */
export interface SettingView {
	readonly key: string;
	readonly label: string;
	readonly notes: string;
	/** The value in force today; null when the first value starts later. */
	readonly current: { readonly value: string; readonly effectiveFrom: string } | null;
	/** Every value, oldest first. A change is a new row from a later day, never an edit. */
	readonly history: { readonly value: string; readonly effectiveFrom: string; readonly label: string }[];
}

const notBuilt = (): never => {
	throw new ApiError(501, "not_implemented", "This isn't built yet.");
};

/**
 * Settings, Reconcile, recurring items, aliases, cards, money movements, SimpleFIN and weekly amounts;
 * `requireAdmin` guards them.
 */
export const adminRoutes = new Hono<AppEnv>()
	.get("/settings", requireAdmin("settings"), validate("query", emptyQuery), async (c) => {
		const today = c.get("clock").today;
		const stored = await c
			.get("db")
			.select(t.settingColumns)
			.from(t.settings)
			.where(ne(t.settings.key, SIMPLEFIN_KEY))
			.orderBy(asc(t.settings.key), asc(t.settings.effectiveFrom));
		// The admin's phone number is masked here as in the editor ("A number ending in NN"); a turned-off (blank) row stays blank.
		const rows = stored.map((r) => ({ ...r, value: maskedSettingValue(r.key, r.value) }));
		const keys = [...new Set(rows.map((r) => r.key))];
		const settings: SettingView[] = keys.map((key) => {
			const own = rows.filter((r) => r.key === key);
			const inForce = own.filter((r) => r.effectiveFrom <= today).at(-1);
			const latest = inForce ?? own.at(0);
			return {
				key,
				label: latest?.label ?? key,
				notes: latest?.notes ?? "",
				current:
					inForce === undefined ? null : { value: inForce.value, effectiveFrom: inForce.effectiveFrom },
				history: own.map((r) => ({ value: r.value, effectiveFrom: r.effectiveFrom, label: r.label })),
			};
		});
		return c.json({ today, settings });
	})

	// The Settings editor's data (MR-121): every key the app reads with its rows (the admin's phone number masked, the sealed
	// SimpleFIN row never selected). Checked on the way out against the wire schema the page parses.
	.get("/settings/snapshot", requireAdmin("settings"), validate("query", emptyQuery), async (c) => {
		const { snapshot } = await loadSettingsSnapshot(c.get("db"), c.get("clock"));
		return c.json(settingsSnapshotSchema.parse(snapshot));
	})

	// Change one setting: a NEW row from today or a later day, never an edit of an old one. Admin only (checked before the body is
	// read). Core's form check runs again on the Worker's own rows: a refusal, a stale save, a question to confirm and an
	// unknown key are 200 answers that write nothing. A repeat of the request id gets the first answer and writes once; the same
	// id for other changes is a 409.
	.put(
		"/settings/:key",
		requireAdmin("settings"),
		smallBody,
		validate("param", keyParam),
		validate("json", settingSaveBodySchema),
		async (c) => {
			const { key } = c.req.valid("param");
			const body = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const spec = settingSpec(key);
			if (spec === undefined) {
				const unknown: SettingSaveResult = { kind: "unknown", message: SETTING_UNKNOWN_WORDS };
				return c.json(unknown);
			}
			// What was asked, in a fixed order. A sensitive value is left out (the stored row is compared instead).
			const request = JSON.stringify([
				key,
				spec.sensitive ? null : body.value.trim(),
				body.effectiveFrom,
				body.expected,
			]);
			const first = await replaySetting(db, body.requestId, viewer, request, settingSaveResultSchema);
			if (first !== undefined) {
				if (spec.sensitive && first.kind === "saved") {
					const typed = settingValueCheck(spec, body.value);
					const [row] = await db
						.select({ value: t.settings.value })
						.from(t.settings)
						.where(and(eq(t.settings.key, key), eq(t.settings.effectiveFrom, first.effectiveFrom)));
					if (!typed.ok || row?.value !== typed.stored) {
						throw new ApiError(
							409,
							"conflict",
							"That request id was already used for something else. Make a new request.",
						);
					}
				}
				return c.json(first);
			}
			const { snapshot, rows } = await loadSettingsSnapshot(db, clock);
			const checked = settingFormCheck(snapshot, {
				key,
				value: body.value,
				effectiveFrom: body.effectiveFrom,
				expected: body.expected,
			});
			if (!checked.ok) {
				const answer: SettingSaveResult =
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			// Going live is asked first, and the server holds to it: no "yes" in the body, nothing is written.
			if (checked.confirm !== undefined && body.confirmed !== true) {
				const ask: SettingSaveResult = { kind: "confirm", confirm: checked.confirm };
				return c.json(ask);
			}
			const own = rows.filter((r) => r.key === key);
			const saved: SettingSaveResult = {
				kind: "saved",
				key,
				effectiveFrom: checked.request.effectiveFrom,
			};
			const before = valueInForce(own, checked.request.effectiveFrom)?.value ?? null;
			const wrote = await persistSetting(db, {
				key,
				day: checked.request.effectiveFrom,
				value: checked.stored,
				label: checked.label,
				before,
				sensitive: spec.sensitive,
				rowCount: own.length,
				newest: own.at(-1)?.effectiveFrom ?? "none",
				requestId: body.requestId,
				request,
				viewer,
				clock,
				answer: saved,
			});
			if (wrote) return c.json(saved);
			// Nothing written: a copy of this very press may have just written it, else the key changed under us.
			const raced = await replaySetting(db, body.requestId, viewer, request, settingSaveResultSchema);
			if (raced !== undefined) return c.json(raced);
			const stale: SettingSaveResult = { kind: "stale", message: SETTING_STALE_WORDS };
			return c.json(stale);
		},
	)

	// Turn an optional key off from a day (a new blank row). Admin only, before the body is read; core's check runs on the
	// Worker's own rows. A repeat of the request id gets the first answer.
	.post(
		"/settings/:key/off",
		requireAdmin("settings"),
		smallBody,
		validate("param", keyParam),
		validate("json", settingOffBodySchema),
		async (c) => {
			const { key } = c.req.valid("param");
			const answer = await turnOffSetting(
				{ db: c.get("db"), viewer: c.get("viewer"), clock: c.get("clock") },
				key,
				c.req.valid("json"),
			);
			return c.json(answer);
		},
	)

	// Edit the value of a change that waits for a day after today (its key and day never change). Same rules as a save.
	.put(
		"/settings/:key/:day",
		requireAdmin("settings"),
		smallBody,
		validate("param", keyDayParam),
		validate("json", settingEditBodySchema),
		async (c) => {
			const { key, day } = c.req.valid("param");
			const answer = await editSetting(
				{ db: c.get("db"), viewer: c.get("viewer"), clock: c.get("clock") },
				key,
				parseIsoDate(day),
				c.req.valid("json"),
			);
			return c.json(answer);
		},
	)

	// Take back a change that waits for a day after today: its row is written to the audit log, then removed (migration 0009).
	.post(
		"/settings/:key/:day/remove",
		requireAdmin("settings"),
		smallBody,
		validate("param", keyDayParam),
		validate("json", settingRemoveBodySchema),
		async (c) => {
			const { key, day } = c.req.valid("param");
			const answer = await removeSetting(
				{ db: c.get("db"), viewer: c.get("viewer"), clock: c.get("clock") },
				key,
				parseIsoDate(day),
				c.req.valid("json"),
			);
			return c.json(answer);
		},
	)

	.get("/reconcile", requireAdmin("reconcile"), validate("query", reconcileQuery), async (c) => {
		const { run } = c.req.valid("query");
		const clock = c.get("clock");
		const viewer = c.get("viewer");
		const db = c.get("db");
		const [household, record, runs, pulls] = await Promise.all([
			loadHousehold(db),
			loadJobHealth(db),
			db.select().from(t.reconcileRuns).orderBy(desc(t.reconcileRuns.startedAt), desc(t.reconcileRuns.id)),
			db
				.select({ pull: t.pullLog, role: t.accounts.role })
				.from(t.pullLog)
				.innerJoin(t.accounts, eq(t.pullLog.accountId, t.accounts.id))
				.orderBy(desc(t.pullLog.pulledAt), asc(t.accounts.role)),
		]);
		if (run !== undefined && !runs.some((r) => r.id === run)) {
			throw new ApiError(404, "not_found", "There is no reconcile run with that id.");
		}
		const settings = settingsOn(household, clock);
		const lists = await loadReconcileLists(db, household, clock, settings);
		const { plan: undoPlan, undoneAt } = await loadUndo(db, runs);
		const chosenRuns = runs
			.filter((r) => run === undefined || r.id === run)
			.map((r) => runView(r, undoneAt.get(r.id)));
		const pullViews: PullView[] = pulls
			.filter(({ pull }) => run === undefined || pull.runId === run)
			.map(({ pull, role }) => ({
				id: pull.id,
				runId: pull.runId,
				accountRole: role,
				pulledAt: pull.pulledAt,
				ok: pull.ok,
				error: pull.error,
				itemCount: pull.itemCount,
				pendingCount: pull.pendingCount,
				bankUpdatedOn: pull.bankUpdatedOn === null ? null : parseIsoDate(pull.bankUpdatedOn),
			}));
		const amountChanged = household.entries.filter((e) => e.previousAmountCents !== undefined);
		// Each item carries its entry, built once through the viewer's privacy (notes and envelope names masked).
		const withEntry = <T extends { readonly entryId: string }>(items: readonly T[]) => {
			const byId = new Map(household.entries.map((e) => [e.id, e]));
			const entries = items.flatMap((i) => byId.get(i.entryId) ?? []);
			const views = new Map(entryViews(household, clock, viewer, entries).map((v) => [v.id, v]));
			return items.flatMap((item) => {
				const entry = views.get(item.entryId);
				return entry === undefined ? [] : [{ ...item, entry }];
			});
		};
		const newest = runs.at(0);
		const body: ReconcileResponse = {
			undo: undoPlan.offer,
			mode: settings.reconcileMode,
			timeZone: settings.timeZone,
			health: jobHealthView(record, settings.reconcileMode, clock, viewer),
			lastRun: newest === undefined ? null : runView(newest, undoneAt.get(newest.id)),
			runs: chosenRuns,
			pulls: pullViews,
			bankAccounts: bankAccountFacts(await db.select().from(t.bankAccounts)),
			needsAdmin: {
				amountDiffers: entryViews(household, clock, viewer, amountChanged),
				dropAsks: withEntry(lists.dropAsks),
				didntPost: withEntry(lists.didntPost),
				notAtBank: withEntry(lists.notAtBank),
			},
		};
		return c.json(body);
	})

	// A button on one item. Admin only (checked before the body is read). The item must still be waiting; core's plan says
	// what is written (archive, or start the roll cap over, or end the recurring item); the answer is kept with the audit
	// line so a repeat of the request id gets it back.
	.post(
		"/reconcile/actions",
		requireAdmin("reconcile"),
		smallBody,
		validate("json", reconcileActionBodySchema),
		async (c) => {
			const { itemId, action, requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const refuse = (message: string): ReconcileActionResult => ({ kind: "refused", message });
			const parsed = parseReconcileItemId(itemId);
			if (parsed === undefined)
				return c.json(refuse("That item isn't waiting on you any more. Reload the page."));
			const first = await replayByRequest(db, parsed.entryId, requestId, viewer, reconcileActionResultSchema);
			if (first !== undefined) {
				// A retry of one press is the same press: the same request id with another item or button is a mistake.
				if (first.kind === "done" && (first.itemId !== itemId || first.action !== action)) {
					throw new ApiError(
						409,
						"conflict",
						"That request id was already used for a different button. Make a new request.",
					);
				}
				return c.json(first);
			}
			const household = await loadHousehold(db);
			const settings = settingsOn(household, clock);
			const lists = await loadReconcileLists(db, household, clock, settings);
			const entry = household.entries.find((e) => e.id === parsed.entryId);
			const item = lists.didntPost.find((i) => i.entryId === parsed.entryId);
			const recurringItem = household.recurring.find((r) => r.id === entry?.recurringId);
			const plan = planReconcileAction({
				itemId,
				action,
				lists,
				entry:
					entry === undefined
						? undefined
						: {
								id: entry.id,
								date: entry.date,
								...(entry.scheduledDate === undefined ? {} : { scheduledDate: entry.scheduledDate }),
								locked: isLocked(entry),
								...(recurringItem === undefined
									? {}
									: {
											recurring: { id: recurringItem.id, schedule: recurringItem.schedule },
										}),
							},
				today: clock.today,
			});
			if (!plan.ok || entry === undefined)
				return c.json(
					refuse(plan.ok ? "That item isn't waiting on you any more. Reload the page." : plan.message),
				);
			const answer: ReconcileActionResult = { kind: "done", itemId, action, message: plan.message };
			const done = await persistReconcileAction(db, {
				entryId: entry.id,
				updatedAt: entry.updatedAt,
				requestId,
				itemId,
				action,
				viewer,
				clock,
				archive: plan.archive,
				...(plan.restartRollOn === undefined || item === undefined
					? {}
					: { restartRoll: { on: plan.restartRollOn, from: item.origin } }),
				...(plan.archiveRecurring === undefined ? {} : { archiveRecurring: plan.archiveRecurring }),
				...(plan.endRecurring === undefined
					? {}
					: {
							endRecurring: {
								id: plan.endRecurring.id,
								on: plan.endRecurring.on,
								before: recurringItem?.schedule.end ?? null,
							},
						}),
				answer,
			});
			if (done) return c.json(answer);
			const raced = await replayByRequest(db, entry.id, requestId, viewer, reconcileActionResultSchema);
			if (raced !== undefined) return c.json(raced);
			return c.json(refuse("That item changed while you were saving. Reload the page."));
		},
	)

	.get("/recurring", requireAdmin("recurring"), validate("query", emptyQuery), async (c) => {
		const rows = await c
			.get("db")
			.select()
			.from(t.recurring)
			.where(isNull(t.recurring.archivedAt))
			.orderBy(asc(t.recurring.id));
		return c.json({
			recurring: rows.map((r) => ({
				id: r.id,
				name: r.name,
				amountCents: r.amountCents,
				kind: kindFromColumns(r),
				paycheck: r.paycheck,
				unit: r.unit,
				every: r.every,
				weekday: r.weekday,
				dayOfMonth: r.dayOfMonth,
				lastDay: r.lastDay,
				startDate: r.startDate,
				endDate: r.endDate,
				shift: r.shift,
			})),
		});
	})

	// The Recurring items page's data (MR-124): today and the active items, each with the entries tied to it and whether it is the
	// mortgage set-aside. Checked on the way out against the wire schema the page parses.
	.get("/recurring/snapshot", requireAdmin("recurring"), validate("query", emptyQuery), async (c) => {
		const snapshot = await loadRecurringSnapshot(c.get("db"), c.get("clock"));
		return c.json(recurringSnapshotSchema.parse(snapshot));
	})

	// Save an item (no `id` = a new one). Admin only (checked before the body is read). Core's check runs again on the Worker's own
	// rows: a refusal is a 200 answer with core's words and writes nothing; an item that isn't there is `gone`, and one that changed
	// since the page read it is `stale`. A new amount, schedule or paycheck flag on a running item ends the old row the day before
	// and starts a new one; a name, kind or end day is edited in place. A repeat of the request id gets the first answer and writes
	// once; the same id with other changes is a 409.
	.post(
		"/recurring",
		requireAdmin("recurring"),
		smallBody,
		validate("json", recurringSaveBodySchema),
		async (c) => {
			const { requestId, ...body } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const s = body.schedule;
			// What was asked, in a fixed field order: a repeat must match it exactly.
			const request = JSON.stringify([
				"save",
				body.id ?? null,
				body.basis ?? null,
				body.name,
				body.amountCents,
				body.kind,
				body.paycheck ?? null,
				s.unit,
				s.every,
				s.unit === "week" ? s.weekday : s.day,
				s.start,
				s.end ?? null,
				s.shift,
			]);
			const first = await replayRecurring(db, requestId, viewer, request, recurringSaveResultSchema);
			if (first !== undefined) return c.json(first);

			const snapshot = await loadRecurringSnapshot(db, clock);
			const asked: RecurringSaveRequest = body;
			const checked = recurringSaveCheck(snapshot, asked);
			if (!checked.ok) {
				const answer: RecurringSaveResult =
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const { plan } = checked;
			const write = { requestId, request, viewer, clock };
			const again = async () => {
				const raced = await replayRecurring(db, requestId, viewer, request, recurringSaveResultSchema);
				return raced === undefined ? undefined : c.json(raced);
			};
			const changedUnderYou = async () => {
				const raced = await again();
				if (raced !== undefined) return raced;
				const stale: RecurringSaveResult = { kind: "stale", message: RECURRING_STALE_WORDS };
				return c.json(stale);
			};

			if (plan.kind === "same") {
				const same: RecurringSaveResult = { kind: "saved", id: plan.id, change: "same" };
				return c.json(same);
			}
			if (plan.kind === "create") {
				const created: RecurringSaveResult = {
					kind: "saved",
					id: recurringIdFor(requestId),
					change: "created",
				};
				try {
					await persistNewItem(db, { ...write, fields: plan.fields, answer: created });
					return c.json(created);
				} catch (error) {
					// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
					const raced = await again();
					if (raced === undefined) throw error;
					return raced;
				}
			}
			if (plan.kind === "edit") {
				const edited: RecurringSaveResult = { kind: "saved", id: plan.id, change: "edited" };
				const done = await persistItemEdit(db, {
					...write,
					id: plan.id,
					before: plan.before,
					fields: plan.fields,
					answer: edited,
				});
				return done ? c.json(edited) : changedUnderYou();
			}
			const changed: RecurringSaveResult = {
				kind: "saved",
				id: recurringIdFor(requestId),
				change: "changed",
				endedOn: plan.endOn,
			};
			try {
				const done = await persistRuleChange(db, {
					...write,
					id: plan.id,
					before: plan.before,
					endOn: plan.endOn,
					fields: plan.fields,
					answer: changed,
				});
				return done ? c.json(changed) : await changedUnderYou();
			} catch (error) {
				const raced = await again();
				if (raced === undefined) throw error;
				return raced;
			}
		},
	)

	// End an item on a day: the row stays (the past keeps its rule), and nothing after that day falls. Same request-id rules as a save.
	.post(
		"/recurring/:id/end",
		requireAdmin("recurring"),
		smallBody,
		validate("param", idParam),
		validate("json", recurringEndBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, on } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify(["end", id, basis, on]);
			const first = await replayRecurring(db, requestId, viewer, request, recurringEndResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = recurringEndCheck(await loadRecurringSnapshot(db, clock), { id, basis, on });
			if (!checked.ok) {
				const answer: RecurringEndResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const ended: RecurringEndResult = { kind: "ended", on, same: checked.same };
			if (checked.same) return c.json(ended);
			const done = await persistItemEnd(db, {
				id,
				requestId,
				request,
				viewer,
				clock,
				before: checked.plan.before,
				endOn: on,
				answer: ended,
			});
			if (done) return c.json(ended);
			const raced = await replayRecurring(db, requestId, viewer, request, recurringEndResultSchema);
			const stale: RecurringEndResult = { kind: "stale", message: RECURRING_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	)

	// Remove an item: it is archived (it leaves the list and the forecast), never deleted. Same request-id rules as a save.
	.post(
		"/recurring/:id/remove",
		requireAdmin("recurring"),
		smallBody,
		validate("param", idParam),
		validate("json", recurringRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify(["remove", id, basis]);
			const first = await replayRecurring(db, requestId, viewer, request, recurringRemoveResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = recurringRemoveCheck(await loadRecurringSnapshot(db, clock), { id, basis });
			if (!checked.ok) {
				const answer: RecurringRemoveResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const removed: RecurringRemoveResult = { kind: "removed" };
			const done = await persistItemRemove(db, {
				id,
				requestId,
				request,
				viewer,
				clock,
				before: checked.before,
				answer: removed,
			});
			if (done) return c.json(removed);
			const raced = await replayRecurring(db, requestId, viewer, request, recurringRemoveResultSchema);
			const stale: RecurringRemoveResult = { kind: "stale", message: RECURRING_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	)

	.get("/aliases", requireAdmin("aliases"), validate("query", emptyQuery), async (c) => {
		const rows = await c
			.get("db")
			.select()
			.from(t.aliases)
			.where(isNull(t.aliases.archivedAt))
			.orderBy(asc(t.aliases.id));
		return c.json({
			aliases: rows.map((r) => ({
				id: r.id,
				match: r.match,
				merchant: r.merchant,
				envelopeId: r.envelopeId,
				owner: r.owner,
				cardPayment: r.cardPayment,
				notes: r.notes,
			})),
		});
	})

	// The Aliases page's data (MR-118): the active rows, what an alias may point at, the money movements, the bank words and the
	// recent bank lines. Checked on the way out against the wire schema the page parses.
	.get("/aliases/snapshot", requireAdmin("aliases"), validate("query", emptyQuery), async (c) => {
		const snapshot = await loadAliasesSnapshot(c.get("db"), c.get("clock"), c.get("viewer"), false, true);
		return c.json(aliasesSnapshotSchema.parse(snapshot));
	})

	// Save a row (no `id` = a new one). Admin only (checked before the body is read). The form is checked again by core on the
	// Worker's own rows: a refusal is a 200 answer with core's words and writes nothing; a row that isn't there is `gone`. A
	// repeat of the request id gets the first answer and writes once; the same id with other changes is a 409.
	.post("/aliases", requireAdmin("aliases"), smallBody, validate("json", aliasSaveBodySchema), async (c) => {
		const body = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		// What was asked, in a fixed field order: a repeat must match it exactly.
		const request = JSON.stringify([
			body.id ?? null,
			body.match,
			body.merchant,
			body.envelopeId ?? null,
			body.owner ?? null,
			body.cardPayment,
			body.notes,
			// An apply is part of what was asked; a save without one reads as it always did.
			...(body.apply === undefined ? [] : [body.apply.asOf, body.apply.count]),
		]);
		// An apply's numbers are worked out from the audit log, so a repeat says what the first answer did.
		const withApplied = async (saved: AliasSaveResult): Promise<AliasSaveResult> => {
			if (saved.kind !== "saved" || body.apply === undefined) return saved;
			const applied = await appliedFor(db, saved.id, body.requestId);
			return applied === undefined ? saved : { ...saved, applied };
		};
		const first = await replayAlias(db, body.requestId, viewer, request, aliasSaveResultSchema);
		if (first !== undefined) return c.json(await withApplied(first));

		const snapshot = await loadAliasesSnapshot(db, clock, viewer);
		const current = body.id === undefined ? undefined : snapshot.aliases.find((a) => a.id === body.id);
		if (body.id !== undefined && current === undefined) {
			const gone: AliasSaveResult = { kind: "gone", message: ALIAS_GONE_WORDS };
			return c.json(gone);
		}
		const checked = aliasFormCheck(snapshot, {
			...(body.id === undefined ? {} : { id: body.id }),
			match: body.match,
			merchant: body.merchant,
			envelopeId: body.envelopeId ?? "",
			owner: body.owner ?? "",
			cardPayment: body.cardPayment,
			notes: body.notes,
		});
		if (!checked.ok) {
			const refused: AliasSaveResult = { kind: "refused", errors: checked.errors, first: checked.first };
			return c.json(refused);
		}
		const fields = fieldsOf(checked.request);
		const write = { requestId: body.requestId, request, viewer, clock };
		const again = async () => {
			const raced = await replayAlias(db, body.requestId, viewer, request, aliasSaveResultSchema);
			return raced === undefined ? undefined : c.json(await withApplied(raced));
		};

		// "Yes, also apply it to the earlier entries": the entries the question was about and that are still untouched.
		let apply: AliasApplyWrite | undefined;
		if (body.apply !== undefined) {
			const shownAt = Math.min(Date.parse(body.apply.asOf), clock.now.getTime());
			if (Number.isNaN(shownAt)) throw new ApiError(400, "invalid_request", "That moment isn't a real time.");
			const id = current?.id ?? aliasIdFor(body.requestId);
			const reading = await readApply(db, clock, viewer, snapshot, {
				...(current === undefined ? {} : { before: current }),
				after: recordOfRequest(id, checked.request),
				again: true,
				shownAt,
				cap: Number.MAX_SAFE_INTEGER,
			});
			// The window is cut first (the newest `count`, the ones the question was about), then an entry changed since the
			// question was asked is dropped from it and said so in the answer (`skipped`), so a changed entry never lets
			// one the admin was not shown slip in behind it.
			const window = reading.plan.changes.slice(0, body.apply.count);
			const chosen = window.flatMap((change) => {
				const stored = reading.stored.get(change.entryId);
				return stored === undefined || Date.parse(stored.updatedAt) > shownAt ? [] : [{ change, stored }];
			});
			apply = {
				expected: body.apply.count,
				rest: reading.plan.changes.length - window.length,
				entries: chosen.map(({ change, stored }) => ({
					entryId: stored.id,
					updatedAt: stored.updatedAt,
					amountCents: stored.amountCents,
					before: {
						merchant: stored.merchant ?? null,
						owner: stored.owner,
						envelopeId: stored.parts.at(0)?.envelopeId ?? null,
					},
					...(change.merchant === undefined ? {} : { merchant: change.merchant }),
					...(change.owner === undefined ? {} : { owner: change.owner }),
					...(change.envelopeId === undefined ? {} : { envelopeId: change.envelopeId }),
				})),
			};
		}

		if (current === undefined) {
			try {
				const id = await persistNewAlias(db, {
					...write,
					fields,
					answer: { kind: "saved", id: aliasIdFor(body.requestId) },
					...(apply === undefined ? {} : { apply }),
				});
				const saved: AliasSaveResult = { kind: "saved", id };
				return c.json(await withApplied(saved));
			} catch (error) {
				// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
				const raced = await again();
				if (raced === undefined) throw error;
				return raced;
			}
		}
		const saved: AliasSaveResult = { kind: "saved", id: current.id };
		const changed = await persistAliasChange(db, {
			...write,
			id: current.id,
			before: fieldsOf(current),
			fields,
			answer: saved,
			...(apply === undefined ? {} : { apply }),
		});
		if (changed) return c.json(await withApplied(saved));
		const raced = await again();
		if (raced !== undefined) return raced;
		const gone: AliasSaveResult = { kind: "gone", message: ALIAS_GONE_WORDS };
		return c.json(gone);
	})

	// The question before a save (MR-123): how many earlier entries the alias would change, and a few in words. Admin only, 403 before
	// the body is read. It writes nothing. The same form check as a save runs first, so a refusal reads the same.
	.post(
		"/aliases/apply-preview",
		requireAdmin("aliases"),
		smallBody,
		validate("json", aliasApplyPreviewBodySchema),
		async (c) => {
			const body = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const snapshot = await loadAliasesSnapshot(db, clock, viewer);
			const current = body.id === undefined ? undefined : snapshot.aliases.find((a) => a.id === body.id);
			if (body.id !== undefined && current === undefined) {
				const gone: AliasApplyPreviewResult = { kind: "gone", message: ALIAS_GONE_WORDS };
				return c.json(gone);
			}
			const checked = aliasFormCheck(snapshot, {
				...(body.id === undefined ? {} : { id: body.id }),
				match: body.match,
				merchant: body.merchant,
				envelopeId: body.envelopeId ?? "",
				owner: body.owner ?? "",
				cardPayment: body.cardPayment,
				notes: body.notes,
			});
			if (!checked.ok) {
				const refused: AliasApplyPreviewResult = {
					kind: "refused",
					errors: checked.errors,
					first: checked.first,
				};
				return c.json(refused);
			}
			const asOf = clock.now.toISOString();
			const { plan } = await readApply(db, clock, viewer, snapshot, {
				...(current === undefined ? {} : { before: current }),
				after: recordOfRequest(current?.id ?? "draft", checked.request),
				again: body.again === true,
				shownAt: clock.now.getTime(),
				cap: ALIAS_APPLY_CAP,
			});
			const preview: AliasApplyPreviewResult = {
				kind: "preview",
				asOf,
				count: plan.count,
				total: plan.total,
				rest: plan.rest,
				question: plan.question,
				sample: plan.sample,
				sampleMore: plan.sampleMore,
				heldWords: plan.heldWords,
				capWords: plan.capWords,
			};
			return c.json(aliasApplyPreviewResultSchema.parse(preview));
		},
	)

	// The question before a merge (MR-175): how many earlier entries the merged rows would change, in words. Admin only, 403 before
	// the body is read; it writes nothing. The same merge check as the write runs first, so a refusal reads the same.
	.post(
		"/aliases/merge-preview",
		requireAdmin("aliases"),
		smallBody,
		validate("json", aliasMergePreviewBodySchema),
		async (c) => {
			const body = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const snapshot = await loadAliasesSnapshot(db, clock, viewer);
			if (body.ids.some((id) => !snapshot.aliases.some((a) => a.id === id))) {
				const gone: AliasMergePreviewResult = { kind: "gone", message: ALIAS_GONE_WORDS };
				return c.json(gone);
			}
			const checked = aliasMergeCheck(snapshot, {
				ids: body.ids,
				keepId: body.keepId,
				merchant: body.merchant,
				envelopeId: body.envelopeId ?? "",
				owner: body.owner ?? "",
				removeCovered: body.removeCovered,
			});
			if (!checked.ok) {
				const refused: AliasMergePreviewResult = {
					kind: "refused",
					errors: checked.errors,
					first: checked.first,
				};
				return c.json(refused);
			}
			const asOf = clock.now.toISOString();
			const { plan } = await readMergeApply(db, clock, viewer, snapshot, {
				plan: checked.plan,
				shownAt: clock.now.getTime(),
				cap: ALIAS_APPLY_CAP,
			});
			const preview: AliasMergePreviewResult = {
				kind: "preview",
				asOf,
				count: plan.count,
				total: plan.total,
				rest: plan.rest,
				question: plan.question,
				sample: plan.sample,
				sampleMore: plan.sampleMore,
				heldWords: plan.heldWords,
				capWords: plan.capWords,
			};
			return c.json(aliasMergePreviewResultSchema.parse(preview));
		},
	)

	// Merge aliases (MR-175): the picked rows take one name, envelope and owner, the rows the kept words already catch are archived,
	// and (apply) the earlier entries are changed too, in one batch. Admin only (checked before the body is read). Core's check runs
	// again on the Worker's own rows: a refusal is a 200 answer with core's words and writes nothing; a picked row that isn't
	// there is `gone`. A repeat of the request id gets the first answer and writes once; the same id with other changes is a 409.
	.post(
		"/aliases/merge",
		requireAdmin("aliases"),
		smallBody,
		validate("json", aliasMergeBodySchema),
		async (c) => {
			const body = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			// What was asked, in a fixed field order: a repeat must match it exactly.
			const request = JSON.stringify([
				"merge",
				body.ids,
				body.keepId,
				body.merchant,
				body.envelopeId ?? null,
				body.owner ?? null,
				body.removeCovered,
				...(body.apply === undefined ? [] : [body.apply.asOf, body.apply.count]),
			]);
			const withApplied = async (merged: AliasMergeResult): Promise<AliasMergeResult> => {
				if (merged.kind !== "merged" || body.apply === undefined) return merged;
				const applied = await appliedFor(db, merged.id, body.requestId);
				return applied === undefined ? merged : { ...merged, applied };
			};
			const first = await replayAlias(db, body.requestId, viewer, request, aliasMergeResultSchema);
			if (first !== undefined) return c.json(await withApplied(first));

			const snapshot = await loadAliasesSnapshot(db, clock, viewer);
			if (body.ids.some((id) => !snapshot.aliases.some((a) => a.id === id))) {
				const gone: AliasMergeResult = { kind: "gone", message: ALIAS_GONE_WORDS };
				return c.json(gone);
			}
			const checked = aliasMergeCheck(snapshot, {
				ids: body.ids,
				keepId: body.keepId,
				merchant: body.merchant,
				envelopeId: body.envelopeId ?? "",
				owner: body.owner ?? "",
				removeCovered: body.removeCovered,
			});
			if (!checked.ok) {
				const refused: AliasMergeResult = { kind: "refused", errors: checked.errors, first: checked.first };
				return c.json(refused);
			}
			const { plan } = checked;
			const merged: AliasMergeResult = {
				kind: "merged",
				id: plan.kept.id,
				removed: plan.removedIds.length,
				changed: plan.changed,
			};
			let apply: AliasApplyWrite | undefined;
			if (body.apply !== undefined) {
				const shownAt = Math.min(Date.parse(body.apply.asOf), clock.now.getTime());
				if (Number.isNaN(shownAt))
					throw new ApiError(400, "invalid_request", "That moment isn't a real time.");
				const reading = await readMergeApply(db, clock, viewer, snapshot, {
					plan,
					shownAt,
					cap: Number.MAX_SAFE_INTEGER,
				});
				apply = applyWriteOf(reading, body.apply.count, shownAt);
			}
			const rows = snapshot.aliases.filter((a) => plan.request.ids.includes(a.id));
			const writeRows = rows.map((before) => {
				const after = plan.survivors.find((s) => s.id === before.id) ?? before;
				return {
					id: before.id,
					before: fieldsOf(before),
					after: fieldsOf(after),
					removed: plan.removedIds.includes(before.id),
				};
			});
			const again = async () => {
				const raced = await replayAlias(db, body.requestId, viewer, request, aliasMergeResultSchema);
				return raced === undefined ? undefined : c.json(await withApplied(raced));
			};
			try {
				const done = await persistAliasMerge(db, {
					requestId: body.requestId,
					request,
					viewer,
					clock,
					answer: merged,
					keptId: plan.kept.id,
					rows: writeRows,
					...(apply === undefined ? {} : { apply }),
				});
				if (done) return c.json(await withApplied(merged));
			} catch (error) {
				const raced = await again();
				if (raced === undefined) throw error;
				return raced;
			}
			// Not written: a copy of this very press wrote it first, else a picked row isn't active any more.
			const raced = await again();
			if (raced !== undefined) return raced;
			const gone: AliasMergeResult = { kind: "gone", message: ALIAS_GONE_WORDS };
			return c.json(gone);
		},
	)

	// Remove a row: it is archived (it leaves the list and stops matching), never deleted. Same request-id rules as a save.
	.post(
		"/aliases/:id/remove",
		requireAdmin("aliases"),
		smallBody,
		validate("param", idParam),
		validate("json", aliasRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayAlias(db, requestId, viewer, id, aliasRemoveResultSchema);
			if (first !== undefined) return c.json(first);
			const removed: AliasRemoveResult = { kind: "removed" };
			const done = await persistAliasRemove(db, {
				id,
				requestId,
				request: id,
				viewer,
				clock,
				answer: removed,
			});
			if (done) return c.json(removed);
			const raced = await replayAlias(db, requestId, viewer, id, aliasRemoveResultSchema);
			// Not written: the row isn't active (never was, or already removed), unless a copy of this very press just wrote it.
			const gone: AliasRemoveResult = { kind: "gone", message: ALIAS_GONE_WORDS };
			return c.json(raced ?? gone);
		},
	)

	.get("/cards", requireAdmin("cards"), validate("query", emptyQuery), async (c) => {
		const rows = await c
			.get("db")
			.select()
			.from(t.cards)
			.where(isNull(t.cards.archivedAt))
			.orderBy(asc(t.cards.id));
		return c.json({
			cards: rows.map((r) => ({
				id: r.id,
				last4: r.last4,
				owner: r.owner,
				from: r.fromDate,
				to: r.toDate,
				notes: r.notes,
			})),
		});
	})

	// The Cards page's data (MR-126): the active rows, the people a card may belong to, and what reconcile reads a bank line with
	// (so the page's look-up reads a pasted line the same way; the line itself never reaches the Worker). Checked on the way out
	// against the wire schema the page parses.
	.get("/cards/snapshot", requireAdmin("cards"), validate("query", emptyQuery), async (c) => {
		const snapshot = await loadCardsSnapshot(c.get("db"), c.get("clock"));
		return c.json(cardsSnapshotSchema.parse(snapshot));
	})

	// Save a row (no `id` = a new one). Admin only (checked before the body is read). Core's check runs again on the Worker's own
	// rows: a refusal is a 200 answer with core's words and writes nothing; a row that isn't there is `gone`, and one that changed
	// since the page read it is `stale`. A repeat of the request id gets the first answer and writes once; the same id with other
	// changes is a 409.
	.post("/cards", requireAdmin("cards"), smallBody, validate("json", cardSaveBodySchema), async (c) => {
		const { requestId, ...body } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		// What was asked, in a fixed field order: a repeat must match it exactly.
		const request = JSON.stringify([
			"save",
			body.id ?? null,
			body.basis ?? null,
			body.last4,
			body.owner,
			body.from ?? null,
			body.to ?? null,
			body.notes,
		]);
		const first = await replayCard(db, requestId, viewer, request, cardSaveResultSchema);
		if (first !== undefined) return c.json(first);

		const checked = cardSaveCheck(await loadCardsSnapshot(db, clock), body);
		if (!checked.ok) {
			const answer: CardSaveResult =
				checked.kind === "refused"
					? { kind: "refused", errors: checked.errors, first: checked.first }
					: { kind: checked.kind, message: checked.message };
			return c.json(answer);
		}
		const { plan } = checked;
		const write = { requestId, request, viewer, clock };
		const again = async () => {
			const raced = await replayCard(db, requestId, viewer, request, cardSaveResultSchema);
			return raced === undefined ? undefined : c.json(raced);
		};
		if (plan.kind === "same") {
			const same: CardSaveResult = { kind: "saved", id: plan.id, change: "same" };
			return c.json(same);
		}
		if (plan.kind === "create") {
			const created: CardSaveResult = { kind: "saved", id: cardIdFor(requestId), change: "created" };
			try {
				const id = await persistNewCard(db, { ...write, fields: plan.fields, answer: created });
				if (id !== undefined) return c.json(created);
				// Not written: a copy of this very press wrote it first, else another tab's row now overlaps these days.
				const raced = await again();
				if (raced !== undefined) return raced;
				const stale: CardSaveResult = { kind: "stale", message: CARD_STALE_WORDS };
				return c.json(stale);
			} catch (error) {
				// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
				const raced = await again();
				if (raced === undefined) throw error;
				return raced;
			}
		}
		const edited: CardSaveResult = { kind: "saved", id: plan.id, change: "edited" };
		const done = await persistCardEdit(db, {
			...write,
			id: plan.id,
			before: plan.before,
			fields: plan.fields,
			answer: edited,
		});
		if (done) return c.json(edited);
		const raced = await again();
		if (raced !== undefined) return raced;
		const stale: CardSaveResult = { kind: "stale", message: CARD_STALE_WORDS };
		return c.json(stale);
	})

	// End a row on a day (or, with `on: null`, give it no last day): the row stays (the past keeps its owner). Same request-id rules
	// as a save.
	.post(
		"/cards/:id/end",
		requireAdmin("cards"),
		smallBody,
		validate("param", idParam),
		validate("json", cardEndBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, on } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify(["end", id, basis, on]);
			const first = await replayCard(db, requestId, viewer, request, cardEndResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = cardEndCheck(await loadCardsSnapshot(db, clock), { id, basis, on });
			if (!checked.ok) {
				const answer: CardEndResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const ended: CardEndResult = { kind: "ended", on, same: checked.same };
			if (checked.same) return c.json(ended);
			const done = await persistCardEnd(db, {
				id,
				requestId,
				request,
				viewer,
				clock,
				before: checked.plan.before,
				endOn: on,
				answer: ended,
			});
			if (done) return c.json(ended);
			const raced = await replayCard(db, requestId, viewer, request, cardEndResultSchema);
			const stale: CardEndResult = { kind: "stale", message: CARD_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	)

	// Remove a row: it is archived (it leaves the list and stops mapping its card), never deleted. Same request-id rules as a save.
	.post(
		"/cards/:id/remove",
		requireAdmin("cards"),
		smallBody,
		validate("param", idParam),
		validate("json", cardRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify(["remove", id, basis]);
			const first = await replayCard(db, requestId, viewer, request, cardRemoveResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = cardRemoveCheck(await loadCardsSnapshot(db, clock), { id, basis });
			if (!checked.ok) {
				const answer: CardRemoveResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const removed: CardRemoveResult = { kind: "removed" };
			const done = await persistCardRemove(db, {
				id,
				requestId,
				request,
				viewer,
				clock,
				before: checked.before,
				answer: removed,
			});
			if (done) return c.json(removed);
			const raced = await replayCard(db, requestId, viewer, request, cardRemoveResultSchema);
			const stale: CardRemoveResult = { kind: "stale", message: CARD_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	)

	.get("/money-movements", requireAdmin("movements"), validate("query", emptyQuery), async (c) => {
		const rows = await c
			.get("db")
			.select()
			.from(t.moneyMovements)
			.where(isNull(t.moneyMovements.archivedAt))
			.orderBy(asc(t.moneyMovements.id));
		return c.json({
			moneyMovements: rows.map((r) => ({
				id: r.id,
				match: r.match,
				moneyIn: r.moneyIn,
				moneyOut: r.moneyOut,
				personId: r.personId,
			})),
		});
	})

	// The Money movements page's data (MR-122): the active rows with their ids, everyone an allowance may be for, the aliases (to
	// warn about shared words), the bank words and the recent bank lines. Checked on the way out against the wire schema.
	.get("/money-movements/snapshot", requireAdmin("movements"), validate("query", emptyQuery), async (c) => {
		const snapshot = await loadMovementsSnapshot(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(movementsSnapshotSchema.parse(snapshot));
	})

	// Save a row (no `id` = a new one). Admin only (checked before the body is read). The form is checked again by core on the
	// Worker's own rows: a refusal is a 200 answer with core's words and writes nothing; a row that isn't there is `gone`. A
	// repeat of the request id gets the first answer and writes once; the same id with other changes is a 409.
	.post(
		"/money-movements",
		requireAdmin("movements"),
		smallBody,
		validate("json", movementSaveBodySchema),
		async (c) => {
			const body = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			// What was asked, in a fixed field order: a repeat must match it exactly.
			const request = JSON.stringify([
				body.id ?? null,
				body.match,
				body.moneyIn ?? null,
				body.moneyOut ?? null,
				body.personId ?? null,
			]);
			const first = await replayMovement(db, body.requestId, viewer, request, movementSaveResultSchema);
			if (first !== undefined) return c.json(first);

			const snapshot = await loadMovementsSnapshot(db, clock, viewer);
			const current = body.id === undefined ? undefined : snapshot.movements.find((m) => m.id === body.id);
			const gone: MovementSaveResult = { kind: "gone", message: MOVEMENT_GONE_WORDS };
			if (body.id !== undefined && current === undefined) return c.json(gone);
			const checked = movementFormCheck(snapshot, {
				...(body.id === undefined ? {} : { id: body.id }),
				match: body.match,
				moneyIn: body.moneyIn ?? "",
				moneyOut: body.moneyOut ?? "",
				personId: body.personId ?? "",
			});
			if (!checked.ok) {
				const refused: MovementSaveResult = { kind: "refused", errors: checked.errors, first: checked.first };
				return c.json(refused);
			}
			const fields = movementFieldsOf(checked.request);
			const write = { requestId: body.requestId, request, viewer, clock };
			const again = async () => {
				const raced = await replayMovement(db, body.requestId, viewer, request, movementSaveResultSchema);
				return raced === undefined ? undefined : c.json(raced);
			};

			if (current === undefined) {
				try {
					const id = await persistNewMovement(db, {
						...write,
						fields,
						answer: { kind: "saved", id: movementIdFor(body.requestId) },
					});
					const saved: MovementSaveResult = { kind: "saved", id };
					return c.json(saved);
				} catch (error) {
					// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
					const raced = await again();
					if (raced === undefined) throw error;
					return raced;
				}
			}
			const saved: MovementSaveResult = { kind: "saved", id: current.id };
			const changed = await persistMovementChange(db, {
				...write,
				id: current.id,
				before: movementFieldsOf(current),
				fields,
				answer: saved,
			});
			if (changed) return c.json(saved);
			const raced = await again();
			return raced ?? c.json(gone);
		},
	)

	// Remove a row: it is archived (it leaves the list and stops matching), never deleted. Same request-id rules as a save.
	.post(
		"/money-movements/:id/remove",
		requireAdmin("movements"),
		smallBody,
		validate("param", idParam),
		validate("json", movementRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayMovement(db, requestId, viewer, id, movementRemoveResultSchema);
			if (first !== undefined) return c.json(first);
			const removed: MovementRemoveResult = { kind: "removed" };
			const done = await persistMovementRemove(db, {
				id,
				requestId,
				request: id,
				viewer,
				clock,
				answer: removed,
			});
			if (done) return c.json(removed);
			const raced = await replayMovement(db, requestId, viewer, id, movementRemoveResultSchema);
			// Not written: the row isn't active (never was, or already removed), unless a copy of this very press just wrote it.
			const gone: MovementRemoveResult = { kind: "gone", message: MOVEMENT_GONE_WORDS };
			return c.json(raced ?? gone);
		},
	)

	// "Pull now": the same pull and reconcile as the schedule, on demand, in the mode Settings say. One at a time (see
	// `pull/now.ts`); every outcome is a 200 with plain words, so the page can show it.
	.post("/reconcile/pull", requireAdmin("reconcile"), validate("query", emptyQuery), async (c) => {
		const answer = await pullNow(c.get("db"), c.get("viewer").id, c.get("clock").now, {
			settingsKey: c.env.SETTINGS_KEY,
		});
		return c.json(answer);
	})

	// "Undo the last reconcile" (MR-370): admin only, once per run, idempotent on its request id. Every answer is a 200 in words,
	// except another person's repeat of a request id (409).
	.post(
		"/reconcile/undo",
		requireAdmin("reconcile"),
		smallBody,
		validate("json", reconcileUndoBodySchema),
		async (c) => {
			const { requestId, runId } = c.req.valid("json");
			return c.json(await undoLastReconcile(c.get("db"), c.get("viewer"), c.get("clock"), requestId, runId));
		},
	)

	// The change history (MR-371): who did what and when, in words, by area and a page at a time. No amounts, notes or names.
	.get(
		"/reconcile/history",
		requireAdmin("reconcile"),
		validate("query", auditHistoryQuerySchema),
		async (c) => {
			const { area, skip } = c.req.valid("query");
			return c.json(auditHistoryPageSchema.parse(await loadAuditHistory(c.get("db"), area, skip)));
		},
	)

	// SimpleFIN: whether a connection is stored and the encryption key is usable. Never the access URL (nor the sealed
	// text): the status is yes / no and the key's state. "Connected" means stored AND readable with the current key.
	.get("/simplefin", requireAdmin("simplefin"), validate("query", emptyQuery), async (c) => {
		const db = c.get("db");
		const [{ row }, sealed, key] = await Promise.all([
			loadJobHealth(db),
			loadSealed(db),
			loadSettingsKey(c.env.SETTINGS_KEY),
		]);
		const readable =
			sealed !== null && key.ok && (await openText(key.key, sealed, SIMPLEFIN_KEY)) !== undefined;
		const needsRelogin = row?.needsRelogin ?? false;
		const body: SimplefinStatus = {
			connected: readable,
			key: key.ok ? "ready" : key.problem,
			unreadable: sealed !== null && !readable,
			lastTestAt: row?.lastGoodPullAt ?? null,
			needsRelogin,
		};
		return c.json(body);
	})

	// Paste a setup token: the key is checked FIRST (a token is one-use, so a missing key must not spend it), the Worker
	// claims the token, and the access URL is stored encrypted. Every refusal is a 200 with plain words and writes nothing.
	// Nothing about the token, the claim URL or the access URL is logged, echoed, put in an error or audited.
	.post(
		"/simplefin/token",
		requireAdmin("simplefin"),
		smallBody,
		validate("json", simplefinTokenRequestSchema),
		async (c) => {
			const { token } = c.req.valid("json");
			const key = await loadSettingsKey(c.env.SETTINGS_KEY);
			if (!key.ok) {
				return c.json(simplefinRefusal(key.problem === "missing" ? "key-missing" : "key-invalid"));
			}
			// A connection that opens is not replaced by a re-paste (the token would be spent for nothing): Disconnect first.
			// One that can't be opened (stored under another key) may be replaced: saving again re-encrypts it.
			const existing = await loadSealed(c.get("db"));
			if (existing !== null && (await openText(key.key, existing, SIMPLEFIN_KEY)) !== undefined) {
				return c.json(simplefinRefusal("already-connected"));
			}
			const claimed = await claimSetupToken(token);
			if (!claimed.ok) return c.json(simplefinRefusal(claimed.reason));
			try {
				const sealed = await sealText(key.key, claimed.accessUrl, SIMPLEFIN_KEY);
				await saveSealed(c.get("db"), sealed, c.get("viewer").id, c.get("clock").now.toISOString());
			} catch {
				return c.json(simplefinRefusal("not-saved"));
			}
			const answer: SimplefinConnectResult = { kind: "connected" };
			return c.json(answer);
		},
	)

	// Disconnect: wipes the stored value. Needs no key (a lost key must not trap an old value), and a repeat is fine.
	.delete("/simplefin", requireAdmin("simplefin"), validate("query", emptyQuery), async (c) => {
		await wipeSealed(c.get("db"), c.get("viewer").id, c.get("clock").now.toISOString());
		// What SimpleFIN last said about each account goes with the access (MR-600).
		await c.get("db").delete(t.bankAccounts);
		const answer: SimplefinDisconnectResult = { kind: "disconnected" };
		return c.json(answer);
	})

	.get(
		"/envelopes/:id/weekly-amounts",
		requireAdmin("weeklyAmounts"),
		validate("param", idParam),
		async (c) => {
			const { id } = c.req.valid("param");
			const db = c.get("db");
			const [envelope] = await db
				.select()
				.from(t.envelopes)
				.where(and(eq(t.envelopes.id, id), isNull(t.envelopes.archivedAt)));
			if (envelope === undefined) throw new ApiError(404, "not_found", "There is no envelope with that id.");
			if (envelope.cadence !== "weekly") {
				throw new ApiError(400, "invalid_request", "Only a weekly envelope has weekly amounts.");
			}
			const amounts = await db
				.select()
				.from(t.envelopeWeeklyAmounts)
				.where(eq(t.envelopeWeeklyAmounts.envelopeId, id))
				.orderBy(asc(t.envelopeWeeklyAmounts.effectiveFrom));
			return c.json({
				envelopeId: id,
				amounts: amounts.map((a) => ({ from: parseIsoDate(a.effectiveFrom), cents: a.cents })),
			});
		},
	);

// The writes that come later: guarded now, nothing written.
const PARAMS = [
	[":date", dateParam],
	[":id", idParam],
	[":key", keyParam],
] as const;
for (const route of API_ROUTES) {
	if (route.access !== "admin" || route.stub !== true) continue;
	const path = route.path.replace(/^\/api/, "");
	const params = PARAMS.find(([marker]) => path.includes(marker))?.[1];
	adminRoutes.on(
		route.method,
		path,
		requireAdmin(route.action),
		...(params === undefined ? [] : [checkParams(params)]),
		() => notBuilt(),
	);
}
