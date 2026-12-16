/**
 * Bob for everyone, with Settings values and other people's private funds to steal: a Member and the Discord guest may use every
 * tool now, so none of them may carry a Settings value (the add-sanity cap, the escrow, the family loan and its lender) or
 * another person's private fund by name, in a suggested question's words or in anything a model is given.
 */

import { BOB_CHIPS, type BobAnswer, type BobAsker } from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import { askBob } from "../../src/bob/ask.ts";
import { call, seedApi, sql } from "../api/helpers.ts";
import { ask as discord } from "../discord/support.ts";
import { bindings, everythingSeen, NOW, scripted } from "./support.ts";

seedApi();

const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
const household: BobAsker = { id: "discord-household", name: "Household", role: "member" };

// Made-up values, each one searchable. (The cushion is not here: the dashboard and the morning brief already show it to a Member.)
const SETTING_VALUES = ["$7,421.00", "$8,833.00", "$6,299.00", "Lender Fester Ltd"];

beforeAll(async () => {
	await sql(
		`INSERT OR REPLACE INTO settings (key, effective_from, value, label, notes) VALUES
			('add_sanity_cap', '2026-12-01', '742100', 'Sanity cap', ''),
			('escrow', '2026-12-01', '883300', 'Escrow', ''),
			('family_loan_owed', '2026-12-01', '629900', 'Family loan', ''),
			('family_lender_name', '2026-12-01', 'Lender Fester Ltd', 'Lender', '')`,
	);
	// Morticia's private FUND, with money spent from it, and a closed one of hers: another person sees amounts and never a name.
	await sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, closed_on, private, built_in, created_by, created_at)
			 VALUES ('hexfund', 'Hex nest egg', 'hexnest', 'fund', 'custom', '2026-12-01', '2027-03-31', 90000, NULL, 1, 0, 'morticia', '2026-12-01T00:00:00Z'),
			        ('oldfund', 'Cobweb retreat', 'cobretreat', 'fund', 'custom', '2026-10-01', '2026-11-30', 25000, '2026-11-30', 1, 0, 'morticia', '2026-10-01T00:00:00Z')`,
	);
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-960', '2026-12-02', -12300, 'charged', 'typed', 0, 'Raven feed #hexnest:123', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);
	await sql(
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-960', 0, 'hexfund', 12300)`,
	);
});

const textOf = (answer: BobAnswer): string => answer.text;
const q = (asker: BobAsker, question: string, model?: ReturnType<typeof scripted>): Promise<BobAnswer> =>
	askBob(bindings(), { asker, question, channel: "app" }, NOW, model === undefined ? {} : { model });

const PRIVATE_FUND_WORDS = /hex nest|hexnest|raven feed|cobweb retreat|cobretreat|private-\d|#private/i;

describe("no Settings value reaches a Member or the Discord guest through any tool", () => {
	for (const asker of [morticia, household]) {
		test(`every chip as ${asker.id}`, async () => {
			for (const chip of BOB_CHIPS) {
				const text = textOf(await q(asker, chip.label));
				for (const value of SETTING_VALUES) expect(text, `${asker.id}/${chip.id}`).not.toContain(value);
			}
		});

		test(`what a model is given for each tool as ${asker.id}`, async () => {
			for (const tool of ["balances", "explain_low_point"] as const) {
				const model = scripted(`{"tool":"${tool}"}`, "Here is what I found.");
				await q(asker, "Why is the tightest day so low?", model);
				const seen = everythingSeen(model);
				for (const value of SETTING_VALUES) expect(seen, `${asker.id}/${tool}`).not.toContain(value);
			}
		});
	}
});

describe("another person's private fund is an amount and never a name", () => {
	for (const asker of [gomez, household]) {
		test(`funds, envelopes and the tightest day as ${asker.id}`, async () => {
			for (const label of [
				"How are the funds doing?",
				"What is left in each envelope?",
				"Why is the tightest day so low?",
			]) {
				expect(textOf(await q(asker, label)), `${asker.id}: ${label}`).not.toMatch(PRIVATE_FUND_WORDS);
			}
			expect(textOf(await q(asker, "How are the funds doing?"))).toContain("Private");
		});
	}

	test("she sees her own fund by name, and nobody else is told it is closed or when it ran", async () => {
		expect(textOf(await q(morticia, "How are the funds doing?"))).toContain("Hex nest egg");
		expect(textOf(await q(household, "How are the funds doing?"))).not.toMatch(/closed/i);
	});
});

describe("another person's private fund's goal is never told (MR-320)", () => {
	const GOAL_WORDS = /goal|\$900\.00 by|Mar 31|behind|ahead|on track|a week to get there/i;

	test("Bob's funds and /funds leave it out for everyone else, and its maker still hears it", async () => {
		await sql(
			"UPDATE envelopes SET fund_target_cents = 90000, fund_target_date = '2027-03-31' WHERE id = 'hexfund'",
		);
		try {
			for (const asker of [gomez, household]) {
				const text = textOf(await q(asker, "How are the funds doing?"));
				expect(text, asker.id).toContain("Private");
				expect(text, asker.id).not.toMatch(GOAL_WORDS);
			}
			expect((await discord("funds")).content).not.toMatch(GOAL_WORDS);
			// The snapshots Bob and the pages read carry no goal for it either, so nothing downstream can tell it.
			for (const path of ["/api/snapshot/partner", "/api/snapshot/dashboard", "/api/envelope-editor"]) {
				const raw = await (await call(path, { as: "gomez", now: NOW.toISOString() })).text();
				expect(raw, path).not.toMatch(/"goal"|hexnest|Hex nest/);
			}
			const hers = textOf(await q(morticia, "How are the funds doing?"));
			expect(hers).toContain("Hex nest egg");
			expect(hers).toMatch(/Goal: .*\$900\.00 by Mar 31/);
		} finally {
			await sql(
				"UPDATE envelopes SET fund_target_cents = NULL, fund_target_date = NULL WHERE id = 'hexfund'",
			);
		}
	});
});
