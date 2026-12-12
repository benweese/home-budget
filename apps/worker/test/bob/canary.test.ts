import { env } from "cloudflare:workers";
import { BOB_NO_NUMBERS_WORDS, type BobAsker, type BobMessage, type BobModel } from "@home-budget/core";
import { aliasCleanupResultSchema, CLEANUP_UNAVAILABLE_WORDS, flagsViewSchema } from "@home-budget/core/wire";
import { describe, expect, test } from "vitest";
import { askBob, BOB_NO_MODEL_WORDS } from "../../src/bob/ask.ts";
import { CANARY_ACTION, CanaryBlocked, guardModel, recordCanaryHit } from "../../src/bob/canary.ts";
import { createDb } from "../../src/db/index.ts";
import { call, seedApi, sql } from "../api/helpers.ts";
import { bindings, everythingSeen, netOn, rows, scripted } from "./support.ts";

seedApi();

// Every token here is made up and obviously fake. None is a real secret.
const FAKE_ONE = "fake-canary-token-one";
const FAKE_TWO = "FAKE-CANARY-TOKEN-TWO";
const SECRET = `${FAKE_ONE}, ${FAKE_TWO}`;

const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };

/** Each test asks on a day of its own: the usage log and the audit log are append-only, so a day's rows stay. */
const on = (offset: number): Date => new Date(Date.UTC(2026, 11, 3 + offset, 15));
const dayOf = (offset: number): string => on(offset).toISOString().slice(0, 10);

const ask = (question: string, offset: number, over: Parameters<typeof bindings>[0], model?: BobModel) =>
	askBob(
		bindings(over),
		{ asker: gomez, question, channel: "app" },
		on(offset),
		model === undefined ? {} : { model },
	);

const audit = async () => {
	const { results } = await env.DB.prepare(
		"SELECT id, at, actor_kind, action, table_name, record_id, before, after FROM audit_log WHERE action = ? ORDER BY id",
	)
		.bind(CANARY_ACTION)
		.all<{ id: number; at: string; actor_kind: string; after: string | null }>();
	return results;
};

/** A canary held by a free-text question that would reach the model. */
const tainted = (token: string = FAKE_ONE) => `How is the ${token} envelope doing today?`;

describe("guardModel", () => {
	const never = scripted(new Error("must not be called"));

	test("a hit: the model is not called, the caller is stopped, and the hit is reported once with the token's first 3 characters", async () => {
		const hits: string[] = [];
		const guarded = guardModel(never, [FAKE_ONE], (prefix) => {
			hits.push(prefix);
			return Promise.resolve();
		});
		const messages: BobMessage[] = [
			{ role: "system", content: "rules" },
			{ role: "user", content: `question with ${FAKE_ONE} inside` },
		];
		await expect(guarded.model.complete(messages)).rejects.toBeInstanceOf(CanaryBlocked);
		expect(never.seen).toHaveLength(0);
		expect(hits).toEqual(["fak"]);
		expect(guarded.tripped()).toBe(true);
		// A second call on the same guard is stopped too, and not counted again.
		await expect(guarded.model.complete(messages)).rejects.toBeInstanceOf(CanaryBlocked);
		expect(hits).toEqual(["fak"]);
		expect(never.seen).toHaveLength(0);
	});

	test("a hit in ANY message, whatever its role, and whatever the letter case", async () => {
		for (const [role, content] of [
			["system", `see ${FAKE_ONE}`],
			["assistant", `see ${FAKE_ONE.toUpperCase()}`],
			["user", `see ${FAKE_TWO.toLowerCase()}`],
		] as const) {
			const model = scripted(new Error("must not be called"));
			const guarded = guardModel(model, [FAKE_ONE, FAKE_TWO], () => Promise.resolve());
			await expect(guarded.model.complete([{ role, content }])).rejects.toBeInstanceOf(CanaryBlocked);
			expect(model.seen).toHaveLength(0);
		}
	});

	test("a miss: the call goes through untouched and nothing is reported", async () => {
		const model = scripted("hello");
		const hits: string[] = [];
		const guarded = guardModel(model, [FAKE_ONE], (prefix) => {
			hits.push(prefix);
			return Promise.resolve();
		});
		const reply = await guarded.model.complete([{ role: "user", content: "an ordinary question" }]);
		expect(reply.text).toBe("hello");
		expect(model.seen).toHaveLength(1);
		expect(hits).toEqual([]);
		expect(guarded.tripped()).toBe(false);
	});

	test("with no tokens the model comes back as it is: the guard does nothing", () => {
		const model = scripted("x");
		expect(guardModel(model, [], () => Promise.resolve()).model).toBe(model);
	});

	test("a report that fails still stops the call", async () => {
		const model = scripted(new Error("must not be called"));
		const guarded = guardModel(model, [FAKE_ONE], () => Promise.reject(new Error("database down")));
		await expect(guarded.model.complete([{ role: "user", content: FAKE_ONE }])).rejects.toBeInstanceOf(
			CanaryBlocked,
		);
		expect(model.seen).toHaveLength(0);
	});

	test("the error says nothing of the token", async () => {
		const guarded = guardModel(scripted("x"), [FAKE_ONE], () => Promise.resolve());
		const error = await guarded.model
			.complete([{ role: "user", content: FAKE_ONE }])
			.catch((e: unknown) => e);
		if (!(error instanceof CanaryBlocked)) throw new Error("expected CanaryBlocked");
		expect(JSON.stringify(error) + error.message + (error.stack ?? "")).not.toContain("fake");
	});
});

