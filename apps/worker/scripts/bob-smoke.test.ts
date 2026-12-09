import { describe, expect, test } from "vitest";
import { checksOf, shapeOf, smoke, SMOKE_BODY, SMOKE_MODEL } from "./bob-smoke-lib.ts";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "tok-SECRET-VALUE";
const env = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: TOKEN };

const replying = (status: number, body: unknown) => {
	const calls: { url: string; init: RequestInit | undefined }[] = [];
	const fetchFn: typeof fetch = (url, init) => {
		calls.push({ url: url instanceof Request ? url.url : url instanceof URL ? url.href : url, init });
		return Promise.resolve(new Response(JSON.stringify(body), { status }));
	};
	return { fetchFn, calls };
};

describe("shapeOf", () => {
	test("lists key paths and types and never a word", () => {
		const lines = shapeOf({
			choices: [{ message: { content: "the secret words", reasoning_content: null } }],
			usage: { prompt_tokens: 12, completion_tokens: 7 },
			id: "abc-123",
			flag: true,
		});
		expect(lines).toEqual([
			"$: object",
			"$.choices: array of 1",
			"$.choices[0]: object",
			"$.choices[0].message: object",
			"$.choices[0].message.content: string",
			"$.choices[0].message.reasoning_content: null",
			"$.usage: object",
			"$.usage.prompt_tokens: number (12)",
			"$.usage.completion_tokens: number (7)",
			"$.id: string",
			"$.flag: boolean",
		]);
		expect(lines.join("\n")).not.toMatch(/secret|abc-123/);
	});

	test("says so when a string is empty, and prints no other number", () => {
		expect(shapeOf({ content: "", created: 1_700_000_000 })).toEqual([
			"$: object",
			"$.content: string (empty)",
			"$.created: number",
		]);
	});

	test("handles an empty array, a bare value and a deep reply without running away", () => {
		expect(shapeOf([])).toEqual(["$: array of 0"]);
		expect(shapeOf("x")).toEqual(["$: string"]);
		const wide = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`k${String(i)}`, i]));
		expect(shapeOf(wide).length).toBeLessThanOrEqual(80);
	});
});

describe("checksOf", () => {
	const good = {
		choices: [{ message: { content: "ok" } }],
		usage: { prompt_tokens: 1, completion_tokens: 1 },
	};

	test("is happy with the shape Bob expects", () => {
		expect(checksOf(good)).toEqual([
			"choices[0].message.content: a string",
			"reasoning fields on the message: none (Bob never uses them)",
			"usage counts: prompt_tokens + completion_tokens (read)",
		]);
	});

	test("says what is wrong, in words", () => {
		const text = (reply: unknown) => checksOf(reply).join("\n");
		expect(text({ choices: [{ message: { content: null, reasoning_content: "x" } }] })).toMatch(
			/null \(Bob would treat this as a model failure\)[\s\S]*reasoning_content[\s\S]*NONE/,
		);
		expect(text({ choices: [{ message: {} }] })).toContain("MISSING");
		expect(text({ choices: [{ message: { content: "  " } }] })).toContain("EMPTY");
		expect(text({ choices: [{ message: { content: "<think>x</think>ok" } }] })).toContain("<think>");
		expect(text({ choices: [{ message: { content: [{ text: "a" }] } }] })).toContain("list of parts");
		expect(text({ ...good, usage: { input_tokens: 1, output_tokens: 2 } })).toContain(
			"input_tokens + output_tokens",
		);
		expect(text({ ...good, usage: { prompt_tokens: 1 } })).toContain("NONE");
		expect(text(undefined)).toContain("MISSING");
	});
});

describe("smoke", () => {
	test("posts one call to the account's Workers AI endpoint with the token, the one model and Bob's knobs", async () => {
		const { fetchFn, calls } = replying(200, {
			result: {
				choices: [{ message: { content: "ok" } }],
				usage: { prompt_tokens: 3, completion_tokens: 1 },
			},
			success: true,
		});
		const result = await smoke(env, fetchFn);
		expect(result.exitCode).toBe(0);
		expect(calls).toHaveLength(1);
		expect(calls.at(0)?.url).toBe(
			`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/run/@cf/qwen/qwen3.8-27b`,
		);
		expect(SMOKE_MODEL).toBe("@cf/qwen/qwen3.8-27b");
		const init = calls.at(0)?.init;
		expect(init?.method).toBe("POST");
		expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
		expect(JSON.parse(typeof init?.body === "string" ? init.body : "null")).toEqual(SMOKE_BODY);
		expect(SMOKE_BODY).toMatchObject({ reasoning_effort: "low" });
	});

	test("prints the shape of `result` and the verdicts, and never the words, the token or the account id", async () => {
		const { fetchFn } = replying(200, {
			result: {
				choices: [{ message: { content: "WORDS-FROM-THE-MODEL" } }],
				usage: { prompt_tokens: 3, completion_tokens: 1 },
			},
			success: true,
			errors: [],
		});
		const out = (await smoke(env, fetchFn)).messages.join("\n");
		expect(out).toContain("result.choices[0].message.content: string");
		expect(out).toContain("result.usage.prompt_tokens: number (3)");
		expect(out).toContain("prompt_tokens + completion_tokens (read)");
		expect(out).not.toContain("WORDS-FROM-THE-MODEL");
		expect(out).not.toContain(TOKEN);
		expect(out).not.toContain(ACCOUNT);
	});

	test.each([
		["no account id", { CLOUDFLARE_API_TOKEN: TOKEN }],
		["no token", { CLOUDFLARE_ACCOUNT_ID: ACCOUNT }],
		["a blank token", { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: "" }],
		[
			"an account id that is not 32 letters and digits",
			{ CLOUDFLARE_ACCOUNT_ID: "../x", CLOUDFLARE_API_TOKEN: TOKEN },
		],
	])("with %s it sends nothing", async (_name, vars) => {
		const { fetchFn, calls } = replying(200, {});
		const result = await smoke(vars, fetchFn);
		expect(result.exitCode).toBe(1);
		expect(calls).toHaveLength(0);
		expect(result.messages.join("\n")).toContain("Nothing was sent");
		expect(result.messages.join("\n")).not.toContain(TOKEN);
	});

	test("an error answer prints the status and the error codes only", async () => {
		const { fetchFn } = replying(403, {
			success: false,
			errors: [{ code: 10000, message: "Authentication error for tok-SECRET-VALUE" }],
		});
		const result = await smoke(env, fetchFn);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join("\n")).toContain("403 (error code 10000)");
		expect(result.messages.join("\n")).not.toContain("SECRET");
	});

	test("a network failure and a reply that isn't JSON are plain messages, not crashes", async () => {
		const down = await smoke(env, () => Promise.reject(new Error(`boom ${TOKEN}`)));
		expect(down.exitCode).toBe(1);
		expect(down.messages.join("\n")).not.toContain("SECRET");
		const html = await smoke(env, () => Promise.resolve(new Response("<html>", { status: 502 })));
		expect(html.exitCode).toBe(1);
		expect(html.messages.join("\n")).toContain("502");
	});
});
