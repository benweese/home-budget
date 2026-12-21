import { env } from "cloudflare:workers";
import { and, eq, like, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Bindings } from "../../src/api/env.ts";
import { createDb } from "../../src/db/index.ts";
import { entryRows, recurringRow } from "../../src/db/map.ts";
import * as t from "../../src/db/schema.ts";
import {
	AUDIT_LINES_PER_HOUR,
	BILL_EMAIL_TABLE,
	DROP_LINES_PER_HOUR,
	POSTS_PER_HOUR,
	messageRef,
} from "../../src/email/audit.ts";
import {
	MAX_BILL_EMAIL_BYTES,
	handleBillEmail as handleReal,
	type HandlerDeps,
	loadBillItems,
	type InboundEmail,
} from "../../src/email/handler.ts";
import { ensureSystemPerson } from "../../src/email/occurrence.ts";
import app from "../../src/index.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { localBindings, seedApi } from "../api/helpers.ts";

seedApi();
afterEach(() => vi.restoreAllMocks());

const HOOK = `https://discord.com/api/webhooks/${"7".repeat(18)}/${"m".repeat(40)}`;
const GOMEZ = "gomez@example.com";
const bindings = (over: Partial<Bindings> = {}): Bindings => ({
	...localBindings(),
	BILL_EMAIL_ALLOWLIST: `${GOMEZ}, morticia@example.com`,
	DISCORD_WEBHOOK_URL: HOOK,
	...over,
});
// The hourly caps count audit lines (a log that is never deleted from), so each test gets its own hour, 130 minutes after the last.
let clock = Date.parse("2026-12-01T00:00:00Z");
beforeEach(() => {
	clock += 130 * 60_000;
});
const NOW = () => new Date(clock);

const POWER = "bill-email-power";
const AT = "2026-12-01T00:00:00.000Z";
beforeAll(async () => {
	const db = createDb(env.DB);
	await db.insert(t.recurring).values(
		recurringRow(
			{
				id: POWER,
				name: "Cobweb Power & Light",
				amountCents: -8_000,
				kind: "fixed",
				schedule: { unit: "month", every: 1, start: "2026-01-15" as never, day: 15, shift: "none" },
			},
			AT,
		),
	);
	const { entry } = entryRows({
		id: "bill-email-last",
		date: "2026-11-14" as never,
		amountCents: -8_412,
		status: "posted",
		source: "bank",
		confirmed: true,
		note: "",
		owner: "household",
		recurringId: POWER,
		parts: [],
		createdAt: AT,
		updatedAt: AT,
	} as never);
	await db.insert(t.entries).values(entry);
});

// Most tests here are about the door, the reading and the posting, not the write: they use the proposal-only writer. The real one has
// its own tests at the bottom of the file.
const proposalOnly: NonNullable<HandlerDeps["setAmount"]> = async (_env, recurringId, month, cents, meta) => {
	await createDb(env.DB)
		.insert(t.auditLog)
		.select(
			sql`SELECT NULL, ${meta.at}, 'system', NULL, 'bill-email-proposal', ${BILL_EMAIL_TABLE}, ${meta.ref}, NULL,
				${JSON.stringify({ recurringId, month, amountCents: cents })}, NULL`,
		);
	return { applied: false };
};
const handleBillEmail = (m: InboundEmail, e: Bindings, deps: HandlerDeps = {}) =>
	handleReal(m, e, { setAmount: proposalOnly, ...deps });

const streamOf = (text: string): ReadableStream<Uint8Array> => {
	const bytes = new TextEncoder().encode(text);
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes);
			controller.close();
		},
	});
};

