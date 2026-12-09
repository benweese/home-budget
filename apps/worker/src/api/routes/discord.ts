/**
 * `POST /api/discord/interactions`: where Discord sends the bot's slash commands (ADR 0026). It is a public route:
 * Discord can't carry a Cloudflare Access login, so the Access policy has a Bypass for exactly this path and what protects
 * it is in here, in this order:
 * 1. No `DISCORD_PUBLIC_KEY` secret set: a plain 404, the same as an unknown address (the bot is off).
 * 2. The body is read whole (at most 64 KB) as the exact bytes Discord sent.
 * 3. The Ed25519 signature over timestamp + body must verify against the public key, and the timestamp must be within five
 *    minutes: otherwise 401 with no detail. Nothing is parsed before this passes.
 * 4. Then the body is parsed and `interactions.ts` checks the server (the guild) before it does anything.
 */

import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { respondToInteraction, interactionSchema } from "../../discord/interactions.ts";
import { verifyDiscordSignature } from "../../discord/verify.ts";
import { realNow } from "../clock.ts";
import type { AppEnv } from "../env.ts";
import { ApiError, errorBody } from "../errors.ts";

/** A slash command's interaction is a few KB; anything past 64 KB is refused before it is read. */
const BODY_LIMIT_BYTES = 64 * 1024;

const botIsOff = createMiddleware<AppEnv>(async (c, next) => {
	if (c.env.DISCORD_PUBLIC_KEY === undefined || c.env.DISCORD_PUBLIC_KEY.trim() === "") {
		throw new ApiError(404, "not_found", "There is nothing at that address.");
	}
	await next();
});

const limit = bodyLimit({
	maxSize: BODY_LIMIT_BYTES,
	onError: (c) => c.json(errorBody("payload_too_large", "That request is too large."), 413),
});

export const discordRoutes = new Hono<AppEnv>().post("/discord/interactions", botIsOff, limit, async (c) => {
	const body = new Uint8Array(await c.req.arrayBuffer());
	const now = realNow();
	const signed = await verifyDiscordSignature({
		publicKey: c.env.DISCORD_PUBLIC_KEY,
		signature: c.req.header("X-Signature-Ed25519"),
		timestamp: c.req.header("X-Signature-Timestamp"),
		body,
		now,
	});
	if (!signed) throw new ApiError(401, "unauthorized", "Not allowed.");

	let raw: unknown;
	try {
		raw = JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new ApiError(400, "invalid_request", "The request couldn't be read.");
	}
	const parsed = interactionSchema.safeParse(raw);
	if (!parsed.success) throw new ApiError(400, "invalid_request", "The request couldn't be read.");

	return c.json(
		respondToInteraction(c.env, parsed.data, now, (work) => {
			c.executionCtx.waitUntil(work);
		}),
	);
});
