/**
 * `POST /api/discord/interactions`: where Discord sends the bot's slash commands (ADR 0026). It is a public route:
 * Discord can't carry a Cloudflare Access login, so the Access policy has a Bypass for exactly this path and what protects
 * it is in here, in this order:
 * 1. No `DISCORD_PUBLIC_KEY` secret set: a plain 404, the same as an unknown address (the bot is off).
 * 2. A cheap look at the headers, before the body is touched: no `X-Signature-Ed25519` of 128 hex characters, or no
 *    `X-Signature-Timestamp`: 401 with no detail.
 * 3. The body is read whole (at most 64 KB) as the exact bytes Discord sent.
 * 4. The Ed25519 signature over timestamp + body must verify against the public key, and the timestamp must be within five
 *    minutes: otherwise 401 with no detail. Nothing is parsed before this passes.
 * 5. Then the body is parsed and `interactions.ts` checks the server (the guild) before it does anything.
 *
 * The secret is trimmed where it is read (a pasted trailing newline must not switch the bot off).
 */

import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { defineMiddleware } from "hono/handler";
import { respondToInteraction, interactionSchema } from "../../discord/interactions.ts";
import { verifyDiscordSignature } from "../../discord/verify.ts";
import { realNow } from "../clock.ts";
import type { AppEnv, Bindings } from "../env.ts";
import { ApiError, errorBody } from "../errors.ts";

/** A slash command's interaction is a few KB; anything past 64 KB is refused before it is read. */
const BODY_LIMIT_BYTES = 64 * 1024;

/** The `DISCORD_PUBLIC_KEY` secret without any pasted spaces or new lines; "" when it isn't set. */
const publicKeyOf = (env: Bindings): string => env.DISCORD_PUBLIC_KEY?.trim() ?? "";

const botIsOff = defineMiddleware<AppEnv>(async (c, next) => {
	if (publicKeyOf(c.env) === "") throw new ApiError(404, "not_found", "There is nothing at that address.");
	await next();
});

const SIGNATURE_HEADER = /^[0-9a-fA-F]{128}$/;

/** Turns away a request that can't possibly be signed before its body is read. The real check is `verifyDiscordSignature`. */
const looksSigned = defineMiddleware<AppEnv>(async (c, next) => {
	const signature = c.req.header("X-Signature-Ed25519") ?? "";
	const timestamp = c.req.header("X-Signature-Timestamp") ?? "";
	if (!SIGNATURE_HEADER.test(signature) || timestamp === "")
		throw new ApiError(401, "unauthorized", "Not allowed.");
	await next();
});

const limit = bodyLimit({
	maxSize: BODY_LIMIT_BYTES,
	onError: (c) => c.json(errorBody("payload_too_large", "That request is too large."), 413),
});

/** Discord's slash commands and buttons. Public: the signature check is what protects it (see the file header). */
export const discordRoutes = new Hono<AppEnv>().post(
	"/discord/interactions",
	botIsOff,
	looksSigned,
	limit,
	async (c) => {
		const body = new Uint8Array(await c.req.arrayBuffer());
		const now = realNow();
		const signed = await verifyDiscordSignature({
			publicKey: publicKeyOf(c.env),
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
			await respondToInteraction(c.env, parsed.data, now, (work) => {
				c.executionCtx.waitUntil(work);
			}),
		);
	},
);