let counter = 0;
interface Mail {
	from?: string;
	/** The From: header's value when it is not "Gomez <envelope sender>"; null leaves the header out. */
	fromHeader?: string | null;
	subject?: string;
	body?: string;
	html?: string;
	auth?: string;
	id?: string | null;
	size?: number;
}
function mail(m: Mail = {}): InboundEmail {
	counter += 1;
	const id = m.id === undefined ? `<msg-${String(counter)}-${String(Date.now())}@mail.example>` : m.id;
	const lines = [
		`From: Gomez <${m.from ?? GOMEZ}>`,
		"To: bills@bills.example",
		`Subject: ${m.subject ?? "Fwd: Your Cobweb Power & Light bill"}`,
		...(id === null ? [] : [`Message-ID: ${id}`]),
		"Date: Thu, 10 Dec 2026 10:00:00 -0500",
		...(m.html === undefined
			? ["Content-Type: text/plain; charset=utf-8", "", m.body ?? "Amount due: $84.12\nDue Dec 15, 2026"]
			: ["Content-Type: text/html; charset=utf-8", "", m.html]),
	];
	const raw = lines.join("\r\n");
	const headers = new Headers();
	if (m.fromHeader !== null) headers.set("from", m.fromHeader ?? `Gomez <${m.from ?? GOMEZ}>`);
	if (id !== null) headers.set("message-id", id);
	if (m.auth !== undefined) headers.set("authentication-results", m.auth);
	headers.set("subject", m.subject ?? "Fwd: Your Cobweb Power & Light bill");
	return {
		from: m.from ?? GOMEZ,
		headers,
		raw: streamOf(raw),
		rawSize: m.size ?? raw.length,
	};
}

const Sent = z.object({ content: z.string() });
const BodyText = z.string();
const spyFetch = () =>
	vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
const said = (spy: ReturnType<typeof spyFetch>): string[] =>
	spy.mock.calls.map((c) => Sent.parse(JSON.parse(BodyText.parse(c[1]?.body))).content);
const refOf = (m: InboundEmail): Promise<string> => messageRef([m.headers.get("message-id") ?? "", ""]);
const lines = async (action: string) =>
	createDb(env.DB)
		.select()
		.from(t.auditLog)
		.where(and(eq(t.auditLog.tableName, "bill_email"), eq(t.auditLog.action, action)));

/** This test's hour of lines whose action matches (a LIKE pattern). */
const thisHour = async (pattern: string) =>
	(
		await createDb(env.DB)
			.select()
			.from(t.auditLog)
			.where(and(eq(t.auditLog.tableName, BILL_EMAIL_TABLE), like(t.auditLog.action, pattern)))
	).filter((r) => r.at >= new Date(clock - 3_600_000).toISOString());

