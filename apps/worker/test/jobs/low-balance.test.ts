import { env } from "cloudflare:workers";
import { eq, like } from "drizzle-orm";
import { z } from "zod";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import type { Bindings } from "../../src/api/env.ts";
import app from "../../src/index.ts";
import {
	ALERT_FIRST_HOUR,
	ALERT_LAST_HOUR,
	inAlertWindow,
	lowBalanceRecordId,
	postLowBalanceAlert,
	previewLowBalance,
} from "../../src/jobs/low-balance.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { brokenDb } from "../discord/support.ts";
import { localBindings, seedApi, sql } from "../api/helpers.ts";
import { keepHealthFresh } from "./fresh-health.ts";

seedApi();
beforeAll(() => keepHealthFresh({ backup: true }));
afterEach(() => vi.restoreAllMocks());

const HOOK = `https://discord.com/api/webhooks/${"7".repeat(18)}/${"m".repeat(40)}`;
const NO_CONTENT = () => Promise.resolve(new Response(null, { status: 204 }));
const sender = () => vi.fn<Fetch>(NO_CONTENT);

// The seeded household lives in New York and its Thursday, Dec 3 has $4,395.00 in checking: 10:00 local is 15:00Z.
const TEN = new Date("2026-12-03T15:00:00Z");
const db = () => createDb(env.DB);
const run = (send: Fetch, at: Date = TEN, hook: string = HOOK, bindings: Bindings = localBindings()) =>
	postLowBalanceAlert(bindings, createDb(bindings.DB), hook, at, send);

const Sent = z.object({ username: z.string(), content: z.string(), allowed_mentions: z.unknown() });
const said = (send: ReturnType<typeof sender>): string[] =>
	send.mock.calls.map((call) => {
		const body = call[1].body;
		return Sent.parse(JSON.parse(typeof body === "string" ? body : "null")).content;
	});
const lines = async (): Promise<string[]> =>
	(
		await db()
			.select({ id: t.auditLog.recordId })
			.from(t.auditLog)
			.where(like(t.auditLog.recordId, "low-balance@%"))
	)
		.map((row) => row.id)
		.sort();

/** The floor in cents, or a blank string for turned off. The one row is changed in place (a key's day never moves). */
let floorRow = false;
async function setFloor(value: string): Promise<void> {
	if (floorRow) await sql(`UPDATE settings SET value = '${value}' WHERE key = 'low_balance_floor'`);
	else {
		await sql(
			`INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('low_balance_floor', '2026-12-01', '${value}', 'Low-balance alert floor', '')`,
		);
		floorRow = true;
	}
}

const bill = (id: string, date: string, note: string, cents: number, privateBy?: string): string =>
	`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, created_at, updated_at)
	 VALUES ('${id}', '${date}', ${String(cents)}, 'planned', 'typed', 0, '${note}', 'gomez', 'gomez', ${privateBy === undefined ? "NULL" : `'${privateBy}'`}, '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`;

