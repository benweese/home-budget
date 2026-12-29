import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { addDays, parseIsoDate, remindInAWeek } from "@home-budget/core";
import { flagsViewSchema, flagWriteAnswerSchema, ledgerSnapshotSchema } from "@home-budget/core/wire";
import { FLAG_HISTORY_DAYS } from "../../src/api/flags-data.ts";
import { loadHousehold } from "../../src/api/load.ts";
import { createDb } from "../../src/db/index.ts";
import { call, NOW, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. The Addams seed already raises two kinds on its own (the train set and Groceries are on
// pace to run out; two recurring bills haven't shown up), so the planted ones below are found by their reason, not by position.
const TODAY = parseIsoDate("2026-12-03");
const ago = (days: number): string => addDays(TODAY, -days);

let n = 0;
async function charge(
	date: string,
	cents: number,
	note: string,
	over: { privateBy?: string; envelope?: string; recurringId?: string } = {},
) {
	n += 1;
	const id = `flag-test-${String(n).padStart(3, "0")}`;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, recurring_id, scheduled_date, created_at, updated_at)
		 VALUES ('${id}', '${date}', -${String(cents)}, 'posted', 'typed', 1, '${note}', 'gomez', 'gomez', ${over.privateBy === undefined ? "NULL" : `'${over.privateBy}'`}, ${over.recurringId === undefined ? "NULL" : `'${over.recurringId}'`}, ${over.recurringId === undefined ? "NULL" : `'${date}'`}, '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
	);
	return id;
}

const read = async (as: Who) => {
	const res = await call("/api/flags", { as });
	expect(res.status).toBe(200);
	return flagsViewSchema.parse(await res.json());
};
const flagFor = async (as: Who, rule: string, text: string) =>
	(await read(as)).flags.find((f) => f.rule === rule && (f.reason.includes(text) || f.name === text));

let counter = 0;
const requestId = (): string => `flag-request-${String((counter += 1)).padStart(4, "0")}`;
const post = (path: string, as: Who, body: unknown) => call(path, { as, method: "POST", body });
const count = async (table: string, where = "1 = 1"): Promise<number> => {
	const { results } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).all();
	return Number(results.at(0)?.n);
};

