/**
 * A Sheet export for the Addams household: the JSON the Sheet's export script would write for the demo's Thursday
 * Dec 3, in which the Sheet's own numbers equal the app's. The ledger comes from the mocks' snapshot (the weekly
 * envelopes only: the Sheet has no custom or private ones), and the `sheet` numbers come from the app's view
 * models run on that snapshot with its explicit recurring links. The comparison re-derives those links by name, so
 * an all-PASS result proves the mapping. Every name, number and amount here is made up.
 */

import {
	buildForecast,
	dashboardHome,
	dateInZone,
	daysBetween,
	daysUnder,
	dashboardVerdict,
	envelopeSummary,
	parseIsoDate,
	needsNoteRows,
	nextPaydayDay,
	paydayCents,
	paydayChecks,
	scariestDay,
	type DashboardSnapshot,
	type Envelope,
	type ForecastRecurring,
	type Schedule,
	type SheetSnapshot,
} from "@home-budget/core";
import { settings } from "./addams.ts";
import { dashboardSnapshot } from "./dashboard.ts";
import { demoNow } from "./partner.ts";

const d = parseIsoDate;

/** The last day the demo Sheet's open month tabs reach (the comparison stops there). */
export const sheetThrough = d("2027-01-31");

const isWeekly = (e: Envelope): boolean => e.cadence.kind === "weekly" && !e.private;

/** The mocks' dashboard snapshot cut down to what a Sheet can hold: weekly envelopes only. */
export function sheetShapedSnapshot(viewerId: "gomez" | "morticia" = "gomez"): DashboardSnapshot {
	const base = dashboardSnapshot(viewerId);
	const kept = new Set(base.ledger.envelopes.filter(isWeekly).map((e) => e.id));
	return {
		...base,
		tagVocabulary: {
			...base.tagVocabulary,
			envelopes: base.tagVocabulary.envelopes.filter((t) => kept.has(t.envelopeId)),
		},
		ledger: {
			...base.ledger,
			envelopes: base.ledger.envelopes.filter((e) => kept.has(e.id)),
			moves: base.ledger.moves.filter((m) => kept.has(m.from) && kept.has(m.to)),
			entries: base.ledger.entries.map((e) => ({
				...e,
				parts: e.parts.filter((p) => kept.has(p.envelopeId)),
			})),
		},
	};
}

function scheduleOf(s: Schedule): SheetSnapshot["ledger"]["recurring"][number]["schedule"] {
	const common = { every: s.every, start: s.start, end: s.end ?? null, shift: s.shift };
	return s.unit === "week"
		? { unit: "week", weekday: s.weekday, ...common }
		: { unit: s.unit, day: s.day, ...common };
}

const kindOf = (item: ForecastRecurring): string =>
	item.setAside ? "FIXED" : item.paycheck ? "INCOME" : "FIXED";