describe("when the alert may go", () => {
	test("the window is 07:00 up to, not including, 21:00 local, and the line names the day and the count", () => {
		expect([ALERT_FIRST_HOUR, ALERT_LAST_HOUR]).toEqual([7, 21]);
		expect([0, 6, 7, 8, 20, 21, 22, 23].map(inAlertWindow)).toEqual([
			false,
			false,
			true,
			true,
			true,
			false,
			false,
			false,
		]);
		expect(lowBalanceRecordId("2026-12-05", 2)).toBe("low-balance@2026-12-05@2");
	});

	test("with no webhook (or one that isn't a webhook) nothing is read: not even a broken database is touched", async () => {
		const send = sender();
		const broken = { ...localBindings(), ...brokenDb("boom") };
		expect(await run(send, TEN, "", broken)).toBe("off");
		expect(await run(send, TEN, "https://example.com/x")).toBe("off");
		expect(send).not.toHaveBeenCalled();
	});

	test("with no floor row the cushion is the level: it stays quiet above it and says so below it", async () => {
		const send = sender();
		expect(await run(send)).toBe("clear");
		expect(send).not.toHaveBeenCalled();
		const [{ value } = { value: "" }] = await db()
			.select({ value: t.settings.value })
			.from(t.settings)
			.where(eq(t.settings.key, "cushion"));
		try {
			await sql(`UPDATE settings SET value = '10000000' WHERE key = 'cushion'`);
			// The preview reads the same level as the job and writes nothing (an audit line can't be taken back).
			expect(await previewLowBalance(localBindings(), TEN)).toContain("under your $100,000.00 floor");
		} finally {
			await sql(`UPDATE settings SET value = '${value}' WHERE key = 'cushion'`);
		}
	});

	test("a floor that is turned off (blank) or isn't whole cents is not set: the cushion is the level, and it is far below the balance", async () => {
		const send = sender();
		for (const value of ["", "abc", "-5", "12.5", "99999999999999999999"]) {
			await setFloor(value);
			expect(await run(send), value).toBe("clear");
		}
		expect(send).not.toHaveBeenCalled();
	});

	test("with no usable cushion either there is no alert", async () => {
		const send = sender();
		const [{ value } = { value: "" }] = await db()
			.select({ value: t.settings.value })
			.from(t.settings)
			.where(eq(t.settings.key, "cushion"));
		try {
			await sql(`UPDATE settings SET value = 'abc' WHERE key = 'cushion'`);
			await setFloor("");
			expect(await run(send)).toBe("no-floor");
			expect(send).not.toHaveBeenCalled();
		} finally {
			await sql(`UPDATE settings SET value = '${value}' WHERE key = 'cushion'`);
		}
	});

	test("outside 07:00 to 21:00 local nothing is sent, even with a dip", async () => {
		await setFloor("10000000");
		const send = sender();
		expect(await run(send, new Date("2026-12-03T11:00:00Z"))).toBe("not-now");
		expect(await run(send, new Date("2026-12-04T02:00:00Z"))).toBe("not-now");
		expect(send).not.toHaveBeenCalled();
		expect(await lines()).toEqual([]);
	});
});

