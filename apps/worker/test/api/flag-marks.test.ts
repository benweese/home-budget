import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { addDays, parseIsoDate } from "@home-budget/core";
import { MARK_LIMIT_WORDS, flagMarkAnswerSchema, flagsViewSchema } from "@home-budget/core/wire";
import { FLAG_HISTORY_DAYS } from "../../src/api/flags-data.ts";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// "Look at this later" marks (MR-248 to MR-250). The seed's today is Thu 2026-12-03.
const TODAY = parseIsoDate("2026-12-03");
const ago = (days: number): string => addDays(TODAY, -days);

let n = 0;
async function line(
	note: string,
	over: { date?: string; cents?: number; privateBy?: string; status?: string } = {},
): Promise<string> {
	n += 1;
	const id = `mark-test-${String(n).padStart(3, "0")}`;
	const confirmed = over.status === undefined || over.status === "posted" ? 1 : 0;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, created_at, updated_at)
		 VALUES ('${id}', '${over.date ?? ago(2)}', -${String(over.cents ?? 3_480)}, '${over.status ?? "posted"}', 'typed', ${String(confirmed)}, '${note}', 'gomez', 'gomez', ${over.privateBy === undefined ? "NULL" : `'${over.privateBy}'`}, '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
	);
	return id;
}

let counter = 0;
const requestId = (): string => `mark-request-${String((counter += 1)).padStart(4, "0")}`;
const post = (as: Who, body: unknown) => call("/api/flags/marks", { as, method: "POST", body });
const press = async (as: Who, entryId: string, marked: boolean, id = requestId()) => {
	const res = await post(as, { entryId, marked, requestId: id });
	expect(res.status).toBe(200);
	return flagMarkAnswerSchema.parse(await res.json());
};
const read = async (as: Who) => {
	const res = await call("/api/flags", { as });
	expect(res.status).toBe(200);
	return flagsViewSchema.parse(await res.json());
};
const markFlag = async (as: Who, entryId: string) =>
	(await read(as)).flags.find((f) => f.rule === "look-later" && f.subject.entryIds.includes(entryId));
const count = async (table: string, where = "1 = 1"): Promise<number> => {
	const { results } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).all();
	return Number(results.at(0)?.n);
};
const lineRow = async (id: string) =>
	(await env.DB.prepare("SELECT * FROM entries WHERE id = ?").bind(id).all()).results.at(0);

