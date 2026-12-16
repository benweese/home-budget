import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { LINE_NOTE_MAX, LINE_NOTE_WORDS } from "@home-budget/core";
import { ledgerSnapshotSchema, lineNoteAnswerSchema } from "@home-budget/core/wire";
import { parseIsoDate } from "@home-budget/core";
import { createDb } from "../../src/db/index.ts";
import { persistUserNote } from "../../src/api/ledger-writes.ts";
import { NOW, call, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// A person's note on a line (MR-270 to MR-272). The seed's today is Thu 2026-12-03.
let n = 0;
async function line(
	note: string,
	over: {
		status?: string;
		source?: string;
		confirmed?: boolean;
		privateBy?: string;
		archived?: boolean;
	} = {},
): Promise<string> {
	n += 1;
	const id = `note-test-${String(n).padStart(3, "0")}`;
	const status = over.status ?? "posted";
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, archived_at, created_at, updated_at)
		 VALUES ('${id}', '2026-12-02', -1250, '${status}', '${over.source ?? "bank"}', ${String(over.confirmed === false ? 0 : status === "posted" ? 1 : 0)}, '${note}', 'gomez', NULL, ${over.privateBy === undefined ? "NULL" : `'${over.privateBy}'`}, ${over.archived === true ? "'2026-12-02T12:00:00Z'" : "NULL"}, '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
	);
	return id;
}

let counter = 0;
const requestId = (): string => `note-request-${String((counter += 1)).padStart(4, "0")}`;
const put = (as: Who, id: string, note: string, rid = requestId()) =>
	call(`/api/ledger/transactions/${id}/note`, { as, method: "POST", body: { note, requestId: rid } });
const press = async (as: Who, id: string, note: string, rid?: string) => {
	const res = await put(as, id, note, rid);
	expect(res.status).toBe(200);
	return lineNoteAnswerSchema.parse(await res.json());
};
const count = async (table: string, where = "1 = 1"): Promise<number> =>
	Number((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).all()).results.at(0)?.n);
const row = async (id: string) =>
	(await env.DB.prepare("SELECT * FROM entries WHERE id = ?").bind(id).all()).results.at(0);
const factsOf = async (as: Who, id: string) => {
	const res = await call("/api/snapshot/ledger", { as });
	const snapshot = ledgerSnapshotSchema.parse(await res.json());
	return snapshot.entryFacts.find((f) => f.entryId === id);
};

