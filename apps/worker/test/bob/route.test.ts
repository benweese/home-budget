import { bobChipsFor } from "@home-budget/core";
import { bobAnswerSchema } from "@home-budget/core/wire";
import { afterEach, describe, expect, test, vi } from "vitest";
import { call, json, refused, seedApi } from "../api/helpers.ts";
import { bookAsks, rows } from "./support.ts";

seedApi();

const LOGS = ["log", "info", "warn", "error", "debug", "trace", "dir", "table", "assert"] as const;

/** Workers AI's binding, scripted (no real model is ever called): picks the next-payday tool, then words a sentence of facts. */
function fakeAi() {
	const calls: unknown[] = [];
	return {
		calls,
		run: (_model: string, inputs: unknown) => {
			calls.push(inputs);
			const first = calls.length === 1;
			return Promise.resolve({
				choices: [
					{ message: { content: first ? '{"tool":"next_payday"}' : "Your next payday is coming up." } },
				],
				usage: { prompt_tokens: 400, completion_tokens: 30 },
			});
		},
	};
}

const ask = (as: "gomez" | "morticia" | "nobody", question: unknown, extra = {}) =>
	call("/api/bob", { as, method: "POST", body: { question }, ...extra });

describe("POST /api/bob", () => {
	test("a Member asks a suggested question: 200, an answer in the schema the page parses, no model", async () => {
		const AI = fakeAi();
		const { status, body } = await json("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "When is the next payday?" },
			bindings: { AI },
		});
		expect(status).toBe(200);
		expect(bobAnswerSchema.parse(body)).toMatchObject({ kind: "answer" });
		expect(AI.calls).toHaveLength(0);
	});

	test("a Member asks free text: the model answers (any signed-in role may ask) and one row is booked for her", async () => {
		const AI = fakeAi();
		const before = (await rows()).filter((r) => r.person_id === "morticia").length;
		const { status, body } = await json("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "Is any money arriving soon, Bob?" },
			bindings: { AI },
		});
		expect(status).toBe(200);
		expect(body).toEqual({ kind: "answer", text: "Your next payday is coming up." });
		expect(AI.calls).toHaveLength(2);
		// One question is two lines: the reserve, then what it really cost.
		const mine = (await rows()).filter((r) => r.person_id === "morticia");
		expect(mine).toHaveLength(before + 2);
		expect(mine.at(-1)).toMatchObject({ kind: "adjust", channel: "app", model_calls: 2 });
	});

	test("an Admin may ask too, and the asker is the session's person (the body names no one)", async () => {
		const { status, body } = await json("/api/bob", {
			as: "gomez",
			method: "POST",
			body: { question: "How much is in checking today?" },
		});
		expect(status).toBe(200);
		expect(bobAnswerSchema.parse(body).kind).toBe("answer");
		const extra = await ask("gomez", "When is the next payday?", {});
		expect(extra.status).toBe(200);
		const named = await call("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "When is the next payday?", asker: { id: "gomez", role: "admin" } },
		});
		expect((await refused(named)).status).toBe(400);
	});

	test("with no model bound, free text is a 200 'unavailable' and the suggested questions still work", async () => {
		const { status, body } = await json("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "Tell me something about money" },
		});
		expect(status).toBe(200);
		expect(bobAnswerSchema.parse(body).kind).toBe("unavailable");
	});

	test("a refusal, and Bob resting, are 200s too", async () => {
		const refusal = await json("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "What stocks should I buy?" },
		});
		expect(refusal.status).toBe(200);
		expect(bobAnswerSchema.parse(refusal.body).kind).toBe("refused");
		// The 4th of January: a day nothing else in this file asked on.
		await bookAsks("morticia", "2027-01-04", 1, 9_000, "2027-01-04T12:00:00.000Z");
		const resting = await json("/api/bob", {
			as: "morticia",
			method: "POST",
			now: "2027-01-04T15:00:00Z",
			body: { question: "Is any money arriving soon, Bob?" },
			bindings: { AI: fakeAi() },
		});
		expect(resting.status).toBe(200);
		// The allowance is Cloudflare's, so it starts over at 00:00 UTC (7:00 PM that evening in New York).
		const parsed = bobAnswerSchema.parse(resting.body);
		expect(parsed).toMatchObject({ kind: "resting", resetsAt: "2027-01-05T00:00:00.000Z" });
		expect(parsed.text).toContain("starts over at 7:00 PM today");
	});

	test.each([
		["no question", {}],
		["an empty question", { question: "" }],
		["a blank question", { question: "   " }],
		["a question of 501 characters", { question: "a".repeat(501) }],
		["a number", { question: 5 }],
		["an extra field", { question: "hi", channel: "discord" }],
	])("%s is a 400 in the one error shape", async (_name, body) => {
		const res = await call("/api/bob", { as: "morticia", method: "POST", body });
		expect(await refused(res)).toMatchObject({ status: 400, code: "invalid_request" });
	});

	test("a question of exactly 500 characters is taken", async () => {
		const res = await ask("morticia", `${"a".repeat(499)}?`);
		expect(res.status).toBe(200);
	});

	test("a body that isn't JSON is a 400", async () => {
		const res = await call("/api/bob", {
			as: "morticia",
			method: "POST",
			headers: { "Content-Type": "application/json" },
		});
		expect(res.status).toBe(400);
	});

	test("a huge body is a 413 before it is read", async () => {
		const res = await ask("morticia", "a".repeat(20_000));
		expect(await refused(res)).toMatchObject({ status: 413, code: "payload_too_large" });
	});

	test("nobody signed in is a 401, and the wrong method is a 405", async () => {
		expect((await ask("nobody", "When is the next payday?")).status).toBe(401);
		const get = await call("/api/bob", { as: "morticia" });
		expect(get.status).toBe(405);
	});

	test("the answer carries no private data beyond the asker's own view", async () => {
		const mine = await json("/api/bob", {
			as: "gomez",
			method: "POST",
			body: { question: "What is left in each envelope?" },
		});
		const hers = await json("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "What is left in each envelope?" },
		});
		expect(JSON.stringify(mine.body)).toMatch(/train/i);
		expect(JSON.stringify(hers.body)).not.toMatch(/train/i);
	});
});

