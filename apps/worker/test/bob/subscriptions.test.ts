/**
 * Bob's subscriptions answer, on real rows: the Recurring items a household's subscriptions are made of (a price change is an old
 * row that ended the day before and a new one that began), asked as the admin, the Member and the Discord guest. No model is asked:
 * the chip and its other wordings are answered from facts alone. Discord's /bob goes through the same `askBob`.
 */

import type { BobAnswer, BobAsker } from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import { askBob } from "../../src/bob/ask.ts";
import { seedApi, sql } from "../api/helpers.ts";
import { bindings, NOW } from "./support.ts";

seedApi();

const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
const household: BobAsker = { id: "discord-household", name: "Household", role: "member" };

const row = (
	id: string,
	name: string,
	cents: number,
	unit: string,
	start: string,
	end: string | null,
): string =>
	`INSERT INTO recurring (id, name, amount_cents, kind, paycheck, unit, every, weekday, day_of_month, last_day, start_date, end_date, shift, created_at, archived_at, subkind)
		VALUES ('${id}', '${name}', ${String(cents)}, 'fixed', NULL, '${unit}', 1, ${unit === "week" ? "1" : "NULL"}, ${unit === "week" ? "NULL" : "12"}, 0, '${start}', ${end === null ? "NULL" : `'${end}'`}, 'after', '2026-12-03T00:00:00.000Z', NULL, 'subscription')`;

const ask = async (asker: BobAsker, question: string): Promise<BobAnswer> =>
	askBob(bindings(), { asker, question, channel: "app" }, NOW);

beforeAll(async () => {
	await sql(row("sub-a", "Ghoulflix", -1299, "month", "2026-01-01", "2026-09-30"));
	await sql(row("sub-b", "Ghoulflix", -1599, "month", "2026-10-01", null));
	await sql(row("sub-c", "Raven feed", -150, "week", "2026-01-05", null));
	await sql(row("sub-d", "Crypt club", -2000, "month", "2025-06-01", "2026-08-31"));
});

const WORDINGS = [
	"What subscriptions do we pay for?",
	"how much do we spend on subscriptions",
	"Did any subscription go up?",
] as const;

describe("the subscriptions answer", () => {
	test("says the count, the month and the year, each subscription, what went up and what ended", async () => {
		const answer = await ask(gomez, WORDINGS[0]);
		expect(answer.text.split("\n")).toEqual([
			// 15.99 x 12 + 9.99 x 12 (the demo's Gargoyle Gazette) + 1.50 x 52 = 191.88 + 119.88 + 78.00 = 389.76 a year; /12 = 32.48.
			"3 subscriptions cost about $32.48 a month ($389.76 a year).",
			"Ghoulflix: −$15.99 each month, about −$15.99 a month.",
			"Gargoyle Gazette: −$9.99 each month, about −$9.99 a month.",
			"Raven feed: −$1.50 each week, about −$6.50 a month.",
			"1 subscription went up in the last 12 months.",
			"Ghoulflix went up from −$12.99 to −$15.99, by $3.00 (23%), on Oct 1, 2026.",
			"1 ended subscription is not counted.",
		]);
	});

	for (const asker of [gomez, morticia, household]) {
		for (const wording of WORDINGS) {
			test(`${asker.id} gets the same words for "${wording}", with no model`, async () => {
				const expected = (await ask(gomez, WORDINGS[0])).text;
				const answer = await ask(asker, wording);
				expect(answer.kind).toBe("answer");
				expect(answer.text).toBe(expected);
			});
		}
	}
});