describe("what it says and when", () => {
	test("a floor the forecast stays above is clear", async () => {
		await setFloor("100000");
		const send = sender();
		expect(await run(send)).toBe("clear");
		expect(send).not.toHaveBeenCalled();
	});

	test("a dip two days out says the day, the balance, the bills and what to do, once", async () => {
		await sql(bill("lb-gargoyle", "2026-12-05", "Gargoyle repair", -250_000));
		await sql(bill("lb-hush", "2026-12-05", "Hush gift for Morticia", -9_000, "morticia"));
		await setFloor("420000");
		const send = sender();
		expect(await run(send)).toBe("sent");
		const [text] = said(send);
		expect(text).toBe(
			[
				"⚠️ Balance dips to $3,910.90 on Sat, Dec 5 (in 2 days), under your $4,200.00 floor.",
				"Behind it: Gargoyle repair −$2,500.00, a private bill −$90.00 and Thing's manicure −$35.00.",
				"Move money or push a bill.",
			].join("\n"),
		);
		expect(text).not.toContain("Hush");
		expect(text).not.toContain("Morticia");
		expect(send.mock.calls.at(0)?.[0]).toBe(HOOK);
		expect(await lines()).toEqual(["low-balance@2026-12-05@1"]);
		// The same dip at the next hourly ticks says nothing more.
		expect(await run(send, new Date("2026-12-03T16:00:00Z"))).toBe("done");
		expect(await run(send, new Date("2026-12-03T17:00:00Z"))).toBe("done");
		expect(send).toHaveBeenCalledTimes(1);
	});

	test("the same day, a little worse, is quiet; $50.00 worse says so again; a worse one after that needs $50.00 more", async () => {
		const send = sender();
		// Pinged at $3,910.90. A $49.99 bigger bill: quiet.
		await sql(`UPDATE entries SET amount_cents = -254999 WHERE id = 'lb-gargoyle'`);
		expect(await run(send)).toBe("done");
		expect(send).not.toHaveBeenCalled();
		// Exactly $50.00 more: again.
		await sql(`UPDATE entries SET amount_cents = -255000 WHERE id = 'lb-gargoyle'`);
		expect(await run(send)).toBe("sent");
		expect(said(send).at(0)).toContain("Balance dips to $3,860.90 on Sat, Dec 5");
		expect(await lines()).toEqual(["low-balance@2026-12-05@1", "low-balance@2026-12-05@2"]);
		// $10.00 worse than the second: quiet (it is $60.00 worse than the first ping, but the lowest ping counts).
		await sql(`UPDATE entries SET amount_cents = -256000 WHERE id = 'lb-gargoyle'`);
		expect(await run(send)).toBe("done");
		// A better day: quiet.
		await sql(`UPDATE entries SET amount_cents = -250000 WHERE id = 'lb-gargoyle'`);
		expect(await run(send)).toBe("done");
		expect(send).toHaveBeenCalledTimes(1);
	});

	test("a dip on another day is a new dip", async () => {
		await sql(`UPDATE entries SET date = '2026-12-04' WHERE id = 'lb-gargoyle'`);
		const send = sender();
		expect(await run(send)).toBe("sent");
		expect(said(send).at(0)).toContain("on Fri, Dec 4 (tomorrow)");
		expect(await lines()).toContain("low-balance@2026-12-04@1");
		await sql(`UPDATE entries SET date = '2026-12-05' WHERE id = 'lb-gargoyle'`);
	});

	test("a dip on the fifth day out is news; the sixth is not", async () => {
		await sql(`UPDATE entries SET date = '2026-12-08' WHERE id IN ('lb-gargoyle', 'lb-hush')`);
		const send = sender();
		expect(await run(send)).toBe("sent");
		expect(said(send).at(0)).toContain("on Tue, Dec 8 (in 5 days)");
		await sql(`UPDATE entries SET date = '2026-12-05' WHERE id IN ('lb-gargoyle', 'lb-hush')`);
	});

	test("a dip beyond five days is not yet news", async () => {
		await sql(`UPDATE entries SET date = '2026-12-09' WHERE id IN ('lb-gargoyle', 'lb-hush')`);
		const send = sender();
		expect(await run(send)).toBe("clear");
		expect(send).not.toHaveBeenCalled();
		await sql(`UPDATE entries SET date = '2026-12-05' WHERE id IN ('lb-gargoyle', 'lb-hush')`);
	});

	test("a balance already under the floor says so, with no bill to blame", async () => {
		await setFloor("10000000");
		const send = sender();
		expect(await run(send)).toBe("sent");
		expect(said(send).at(0)).toBe(
			[
				"⚠️ Balance dips to $4,395.00 on Thu, Dec 3 (today), under your $100,000.00 floor.",
				"It is already under the floor going into that day.",
				"Move money or push a bill.",
			].join("\n"),
		);
	});
});

describe("old numbers say nothing", () => {
	test("a stale bank read sends nothing, however low the forecast is, and says nothing is remembered", async () => {
		await setFloor("10000000");
		const before = await lines();
		await sql(`UPDATE job_health SET last_good_live_run_at = '2026-11-01T00:00:00.000Z'`);
		const send = sender();
		expect(await run(send, new Date("2026-12-03T16:00:00Z"))).toBe("unknown");
		expect(send).not.toHaveBeenCalled();
		expect(await lines()).toEqual(before);
		await keepHealthFresh();
	});

	test("checking not reported yet is no alert either", async () => {
		const send = sender();
		await sql(`UPDATE accounts SET balance_cents = NULL WHERE role = 'checking'`);
		expect(await run(send, new Date("2026-12-03T17:00:00Z"))).toBe("no-data");
		expect(send).not.toHaveBeenCalled();
		await sql(`UPDATE accounts SET balance_cents = 482150 WHERE role = 'checking'`);
	});
});

