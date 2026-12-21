import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { type Reminder } from "@home-budget/core";
import {
	reminderDoneResultSchema,
	reminderRemoveResultSchema,
	reminderSaveResultSchema,
	remindersDataSchema,
} from "@home-budget/core/wire";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 (15:00 UTC, 10:00 in New York).
let made = 0;
const requestId = (): string => `reminder-request-${String(++made).padStart(4, "0")}`;

const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;
const column = async (id: string, name: string): Promise<unknown> =>
	(await env.DB.prepare(`SELECT ${name} AS v FROM reminders WHERE id = ?`).bind(id).first<{ v: unknown }>())
		?.v;

const data = async (as: Who = "gomez") => {
	const res = await call("/api/reminders", { as });
	expect(res.status).toBe(200);
	return remindersDataSchema.parse(await res.json());
};
const reminderOf = async (id: string, as: Who = "gomez"): Promise<Reminder | undefined> =>
	(await data(as)).reminders.find((r) => r.id === id);

const post = (as: Who, body: unknown) => call("/api/reminders", { as, method: "POST", body });
const done = (as: Who, id: string, body: unknown) =>
	call(`/api/reminders/${id}/done`, { as, method: "POST", body });
const remove = (as: Who, id: string, body: unknown) =>
	call(`/api/reminders/${id}/remove`, { as, method: "POST", body });

const body = (over: object = {}) => ({
	requestId: requestId(),
	text: "Cancel the trial",
	date: "2026-12-28",
	...over,
});

const saved = async (as: Who, over: object = {}) => {
	const res = await post(as, body(over));
	expect(res.status).toBe(200);
	return reminderSaveResultSchema.parse(await res.json());
};
const made1 = async (as: Who, over: object = {}): Promise<Reminder> => {
	const answer = await saved(as, over);
	if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
	const found = await reminderOf(answer.id, as);
	if (found === undefined) throw new Error("not listed");
	return found;
};
const basisOf = (r: Reminder): string => JSON.stringify([r.text, r.date, r.done]);

describe("reading the list", () => {
	test("starts empty, says the household's day, and is for both people, never for a stranger", async () => {
		for (const who of ["gomez", "morticia"] as const) {
			expect(await data(who)).toEqual({ today: "2026-12-03", reminders: [] });
		}
		expect((await call("/api/reminders")).status).toBe(401);
		expect((await call("/api/reminders", { method: "POST", body: body() })).status).toBe(401);
		expect(
			(await call("/api/reminders/x/done", { method: "POST", body: { requestId: "a", done: true } })).status,
		).toBe(401);
		expect((await call("/api/reminders/x/remove", { method: "POST", body: { requestId: "a" } })).status).toBe(
			401,
		);
	});
});