describe("askBob with CANARY_TOKENS", () => {
	test("a token in the question: the model is never called, Bob says the usual 'unavailable', no neurons are spent", async () => {
		const model = scripted(new Error("must not be called"));
		const answer = await ask(tainted(), 0, { CANARY_TOKENS: SECRET }, model);
		expect(answer).toEqual({ kind: "unavailable", text: BOB_NO_NUMBERS_WORDS });
		expect(model.seen).toHaveLength(0);
		// The reserved place is given back: the day shows no model calls and no neurons.
		expect(netOn(await rows(), dayOf(0))).toMatchObject({ neurons: 0, modelCalls: 0 });
	});

	test("the same question with the secret missing, empty or too short goes to the model as always", async () => {
		for (const [offset, secret] of [
			[1, undefined],
			[2, ""],
			[3, " , ,"],
		] as const) {
			const model = scripted('{"tool":"envelopes"}', "Nothing to add.");
			await ask(tainted(), offset, secret === undefined ? {} : { CANARY_TOKENS: secret }, model);
			expect(model.seen.length, `secret ${String(secret)}`).toBeGreaterThan(0);
			expect(everythingSeen(model)).toContain(FAKE_ONE);
		}
		// A 6-character "token" is ignored, so the word it matches does not stop the question.
		const short = scripted('{"tool":"envelopes"}', "Nothing to add.");
		await ask("How is the fake-c envelope doing today?", 5, { CANARY_TOKENS: "fake-c" }, short);
		expect(short.seen.length).toBeGreaterThan(0);
	});

	test("a token that is not in this question changes nothing", async () => {
		const model = scripted('{"tool":"envelopes"}', "Nothing to add.");
		await ask("How is the groceries envelope doing today?", 6, { CANARY_TOKENS: SECRET }, model);
		expect(model.seen.length).toBeGreaterThan(0);
	});

	test("with no model bound it still says what it always said", async () => {
		const answer = await ask("How is the groceries envelope doing today?", 7, { CANARY_TOKENS: SECRET });
		expect(answer).toEqual({ kind: "unavailable", text: BOB_NO_MODEL_WORDS });
	});

	test("a hit leaves ONE audit line with the first 3 characters, and no token anywhere in the database", async () => {
		const before = (await audit()).length;
		const model = scripted(new Error("must not be called"));
		await ask(tainted(FAKE_TWO), 8, { CANARY_TOKENS: SECRET }, model);
		const lines = (await audit()).slice(before);
		expect(lines).toHaveLength(1);
		expect(lines[0]?.at).toBe(on(8).toISOString());
		expect(lines[0]?.actor_kind).toBe("system");
		expect(JSON.parse(lines[0]?.after ?? "{}")).toEqual({ prefix: "FAK", channel: "app" });
		for (const table of ["audit_log", "bob_asks", "flag_dismissals"]) {
			const { results } = await env.DB.prepare(`SELECT * FROM ${table}`).all();
			const text = JSON.stringify(results).toLowerCase();
			expect(text, table).not.toContain("canary-token");
		}
	});

	test("the hit shows as a HIGH flag on the Flags card, for either person, with only the first 3 characters", async () => {
		await ask(tainted(), 9, { CANARY_TOKENS: SECRET }, scripted(new Error("must not be called")));
		for (const as of ["gomez", "morticia"] as const) {
			const res = await call("/api/flags", { as, now: on(9).toISOString() });
			const view = flagsViewSchema.parse(await res.json());
			const flag = view.flags.find((f) => f.rule === "canary-hit");
			expect(flag, as).toMatchObject({ severity: "high", title: "A canary token was caught", hidden: false });
			expect(flag?.reason).toContain('(it starts "fak")');
			expect(JSON.stringify(view).toLowerCase()).not.toContain("canary-token");
		}
	});

	test("two hits on one day are one flag that says 2; a day with no hit raises none", async () => {
		await ask(tainted(), 10, { CANARY_TOKENS: SECRET }, scripted(new Error("must not be called")));
		await ask(tainted(FAKE_TWO), 10, { CANARY_TOKENS: SECRET }, scripted(new Error("must not be called")));
		const view = flagsViewSchema.parse(
			await (await call("/api/flags", { as: "gomez", now: on(10).toISOString() })).json(),
		);
		const flags = view.flags.filter((f) => f.rule === "canary-hit" && f.date === dayOf(10));
		expect(flags).toHaveLength(1);
		expect(flags[0]?.facts).toMatchObject({ count: 2, prefixes: ["FAK", "fak"] });
		expect(flags[0]?.reason).toContain("2 model calls");
	});

	test("an old hit stops being raised after 30 days", async () => {
		await ask(tainted(), 11, { CANARY_TOKENS: SECRET }, scripted(new Error("must not be called")));
		const raised = async (days: number) =>
			flagsViewSchema
				.parse(await (await call("/api/flags", { as: "gomez", now: on(11 + days).toISOString() })).json())
				.flags.some((f) => f.rule === "canary-hit" && f.date === dayOf(11));
		expect(await raised(0)).toBe(true);
		expect(await raised(29)).toBe(true);
		expect(await raised(30)).toBe(true);
		expect(await raised(31)).toBe(false);
	});

	test("a flag that is dismissed stays dismissed, like any other", async () => {
		await ask(tainted(), 12, { CANARY_TOKENS: SECRET }, scripted(new Error("must not be called")));
		const first = flagsViewSchema.parse(
			await (await call("/api/flags", { as: "gomez", now: on(12).toISOString() })).json(),
		);
		const flag = first.flags.find((f) => f.rule === "canary-hit" && f.date === dayOf(12));
		expect(flag).toBeDefined();
		const res = await call(`/api/flags/dismiss`, {
			as: "gomez",
			now: on(12).toISOString(),
			method: "POST",
			body: { flagId: flag?.id, requestId: "canary-dismiss-0001" },
		});
		expect(res.status).toBe(200);
		const after = flagsViewSchema.parse(
			await (await call("/api/flags", { as: "gomez", now: on(12).toISOString() })).json(),
		);
		expect(after.flags.some((f) => f.id === flag?.id)).toBe(false);
	});
});

