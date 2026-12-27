/**
 * The read routes any signed-in person may call. What a response shows can still depend on the viewer: a private
 * envelope's name, the trust balance (an Admin sees it; a Member sees only the mortgage pot) and the job-health
 * detail.
 */

import {
	addDays,
	avatarColourOf,
	avatarOf,
	avatarPictureOf,
	daysBetween,
	type IsoDate,
} from "@home-budget/core";
import { aliasNamesSchema } from "@home-budget/core/wire";
import { Hono } from "hono";
import { permissionsFor } from "../access.ts";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { loadAliasNames } from "../aliases-data.ts";
import { dashboardResponse } from "../dashboard.ts";
import { loadHousehold } from "../load.ts";
import { householdForecast } from "../model.ts";
import { privacyFor } from "../privacy.ts";
import { jobHealthView, loadJobHealth } from "../reconcile-data.ts";
import {
	MAX_ENTRY_RANGE_DAYS,
	dashboardQuery,
	emptyQuery,
	entriesQuery,
	envelopesQuery,
	forecastQuery,
	validate,
} from "../schemas.ts";
import {
	balancesResponse,
	entryViews,
	envelopesResponse,
	filterEntries,
	forecastResponse,
	mortgageResponse,
	settingsOn,
} from "../views.ts";

/** The days /api/entries covers when the request names none: a month back to a month ahead. */
export const DEFAULT_ENTRY_WINDOW_DAYS = 30;

/** The plain reads (who am I, people, entries, envelopes, forecast, balances and so on), masked for whoever asks. */
export const readRoutes = new Hono<AppEnv>()
	.get("/me", validate("query", emptyQuery), (c) => {
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		return c.json({
			person: { id: viewer.id, name: viewer.name },
			role: viewer.role,
			// What the person may open: false means the route answers 403 (the screen should hide it).
			can: permissionsFor(viewer.role),
			now: {
				instant: clock.now.toISOString(),
				today: clock.today,
				timeZone: clock.timeZone,
				overridden: clock.overridden,
			},
		});
	})

	.get("/people", validate("query", emptyQuery), async (c) => {
		const household = await loadHousehold(c.get("db"));
		return c.json({
			people: household.people.map((p) => ({
				id: p.id,
				name: p.name,
				// The avatar is not private: the icon (null = initials), the colour picked (null = automatic) and the uploaded picture
				// (null = none). The picture is here, once per page load, and in no snapshot: at most 10 KB a person.
				avatar: avatarOf(p.avatar),
				colour: avatarColourOf(p.avatarColour),
				picture: avatarPictureOf(p.avatarPicture),
				// No role = no login (a child). The login's identity never leaves the database.
				role: p.role,
				tag: p.tag,
			})),
		});
	})

	// The alias names the Ledger's "What is it?" field suggests (MR-201). Both roles: a Member gets names only, never a Match,
	// and neither sees an alias tied to someone else's private envelope.
	.get("/aliases/names", validate("query", emptyQuery), async (c) => {
		const names = await loadAliasNames(c.get("db"), c.get("viewer"));
		return c.json(aliasNamesSchema.parse({ names }));
	})

	.get("/entries", validate("query", entriesQuery), async (c) => {
		const query = c.req.valid("query");
		const clock = c.get("clock");
		const from: IsoDate = query.from ?? addDays(clock.today, -DEFAULT_ENTRY_WINDOW_DAYS);
		const to: IsoDate = query.to ?? addDays(clock.today, DEFAULT_ENTRY_WINDOW_DAYS);
		if (daysBetween(from, to) < 0) {
			throw new ApiError(400, "invalid_request", "Some of what you sent isn't valid.", [
				{ path: "to", message: "The last day can't be before the first." },
			]);
		}
		if (daysBetween(from, to) > MAX_ENTRY_RANGE_DAYS) {
			throw new ApiError(400, "invalid_request", "Some of what you sent isn't valid.", [
				{ path: "to", message: `Ask for ${String(MAX_ENTRY_RANGE_DAYS)} days or fewer at a time.` },
			]);
		}
		const household = await loadHousehold(c.get("db"));
		const matching = filterEntries(household, {
			from,
			to,
			status: query.status,
			source: query.source,
			needsNote: query.needsNote,
			owner: query.owner,
		});
		return c.json({ from, to, entries: entryViews(household, clock, c.get("viewer"), matching) });
	})

	.get("/envelopes", validate("query", envelopesQuery), async (c) => {
		const query = c.req.valid("query");
		const clock = c.get("clock");
		const household = await loadHousehold(c.get("db"));
		return c.json(
			envelopesResponse(
				household,
				clock,
				c.get("viewer"),
				query.date ?? clock.today,
				query.includeClosed ?? false,
			),
		);
	})

	.get("/forecast", validate("query", forecastQuery), async (c) => {
		const { days } = c.req.valid("query");
		const clock = c.get("clock");
		const household = await loadHousehold(c.get("db"));
		const settings = settingsOn(household, clock);
		return c.json(
			forecastResponse(
				householdForecast(household, clock.today),
				settings,
				days ?? 90,
				privacyFor(household, c.get("viewer")),
			),
		);
	})

	.get("/balances", validate("query", emptyQuery), async (c) => {
		const clock = c.get("clock");
		const household = await loadHousehold(c.get("db"));
		return c.json(balancesResponse(household, clock, c.get("viewer")));
	})

	.get("/mortgage", validate("query", emptyQuery), async (c) => {
		const clock = c.get("clock");
		const household = await loadHousehold(c.get("db"));
		const forecast = householdForecast(household, clock.today);
		return c.json(mortgageResponse(household, clock, forecast, settingsOn(household, clock)));
	})

	.get("/job-health", validate("query", emptyQuery), async (c) => {
		const clock = c.get("clock");
		const db = c.get("db");
		const [household, record] = await Promise.all([loadHousehold(db), loadJobHealth(db)]);
		return c.json(jobHealthView(record, settingsOn(household, clock).reconcileMode, clock, c.get("viewer")));
	})

	.get("/dashboard", validate("query", dashboardQuery), async (c) => {
		const { layout } = c.req.valid("query");
		const clock = c.get("clock");
		const viewer = c.get("viewer");
		const db = c.get("db");
		const [household, record] = await Promise.all([loadHousehold(db), loadJobHealth(db)]);
		const settings = settingsOn(household, clock);
		return c.json(
			dashboardResponse(layout ?? viewer.role, {
				household,
				clock,
				viewer,
				settings,
				forecast: householdForecast(household, clock.today),
				jobHealth: jobHealthView(record, settings.reconcileMode, clock, viewer),
			}),
		);
	});
