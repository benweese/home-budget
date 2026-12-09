// The checks behind `npm run bob:smoke` (bob-smoke.mjs): ONE tiny call to Workers AI's REST API with your own account id and
// token, then a print of the reply's SHAPE (key names and types, never the words), so you can check it against what
// `src/bob/ai.ts` expects. Nothing is deployed, stored or changed; the call costs a few neurons of the free allowance.

export const SMOKE_MODEL = "@cf/qwen/qwen3.8-27b";

/** The request: the same knobs Bob sends (`src/bob/ai.ts`), with a question that holds nothing personal. */
export const SMOKE_BODY = {
	messages: [
		{ role: "system", content: "Reply with the single word: ok" },
		{ role: "user", content: "ping" },
	],
	max_tokens: 300,
	reasoning_effort: "low",
	temperature: 0.2,
} as const;

const ACCOUNT_ID = /^[0-9a-f]{32}$/i;
/** Only a token COUNT is worth printing; every other value stays out of the output. */
const COUNT_KEY = /tokens/i;
const MAX_LINES = 80;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Every key path of a value with its type, one line each. Words are never printed; only a `*tokens*` number is. */
export function shapeOf(value: unknown, path = "$", lines: string[] = []): string[] {
	if (lines.length >= MAX_LINES) return lines;
	if (Array.isArray(value)) {
		lines.push(`${path}: array of ${String(value.length)}`);
		if (value.length > 0) shapeOf(value.at(0), `${path}[0]`, lines);
	} else if (isRecord(value)) {
		lines.push(`${path}: object`);
		for (const [key, inner] of Object.entries(value)) shapeOf(inner, `${path}.${key}`, lines);
	} else if (typeof value === "number") {
		lines.push(`${path}: number${COUNT_KEY.test(path) ? ` (${String(value)})` : ""}`);
	} else if (typeof value === "string") {
		lines.push(`${path}: string${value === "" ? " (empty)" : ""}`);
	} else {
		lines.push(`${path}: ${value === null ? "null" : typeof value}`);
	}
	return lines;
}

/** The reply (the API wraps it in `result`) read the way `src/bob/ai.ts` reads it: a plain-words verdict per thing it needs. */
export function checksOf(reply: unknown): string[] {
	const message =
		isRecord(reply) && Array.isArray(reply["choices"]) ? firstMessage(reply["choices"]) : undefined;
	const content = message?.["content"];
	const usage = isRecord(reply) ? reply["usage"] : undefined;
	const counts = isRecord(usage) ? Object.entries(usage) : [];
	const has = (...keys: string[]) =>
		keys.every((key) => counts.some(([name, value]) => name === key && typeof value === "number"));
	const reasoning = message === undefined ? [] : Object.keys(message).filter((k) => /reason|think/i.test(k));
	return [
		`choices[0].message.content: ${
			typeof content === "string"
				? content.trim() === ""
					? "an EMPTY string (Bob would treat this as a model failure)"
					: `a string${/<think>/i.test(content) ? ", with a <think> block (Bob strips it)" : ""}`
				: Array.isArray(content)
					? "a list of parts (Bob joins their text)"
					: content === null
						? "null (Bob would treat this as a model failure)"
						: "MISSING (Bob would treat this as a model failure)"
		}`,
		`reasoning fields on the message: ${reasoning.length === 0 ? "none" : reasoning.join(", ")} (Bob never uses them)`,
		`usage counts: ${
			has("prompt_tokens", "completion_tokens")
				? "prompt_tokens + completion_tokens (read)"
				: has("input_tokens", "output_tokens")
					? "input_tokens + output_tokens (read)"
					: "NONE Bob can read (every call would be booked at its worst case, 455 neurons)"
		}`,
	];
}

function firstMessage(choices: unknown[]): Record<string, unknown> | undefined {
	const choice = choices.at(0);
	const message = isRecord(choice) ? choice["message"] : undefined;
	return isRecord(message) ? message : undefined;
}

export interface SmokeResult {
	readonly exitCode: number;
	readonly messages: readonly string[];
}

/** Runs the one call. `fetchFn` is `fetch` (a test passes its own). */
export async function smoke(
	env: Readonly<Record<string, string | undefined>>,
	fetchFn: typeof fetch,
): Promise<SmokeResult> {
	const account = env["CLOUDFLARE_ACCOUNT_ID"];
	const token = env["CLOUDFLARE_API_TOKEN"];
	if (account === undefined || account === "" || token === undefined || token === "") {
		return {
			exitCode: 1,
			messages: [
				"CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must both be set in this shell (a token that can use Workers AI). Nothing was sent.",
			],
		};
	}
	if (!ACCOUNT_ID.test(account)) {
		return {
			exitCode: 1,
			messages: ["CLOUDFLARE_ACCOUNT_ID should be 32 letters and digits. Nothing was sent."],
		};
	}
	let response: Response;
	try {
		response = await fetchFn(
			`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${SMOKE_MODEL}`,
			{
				method: "POST",
				headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
				body: JSON.stringify(SMOKE_BODY),
				signal: AbortSignal.timeout(60_000),
			},
		);
	} catch {
		return {
			exitCode: 1,
			messages: ["Couldn't reach Cloudflare (no network, or the call took over a minute)."],
		};
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		return {
			exitCode: 1,
			messages: [`Cloudflare answered ${String(response.status)} with something that isn't JSON.`],
		};
	}
	if (!response.ok) {
		const errors = isRecord(body) && Array.isArray(body["errors"]) ? body["errors"] : [];
		const codes = errors.flatMap((e: unknown) =>
			isRecord(e) && typeof e["code"] === "number" ? [String(e["code"])] : [],
		);
		return {
			exitCode: 1,
			messages: [
				`Cloudflare answered ${String(response.status)}${codes.length === 0 ? "" : ` (error code ${codes.join(", ")})`}. Check the token's Workers AI permission and the account id.`,
			],
		};
	}
	const reply = isRecord(body) && "result" in body ? body["result"] : body;
	return {
		exitCode: 0,
		messages: [
			`Model ${SMOKE_MODEL}: the reply's shape (key names and types only, no words):`,
			...shapeOf(reply, "result").map((line) => `  ${line}`),
			"",
			"What Bob's reader (apps/worker/src/bob/ai.ts) makes of it:",
			...checksOf(reply).map((line) => `  ${line}`),
			"",
			"If a line above says NONE, MISSING or EMPTY, or the shape isn't what docs/bob.md lists, tell the team before turning Bob on.",
		],
	};
}