describe("a bill from an allowed sender", () => {
	test("a normal bill is found, recorded as a proposal (the override isn't on main yet) and said in Discord", async () => {
		const spy = spyFetch();
		const m = mail();
		const ref = await messageRef([m.headers.get("message-id") ?? "", ""]);
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("proposed");
		expect(said(spy)).toEqual([
			"Found Cobweb Power & Light for December 2026 at $84.12 in your email, but I couldn't set that month just now, so nothing was changed. Set it on the Lynx Ledger.",
		]);
		const proposal = (await lines("bill-email-proposal")).find((r) => r.recordId === ref);
		expect(proposal?.actorKind).toBe("system");
		expect(JSON.parse(proposal?.after ?? "null")).toEqual({
			recurringId: POWER,
			month: "2026-12",
			amountCents: -8_412,
		});
		const audit = (await lines("bill-email-proposed")).find((r) => r.recordId === ref);
		expect(JSON.parse(audit?.after ?? "null")).toEqual({
			outcome: "proposed",
			recurringId: POWER,
			amountCents: 8_412,
			expectedCents: 8_412,
			month: "2026-12",
			post: "sent",
		});
		// The rule itself is never touched.
		const rule = await createDb(env.DB).select().from(t.recurring).where(eq(t.recurring.id, POWER)).get();
		expect(rule?.amountCents).toBe(-8_000);
	});

	test("when the override writer is switched on, a normal bill is set and says so with an undo hint", async () => {
		const spy = spyFetch();
		const calls: unknown[][] = [];
		const setAmount = (_env: Bindings, id: string, month: string, cents: number) => {
			calls.push([id, month, cents]);
			return Promise.resolve({ applied: true });
		};
		const m = mail();
		expect(await handleBillEmail(m, bindings(), { now: NOW, setAmount })).toBe("set");
		expect(calls).toEqual([[POWER, "2026-12", -8_412]]);
		expect(said(spy)).toEqual([
			"Set Cobweb Power & Light for December 2026 to $84.12 (from your email). To undo, put that month's line back to its usual amount on the Lynx Ledger.",
		]);
		const ref = await refOf(m);
		expect((await lines("bill-email-set")).some((r) => r.recordId === ref)).toBe(true);
	});

	test("a big change never reaches the writer", async () => {
		spyFetch();
		let called = false;
		const setAmount = () => {
			called = true;
			return Promise.resolve({ applied: true });
		};
		await handleBillEmail(mail({ body: "Amount due: $460.00\nDue Dec 15, 2026" }), bindings(), {
			now: NOW,
			setAmount,
		});
		await handleBillEmail(mail({ body: "Amount due: $84.12" }), bindings(), { now: NOW, setAmount });
		await handleBillEmail(mail({ from: "stranger@example.com" }), bindings(), { now: NOW, setAmount });
		expect(called).toBe(false);
	});

	test("keeps no email text: the audit lines hold only ids, numbers and a hash", async () => {
		spyFetch();
		const m = mail({
			subject: "Fwd: Cobweb Power & Light SECRETSUBJECT",
			body: "Amount due: $84.12\nDue Dec 15, 2026 SECRETBODY",
		});
		await handleBillEmail(m, bindings(), { now: NOW });
		const all = JSON.stringify(await createDb(env.DB).select().from(t.auditLog));
		for (const word of ["SECRETSUBJECT", "SECRETBODY", "gomez@example.com", "mail.example"]) {
			expect(all).not.toContain(word);
		}
	});

	test("a big change is a Check line and nothing is recorded as a set", async () => {
		const spy = spyFetch();
		const m = mail({ body: "Amount due: $460.00\nDue Dec 15, 2026" });
		const before = (await lines("bill-email-proposal")).length;
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("check");
		expect(said(spy)).toEqual([
			"Check this bill: Cobweb Power & Light for December 2026 looks like $460.00 (usually about $84.12), but that is much more or less than usual. Nothing was changed. If it is right, set it on the Lynx Ledger.",
		]);
		expect((await lines("bill-email-proposal")).length).toBe(before);
		expect((await lines("bill-email-check")).length).toBeGreaterThan(0);
	});

	test("no readable date is a Check line", async () => {
		const spy = spyFetch();
		expect(await handleBillEmail(mail({ body: "Amount due: $84.12" }), bindings(), { now: NOW })).toBe(
			"check",
		);
		expect(said(spy)[0]).toContain("I couldn't read one due date");
	});

	test("reads an HTML-only message", async () => {
		const spy = spyFetch();
		const html = "<p>Total due: <b>$84.12</b></p><p>Due Dec 14, 2026</p>";
		expect(await handleBillEmail(mail({ html }), bindings(), { now: NOW })).toBe("proposed");
		expect(said(spy)).toHaveLength(1);
	});

	test("an unreadable bill says so and writes an 'unread' line", async () => {
		const spy = spyFetch();
		expect(await handleBillEmail(mail({ body: "Save $10 today!" }), bindings(), { now: NOW })).toBe("unread");
		expect(said(spy)[0]).toContain("couldn't read a bill amount");
	});

	test("an ambiguous amount is never guessed", async () => {
		const spy = spyFetch();
		const body = "Amount due: $84.12. Total due: $90.00. Due Dec 15, 2026";
		const m = mail({ body });
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("unread");
		expect(said(spy)).toHaveLength(1);
		const ref = await refOf(m);
		const row = (await lines("bill-email-unread")).find((r) => r.recordId === ref);
		expect(JSON.parse(row?.after ?? "null")).toEqual({
			outcome: "unread",
			reason: "ambiguous-amount",
			post: "sent",
		});
	});

	test("a vendor it doesn't know is 'unmatched'", async () => {
		const spy = spyFetch();
		const m = mail({
			subject: "Fwd: Ghoulflix bill",
			body: "Ghoulflix\nAmount due: $15.00\nDue Dec 15, 2026",
		});
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("unmatched");
		const line = said(spy)[0] ?? "";
		expect(line).toContain("Couldn't match this bill ($15.00)");
		expect(line).toMatch(/I compared it with \d+ monthly or yearly bills on your Recurring list/);
		expect(line).toContain("vendor's name (at least 3 letters)");
		// Nothing from the email is posted: not its subject, nor its vendor's words.
		expect(line).not.toMatch(/ghoulflix/i);
	});

	test("the unmatched audit line keeps the reason and amount, and no email words", async () => {
		spyFetch();
		const m = mail({
			subject: "Fwd: Ghoulflix bill",
			body: "Ghoulflix\nAmount due: $15.00\nDue Dec 15, 2026",
		});
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("unmatched");
		const ref = await refOf(m);
		const row = (await lines("bill-email-unmatched")).find((r) => r.recordId === ref);
		expect(JSON.parse(row?.after ?? "null")).toEqual({
			outcome: "unmatched",
			reason: "none",
			amountCents: 1_500,
			post: "sent",
		});
		expect(row?.after).not.toMatch(/ghoulflix/i);
	});

	test("two bills that fit equally are 'unmatched' with the 'more than one' line, and no vendor words", async () => {
		const db = createDb(env.DB);
		for (const id of ["bill-email-cable-a", "bill-email-cable-b"]) {
			await db.insert(t.recurring).values(
				recurringRow(
					{
						id,
						name: "Spectral Cable",
						amountCents: -5_000,
						kind: "fixed",
						schedule: { unit: "month", every: 1, start: "2026-01-20" as never, day: 20, shift: "none" },
					},
					AT,
				),
			);
		}
		const spy = spyFetch();
		const m = mail({ subject: "Fwd: Spectral Cable", body: "Amount due: $50.00\nDue Dec 20, 2026" });
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("unmatched");
		const line = said(spy)[0] ?? "";
		expect(line).toContain("This bill ($50.00) fits more than one of your recurring bills");
		expect(line).not.toMatch(/spectral/i);
		const ref = await refOf(m);
		const row = (await lines("bill-email-unmatched")).find((r) => r.recordId === ref);
		expect(JSON.parse(row?.after ?? "null")).toMatchObject({ reason: "ambiguous", post: "sent" });
	});

	test("the same message delivered twice is handled once", async () => {
		const spy = spyFetch();
		const id = "<dup-1@mail.example>";
		expect(await handleBillEmail(mail({ id }), bindings(), { now: NOW })).toBe("proposed");
		expect(await handleBillEmail(mail({ id }), bindings(), { now: NOW })).toBe("duplicate");
		expect(said(spy)).toHaveLength(1);
	});

	test("a message with no id still gets a reference", async () => {
		spyFetch();
		expect(await handleBillEmail(mail({ id: null }), bindings(), { now: NOW })).toBe("proposed");
	});

	test("with no Discord webhook it still records, and nothing is sent", async () => {
		const spy = spyFetch();
		const b = bindings();
		const bare: Bindings = { ...b, DISCORD_WEBHOOK_URL: undefined };
		expect(await handleBillEmail(mail(), bare, { now: NOW })).toBe("proposed");
		expect(spy).not.toHaveBeenCalled();
	});

	test("a Discord outage never makes it throw", async () => {
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
		expect(await handleBillEmail(mail(), bindings(), { now: NOW })).toBe("proposed");
	});
});

