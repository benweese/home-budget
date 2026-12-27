/**
 * One-way notices to a Discord channel, through a channel webhook. The webhook URL is a Worker secret
 * (`DISCORD_WEBHOOK_URL`, `wrangler secret put`): anyone who has it can post to the channel, so it is never a var, never in a
 * config file, never logged and never part of an answer. With no secret set (the local app, the demo, the tests) every call
 * here does nothing.
 *
 * What a notice sends is only our own plain words: the name of a job, a code, a count. Never an amount, a name, a note, bank text,
 * an id or a token (the callers build the lines; `notice` also keeps every message short and switches off mentions, so a
 * stray `@everyone` in a line can't ping anyone). The one exception is the morning brief (`sendText`, `discord/brief.ts`), which
 * carries real amounts because the household asked for it and the server is private; it still never holds an id, a token or
 * the webhook, and mentions no one.
 *
 * Posting never throws and never logs: a Discord outage must not turn a good job into a failed one, and the app's logs
 * hold no values (a test checks `src/`). The answer says what happened, so a test or the test script can tell.
 */

import type { Fetch } from "../simplefin/client.ts";

/** How serious a notice is: only the mark in front of the line changes. */
export type NoticeLevel = "ok" | "info" | "warn" | "error";

/** A one-way message to the channel, in the app's own words. */
export interface Notice {
	readonly level: NoticeLevel;
	/** Plain words, one or more lines. */
	readonly text: string;
}

/** What happened to a post to the webhook. */
export type SendResult =
	/** Discord took it. */
	| "sent"
	/** No webhook is set up: nothing was sent. */
	| "off"
	/** The secret isn't a Discord webhook address: nothing was sent. */
	| "bad-url"
	/** Discord, the network or the clock said no (Discord's rate limit included): nothing more is tried. */
	| "failed";

const MARKS: Record<NoticeLevel, string> = { ok: "✅", info: "ℹ️", warn: "⚠️", error: "🚨" };

/** Discord refuses a message over 2000 characters; leave room for the mark. */
export const MAX_NOTICE_CHARS = 1800;

/** How long one post may take before it is given up (a cron tick has the time; a request should not wait on it). */
export const POST_TIMEOUT_MS = 5000;

const WEBHOOK = /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d{15,25}\/[A-Za-z0-9_-]{20,200}$/;

/**
 * The webhook address if `value` is one: https, discord.com (or discordapp.com), `/api/webhooks/<id>/<token>`, nothing
 * else (no query, no port, no user, no extra path). Anything else, a stray space or newline from pasting aside, is
 * `undefined`: a secret that is not a webhook is never used as a place to send to.
 */
export function parseWebhook(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed !== undefined && WEBHOOK.test(trimmed) ? trimmed : undefined;
}

/** The message text for a notice: the level's mark, then the words, cut to fit. */
export function noticeText(notice: Notice): string {
	const words = notice.text.trim();
	const body = words.length > MAX_NOTICE_CHARS ? `${words.slice(0, MAX_NOTICE_CHARS - 1)}…` : words;
	return `${MARKS[notice.level]} ${body}`;
}

/** Whether a failed post is worth knowing about is the caller's call; this is just the answer. */
export async function sendNotice(
	webhookUrl: string | undefined,
	notice: Notice,
	send: Fetch = (input, init) => fetch(input, init),
): Promise<SendResult> {
	return post(webhookUrl, noticeText(notice), send);
}

/**
 * Posts `text` as it is (no mark in front; cut to {@link MAX_NOTICE_CHARS}), as "Budget Bob", mentioning no one. The rules of
 * {@link sendNotice} hold: never throws, never logs, the answer says what happened. For a message that is more than a notice
 * (the morning brief); a notice goes through `sendNotice`.
 */
export function sendText(
	webhookUrl: string | undefined,
	text: string,
	send: Fetch = (input, init) => fetch(input, init),
): Promise<SendResult> {
	const words = text.trim();
	return post(
		webhookUrl,
		words.length > MAX_NOTICE_CHARS ? `${words.slice(0, MAX_NOTICE_CHARS - 1)}…` : words,
		send,
	);
}

/** Why a post was not sent, in one word that holds no value: `timeout`, `network` (or a refused redirect), or `http-<status>` (429 = rate limit, 404 = the webhook is gone). */
export type FailWhy = "timeout" | "network" | `http-${string}`;

async function post(webhookUrl: string | undefined, content: string, send: Fetch): Promise<SendResult> {
	return (await postWhy(webhookUrl, content, send)).result;
}

async function postWhy(
	webhookUrl: string | undefined,
	content: string,
	send: Fetch,
): Promise<{ readonly result: SendResult; readonly why?: FailWhy }> {
	if (webhookUrl === undefined || webhookUrl.trim() === "") return { result: "off" };
	const url = parseWebhook(webhookUrl);
	if (url === undefined) return { result: "bad-url" };
	try {
		const res = await send(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			// `parse: []` = no mention of anyone or any role, whatever the text says.
			body: JSON.stringify({ username: "Budget Bob", content, allowed_mentions: { parse: [] } }),
			redirect: "error",
			signal: AbortSignal.timeout(POST_TIMEOUT_MS),
		});
		// A body we didn't ask for is never read; drop it so the connection is freed.
		await res.body?.cancel();
		return res.ok ? { result: "sent" } : { result: "failed", why: `http-${String(res.status)}` };
	} catch (error) {
		return {
			result: "failed",
			why: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network",
		};
	}
}

/** {@link sendText}, plus the reason when it fails (see {@link FailWhy}); the same rules hold. */
export function sendTextWhy(
	webhookUrl: string | undefined,
	text: string,
	send: Fetch = (input, init) => fetch(input, init),
): Promise<{ readonly result: SendResult; readonly why?: FailWhy }> {
	const words = text.trim();
	return postWhy(
		webhookUrl,
		words.length > MAX_NOTICE_CHARS ? `${words.slice(0, MAX_NOTICE_CHARS - 1)}…` : words,
		send,
	);
}

/**
 * A gate that lets one thing through per `everyMs`. A broken page can fail on every request; the channel should hear about
 * it once, not hundreds of times (Discord also limits a webhook to about thirty posts a minute).
 */
export function createThrottle(everyMs: number): (nowMs: number) => boolean {
	let last = Number.NEGATIVE_INFINITY;
	return (nowMs) => {
		if (nowMs - last < everyMs) return false;
		last = nowMs;
		return true;
	};
}