describe("when Discord says no", () => {
	test("a failed post is remembered as nothing and tried again at the next tick; a good one is remembered", async () => {
		await setFloor("10000000");
		await sql(`UPDATE job_health SET last_good_live_run_at = '2099-01-01T00:00:00.000Z'`);
		// A day that has no line yet: the dip is that very day, so its key is its own.
		const at = new Date("2026-12-09T15:00:00Z");
		const down = vi.fn<Fetch>(() => Promise.reject(new TypeError("offline")));
		expect(await run(down, at)).toBe("failed");
		expect(await lines()).not.toContain("low-balance@2026-12-09@1");
		const refused = vi.fn<Fetch>(() => Promise.resolve(new Response("slow down", { status: 429 })));
		expect(await run(refused, at)).toBe("failed");
		expect(await lines()).not.toContain("low-balance@2026-12-09@1");
		const good = sender();
		expect(await run(good, at)).toBe("sent");
		expect(await lines()).toContain("low-balance@2026-12-09@1");
		expect(await run(good, new Date("2026-12-09T16:00:00Z"))).toBe("done");
	});

	test("something that can't even be looked up never throws", async () => {
		const broken = { ...localBindings(), ...brokenDb("boom") };
		const outcome = await postLowBalanceAlert(broken, createDb(broken.DB), HOOK, TEN, sender());
		expect(outcome).toBe("failed");
	});
});

describe("a line that can't be read", () => {
	test("an audit line with no usable balance counts for the numbering, not for the comparison", async () => {
		await setFloor("10000000");
		const day = "2026-12-20";
		for (const [n, after] of [
			[1, "null"],
			[2, '{"balanceCents":1.5}'],
			[3, '{"balanceCents":"40000"}'],
			[4, '{"job":"low-balance"}'],
		] as const) {
			await sql(
				`INSERT INTO audit_log (at, actor_kind, action, table_name, record_id, after) VALUES ('2026-12-19T15:00:00.000Z', 'system', 'alert', 'scheduled_job', 'low-balance@${day}@${String(n)}', '${after}')`,
			);
		}
		// Today is the 20th with a floor far above the balance: the dip is today, the next line is the fifth, and it is posted.
		const send = sender();
		expect(await run(send, new Date("2026-12-20T15:00:00Z"))).toBe("sent");
		expect(await lines()).toContain("low-balance@2026-12-20@5");
	});

	test("the next line is numbered after the highest one, so a gap in the numbers never makes the write a silent no-op", async () => {
		await setFloor("10000000");
		const day = "2026-12-21";
		// Lines 1 and 3 exist (2 was never written): counting would pick 3, which is taken, and record() would ignore it.
		for (const n of [1, 3]) {
			await sql(
				`INSERT INTO audit_log (at, actor_kind, action, table_name, record_id, after) VALUES ('2026-12-20T15:00:00.000Z', 'system', 'alert', 'scheduled_job', 'low-balance@${day}@${String(n)}', '{"balanceCents":99999999}')`,
			);
		}
		const send = sender();
		expect(await run(send, new Date("2026-12-21T15:00:00Z"))).toBe("sent");
		expect(await lines()).toContain("low-balance@2026-12-21@4");
		expect(await run(send, new Date("2026-12-21T16:00:00Z"))).toBe("done");
		expect(send).toHaveBeenCalledTimes(1);
	});
});

