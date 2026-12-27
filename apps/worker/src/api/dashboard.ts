/**
 * The dashboard as widgets: one route, a fixed layout per role set here in code (no saved layouts in 1.0). The Admin
 * layout is the Admin's dashboard, the Member layout is the "Can I spend this?" page; either person can open the
 * other's layout. A widget's data is built for the VIEWER, not the layout: a Member opening the Admin layout gets
 * the trust only as the mortgage pot and a disabled Reconcile link. `onMobile` says whether a phone shows it.
 */

import { daysBetween, addDays, type IsoDate } from "@home-budget/core";
import type { Forecast } from "@home-budget/core";
import type { Role } from "../db/index.ts";
import type { HouseholdSettings } from "../db/settings.ts";
import type { Clock, Viewer } from "./env.ts";
import type { Household } from "./load.ts";
import { memberJobStatus } from "./job-health.ts";
import { privacyFor } from "./privacy.ts";
import {
	balancesResponse,
	entryViews,
	envelopesResponse,
	forecastResponse,
	mortgageResponse,
	needsNoteEntries,
	type BalancesResponse,
	type EntryView,
	type EnvelopesResponse,
	type ForecastDayView,
	type MortgageResponse,
} from "./views.ts";
import type { JobHealthView } from "./reconcile-data.ts";

/** The layouts: named for the role they were made for. */
export const LAYOUTS = ["admin", "member"] as const satisfies readonly Role[];
/** Which role's set of dashboard widgets to build. */
export type Layout = (typeof LAYOUTS)[number];

/** How the cash-flow verdict reads: the lowest forecast balance against the cushion and zero. */
export type VerdictStatus = "ok" | "tight" | "overdrawn";

/** What every widget carries besides its data. */
export interface WidgetBase {
	readonly title: string;
	/** A phone shows it; a desktop shows every widget. */
	readonly onMobile: boolean;
}

/** One card of the dashboard, told apart by `id`, with its data already cut down to what the viewer may see. */
export type Widget =
	| (WidgetBase & {
			readonly id: "verdict";
			readonly data: {
				readonly status: VerdictStatus;
				readonly lowestCents: number;
				readonly lowestOn: IsoDate;
				readonly cushionCents: number;
			};
	  })
	| (WidgetBase & { readonly id: "checking"; readonly data: BalancesResponse["accounts"][number] | null })
	| (WidgetBase & {
			readonly id: "scariest-day";
			readonly data: { readonly date: IsoDate; readonly cents: number };
	  })
	| (WidgetBase & {
			readonly id: "next-payday";
			readonly data: { readonly date: IsoDate; readonly cents: number } | null;
	  })
	| (WidgetBase & { readonly id: "savings"; readonly data: BalancesResponse["accounts"][number] | null })
	| (WidgetBase & { readonly id: "mortgage"; readonly data: MortgageResponse })
	| (WidgetBase & { readonly id: "owed-to-family"; readonly data: { readonly cents: number } })
	| (WidgetBase & {
			readonly id: "coming-up";
			readonly data: { readonly days: Pick<ForecastDayView, "date" | "lines">[] };
	  })
	| (WidgetBase & { readonly id: "envelopes"; readonly data: EnvelopesResponse })
	| (WidgetBase & { readonly id: "needs-a-note"; readonly data: { readonly entries: EntryView[] } })
	| (WidgetBase & { readonly id: "job-health"; readonly data: JobHealthView })
	| (WidgetBase & {
			readonly id: "balance-chart";
			readonly data: {
				readonly cushionCents: number;
				readonly days: Pick<ForecastDayView, "date" | "endingCents" | "flags">[];
			};
	  })
	| (WidgetBase & { readonly id: "stale-banner"; readonly data: { readonly stale: boolean } })
	| (WidgetBase & { readonly id: "updated"; readonly data: { readonly at: string | null } })
	| (WidgetBase & {
			readonly id: "spend-check";
			readonly data: { readonly envelopes: { readonly id: string; readonly name: string }[] };
	  })
	| (WidgetBase & {
			readonly id: "text-admin";
			readonly data: { readonly available: false; readonly adminName: string | null };
	  });

/** The answer of `GET /api/dashboard`. */
export interface DashboardResponse {
	/** The layout the widgets are for. */
	readonly layout: Layout;
	/** The signed-in person's role: it decides what the widgets' data shows. */
	readonly role: Role;
	readonly today: IsoDate;
	readonly widgets: Widget[];
}

/** Days "Coming up" looks ahead (after today). */
export const COMING_UP_DAYS = 7;

/** The loaded rows and worked-out facts the widgets are built from. */
export interface DashboardInput {
	readonly household: Household;
	readonly clock: Clock;
	readonly viewer: Viewer;
	readonly settings: HouseholdSettings;
	readonly forecast: Forecast;
	readonly jobHealth: JobHealthView;
}

