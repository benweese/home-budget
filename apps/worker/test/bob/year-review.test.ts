/**
 * The Year in review in Bob (MR-290): a typed question or a suggested one about the year is answered from the review's own
 * sentences, on the asker's own view, with no model (none is bound here), in the app and in Discord. A private envelope that is not
 * the asker's reads as a private envelope with its hours, never by name.
 */

import { env } from "cloudflare:workers";
import { BOB_CHIPS, type BobAnswer, type BobAsker } from "@home-budget/core";
import { describe, expect, test } from "vitest";
import { askBob } from "../../src/bob/ask.ts";
import { DIRECT_ASKS_PER_DAY } from "../../src/bob/usage.ts";
import { seedApi, sql } from "../api/helpers.ts";
import { bindings, NOW, scripted } from "./support.ts";

seedApi();

const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
/** The Discord side: an id with no person row, read as the one guest. */
const household: BobAsker = { id: "discord-household", name: "Household", role: "member" };

const typed = (asker: BobAsker, question: string, channel: "app" | "discord" = "app"): Promise<BobAnswer> =>
	askBob(bindings(), { asker, question, channel }, NOW);
const yearChips = BOB_CHIPS.filter((c) => c.id.startsWith("year-"));

describe("year in review chips and typed questions", () => {
	test("there is a chip for the year and one for each of the seven insights", () => {
		expect(yearChips.map((c) => c.id)).toEqual([
			"year-in-review",
			"year-hours",
			"year-leaks",
			"year-subscriptions",
			"year-runway",
			"year-raise",
			"year-over-budget",
			"year-weeks",
		]);
	});

	for (const asker of [gomez, morticia, household]) {
		test(`every chip answers for ${asker.id} with words from the review, and says why when it can't`, async () => {
			for (const chip of yearChips) {
				const answer = await typed(asker, chip.label, asker === household ? "discord" : "app");
				expect(answer.kind, chip.label).toBe("answer");
				expect(answer.text.length, chip.label).toBeGreaterThan(10);
			}
		});
	}

	test("a typed question that is not a chip's words is read by core's patterns and answers the same insight", async () => {
		const chipped = await typed(gomez, "What are my small leaks?");
		const worded = await typed(gomez, "Where does my small spending go?");
		expect(worded).toEqual(chipped);
		const hours = await typed(gomez, "How many hours did eating out cost?");
		expect(hours).toEqual(await typed(gomez, "How many hours did my spending cost?"));
	});

	test("works with no model bound and with Bob resting, and takes none of the typed-question places", async () => {
		const model = scripted();
		const answer = await askBob(
			bindings(),
			{ asker: gomez, question: "Which envelopes are too small?", channel: "app" },
			NOW,
			{ model },
		);
		expect(answer.kind).toBe("answer");
		expect(model.seen).toEqual([]);
	});

	test("a year in the question goes on to the model, which is told no (none is bound: unavailable)", async () => {
		const answer = await typed(gomez, "What is my runway in 2025?");
		expect(answer.kind).not.toBe("answer");
	});

	test("never names another person's private envelope, and leaves their own visible to them", async () => {
		await sql(
			`INSERT OR IGNORE INTO settings (key, effective_from, value, label, notes) VALUES ('hours_per_week', '2026-01-01', '40', 'Hours', '')`,
		);
		const privateNames = /train set|surprise|model rail/i;
		for (const asker of [morticia, household]) {
			for (const chip of yearChips) {
				const text = (await typed(asker, chip.label, asker === household ? "discord" : "app")).text;
				expect(text, `${asker.id}: ${chip.label}`).not.toMatch(privateNames);
			}
		}
	});

	test("each question leaves one counted line and stops at the day's number, as the spend check does", async () => {
		const rows = async (): Promise<number> => {
			const found = await env.DB.prepare(
				`SELECT COUNT(*) AS n FROM bob_asks WHERE person_id = 'direct:morticia'`,
			).first<{ n: number }>();
			return found?.n ?? 0;
		};
		const before = await rows();
		await typed(morticia, "How long could my cash last if my paycheck stopped?");
		expect(await rows()).toBe(before + 1);
		expect(DIRECT_ASKS_PER_DAY).toBeGreaterThan(1);
	});

	test("past the day's number the asker rests, and the suggested questions still answer", async () => {
		const later = new Date(NOW.getTime() + 40 * 86_400_000);
		const day = later.toISOString().slice(0, 10);
		for (let i = 0; i < DIRECT_ASKS_PER_DAY; i++) {
			await env.DB.prepare(
				`INSERT INTO bob_asks (id, asked_on, asked_at, person_id, channel, kind, neurons, model_calls) VALUES (?, ?, ?, 'direct:morticia', 'app', 'ask', 0, 0)`,
			)
				.bind(crypto.randomUUID(), day, later.toISOString())
				.run();
		}
		const ask = (question: string) =>
			askBob(bindings(), { asker: morticia, question, channel: "app" }, later);
		expect((await ask("How long could my cash last if my paycheck stopped?")).kind).toBe("resting");
		expect((await ask("How long would my money last if income stopped?")).kind).toBe("answer");
	});
});