describe("saving", () => {
	test("a member adds a reminder: stored, one audit line, and read back by both", async () => {
		const before = { rows: await count("reminders"), audit: await count("audit_log") };
		const r = await made1("morticia", { text: "  Call   the insurance guy ", date: "2026-12-04" });
		expect(r).toEqual({
			id: r.id,
			text: "Call the insurance guy",
			date: "2026-12-04",
			done: false,
			createdBy: "morticia",
		});
		expect(r.id).toMatch(/^reminder-/);
		expect(await count("reminders")).toBe(before.rows + 1);
		expect(await count("audit_log")).toBe(before.audit + 1);
		expect(await reminderOf(r.id, "gomez")).toEqual(r);
		expect(await column(r.id, "notified_at")).toBeNull();
	});

	test("refuses a mistake with core's words and writes nothing", async () => {
		const before = { rows: await count("reminders"), audit: await count("audit_log") };
		const res = await post("gomez", body({ text: " ", date: "2026-12-02" }));
		expect(res.status).toBe(200);
		expect(reminderSaveResultSchema.parse(await res.json())).toMatchObject({
			kind: "refused",
			first: "text",
			errors: { text: "Enter what to remember, like Cancel the trial.", date: "Pick today or a later day." },
		});
		const long = reminderSaveResultSchema.parse(
			await (await post("gomez", body({ text: "x".repeat(201) }))).json(),
		);
		expect(long).toMatchObject({ kind: "refused", errors: { text: "Use at most 200 characters." } });
		expect(await count("reminders")).toBe(before.rows);
		expect(await count("audit_log")).toBe(before.audit);
	});

	test("rejects a body with a field it does not know, or a bad day, before anything is checked", async () => {
		expect((await post("gomez", { ...body(), createdBy: "gomez" })).status).toBe(400);
		expect((await post("gomez", body({ date: "2026-02-30" }))).status).toBe(400);
		expect((await post("gomez", { ...body(), requestId: "" })).status).toBe(400);
	});

	test("a repeat of the press gets the first answer and writes once; another person's repeat or another request is a 409", async () => {
		const b = body({ text: "Once only" });
		const first = reminderSaveResultSchema.parse(await (await post("gomez", b)).json());
		const rows = await count("reminders");
		const audit = await count("audit_log");
		expect(reminderSaveResultSchema.parse(await (await post("gomez", b)).json())).toEqual(first);
		expect(await count("reminders")).toBe(rows);
		expect(await count("audit_log")).toBe(audit);
		expect((await post("morticia", b)).status).toBe(409);
		expect((await post("gomez", { ...b, text: "Something else" })).status).toBe(409);
	});

	test("an edit changes the words and the day, with one audit line, from either person", async () => {
		const r = await made1("morticia", { text: "Old words", date: "2026-12-20" });
		const audit = await count("audit_log");
		const answer = reminderSaveResultSchema.parse(
			await (
				await post("gomez", body({ id: r.id, basis: basisOf(r), text: "New words", date: "2026-12-21" }))
			).json(),
		);
		expect(answer).toEqual({ kind: "saved", id: r.id, change: "edited" });
		expect(await reminderOf(r.id)).toMatchObject({
			text: "New words",
			date: "2026-12-21",
			createdBy: "morticia",
		});
		expect(await count("audit_log")).toBe(audit + 1);
	});

	test("an edit with nothing changed says same and writes nothing; a gone or stale row is an answer", async () => {
		const r = await made1("gomez", { text: "Same words", date: "2026-12-22" });
		const audit = await count("audit_log");
		const same = await post("gomez", body({ id: r.id, basis: basisOf(r), text: r.text, date: r.date }));
		expect(reminderSaveResultSchema.parse(await same.json())).toEqual({
			kind: "saved",
			id: r.id,
			change: "same",
		});
		const stale = await post("gomez", body({ id: r.id, basis: "old", text: "Other", date: r.date }));
		expect(reminderSaveResultSchema.parse(await stale.json())).toMatchObject({ kind: "stale" });
		const gone = await post("gomez", body({ id: "reminder-nope", basis: "x" }));
		expect(reminderSaveResultSchema.parse(await gone.json())).toMatchObject({ kind: "gone" });
		expect(await count("audit_log")).toBe(audit);
		expect(await reminderOf(r.id)).toEqual(r);
	});

	test("changing the day clears the ping mark, changing only the words keeps it", async () => {
		const r = await made1("gomez", { text: "Pinged one", date: "2026-12-03" });
		await env.DB.prepare("UPDATE reminders SET notified_at = '2026-12-03T12:00:00.000Z' WHERE id = ?")
			.bind(r.id)
			.run();
		await post(
			"gomez",
			body({ id: r.id, basis: basisOf(r), text: "Pinged one, reworded", date: "2026-12-03" }),
		);
		expect(await column(r.id, "notified_at")).toBe("2026-12-03T12:00:00.000Z");
		const r2 = await reminderOf(r.id);
		if (r2 === undefined) throw new Error("gone");
		await post("gomez", body({ id: r.id, basis: basisOf(r2), text: r2.text, date: "2026-12-09" }));
		expect(await column(r.id, "notified_at")).toBeNull();
	});
});