describe("POST /api/flags/marks", () => {
	test("either person marks a line: one row, one audit line saying who and when, and the flag shows for BOTH", async () => {
		const id = await line("Nevermore Pharmacy");
		const rows = await count("entry_flag_marks");
		const audits = await count("audit_log", "table_name = 'entry_flag_marks'");
		expect(await press("morticia", id, true)).toEqual({
			kind: "done",
			entryId: id,
			marked: true,
			repeat: false,
		});
		expect(await count("entry_flag_marks")).toBe(rows + 1);
		expect(await count("audit_log", "table_name = 'entry_flag_marks'")).toBe(audits + 1);
		const { results } = await env.DB.prepare(
			"SELECT actor_id, action, record_id, before, after FROM audit_log WHERE table_name = 'entry_flag_marks' ORDER BY id DESC LIMIT 1",
		).all();
		expect(results.at(0)).toMatchObject({
			actor_id: "morticia",
			action: "mark",
			record_id: id,
			before: null,
		});
		expect(String(results.at(0)?.after)).not.toMatch(/Nevermore|3480|34\.80/);
		for (const as of ["gomez", "morticia"] as const) {
			const flag = await markFlag(as, id);
			expect(flag).toMatchObject({
				severity: "medium",
				title: "Marked to look at later",
				chip: "Flag: look at this later",
				reason: "Morticia marked Nevermore Pharmacy to look at later.",
				amountCents: -3_480,
				date: ago(2),
				hidden: false,
				facts: { rule: "look-later", markedOn: TODAY },
			});
			expect((await read(as)).markedEntryIds).toContain(id);
		}
	});

	test("the other role can mark too (no admin-only route), and nobody signed in can't", async () => {
		const id = await line("Raven Eats");
		expect((await post("nobody", { entryId: id, marked: true, requestId: requestId() })).status).toBe(401);
		expect(await press("gomez", id, true)).toMatchObject({ kind: "done", marked: true });
		expect((await markFlag("morticia", id))?.reason).toBe("Gomez marked Raven Eats to look at later.");
	});

	test("it never changes the line: every column is as it was, and no other table moved", async () => {
		const id = await line("Gloom Coffee");
		const before = await lineRow(id);
		const entries = await count("entries");
		const parts = await count("entry_parts");
		await press("gomez", id, true);
		await press("gomez", id, false);
		await press("morticia", id, true);
		expect(await lineRow(id)).toEqual(before);
		expect(await count("entries")).toBe(entries);
		expect(await count("entry_parts")).toBe(parts);
	});

	test("taking the mark off removes the flag for both, and marking again is a NEW flag even after It's fine", async () => {
		const id = await line("Moat Cleaners");
		await press("gomez", id, true);
		const first = await markFlag("gomez", id);
		if (first === undefined) throw new Error("flag missing");
		const dismissed = await call("/api/flags/dismiss", {
			as: "morticia",
			method: "POST",
			body: { flagId: first.id, requestId: requestId() },
		});
		expect(dismissed.status).toBe(200);
		// An answer hides the flag, never the mark: the form can still say "Take the mark off".
		expect(await markFlag("gomez", id)).toBeUndefined();
		expect((await read("gomez")).markedEntryIds).toContain(id);
		expect(await press("morticia", id, false)).toMatchObject({ marked: false, repeat: false });
		const { results } = await env.DB.prepare(
			"SELECT actor_id, action FROM audit_log WHERE table_name = 'entry_flag_marks' ORDER BY id DESC LIMIT 1",
		).all();
		expect(results.at(0)).toMatchObject({ actor_id: "morticia", action: "unmark" });
		expect((await read("morticia")).markedEntryIds).not.toContain(id);
		await press("gomez", id, true);
		const second = await markFlag("gomez", id);
		expect(second).toBeDefined();
		expect(second?.id).not.toBe(first.id);
		expect(await count("audit_log", `table_name = 'entry_flag_marks' AND record_id = '${id}'`)).toBe(3);
	});

	test("a flag with the same mark can be answered and undone like any other (It's fine, then Undo)", async () => {
		const id = await line("Crypt Streaming");
		await press("gomez", id, true);
		const flag = await markFlag("gomez", id);
		if (flag === undefined) throw new Error("flag missing");
		await call("/api/flags/dismiss", {
			as: "gomez",
			method: "POST",
			body: { flagId: flag.id, requestId: requestId() },
		});
		expect(await markFlag("morticia", id)).toBeUndefined();
		await call("/api/flags/undo", {
			as: "morticia",
			method: "POST",
			body: { flagId: flag.id, requestId: requestId() },
		});
		expect((await markFlag("gomez", id))?.id).toBe(flag.id);
	});

	test("a line already marked (or already clear) writes nothing and says so, so a stale page can't start a second mark", async () => {
		const id = await line("Lurch Hardware");
		expect(await press("gomez", id, false)).toEqual({
			kind: "done",
			entryId: id,
			marked: false,
			repeat: true,
		});
		expect(await count("entry_flag_marks", `entry_id = '${id}'`)).toBe(0);
		await press("gomez", id, true);
		const flag = await markFlag("gomez", id);
		const rows = await count("entry_flag_marks");
		expect(await press("morticia", id, true)).toMatchObject({ marked: true, repeat: true });
		expect(await count("entry_flag_marks")).toBe(rows);
		expect((await markFlag("gomez", id))?.id).toBe(flag?.id);
	});

	test("the same request id again is a repeat and writes nothing; another press under that id is a 409", async () => {
		const id = await line("Graveside Grocer");
		const other = await line("Hemlock Hat Shop");
		const key = requestId();
		await press("gomez", id, true, key);
		const rows = await count("entry_flag_marks");
		expect(await press("gomez", id, true, key)).toMatchObject({ kind: "done", repeat: true });
		expect(await count("entry_flag_marks")).toBe(rows);
		for (const body of [
			{ entryId: id, marked: false, requestId: key },
			{ entryId: other, marked: true, requestId: key },
		]) {
			expect((await post("gomez", body)).status).toBe(409);
		}
		expect((await post("morticia", { entryId: id, marked: true, requestId: key })).status).toBe(409);
		expect(await count("entry_flag_marks")).toBe(rows);
	});

	test("an unknown line, a removed line and a made-up id write nothing", async () => {
		const gone = await line("Festers Bulb Barn");
		await sql(`UPDATE entries SET archived_at = '2026-12-02T12:00:00Z' WHERE id = '${gone}'`);
		const rows = await count("entry_flag_marks");
		const audits = await count("audit_log");
		for (const entryId of [gone, "no-such-line", "x".repeat(64)]) {
			const answer = await press("gomez", entryId, true);
			expect(answer).toEqual({
				kind: "unknown",
				message: "That transaction isn't on the Ledger any more. Nothing was changed.",
			});
		}
		expect(await count("entry_flag_marks")).toBe(rows);
		expect(await count("audit_log")).toBe(audits);
	});

	test("a line removed after it was marked raises nothing, and its mark comes back with it", async () => {
		const id = await line("Pugsleys school trip");
		await press("gomez", id, true);
		await sql(`UPDATE entries SET archived_at = '2026-12-03T12:00:00Z' WHERE id = '${id}'`);
		expect(await markFlag("gomez", id)).toBeUndefined();
		expect((await read("gomez")).markedEntryIds).not.toContain(id);
		await sql(`UPDATE entries SET archived_at = NULL WHERE id = '${id}'`);
		expect(await markFlag("gomez", id)).toBeDefined();
	});

	test("a line older than the 120 days the other rules read is still found by its id", async () => {
		const old = await line("Old Crypt Keys", { date: ago(FLAG_HISTORY_DAYS + 60), cents: 9_900 });
		await press("morticia", old, true);
		const flag = await markFlag("gomez", old);
		expect(flag).toMatchObject({ amountCents: -9_900, date: ago(FLAG_HISTORY_DAYS + 60) });
		// Only the mark rule was shown it: no other flag is about it.
		expect((await read("gomez")).flags.filter((f) => f.subject.entryIds.includes(old))).toHaveLength(1);
	});

	test("an old marked line is shown to the mark rule only: another rule's flags are as if it were not read", async () => {
		// Three monthly charges that make a new subscription (the record reaches back, the first charge is in the last 60 days) ...
		await line("Gargoyle Polish", { date: ago(100), cents: 880 });
		await line("Ghoulflix", { date: ago(59), cents: 1_299 });
		await line("Ghoulflix", { date: ago(30), cents: 1_299 });
		await line("Ghoulflix", { date: ago(1), cents: 1_299 });
		const newSub = async () => (await read("gomez")).flags.find((f) => f.rule === "new-subscription");
		expect(await newSub()).toBeDefined();
		// ... and a much older Ghoulflix line that is marked: it would make the subscription not new if the other rules saw it.
		const older = await line("Ghoulflix", { date: ago(FLAG_HISTORY_DAYS + 30), cents: 1_299 });
		await press("gomez", older, true);
		expect(await markFlag("gomez", older)).toBeDefined();
		expect(await newSub()).toBeDefined();
	});

	test("a plan on a day to come can be marked too", async () => {
		const plan = await line("Moat cleaning plan", { date: addDays(TODAY, 5), status: "planned" });
		await press("gomez", plan, true);
		expect((await markFlag("morticia", plan))?.date).toBe(addDays(TODAY, 5));
	});

	test("a body over 16 KB is a 413, a bad request id or a missing field is a 400, an extra field is a 400", async () => {
		expect((await post("gomez", { entryId: "x".repeat(20_000), marked: true, requestId: "r" })).status).toBe(
			413,
		);
		expect(
			(await refused(await post("gomez", { entryId: "led-001", marked: true, requestId: "short" }))).status,
		).toBe(400);
		expect((await refused(await post("gomez", { entryId: "led-001", requestId: requestId() }))).status).toBe(
			400,
		);
		expect(
			(
				await refused(
					await post("gomez", { entryId: "led-001", marked: true, requestId: requestId(), by: "morticia" }),
				)
			).status,
		).toBe(400);
		expect(
			(await refused(await post("gomez", { entryId: "led-001", marked: "yes", requestId: requestId() })))
				.status,
		).toBe(400);
	});

	test("the log refuses an update, a delete and a replace", async () => {
		await expect(sql("UPDATE entry_flag_marks SET marked = 0")).rejects.toThrow();
		await expect(sql("DELETE FROM entry_flag_marks")).rejects.toThrow();
		await expect(
			sql(
				"INSERT OR REPLACE INTO entry_flag_marks (id, request_id, entry_id, marked, marked_by, requested_at) VALUES (1, 'replace-me-1', 'x', 1, 'gomez', '2026-12-03T15:00:00.000Z')",
			),
		).rejects.toThrow();
	});
});