describe("the audit line says what Discord answered", () => {
	const postOf = async (m: InboundEmail, action: string): Promise<unknown> => {
		const ref = await refOf(m);
		const rows = (await lines(action)).filter((r) => r.recordId === ref);
		expect(rows).toHaveLength(1);
		return (JSON.parse(rows[0]?.after ?? "null") as { post?: unknown }).post;
	};
	const answer =
		(status: number): Fetch =>
		() =>
			Promise.resolve(new Response(null, { status }));

	test.each([
		["sent", bindings(), answer(204)],
		["failed", bindings(), answer(429)],
		["failed", bindings(), () => Promise.reject(new Error("down"))],
		["off", { ...bindings(), DISCORD_WEBHOOK_URL: undefined }, answer(204)],
		["bad-url", bindings({ DISCORD_WEBHOOK_URL: "https://example.com/not-a-hook" }), answer(204)],
	] as const)("post: %s", async (post, env2, send) => {
		const m = mail();
		expect(await handleBillEmail(m, env2, { now: NOW, send })).toBe("proposed");
		expect(await postOf(m, "bill-email-proposed")).toBe(post);
	});

	test.each([
		["http-429", answer(429)],
		["http-404", answer(404)],
		["network", () => Promise.reject(new Error("down"))],
		["timeout", () => Promise.reject(new DOMException("slow", "TimeoutError"))],
	] as const)("a failed post says why: %s", async (why, send) => {
		const m = mail();
		await handleBillEmail(m, bindings(), { now: NOW, send });
		const ref = await refOf(m);
		const row = (await lines("bill-email-proposed")).find((r) => r.recordId === ref);
		expect(JSON.parse(row?.after ?? "null")).toMatchObject({ post: "failed", postWhy: why });
	});

	test("a post that went out has no reason", async () => {
		const m = mail();
		await handleBillEmail(m, bindings(), { now: NOW, send: answer(204) });
		const ref = await refOf(m);
		const row = (await lines("bill-email-proposed")).find((r) => r.recordId === ref);
		expect(JSON.parse(row?.after ?? "null")).not.toHaveProperty("postWhy");
	});

	test("it is the same line, not a second one, and the amounts and ids stay", async () => {
		const m = mail();
		await handleBillEmail(m, bindings(), { now: NOW, send: answer(204) });
		// The proposal writer's own `bill-email-proposal` line is the only other one; no second `proposed` line.
		expect(await thisHour("bill-email-proposed")).toHaveLength(1);
		const ref = await refOf(m);
		const row = (await lines("bill-email-proposed")).find((r) => r.recordId === ref);
		expect(JSON.parse(row?.after ?? "null")).toMatchObject({
			outcome: "proposed",
			recurringId: POWER,
			amountCents: 8_412,
			post: "sent",
		});
	});

	test("past the hour's post cap the line says capped, and nothing is sent", async () => {
		const send = vi.fn(answer(204));
		const refs: InboundEmail[] = [];
		for (let i = 0; i < POSTS_PER_HOUR + 1; i++) {
			const m = mail({ body: "nothing to see" });
			refs.push(m);
			await handleBillEmail(m, bindings(), { now: NOW, send });
		}
		expect(send).toHaveBeenCalledTimes(POSTS_PER_HOUR);
		const last = refs.at(-1);
		expect(last).toBeDefined();
		if (last) expect(await postOf(last, "bill-email-unread")).toBe("capped");
		const first = refs.at(0);
		if (first) expect(await postOf(first, "bill-email-unread")).toBe("sent");
	});

	test("a drop keeps its line as it was: no post field", async () => {
		const send = vi.fn(answer(204));
		const m = mail({ from: "stranger@example.com" });
		await handleBillEmail(m, bindings(), { now: NOW, send });
		expect(await postOf(m, "bill-email-drop")).toBeUndefined();
		expect(send).not.toHaveBeenCalled();
	});

	test("a check line and an unread line get it too", async () => {
		const check = mail({ body: "Amount due: $460.00\nDue Dec 15, 2026" });
		expect(await handleBillEmail(check, bindings(), { now: NOW, send: answer(204) })).toBe("check");
		expect(await postOf(check, "bill-email-check")).toBe("sent");
		const unread = mail({ body: "nothing to see" });
		expect(await handleBillEmail(unread, bindings(), { now: NOW, send: answer(500) })).toBe("unread");
		expect(await postOf(unread, "bill-email-unread")).toBe("failed");
	});
});