describe("GET /api/flags", () => {
	test("is open to both roles, closed to nobody signed in, and takes no query", async () => {
		expect((await call("/api/flags")).status).toBe(401);
		expect((await call("/api/flags?x=1", { as: "gomez" })).status).toBe(400);
		const view = await read("gomez");
		expect(view.checkedText).toBe("Checked today, 10:00 AM.");
		expect(view.emptyText).toBe("Nothing looks off.");
	});

	test("the seed's own pace and probably-ended flags, with severity words and plain reasons", async () => {
		const view = await read("gomez");
		const rules = view.flags.map((f) => f.rule);
		expect(rules).toContain("envelope-pace");
		// The seed's Recurring items have no charges behind them, so each unpaid one is "Probably ended?" (MR-390), not just late (MR-391).
		expect(rules).toContain("probably-ended");
		expect(rules).not.toContain("missing-bill");
		for (const flag of view.flags) {
			expect(flag.reason.length).toBeGreaterThan(10);
			expect(["low", "medium", "high"]).toContain(flag.severity);
		}
		// Highest first.
		const order = { high: 0, medium: 1, low: 2 } as const;
		expect(view.flags.map((f) => order[f.severity])).toEqual(
			[...view.flags.map((f) => order[f.severity])].sort((a, b) => a - b),
		);
	});

	test("a charge far above the usual at that place is flagged, with the usual in its reason", async () => {
		for (const days of [60, 45, 30, 15]) await charge(ago(days), 5_200, "Graveside Grocer");
		const big = await charge(ago(1), 17_000, "Graveside Grocer");
		const flag = await flagFor("morticia", "big-charge", "Graveside Grocer");
		expect(flag).toBeDefined();
		expect(flag?.subject.entryIds).toEqual([big]);
		expect(flag?.amountCents).toBe(-17_000);
		expect(flag?.reason).toContain("usual");
		expect(flag?.facts).toMatchObject({
			rule: "big-charge",
			chargeCents: 17_000,
			usualCents: 5_200,
			priorCount: 5,
		});
	});

	test("two like charges a day apart are flagged as a possible double charge", async () => {
		const a = await charge(ago(2), 2_350, "Crypt Coffee Cart");
		const b = await charge(ago(1), 2_350, "Crypt Coffee Cart");
		const flag = await flagFor("gomez", "double-charge", "Crypt Coffee Cart");
		expect(flag?.subject.entryIds.toSorted()).toEqual([a, b]);
		expect(flag?.facts).toMatchObject({ rule: "double-charge", chargeCents: 2_350 });
	});

	test("a near-miss (a different amount a day later) raises nothing", async () => {
		await charge(ago(2), 1_900, "Moat Cleaners");
		await charge(ago(1), 4_800, "Moat Cleaners");
		expect(await flagFor("gomez", "double-charge", "Moat Cleaners")).toBeUndefined();
		expect(await flagFor("gomez", "big-charge", "Moat Cleaners")).toBeUndefined();
	});

	test("a charge that started repeating is flagged as a new subscription", async () => {
		// The record has to reach back 30 days before the first charge, or "new" only means "short".
		await charge(ago(100), 880, "Gargoyle Polish");
		await charge(ago(59), 1_299, "Ghoulflix");
		await charge(ago(30), 1_299, "Ghoulflix");
		await charge(ago(1), 1_299, "Ghoulflix");
		const flag = await flagFor("gomez", "new-subscription", "Ghoulflix");
		expect(flag).toBeDefined();
		expect(flag?.facts).toMatchObject({ rule: "new-subscription", chargeCents: 1_299, every: "month" });
	});

	test("the first posted charge at a higher price for a Recurring subscription is flagged as a price that went up, for its new charge alone", async () => {
		await sql(
			`INSERT INTO recurring (id, name, amount_cents, kind, unit, every, day_of_month, last_day, start_date, shift, created_at, subkind)
			 VALUES ('gazette', 'Gargoyle Gazette', -999, 'fixed', 'month', 1, 2, 0, '2026-01-01', 'none', '2026-01-01T00:00:00Z', 'subscription')`,
		);
		await charge(ago(62), 999, "Gargoyle Gazette", { recurringId: "gazette" });
		await charge(ago(31), 999, "Gargoyle Gazette", { recurringId: "gazette" });
		const raised = await charge(ago(1), 1_299, "Gargoyle Gazette", { recurringId: "gazette" });
		const flag = await flagFor("gomez", "price-up", "Gargoyle Gazette");
		expect(flag).toMatchObject({
			severity: "medium",
			amountCents: -1_299,
			subject: { entryIds: [raised], recurringId: "gazette" },
			facts: { rule: "price-up", oldCents: 999, chargeCents: 1_299, risePercent: 30 },
		});
		expect(flag?.reason).toContain("Gargoyle Gazette went from $9.99 to $12.99 (up $3.00, 30%)");
		// Both people see it: nothing about it is private.
		expect(await flagFor("morticia", "price-up", "Gargoyle Gazette")).toBeDefined();
	});

	test("a charge that is not linked to a Recurring item, and a variable bill, raise no price flag", async () => {
		await sql(
			`INSERT INTO recurring (id, name, amount_cents, kind, unit, every, day_of_month, last_day, start_date, shift, created_at)
			 VALUES ('power', 'Crypt Power', -9000, 'variable bill', 'month', 1, 2, 0, '2026-01-01', 'none', '2026-01-01T00:00:00Z')`,
		);
		await charge(ago(31), 9_000, "Crypt Power", { recurringId: "power" });
		await charge(ago(1), 15_000, "Crypt Power", { recurringId: "power" });
		await charge(ago(31), 999, "Gargoyle Weekly");
		await charge(ago(1), 1_299, "Gargoyle Weekly");
		const view = await read("gomez");
		// (An earlier test in this file left its own price flag, for the Gazette.)
		expect(view.flags.filter((f) => f.rule === "price-up").map((f) => f.name)).toEqual(["Gargoyle Gazette"]);
	});

	test("the probably-ended reason names the three days it should have landed", async () => {
		const flag = (await read("gomez")).flags.find((f) => f.rule === "probably-ended");
		expect(flag?.reason).toMatch(/the last 3 times it should have, from .+ to .+\. It may have ended\.$/);
	});
});

