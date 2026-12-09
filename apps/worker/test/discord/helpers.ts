import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { z } from "zod";
import app from "../../src/index.ts";
import type { Bindings } from "../../src/api/env.ts";
import { localBindings } from "../api/helpers.ts";
import type { TestKeys } from "./keys.ts";
import { stampNow } from "./keys.ts";

// Made-up ids, built from parts: nothing here is a real Discord id or token.
export const APP_ID = "2".repeat(18);
export const GUILD_ID = "3".repeat(18);
export const OTHER_GUILD_ID = "4".repeat(18);
export const INTERACTION_TOKEN = `tok_${"x".repeat(60)}`;

export const PATH = "/api/discord/interactions";

/** What a slash command looks like on the wire (only the parts the bot reads, plus the id fields it must ignore). */
export function command(name: string, options?: Record<string, string>, guild: string | null = GUILD_ID) {
	return {
		type: 2,
		id: "5".repeat(18),
		application_id: APP_ID,
		token: INTERACTION_TOKEN,
		...(guild === null ? {} : { guild_id: guild }),
		data: {
			id: "6".repeat(18),
			name,
			type: 1,
			...(options === undefined
				? {}
				: { options: Object.entries(options).map(([key, value]) => ({ name: key, type: 3, value })) }),
		},
	};
}

export function botBindings(keys: TestKeys, over: Partial<Bindings> = {}): Partial<Bindings> {
	return {
		DISCORD_PUBLIC_KEY: keys.publicKeyHex,
		DISCORD_APP_ID: APP_ID,
		DISCORD_GUILD_ID: GUILD_ID,
		...over,
	};
}

export interface Sent {
	readonly res: Response;
	/** Waits for everything kept alive with `waitUntil` (a slow answer's follow-up). */
	readonly settle: () => Promise<unknown>;
}

export interface SendOptions {
	readonly keys?: TestKeys;
	readonly bindings?: Partial<Bindings>;
	/** The raw body to send; default: `payload` as JSON. */
	readonly raw?: string;
	readonly timestamp?: string;
	/** Header values; `null` leaves the header out. Default: a true signature. */
	readonly signature?: string | null;
	readonly headers?: Record<string, string>;
}

/** Posts to the interaction route the way Discord does: signed over timestamp + raw body, no login, no X-Now. */
export async function send(keys: TestKeys, payload: unknown, options: SendOptions = {}): Promise<Sent> {
	const raw = options.raw ?? JSON.stringify(payload);
	const timestamp = options.timestamp ?? stampNow();
	const signature =
		options.signature === undefined ? await (options.keys ?? keys).sign(timestamp, raw) : options.signature;
	const headers: Record<string, string> = { "Content-Type": "application/json", ...options.headers };
	if (signature !== null) headers["X-Signature-Ed25519"] = signature;
	headers["X-Signature-Timestamp"] = timestamp;
	const ctx = createExecutionContext();
	const res = await app.request(
		PATH,
		{ method: "POST", headers, body: raw },
		{ ...localBindings(), ...botBindings(keys), ...options.bindings },
		ctx,
	);
	return { res, settle: () => waitOnExecutionContext(ctx) };
}

const SentInit = z.object({ body: z.string() });

/** The JSON body of the nth call a `fetch` spy saw (the call's second argument is the request's init). */
export function sentBody(spy: { mock: { calls: readonly (readonly unknown[])[] } }, n = 0): unknown {
	return JSON.parse(SentInit.parse(spy.mock.calls.at(n)?.at(1)).body);
}
