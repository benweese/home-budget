/**
 * Reading the bank through SimpleFIN (protocol v2, `GET <access url>/accounts`). One call per window of at most
 * {@link WINDOW_DAYS} days, pending lines included. The request carries the Basic `Authorization` header and the bare
 * address, never credentials in the URL (`splitAccessUrl`). Redirects are never followed, the wait is short, the answer is
 * read up to a size limit.
 *
 * Nothing here logs, and nothing it returns or throws carries text from the bank, the address or the credentials: a
 * failure is a reason (`BankFailure`), and the bank's own errors are kept only as short codes (`con.auth`, ...). Account
 * names are kept (the Worker matches accounts by them) but never leave the pull.
 */

import { addDays, dateInZone, instantInZone, type IsoDate } from "@home-budget/core";
import { z } from "zod";
import type { AccessParts } from "./setup-token.ts";

/** The most days one request asks for (the protocol sets no limit; 60 is what an earlier client of this bank used without trouble). */
export const WINDOW_DAYS = 60;
/** The bridge can be slow (a busy day, many accounts); a pull waits for it, as a Cron Trigger or a button press has the time. */
const TIMEOUT_MS = 55_000;
/** The longest answer read: 60 days of a busy household's lines is far less than this. */
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;

/** The network call, so tests can pass a fake. */
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** One line from the bank. `posted` is the day the bank posted it, in the household's time zone; none while pending. */
export interface BankTransaction {
	readonly id: string;
	readonly amountCents: number;
	readonly description: string;
	readonly posted?: IsoDate;
	/** The moment the bank posted it (ISO); none while pending. */
	readonly postedAt?: string;
	readonly pending: boolean;
}

/** One account as the bank reported it, with its transactions. */
export interface BankAccount {
	readonly id: string;
	readonly name: string;
	readonly balanceCents: number | null;
	readonly availableCents: number | null;
	/** When the bank reported the balance (ISO moment); none when it didn't say. */
	readonly balanceAt?: string;
	/** The same moment's day in the household's time zone. */
	readonly balanceDate?: IsoDate;
	readonly transactions: readonly BankTransaction[];
}

/** A problem the bank reported inside an otherwise good answer: a short code, and the account it named when it did. */
export interface BankError {
	readonly code: string;
	readonly accountId?: string;
}

/** Why a read of the bank failed. */
export type BankFailure =
	| "revoked" // 403: the saved access was turned off or is wrong
	| "payment-required" // 402
	| "unreachable" // network
	| "timeout" // no answer in time
	| "redirected"
	| "bridge-error" // any other status
	| "bad-answer"; // not the data it should be

/** The plain sentence shown for each failure. */
export const BANK_FAILURE_WORDS: Readonly<Record<BankFailure, string>> = {
	revoked: "SimpleFIN refused the saved access. Make a new setup token and connect again.",
	"payment-required": "SimpleFIN says payment is required. Check the SimpleFIN Bridge subscription.",
	unreachable: "Couldn't reach SimpleFIN.",
	timeout: "SimpleFIN took too long to answer, so the pull gave up. It will try again at the next pull.",
	redirected: "SimpleFIN tried to send the app to another address.",
	"bridge-error": "SimpleFIN answered with an error.",
	"bad-answer": "SimpleFIN sent something that isn't bank data.",
};

/** The bank's accounts, or a failure with no bank text in it. */
export type BankFetch =
	| {
			readonly ok: true;
			readonly accounts: readonly BankAccount[];
			readonly errors: readonly BankError[];
			/** The bank connection needs a new login (`con.auth`). */
			readonly needsRelogin: boolean;
			/** Lines or fields skipped because they weren't usable (counted, never named). */
			readonly skipped: number;
	  }
	| {
			readonly ok: false;
			readonly reason: BankFailure;
			/** A short plain addition for the failure's sentence (a status number, a host name), never the address or credentials. */
			readonly detail?: string;
			/** Set when asking again may help: a redirect or a server error from the bridge. */
			readonly retry?: true;
	  };

// ---------------------------------------------------------------------------------------------------------------
// Reading the answer