describe("mail that is not let in", () => {
	test("a sender not on the allowlist is dropped silently, with one audit line and no reply", async () => {
		const spy = spyFetch();
		const before = (await lines("bill-email-drop")).length;
		const stranger = mail({ from: "stranger@example.com" });
		const ref = await refOf(stranger);
		expect(await handleBillEmail(stranger, bindings(), { now: NOW })).toBe("drop");
		expect(spy).not.toHaveBeenCalled();
		const rows = await lines("bill-email-drop");
		expect(rows.length).toBe(before + 1);
		expect(JSON.parse(rows.find((r) => r.recordId === ref)?.after ?? "null")).toEqual({
			outcome: "drop",
			reason: "sender-not-allowed",
		});
	});

	test("a forged-looking message that fails SPF or DKIM is dropped even from an allowed address", async () => {
		const spy = spyFetch();
		const m = mail({ auth: "mx.example; spf=fail smtp.mailfrom=example.com; dkim=none" });
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("drop");
		expect(spy).not.toHaveBeenCalled();
		const ref = await refOf(m);
		expect(
			JSON.parse((await lines("bill-email-drop")).find((r) => r.recordId === ref)?.after ?? "null"),
		).toEqual({
			outcome: "drop",
			reason: "auth-failed",
		});
	});

	test("passing results are let in", async () => {
		spyFetch();
		const m = mail({ auth: "mx.example; spf=pass; dkim=pass" });
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("proposed");
	});

	test("the From header must be the envelope sender: a forged header or envelope is dropped", async () => {
		const spy = spyFetch();
		for (const fromHeader of [
			"Gomez <evil@example.com>",
			"evil@example.com",
			null,
			"Gomez <gomez@example.com>, Evil <evil@example.com>",
			'"gomez@example.com" <evil@example.com>',
			"not an address",
			"Gomez <gomez@example.com.evil.example>",
		]) {
			const m = mail({ fromHeader });
			const ref = await refOf(m);
			expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("drop");
			expect(
				JSON.parse((await lines("bill-email-drop")).find((r) => r.recordId === ref)?.after ?? "null"),
			).toEqual({ outcome: "drop", reason: "from-mismatch" });
		}
		expect(spy).not.toHaveBeenCalled();
	});

	test("a From header with a display name, quotes or a comment still matches the sender", async () => {
		spyFetch();
		for (const fromHeader of [
			'"Gomez, Esq." <GOMEZ@example.com>',
			"gomez@example.com",
			"Gomez (home) <gomez@example.com>",
		]) {
			expect(await handleBillEmail(mail({ fromHeader }), bindings(), { now: NOW })).toBe("proposed");
		}
	});

	test("a non-ASCII look-alike of an allowed address is dropped", async () => {
		const spy = spyFetch();
		const kelvin = "gomez@example.com".replace("g", String.fromCodePoint(0x212a));
		expect(
			await handleBillEmail(
				mail({ from: kelvin, fromHeader: "Gomez <komez@example.com>" }),
				bindings({ BILL_EMAIL_ALLOWLIST: "komez@example.com" }),
				{
					now: NOW,
				},
			),
		).toBe("drop");
		expect(spy).not.toHaveBeenCalled();
	});

	test("a message over the size limit is dropped without being read", async () => {
		const spy = spyFetch();
		const m = mail({ size: MAX_BILL_EMAIL_BYTES + 1 });
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("drop");
		expect(spy).not.toHaveBeenCalled();
		const ok = mail({ size: MAX_BILL_EMAIL_BYTES });
		expect(await handleBillEmail(ok, bindings(), { now: NOW })).toBe("proposed");
	});

	test("a stream bigger than the limit is dropped even when rawSize lies, and is never fully read", async () => {
		const spy = spyFetch();
		let pulled = 0;
		const chunk = new Uint8Array(65_536).fill(97);
		const raw = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled += 1;
				controller.enqueue(chunk);
				if (pulled > 200) controller.close();
			},
		});
		const m = { ...mail(), raw, rawSize: 100 };
		const ref = await refOf(m);
		expect(await handleBillEmail(m, bindings(), { now: NOW })).toBe("drop");
		expect(pulled).toBeLessThan(20);
		expect(spy).not.toHaveBeenCalled();
		expect(
			JSON.parse((await lines("bill-email-drop")).find((r) => r.recordId === ref)?.after ?? "null"),
		).toEqual({ outcome: "drop", reason: "too-large" });
	});

	test.each(["<script ", "<!-- ", "<a ", "payment of $1 ", "&"])(
		"a megabyte of %s cannot burn the CPU: it is read fast and ends as unread or unmatched",
		async (piece) => {
			spyFetch();
			const html = piece.repeat(Math.floor(1_000_000 / piece.length));
			const start = performance.now();
			const outcome = await handleBillEmail(mail({ html }), bindings(), { now: NOW });
			expect(performance.now() - start).toBeLessThan(3000);
			expect(["unread", "unmatched", "check", "proposed"]).toContain(outcome);
		},
	);

	test("with no allowlist secret the handler is off: nothing is read, written or sent", async () => {
		const spy = spyFetch();
		const before = (await createDb(env.DB).select().from(t.auditLog)).length;
		expect(await handleBillEmail(mail(), bindings({ BILL_EMAIL_ALLOWLIST: undefined }), { now: NOW })).toBe(
			"off",
		);
		expect(
			await handleBillEmail(mail(), bindings({ BILL_EMAIL_ALLOWLIST: " , nonsense" }), { now: NOW }),
		).toBe("off");
		expect(spy).not.toHaveBeenCalled();
		expect((await createDb(env.DB).select().from(t.auditLog)).length).toBe(before);
	});

	test("every line is capped per hour: past the cap the mail is ignored unread, no line, no post", async () => {
		const spy = spyFetch();
		const db = createDb(env.DB);
		for (let i = 0; i < AUDIT_LINES_PER_HOUR; i++) {
			await db.insert(t.auditLog).values({
				at: new Date(clock - 30 * 60_000).toISOString(),
				actorKind: "system",
				action: "bill-email-unread",
				tableName: BILL_EMAIL_TABLE,
				recordId: `seed-${String(i)}`,
				after: "{}",
			});
		}
		let called = false;
		const setAmount = () => {
			called = true;
			return Promise.resolve({ applied: true });
		};
		expect(await handleBillEmail(mail(), bindings(), { now: NOW, setAmount })).toBe("drop");
		expect(called).toBe(false);
		expect(spy).not.toHaveBeenCalled();
		expect((await thisHour("bill-email-%")).length).toBe(AUDIT_LINES_PER_HOUR);
		// An hour later the cap has gone.
		const later = () => new Date(clock + 31 * 60_000);
		expect(await handleBillEmail(mail(), bindings(), { now: later })).toBe("proposed");
	});

	test("Discord posts are capped per hour; the audit lines still all get written", async () => {
		const spy = spyFetch();
		const total = POSTS_PER_HOUR + 3;
		for (let i = 0; i < total; i++) {
			expect(await handleBillEmail(mail({ body: "nothing to see" }), bindings(), { now: NOW })).toBe(
				"unread",
			);
		}
		expect(spy).toHaveBeenCalledTimes(POSTS_PER_HOUR);
		expect((await thisHour("bill-email-unread")).length).toBe(total);
	});

	test("a flood of strangers can't fill the audit log", async () => {
		spyFetch();
		const hourAgo = () => new Date("2026-12-11T15:00:00Z");
		const before = (await lines("bill-email-drop")).filter((r) => r.at >= "2026-12-11T14:00:00.000Z").length;
		expect(DROP_LINES_PER_HOUR).toBeLessThan(AUDIT_LINES_PER_HOUR);
		for (let i = 0; i < DROP_LINES_PER_HOUR + 10; i++) {
			await handleBillEmail(mail({ from: `x${String(i)}@example.com` }), bindings(), { now: hourAgo });
		}
		const rows = (await lines("bill-email-drop")).filter((r) => r.at >= "2026-12-11T14:00:00.000Z");
		expect(rows.length - before).toBe(DROP_LINES_PER_HOUR - before);
		expect(rows.length).toBe(DROP_LINES_PER_HOUR);
	});
});