describe("ticking off and removing", () => {
	test("either person ticks a reminder off and puts it back; a repeat writes once", async () => {
		const r = await made1("gomez", { text: "Tick me", date: "2026-12-05" });
		const audit = await count("audit_log");
		const b = { requestId: requestId(), done: true };
		const first = reminderDoneResultSchema.parse(await (await done("morticia", r.id, b)).json());
		expect(first).toEqual({ kind: "done", done: true, changed: true });
		expect((await reminderOf(r.id))?.done).toBe(true);
		expect(await column(r.id, "done_at")).toBe("2026-12-03T15:00:00.000Z");
		expect(reminderDoneResultSchema.parse(await (await done("morticia", r.id, b)).json())).toEqual(first);
		expect(await count("audit_log")).toBe(audit + 1);
		// Ticking what is ticked is fine and writes nothing.
		const again = await done("gomez", r.id, { requestId: requestId(), done: true });
		expect(reminderDoneResultSchema.parse(await again.json())).toEqual({
			kind: "done",
			done: true,
			changed: false,
		});
		expect(await count("audit_log")).toBe(audit + 1);
		const back = await done("gomez", r.id, { requestId: requestId(), done: false });
		expect(reminderDoneResultSchema.parse(await back.json())).toEqual({
			kind: "done",
			done: false,
			changed: true,
		});
		expect((await reminderOf(r.id))?.done).toBe(false);
		expect(await column(r.id, "done_at")).toBeNull();
		expect(await count("audit_log")).toBe(audit + 2);
	});

	test("a tick on a row that isn't there is gone; the same id for another request is a 409", async () => {
		const gone = await done("gomez", "reminder-nope", { requestId: requestId(), done: true });
		expect(reminderDoneResultSchema.parse(await gone.json())).toMatchObject({ kind: "gone" });
		const r = await made1("gomez", { text: "Another", date: "2026-12-06" });
		const b = { requestId: requestId(), done: true };
		await done("gomez", r.id, b);
		expect((await done("gomez", r.id, { ...b, done: false })).status).toBe(409);
		expect((await done("morticia", r.id, b)).status).toBe(409);
		expect((await done("gomez", r.id, { ...b, extra: 1 })).status).toBe(400);
	});

	test("either person removes (archives) a reminder: off the list, the row stays, one audit line", async () => {
		const r = await made1("gomez", { text: "Remove me", date: "2026-12-07" });
		const rows = await count("reminders");
		const audit = await count("audit_log");
		const b = { requestId: requestId() };
		const answer = reminderRemoveResultSchema.parse(await (await remove("morticia", r.id, b)).json());
		expect(answer).toEqual({ kind: "removed" });
		expect(await reminderOf(r.id)).toBeUndefined();
		expect(await count("reminders")).toBe(rows);
		expect(await column(r.id, "archived_at")).toBe("2026-12-03T15:00:00.000Z");
		expect(await count("audit_log")).toBe(audit + 1);
		expect(reminderRemoveResultSchema.parse(await (await remove("morticia", r.id, b)).json())).toEqual(
			answer,
		);
		expect(await count("audit_log")).toBe(audit + 1);
		const again = await remove("gomez", r.id, { requestId: requestId() });
		expect(reminderRemoveResultSchema.parse(await again.json())).toMatchObject({ kind: "gone" });
		// A removed reminder can't be ticked or changed.
		const tick = await done("gomez", r.id, { requestId: requestId(), done: true });
		expect(reminderDoneResultSchema.parse(await tick.json())).toMatchObject({ kind: "gone" });
	});

	test("the audit lines never hold the reminder's words as a field of their own", async () => {
		const r = await made1("gomez", { text: "Secretive words", date: "2026-12-08" });
		const { results } = await env.DB.prepare(
			"SELECT before, after FROM audit_log WHERE table_name = 'reminders' AND record_id = ?",
		)
			.bind(r.id)
			.all<{ before: string | null; after: string }>();
		for (const line of results) {
			const after: unknown = JSON.parse(line.after);
			expect(after).not.toHaveProperty("text");
			expect(line.before).toBeNull();
		}
	});

	test("a malformed id or body is refused up front", async () => {
		const res = await remove("gomez", "x".repeat(200), { requestId: requestId() });
		expect(res.status).toBe(400);
		await refused(res);
	});
});