/** A money string ("-12.34", "100") as whole cents, or undefined. More than two decimals only if the rest are zeros. */
export function parseCents(value: unknown): number | undefined {
	const text =
		typeof value === "number"
			? Number.isFinite(value)
				? String(value)
				: ""
			: typeof value === "string"
				? value.trim()
				: "";
	const negative = text.startsWith("-");
	const unsigned = negative || text.startsWith("+") ? text.slice(1) : text;
	const [whole = "", fraction = "", ...extra] = unsigned.split(".");
	if (extra.length > 0 || !/^\d{1,12}$/.test(whole) || (unsigned.includes(".") && !/^\d+$/.test(fraction)))
		return undefined;
	if (/[^0]/.test(fraction.slice(2))) return undefined;
	const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
	return negative && cents !== 0 ? -cents : cents;
}

const looseNumber = z.union([z.number(), z.string()]);
const answerSchema = z.object({
	accounts: z.array(z.unknown()).optional(),
	errlist: z.array(z.unknown()).optional(),
	errors: z.array(z.unknown()).optional(),
});
const accountSchema = z.object({
	id: z.union([z.string(), z.number()]),
	name: z.string().optional(),
	balance: looseNumber.optional(),
	"available-balance": looseNumber.nullish(),
	"balance-date": looseNumber.optional(),
	transactions: z.array(z.unknown()).optional(),
});
const transactionSchema = z.object({
	id: z.union([z.string(), z.number()]),
	posted: looseNumber.optional(),
	amount: looseNumber,
	description: z.string().optional(),
	pending: z.union([z.boolean(), z.string()]).optional(),
});
const errorSchema = z.object({
	code: z.string().optional(),
	account_id: z.union([z.string(), z.number()]).optional(),
});

