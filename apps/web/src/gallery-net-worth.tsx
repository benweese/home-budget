/**
 * The gallery's Net worth card states: a household with a few month ends, a first day with a balance missing and another old, a total
 * below zero, nothing to add up, loading, and an error with Try again. All figures are made up, here in this file: the gallery
 * ships with the app, and the mock household doesn't.
 */

import { netWorthView, parseIsoDate, type NetWorthItem, type NetWorthView } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { NetWorthState } from "./pages/dashboard/dashboard-controller.ts";
import { NetWorthCardView } from "./pages/dashboard/net-worth-widget.tsx";

const today = parseIsoDate("2026-12-03");
const MONTH_ENDS = ["2026-09-30", "2026-10-31", "2026-11-30"] as const;

const item = (over: Pick<NetWorthItem, "key" | "group" | "name"> & Partial<NetWorthItem>): NetWorthItem => ({
	from: today,
	records: [],
	...over,
});

/** A thing with today's balance and what it held at each month end before. */
const tracked = (
	key: string,
	group: NetWorthItem["group"],
	name: string,
	cents: number,
	before: readonly number[],
): NetWorthItem =>
	item({
		key,
		group,
		name,
		from: parseIsoDate("2026-01-01"),
		now: { cents, asOf: today },
		records: MONTH_ENDS.flatMap((day, i) => {
			const held = before.at(i);
			return held === undefined ? [] : [{ day: parseIsoDate(day), asOf: parseIsoDate(day), cents: held }];
		}),
	});

/** The usual card. */
export function galleryNetWorthView(): NetWorthView {
	return netWorthView({
		today,
		recordingSince: parseIsoDate("2026-09-30"),
		items: [
			tracked("account:c", "checking", "Checking", 250_000, [180_000, 310_000, 220_000]),
			tracked("account:s", "savings", "Savings", 840_000, [700_000, 750_000, 800_000]),
			tracked(
				"retirement:r",
				"retirement",
				"Gomez's Sample 401(k)",
				12_800_000,
				[12_100_000, 12_350_000, 12_600_000],
			),
			tracked(
				"college:k",
				"college",
				"Kid A's college savings",
				4_200_000,
				[4_000_000, 4_060_000, 4_130_000],
			),
			tracked("debt:d", "debt", "Sample Auto Loan", 1_460_000, [1_580_000, 1_540_000, 1_500_000]),
		],
	});
}

const card = (state: NetWorthState): ComponentChildren => (
	<NetWorthCardView state={state} onRetry={() => undefined} />
);
const ready = (items: readonly NetWorthItem[]): ComponentChildren =>
	card({ kind: "ready", view: netWorthView({ today, items }) });

/** Every state the card can be in. */
export function netWorthStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	return [
		{ title: "The demo household", node: card({ kind: "ready", view: galleryNetWorthView() }) },
		{
			title: "The first day, a balance missing and one old",
			node: ready([
				item({
					key: "account:c",
					group: "checking",
					name: "Checking",
					now: { cents: 120_000, asOf: parseIsoDate("2026-11-20") },
				}),
				item({ key: "account:s", group: "savings", name: "Savings" }),
				item({
					key: "retirement:r",
					group: "retirement",
					name: "Gomez's Example IRA With A Very Long Account Name Indeed",
				}),
			]),
		},
		{
			title: "Owing more than is owned",
			node: ready([
				item({ key: "account:c", group: "checking", name: "Checking", now: { cents: 5_000, asOf: today } }),
				item({ key: "debt:d", group: "debt", name: "Sample Loan", now: { cents: 123_456_789, asOf: today } }),
			]),
		},
		{
			title: "Nothing to add up",
			node: ready([item({ key: "account:c", group: "checking", name: "Checking" })]),
		},
		{ title: "Loading", node: card({ kind: "loading" }) },
		{
			title: "Couldn't load (Try again)",
			node: card({ kind: "error", message: "Can't reach the server right now." }),
		},
	];
}
