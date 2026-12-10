/**
 * What the household can carry (MR-201): the facts every plan check starts from, worked out once by the server from the forecast.
 */

import { addDays, compareDates, type IsoDate } from "../dates.ts";
import { buildForecast, type Forecast, type ForecastInput } from "../forecast.ts";
import { commitmentOf } from "./plan.ts";
import { headroomOver, payGapDays, paydaysBetween, weekStartsBetween } from "./slots.ts";
import { PLAN_MAX_DAYS, type Plan, type PlanningFacts } from "./types.ts";

interface PlanningInput {
	readonly cushionCents: number;
	readonly recurring: ForecastInput["recurring"];
	/** The earliest day a plan's schedule is read from (an open plan's start), or today. */
	readonly from: IsoDate;
	/**
	 * The other people's private plans, for their planned amounts only: the plan itself never leaves. Closed and saved-up plans
	 * take nothing.
	 */
	readonly hiddenPlans?: readonly Plan[];
}

function factsOf(
	input: PlanningInput,
	today: IsoDate,
	paycheckCents: number,
	weekCents: number,
): PlanningFacts {
	const from = compareDates(input.from, today) < 0 ? input.from : today;
	const paydays = paydaysBetween(input.recurring, from, addDays(today, PLAN_MAX_DAYS));
	const gap = payGapDays(paydays);
	let hiddenPaycheck = 0;
	let hiddenWeek = 0;
	for (const plan of input.hiddenPlans ?? []) {
		const own = commitmentOf(plan, gap);
		hiddenPaycheck += own.paycheckCents;
		hiddenWeek += own.weekCents;
	}
	return {
		cushionCents: input.cushionCents,
		paydays,
		from,
		headroom: { paycheckCents, weekCents },
		hiddenCommitted: { paycheckCents: hiddenPaycheck, weekCents: hiddenWeek },
	};
}

/** The facts from a forecast: the headroom for a paycheck plan and for a week plan, and the paydays from the earliest start. */
export function planningFacts(input: PlanningInput & { readonly forecast: Forecast }): PlanningFacts {
	const { forecast, cushionCents } = input;
	const paydays = paydaysBetween(input.recurring, forecast.today, forecast.last);
	return factsOf(
		input,
		forecast.today,
		headroomOver(forecast, cushionCents, paydays),
		headroomOver(forecast, cushionCents, weekStartsBetween(forecast.today, forecast.last)),
	);
}

/** The forecast of a household's inputs, then its planning facts. */
export const householdPlanning = (
	input: PlanningInput & { readonly forecastInput: ForecastInput },
): PlanningFacts => planningFacts({ ...input, forecast: buildForecast(input.forecastInput) });

/** The paydays and nothing free: for a household whose bank balance isn't known yet. */
export const noHeadroomPlanning = (input: PlanningInput & { readonly today: IsoDate }): PlanningFacts =>
	factsOf(input, input.today, 0, 0);
