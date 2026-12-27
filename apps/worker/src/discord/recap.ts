/**
 * The monthly recap in Discord: `/recap` and the post on the 1st (`jobs/recap.ts`). The text is made from core's `RecapView`, read
 * for the made-up household Member (`HOUSEHOLD_VIEWER`: no private envelope, so another person's private envelope shows as "Private"
 * with its amounts and a purchase ticked Private is never named). Every figure and every sentence is core's; nothing here does a
 * money rule. Real amounts are allowed here, as in the morning brief; the older job notices stay words and counts.
 * {@link recapText} is pure; {@link loadRecapText} reads the household and never throws.
 */

import {
	monthOf,
	RECAP_HOUSEHOLD_OWNER,
	recapMonthFromWords,
	type RecapView,
	type RecapOwnerRow,
} from "@home-budget/core";
import { isNull } from "drizzle-orm";
import { loadRecap } from "../api/recap-data.ts";
import type { Bindings } from "../api/env.ts";
import { createDb } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { MAX_NOTICE_CHARS } from "../notify/discord.ts";
import { layout } from "./brief.ts";
import { money, plain } from "./format.ts";
import { clockFor, HOUSEHOLD_VIEWER } from "./household.ts";

/** The recap's longest text: what a webhook post keeps (`sendText` cuts here); a slash reply fits it too. */
export const RECAP_MAX_CHARS = MAX_NOTICE_CHARS;

/** Said when the typed month can't be read. */
export const RECAP_BAD_MONTH =
	"I couldn't read that month. Try a month's name (november), a year and month (2026-11), or leave it out for last month.";
/** Said for a month that hasn't started. */
export const RECAP_FUTURE_MONTH = "That month hasn't started yet.";
/** Said when the typed person matches no one; lists what can be typed. */
export const RECAP_BAD_WHO = (typed: string, names: readonly string[]): string =>
	`I couldn't find "${plain(typed.slice(0, 40))}". Try everyone, household${names.length === 0 ? "" : `, ${names.map(plain).join(", ")}`}.`;
/** Said when the recap can't be loaded. */
export const RECAP_UNREAD = "I couldn't read the recap just now. Try again in a bit.";

/** What the recap says when there is nothing to set out. */
const NOTHING_WORDS: Readonly<Record<"no-history" | "nothing-spent", string>> = {
	"no-history": "There is no history for that month yet.",
	"nothing-spent": "Nothing was spent that month.",
};

/** The money spent, drawn as money out (MR-160). */
const spent = (cents: number): string => money(-cents);

const withChange = (text: string, change: string): string => (change === "" ? text : `${text} (${change})`);

const ownerLine = (row: RecapOwnerRow): string =>
	`• ${plain(row.name)}: ${withChange(`${spent(row.spentCents)}, ${String(row.sharePercent)}%`, row.changeText)}`;

/**
 * The recap as a Discord message, cut to `max` characters the way the brief is (rows dropped from the longest list, "…and N more").
 * Nothing to set out (no history, nothing spent) is one line.
 */
export function recapText(view: RecapView, max: number = RECAP_MAX_CHARS): string {
	const who = view.ownerId === null ? "everyone" : plain(view.ownerName);
	const head = [`Recap for ${view.label}${view.current ? " so far" : ""}, ${who}.`];
	if (view.state !== "ok") return [...head, NOTHING_WORDS[view.state]].join("\n");
	// The total's own sentence, the one the page says (the figures are core's); then Flex, if any money had no envelope.
	const first = view.sentences.find((s) => s.kind === "total");
	if (first !== undefined) head.push(plain(first.text));
	if (view.flex.spentCents > 0) {
		head.push(
			`Flex (no envelope): ${withChange(`${spent(view.flex.spentCents)}, ${String(view.flex.sharePercent)}%`, view.flex.changeText)}`,
		);
	}
	const stores = [
		...view.stores.map((row) => `• ${plain(row.name)}: ${withChange(spent(row.spentCents), row.changeText)}`),
		...(view.otherStores === undefined
			? []
			: [`• other stores (${String(view.otherStores.count)}): ${spent(view.otherStores.spentCents)}`]),
		...(view.privateStore === undefined || view.privateStore.spentCents === 0
			? []
			: [`• ${plain(view.privateStore.name)}: ${spent(view.privateStore.spentCents)}`]),
	];
	return layout(
		head,
		[
			{
				title: "By envelope:",
				rows: view.envelopes
					.filter((row) => row.spentCents > 0)
					.map((row) => `• ${plain(row.name)}: ${withChange(spent(row.spentCents), row.changeText)}`),
			},
			{ title: "Top stores:", rows: stores },
			// A recap already limited to one owner has only that one row.
			{ title: "Who spent it:", rows: view.ownerId === null ? view.whoSpent.map(ownerLine) : [] },
		],
		max,
	);
}

/** The recap's text and view, or the problem to tell the asker. */
export type RecapAsk =
	| { readonly kind: "ok"; readonly text: string; readonly view: RecapView }
	| { readonly kind: "problem"; readonly text: string };

/**
 * Reads the recap for the household Member and words it. `month` and `who` are what a person typed (both optional); a month or a
 * person that can't be read is a `problem` with its plain line. Never throws: anything that goes wrong is {@link RECAP_UNREAD}.
 */
export async function loadRecapText(
	env: Bindings,
	now: Date,
	typed: { readonly month?: string | undefined; readonly who?: string | undefined } = {},
): Promise<RecapAsk> {
	try {
		const db = createDb(env.DB);
		const clock = await clockFor(db, now);
		const current = monthOf(clock.today);
		let month: string | undefined;
		if (typed.month !== undefined && typed.month.trim() !== "") {
			month = recapMonthFromWords(typed.month, current);
			if (month === undefined) {
				return {
					kind: "problem",
					text: /^\d{4}-(0[1-9]|1[0-2])$/.test(typed.month.trim()) ? RECAP_FUTURE_MONTH : RECAP_BAD_MONTH,
				};
			}
		}
		let ownerId: string | undefined;
		const who = typed.who?.trim() ?? "";
		if (who !== "" && who.toLowerCase() !== "everyone") {
			const people = await db
				.select({ id: t.people.id, name: t.people.name })
				.from(t.people)
				.where(isNull(t.people.archivedAt));
			const lower = who.toLowerCase();
			ownerId =
				lower === RECAP_HOUSEHOLD_OWNER
					? RECAP_HOUSEHOLD_OWNER
					: people.find((p) => p.name.toLowerCase() === lower || p.id.toLowerCase() === lower)?.id;
			if (ownerId === undefined) {
				return {
					kind: "problem",
					text: RECAP_BAD_WHO(
						who,
						people.map((p) => p.name),
					),
				};
			}
		}
		const view = await loadRecap(db, clock, HOUSEHOLD_VIEWER, { month, ownerId });
		return { kind: "ok", text: recapText(view), view };
	} catch {
		return { kind: "problem", text: RECAP_UNREAD };
	}
}
