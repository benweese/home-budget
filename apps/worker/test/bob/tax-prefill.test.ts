import { env } from "cloudflare:workers";
import {
	PREFILL_JUNK_WORDS,
	PREFILL_UNAVAILABLE_WORDS,
	taxPrefillResultSchema,
} from "@home-budget/core/wire";
import { describe, expect, test } from "vitest";
import { PREFILL_RESERVE_NEURONS } from "../../src/bob/neurons.ts";
import { call, refused, seedApi, sql } from "../api/helpers.ts";
import { rows } from "./support.ts";

seedApi();

const day = (n: number): string => `2026-12-${String(10 + n).padStart(2, "0")}T15:00:00Z`;

interface Seen {
	readonly messages: { role: string; content: string }[];
	readonly max_tokens: number;
}

function fakeAi(reply: (prompt: string) => string | Error, usage: object = { prompt_tokens: 800, completion_tokens: 90, neurons: 21.4 }) {
	const calls: Seen[] = [];
	return {
		calls,
		run: (_model: string, inputs: unknown) => {
			const seen = inputs as Seen;
			calls.push(seen);
			const text = reply(seen.messages.map((m) => m.content).join("\n"));
			if (text instanceof Error) return Promise.reject(text);
			return Promise.resolve({ choices: [{ message: { content: text } }], usage });
		},
	};
}

function refOf(prompt: string, name: string): string {
	for (const line of prompt.split("\n")) {
		if (!line.startsWith("{")) continue;
		const item = JSON.parse(line) as { ref: string; name: string };
		if (item.name === name) return item.ref;
	}
	throw new Error(`no place called ${name}`);
}

const propose = (as: "gomez" | "morticia" | "nobody", n: number, body: unknown = { taxYear: 2026 }, AI?: ReturnType<typeof fakeAi>) =>
	call("/api/taxes/prefill-proposal", {
		as,
		method: "POST",
		body,
		now: day(n),
		...(AI === undefined ? {} : { bindings: { AI } }),
	});

const result = async (res: Response) => {
	expect(res.status).toBe(200);
	return taxPrefillResultSchema.parse(await res.json());
};

let looked = 0;
let itemsBefore = 0;

