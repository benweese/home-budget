/**
 * A what-if in an address (MR-306): the scenarios Bob worked out, as the query string of the What if page, and back. Bob's reply carries
 * `/what-if?raise=5` and the page opens with that raise already in its list (still removable; nothing is saved). The reader is strict
 * and never throws: whatever it can't read is left out, and the list is cut at {@link WHAT_IF_MAX_SCENARIOS}.
 *
 * The query is a list of `key=value` pairs in the order the scenarios are tried; each value is up to three fields joined by commas.
 * Only ids, days and numbers appear, never a name or a note, so a link holds nothing personal beyond ids the household already has
 * (a person id is not a name):
 * - `raise=<percent>[,<person>[,<from>]]`: a percent like `5` or `2.5` on the paychecks of one person, or of everyone when the person
 *   field is empty (`raise=5,,2026-12-20`).
 * - `raise-cents=<cents>[,<person>[,<from>]]`: an amount on each paycheck.
 * - `loss=<person>[,<from>]`: one person's paychecks stop.
 * - `stop[=<from>]`: all income stops (an empty value is today).
 * - `skip=<bill>[,all]`: skip the next one, or every one with `all`.
 * - `move=<bill>,<to>`: move the next one to a day.
 * - `cut=<bill>[,<share>]` and `cut-env=<envelope>[,<share>]`: cut a bill or an envelope by a share in hundredths of a percent
 *   (10000, the default, is all of it).
 * A day left out is today. A new recurring or one-off item carries a name the person typed, so it is not written (and never read).
 * An id is 1 to 64 letters, digits, `_` or `-`. A key it doesn't know, a value it can't read, a scenario `whatIfProblem` refuses and
 * a query longer than {@link WHAT_IF_QUERY_MAX} characters are all left out (a too-long query is left out whole: a cut-off value
 * could read as a different one).
 */

import { isIsoDate, type IsoDate } from "./dates.ts";
import {
	parsePercentText,
	percentText,
	whatIfProblem,
	WHAT_IF_MAX_CENTS,
	WHAT_IF_MAX_SCENARIOS,
	type WhatIfScenario,
} from "./what-if.ts";

/** The longest query that is read, in characters (a link of 12 scenarios is far shorter). */
export const WHAT_IF_QUERY_MAX = 2_000;
/** The longest value of one pair that is read. */
const VALUE_MAX = 160;
/** The path of the page the query belongs to. */
export const WHAT_IF_PATH = "/what-if";

const ID_MAX = 64;
const isIdChar = (ch: string): boolean =>
	(ch >= "a" && ch <= "z") ||
	(ch >= "A" && ch <= "Z") ||
	(ch >= "0" && ch <= "9") ||
	ch === "_" ||
	ch === "-";

/** Whether `text` is an id a query may carry. */
export function isQueryId(text: string): boolean {
	if (text.length < 1 || text.length > ID_MAX) return false;
	for (const ch of text) if (!isIdChar(ch)) return false;
	return true;
}

/** A whole number of digits only, at most `max` digits, as a number; nothing for anything else. */
function digits(text: string, max: number): number | undefined {
	if (text.length < 1 || text.length > max) return undefined;
	for (const ch of text) if (ch < "0" || ch > "9") return undefined;
	return Number(text);
}

/** The day in a field: today when the field is empty or missing, nothing when it isn't a day. */
function dayOf(field: string | undefined, today: IsoDate): IsoDate | undefined {
	if (field === undefined || field === "") return today;
	return isIsoDate(field) ? field : undefined;
}

/** A person field: nothing for an empty one (everyone), `false` when it isn't an id. */
function personOf(field: string | undefined): string | undefined | false {
	if (field === undefined || field === "") return undefined;
	return isQueryId(field) ? field : false;
}

/** One pair as a scenario, or nothing when it can't be read. `id` is the id the scenario gets. */
function scenarioOf(key: string, value: string, id: string, today: IsoDate): WhatIfScenario | undefined {
	const fields = value.split(",");
	if (fields.length > 3) return undefined;
	const [a = "", b, c] = fields;
	switch (key) {
		case "raise": {
			const parsed = parsePercentText(a);
			const personId = personOf(b);
			const from = dayOf(c, today);
			if ("problem" in parsed || personId === false || from === undefined) return undefined;
			return {
				id,
				kind: "raise",
				...(personId === undefined ? {} : { personId }),
				from,
				change: { kind: "percent", basisPoints: parsed.basisPoints },
			};
		}
		case "raise-cents": {
			const cents = digits(a, 10);
			const personId = personOf(b);
			const from = dayOf(c, today);
			if (cents === undefined || personId === false || from === undefined) return undefined;
			return {
				id,
				kind: "raise",
				...(personId === undefined ? {} : { personId }),
				from,
				change: { kind: "amount", cents },
			};
		}
		case "loss": {
			const from = dayOf(b, today);
			if (!isQueryId(a) || from === undefined || fields.length > 2) return undefined;
			return { id, kind: "job-loss", personId: a, from };
		}
		case "stop": {
			const from = dayOf(a, today);
			if (from === undefined || fields.length > 1) return undefined;
			return { id, kind: "income-stops", from };
		}
		case "skip": {
			if (!isQueryId(a) || fields.length > 2 || (b !== undefined && b !== "all")) return undefined;
			return { id, kind: "skip-bill", itemId: a, which: b === "all" ? "all" : "next" };
		}
		case "move": {
			const to = b === undefined || b === "" ? undefined : dayOf(b, today);
			if (!isQueryId(a) || to === undefined || fields.length > 2) return undefined;
			return { id, kind: "move-bill", itemId: a, to };
		}
		case "cut":
		case "cut-env": {
			const share = b === undefined || b === "" ? 10_000 : digits(b, 5);
			if (!isQueryId(a) || share === undefined || fields.length > 2) return undefined;
			return {
				id,
				kind: "cut",
				target: { kind: key === "cut" ? "item" : "envelope", id: a },
				basisPoints: share,
			};
		}
		default:
			return undefined;
	}
}

