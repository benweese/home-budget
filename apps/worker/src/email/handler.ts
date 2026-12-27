/**
 * The Worker's `email()` handler: a household member forwards a bill, and Budget Bob reads the amount due and the due date
 * (MR-340) and sets THAT MONTH's amount of the matching recurring item, or asks a person to check it.
 *
 * Email is weakly authenticated, so safety comes first (docs/bill-email.md, ADR 0050):
 *
 * - the envelope sender must be on the `BILL_EMAIL_ALLOWLIST` secret and a present `Authentication-Results` header must not
 *   say a check failed, and the header From must be that same address (`sender.ts`); anything else is dropped silently (no
 *   reply, no bounce) with one capped audit line. The allowlist alone is spoofable (ADR 0050): the gates below limit the damage;
 * - every audit line and every Discord post is capped per hour (`audit.ts`); the raw stream and the text read are bounded;
 * - a result that is ambiguous or unreadable is never guessed; a bill far from the last actual
 *   (more than 50% AND more than $100.00) is posted to Discord as "Check this bill" and not written;
 * - no email body, subject, sender or address is kept: an audit line holds the outcome, ids, a month, cents, a hash and what
 *   Discord answered (`post`);
 * - the handler NEVER throws (a throw bounces the mail back to the sender), never logs, and never replies.
 */

import {
	BILL_UNREAD_LINE,
	addDays,
	billCheckLine,
	billProposedLine,
	billSetLine,
	billText,
	billUnmatchedLine,
	countBillCandidates,
	matchBill,
	parseBillEmail,
	type BillItem,
	type IsoDate,
} from "@home-budget/core";
import { and, eq, gte, isNotNull, isNull } from "drizzle-orm";
import PostalMime from "postal-mime";
import { clockAt, realNow } from "../api/clock.ts";
import type { Bindings } from "../api/env.ts";
import { createDb, type Db } from "../db/index.ts";
import { scheduleFromRow } from "../db/map.ts";
import * as t from "../db/schema.ts";
import { sendTextWhy, type FailWhy, type SendResult } from "../notify/discord.ts";
import type { Fetch } from "../simplefin/client.ts";
import {
	alreadyHandled,
	auditBillEmail,
	auditFull,
	mayPost,
	messageRef,
	type AuditDetail,
	type PostResult,
	type BillEmailOutcome,
} from "./audit.ts";
import { setOccurrenceAmount, type OccurrenceResult } from "./occurrence.ts";
import { authVerdict, bareAddress, headerFromAddress, parseAllowlist, senderAllowed } from "./sender.ts";

/** The part of Cloudflare's `ForwardableEmailMessage` this handler uses (a test passes a plain object). */
export interface InboundEmail {
	readonly from: string;
	readonly headers: Headers;
	readonly raw: ReadableStream<Uint8Array>;
	readonly rawSize: number;
}

/** A forwarded bill is a few kilobytes; anything over this is dropped unread. */
export const MAX_BILL_EMAIL_BYTES = 1_048_576;

/** How many characters of the body the matcher looks at, and of the subject. */
const HAYSTACK_CHARS = 6000;
const SUBJECT_CHARS = 300;
/** How far back a bill's last posted amount is looked for. */
const LOOKBACK_DAYS = 400;

/** What a test swaps in for the email handler's clock, network and writer. */
export interface HandlerDeps {
	readonly now?: () => Date;
	readonly send?: Fetch;
	/** The one writer of a month's amount; a test swaps it. Defaults to {@link setOccurrenceAmount}. */
	readonly setAmount?: typeof setOccurrenceAmount;
}
export type { OccurrenceResult };

