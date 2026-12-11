/**
 * Bob's Confirm / Cancel / Undo buttons in Discord (ADR 0030): a proposal is made for the person a Discord user id is mapped to,
 * a press writes through the app's own validated path, and every other press (a stranger, the wrong person, a late press, a made-up
 * id) is refused in plain words with nothing written. A shared channel never shows or makes a private plan.
 */

import { env } from "cloudflare:workers";
import { BOB_DISCORD_NO_PERSON_WORDS, BOB_DISCORD_PRIVATE_WORDS } from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { askBobForDiscordMessage } from "../../src/discord/ask-bob.ts";
import { interactionSchema, respondToInteraction } from "../../src/discord/interactions.ts";
import { call, localBindings, seedApi, type Who } from "../api/helpers.ts";
import { APP_ID, GUILD_ID, INTERACTION_TOKEN, botBindings, send } from "./helpers.ts";
import { makeKeys, type TestKeys } from "./keys.ts";
import { NOW } from "./support.ts";

seedApi();

// Made-up Discord user ids, built from parts.
const GOMEZ = "7".repeat(18);
const MORTICIA = "8".repeat(18);
const STRANGER = "9".repeat(18);

let keys: TestKeys;
beforeAll(async () => {
	keys = await makeKeys();
	const make = async (
		as: Who,
		id: string,
		name: string,
		costCents: number,
		planCents: number,
		priv: boolean,
	) => {
		const res = await call("/api/plans", {
			as,
			method: "POST",
			body: {
				requestId: id,
				proposal: {
					kind: "create",
					plan: {
						name,
						costCents,
						planCents,
						private: priv,
						savedCents: 0,
						targetDate: null,
						period: "paycheck",
						holder: "checking",
						note: "",
					},
				},
			},
		});
		expect(res.status).toBe(200);
	};
	await make("morticia", "dc-plan-greenhouse", "Greenhouse for the roses", 480_000, 70_000, false);
	await make("gomez", "dc-plan-telescope", "Telescope for the tower", 400_000, 20_000, false);
	await make("gomez", "dc-plan-gift", "Anniversary surprise", 90_000, 10_000, true);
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

const count = async (query: string, ...values: unknown[]): Promise<number> =>
	(
		await env.DB.prepare(query)
			.bind(...values)
			.first<{ n: number }>()
	)?.n ?? -1;
const deposits = (cents: number) =>
	count("SELECT COUNT(*) AS n FROM plan_deposits WHERE cents = ? AND archived_at IS NULL", cents);

const askAs = (userId: string, question: string, now: Date = NOW) =>
	askBobForDiscordMessage(bindings(), question, now, userId);

/** Presses a button the way Discord sends it. */
async function press(userId: string, customId: string, now: Date = NOW) {
	const interaction = interactionSchema.parse({
		type: 3,
		application_id: APP_ID,
		token: INTERACTION_TOKEN,
		guild_id: GUILD_ID,
		member: { user: { id: userId } },
		data: { custom_id: customId, component_type: 2 },
	});
	const out = await respondToInteraction(
		bindings(),
		interaction,
		now,
		() => {
			throw new Error("a button press must answer at once");
		},
		() => Promise.reject(new Error("Bob must not be asked")),
	);
	return {
		type: out.type,
		content: out.data?.content ?? "",
		components: out.data?.components ?? [],
		ephemeral: out.data?.flags === 64,
	};
}

interface Button {
	readonly label: string;
	readonly custom_id: string;
}
const buttonRows = z.array(
	z.object({ components: z.array(z.object({ label: z.string(), custom_id: z.string() })) }),
);
const buttonsOf = (components: readonly unknown[] | undefined): Button[] =>
	buttonRows.parse(components ?? []).flatMap((row) => row.components);

const confirmOf = (components: readonly unknown[] | undefined): string => {
	const found = buttonsOf(components).find((b) => b.label === "Confirm");
	if (found === undefined) throw new Error("no Confirm button");
	return found.custom_id;
};

describe("a mapped person asks Bob to write, and presses the buttons", () => {
	test("a deposit: the message shows exactly what is saved; Confirm writes once; the buttons are replaced by an Undo", async () => {
		const before = await deposits(4_100);
		const message = await askAs(MORTICIA, "I put $41 toward the greenhouse");
		expect(message.content).toContain("$41.00");
		const labels = buttonsOf(message.components).map((b) => b.label);
		expect(labels).toEqual(["Confirm", "Cancel"]);
		expect(await deposits(4_100)).toBe(before);

		const id = confirmOf(message.components);
		const saved = await press(MORTICIA, id);
		expect(saved.type).toBe(7);
		expect(saved.content).toMatch(/^Saved\./);
		expect(buttonsOf(saved.components).map((b) => b.label)).toEqual(["Undo"]);
		expect(await deposits(4_100)).toBe(before + 1);

		// A second press (or Discord's retry of the first) answers the same and writes nothing more.
		const again = await press(MORTICIA, id);
		expect(again.content).toBe(saved.content);
		expect(await deposits(4_100)).toBe(before + 1);

		// The audit line names the real person and the way in.
		const line = await env.DB.prepare(
			"SELECT actor_id, after FROM audit_log WHERE actor_id = 'morticia' ORDER BY rowid DESC LIMIT 1",
		).first<{ actor_id: string; after: string }>();
		expect(line?.after).toContain("bob-discord");

		const undo = buttonsOf(saved.components)[0];
		if (undo === undefined) throw new Error("no undo");
		const undone = await press(MORTICIA, undo.custom_id);
		expect(undone.type).toBe(7);
		expect(undone.components).toEqual([]);
		expect(await deposits(4_100)).toBe(before);
	});

	test("Cancel: nothing saved, the buttons go away, and a late Confirm says it was cancelled", async () => {
		const before = await deposits(4_200);
		const message = await askAs(MORTICIA, "I put $42 toward the greenhouse");
		const id = confirmOf(message.components);
		const cancelId = id.replace("bobp:ok:", "bobp:no:");
		const out = await press(MORTICIA, cancelId);
		expect(out.type).toBe(7);
		expect(out.components).toEqual([]);
		expect(out.content).toContain("nothing was saved");
		const late = await press(MORTICIA, id);
		expect(late.content).toContain("cancelled");
		expect(await deposits(4_200)).toBe(before);
	});

	test("the admin's Discord person writes as a Member would: an edit to a shared plan works", async () => {
		const message = await askAs(GOMEZ, "change my telescope plan to $55");
		const saved = await press(GOMEZ, confirmOf(message.components));
		expect(saved.content).toMatch(/^Saved\./);
		const row = await env.DB.prepare(
			"SELECT goal_plan_cents AS c FROM envelopes WHERE name = 'Telescope for the tower'",
		).first<{
			c: number;
		}>();
		expect(row?.c).toBe(5_500);
	});

	test("a proposal made 16 minutes ago has run out: the message says so and writes nothing", async () => {
		const before = await deposits(4_300);
		const message = await askAs(MORTICIA, "I put $43 toward the greenhouse");
		const late = new Date(NOW.getTime() + 16 * 60_000);
		const out = await press(MORTICIA, confirmOf(message.components), late);
		expect(out.type).toBe(7);
		expect(out.content).toContain("run out of time");
		expect(out.components).toEqual([]);
		expect(await deposits(4_300)).toBe(before);
	});
});

describe("who may press", () => {
	test("another person's proposal: a private line to the one who pressed, the message stays, nothing is written", async () => {
		const before = await deposits(4_400);
		const message = await askAs(MORTICIA, "I put $44 toward the greenhouse");
		const out = await press(GOMEZ, confirmOf(message.components));
		expect(out.type).toBe(4);
		expect(out.ephemeral).toBe(true);
		expect(out.content).toContain("someone else");
		expect(await deposits(4_400)).toBe(before);
	});

	test("a Discord user nobody mapped can't ask for a write or press a button", async () => {
		const asked = await askAs(STRANGER, "I put $45 toward the greenhouse");
		expect(asked.content).toBe(BOB_DISCORD_NO_PERSON_WORDS);
		expect(asked.components).toBeUndefined();

		const message = await askAs(MORTICIA, "I put $45 toward the greenhouse");
		const out = await press(STRANGER, confirmOf(message.components));
		expect(out.type).toBe(4);
		expect(out.ephemeral).toBe(true);
		expect(out.content).toBe(BOB_DISCORD_NO_PERSON_WORDS);
		expect(await deposits(4_500)).toBe(0);
	});

	test("an id that is not a Discord id never maps", async () => {
		for (const userId of ["", "morticia", "8".repeat(5), `${"8".repeat(18)} `]) {
			const out = await press(userId, "bobp:ok:bp_aaaaaaaaaaaaaaaaaaaaaa");
			expect(out.ephemeral).toBe(true);
			expect(out.content).toBe(BOB_DISCORD_NO_PERSON_WORDS);
		}
	});

	test("one Discord id set for both people maps to nobody, and a later setting row mends it (review finding)", async () => {
		const set = (key: string, from: string, value: string) =>
			env.DB.prepare(
				"INSERT INTO settings (key, effective_from, value, label, notes) VALUES (?, ?, ?, ?, '')",
			)
				.bind(key, from, value, key)
				.run();
		const before = await deposits(4_800);
		const message = await askAs(MORTICIA, "I put $48 toward the greenhouse");
		const confirm = confirmOf(message.components);
		// The member's setting now holds the admin's id: the id is two people at once, so it is nobody.
		await set("discord_user_member", "2026-12-02", GOMEZ);
		for (const userId of [GOMEZ, MORTICIA]) {
			const out = await press(userId, confirm);
			expect(out.ephemeral, userId).toBe(true);
			expect(out.content, userId).toBe(BOB_DISCORD_NO_PERSON_WORDS);
		}
		expect((await askAs(GOMEZ, "I put $47 toward the telescope")).content).toBe(BOB_DISCORD_NO_PERSON_WORDS);
		expect(await deposits(4_800)).toBe(before);
		// Mended by a later row: the same press works for her again.
		await set("discord_user_member", "2026-12-03", MORTICIA);
		expect((await press(MORTICIA, confirm)).content).toContain("Saved.");
		expect(await deposits(4_800)).toBe(before + 1);
	});

	test("made-up, malformed and hostile button ids are private lines, never an error", async () => {
		const gone = await press(MORTICIA, "bobp:ok:bp_aaaaaaaaaaaaaaaaaaaaaa");
		expect(gone.content).toContain("don't have that suggestion");
		for (const customId of [
			"",
			"bobp:ok:",
			"bobp:ok:bp_x'; DROP TABLE people;--",
			"other:thing",
			"bobp:zz:bp_aaaaaaaaaaaaaaaaaaaaaa",
		]) {
			const out = await press(MORTICIA, customId);
			expect(out.type).toBe(4);
			expect(out.ephemeral).toBe(true);
		}
		expect(await count("SELECT COUNT(*) AS n FROM people")).toBeGreaterThan(0);
	});

	test("a proposal made in the app can't be confirmed from Discord", async () => {
		const res = await call("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "I put $46 toward the greenhouse" },
		});
		const body = z.object({ choices: z.array(z.object({ id: z.string() })) }).parse(await res.json());
		const id = body.choices[0]?.id ?? "";
		expect(id).toMatch(/^bp_/);
		const out = await press(MORTICIA, `bobp:ok:${id}`);
		expect(out.content).toContain("made somewhere else");
		expect(await deposits(4_600)).toBe(0);
	});
});

describe("Discord is a shared room", () => {
	test("a private plan can't be made from Discord, and says why", async () => {
		const message = await askAs(MORTICIA, "I want to buy a surprise watch for $300 and keep it private");
		expect(message.content).toBe(BOB_DISCORD_PRIVATE_WORDS);
		expect(message.components).toBeUndefined();
	});

	test("another person's private plan is never named, offered or edited there (even to its owner)", async () => {
		const other = await askAs(MORTICIA, "close the anniversary surprise plan");
		expect(other.components).toBeUndefined();
		expect(other.content.toLowerCase().split("open plans are")[1] ?? "").not.toContain("anniversary");
		const owner = await askAs(GOMEZ, "close the anniversary surprise plan");
		expect(owner.components).toBeUndefined();
		expect(owner.content.toLowerCase().split("open plans are")[1] ?? "").not.toContain("anniversary");
	});

	test("a plain question still gets a plain answer, no buttons, and no model is needed to say it can't", async () => {
		const out = await askAs(MORTICIA, "What is the weather?");
		expect(out.components).toBeUndefined();
		expect(out.content.length).toBeGreaterThan(0);
	});
});

describe("through the signed route", () => {
	test("a signed button press from nobody mapped is one private line, with no mentions", async () => {
		const payload = {
			type: 3,
			application_id: APP_ID,
			token: INTERACTION_TOKEN,
			guild_id: GUILD_ID,
			member: { user: { id: STRANGER } },
			data: { custom_id: "bobp:ok:bp_aaaaaaaaaaaaaaaaaaaaaa", component_type: 2 },
		};
		const { res } = await send(keys, payload, { bindings: botBindings(keys) });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			type: 4,
			data: { content: BOB_DISCORD_NO_PERSON_WORDS, flags: 64, allowed_mentions: { parse: [] } },
		});
	});

	test("a press from another server gets nothing but the wrong-server line", async () => {
		const payload = {
			type: 3,
			token: INTERACTION_TOKEN,
			guild_id: "5".repeat(18),
			member: { user: { id: MORTICIA } },
			data: { custom_id: "bobp:ok:bp_aaaaaaaaaaaaaaaaaaaaaa", component_type: 2 },
		};
		const { res } = await send(keys, payload, { bindings: botBindings(keys) });
		const body = z
			.object({ type: z.number(), data: z.object({ flags: z.number() }) })
			.parse(await res.json());
		expect(body.type).toBe(4);
		expect(body.data.flags).toBe(64);
	});
});