describe("what is private to someone else: the amount shows, the name does not", () => {
	test("a Member sees the train set's pace flag without its name; its owner sees it", async () => {
		const own = (await read("gomez")).flags.find((f) => f.subject.envelopeId === "trains");
		expect(own?.hidden).toBe(false);
		expect(own?.name).toBe("Gomez's train set");
		const other = (await read("morticia")).flags.find((f) => f.rule === "envelope-pace" && f.hidden);
		expect(other).toBeDefined();
		expect(other?.name).toBeUndefined();
		expect(other?.amountCents).toBe(own?.amountCents);
		expect(other?.subject.envelopeId).toBeUndefined();
		const text = JSON.stringify(await (await call("/api/flags", { as: "morticia" })).json());
		for (const secret of ["train set", "trains", "Gomez"]) expect(text).not.toContain(secret);
	});

	test("a charge ticked Private by one person reads as Private to the other, with its amount", async () => {
		for (const days of [70, 50, 35, 20])
			await charge(ago(days), 5_900, "Raven Taxidermy", { privateBy: "gomez" });
		await charge(ago(2), 30_000, "Raven Taxidermy", { privateBy: "gomez" });
		const mine = await flagFor("gomez", "big-charge", "Raven Taxidermy");
		expect(mine?.hidden).toBe(false);
		const view = await read("morticia");
		const theirs = view.flags.find((f) => f.rule === "big-charge" && f.amountCents === -30_000);
		expect(theirs).toBeDefined();
		expect(theirs?.hidden).toBe(true);
		expect(theirs?.name).toBeUndefined();
		const text = JSON.stringify(await (await call("/api/flags", { as: "morticia" })).json());
		expect(text).not.toContain("Raven");
		expect(text).not.toContain("Taxidermy");
	});
});

describe("the read is bounded", () => {
	test("loadHousehold with entriesFrom reads only the window, parts and roll state included", async () => {
		const db = createDb(env.DB);
		const old = await charge(ago(FLAG_HISTORY_DAYS + 30), 1_000, "Long ago");
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${old}', 0, 'groceries', 1000)`,
		);
		const whole = await loadHousehold(db);
		const windowed = await loadHousehold(db, { entriesFrom: addDays(TODAY, -FLAG_HISTORY_DAYS) });
		expect(whole.entries.some((e) => e.id === old)).toBe(true);
		expect(windowed.entries.some((e) => e.id === old)).toBe(false);
		expect(windowed.entries.every((e) => e.date >= addDays(TODAY, -FLAG_HISTORY_DAYS))).toBe(true);
		expect(windowed.entries.length).toBeGreaterThan(0);
		// What stays keeps its parts.
		const kept = whole.entries.find(
			(e) => e.parts.length > 0 && e.date >= addDays(TODAY, -FLAG_HISTORY_DAYS),
		);
		expect(windowed.entries.find((e) => e.id === kept?.id)?.parts).toEqual(kept?.parts);
	});
});