describe("a line private to someone else: the amount shows, the name does not", () => {
	test("Gomez marks Morticia's private line: she sees the store, he sees the amount and 'this'", async () => {
		const secret = await line("Hemlock Hat Shop", { privateBy: "morticia", cents: 21_000 });
		await press("gomez", secret, true);
		const hers = await markFlag("morticia", secret);
		expect(hers).toMatchObject({ hidden: false, name: "Hemlock Hat Shop" });
		expect(hers?.reason).toBe("Gomez marked Hemlock Hat Shop to look at later.");
		const res = await call("/api/flags", { as: "gomez" });
		const body = flagsViewSchema.parse(await res.json());
		const his = body.flags.find((f) => f.subject.entryIds.includes(secret));
		expect(his).toMatchObject({
			hidden: true,
			amountCents: -21_000,
			reason: "Gomez marked this to look at later.",
		});
		expect(his?.name).toBeUndefined();
		expect(JSON.stringify(body)).not.toContain("Hemlock");
	});

	test("Morticia marks her own private line: Gomez sees an amount and her name, never the store", async () => {
		const secret = await line("Gloom Florist", { privateBy: "morticia", cents: 7_700 });
		await press("morticia", secret, true);
		const his = await markFlag("gomez", secret);
		expect(his).toMatchObject({ hidden: true, reason: "Morticia marked this to look at later." });
		expect(JSON.stringify(await (await call("/api/flags", { as: "gomez" })).json())).not.toContain("Florist");
	});
});