describe("when the line can't be written after the post", () => {
	/** A database whose first `failures` inserts into the audit log throw. */
	const flaky = (failures: number): { db: ReturnType<typeof createDb>; inserts: () => number } => {
		let tries = 0;
		const proxy = new Proxy(env.DB, {
			get(target, prop): unknown {
				if (prop === "prepare") {
					return (query: string): unknown => {
						if (/insert into "audit_log"/i.test(query)) {
							tries += 1;
							if (tries <= failures) throw new Error("boom");
						}
						return target.prepare(query);
					};
				}
				const value: unknown = Reflect.get(target, prop);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		return { db: createDb(proxy), inserts: () => tries };
	};

	test("one failed write is tried once more, so the dip is remembered and not posted twice", async () => {
		await sql(`UPDATE job_health SET last_good_live_run_at = '2099-01-01T00:00:00.000Z'`);
		const send = sender();
		const { db, inserts } = flaky(1);
		const at = new Date("2026-12-22T15:00:00Z");
		expect(await postLowBalanceAlert(localBindings(), db, HOOK, at, send)).toBe("sent");
		expect(inserts()).toBe(2);
		expect(await lines()).toContain("low-balance@2026-12-22@1");
		expect(await run(send, new Date("2026-12-22T16:00:00Z"))).toBe("done");
		expect(send).toHaveBeenCalledTimes(1);
	});

	test("two failed writes leave the dip open (it is posted again every tick while the dip lasts: a known limit, see hourly-jobs), and still say it was sent", async () => {
		const send = sender();
		const { db, inserts } = flaky(2);
		const at = new Date("2026-12-23T15:00:00Z");
		expect(await postLowBalanceAlert(localBindings(), db, HOOK, at, send)).toBe("sent");
		expect(inserts()).toBe(2);
		expect(await lines()).not.toContain("low-balance@2026-12-23@1");
		expect(await run(send, new Date("2026-12-23T16:00:00Z"))).toBe("sent");
		expect(send).toHaveBeenCalledTimes(2);
	});
});

describe("the preview", () => {
	test("says what the alert would say, or why there is nothing, and writes nothing", async () => {
		const before = await lines();
		const at = new Date("2026-12-03T15:00:00Z");
		expect(await previewLowBalance(localBindings(), at, 450_000)).toContain(
			"Balance dips to $4,395.00 on Thu, Dec 3 (today)",
		);
		expect(await previewLowBalance(localBindings(), at, 100_000)).toBe(
			"No day in the next 5 days ends under the floor.",
		);
		// The Setting is the default (it was left at a very high floor by the tests above).
		expect(await previewLowBalance(localBindings(), at)).toContain("under your $100,000.00 floor");
		await sql(`UPDATE job_health SET last_good_live_run_at = '2026-11-01T00:00:00.000Z'`);
		expect(await previewLowBalance(localBindings(), at, 450_000)).toBe(
			"The bank numbers are old or missing, so nothing would be sent.",
		);
		await keepHealthFresh();
		const broken = { ...localBindings(), ...brokenDb("boom") };
		expect(await previewLowBalance(broken, at, 450_000)).toContain("can't be read yet");
		expect(await lines()).toEqual(before);
	});

	test("with no floor and no usable cushion it says so", async () => {
		const [{ value } = { value: "" }] = await db()
			.select({ value: t.settings.value })
			.from(t.settings)
			.where(eq(t.settings.key, "cushion"));
		try {
			await setFloor("");
			await sql(`UPDATE settings SET value = 'abc' WHERE key = 'cushion'`);
			expect(await previewLowBalance(localBindings(), new Date("2026-12-03T15:00:00Z"))).toContain(
				"No floor or cushion is set",
			);
		} finally {
			await sql(`UPDATE settings SET value = '${value}' WHERE key = 'cushion'`);
			await setFloor("10000000");
		}
	});
});

describe("on the hourly tick", () => {
	test("it rides the tick: a dip is posted once and the tick itself is untouched", async () => {
		const spy = vi.spyOn(globalThis, "fetch").mockImplementation(NO_CONTENT);
		const bindings = { ...localBindings(), DISCORD_WEBHOOK_URL: HOOK };
		await sql(bill("lb-tick", "2026-12-12", "Gargoyle repair", -900_000));
		// Dec 11 at 10:00: a $9,000.00 bill tomorrow is under the $100,000.00 floor from the start, so the dip is already there.
		const at = Date.parse("2026-12-11T15:00:00Z");
		await app.scheduled({ scheduledTime: at }, bindings);
		await app.scheduled({ scheduledTime: at + 3_600_000 }, bindings);
		const alerts = spy.mock.calls.filter((call) =>
			(typeof call[1]?.body === "string" ? call[1].body : "").includes("Balance dips to"),
		);
		expect(alerts).toHaveLength(1);
		expect(await lines()).toContain("low-balance@2026-12-11@1");
	});
});