/** The export the Sheet would write on the demo day. */
export function addamsSheetExport(): SheetSnapshot {
	const snap = sheetShapedSnapshot();
	const now = demoNow;
	const today = dateInZone(now, snap.timeZone);
	const home = dashboardHome(snap, now);
	const forecast = buildForecast({ ...snap.ledger, today });
	const days = forecast.days.filter((day) => daysBetween(day.date, sheetThrough) >= 0);
	const cut = { ...forecast, days, balances: days.map((x) => ({ date: x.date, cents: x.endingCents })) };
	const low = scariestDay(cut);
	const below = daysUnder(cut, 0).length;
	const pay = nextPaydayDay(cut);
	const mortgage = home.numbers.mortgage;
	const needs = needsNoteRows(snap.ledger.entries, today);
	const idOf = new Map(snap.ledger.entries.map((e, i) => [e, `Demo tab!${String(i + 1)}`]));
	const f = snap.freshness;
	return {
		schemaVersion: 1,
		generatedAt: now.toISOString(),
		timeZone: snap.timeZone,
		today,
		sheet: {
			checkingTodayCents: days.at(0)?.endingCents ?? null,
			scariestDay: { date: low.date, cents: low.cents },
			verdict: { tone: dashboardVerdict(below).tone, belowZeroDays: below },
			nextPayday:
				pay === undefined ? null : { date: pay.date, cents: paydayCents(pay), checks: paydayChecks(pay) },
			timelineThrough: sheetThrough,
			envelopes: home.envelopes.cards.map((card) => {
				const env = snap.ledger.envelopes.find((e) => e.id === card.id);
				const sum =
					env === undefined
						? undefined
						: envelopeSummary(
								env,
								today,
								today,
								snap.ledger.entries,
								snap.ledger.moves,
								snap.ledger.envelopes,
							);
				return {
					key: card.id,
					label: env?.name ?? card.id,
					budgetCents: sum?.budget ?? null,
					spentCents: sum?.spent ?? 0,
					movedCents: sum?.moved ?? 0,
					leftCents: card.status === "over" ? -(card.overCents ?? 0) : (card.leftCents ?? null),
				};
			}),
			needsNote: {
				count: needs.length,
				items: needs.map((n) => ({
					id: n.entryId,
					date: n.date,
					amountCents: n.amountCents,
					app: n.app,
				})),
			},
			mortgage: {
				potCents: mortgage.potCents,
				escrowCents: mortgage.targetCents ?? null,
				locked: mortgage.locked,
				lockedUntil: mortgage.lockedUntil ?? null,
			},
			jobHealth: { ok: home.jobHealth.ok, text: home.jobHealth.text },
		},
		ledger: {
			bank: { checkingPostedCents: snap.ledger.openingCents, asOf: "2026-12-02" },
			freshness: {
				mode: f.mode,
				lastLiveOkAt: f.lastLiveOkAt ?? null,
				lastGoodPullAt: f.lastGoodPullAt ?? null,
				lastFailedAt: null,
				needsReauth: f.needsReauth,
				bankDate: f.bankDate ?? null,
			},
			settings: {
				cushionCents: settings.cushionCents,
				sanityCapCents: 500_000,
				setAside: snap.ledger.setAside.map((s) => ({ from: s.from, cents: s.cents })),
				escrow: snap.escrow.map((s) => ({ from: s.from, cents: s.cents })),
			},
			entries: snap.ledger.entries.map((e) => ({
				id: idOf.get(e) ?? e.id,
				date: e.date,
				amountCents: e.amountCents,
				note: e.note,
				status: e.status,
				source: "typed",
				confirmed: e.status === "posted",
				amountChanged: false,
				owner: null,
				envelopeParts: e.parts.map((p) => ({ key: p.envelopeId, cents: p.cents, how: "tag" })),
				mortgage: e.mortgage ?? null,
			})),
			recurring: snap.ledger.recurring.map((r) => ({
				id: r.id,
				name: r.name,
				amountCents: r.amountCents,
				kind: kindOf(r),
				paycheck: r.paycheck ?? null,
				setAside: r.setAside ?? false,
				schedule: scheduleOf(r.schedule),
			})),
			envelopes: snap.ledger.envelopes.flatMap((e) =>
				e.cadence.kind === "weekly"
					? [
							{
								key: e.id,
								label: e.name,
								tag: e.tag,
								weekly: e.cadence.amounts.map((a) => ({ from: a.from, cents: a.cents })),
							},
						]
					: [],
			),
			moves: snap.ledger.moves.map((m) => ({
				periodStart: m.periodStart,
				from: m.from,
				to: m.to,
				cents: m.cents,
				by: m.by === "gomez" ? "admin" : "member",
				madeOn: m.madeOn,
			})),
			tagVocabulary: {
				envelopes: snap.tagVocabulary.envelopes.map((t) => ({ tag: t.tag, key: t.envelopeId })),
				owners: [
					{ tag: "gomez", owner: "admin" },
					{ tag: "morticia", owner: "member" },
					{ tag: "household", owner: "household" },
				],
			},
			aliases: [{ match: "graveside", merchant: "Graveside Grocer", envelope: "groceries", owner: null }],
			excluded: { envelopePlaceholderCells: 0, envelopeRecurringItems: 0 },
		},
		warnings: [],
	};
}
