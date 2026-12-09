/**
 * Posts the real answer into the message Discord is showing as "thinking…": one PATCH to the interaction's own webhook,
 * which needs only the interaction token (good for 15 minutes), no bot token. Never throws, never logs, gives up after 5 s
 * and is not retried; a failure leaves Discord's "didn't respond" note, which is all anyone sees.
 */

import type { Fetch } from "../simplefin/client.ts";
import { fitToDiscord } from "./ask-bob.ts";
import { SNOWFLAKE } from "./definitions.ts";

export const FOLLOW_UP_TIMEOUT_MS = 5000;

/** An interaction token: letters, digits, `_` and `-` (about 200 of them). Checked because it goes into a web address. */
const TOKEN = /^[A-Za-z0-9_-]{20,500}$/;

export const isSnowflake = (value: string | undefined): value is string =>
	value !== undefined && SNOWFLAKE.test(value);

export async function postFollowUp(
	appId: string,
	interactionToken: string,
	text: string,
	send: Fetch = (input, init) => fetch(input, init),
): Promise<boolean> {
	if (!SNOWFLAKE.test(appId) || !TOKEN.test(interactionToken)) return false;
	try {
		const res = await send(
			`https://discord.com/api/v10/webhooks/${appId}/${interactionToken}/messages/@original`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ content: fitToDiscord(text), allowed_mentions: { parse: [] } }),
				redirect: "error",
				signal: AbortSignal.timeout(FOLLOW_UP_TIMEOUT_MS),
			},
		);
		await res.body?.cancel();
		return res.ok;
	} catch {
		return false;
	}
}