describe("when the model would have been asked", () => {
	test("a request-looking question with a token: the model's pick is stopped too, nothing is spent, and the answer is 'unavailable'", async () => {
		const model = scripted(new Error("must not be called"));
		const answer = await ask(
			`Could you move some money toward the ${FAKE_ONE} thing for us?`,
			14,
			{ CANARY_TOKENS: SECRET },
			model,
		);
		expect(answer).toEqual({ kind: "unavailable", text: BOB_NO_NUMBERS_WORDS });
		expect(model.seen).toHaveLength(0);
		expect(netOn(await rows(), dayOf(14))).toMatchObject({ neurons: 0, modelCalls: 0 });
		expect((await audit()).filter((line) => line.at.startsWith(dayOf(14)))).toHaveLength(1);
	});

	test("a token in the FACTS (an envelope named with it) stops the last call: the earlier calls are booked, the answer is 'unavailable'", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('canary-env', 'Pot ${FAKE_TWO}', 'canaryenv', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 0, 0, 'gomez', '2026-12-01T00:00:00Z')`,
		);
		const model = scripted('{"tool":"envelopes"}');
		const answer = await ask("How is each envelope doing today?", 15, { CANARY_TOKENS: SECRET }, model);
		expect(answer).toEqual({ kind: "unavailable", text: BOB_NO_NUMBERS_WORDS });
		// The call that picked the tool never held the token; the one that would have worded the facts (which name it) was never made.
		expect(model.seen).toHaveLength(1);
		expect(everythingSeen(model).toLowerCase()).not.toContain("canary-token");
		expect(netOn(await rows(), dayOf(15)).neurons).toBeGreaterThan(0);
		expect((await audit()).filter((line) => line.at.startsWith(dayOf(15)))).toHaveLength(1);
	});

	test("the day is the household's, not UTC's: a catch at 10 PM New York time is that evening's flag", async () => {
		const lateEvening = new Date("2026-12-21T03:00:00Z"); // 22:00 on Dec 20 in New York
		await askBob(
			bindings({ CANARY_TOKENS: SECRET }),
			{ asker: gomez, question: tainted(), channel: "app" },
			lateEvening,
			{ model: scripted(new Error("must not be called")) },
		);
		const view = flagsViewSchema.parse(
			await (await call("/api/flags", { as: "gomez", now: "2026-12-21T15:00:00Z" })).json(),
		);
		expect(view.flags.find((f) => f.rule === "canary-hit")?.date).toBe("2026-12-20");
	});
});

describe("from Discord", () => {
	test("the catch says it came from Discord, and Bob answers the same 'unavailable'", async () => {
		const before = (await audit()).length;
		const model = scripted(new Error("must not be called"));
		const answer = await askBob(
			bindings({ CANARY_TOKENS: SECRET }),
			{
				asker: { id: "discord-household", name: "Household", role: "member" },
				question: tainted(),
				channel: "discord",
			},
			on(16),
			{ model },
		);
		expect(answer).toEqual({ kind: "unavailable", text: BOB_NO_NUMBERS_WORDS });
		expect(model.seen).toHaveLength(0);
		const line = (await audit()).slice(before).at(0);
		expect(JSON.parse(line?.after ?? "{}")).toEqual({ prefix: "fak", channel: "discord" });
	});
});

describe("an audit line that is not what the guard wrote", () => {
	test("is ignored: no flag, no error", async () => {
		for (const [at, after] of [
			["2026-12-24T15:00:00.000Z", '"just a string"'],
			["2026-12-24T15:00:00.000Z", '{"prefix":7}'],
			["2026-12-24T15:00:00.000Z", null],
		] as const) {
			await env.DB.prepare(
				"INSERT INTO audit_log (at, actor_kind, action, table_name, record_id, after) VALUES (?, 'system', ?, 'bob', 'canary', ?)",
			)
				.bind(at, CANARY_ACTION, after)
				.run();
		}
		const res = await call("/api/flags", { as: "gomez", now: "2026-12-24T16:00:00Z" });
		expect(res.status).toBe(200);
		const view = flagsViewSchema.parse(await res.json());
		expect(view.flags.some((f) => f.rule === "canary-hit" && f.date === "2026-12-24")).toBe(false);
	});
});

describe("recordCanaryHit", () => {
	test("keeps 3 characters at most, even when handed a whole token", async () => {
		const before = (await audit()).length;
		await recordCanaryHit(createDb(env.DB), on(13), "discord", FAKE_ONE);
		const line = (await audit()).slice(before).at(0);
		expect(JSON.parse(line?.after ?? "{}")).toEqual({ prefix: "fak", channel: "discord" });
	});
});

describe("Tidy up with Bob (the alias cleanup) is guarded too", () => {
	test("a token in an alias: the model is not called and the answer is the usual 'unavailable'", async () => {
		for (const [id, match, merchant] of [
			["alias-canary-1", "Canary Grocer", `Canary Grocer ${FAKE_ONE}`],
			["alias-canary-2", "Canary Grocery #2", "Canary Grocery"],
		] as const) {
			await sql(
				`INSERT INTO aliases (id, match, merchant, envelope_id, owner, card_payment, notes, created_at)
				 VALUES ('${id}', '${match}', '${merchant}', 'groceries', 'gomez', 0, '', '2026-12-01T00:00:00Z')`,
			);
		}
		const calls: unknown[] = [];
		const AI = {
			run: (_model: string, inputs: unknown) => {
				calls.push(inputs);
				return Promise.resolve({ choices: [{ message: { content: '{"groups":[]}' } }] });
			},
		};
		const res = await call("/api/aliases/cleanup-proposal", {
			as: "gomez",
			method: "POST",
			body: {},
			now: "2026-12-20T15:00:00Z",
			bindings: { AI, CANARY_TOKENS: SECRET },
		});
		expect(res.status).toBe(200);
		const answer = aliasCleanupResultSchema.parse(await res.json());
		expect(answer).toEqual({ kind: "unavailable", text: CLEANUP_UNAVAILABLE_WORDS });
		expect(calls).toHaveLength(0);
		// The place was given back: that day's model calls and neurons are zero.
		expect(netOn(await rows(), "2026-12-20")).toMatchObject({ neurons: 0, modelCalls: 0 });
	});
});