const epoch = (value: unknown): number | undefined => {
	const n = typeof value === "string" ? Number(value) : value;
	return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Bank text safe to keep: control and broken characters out, one line, at most 200 characters. */
export function cleanBankText(value: string | undefined): string {
	const cleaned = (value ?? "")
		// eslint-disable-next-line no-control-regex -- stripping control characters is the point
		.replace(/[\u0000-\u001f\u007f]/g, " ")
		.replace(/\ufffd/g, "")
		.replace(/\s+/g, " ")
		.trim();
	// By characters, not UTF-16 units: a cut never splits one.
	return Array.from(cleaned).slice(0, 200).join("");
}

/** The bank's answer (parsed JSON) as plain data. Never throws on a bad line or account: they are skipped and counted. */
export function readBankAnswer(json: unknown, timeZone: string): BankFetch {
	const answer = answerSchema.safeParse(json);
	if (!answer.success) return { ok: false, reason: "bad-answer" };
	let skipped = 0;
	const accounts: BankAccount[] = [];
	for (const raw of answer.data.accounts ?? []) {
		const a = accountSchema.safeParse(raw);
		if (!a.success) {
			skipped++;
			continue;
		}
		const transactions: BankTransaction[] = [];
		for (const rawTx of a.data.transactions ?? []) {
			const tx = transactionSchema.safeParse(rawTx);
			const cents = tx.success ? parseCents(tx.data.amount) : undefined;
			if (!tx.success || cents === undefined) {
				skipped++;
				continue;
			}
			const posted = epoch(tx.data.posted);
			const pending = tx.data.pending === true || tx.data.pending === "true" || posted === undefined;
			const day = posted === undefined || pending ? undefined : dateInZone(new Date(posted * 1000), timeZone);
			transactions.push({
				id: String(tx.data.id),
				amountCents: cents,
				description: cleanBankText(tx.data.description),
				pending,
				...(day === undefined || posted === undefined
					? {}
					: { posted: day, postedAt: new Date(posted * 1000).toISOString() }),
			});
		}
		const at = epoch(a.data["balance-date"]);
		const available = a.data["available-balance"];
		accounts.push({
			id: String(a.data.id),
			name: cleanBankText(a.data.name),
			balanceCents: parseCents(a.data.balance) ?? null,
			availableCents: available === undefined || available === null ? null : (parseCents(available) ?? null),
			...(at === undefined
				? {}
				: {
						balanceAt: new Date(at * 1000).toISOString(),
						balanceDate: dateInZone(new Date(at * 1000), timeZone),
					}),
			transactions,
		});
	}
	const errors: BankError[] = [];
	for (const raw of answer.data.errlist ?? []) {
		const e = errorSchema.safeParse(raw);
		const code = e.success ? e.data.code?.trim() : undefined;
		errors.push({
			code: code !== undefined && /^[A-Za-z0-9._-]{1,30}$/.test(code) ? code : "gen.",
			...(e.success && e.data.account_id !== undefined ? { accountId: String(e.data.account_id) } : {}),
		});
	}
	// The older protocol listed plain messages: keep that there was one, never its text.
	if (errors.length === 0 && (answer.data.errors ?? []).length > 0) errors.push({ code: "gen." });
	return {
		ok: true,
		accounts,
		errors,
		needsRelogin: errors.some((e) => /^con\.auth\b/.test(e.code)),
		skipped,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Asking

/** Windows of at most `WINDOW_DAYS` days covering `from` to `to` (both included). */
export function windows(from: IsoDate, to: IsoDate): { from: IsoDate; to: IsoDate }[] {
	const out: { from: IsoDate; to: IsoDate }[] = [];
	for (let a = from; a <= to; a = addDays(a, WINDOW_DAYS)) {
		const end = addDays(a, WINDOW_DAYS - 1);
		out.push({ from: a, to: end < to ? end : to });
	}
	return out;
}

async function boundedText(response: Response): Promise<string | undefined> {
	if (response.body === null) return "";
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const next = await reader.read();
		if (next.done) break;
		const value: unknown = next.value;
		if (!(value instanceof Uint8Array)) {
			await reader.cancel();
			return undefined;
		}
		size += value.byteLength;
		if (size > MAX_ANSWER_BYTES) {
			await reader.cancel();
			return undefined;
		}
		chunks.push(value);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		all.set(chunk, at);
		at += chunk.byteLength;
	}
	return new TextDecoder("utf-8", { fatal: false, ignoreBOM: false }).decode(all);
}

/** Whether a failed call ran out of time (the error's class name only, never its text). */
const timedOut = (error: unknown): boolean =>
	error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");

const realFetch: Fetch = (input, init) => fetch(input, init);

/** How long to wait before the one second try of a window that got a redirect or a server error. */
const RETRY_PAUSE_MS = 4_000;

/**
 * What a redirect said, kept short and safe: the status number and, when it is a plain host name, where it pointed. Never the
 * path, the query or any credentials in the `Location` header (only the host is read, and only if it is a plain name).
 */
export function describeRedirect(status: number, location: string | null): string {
	const bare = `HTTP ${String(status)}`;
	if (location === null) return bare;
	// No scheme and no `//` start: the answer points inside the same host.
	if (!/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(location.trim())) return `${bare}, to the same host`;
	let host: string;
	try {
		host = new URL(location).hostname;
	} catch {
		return bare;
	}
	// A plain host name only: no address numbers (an IP says where a private bridge lives), nothing long or odd.
	const plain = host.length > 0 && host.length <= 62 && /^[a-z0-9.-]+$/i.test(host) && /[a-z]/i.test(host);
	return plain ? `${bare}, to ${host}` : bare;
}

async function fetchWindow(
	access: AccessParts,
	win: { from: IsoDate; to: IsoDate },
	timeZone: string,
	balancesOnly: boolean,
	send: Fetch,
): Promise<BankFetch> {
	const start = Math.floor(instantInZone(win.from, 0, 0, timeZone).getTime() / 1000);
	const end = Math.floor(instantInZone(addDays(win.to, 1), 0, 0, timeZone).getTime() / 1000);
	const query = [`start-date=${String(start)}`, `end-date=${String(end)}`, "pending=1", "version=2"];
	if (balancesOnly) query.push("balances-only=1");
	let response: Response;
	try {
		response = await send(`${access.url}/accounts?${query.join("&")}`, {
			method: "GET",
			headers: { Authorization: access.authorization },
			redirect: "manual",
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	} catch (error) {
		// A wait that ran out is its own reason: it means a slow bridge, not a broken connection. Only the error's class
		// name is looked at, never its text.
		return { ok: false, reason: timedOut(error) ? "timeout" : "unreachable" };
	}
	if (response.status === 403) return { ok: false, reason: "revoked" };
	if (response.status === 402) return { ok: false, reason: "payment-required" };
	if (response.status >= 300 && response.status < 400)
		return {
			ok: false,
			reason: "redirected",
			detail: describeRedirect(response.status, response.headers.get("Location")),
			retry: true,
		};
	if (response.status !== 200)
		return {
			ok: false,
			reason: "bridge-error",
			detail: `HTTP ${String(response.status)}`,
			...(response.status >= 500 ? { retry: true as const } : {}),
		};
	let text: string | undefined;
	try {
		text = await boundedText(response);
	} catch (error) {
		return { ok: false, reason: timedOut(error) ? "timeout" : "unreachable" };
	}
	if (text === undefined) return { ok: false, reason: "bad-answer" };
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		return { ok: false, reason: "bad-answer" };
	}
	return readBankAnswer(json, timeZone);
}

/** Several windows' answers as one: an account once (its newest balance), its lines once by id (a later window wins). */
export function mergeBankFetches(
	parts: readonly Extract<BankFetch, { ok: true }>[],
): Extract<BankFetch, { ok: true }> {
	const byId = new Map<string, { account: BankAccount; lines: Map<string, BankTransaction> }>();
	const seen = new Set<string>();
	const errors: BankError[] = [];
	for (const part of parts) {
		for (const e of part.errors) {
			const key = `${e.code}|${e.accountId ?? ""}`;
			if (!seen.has(key)) {
				seen.add(key);
				errors.push(e);
			}
		}
		for (const account of part.accounts) {
			const held = byId.get(account.id) ?? { account, lines: new Map<string, BankTransaction>() };
			const newer =
				account.balanceAt !== undefined &&
				(held.account.balanceAt === undefined || account.balanceAt >= held.account.balanceAt);
			byId.set(account.id, { account: newer ? account : held.account, lines: held.lines });
			for (const line of account.transactions) held.lines.set(line.id, line);
		}
	}
	return {
		ok: true,
		accounts: [...byId.values()].map(({ account, lines }) => ({
			...account,
			transactions: [...lines.values()],
		})),
		errors,
		needsRelogin: parts.some((p) => p.needsRelogin),
		skipped: parts.reduce((n, p) => n + p.skipped, 0),
	};
}

/**
 * The bank's accounts with their lines from `from` through `to` (days in the household's zone, both included).
 * `balancesOnly` asks for balances and no lines (the connection test).
 */
export async function fetchBank(
	access: AccessParts,
	range: { from: IsoDate; to: IsoDate },
	timeZone: string,
	options: {
		readonly balancesOnly?: boolean;
		readonly send?: Fetch;
		/** The wait before the second try (tests pass a no-op). */
		readonly pause?: (ms: number) => Promise<void>;
	} = {},
): Promise<BankFetch> {
	const parts: Extract<BankFetch, { ok: true }>[] = [];
	const pause = options.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	// One retry for the whole fetch, not one per window: after a long outage a pull has several windows, and a bridge that
	// keeps stumbling shouldn't add a pause and a second try to each of them.
	let retried = false;
	for (const win of windows(range.from, range.to)) {
		const ask = () =>
			fetchWindow(access, win, timeZone, options.balancesOnly === true, options.send ?? realFetch);
		let one = await ask();
		// A redirect or a server error from the bridge is usually a passing hiccup (the next pull is hours away), so ask once more.
		// A read is safe to repeat. A refusal (403, 402), a timeout or a bad answer is not retried.
		if (!one.ok && one.retry === true && !retried) {
			retried = true;
			await pause(RETRY_PAUSE_MS);
			one = await ask();
		}
		if (!one.ok) return one;
		parts.push(one);
	}
	return mergeBankFetches(parts);
}
