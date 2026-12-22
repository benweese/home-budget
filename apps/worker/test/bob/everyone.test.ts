/**
 * Bob for everyone: every tool and every suggested question answers for the admin, the Member and the shared Discord guest, each
 * on that person's OWN snapshots (the Worker builds them as the pages do). The household holds private things (the seed's
 * train set, a Member's private envelope with a charge, a Private transaction): they show their amount and never their name.
 */

import {
	bobChipsFor,
	bobChipTool,
	BOB_CHIPS,
	BOB_TOOL_NAMES,
	type BobAnswer,
	type BobAsker,
	type BobToolName,
} from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import { askBob } from "../../src/bob/ask.ts";
import { seedApi, sql } from "../api/helpers.ts";
import { ask as discord } from "../discord/support.ts";
import { bindings, NOW, scripted } from "./support.ts";
import { GOLDEN, SPEND_GOLDEN } from "./everyone-goldens.ts";

seedApi();

const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
/** The Discord side: an id with no person row, read as the one guest. */
const household: BobAsker = { id: "discord-household", name: "Household", role: "member" };
const ASKERS = [gomez, morticia, household] as const;

// Morticia's private envelope with a charge in it (the seed's private one is Gomez's train set), and a Private transaction Gomez
// ticked, in no envelope, whose note says what it is.
beforeAll(async () => {
	// These answers are the spend check before sales tax (a place of none); sales tax has its own tests.
	await sql(
		`INSERT OR REPLACE INTO settings (key, effective_from, value, label, notes) VALUES ('sales_tax_place', '2026-12-01', 'none', 'Sales tax place', '')`,
	);
	await sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
	);
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-950', '2026-12-02', -3000, 'charged', 'typed', 0, 'Wrapping paper #surprise:30', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);
	await sql(
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-950', 0, 'surprise', 3000)`,
	);
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, created_at, updated_at)
			 VALUES ('entry-951', '2026-12-02', -4500, 'charged', 'typed', 0, 'Cufflinks for the anniversary', 'gomez', 'gomez', 'gomez', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);
});

/** Every answer here is one with words (the kind is checked where it matters). */
const textOf = (answer: BobAnswer): string => answer.text;

/** A suggested question's answer, as the asker is given it (from facts, no model). */
const chip = async (asker: BobAsker, chipId: string): Promise<string> => {
	const found = BOB_CHIPS.find((c) => c.id === chipId);
	if (found === undefined) throw new Error(`no chip ${chipId}`);
	return textOf(await askBob(bindings(), { asker, question: found.label, channel: "app" }, NOW));
};

/** The spend check, picked by a scripted model (a spend check is never reworded: its facts are the answer). */
const spend = async (asker: BobAsker, question: string, args: string): Promise<string> =>
	textOf(
		await askBob(bindings(), { asker, question, channel: "app" }, NOW, {
			model: scripted(`{"tool":"can_i_spend","args":${args}}`),
		}),
	);

/** The tools that are not a chip: the spend check takes an amount; Insights, flags and "why this flag" are asked in words (`flags-insights.test.ts`). */
const NO_CHIP = ["can_i_spend", "insights", "flags", "explain_flag"] as const;

/** The year in review and the taxes have their own chips and tests (`year-review.test.ts`, `taxes.test.ts`), so they are left out here. */
const CHIP_FOR: Record<Exclude<BobToolName, (typeof NO_CHIP)[number] | "year_review" | "taxes">, string> = {
	subscriptions: "subscriptions",
	balances: "checking-today",
	explain_low_point: "tightest-day",
	next_payday: "next-payday",
	envelopes: "left-this-week",
	funds: "funds",
	upcoming: "bills-coming",
	week_ahead: "week-ahead",
};

/** What must never reach a person who didn't make the private thing: its name, tag, note, or the id that stands for it. */
const PRIVATE_WORDS = /train|surprise|wrapping|cufflinks|anniversary|model rail|private-\d|#private/i;