async function seedYear(): Promise<void> {
	await sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
		 VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
	);
	const line = (id: string, date: string, cents: number, merchant: string, status = "posted", extra = "") =>
		sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, merchant, owner, created_at, updated_at${extra === "" ? "" : ", private_by"})
			 VALUES ('${id}', '${date}', ${cents}, '${status}', 'bank', ${status === "posted" ? 1 : 0}, 'private note words', '${merchant}', 'gomez', '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z'${extra === "" ? "" : `, '${extra}'`})`,
		);
	await line("tp-1", "2026-01-09", -30000, "Example Daycare");
	await line("tp-2", "2026-02-09", -30000, "Example Daycare");
	await line("tp-3", "2026-03-09", -12550, "County Treasurer");
	await line("tp-4", "2026-04-09", -5000, "Sample Savings Plan");
	await line("tp-5", "2025-12-30", -9900, "Last Year Daycare");
	await line("tp-6", "2026-05-09", -7700, "Planned Place", "planned");
	await line("tp-7", "2026-05-09", -6600, "Secret Gift Shop", "posted", "morticia");
	await line("tp-8", "2026-05-09", -5500, "Wrapping Paper Bazaar");
	await sql(`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('tp-8', 0, 'surprise', 5500)`);
}

describe("POST /api/taxes/prefill-proposal: who and what", () => {
	test("a Member is a 403 before the body is read, nobody is a 401, a wrong body is a 400", async () => {
		const AI = fakeAi(() => '{"matches":[]}');
		expect(await refused(await propose("morticia", 0, { taxYear: "x" }, AI))).toMatchObject({ status: 403 });
		expect((await propose("nobody", 0, undefined, AI)).status).toBe(401);
		expect(await refused(await propose("gomez", 0, { taxYear: "x" }, AI))).toMatchObject({ status: 400 });
		expect(await refused(await propose("gomez", 0, { taxYear: 1800 }, AI))).toMatchObject({ status: 400 });
		expect(await refused(await propose("gomez", 0, { taxYear: 2026, extra: 1 }, AI))).toMatchObject({ status: 400 });
		expect(AI.calls).toHaveLength(0);
	});

	test("with no model bound it says so, and costs and writes nothing", async () => {
		const before = (await rows()).length;
		expect(await result(await propose("gomez", 1))).toEqual({ kind: "unavailable", text: PREFILL_UNAVAILABLE_WORDS });
		expect((await rows()).length).toBe(before);
	});

	test("a year with nothing to pick from makes no call and costs nothing", async () => {
		const AI = fakeAi(() => '{"matches":[]}');
		const before = (await rows()).length;
		expect(await result(await propose("gomez", 2, { taxYear: 2030 }, AI))).toEqual({
			kind: "proposal",
			proposals: [],
			dropped: 0,
			looked: 0,
			omitted: 0,
		});
		expect(AI.calls).toHaveLength(0);
		expect((await rows()).length).toBe(before);
	});
});

describe("a run", () => {
	test("sends only this year's posted, public merchant names and counts: no amount, note, person, date or private line", async () => {
		await seedYear();
		const AI = fakeAi(() => '{"matches":[]}');
		const answer = await result(await propose("gomez", 3, { taxYear: 2026 }, AI));
		expect(answer).toMatchObject({ kind: "proposal", proposals: [], dropped: 0, omitted: 0 });
		expect(AI.calls).toHaveLength(1);
		expect(AI.calls[0]?.max_tokens).toBe(2_000);
		const user = AI.calls[0]?.messages.at(1)?.content ?? "";
		const names = user
			.split("\n")
			.filter((l) => l.startsWith("{"))
			.map((l) => (JSON.parse(l) as { name: string }).name);
		looked = names.length;
		expect(names).toContain("Example Daycare");
		expect(names).toContain("County Treasurer");
		expect(names).toContain("Sample Savings Plan");
		for (const left of ["Last Year Daycare", "Planned Place", "Secret Gift Shop", "Wrapping Paper Bazaar"]) {
			expect(names, left).not.toContain(left);
		}
		const all = AI.calls[0]?.messages.map((m) => m.content).join("\n") ?? "";
		for (const secret of ["private note words", "30000", "300.00", "125.50", "Gomez", "Morticia", "tp-1", "2026-01"]) {
			expect(all, secret).not.toContain(secret);
		}
	});

	test("a good answer becomes proposals with the household's own sums, and books a reserve and an adjusting line", async () => {
		itemsBefore =
			(await env.DB.prepare("SELECT COUNT(*) AS n FROM tax_items").first<{ n: number }>())?.n ?? -1;
		const AI = fakeAi((p) =>
			JSON.stringify({
				matches: [
					{ kind: "childcare", refs: [refOf(p, "Example Daycare")] },
					{ kind: "ne-vehicle-tax", refs: [refOf(p, "County Treasurer")], amount: 1 },
					{ kind: "nest-529", refs: [refOf(p, "Sample Savings Plan")] },
				],
			}),
		);
		const answer = await result(await propose("gomez", 4, { taxYear: 2026 }, AI));
		expect(answer).toMatchObject({ kind: "proposal", dropped: 1 });
		if (answer.kind !== "proposal") return;
		expect(answer.proposals.map((p) => [p.kind, p.totalCents, p.texts])).toEqual([
			["childcare", 60000, { providerName: "Example Daycare", amountPaidCents: "600.00" }],
			["nest-529", 5000, { amountCents: "50.00" }],
		]);
		const mine = (await rows()).filter((r) => r.person_id === "gomez" && r.asked_on === "2026-12-14");
		expect(mine.map((r) => [r.kind, r.channel, r.neurons, r.model_calls])).toEqual([
			["ask", "app", PREFILL_RESERVE_NEURONS, 0],
			["adjust", "app", 22 - PREFILL_RESERVE_NEURONS, 1],
		]);
	});

	test("one audit line of counts, never a name or an amount, and nothing else is written", async () => {
		const lines = (
			await env.DB.prepare(
				"SELECT actor_id, table_name, record_id, after FROM audit_log WHERE action = 'ai-proposal' AND record_id = 'prefill' ORDER BY id",
			).all()
		).results;
		const last = lines.at(-1);
		expect(last).toMatchObject({ actor_id: "gomez", table_name: "tax_items", record_id: "prefill" });
		expect(JSON.parse(String(last?.["after"]))).toEqual({
			outcome: "proposed",
			looked,
			proposals: 2,
			dropped: 1,
			omitted: 0,
			neurons: 22,
		});
		expect(JSON.stringify(lines)).not.toMatch(/Daycare|Treasurer|Savings|600|12550/);
		const items = await env.DB.prepare("SELECT COUNT(*) AS n FROM tax_items").first<{ n: number }>();
		expect(items?.n).toBe(itemsBefore);
	});
});

describe("when the answer is not usable", () => {
	test.each([
		["prose around the JSON", () => 'Sure! {"matches":[]} Done.'],
		["not JSON", () => "I found a daycare."],
		["the wrong shape", () => '{"proposals":[]}'],
	])("%s is junk, and the cost is still booked", async (_label, reply) => {
		const before = (await rows()).length;
		expect(await result(await propose("gomez", 5, { taxYear: 2026 }, fakeAi(reply)))).toEqual({
			kind: "junk",
			text: PREFILL_JUNK_WORDS,
		});
		expect((await rows()).length).toBe(before + 2);
	});

	test("a model that fails is unavailable, and its worst case stays booked", async () => {
		expect(await result(await propose("gomez", 6, { taxYear: 2026 }, fakeAi(() => new Error("boom"))))).toEqual({
			kind: "unavailable",
			text: PREFILL_UNAVAILABLE_WORDS,
		});
		const mine = (await rows()).filter((r) => r.asked_on === "2026-12-16");
		expect(mine.reduce((sum, r) => sum + r.neurons, 0)).toBe(PREFILL_RESERVE_NEURONS);
	});

	test("an answer that makes up refs proposes nothing", async () => {
		const AI = fakeAi(() => JSON.stringify({ matches: [{ kind: "childcare", refs: ["m99", "tp-1"] }] }));
		expect(await result(await propose("gomez", 7, { taxYear: 2026 }, AI))).toMatchObject({
			kind: "proposal",
			proposals: [],
			dropped: 1,
		});
	});

	test("with the daily allowance spent, it rests and calls no model", async () => {
		const AI = fakeAi(() => '{"matches":[]}');
		const answer = await result(
			await call("/api/taxes/prefill-proposal", {
				as: "gomez",
				method: "POST",
				body: { taxYear: 2026 },
				now: day(8),
				bindings: { AI, BOB_DAILY_NEURON_CAP: "0" },
			}),
		);
		expect(answer.kind).toBe("resting");
		expect(AI.calls).toHaveLength(0);
	});
});