describe("dismiss and undo", () => {
	test("a dismissal hides the flag for BOTH people, writes one row and one audit line saying who", async () => {
		const flag = await flagFor("gomez", "double-charge", "Crypt Coffee Cart");
		if (flag === undefined) throw new Error("planted flag missing");
		const id = requestId();
		const rows = await count("flag_dismissals");
		const audits = await count("audit_log", "table_name = 'flag_dismissals'");
		const res = await post("/api/flags/dismiss", "morticia", { flagId: flag.id, requestId: id });
		expect(res.status).toBe(200);
		expect(flagWriteAnswerSchema.parse(await res.json())).toEqual({
			kind: "done",
			flagId: flag.id,
			repeat: false,
		});
		expect(await count("flag_dismissals")).toBe(rows + 1);
		expect(await count("audit_log", "table_name = 'flag_dismissals'")).toBe(audits + 1);
		const { results } = await env.DB.prepare(
			"SELECT actor_id, action, record_id, after FROM audit_log WHERE table_name = 'flag_dismissals' ORDER BY id DESC LIMIT 1",
		).all();
		expect(results.at(0)).toMatchObject({ actor_id: "morticia", action: "dismiss", record_id: flag.id });
		expect(String(results.at(0)?.after)).not.toMatch(/Crypt|2350|23\.50/);
		for (const as of ["gomez", "morticia"] as const) {
			const view = await read(as);
			expect(view.flags.some((f) => f.id === flag.id)).toBe(false);
			expect(view.dismissedCount).toBeGreaterThanOrEqual(1);
		}
	});

	test("the same request again is a repeat and writes nothing; another press under that id is a 409", async () => {
		const flag = await flagFor("gomez", "new-subscription", "Ghoulflix");
		if (flag === undefined) throw new Error("planted flag missing");
		const id = requestId();
		await post("/api/flags/dismiss", "gomez", { flagId: flag.id, requestId: id });
		const rows = await count("flag_dismissals");
		const again = await post("/api/flags/dismiss", "gomez", { flagId: flag.id, requestId: id });
		expect(flagWriteAnswerSchema.parse(await again.json())).toEqual({
			kind: "done",
			flagId: flag.id,
			repeat: true,
		});
		expect(await count("flag_dismissals")).toBe(rows);
		// The other person, or the undo kind, under the same id.
		expect((await post("/api/flags/dismiss", "morticia", { flagId: flag.id, requestId: id })).status).toBe(
			409,
		);
		expect((await post("/api/flags/undo", "gomez", { flagId: flag.id, requestId: id })).status).toBe(409);
		expect(await count("flag_dismissals")).toBe(rows);
	});

	test("undo shows it again, and the rows are only ever added", async () => {
		const flag = (await read("gomez")).flags.find((f) => f.rule === "new-subscription");
		expect(flag).toBeUndefined();
		const rows = await env.DB.prepare(
			"SELECT flag_id FROM flag_dismissals WHERE kind = 'dismissed' ORDER BY id DESC LIMIT 1",
		).all();
		const flagId = String(rows.results.at(0)?.flag_id);
		const before = await count("flag_dismissals");
		const res = await post("/api/flags/undo", "morticia", { flagId, requestId: requestId() });
		expect(flagWriteAnswerSchema.parse(await res.json())).toMatchObject({ kind: "done", repeat: false });
		expect(await count("flag_dismissals")).toBe(before + 1);
		expect((await read("gomez")).flags.some((f) => f.id === flagId)).toBe(true);
		// A new dismissal after the undo hides it again (the newest row wins).
		await post("/api/flags/dismiss", "gomez", { flagId, requestId: requestId() });
		expect((await read("gomez")).flags.some((f) => f.id === flagId)).toBe(false);
	});

	test("a snooze hides it only until its day, and is refused when it is not after today or past a year", async () => {
		const flag = (await read("gomez")).flags.find((f) => f.rule === "probably-ended");
		if (flag === undefined) throw new Error("seed flag missing");
		for (const bad of ["2026-12-03", "2026-12-02", "2027-12-05"]) {
			const res = await post("/api/flags/dismiss", "gomez", {
				flagId: flag.id,
				requestId: requestId(),
				snoozeUntil: bad,
			});
			expect(res.status, bad).toBe(400);
		}
		const ok = await post("/api/flags/dismiss", "gomez", {
			flagId: flag.id,
			requestId: requestId(),
			snoozeUntil: "2026-12-05",
		});
		expect(ok.status).toBe(200);
		expect((await read("gomez")).flags.some((f) => f.id === flag.id)).toBe(false);
		// Two days on, the snooze is over.
		const later = await call("/api/flags", { as: "gomez", now: "2026-12-06T15:00:00Z" });
		const view = flagsViewSchema.parse(await later.json());
		expect(view.flags.some((f) => f.id === flag.id)).toBe(true);
	});

	test("Remind me in a week (MR-247): hidden through the 6 days after today, back on the 7th, and the newest row decides", async () => {
		const first = await read("gomez");
		const flag = first.flags.find((f) => f.rule === "probably-ended");
		if (flag === undefined) throw new Error("seed flag missing");
		const { hiddenThrough, comesBackOn } = remindInAWeek(first.today);
		expect([hiddenThrough, comesBackOn]).toEqual(["2026-12-09", "2026-12-10"]);
		const sent = await post("/api/flags/dismiss", "morticia", {
			flagId: flag.id,
			requestId: requestId(),
			snoozeUntil: hiddenThrough,
		});
		expect(flagWriteAnswerSchema.parse(await sent.json())).toMatchObject({ kind: "done", repeat: false });
		const on = async (day: string, as: Who = "gomez") =>
			flagsViewSchema.parse(await (await call("/api/flags", { as, now: `${day}T15:00:00Z` })).json());
		// Hidden for both people through its last day (and counted as answered), then raised again by itself.
		for (const as of ["gomez", "morticia"] as const) {
			expect((await on("2026-12-03", as)).flags.some((f) => f.id === flag.id)).toBe(false);
			expect((await on("2026-12-09", as)).flags.some((f) => f.id === flag.id)).toBe(false);
			expect((await on("2026-12-10", as)).flags.some((f) => f.id === flag.id)).toBe(true);
		}
		// The row says who and when, and its last day, never what the flag was.
		const audit = await env.DB.prepare(
			"SELECT after FROM audit_log WHERE table_name = 'flag_dismissals' AND record_id = ? ORDER BY id DESC LIMIT 1",
		)
			.bind(flag.id)
			.first<{ after: string }>();
		expect(JSON.parse(audit?.after ?? "{}")).toEqual({ kind: "dismissed", snoozeUntil: hiddenThrough });
		// An Undo (a new row with no last day) shows it again at once; a later It's fine hides it for good.
		const undone = await post("/api/flags/undo", "gomez", { flagId: flag.id, requestId: requestId() });
		expect(flagWriteAnswerSchema.parse(await undone.json()).kind).toBe("done");
		expect((await read("gomez")).flags.some((f) => f.id === flag.id)).toBe(true);
		await post("/api/flags/dismiss", "gomez", { flagId: flag.id, requestId: requestId() });
		expect((await on("2026-12-03")).flags.some((f) => f.id === flag.id)).toBe(false);
		expect((await on("2026-12-10")).flags.some((f) => f.id === flag.id)).toBe(false);
		await post("/api/flags/undo", "gomez", { flagId: flag.id, requestId: requestId() });
	});

	test("a last day of today, or more than a year out, is a 400 with words and writes nothing; a year out exactly is fine", async () => {
		const flag = (await read("gomez")).flags.at(0);
		if (flag === undefined) throw new Error("seed flag missing");
		const rows = await count("flag_dismissals");
		for (const bad of ["2026-12-03", "2027-12-04"]) {
			const res = await post("/api/flags/dismiss", "gomez", {
				flagId: flag.id,
				requestId: requestId(),
				snoozeUntil: bad,
			});
			expect(res.status, bad).toBe(400);
			expect(JSON.stringify(await res.json())).toContain("Pick a day after today and within a year");
		}
		expect(await count("flag_dismissals")).toBe(rows);
		const edge = await post("/api/flags/dismiss", "gomez", {
			flagId: flag.id,
			requestId: requestId(),
			snoozeUntil: "2027-12-03",
		});
		expect(edge.status).toBe(200);
		await post("/api/flags/undo", "gomez", { flagId: flag.id, requestId: requestId() });
	});

	test("a guessed id, a stale id and a hostile id write nothing", async () => {
		const rows = await count("flag_dismissals");
		const audits = await count("audit_log");
		const guessed = await post("/api/flags/dismiss", "gomez", {
			flagId: "flag-big-charge-abcdefghijk",
			requestId: requestId(),
		});
		expect(guessed.status).toBe(200);
		expect(flagWriteAnswerSchema.parse(await guessed.json()).kind).toBe("unknown");
		const undone = await post("/api/flags/undo", "morticia", {
			flagId: "flag-missing-bill-00000000000",
			requestId: requestId(),
		});
		expect(flagWriteAnswerSchema.parse(await undone.json()).kind).toBe("unknown");
		for (const flagId of [
			"'; DROP TABLE flag_dismissals; --",
			"flag-big-charge-abcdefghijk'--",
			"x".repeat(5_000),
			"../../etc/passwd",
			"",
		]) {
			const res = await post("/api/flags/dismiss", "gomez", { flagId, requestId: requestId() });
			expect(res.status, flagId.slice(0, 20)).toBe(400);
		}
		// A body that names a person, or has extra keys, is refused: the actor is always the session.
		const extra = await post("/api/flags/dismiss", "gomez", {
			flagId: "flag-big-charge-abcdefghijk",
			requestId: requestId(),
			personId: "morticia",
		});
		expect(extra.status).toBe(400);
		expect(await count("flag_dismissals")).toBe(rows);
		expect(await count("audit_log")).toBe(audits);
	});

	test("a body over 16 KB is a 413, nobody signed in is a 401, and a bad request id is a 400", async () => {
		expect((await post("/api/flags/dismiss", "nobody", {})).status).toBe(401);
		expect((await post("/api/flags/undo", "nobody", {})).status).toBe(401);
		const huge = await post("/api/flags/dismiss", "gomez", { flagId: "x".repeat(20_000), requestId: "r" });
		expect(huge.status).toBe(413);
		const short = await post("/api/flags/dismiss", "gomez", {
			flagId: "flag-big-charge-abcdefghijk",
			requestId: "short",
		});
		expect((await refused(short)).status).toBe(400);
	});

	test("the table refuses an update, a delete and a replace of a dismissal", async () => {
		await expect(sql("UPDATE flag_dismissals SET kind = 'undone'")).rejects.toThrow();
		await expect(sql("DELETE FROM flag_dismissals")).rejects.toThrow();
		await expect(
			sql(
				"INSERT OR REPLACE INTO flag_dismissals (id, request_id, flag_id, kind, person_id, at) VALUES (1, 'replace-me-1', 'flag-big-charge-abcdefghijk', 'dismissed', 'gomez', '2026-12-03T15:00:00.000Z')",
			),
		).rejects.toThrow();
	});
});