describe("it never throws", () => {
	test("a database that fails returns 'error' and doesn't reject", async () => {
		spyFetch();
		const broken: Bindings = {
			...bindings(),
			DB: new Proxy(env.DB, {
				get: () => {
					throw new Error("boom");
				},
			}),
		};
		await expect(handleBillEmail(mail(), broken, { now: NOW })).resolves.toBe("error");
	});

	test("an unparseable body or a broken stream returns 'error' with a line, and doesn't reject", async () => {
		spyFetch();
		const m: InboundEmail = {
			...mail(),
			raw: new ReadableStream<Uint8Array>({
				start(controller) {
					controller.error(new Error("stream"));
				},
			}),
		};
		await expect(handleBillEmail(m, bindings(), { now: NOW })).resolves.toBe("error");
		const ref = await refOf(m);
		expect(
			JSON.parse((await lines("bill-email-error")).find((r) => r.recordId === ref)?.after ?? "null"),
		).toEqual({
			outcome: "error",
			reason: "Error",
		});
	});

	test("the Worker's email entry resolves for any message", async () => {
		spyFetch();
		const m = {
			...mail(),
			raw: new ReadableStream<Uint8Array>({
				start: (c) => {
					c.error(new Error("x"));
				},
			}),
		};
		await expect(app.email(m, bindings())).resolves.toBeUndefined();
	});
});