/** The keys a link's scenarios use. */
export const WHAT_IF_QUERY_KEYS: readonly string[] = [
	"raise",
	"raise-cents",
	"loss",
	"stop",
	"skip",
	"move",
	"cut",
	"cut-env",
];

/**
 * A query (`?a=1&raise=5`, or without the `?`) with the scenario pairs taken out: `?a=1`, or "" when nothing is left. The other pairs
 * (the mock's `as` and `mock`) are kept as they were written. One pass, no regex.
 */
export function withoutScenarioPairs(query: string): string {
	const text = query.startsWith("?") ? query.slice(1) : query;
	const kept: string[] = [];
	for (const pair of text.split("&")) {
		if (pair === "") continue;
		const at = pair.indexOf("=");
		const key = decoded(at < 0 ? pair : pair.slice(0, at));
		if (key !== undefined && WHAT_IF_QUERY_KEYS.includes(key)) continue;
		kept.push(pair);
	}
	return kept.length === 0 ? "" : `?${kept.join("&")}`;
}

/** A pair's text decoded, or nothing when it is not valid encoding. */
function decoded(text: string): string | undefined {
	try {
		return decodeURIComponent(text);
	} catch {
		return undefined;
	}
}

/**
 * The scenarios a query holds, in order, at most {@link WHAT_IF_MAX_SCENARIOS}; their ids are `link-1`, `link-2` and so on. `query`
 * may start with `?`. A day left out is `today`. Never throws.
 */
export function scenariosFromQuery(query: string, today: IsoDate): WhatIfScenario[] {
	const text = query.startsWith("?") ? query.slice(1) : query;
	if (text.length > WHAT_IF_QUERY_MAX) return [];
	const found: WhatIfScenario[] = [];
	for (const pair of text.split("&")) {
		if (found.length >= WHAT_IF_MAX_SCENARIOS) break;
		const at = pair.indexOf("=");
		const key = decoded(at < 0 ? pair : pair.slice(0, at));
		const value = decoded(at < 0 ? "" : pair.slice(at + 1));
		if (key === undefined || value === undefined || value.length > VALUE_MAX) continue;
		const scenario = scenarioOf(key, value, `link-${String(found.length + 1)}`, today);
		if (scenario === undefined || whatIfProblem(scenario, today) !== undefined) continue;
		found.push(scenario);
	}
	return found;
}

/** The pair for a scenario, or nothing for one a query doesn't carry (a new item or a one-off) or one with an id it can't hold. */
function pairOf(scenario: WhatIfScenario, today: IsoDate): string | undefined {
	const day = (from: IsoDate): string => (from === today ? "" : from);
	const fields = (...list: string[]): string => {
		const trimmed = [...list];
		while (trimmed.length > 1 && trimmed.at(-1) === "") trimmed.pop();
		return trimmed.join(",");
	};
	switch (scenario.kind) {
		case "raise": {
			const who = scenario.personId ?? "";
			if (who !== "" && !isQueryId(who)) return undefined;
			const { change } = scenario;
			if (change.kind === "percent") {
				return `raise=${fields(percentText(change.basisPoints), who, day(scenario.from))}`;
			}
			if (change.cents > WHAT_IF_MAX_CENTS) return undefined;
			return `raise-cents=${fields(String(change.cents), who, day(scenario.from))}`;
		}
		case "job-loss":
			return isQueryId(scenario.personId)
				? `loss=${fields(scenario.personId, day(scenario.from))}`
				: undefined;
		case "income-stops":
			return scenario.from === today ? "stop" : `stop=${scenario.from}`;
		case "skip-bill":
			return isQueryId(scenario.itemId)
				? `skip=${fields(scenario.itemId, scenario.which === "all" ? "all" : "")}`
				: undefined;
		case "move-bill":
			return isQueryId(scenario.itemId) ? `move=${scenario.itemId},${scenario.to}` : undefined;
		case "cut": {
			if (!isQueryId(scenario.target.id)) return undefined;
			const key = scenario.target.kind === "item" ? "cut" : "cut-env";
			return `${key}=${fields(scenario.target.id, scenario.basisPoints === 10_000 ? "" : String(scenario.basisPoints))}`;
		}
		case "new-recurring":
		case "one-off":
			return undefined;
	}
}

/**
 * The query (without the `?`) for the scenarios a link can carry: the first {@link WHAT_IF_MAX_SCENARIOS}, minus a new recurring item
 * and a one-off (they hold a typed name). A day equal to `today` is left out. `scenariosFromQuery` reads it back, with the same
 * meaning on the day it is opened.
 */
export function scenariosToQuery(scenarios: readonly WhatIfScenario[], today: IsoDate): string {
	return scenarios
		.slice(0, WHAT_IF_MAX_SCENARIOS)
		.flatMap((scenario) => pairOf(scenario, today) ?? [])
		.join("&");
}

/** The address of the What if page for these scenarios: `/what-if`, with `?` and the query when there is one. */
export function whatIfPath(scenarios: readonly WhatIfScenario[], today: IsoDate): string {
	const query = scenariosToQuery(scenarios, today);
	return query === "" ? WHAT_IF_PATH : `${WHAT_IF_PATH}?${query}`;
}