test("the clock the flags use is the request's own (NOW)", () => {
	expect(NOW).toBe("2026-12-03T15:00:00Z");
});

describe("the large deposit flag and the backup fund (MR-400, MR-401, MR-402)", () => {
	let m = 0;
	async function money(
		date: string,
		cents: number,
		note: string,
		over: { movementKind?: string } = {},
	): Promise<string> {
		m += 1;
		const id = `deposit-test-${String(m).padStart(3, "0")}`;
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, movement_kind, created_at, updated_at)
			 VALUES ('${id}', '${date}', ${String(cents)}, 'posted', 'typed', 1, '${note}', 'gomez', 'gomez', ${over.movementKind === undefined ? "NULL" : `'${over.movementKind}'`}, '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
		);
		return id;
	}

	test("a large unusual deposit is sent to the admin and never to the member; moving half to savings clears it", async () => {
		const id = await money(ago(2), 150_000, "Crypt Revenue Refund");
		const admin = (await read("gomez")).flags.find((f) => f.rule === "large-deposit");
		expect(admin).toMatchObject({
			amountCents: 150_000,
			name: "Crypt Revenue Refund",
			subject: { entryIds: [id] },
		});
		expect((await read("morticia")).flags.some((f) => f.rule === "large-deposit")).toBe(false);
		// Accepting is the household's move at the bank: a savings-out line of half of it clears the flag, and the app wrote nothing.
		const before = await count("entries");
		await money(ago(1), -75_000, "Online transfer to savings", { movementKind: "savings out" });
		expect(await count("entries")).toBe(before + 1);
		expect((await read("gomez")).flags.some((f) => f.rule === "large-deposit")).toBe(false);
	});

	test("it can be dismissed like any flag, and the member is told nothing", async () => {
		await money(ago(3), 200_000, "Gargoyle Sale Proceeds");
		const flag = (await read("gomez")).flags.find((f) => f.name === "Gargoyle Sale Proceeds");
		if (flag === undefined) throw new Error("planted flag missing");
		const res = await post("/api/flags/dismiss", "gomez", { flagId: flag.id, requestId: requestId() });
		expect(res.status).toBe(200);
		expect((await read("gomez")).flags.some((f) => f.id === flag.id)).toBe(false);
	});

	test("the ledger snapshot carries the target for the admin only, and marks a savings-in line for the reason box", async () => {
		const id = await money(ago(1), 30_000, "Online transfer from savings", { movementKind: "savings in" });
		const get = async (as: Who) =>
			ledgerSnapshotSchema.parse(await (await call("/api/snapshot/ledger", { as })).json());
		const admin = await get("gomez");
		expect(admin.backupFundTargetCents).toBe(1_000_000);
		expect(admin.entryFacts.find((f) => f.entryId === id)).toMatchObject({ movement: true, savingsIn: true });
		expect(await get("morticia")).not.toHaveProperty("backupFundTargetCents");
	});
});