/** The recurring items, with the words that mean each one and what its last posted entry cost. */
export async function loadBillItems(db: Db, today: IsoDate): Promise<readonly BillItem[]> {
	const items = await db.select().from(t.recurring).where(isNull(t.recurring.archivedAt));
	const posted = await db
		.select({
			recurringId: t.entries.recurringId,
			date: t.entries.date,
			amountCents: t.entries.amountCents,
			merchant: t.entries.merchant,
		})
		.from(t.entries)
		.where(
			and(
				eq(t.entries.status, "posted"),
				isNotNull(t.entries.recurringId),
				isNull(t.entries.archivedAt),
				gte(t.entries.date, addDays(today, -LOOKBACK_DAYS)),
			),
		);
	const aliases = await db
		.select({ match: t.aliases.match, merchant: t.aliases.merchant })
		.from(t.aliases)
		.where(isNull(t.aliases.archivedAt));
	return items.flatMap((row): BillItem[] => {
		if (row.unit === "week" || row.paycheck !== null) return [];
		const mine = posted.filter((e) => e.recurringId === row.id);
		const latest = mine.reduce<(typeof mine)[number] | undefined>(
			(best, e) => (best === undefined || e.date > best.date ? e : best),
			undefined,
		);
		const merchants = new Set(mine.flatMap((e) => (e.merchant === null ? [] : [e.merchant])));
		const aliasWords = aliases.filter((a) => merchants.has(a.merchant)).map((a) => a.match);
		const schedule = scheduleFromRow(row);
		return [
			{
				id: row.id,
				names: [row.name, ...merchants, ...aliasWords],
				amountCents: row.amountCents,
				...(latest === undefined ? {} : { lastActualCents: latest.amountCents }),
				day: "day" in schedule ? schedule.day : undefined,
				unit: row.unit,
				paycheck: false,
			},
		];
	});
}

/**
 * Reads at most `max` bytes of the message. `rawSize` is only what the sender's server said, so the stream itself is counted:
 * past the limit the read is cancelled and `undefined` returned (the rest is never pulled).
 */
export async function readCapped(
	stream: ReadableStream<Uint8Array>,
	max: number,
): Promise<Uint8Array | undefined> {
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => undefined);
			return undefined;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(total);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return bytes;
}

async function say(
	env: Bindings,
	text: string,
	send: Fetch | undefined,
): Promise<{ readonly result: SendResult; readonly why?: FailWhy }> {
	try {
		return await (send === undefined
			? sendTextWhy(env.DISCORD_WEBHOOK_URL, text)
			: sendTextWhy(env.DISCORD_WEBHOOK_URL, text, send));
	} catch {
		// `sendTextWhy` never throws; this keeps that promise here too.
		return { result: "failed", why: "network" };
	}
}

/**
 * Handles one inbound message. Resolves to what happened; never rejects.
 */
