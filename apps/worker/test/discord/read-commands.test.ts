import { env } from "cloudflare:workers";
import {
	dashboardHome,
	envelopesPage,
	partnerCheck,
	partnerHome,
	type EnvelopeRowView,
} from "@home-budget/core";
import {
	dashboardSnapshotSchema,
	envelopesSnapshotSchema,
	partnerSnapshotSchema,
} from "@home-budget/core/wire";
import { z } from "zod";
import { afterEach, describe, expect, test, vi } from "vitest";
import { COMMAND_DEFINITIONS, COMMAND_ENTRIES } from "../../src/discord/definitions.ts";
import { BAD_AMOUNT, TOO_BIG_AMOUNT, ZERO_AMOUNT } from "../../src/discord/format.ts";
import { WRONG_SERVER } from "../../src/discord/interactions.ts";
import { CHECK_ONLY, MOVE_IN_APP } from "../../src/discord/read-commands.ts";
import { call, seedApi } from "../api/helpers.ts";
import { makeKeys, type TestKeys } from "./keys.ts";
import { OTHER_GUILD_ID, send } from "./helpers.ts";
import { withHousehold } from "../../src/discord/household.ts";
import { NOW, ask, brokenDb } from "./support.ts";

seedApi();

const asMorticia = async (path: string, at: Date = NOW): Promise<unknown> => {
	const res = await call(path, { as: "morticia", now: at.toISOString() });
	expect(res.status, path).toBe(200);
	return res.json();
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("the new commands are in the registry", () => {
	test("/spend takes a required number of dollars, an optional envelope, an optional tax choice (apply or none) and an optional place", () => {
		const definition = COMMAND_DEFINITIONS.find((d) => d.name === "spend");
		expect(definition?.options?.map((o) => ({ ...o, description: "" }))).toEqual([
			{
				type: 10,
				name: "amount",
				description: "",
				required: true,
				min_value: 0.01,
				max_value: 10_000_000,
			},
			{
				type: 3,
				name: "envelope",
				description: "",
				required: false,
				min_length: 1,
				max_length: 60,
			},
			{
				type: 3,
				name: "tax",
				description: "",
				required: false,
				choices: [
					{ name: "Add sales tax (the usual)", value: "apply" },
					{ name: "No sales tax on this", value: "none" },
				],
			},
			{
				type: 3,
				name: "place",
				description: "",
				required: false,
				choices: [
					{ name: "Lincoln, NE", value: "lincoln-ne" },
					{ name: "Omaha, NE", value: "omaha-ne" },
					{ name: "Sioux Falls, SD", value: "sioux-falls-sd" },
					{ name: "Council Bluffs, IA", value: "council-bluffs-ia" },
				],
			},
		]);
		// Discord takes 25 choices at most for one option.
		const place = definition?.options?.find((o) => o.name === "place");
		expect(place?.choices?.length).toBeLessThanOrEqual(25);
	});

	test("/balance, /envelopes and /funds take nothing", () => {
		for (const name of ["balance", "envelopes", "funds"]) {
			expect(COMMAND_DEFINITIONS.find((d) => d.name === name)?.options, name).toBeUndefined();
		}
	});

	test("/help lists every command, and never offers a write", async () => {
		const help = await ask("help");
		for (const entry of COMMAND_ENTRIES) expect(help.content).toContain(entry.help);
		for (const name of ["balance", "spend", "envelopes", "funds"]) expect(help.content).toContain(`/${name}`);
		expect(help.content).not.toMatch(/\b(add it|undo|move money|delete)\b/i);
	});
});

describe("the made-up viewer", () => {
	test("is added to a snapshot's people as a plain Member with no avatar, after the real people", async () => {
		const snapshot = partnerSnapshotSchema.parse(await asMorticia("/api/snapshot/partner"));
		const seen = withHousehold(snapshot);
		expect(seen.people.slice(0, -1)).toEqual(snapshot.people);
		expect(seen.people.at(-1)).toEqual({
			id: "discord-household",
			name: "Household",
			role: "member",
			avatar: null,
		});
		expect(snapshot.people.some((p) => p.id === "discord-household")).toBe(false);
	});
});

describe("what the Discord numbers are: the same as the Partner page's", () => {
	test("/balance says what the Member's dashboard and Partner page say", async () => {
		const partner = partnerSnapshotSchema.parse(await asMorticia("/api/snapshot/partner"));
		const dash = dashboardSnapshotSchema.parse(await asMorticia("/api/snapshot/dashboard"));
		const home = dashboardHome(dash, NOW);
		const reply = await ask("balance");
		expect(reply.type).toBe(4);
		expect(reply.ephemeral).toBe(false);
		expect(reply.mentions).toEqual({ parse: [] });
		expect(reply.content).toContain("Checking today: $4,395.00");
		expect(reply.content).toContain("In the bank: $4,821.50");
		expect(reply.content).toContain("Updated today, 9:00 AM.");
		expect(reply.content).toContain("Next payday: Fri, Dec 4 ($3,100.00)");
		// And each figure is core's own, for the same moment.
		expect(reply.content).toContain(home.tiles.find((t) => t.id === "checking")?.value ?? "missing");
		expect(reply.content).toContain(home.tiles.find((t) => t.id === "checking")?.sub ?? "missing");
		expect(reply.content).toContain(partnerHome(partner, NOW).paydayLine);
		expect(reply.content).not.toContain("Numbers may be out of date");
	});

	test.each(["2026-12-04T15:00:00Z", "2026-12-05T03:30:00Z", "2026-12-07T15:00:00Z", "2026-12-12T21:00:00Z"])(
		"/balance at %s says what the Member's pages say for that moment",
		async (moment) => {
			const at = new Date(moment);
			const dash = dashboardSnapshotSchema.parse(await asMorticia("/api/snapshot/dashboard", at));
			const partner = partnerSnapshotSchema.parse(await asMorticia("/api/snapshot/partner", at));
			const home = dashboardHome(dash, at);
			const reply = (await ask("balance", {}, {}, at)).content;
			expect(reply).toContain(
				`Checking today: ${home.tiles.find((t) => t.id === "checking")?.value ?? "missing"}`,
			);
			expect(reply).toContain(home.tiles.find((t) => t.id === "checking")?.sub ?? "missing");
			expect(reply).toContain(partnerHome(partner, at).paydayLine);
			expect(reply.includes("Numbers may be out of date")).toBe(home.banner !== undefined);
			const spent = await ask("spend", { amount: 25 }, {}, at);
			const expected = partnerCheck(partner, { amountCents: 2500, note: "", date: home.today }, at);
			if (!expected.ok) throw new Error("answerable");
			expect(spent.content).toContain(`**${expected.headline}.** ${expected.reason}`.trim());
		},
	);

	test("numbers that may be out of date say so the way the Partner page does, naming who to ask", async () => {
		const later = new Date("2026-12-08T15:00:00Z");
		const res = await call("/api/snapshot/partner", { as: "morticia", now: later.toISOString() });
		const home = partnerHome(partnerSnapshotSchema.parse(await res.json()), later);
		expect(home.banner?.text).toBe("Numbers may be out of date — ask Gomez.");
		for (const name of ["balance", "envelopes"]) {
			const reply = await ask(name, {}, {}, later);
			expect(reply.content, name).toContain("Numbers may be out of date — ask Gomez.");
		}
		expect((await ask("balance", {}, {}, later)).content).toContain("Updated Thu, Dec 3, 9:00 AM.");
	});

	test("/envelopes lists the cards the Partner page shows, with core's words", async () => {
		const home = partnerHome(partnerSnapshotSchema.parse(await asMorticia("/api/snapshot/partner")), NOW);
		const reply = await ask("envelopes");
		expect(reply.ephemeral).toBe(false);
		expect(reply.content).toContain("week of Tue, Dec 1");
		const cards = [...home.envelopes.cards, ...home.envelopes.more];
		expect(cards.length).toBeGreaterThanOrEqual(5);
		for (const card of cards) {
			const line = reply.content.split("\n").find((l) => l.startsWith(`• ${card.name}:`));
			expect(line, card.name).toBeDefined();
			expect(line).toContain(`${card.big} (`);
			expect(line).toContain(card.small);
		}
		expect(reply.content).toContain("• Groceries: $127.60 left (of $245.00)");
	});

	test("/envelopes says a weekly envelope closed for the week is closed, not what is left (MR-184)", async () => {
		await env.DB.prepare(
			"INSERT INTO envelope_closures (envelope_id, week_start, closed_by, closed_at) VALUES ('shopping', '2026-12-01', 'gomez', '2026-12-03T14:00:00.000Z')",
		).run();
		try {
			const reply = await ask("envelopes");
			expect(reply.content).toContain("• Shopping: Closed this week ($12.00 spent)");
			expect(reply.content).toContain("• Groceries: $127.60 left (of $245.00)");
		} finally {
			await env.DB.prepare(
				"UPDATE envelope_closures SET reopened_at = '2026-12-03T15:00:00.000Z' WHERE envelope_id = 'shopping'",
			).run();
		}
	});

	test("/funds is the Envelopes page's fund row", async () => {
		const snapshot = envelopesSnapshotSchema.parse(await asMorticia("/api/envelope-editor"));
		const rows = [
			...envelopesPage(snapshot, "member").open,
			...envelopesPage(snapshot, "member").closed,
		].filter((r: EnvelopeRowView) => r.chips.includes("Fund"));
		expect(rows).toHaveLength(1);
		const [row] = rows;
		const reply = await ask("funds");
		expect(reply.ephemeral).toBe(false);
		expect(reply.content).toContain(`• ${row?.title ?? "missing"}:`);
		for (const fact of row?.facts ?? []) {
			if (fact.term === "Left") expect(reply.content).toContain(fact.text);
			if (fact.term === "Started with" || fact.term === "Owed to checking") {
				expect(reply.content).toContain(`${fact.term} ${fact.text}`);
			}
		}
		expect(reply.content).toContain("Started with $250.00, $250.00 left, Owed to checking $0.00.");
	});

	test("/funds says where a fund stands against its goal, in core's words (MR-320)", async () => {
		await env.DB.prepare(
			"UPDATE envelopes SET fund_target_cents = 60000, fund_target_date = '2026-12-20' WHERE id = 'fester'",
		).run();
		try {
			const snapshot = envelopesSnapshotSchema.parse(await asMorticia("/api/envelope-editor"));
			const row = envelopesPage(snapshot, "member").open.find((r) => r.id === "fester");
			expect(row?.goal.state).toBe("behind");
			const reply = await ask("funds");
			expect(reply.content).toContain(`Goal: ${row?.goal.short ?? "missing"} ${row?.goal.pace ?? "missing"}`);
			expect(reply.content).toContain("behind");
		} finally {
			await env.DB.prepare(
				"UPDATE envelopes SET fund_target_cents = NULL, fund_target_date = NULL WHERE id = 'fester'",
			).run();
		}
	});

	test.each([
		["12.5", { amount: 12.5 }],
		["an envelope by name", { amount: 12.5, envelope: "Groceries" }],
		["an envelope by name, any case", { amount: 12.5, envelope: "gROCERies" }],
		["an envelope by tag", { amount: 40, envelope: "#groceries" }],
		["a fund", { amount: 40, envelope: "uncle fester's gift" }],
		["more than the envelope has", { amount: 60, envelope: "Shopping" }],
		["more than the account can take", { amount: 5000 }],
		["a lot, against an envelope", { amount: 5000, envelope: "eating out" }],
		["a cent", { amount: 0.01 }],
	])("/spend %s: the verdict and reason are exactly core's", async (_name, options) => {
		const snapshot = partnerSnapshotSchema.parse(await asMorticia("/api/snapshot/partner"));
		const home = partnerHome(snapshot, NOW);
		const typed = "envelope" in options ? options.envelope : undefined;
		const envelope =
			typed === undefined
				? undefined
				: snapshot.ledger.envelopes.find(
						(e) =>
							e.name.toLowerCase() === typed.toLowerCase() ||
							`#${e.tag}`.toLowerCase() === typed.toLowerCase(),
					);
		const cents = Math.round(options.amount * 100);
		const expected = partnerCheck(
			snapshot,
			{
				amountCents: cents,
				note: "",
				date: home.today,
				...(envelope === undefined ? {} : { envelopeId: envelope.id }),
			},
			NOW,
		);
		if (!expected.ok) throw new Error("the check should be answerable");
		const reply = await ask("spend", options);
		expect(reply.type).toBe(4);
		expect(reply.ephemeral).toBe(false);
		expect(reply.mentions).toEqual({ parse: [] });
		expect(reply.content).toContain(`**${expected.headline}.**`);
		expect(reply.content).toContain(expected.reason);
		expect(reply.content.endsWith(CHECK_ONLY)).toBe(true);
		expect(reply.content.startsWith(`Can we spend $`)).toBe(true);
		expect(reply.content.includes(MOVE_IN_APP)).toBe(expected.answer === "pull");
	});

	test("the verdicts really cover Yes, No and Over the envelope", async () => {
		const verdicts = new Set<string>();
		for (const options of [{ amount: 12.5 }, { amount: 5000 }, { amount: 60, envelope: "Shopping" }]) {
			verdicts.add(/\*\*(.+?)\.\*\*/.exec((await ask("spend", options)).content)?.[1] ?? "none");
		}
		expect([...verdicts].sort()).toEqual(["No", "Over the envelope", "Yes"]);
		expect((await ask("spend", { amount: 60, envelope: "Shopping" })).content).toContain(MOVE_IN_APP);
	});

	test("stale numbers make it Ask the admin, with the reason core gives", async () => {
		const later = new Date("2026-12-08T15:00:00Z");
		const reply = await ask("spend", { amount: 12.5 }, {}, later);
		expect(reply.content).toContain("**Ask Gomez.** Numbers may be out of date — ask Gomez.");
	});

	test("a request core won't check (over the app's own limit) is told privately in core's words", async () => {
		const reply = await ask("spend", { amount: 100_000 });
		expect(reply.ephemeral).toBe(true);
		expect(reply.content).toBe(
			"That's $100,000.00, more than the $100,000.00 limit for the app. Ask Gomez to add it.",
		);
	});
});

describe("it only reads", () => {
	test("no command writes a row anywhere", async () => {
		const tables = [
			"entries",
			"entry_parts",
			"envelopes",
			"envelope_moves",
			"audit_log",
			"settings",
			"accounts",
			"roll_state",
			"people",
		];
		const count = async (): Promise<number[]> =>
			Promise.all(
				tables.map(
					async (t) =>
						(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n ?? -1,
				),
			);
		const before = await count();
		const rowsText = async (): Promise<string> =>
			JSON.stringify(
				(await env.DB.prepare(`SELECT id, amount_cents, status, updated_at FROM entries ORDER BY id`).all())
					.results,
			);
		const rowsBefore = await rowsText();
		const spy = vi.spyOn(globalThis, "fetch");
		for (const [name, options] of [
			["balance", {}],
			["envelopes", {}],
			["funds", {}],
			["spend", { amount: 12.5 }],
			["spend", { amount: 60, envelope: "Shopping" }],
			["spend", { amount: 12.5, envelope: "Groceries" }],
			["spend", { amount: 12.5, envelope: "nope" }],
			["spend", { amount: -1 }],
		] as const) {
			await ask(name, options);
		}
		expect(await count()).toEqual(before);
		expect(await rowsText()).toEqual(rowsBefore);
		expect(spy).not.toHaveBeenCalled();
	});

	test("a read-only command answers at once: no deferral, no Bob", async () => {
		// `ask` in support.ts throws if a command defers or asks Bob.
		for (const name of ["balance", "envelopes", "funds", "help"]) {
			expect((await ask(name)).type, name).toBe(4);
		}
	});
});

describe("the same server check as every command", () => {
	test.each([
		["balance", {}],
		["spend", { amount: 12.5 }],
		["envelopes", {}],
		["funds", {}],
	] as const)(
		"/%s from another server or a direct message gets one private line and no read",
		async (name, options) => {
			const broken = brokenDb("the database must not be touched");
			for (const guild of [OTHER_GUILD_ID, null]) {
				const reply = await ask(name, options, broken, NOW, guild);
				expect(reply.content).toBe(WRONG_SERVER);
				expect(reply.ephemeral).toBe(true);
			}
		},
	);

	test("a signed request reaches the new commands through the real route, answered at once and publicly", async () => {
		const keys: TestKeys = await makeKeys();
		const spy = vi.spyOn(globalThis, "fetch");
		const { res, settle } = await send(keys, {
			type: 2,
			token: `tok_${"x".repeat(60)}`,
			guild_id: "3".repeat(18),
			data: { name: "spend", options: [{ name: "amount", value: 12.5 }] },
		});
		await settle();
		expect(res.status).toBe(200);
		const body = z
			.object({ type: z.number(), data: z.object({ content: z.string(), flags: z.number().optional() }) })
			.parse(await res.json());
		expect(body.type).toBe(4);
		expect(body.data.flags).toBeUndefined();
		// The route reads the real clock, which is far from the seeded day, so the answer here is whatever core says then.
		expect(body.data.content).toMatch(
			/^Can we spend \$12\.50\?\n\$12\.50 plus \$0\.91 sales tax \(7\.25%\) is \$13\.41\.\n\*\*.+\.\*\*/,
		);
		expect(spy).not.toHaveBeenCalled();
	});
});

describe("when something is wrong with what was typed", () => {
	test.each([
		["no amount", {}, BAD_AMOUNT],
		["a negative", { amount: -5 }, BAD_AMOUNT],
		["three decimals", { amount: 12.345 }, BAD_AMOUNT],
		["text", { amount: "twelve" }, BAD_AMOUNT],
		["1e3 as text", { amount: "1e3" }, BAD_AMOUNT],
		["a huge number", { amount: 1e21 }, BAD_AMOUNT],
		["zero", { amount: 0 }, ZERO_AMOUNT],
		["past the ceiling", { amount: 10_000_000.01 }, TOO_BIG_AMOUNT],
	])("%s: a plain private line, with no read", async (_name, options, words) => {
		const broken = brokenDb("no read");
		const reply = await ask("spend", options, broken);
		expect(reply.content).toBe(words);
		expect(reply.ephemeral).toBe(true);
	});

	test("an envelope name that is only spaces is no envelope", async () => {
		const reply = await ask("spend", { amount: 12.5, envelope: "   " });
		expect(reply.content).toContain("**Yes.**");
		expect(reply.content.startsWith("Can we spend $12.50?\n")).toBe(true);
	});
});

describe("/spend and the household's sales tax (MR-182)", () => {
	test("adds the tax by default and says the three numbers on a line of their own, right under the question", async () => {
		const reply = await ask("spend", { amount: 12.5 });
		const [question, tax, verdict] = reply.content.split("\n");
		expect(question).toBe("Can we spend $12.50?");
		expect(tax).toBe("$12.50 plus $0.91 sales tax (7.25%) is $13.41.");
		expect(verdict).toMatch(/^\*\*(?:Yes|No|Ask|Over the envelope|Unknown)/);
	});

	test("tax: apply is the same as leaving it out", async () => {
		expect((await ask("spend", { amount: 12.5, tax: "apply" })).content).toBe(
			(await ask("spend", { amount: 12.5 })).content,
		);
	});

	test("tax: none checks the amount as typed, and says it stays that", async () => {
		const reply = await ask("spend", { amount: 12.5, tax: "none" });
		const [, tax] = reply.content.split("\n");
		expect(tax).toBe("No sales tax on this, so it stays $12.50.");
		// The verdict is core's, on the amount without tax.
		const partner = partnerSnapshotSchema.parse(await asMorticia("/api/snapshot/partner"));
		const expected = partnerCheck(
			partner,
			{ amountCents: 1250, note: "", date: partnerHome(partner, NOW).today, noTax: true },
			NOW,
		);
		if (!expected.ok) throw new Error("answerable");
		expect(reply.content).toContain(`**${expected.headline}.** ${expected.reason}`);
	});

	test("the verdict is about the total: the same amount, with and without tax, can be a different answer", async () => {
		const taxed = await ask("spend", { amount: 120, envelope: "Groceries" });
		const exempt = await ask("spend", { amount: 120, envelope: "Groceries", tax: "none" });
		// Groceries has $127.60 left: $120.00 fits, but $128.70 with the tax doesn't.
		expect(exempt.content).toContain("**Yes.**");
		expect(taxed.content).not.toContain("**Yes.**");
		expect(taxed.content).toContain("$120.00 plus $8.70 sales tax (7.25%) is $128.70.");
	});

	test("another person's private envelope still shows its amount and never its name", async () => {
		const reply = await ask("spend", { amount: 20, envelope: "Gomez's train set" });
		expect(reply.ephemeral).toBe(true);
		expect(reply.content).not.toContain("train set,");
		const plainCheck = await ask("spend", { amount: 20 });
		expect(plainCheck.content).toContain("$20.00 plus $1.45 sales tax (7.25%) is $21.45.");
		expect(plainCheck.content).not.toMatch(/train/i);
	});

	test("place: works the tax at that place and names it, when it is not the household's usual one", async () => {
		const reply = await ask("spend", { amount: 12.5, place: "omaha-ne" });
		const [question, tax] = reply.content.split("\n");
		expect(question).toBe("Can we spend $12.50?");
		// $12.50 at 7% is $0.875, so $0.88 (a half cent goes up).
		expect(tax).toBe("$12.50 plus $0.88 sales tax (7% in Omaha, NE) is $13.38.");
		const sioux = await ask("spend", { amount: 12.5, place: "sioux-falls-sd", tax: "none" });
		expect(sioux.content.split("\n")[1]).toBe("No sales tax on this in Sioux Falls, SD, so it stays $12.50.");
	});

	test("place: the household's own place reads as if none were named", async () => {
		expect((await ask("spend", { amount: 12.5, place: "lincoln-ne" })).content).toBe(
			(await ask("spend", { amount: 12.5 })).content,
		);
	});

	test("place: a place that is not in the table is said in words, and nothing is checked", async () => {
		const reply = await ask("spend", { amount: 12.5, place: "atlantis" });
		expect(reply.ephemeral).toBe(true);
		expect(reply.content).toBe("I don't know that place. Pick one from the list.");
	});

	test("an unknown tax value is read as the usual (tax is added)", async () => {
		expect((await ask("spend", { amount: 12.5, tax: "banana" })).content).toBe(
			(await ask("spend", { amount: 12.5 })).content,
		);
	});
});
