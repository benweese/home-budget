/**
 * The routes only an Admin may call: Settings, the Reconcile page, the recurring / alias / card / money-movement
 * lists, SimpleFIN status and a weekly envelope's amounts. Every one starts with its guard (`requireAdmin`), so a
 * Member is refused (403) before the request's inputs are even looked at. The writes that come with later work are
 * listed in `API_ROUTES` and registered at the bottom: they refuse a Member (403) and answer an Admin 501, so the
 * guard is covered now and nothing is written.
 */

import { DROP_ASK_DAYS, parseIsoDate } from "@home-budget/core";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import * as t from "../../db/schema.ts";
import { API_ROUTES } from "../access.ts";
import { requireAdmin } from "../auth.ts";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { loadHousehold } from "../load.ts";
import {
	daysSinceVanished,
	jobHealthView,
	loadJobHealth,
	loadVanished,
	runView,
	type PullView,
	type ReconcileResponse,
} from "../reconcile-data.ts";
import {
	checkParams,
	dateParam,
	emptyQuery,
	idParam,
	keyParam,
	reconcileQuery,
	validate,
} from "../schemas.ts";
import { entryViews, settingsOn } from "../views.ts";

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

export const adminRoutes = new Hono<AppEnv>()
	.get("/settings", requireAdmin("settings"), validate("query", emptyQuery), async (c) => {
		const today = c.get("clock").today;
		const rows = await c
			.get("db")
			.select()
			.from(t.settings)
			.orderBy(asc(t.settings.key), asc(t.settings.effectiveFrom));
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

	.get("/reconcile", requireAdmin("reconcile"), validate("query", reconcileQuery), async (c) => {
		const { run } = c.req.valid("query");
		const clock = c.get("clock");
		const viewer = c.get("viewer");
		const db = c.get("db");
		const [household, record, runs, pulls, vanished] = await Promise.all([
			loadHousehold(db),
			loadJobHealth(db),
			db.select().from(t.reconcileRuns).orderBy(desc(t.reconcileRuns.startedAt), desc(t.reconcileRuns.id)),
			db
				.select({ pull: t.pullLog, role: t.accounts.role })
				.from(t.pullLog)
				.innerJoin(t.accounts, eq(t.pullLog.accountId, t.accounts.id))
				.orderBy(desc(t.pullLog.pulledAt), asc(t.accounts.role)),
			loadVanished(db),
		]);
		if (run !== undefined && !runs.some((r) => r.id === run)) {
			throw new ApiError(404, "not_found", "There is no reconcile run with that id.");
		}
		const settings = settingsOn(household, clock);
		const chosenRuns = runs.filter((r) => run === undefined || r.id === run).map(runView);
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
		const dropAsks = vanished
			.map((v) => ({ ...v, days: daysSinceVanished(v.vanishedOn, clock.today) }))
			.filter((v) => v.days >= DROP_ASK_DAYS)
			.flatMap((v) => {
				const entry = household.entries.find((e) => e.id === v.entryId);
				return entry === undefined ? [] : [{ entry, vanishedOn: v.vanishedOn, days: v.days }];
			});
		const dropViews = entryViews(
			household,
			clock,
			viewer,
			dropAsks.map((d) => d.entry),
		);
		const newest = runs.at(0);
		const body: ReconcileResponse = {
			mode: settings.reconcileMode,
			health: jobHealthView(record, settings.reconcileMode, clock, viewer),
			lastRun: newest === undefined ? null : runView(newest),
			runs: chosenRuns,
			pulls: pullViews,
			needsAdmin: {
				amountDiffers: entryViews(household, clock, viewer, amountChanged),
				dropAsks: dropAsks.flatMap((d, i) => {
					const entry = dropViews.at(i);
					return entry === undefined ? [] : [{ entry, vanishedOn: d.vanishedOn, days: d.days }];
				}),
			},
		};
		return c.json(body);
	})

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
				kind: r.kind,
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

	// SimpleFIN status: connected / last test / needs re-login. The access URL is never stored in a readable column
	// and never returned. Until its encrypted store exists, "connected" means a bank pull has worked and the bank
	// hasn't asked for a new login, and the last test is the last pull that worked.
	.get("/simplefin", requireAdmin("simplefin"), validate("query", emptyQuery), async (c) => {
		const { row } = await loadJobHealth(c.get("db"));
		const needsRelogin = row?.needsRelogin ?? false;
		return c.json({
			connected: row?.lastGoodPullAt != null && !needsRelogin,
			lastTestAt: row?.lastGoodPullAt ?? null,
			needsRelogin,
		});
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
