/**
 * `/bill name amount` (MR-258): sets what a bill will be this time, for its next planned date only. It writes through the app's own
 * occurrence path (so the audit line and Put it back are the app's), never changes the recurring amount, and refuses (privately,
 * writing nothing) anyone who is not one of the two people the Settings name, a bill it can't find, two bills it can't tell
 * apart, a bad amount and an amount that is already planned.
 */

import { env } from "cloudflare:workers";
import { BOB_DISCORD_NO_PERSON_WORDS } from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import { BILL_SAME, BILL_UNDO_HINT } from "../../src/discord/bill-command.ts";
import { interactionSchema, respondToInteraction } from "../../src/discord/interactions.ts";
import { localBindings, seedApi } from "../api/helpers.ts";
import { APP_ID, GUILD_ID, INTERACTION_TOKEN } from "./helpers.ts";
import { NOW } from "./support.ts";

seedApi();

const GOMEZ = "7".repeat(18);
const MORTICIA = "8".repeat(18);
const STRANGER = "9".repeat(18);

beforeAll(async () => {
	for (const [key, value] of [
		["discord_user_admin", GOMEZ],
		["discord_user_member", MORTICIA],
	] as const) {
		await env.DB.prepare(
			"INSERT INTO settings (key, effective_from, value, label, notes) VALUES (?, '2026-01-01', ?, ?, '')",
		)
			.bind(key, value, key)
			.run();
	}
});

const bindings = () => ({ ...localBindings(), DISCORD_APP_ID: APP_ID, DISCORD_GUILD_ID: GUILD_ID });

async function bill(userId: string, name: string, amount: string | number) {
	const interaction = interactionSchema.parse({
		type: 2,
		application_id: APP_ID,
		token: INTERACTION_TOKEN,
		guild_id: GUILD_ID,
		member: { user: { id: userId } },
		data: {
			name: "bill",
			type: 1,
			options: [
				{ name: "name", type: 3, value: name },
				{ name: "amount", type: 10, value: amount },
			],
		},
	});
	const out = await respondToInteraction(
		bindings(),
		interaction,
		NOW,
		() => {
			throw new Error("/bill answers at once");
		},
		() => Promise.reject(new Error("Bob must not be asked")),
	);
	return { content: out.data?.content ?? "", ephemeral: out.data?.flags === 64 };
}

const changes = async (): Promise<{ n: number }> =>
	(await env.DB.prepare("SELECT COUNT(*) AS n FROM occurrence_changes").first<{ n: number }>()) ?? { n: -1 };
const audits = async (): Promise<number> =>
	(
		await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM audit_log WHERE table_name = 'occurrence_changes'",
		).first<{
			n: number;
		}>()
	)?.n ?? -1;

describe("/bill", () => {
	test("sets the next planned date of a bill for either person, says what and how to undo, and changes no rule", async () => {
		const before = (await changes()).n;
		const rules = (await env.DB.prepare("SELECT COUNT(*) AS n FROM recurring").first<{ n: number }>())?.n;
		const said = await bill(MORTICIA, "crypt insurance", 125.25);
		expect(said.ephemeral).toBe(false);
		expect(said.content).toMatch(/^Set Crypt insurance to .\$125\.25 for \w{3}, \w{3} \d+ only\./);
		expect(said.content).toContain("The recurring amount is unchanged.");
		expect(said.content).toContain(BILL_UNDO_HINT);
		expect((await changes()).n).toBe(before + 1);
		expect(await audits()).toBeGreaterThanOrEqual(1);
		expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM recurring").first<{ n: number }>())?.n).toBe(
			rules,
		);
		// Who it was recorded as: the person the Discord user is.
		const row = await env.DB.prepare(
			"SELECT changed_by AS by, amount_cents AS cents FROM occurrence_changes ORDER BY id DESC LIMIT 1",
		).first<{ by: string; cents: number }>();
		expect(row?.cents).toBe(-12_525);
		const person = await env.DB.prepare(
			"SELECT id FROM people WHERE role = 'member' AND archived_at IS NULL",
		).first<{
			id: string;
		}>();
		expect(row?.by).toBe(person?.id);
		// The same amount again is what is planned already: nothing is written.
		const again = await bill(GOMEZ, "Crypt insurance", "125.25");
		expect(again).toEqual({ content: BILL_SAME, ephemeral: true });
		expect((await changes()).n).toBe(before + 1);
	});

	test("a stranger is told so privately and nothing is written", async () => {
		const before = (await changes()).n;
		expect(await bill(STRANGER, "Crypt insurance", 80)).toEqual({
			content: BOB_DISCORD_NO_PERSON_WORDS,
			ephemeral: true,
		});
		expect((await changes()).n).toBe(before);
	});

	test("a bill it can't find, one that fits twice and a bad amount are said privately", async () => {
		const before = (await changes()).n;
		const none = await bill(GOMEZ, "Raven feed", 10);
		expect(none.ephemeral).toBe(true);
		expect(none.content).toContain('I couldn\'t find a planned bill called "Raven feed"');
		// "e" fits more than one bill.
		const two = await bill(GOMEZ, "e", 10);
		expect(two.ephemeral).toBe(true);
		expect(two.content).toContain('More than one bill fits "e"');
		expect(two.content).toContain("Crypt insurance");
		for (const bad of [0, -5, "abc", "1e3"]) {
			expect((await bill(GOMEZ, "Crypt insurance", bad)).ephemeral).toBe(true);
		}
		expect((await changes()).n).toBe(before);
	});
});