describe("two people press at once", () => {
	test("both mark one line: one mark is written (one row, one audit line, one flag) and the other press is a repeat", async () => {
		const id = await line("Lurch Lawn Care");
		const rows = await count("entry_flag_marks");
		const audits = await count("audit_log", "table_name = 'entry_flag_marks'");
		const answers = await Promise.all([press("gomez", id, true), press("morticia", id, true)]);
		expect(answers.map((a) => (a.kind === "done" ? a.repeat : "refused")).sort()).toEqual([false, true]);
		expect(await count("entry_flag_marks", `entry_id = '${id}' AND marked = 1`)).toBe(1);
		expect(await count("entry_flag_marks")).toBe(rows + 1);
		expect(await count("audit_log", "table_name = 'entry_flag_marks'")).toBe(audits + 1);
		const flags = (await read("gomez")).flags.filter(
			(f) => f.rule === "look-later" && f.subject.entryIds.includes(id),
		);
		expect(flags).toHaveLength(1);
	});

	test("a mark and the same line's It's fine answer are never lost to a second mark: marking twice at once leaves the first flag's id", async () => {
		const id = await line("Pugsley Pogo Sticks");
		await press("gomez", id, true);
		const flag = await markFlag("gomez", id);
		await Promise.all([press("morticia", id, true), press("gomez", id, true)]);
		expect((await markFlag("gomez", id))?.id).toBe(flag?.id);
		expect(await count("entry_flag_marks", `entry_id = '${id}'`)).toBe(1);
	});

	test("both take one mark off: one row is written and the other press is a repeat", async () => {
		const id = await line("Wednesday Wardrobe");
		await press("gomez", id, true);
		const answers = await Promise.all([press("gomez", id, false), press("morticia", id, false)]);
		expect(answers.map((a) => (a.kind === "done" ? a.repeat : "refused")).sort()).toEqual([false, true]);
		expect(await count("entry_flag_marks", `entry_id = '${id}'`)).toBe(2);
		expect(
			await count(
				"audit_log",
				`table_name = 'entry_flag_marks' AND record_id = '${id}' AND action = 'unmark'`,
			),
		).toBe(1);
	});
});