describe("the items it can match", () => {
	test("loads the item with its last posted amount, its day and its names", async () => {
		const items = await loadBillItems(createDb(env.DB), "2026-12-10" as never);
		const power = items.find((i) => i.id === POWER);
		expect(power).toMatchObject({ lastActualCents: -8_412, day: 15, unit: "month", paycheck: false });
		expect(power?.names[0]).toBe("Cobweb Power & Light");
		// Paychecks and weekly items are never candidates.
		expect(items.every((i) => i.unit !== "week")).toBe(true);
	});

	test("an entry older than the look-back is not the 'last actual'", async () => {
		const items = await loadBillItems(createDb(env.DB), "2028-12-10" as never);
		expect(items.find((i) => i.id === POWER)?.lastActualCents).toBeUndefined();
	});
});

describe("the real writer sets that month's amount (MR-340)", () => {
	const changes = () =>
		createDb(env.DB).select().from(t.occurrenceChanges).where(eq(t.occurrenceChanges.recurringId, POWER));

	test("a normal bill changes that month's date only, as the reserved email person, and the rule stays", async () => {
		const spy = spyFetch();
		const m = mail();
		expect(await handleReal(m, bindings(), { now: NOW })).toBe("set");
		expect(said(spy)).toEqual([
			"Set Cobweb Power & Light for December 2026 to $84.12 (from your email). To undo, put that month's line back to its usual amount on the Lynx Ledger.",
		]);
		const rows = await changes();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			action: "override",
			occurrenceDate: "2026-12-15",
			amountCents: -8_412,
			changedBy: "system-bob-email",
		});
		const rule = await createDb(env.DB).select().from(t.recurring).where(eq(t.recurring.id, POWER)).get();
		expect(rule?.amountCents).toBe(-8_000);
		const audit = await createDb(env.DB)
			.select()
			.from(t.auditLog)
			.where(and(eq(t.auditLog.action, "occurrence-edit"), eq(t.auditLog.recordId, `${POWER}|2026-12-15`)));
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({ actorKind: "person", actorId: "system-bob-email" });
	});

	test("the same amount again writes nothing and says it already has it", async () => {
		const spy = spyFetch();
		expect(await handleReal(mail(), bindings(), { now: NOW })).toBe("proposed");
		expect(said(spy)).toEqual([
			"Found Cobweb Power & Light for December 2026 at $84.12 in your email. The Lynx Ledger already has that amount for the month, so nothing was changed.",
		]);
		expect(await changes()).toHaveLength(1);
	});

	test("a month with no open date writes nothing and says so", async () => {
		const spy = spyFetch();
		const m = mail({ body: "Amount due: $84.13\nDue Dec 15, 2026" });
		await ensureSystemPerson(createDb(env.DB), AT);
		const before = (await changes()).length;
		await createDb(env.DB).insert(t.occurrenceChanges).values({
			requestId: "skip-test",
			recurringId: POWER,
			occurrenceDate: "2026-12-15",
			action: "skip",
			changedBy: "system-bob-email",
			changedAt: "2026-12-01T00:00:00Z",
		});
		expect(await handleReal(m, bindings(), { now: NOW })).toBe("proposed");
		expect(said(spy)[0]).toContain("isn't open on the Lynx Ledger");
		expect(await changes()).toHaveLength(before + 1);
	});

	test("the reserved person is archived and has no login, so no list shows it", async () => {
		await ensureSystemPerson(createDb(env.DB), AT);
		await ensureSystemPerson(createDb(env.DB), AT);
		const person = await createDb(env.DB)
			.select()
			.from(t.people)
			.where(eq(t.people.id, "system-bob-email"))
			.get();
		expect(person?.role).toBeNull();
		expect(person?.archivedAt).not.toBeNull();
		expect(person?.accessSubject).toBeNull();
	});
});