describe("GET /api/bob/chips", () => {
	test("is the suggested questions for the asker's role, the same list core and the demo use", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const role = as === "gomez" ? "admin" : "member";
			const { status, body } = await json("/api/bob/chips", { as });
			expect(status).toBe(200);
			expect(body).toEqual({ chips: bobChipsFor(role).map((c) => ({ id: c.id, label: c.label })) });
		}
		const member = await json("/api/bob/chips", { as: "morticia" });
		const admin = await json("/api/bob/chips", { as: "gomez" });
		expect(JSON.stringify(admin.body).length).toBeGreaterThan(JSON.stringify(member.body).length);
	});

	test("needs a sign-in, refuses a stray query, and every chip it offers is answered by POST /api/bob with no model", async () => {
		expect((await call("/api/bob/chips")).status).toBe(401);
		expect((await call("/api/bob/chips?x=1", { as: "morticia" })).status).toBe(400);
		const AI = fakeAi();
		for (const as of ["gomez", "morticia"] as const) {
			const list = await json("/api/bob/chips", { as });
			const chips = (list.body as { chips: { label: string }[] }).chips;
			for (const chip of chips) {
				const answer = await json("/api/bob", {
					as,
					method: "POST",
					body: { question: chip.label },
					bindings: { AI },
				});
				expect(bobAnswerSchema.parse(answer.body).kind, chip.label).toBe("answer");
			}
		}
		expect(AI.calls).toHaveLength(0);
	});
});

describe("logs", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test("nothing is written to a log, whatever the question and the answer", async () => {
		const spies = LOGS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
		const AI = fakeAi();
		await call("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "SECRET-QUESTION-7731 is any money coming?" },
			bindings: { AI },
		});
		await ask("morticia", "What stocks should I buy? SECRET-QUESTION-7731");
		await ask("morticia", "x".repeat(600));
		const broken = {
			AI: {
				run: () => {
					throw new Error("SECRET-ERROR-4410");
				},
			},
		};
		await call("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "SECRET-QUESTION-7731 anything?" },
			bindings: broken,
		});
		for (const spy of spies) expect(spy.mock.calls).toEqual([]);
	});
});
