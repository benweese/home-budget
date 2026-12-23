import {
	taxPrefillResultSchema,
	TAX_PREFILL_JUNK_WORDS,
	TAX_PREFILL_UNAVAILABLE_WORDS,
} from "@home-budget/core/wire";
import { describe, expect, test } from "vitest";
import { call, refused, seedApi, sql } from "../api/helpers.ts";
import { TAX_PREFILL_RESTING } from "../../src/bob/tax-prefill.ts";
import { bookAsks, rows } from "./support.ts";

seedApi();

/** Days apart, so each test's bookings are its own (the cap sums over one UTC day). */
const day = (n: number): string => `2026-12-${String(10 + n).padStart(2, "0")}T15:00:00Z`;

interface Seen {
	readonly messages: { role: string; content: string }[];
}

/** Workers AI's binding, scripted (no real model is ever called). */
function fakeAi(reply: (prompt: string) => string | Error) {
	const calls: Seen[] = [];
	return {
		calls,
		run: (_model: string, inputs: unknown) => {
			const seen = inputs as Seen;
			calls.push(seen);
			const text = reply(seen.messages.map((m) => m.content).join("\n"));
			if (text instanceof Error) return Promise.reject(text);
			return Promise.resolve({
				choices: [{ message: { content: text } }],
				usage: { prompt_tokens: 900, completion_tokens: 120, neurons: 33.2 },
			});
		},
	};
}

const refOf = (prompt: string, name: string): string => {
	for (const line of prompt.split("\n")) {
		if (!line.startsWith("{")) continue;
		const item = JSON.parse(line) as { ref: string; name: string };
		if (item.name === name) return item.ref;
	}
	throw new Error(`no place called ${name}`);
};