/**
 * The cash-flow verdict: the lowest day in the forecast (the earliest when two tie) against zero and the cushion.
 * Below zero is overdrawn, under the cushion is tight, the cushion or more is ok.
 */
export function verdictOf(
	balances: readonly { readonly date: IsoDate; readonly cents: number }[],
	cushionCents: number,
): Extract<Widget, { id: "verdict" }>["data"] {
	const first = balances.at(0);
	if (first === undefined) throw new RangeError("A forecast has no days");
	const lowest = balances.reduce((low, b) => (b.cents < low.cents ? b : low), first);
	const status: VerdictStatus = lowest.cents < 0 ? "overdrawn" : lowest.cents < cushionCents ? "tight" : "ok";
	return { status, lowestCents: lowest.cents, lowestOn: lowest.date, cushionCents };
}

/** Builds the widgets of one layout. The layout picks which cards; the viewer decides what their data may show. */
export function dashboardResponse(layout: Layout, input: DashboardInput): DashboardResponse {
	const { household, clock, viewer, settings, forecast, jobHealth } = input;
	const forecastView = forecastResponse(
		forecast,
		settings,
		forecast.days.length,
		privacyFor(household, viewer),
	);
	const balances = balancesResponse(household, clock, viewer);
	const account = (role: "checking" | "savings") => balances.accounts.find((a) => a.role === role) ?? null;
	const envelopes = envelopesResponse(household, clock, viewer, clock.today, false);
	const notes = entryViews(household, clock, viewer, needsNoteEntries(household, clock.today));
	const through = addDays(clock.today, COMING_UP_DAYS);
	const adminName = household.people.find((p) => p.role === "admin")?.name ?? null;

	const widgets: Widget[] =
		layout === "admin"
			? [
					{
						id: "verdict",
						title: "Cash flow",
						onMobile: true,
						data: verdictOf(forecast.balances, settings.cushionCents),
					},
					{ id: "checking", title: "Checking", onMobile: true, data: account("checking") },
					{ id: "scariest-day", title: "Scariest day", onMobile: true, data: forecastView.scariestDay },
					{ id: "next-payday", title: "Next payday", onMobile: true, data: forecastView.nextPayday },
					{ id: "savings", title: "Savings", onMobile: true, data: account("savings") },
					{
						id: "mortgage",
						title: "Mortgage pot",
						onMobile: true,
						data: mortgageResponse(household, clock, forecast, settings),
					},
					{
						id: "owed-to-family",
						title: "Owed to family",
						onMobile: false,
						data: { cents: balances.owedToFamilyCents },
					},
					{
						id: "coming-up",
						title: "Coming up",
						onMobile: true,
						data: {
							days: forecastView.days
								.filter((d) => daysBetween(clock.today, d.date) > 0 && daysBetween(d.date, through) >= 0)
								.map((d) => ({ date: d.date, lines: d.lines.filter((l) => l.kind !== "reserve") })),
						},
					},
					{ id: "envelopes", title: "Envelopes this week", onMobile: true, data: envelopes },
					{ id: "needs-a-note", title: "Needs a note", onMobile: true, data: { entries: notes } },
					{ id: "job-health", title: "Bank data", onMobile: true, data: jobHealth },
					{
						id: "balance-chart",
						title: "Balance by day",
						onMobile: true,
						data: {
							cushionCents: settings.cushionCents,
							days: forecastView.days.map((d) => ({
								date: d.date,
								endingCents: d.endingCents,
								flags: d.flags,
							})),
						},
					},
				]
			: [
					{
						id: "stale-banner",
						title: "Out-of-date warning",
						onMobile: true,
						data: { stale: memberJobStatus(jobHealth.status) === "stale" },
					},
					{ id: "updated", title: "Updated", onMobile: true, data: { at: jobHealth.lastGoodLiveRunAt } },
					{ id: "next-payday", title: "Next payday", onMobile: true, data: forecastView.nextPayday },
					{ id: "envelopes", title: "Envelopes this week", onMobile: true, data: envelopes },
					{
						id: "spend-check",
						title: "Can I spend this?",
						onMobile: true,
						// Another person's private envelope is never offered (its card shows as Private, its options don't).
						data: {
							envelopes: envelopes.envelopes
								.filter((e) => !e.private || e.mine)
								.map((e) => ({ id: e.id, name: e.name })),
						},
					},
					{ id: "needs-a-note", title: "Needs a note", onMobile: true, data: { entries: notes } },
					// The Admin's number is a Settings key only an Admin reads; how a Member gets it is an open question.
					{
						id: "text-admin",
						title: adminName === null ? "Text the Admin" : `Text ${adminName}`,
						onMobile: true,
						data: { available: false, adminName },
					},
				];
	return { layout, role: viewer.role, today: clock.today, widgets };
}