describe("every tool answers for every role, with a private item present", () => {
	test("the chips cover every tool but the ones asked in words, for both roles", () => {
		for (const role of ["admin", "member"] as const) {
			expect(
				bobChipsFor(role)
					.flatMap((c) => bobChipTool(c) ?? [])
					.filter((tool, i, all) => all.indexOf(tool) === i)
					.toSorted(),
			).toEqual(BOB_TOOL_NAMES.filter((n) => !NO_CHIP.some((no) => no === n)).toSorted());
		}
	});

	for (const asker of ASKERS) {
		for (const [tool, chipId] of Object.entries(CHIP_FOR)) {
			test(`${tool} for ${asker.id}: the facts, word for word`, async () => {
				const text = await chip(asker, chipId);
				expect(text).toBe(GOLDEN[asker.id]?.[tool]);
			});
		}
		test(`can_i_spend for ${asker.id}: the check's own words`, async () => {
			const text = await spend(
				asker,
				"Can I spend $50 from Groceries?",
				'{"amount":"50","envelope":"Groceries"}',
			);
			expect(text).toBe(SPEND_GOLDEN);
		});
	}

	test("another person's private things show their amount and never their name, for the Member and the guest", async () => {
		for (const asker of [morticia, household]) {
			for (const [tool, chipId] of Object.entries(CHIP_FOR)) {
				const text = await chip(asker, chipId);
				if (asker.id === "morticia") {
					// Her own private envelope is hers: by name, and still not Gomez's or his Private transaction.
					expect(text.replace(/Fester surprise/g, ""), `${tool}/${asker.id}`).not.toMatch(PRIVATE_WORDS);
				} else {
					expect(text, `${tool}/${asker.id}`).not.toMatch(PRIVATE_WORDS);
				}
			}
		}
		// ... and the amounts are there: Gomez's train set (a $400.00 envelope, $271.00 left) reads as "Private" to the Member.
		expect(await chip(morticia, "left-this-week")).toContain("Private: $271.00 left, of $400.00.");
		expect(await chip(household, "tightest-day")).toContain("Envelope reserve for Private, −$271.00");
	});

	test("the admin sees his own private items by name, and not the Member's", async () => {
		const envelopes = await chip(gomez, "left-this-week");
		expect(envelopes).toContain("Gomez's train set");
		expect(envelopes).not.toMatch(/surprise/i);
		expect(await chip(gomez, "tightest-day")).not.toMatch(/surprise|cufflinks/i);
	});

	test("an entry is never named by its note, so a Private transaction reads like any other and its amount counts", async () => {
		const text = await chip(morticia, "tightest-day");
		expect(text).toContain("A transaction, −$45.00");
		expect(text).not.toMatch(/cufflinks|anniversary/i);
	});
});

describe("the Member's and the admin's answers agree where nothing is private", () => {
	test("balances, next payday, funds and the bills are the same words for both people", async () => {
		for (const tool of ["balances", "next_payday", "funds", "upcoming"] as const) {
			const chipId = CHIP_FOR[tool];
			expect(await chip(morticia, chipId), tool).toBe(await chip(gomez, chipId));
			expect(await chip(household, chipId), tool).toBe(await chip(gomez, chipId));
		}
	});
});

describe("Bob and the Discord bot say the same numbers (both read the Member's view, private names hidden)", () => {
	const money = (text: string): string[] => text.match(/[−-]?\$[\d,]+\.\d{2}/g) ?? [];

	test("/balance agrees with Bob's balances, and the lowest day with the tightest-day answer", async () => {
		const bot = (await discord("balance")).content;
		const bob = await chip(household, "checking-today");
		for (const amount of money(bot)) expect(bob, amount).toContain(amount);
		expect(bot).toContain("Checking today: $4,200.00");
		expect(bob).toContain("Checking today is $4,200.00");
	});

	test("/envelopes agrees with Bob's envelopes, line for line, private ones as 'Private' with amounts and no dates", async () => {
		const bot = (await discord("envelopes")).content;
		const bob = await chip(household, "left-this-week");
		const botLines = bot.split("\n").filter((l) => l.startsWith("•"));
		expect(botLines.length).toBeGreaterThan(0);
		for (const line of botLines) {
			const name = /^• (.*?):/.exec(line)?.[1] ?? "";
			const amounts = money(line);
			const bobLine = bob.split("\n").find((l) => l.startsWith(name) && amounts.every((a) => l.includes(a)));
			expect(bobLine, line).toBeDefined();
		}
		// No date on another person's private envelope, on either surface.
		expect(bob.split("\n").filter((l) => l.startsWith("Private"))).toEqual([
			"Private: $120.00 left, of $150.00.",
			"Private: $271.00 left, of $400.00.",
		]);
	});

	test("/funds agrees with Bob's funds", async () => {
		const bot = (await discord("funds")).content;
		const bob = await chip(household, "funds");
		expect(bot).toContain("Uncle Fester's gift");
		for (const amount of money(bot)) expect(bob, amount).toContain(amount);
	});
});