const prefill = (
	as: "gomez" | "morticia" | "nobody",
	n: number,
	body: unknown = { taxYear: 2025 },
	AI?: ReturnType<typeof fakeAi>,
) =>
	call("/api/taxes/prefill", {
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

async function seedLines(): Promise<void> {
	await sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
		 VALUES ('gift', 'Fester gift', 'gift', 'budget', 'custom', '2025-01-01', '2025-12-31', 15000, 1, 0, 'morticia', '2025-01-01T00:00:00Z')`,
	);
	const line = (id: string, date: string, note: string, cents: number, status = "posted", priv = "") =>
		sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at${priv === "" ? "" : ", private_by"})
			 VALUES ('${id}', '${date}', ${String(cents)}, '${status}', 'bank', ${status === "posted" ? "1" : "0"}, '${note}', 'gomez', NULL, '2025-06-01T12:00:00Z', '2025-06-01T12:00:00Z'${priv === "" ? "" : `, '${priv}'`})`,
		);
	await line("tp-1", "2025-02-03", "Sunny Day Care", -50_000);
	await line("tp-2", "2025-03-03", "SUNNY DAY CARE", -50_000);
	await line("tp-3", "2025-04-03", "Nest 529 Deposit", -12_500);
	await line("tp-4", "2025-05-03", "Grocery Barn", -9_999);
	await line("tp-5", "2025-05-04", "Planned Thing", -7_777, "planned");
	await line("tp-6", "2025-05-05", "Secret Surprise Shop", -4_321, "posted", "morticia");
	await line("tp-7", "2025-05-06", "Gift Wrap House", -3_210);
	await sql(
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('tp-7', 0, 'gift', 3210)`,
	);
	await line("tp-8", "2024-12-31", "Last Year Care", -1_111);
	await line("tp-9", "2025-06-06", "Refund Co", 2_222);
}

describe("POST /api/taxes/prefill: who and what", () => {
	test("a Member is a 403 before the body is read, nobody a 401, a wrong body a 400", async () => {
		const AI = fakeAi(() => '{"groups":[]}');
		expect(await refused(await prefill("morticia", 0, { taxYear: "x" }, AI))).toMatchObject({ status: 403 });
		expect((await prefill("nobody", 0, {}, AI)).status).toBe(401);
		expect(await refused(await prefill("gomez", 0, { taxYear: "x" }, AI))).toMatchObject({ status: 400 });
		expect(await refused(await prefill("gomez", 0, { taxYear: 2025, more: 1 }, AI))).toMatchObject({
			status: 400,
		});
		expect(AI.calls).toHaveLength(0);
	});

	test("no model bound: it says so; a year with no such form or no year: nothing, free", async () => {
		await seedLines();
		const before = (await rows()).length;
		expect(await result(await prefill("gomez", 1))).toEqual({
			kind: "unavailable",
			text: TAX_PREFILL_UNAVAILABLE_WORDS,
		});
		const AI = fakeAi(() => '{"groups":[]}');
		expect(await result(await prefill("gomez", 1, { taxYear: 2031 }, AI))).toMatchObject({
			kind: "proposal",
			proposals: [],
		});
		expect(AI.calls).toHaveLength(0);
		expect((await rows()).length).toBe(before);
	});
});

describe("a proposal", () => {
	test("shows the model only the names of this year's posted money out, never a private line, amount, date or id", async () => {
		const AI = fakeAi(() => '{"groups":[]}');
		const answer = await result(await prefill("gomez", 2, { taxYear: 2025 }, AI));
		expect(answer).toMatchObject({ kind: "proposal", proposals: [], dropped: 0, omitted: 0 });
		const prompt = AI.calls[0]?.messages.map((m) => m.content).join("\n") ?? "";
		const names = prompt
			.split("\n")
			.filter((l) => l.startsWith("{"))
			.map((l) => (JSON.parse(l) as { name: string }).name);
		for (const shown of ["Sunny Day Care", "Nest 529 Deposit", "Grocery Barn"])
			expect(names).toContain(shown);
		for (const hidden of [
			"Secret Surprise",
			"Gift Wrap",
			"Planned Thing",
			"Last Year Care",
			"Refund Co",
			"SUNNY DAY CARE",
		]) {
			expect(prompt, hidden).not.toContain(hidden);
		}
		for (const leak of ["500.00", "50000", "-50", "2025-", "tp-", "gomez", "morticia", "gift"]) {
			expect(prompt, leak).not.toContain(leak);
		}
	});

	test("the sum is core's, over every line of the named places, and only forms the year holds are offered", async () => {
		const AI = fakeAi((prompt) =>
			JSON.stringify({
				groups: [
					{ form: "childcare", names: [refOf(prompt, "Sunny Day Care")] },
					{ form: "nest-529", names: [refOf(prompt, "Nest 529 Deposit"), "n999"] },
					{ form: "w2", names: [refOf(prompt, "Grocery Barn")] },
				],
			}),
		);
		const answer = await result(await prefill("gomez", 3, { taxYear: 2025 }, AI));
		if (answer.kind !== "proposal") throw new Error("expected a proposal");
		expect(answer.proposals.map((p) => [p.formKind, p.fieldKey, p.totalCents])).toEqual([
			["childcare", "amountPaidCents", 100_000],
			["nest-529", "amountCents", 12_500],
		]);
		expect(answer.dropped).toBe(1);
		expect(AI.calls[0]?.messages.at(0)?.content).not.toContain('"w2"');
	});

	test("it writes nothing but a content-free audit line, and books the model's cost against the daily allowance", async () => {
		const before = await rows();
		const AI = fakeAi((prompt) =>
			JSON.stringify({ groups: [{ form: "childcare", names: [refOf(prompt, "Sunny Day Care")] }] }),
		);
		await result(await prefill("gomez", 4, { taxYear: 2025 }, AI));
		expect((await rows()).length).toBeGreaterThan(before.length);
		const audit = await sql(
			`SELECT after FROM audit_log WHERE action = 'ai-proposal' AND table_name = 'tax_items' ORDER BY id DESC LIMIT 1`,
		);
		const text = JSON.stringify(audit);
		expect(text).toContain("proposed");
		for (const leak of ["Sunny", "100000", "50000"]) expect(text).not.toContain(leak);
		const items = await sql(`SELECT values_json FROM tax_items WHERE id = 'tax-item-209'`);
		expect(JSON.stringify(items)).not.toContain("100000");
	});

	test("an answer it cannot read, and a model that fails, are plain words and change nothing", async () => {
		expect(
			await result(
				await prefill(
					"gomez",
					5,
					{ taxYear: 2025 },
					fakeAi(() => "sure thing!"),
				),
			),
		).toEqual({
			kind: "junk",
			text: TAX_PREFILL_JUNK_WORDS,
		});
		expect(
			await result(
				await prefill(
					"gomez",
					6,
					{ taxYear: 2025 },
					fakeAi(() => new Error("boom")),
				),
			),
		).toEqual({
			kind: "unavailable",
			text: TAX_PREFILL_UNAVAILABLE_WORDS,
		});
	});

	test("one person's daily limit rests them in words that fit this button, and no model is called", async () => {
		await bookAsks("gomez", "2026-12-17", 30, 1, "2026-12-17T09:00:00.000Z");
		const AI = fakeAi(() => '{"groups":[]}');
		const answer = await result(await prefill("gomez", 7, { taxYear: 2025 }, AI));
		expect(answer.kind === "resting" && answer.text).toBe(TAX_PREFILL_RESTING.asker);
		expect(AI.calls).toHaveLength(0);
	});
});