describe("the fix-this-account flag (MR-600, MR-601)", () => {
	const keep = (problem: string | null, since: string | null) =>
		sql(
			`INSERT INTO bank_accounts (id, bank_account_id, connection_id, name, institution, last4, balance_cents, balance_at, problem, problem_since, checked_at)
			 VALUES ('ba-card', 'bank-acct', 'bank-conn', 'Rewards Card', 'Crypt Card', '3141', -1000, '2026-12-01T12:00:00.000Z', ${problem === null ? "NULL" : `'${problem}'`}, ${since === null ? "NULL" : `'${since}'`}, '2026-12-03T12:00:00.000Z')`,
		);

	test("is the admin's, names the bank and the account, and goes by itself once the account is fine", async () => {
		// 03:00 UTC on the 2nd is still the 1st where the household is.
		await keep("login", "2026-12-02T03:00:00.000Z");
		const flag = await flagFor("gomez", "bank-account", "Crypt Card");
		expect(flag).toMatchObject({
			reason: "Crypt Card needs a new login in SimpleFIN Bridge (Rewards Card).",
			date: "2026-12-01",
			severity: "high",
		});
		expect((await read("morticia")).flags.filter((f) => f.rule === "bank-account")).toEqual([]);
		await sql("UPDATE bank_accounts SET problem = NULL, problem_since = NULL");
		expect((await read("gomez")).flags.filter((f) => f.rule === "bank-account")).toEqual([]);
		await sql("DELETE FROM bank_accounts");
	});

	test("can be answered like any other flag", async () => {
		await keep("login", "2026-12-02T12:00:00.000Z");
		const flag = await flagFor("gomez", "bank-account", "Crypt Card");
		if (flag === undefined) throw new Error("no flag");
		const res = await post("/api/flags/dismiss", "gomez", { flagId: flag.id, requestId: requestId() });
		expect(res.status).toBe(200);
		expect(await flagFor("gomez", "bank-account", "Crypt Card")).toBeUndefined();
		await sql("DELETE FROM bank_accounts");
	});

	test("the Reconcile read lists every account, without the bank's own ids", async () => {
		await keep(null, null);
		const res = await call("/api/reconcile", { as: "gomez" });
		const body = await res.text();
		expect(body).toContain(
			'"bankAccounts":[{"id":"ba-card","name":"Rewards Card","institution":"Crypt Card"',
		);
		expect(body).not.toMatch(/bank-acct|bank-conn/);
		await sql("DELETE FROM bank_accounts");
	});
});
