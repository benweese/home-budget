/**
 * The Monthly recap page's states for `/gallery`: the pure `RecapView` drawn from core's `buildMonthlyRecap` on a made-up household
 * (a sample: nothing here is real data, and none of it is the mock household, so the app's bundle never carries it), in each way the
 * page can look: loading, an error with Try again, a full recap, one person only, a month still going, a short history (no average),
 * a history that began part-way, nothing spent, no history and a month while the picker reloads.
 */

import {
	addDays,
	buildMonthlyRecap,
	parseIsoDate,
	type Envelope,
	type ForecastEntry,
	type IsoDate,
	type LedgerEntryFacts,
	type RecapInput,
	type RecapView,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { RecapView as Page } from "./pages/recap/RecapPage.tsx";
import { monthsToOffer, type LoadState } from "./pages/recap/recap-controller.ts";

/** Thu Dec 3 2026, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");
const TODAY = parseIsoDate("2026-12-03");

const weekly = (id: string, name: string, cents: number, isPrivate = false): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: parseIsoDate("2025-01-01"), cents }] },
	private: isPrivate,
	createdBy: isPrivate ? "sample-b" : "sample-1",
	builtIn: !isPrivate,
});

/** Sample 1 is the one looking; the private one belongs to someone else, so its name is withheld. */
const ENVELOPES: readonly Envelope[] = [
	weekly("groceries", "Groceries", 9_000),
	weekly("dining", "Eating out", 4_000),
	weekly("home", "Home", 5_000),
	{ ...weekly("private-1", "Private", 3_000, true), tag: "private-1" },
];

const PEOPLE = [
	{ id: "sample-1", name: "Sample One" },
	{ id: "sample-b", name: "Sample Bee" },
] as const;

/** Whole days from `a` to `b`. */
const daysFromTo = (a: IsoDate, b: IsoDate): number =>
	Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

interface Built {
	readonly entries: ForecastEntry[];
	readonly facts: LedgerEntryFacts[];
	readonly owners: Record<string, string>;
}

/** A history from `first` to today, built from day counts back from it so every month keeps its shape. */
function history(first: IsoDate): Built {
	const entries: ForecastEntry[] = [];
	const owners: Record<string, string> = {};
	let n = 0;
	const reach = daysFromTo(first, TODAY);
	const add = (
		back: number,
		cents: number,
		note: string,
		owner: string,
		parts: readonly (readonly [string, number])[],
	): void => {
		if (back < 0 || back > reach) return;
		n += 1;
		const id = `gallery-${String(n).padStart(4, "0")}`;
		entries.push({
			id,
			date: addDays(TODAY, -back),
			amountCents: -cents,
			status: "posted",
			note,
			parts: parts.map(([envelopeId, share]) => ({ envelopeId, cents: share })),
		});
		owners[id] = owner;
	};
	for (let back = reach; back >= 0; back--) {
		if (back % 3 === 1) {
			const cents = 7_200 + ((back * 37) % 17) * 100 + (back % 28 < 7 ? 6_000 : 0);
			add(back, cents, "Corner Market", "sample-1", [["groceries", cents]]);
		}
		if (back % 5 === 2) {
			const cents = 1_100 + ((back * 13) % 9) * 100;
			add(back, cents, "Sample Diner", "sample-b", [["dining", cents]]);
		}
		if (back % 9 === 4) {
			const cents = 3_100 + ((back * 7) % 12) * 200;
			add(back, cents, "Hardware Hut", "household", [["home", cents]]);
		}
		if (back % 17 === 6) add(back, 5_400, "Gift shop", "sample-b", [["private-1", 5_400]]);
		if (back % 11 === 5) add(back, 1_850, "Corner kiosk", "household", []);
	}
	return { entries, facts: [], owners };
}

const WORDS = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
} as const;

function inputFor(first: IsoDate, withSpending: boolean): RecapInput {
	const built = withSpending ? history(first) : { entries: [], facts: [], owners: {} };
	return {
		viewerId: "sample-1",
		timeZone: "America/New_York",
		envelopes: ENVELOPES,
		entries: built.entries,
		entryFacts: built.facts,
		aliases: [],
		movements: [],
		words: WORDS,
		historyStart: first,
		entryOwners: built.owners,
		people: PEOPLE,
	};
}

const build = (
	first: string,
	withSpending: boolean,
	options: { month?: string; ownerId?: string } = {},
): RecapView => buildMonthlyRecap(inputFor(parseIsoDate(first), withSpending), { now: NOW, ...options });

const ready = (view: RecapView): LoadState => ({ kind: "ready", view });

function page(state: LoadState, month: string | undefined, ownerId?: string): ComponentChildren {
	const view = state.kind === "ready" ? state.view : undefined;
	return (
		<Page
			state={state}
			choices={view === undefined ? [] : monthsToOffer(view)}
			owners={view?.owners ?? []}
			month={month}
			ownerId={ownerId}
			status=""
			onMonth={() => undefined}
			onOwner={() => undefined}
			onRetry={() => undefined}
		/>
	);
}

/** Every `/gallery` state of the Monthly recap page: loading, failed, a full month, one owner, and short or empty histories. */
export function recapStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const full = build("2026-01-01", true);
	return [
		{ title: "Loading", node: page({ kind: "loading" }, undefined) },
		{
			title: "Couldn't load (Try again)",
			node: page({ kind: "error", message: "Can't reach the server right now." }, undefined),
		},
		{ title: "Loading another month (the pickers stay)", node: page({ kind: "loading" }, "2026-10") },
		{ title: "A full recap: six months to set it against", node: page(ready(full), full.month) },
		{
			title: "One person only (the filter is on)",
			node: page(ready(build("2026-01-01", true, { ownerId: "sample-b" })), full.month, "sample-b"),
		},
		{
			title: "The household's own spending only",
			node: page(ready(build("2026-01-01", true, { ownerId: "household" })), full.month, "household"),
		},
		{
			title: "A month still going (so far, against the same days)",
			node: page(ready(build("2026-01-01", true, { month: "2026-12" })), "2026-12"),
		},
		{
			title: "A short history (an average of two months)",
			node: page(ready(build("2026-09-01", true)), "2026-11"),
		},
		{
			title: "Not enough earlier months (no average yet)",
			node: page(ready(build("2026-11-01", true)), "2026-11"),
		},
		{
			title: "A history that began part-way through the month",
			node: page(ready(build("2026-11-17", true)), "2026-11"),
		},
		{ title: "Nothing was spent", node: page(ready(build("2026-01-01", false)), "2026-11") },
		{ title: "No history for the month", node: page(ready(build("2026-12-01", true)), "2026-11") },
	];
}