export async function handleBillEmail(
	message: InboundEmail,
	env: Bindings,
	deps: HandlerDeps = {},
): Promise<BillEmailOutcome> {
	let db: Db | undefined;
	let ref = "unknown";
	let at = "";
	try {
		const allowlist = parseAllowlist(env.BILL_EMAIL_ALLOWLIST);
		// Not set up: the feature is off, and nothing is read or written.
		if (allowlist.length === 0) return "off";
		const conn = createDb(env.DB);
		db = conn;
		const now = (deps.now ?? realNow)();
		at = now.toISOString();
		const headerId = message.headers.get("message-id") ?? "";
		const subjectHeader = message.headers.get("subject") ?? "";
		ref = await messageRef([
			headerId,
			headerId === ""
				? `${message.headers.get("date") ?? ""}|${subjectHeader}|${String(message.rawSize)}`
				: "",
		]);

		// Layer 1 and 2: who it came from. A failure is a silent drop with a capped audit line.
		if (!senderAllowed(message.from, allowlist)) {
			await auditBillEmail(db, at, ref, "drop", { reason: "sender-not-allowed" });
			return "drop";
		}
		if (authVerdict(message.headers.get("authentication-results")) === "fail") {
			await auditBillEmail(db, at, ref, "drop", { reason: "auth-failed" });
			return "drop";
		}
		if (message.rawSize > MAX_BILL_EMAIL_BYTES) {
			await auditBillEmail(db, at, ref, "drop", { reason: "too-large" });
			return "drop";
		}
		// The header From must be the envelope sender: a forged envelope with a stranger's header (or the reverse) is dropped.
		const fromHeader = headerFromAddress(message.headers.get("from"));
		if (fromHeader === null || fromHeader !== bareAddress(message.from)) {
			await auditBillEmail(db, at, ref, "drop", { reason: "from-mismatch" });
			return "drop";
		}
		// Past the hour's line cap nothing more is read, written or posted (a line could not even be kept for it).
		if (await auditFull(db, at)) return "drop";
		if (await alreadyHandled(db, ref)) return "duplicate";

		const bytes = await readCapped(message.raw, MAX_BILL_EMAIL_BYTES);
		if (bytes === undefined) {
			await auditBillEmail(db, at, ref, "drop", { reason: "too-large" });
			return "drop";
		}
		const mail = await PostalMime.parse(bytes, {
			maxNestingDepth: 20,
			maxPartCount: 50,
			maxHeadersSize: 65_536,
		});
		const report = async (outcome: BillEmailOutcome, detail: AuditDetail, line: string): Promise<void> => {
			// Post first, then write the line with Discord's answer: the audit log is append-only (a trigger refuses an UPDATE), and
			// the line may not be added to afterwards. A message past the cap writes no line at all, so it posts nothing either.
			if (await auditFull(conn, at)) return;
			const said = (await mayPost(conn, at))
				? await say(env, line, deps.send)
				: ({ result: "capped" } as const);
			const post: PostResult = said.result;
			await auditBillEmail(conn, at, ref, outcome, {
				...detail,
				post,
				...(said.result === "failed" && said.why !== undefined ? { postWhy: said.why } : {}),
			});
		};
		const settingRows = await db.select(t.settingColumns).from(t.settings);
		const clock = clockAt(now, false, settingRows);
		const parsed = parseBillEmail(mail.text, mail.html);
		if (!parsed.ok) {
			await report("unread", { reason: parsed.reason }, BILL_UNREAD_LINE);
			return "unread";
		}
		const items = await loadBillItems(db, clock.today);
		const haystack =
			`${(mail.subject ?? subjectHeader).slice(0, SUBJECT_CHARS)} ${billText(mail.text, mail.html)}`.slice(
				0,
				HAYSTACK_CHARS,
			);
		const found = matchBill({
			haystack,
			amountCents: parsed.amountCents,
			due: parsed.due,
			today: clock.today,
			items,
		});
		if (found.kind !== "match") {
			await report(
				"unmatched",
				{ reason: found.kind, amountCents: parsed.amountCents },
				billUnmatchedLine(parsed.amountCents, found.kind, countBillCandidates(items)),
			);
			return "unmatched";
		}
		const row = await db.select().from(t.recurring).where(eq(t.recurring.id, found.itemId)).get();
		const name = row?.name ?? "that bill";
		const detail = {
			recurringId: found.itemId,
			amountCents: parsed.amountCents,
			expectedCents: found.expectedCents,
			...(found.month === "" ? {} : { month: found.month }),
		};
		if (found.verdict !== "set") {
			await report(
				"check",
				{ ...detail, reason: found.verdict.check },
				billCheckLine(name, found.month, parsed.amountCents, found.expectedCents, found.verdict.check),
			);
			return "check";
		}
		// Money out is negative, like the item's own amount.
		const signed = -parsed.amountCents;
		const result = await (deps.setAmount ?? setOccurrenceAmount)(env, found.itemId, found.month, signed, {
			at,
			ref,
		});
		if (result.applied) {
			await report("set", detail, billSetLine(name, found.month, signed));
			return "set";
		}
		await report("proposed", detail, billProposedLine(name, found.month, signed, result.why));
		return "proposed";
	} catch (error) {
		// Never throw: a throw would bounce the message. Leave one best-effort line with the error's class name only.
		try {
			if (db !== undefined && at !== "") {
				const kind = error instanceof Error && /^[A-Za-z0-9_]{1,40}$/.test(error.name) ? error.name : "Error";
				await auditBillEmail(db, at, ref, "error", { reason: kind });
			}
		} catch {
			// Nothing more to do.
		}
		return "error";
	}
}

/** The Worker's `email` entry (attached in `src/index.ts`). */
export async function email(message: InboundEmail, env: Bindings): Promise<void> {
	await handleBillEmail(message, env);
}