describe("POST /api/ledger/transactions/:id/note", () => {
	test("the Admin and the Member each write a note on a locked bank line; the line itself is untouched", async () => {
		const id = await line("Gloom Coffee");
		const before = await row(id);
		const audits = await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`);
		expect(await press("gomez", id, "Team coffee #xmas")).toEqual({
			ok: true,
			note: "Team coffee #xmas",
			repeat: false,
			message: LINE_NOTE_WORDS.saved,
		});
		expect(await press("morticia", id, "Team coffee, paid back")).toMatchObject({ ok: true, repeat: false });
		const after = await row(id);
		expect(after).toMatchObject({
			user_note: "Team coffee, paid back",
			note: "Gloom Coffee",
			amount_cents: -1250,
			status: "posted",
			confirmed: 1,
			// Not even the line's version moves: an Undo of an earlier edit stays good.
			updated_at: before?.updated_at,
		});
		expect(await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`)).toBe(
			audits + 2,
		);
	});

	test("the audit line says who and when and never what the note said", async () => {
		const id = await line("Audit Cafe");
		await press("morticia", id, "Secret plan for the garden");
		const lines = (
			await env.DB.prepare(
				"SELECT actor_id, at, action, after FROM audit_log WHERE table_name = 'entry_user_note' AND record_id = ?",
			)
				.bind(id)
				.all()
		).results;
		expect(lines).toHaveLength(1);
		expect(lines.at(0)).toMatchObject({ actor_id: "morticia", action: "note" });
		expect(String(lines.at(0)?.at)).toMatch(/^2026-12-03T15:00:00/);
		expect(String(lines.at(0)?.after)).not.toContain("garden");
	});

	test("the note shows in the Ledger snapshot for both, and reading it never changes the line's name", async () => {
		const id = await line("Raven Roost");
		await press("gomez", id, "Birthday lunch");
		expect((await factsOf("morticia", id))?.userNote).toBe("Birthday lunch");
		expect((await factsOf("gomez", id))?.userNote).toBe("Birthday lunch");
	});

	test("an empty note takes it off; the same note again writes nothing", async () => {
		const id = await line("Take Off Cafe");
		await press("gomez", id, "First");
		const audits = await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`);
		expect(await press("gomez", id, " First ")).toEqual({
			ok: true,
			note: "First",
			repeat: true,
			message: LINE_NOTE_WORDS.same,
		});
		expect(await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`)).toBe(audits);
		expect(await press("morticia", id, "  ")).toMatchObject({
			ok: true,
			note: "",
			repeat: false,
			message: LINE_NOTE_WORDS.cleared,
		});
		expect((await row(id))?.user_note).toBeNull();
	});

	test("a retry of one press writes once and gets the first answer", async () => {
		const id = await line("Retry Cafe");
		const rid = requestId();
		const first = await press("gomez", id, "Once", rid);
		const audits = await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`);
		expect(await press("gomez", id, "Twice", rid)).toEqual(first);
		expect((await row(id))?.user_note).toBe("Once");
		expect(await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`)).toBe(audits);
		// Another person may not reuse it.
		expect((await put("morticia", id, "Mine", rid)).status).toBe(409);
	});

	test("the longest note is kept and one more character is refused with words, writing nothing", async () => {
		const id = await line("Long Cafe");
		expect(await press("gomez", id, "a".repeat(LINE_NOTE_MAX))).toMatchObject({ ok: true });
		const audits = await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`);
		expect(await press("gomez", id, "b".repeat(LINE_NOTE_MAX + 1))).toEqual({
			ok: false,
			message: LINE_NOTE_WORDS.tooLong,
		});
		expect((await row(id))?.user_note).toBe("a".repeat(LINE_NOTE_MAX));
		expect(await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`)).toBe(audits);
		// A body far too long is a validation error, not a write.
		expect((await put("gomez", id, "c".repeat(LINE_NOTE_MAX * 4 + 1))).status).toBe(400);
	});

	test("a line private to someone else takes no note from the other person; the person who made it private may", async () => {
		const id = await line("Surprise gift", { source: "typed", status: "charged", privateBy: "gomez" });
		expect(await press("morticia", id, "Peeking")).toEqual({
			ok: false,
			message: LINE_NOTE_WORDS.privateLine,
		});
		expect((await row(id))?.user_note).toBeNull();
		expect(await press("gomez", id, "For the anniversary")).toMatchObject({ ok: true });
		expect(await factsOf("morticia", id)).not.toHaveProperty("userNote");
		expect((await factsOf("gomez", id))?.userNote).toBe("For the anniversary");
	});

	test("a missing or removed line is words, not an error", async () => {
		expect(await press("gomez", "no-such-line", "Hello")).toEqual({
			ok: false,
			message: LINE_NOTE_WORDS.notThere,
		});
		const gone = await line("Archived Cafe", { archived: true });
		expect(await press("gomez", gone, "Hello")).toEqual({ ok: false, message: LINE_NOTE_WORDS.notThere });
	});

	test("nobody signed in is refused", async () => {
		const id = await line("Door Cafe");
		expect((await put("nobody", id, "Hello")).status).toBe(401);
	});

	test("two people at once: a write that read an older note loses, writes nothing and leaves no audit line", async () => {
		const id = await line("Race Cafe");
		await press("gomez", id, "First");
		const audits = await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`);
		const rid = requestId();
		const won = await persistUserNote(createDb(env.DB), {
			requestId: rid,
			viewer: { id: "morticia", name: "Morticia", role: "member" },
			clock: {
				now: new Date(NOW),
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/New_York",
				overridden: true,
			},
			entryId: id,
			was: "",
			note: "Late",
			answer: { ok: true, note: "Late", repeat: false, message: LINE_NOTE_WORDS.saved },
		});
		expect(won).toBe(false);
		expect((await row(id))?.user_note).toBe("First");
		expect(await count("audit_log", `table_name = 'entry_user_note' AND record_id = '${id}'`)).toBe(audits);
		expect(await count("ledger_work", `key = 'request:${rid}'`)).toBe(0);
	});

	test("a bank pull that rewrites the line's name leaves the person's note alone", async () => {
		const id = await line("BANK TEXT 123");
		await press("gomez", id, "Kept through the pull");
		// What reconcile does to a line it matched: the name and the bank's amount change, columns it names one by one.
		await sql(`UPDATE entries SET note = 'Gloom Coffee', amount_cents = -1300 WHERE id = '${id}'`);
		expect(await row(id)).toMatchObject({ note: "Gloom Coffee", user_note: "Kept through the pull" });
	});
});