describe("the most marks at once (MR-250)", () => {
	/** Puts marks on fresh lines, straight onto the log, until this many are on. */
	async function fillTo(total: number): Promise<string[]> {
		// Marks left over from the tests above are taken off (straight onto the log) until no more than `total` are on.
		const on = (await read("gomez")).markedEntryIds;
		for (const id of on.slice(total)) {
			await sql(
				`INSERT INTO entry_flag_marks (request_id, entry_id, marked, marked_by, requested_at) VALUES ('cap-off-${id}-${String(on.length)}', '${id}', 0, 'gomez', '2026-12-03T14:30:00.000Z')`,
			);
		}
		const have = Math.min(on.length, total);
		const ids: string[] = [];
		for (let i = have; i < total; i++) {
			const id = await line(`Cap line ${String(i)}`, { cents: 1_000 + i });
			await sql(
				`INSERT INTO entry_flag_marks (request_id, entry_id, marked, marked_by, requested_at) VALUES ('cap-fill-${id}', '${id}', 1, 'gomez', '2026-12-03T14:00:00.000Z')`,
			);
			ids.push(id);
		}
		return ids;
	}

	test("a new mark is refused with words when 90 are on, writes nothing, and taking one off makes room", async () => {
		const filled = await fillTo(90);
		expect((await read("gomez")).markedEntryIds).toHaveLength(90);
		const extra = await line("One too many");
		const rows = await count("entry_flag_marks");
		const audits = await count("audit_log");
		const refusedAnswer = await press("morticia", extra, true);
		expect(refusedAnswer).toEqual({
			kind: "unknown",
			message: "That's the most marks at once (90). Take one off first.",
		});
		expect(MARK_LIMIT_WORDS).toBe(refusedAnswer.kind === "unknown" ? refusedAnswer.message : "");
		expect(await count("entry_flag_marks")).toBe(rows);
		expect(await count("audit_log")).toBe(audits);
		expect((await read("gomez")).markedEntryIds).not.toContain(extra);
		// A line that is already marked is still a repeat, and taking a mark off is never refused.
		const first = filled.at(0);
		if (first === undefined) throw new Error("no line");
		expect(await press("gomez", first, true)).toMatchObject({ kind: "done", marked: true, repeat: true });
		expect(await press("gomez", first, false)).toMatchObject({ kind: "done", marked: false, repeat: false });
		expect(await press("morticia", extra, true)).toMatchObject({ kind: "done", marked: true, repeat: false });
		expect((await read("gomez")).markedEntryIds).toContain(extra);
		// 90 are on again: the next new mark is refused again.
		expect((await press("gomez", first, true)).kind).toBe("unknown");
	});

	test("a mark on a line that was removed does not count toward the 90", async () => {
		await fillTo(90);
		const removed = (await read("gomez")).markedEntryIds.at(0);
		if (removed === undefined) throw new Error("no marked line");
		await sql(`UPDATE entries SET archived_at = '2026-12-03T12:00:00Z' WHERE id = '${removed}'`);
		expect((await read("gomez")).markedEntryIds).toHaveLength(89);
		const next = await line("Room after a removal");
		expect(await press("gomez", next, true)).toMatchObject({ kind: "done", repeat: false });
		expect((await read("gomez")).markedEntryIds).toContain(next);
	});

	test("two new marks at 89 pressed at once: one is written, the other is refused", async () => {
		await fillTo(89);
		const a = await line("Race for the last place A");
		const b = await line("Race for the last place B");
		const answers = await Promise.all([press("gomez", a, true), press("morticia", b, true)]);
		expect(answers.filter((x) => x.kind === "done")).toHaveLength(1);
		expect(answers.filter((x) => x.kind === "unknown")).toHaveLength(1);
		expect((await read("gomez")).markedEntryIds).toHaveLength(90);
		expect(await count("entry_flag_marks", `entry_id IN ('${a}', '${b}') AND marked = 1`)).toBe(1);
	});
});

describe("how many marks are read", () => {
	test("the newest marks are read first, and no more than 90 lines at once", async () => {
		const ids: string[] = [];
		for (let i = 0; i < 95; i++) ids.push(await line(`Bulk line ${String(i)}`, { cents: 1_000 + i }));
		for (const id of ids)
			await sql(
				`INSERT INTO entry_flag_marks (request_id, entry_id, marked, marked_by, requested_at) VALUES ('bulk-${id}', '${id}', 1, 'gomez', '2026-12-03T14:00:00.000Z')`,
			);
		const view = await read("gomez");
		// The newest 90 marks are read, the oldest are left (they would be past the 25 shown anyway).
		expect(view.markedEntryIds).toHaveLength(90);
		expect(view.markedEntryIds).toContain(ids.at(-1));
		expect(view.markedEntryIds).not.toContain(ids.at(0));
		expect(view.flags.length).toBeLessThanOrEqual(25);
	});
});
