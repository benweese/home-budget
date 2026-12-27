/**
 * Posts the real answer into the message Discord is showing as "thinking…": one PATCH to the interaction's own webhook,
 * which needs only the interaction token (good for 15 minutes), no bot token. Never throws, never logs.
 *
 * One 5 s limit covers everything. A 429 or a 5xx is tried once more after a short pause, but only while that limit has
 * time left and only if Discord's `Retry-After` (seconds) is at most one second (a longer wait isn't worth holding the
 * Worker for). Anything else, including a network failure, is not retried. A failure leaves Discord's "didn't respond" note.
 */

import type { Fetch } from "../simplefin/client.ts";
import { fitToDiscord } from "./ask-bob.ts";
import { SNOWFLAKE } from "./definitions.ts";
import type { DiscordMessage } from "./message.ts";

/** The one time limit for posting a follow-up, retry included. */
export const FOLLOW_UP_TIMEOUT_MS = 5000;

/** The pause before the one retry when Discord doesn't say how long to wait. */
export const RETRY_PAUSE_MS = 250;
/** The longest `Retry-After` that is waited out; a longer one means no retry. */
const MAX_RETRY_AFTER_MS = 1000;

/** A wait, which tests replace. */
export type Pause = (ms: number) => Promise<void>;
const sleep: Pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long to wait before retrying `res`, or undefined for "don't retry". */
function retryDelay(res: Response): number | undefined {
	if (res.status !== 429 && res.status < 500) return undefined;
	const header = res.headers.get("Retry-After")?.trim() ?? "";
	const number = /^[\d.]{1,12}$/.test(header) ? Number(header) : Number.NaN;
	const seconds = Number.isFinite(number) ? number : undefined;
	if (seconds === undefined) return RETRY_PAUSE_MS;
	const ms = seconds * 1000;
	return ms > MAX_RETRY_AFTER_MS ? undefined : ms;
}

/** An interaction token: letters, digits, `_` and `-` (about 200 of them). Checked because it goes into a web address. */
const TOKEN = /^[A-Za-z0-9_-]{20,500}$/;

/** Whether a value looks like a Discord id, checked before it is trusted or put in an address. */
export const isSnowflake = (value: string | undefined): value is string =>
	value !== undefined && SNOWFLAKE.test(value);

/** Replaces the "thinking…" message with the real answer. Never throws; false when it did not land. */
export async function postFollowUp(
	appId: string,
	interactionToken: string,
	message: string | DiscordMessage,
	send: Fetch = (input, init) => fetch(input, init),
	pause: Pause = sleep,
): Promise<boolean> {
	if (!SNOWFLAKE.test(appId) || !TOKEN.test(interactionToken)) return false;
	const url = `https://discord.com/api/v10/webhooks/${appId}/${interactionToken}/messages/@original`;
	const { content, components } =
		typeof message === "string" ? { content: message, components: undefined } : message;
	// Buttons are sent only when Bob's own answer has them.
	const body = JSON.stringify({
		content: fitToDiscord(content),
		...(components === undefined ? {} : { components }),
		allowed_mentions: { parse: [] },
	});
	const signal = AbortSignal.timeout(FOLLOW_UP_TIMEOUT_MS);
	const patch = () =>
		send(url, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body,
			redirect: "error",
			signal,
		});
	try {
		let res = await patch();
		await res.body?.cancel();
		const delay = retryDelay(res);
		if (delay === undefined || signal.aborted) return res.ok;
		await pause(delay);
		res = await patch();
		await res.body?.cancel();
		return res.ok;
	} catch {
		return false;
	}
}
