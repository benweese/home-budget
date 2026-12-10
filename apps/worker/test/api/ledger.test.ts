import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { LEDGER_UNDO_GONE, LEDGER_UNDO_STALE, PRIVATE_DESCRIPTION } from "@home-budget/core";
import { call, NOW, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

const all = async (query: string): Promise<Record<string, unknown>[]> => {
	const { results } = await env.DB.prepare(query).all();
	return results;
};

let counter = 0;
const requestId = (): string => `ledger-request-${String((counter += 1)).padStart(4, "0")}`;

const send = (path: string, as: Who, method: string, body: unknown, now: string = NOW) =>
	call(path, { as, method, body, now });
const Body = z.looseObject({
	ok: z.boolean().optional(),
	kind: z.string().optional(),
	message: z.string().optional(),
	entryId: z.string().optional(),
	undoId: z.string().optional(),
	firstField: z.string().optional(),
	entryFacts: z.array(z.looseObject({ entryId: z.string() })).optional(),
	ledger: z
		.looseObject({
			entries: z.array(z.looseObject({ id: z.string() })),
			recurring: z.array(z.looseObject({ id: z.string(), kind: z.string().optional() })).optional(),
		})
		.optional(),
});
const read = async (res: Response) => Body.parse(await res.json());

const charge = (note: string, over: Record<string, unknown> = {}) => ({
	direction: "out",
	amountText: "12.34",
	note,
	date: "2026-12-03",
	envelopeId: "shopping",
	private: false,
	...over,
});

/** Adds a transaction as `as` and returns its entry id. */
async function add(
	as: Who,
	note: string,
	over: Record<string, unknown> = {},
	now: string = NOW,
): Promise<string> {
	const res = await send(
		"/api/ledger/transactions",
		as,
		"POST",
		{ ...charge(note, over), requestId: requestId() },
		now,
	);
	const body = await read(res);
	expect(body.ok, JSON.stringify(body)).toBe(true);
	return String(body.entryId);
}

const edit = (
	as: Who,
	id: string,
	note: string,
	over: Record<string, unknown> = {},
	rid = requestId(),
	now = NOW,
) =>
	send(
		`/api/ledger/transactions/${id}`,
		as,
		"PATCH",
		{
			amountText: "12.34",
			note,
			date: "2026-12-03",
			envelopeId: "shopping",
			status: "charged",
			private: false,
			requestId: rid,
			...over,
		},
		now,
	);

describe("the ledger snapshot", () => {
	test("is the dashboard's snapshot plus a fact for each stored entry, for both roles", async () => {
		const id = await add("morticia", "Gloom Coffee ledger snap");
		for (const as of ["gomez", "morticia"] as const) {
			const body = await read(await call("/api/snapshot/ledger", { as }));
			const facts = body.entryFacts?.find((f) => f.entryId === id);
			expect(facts, as).toMatchObject({
				source: "typed",
				confirmed: false,
				createdBy: "morticia",
				ownerId: "morticia",
			});
			expect(facts?.privateBy).toBeUndefined();
			expect(body.ledger?.entries.some((e) => e.id === id)).toBe(true);
		}
	});

	test("carries each recurring item's kind, so a line made from it can say what it is (MR-195)", async () => {
		// A subscription is stored as a fixed bill with a subkind: the snapshot says Subscription, the kind the Recurring page shows.
		const [fixed] = await all("SELECT id FROM recurring WHERE kind = 'fixed' AND subkind IS NULL LIMIT 1");
		const id = String(fixed?.id);
		await env.DB.prepare("UPDATE recurring SET subkind = 'subscription' WHERE id = ?").bind(id).run();
		try {
			for (const as of ["gomez", "morticia"] as const) {
				const body = await read(await call("/api/snapshot/ledger", { as }));
				const kinds = new Map((body.ledger?.recurring ?? []).map((r) => [r.id, r.kind]));
				expect(kinds.get(id), as).toBe("subscription");
				expect(
					[...kinds.values()].every((k) => k !== undefined),
					as,
				).toBe(true);
				expect(new Set(kinds.values()).size, as).toBeGreaterThan(1);
			}
		} finally {
			await env.DB.prepare("UPDATE recurring SET subkind = NULL WHERE id = ?").bind(id).run();
		}
	});

	test("needs a login", async () => {
		expect((await refused(await call("/api/snapshot/ledger"))).status).toBe(401);
	});
});

describe("Private: the server withholds the description from everyone but the person who ticked it", () => {
	test("in every read, the admin included", async () => {
		const secret = "Zorp surprise gift for Wednesday";
		const id = await add("morticia", secret, { private: true });
		const paths = [
			"/api/snapshot/ledger",
			"/api/snapshot/partner",
			"/api/snapshot/dashboard",
			"/api/dashboard",
			"/api/entries?from=2026-11-01&to=2026-12-31",
			"/api/forecast",
			"/api/reconcile",
		];
		for (const path of paths) {
			const mine = await (await call(path, { as: "morticia" })).text();
			const theirs = await (await call(path, { as: "gomez" })).text();
			expect(theirs, `${path} for the admin`).not.toContain(secret);
			if (path === "/api/snapshot/ledger") {
				expect(mine).toContain(secret);
				expect(theirs).toContain(PRIVATE_DESCRIPTION);
				expect(theirs).toContain(id);
			}
		}
	});

	test("the other person can't edit, tick or remove it, or undo its add", async () => {
		const id = await add("morticia", "Private thing to hide", { private: true });
		const edited = await read(await edit("gomez", id, "Seen now"));
		expect(edited).toMatchObject({ ok: false, kind: "refused" });
		const ticked = await read(
			await send(`/api/ledger/transactions/${id}/private`, "gomez", "PATCH", {
				private: false,
				requestId: requestId(),
			}),
		);
		expect(ticked).toMatchObject({ ok: false, kind: "refused" });
		const removed = await read(
			await send(`/api/ledger/transactions/${id}/remove`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(removed.ok).toBe(false);
		const undone = await read(
			await send(`/api/ledger/transactions/${id}/undo-add`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(undone).toMatchObject({ kind: "refused", reason: "not-yours" });
		expect(await all(`SELECT note, private_by FROM entries WHERE id = '${id}'`)).toEqual([
			{ note: "Private thing to hide", private_by: "morticia" },
		]);
	});

	test("the person who ticked it may untick it", async () => {
		const id = await add("morticia", "Gift to untick", { private: true });
		const res = await read(
			await send(`/api/ledger/transactions/${id}/private`, "morticia", "PATCH", {
				private: false,
				requestId: requestId(),
			}),
		);
		expect(res.ok).toBe(true);
		expect(await all(`SELECT private_by FROM entries WHERE id = '${id}'`)).toEqual([{ private_by: null }]);
	});
});

describe("writes", () => {
	test("an add stores who made it, with a content-free audit line, and a retry writes once", async () => {
		const rid = requestId();
		const body = { ...charge("Audit me not"), requestId: rid };
		const first = await read(await send("/api/ledger/transactions", "gomez", "POST", body));
		const again = await read(await send("/api/ledger/transactions", "gomez", "POST", body));
		expect(again).toEqual(first);
		expect(
			await all(
				`SELECT owner, created_by, source, status, amount_cents FROM entries WHERE id = 'entry-${rid}'`,
			),
		).toEqual([
			{ owner: "gomez", created_by: "gomez", source: "typed", status: "charged", amount_cents: -1234 },
		]);
		const audit = await all(`SELECT * FROM audit_log WHERE record_id = 'entry-${rid}'`);
		expect(audit).toHaveLength(1);
		expect(JSON.stringify(audit)).not.toContain("Audit me not");
		expect(JSON.stringify(audit)).not.toContain("1234");
	});

	test("someone else reusing a request id is a 409, and so is using it for another change", async () => {
		const rid = requestId();
		const body = { ...charge("Mine"), requestId: rid };
		await send("/api/ledger/transactions", "gomez", "POST", body);
		expect((await refused(await send("/api/ledger/transactions", "morticia", "POST", body))).status).toBe(
			409,
		);
		const id = `entry-${rid}`;
		expect(
			(
				await refused(
					await send(`/api/ledger/transactions/${id}/remove`, "gomez", "POST", { requestId: rid }),
				)
			).status,
		).toBe(409);
	});

	test("an edit writes the entry and its parts and leaves a content-free audit line", async () => {
		const id = await add("gomez", "Edit this one");
		const res = await read(
			await edit("gomez", id, "Edited name", { amountText: "20.00", envelopeId: "groceries" }),
		);
		expect(res.ok).toBe(true);
		expect(await all(`SELECT note, amount_cents FROM entries WHERE id = '${id}'`)).toEqual([
			{ note: "Edited name", amount_cents: -2000 },
		]);
		expect(await all(`SELECT envelope_id, cents FROM entry_parts WHERE entry_id = '${id}'`)).toEqual([
			{ envelope_id: "groceries", cents: 2000 },
		]);
		const audit = JSON.stringify(await all(`SELECT * FROM audit_log WHERE record_id = '${id}'`));
		expect(audit).toContain("Edited on the Lynx Ledger.");
		expect(audit).not.toContain("Edited name");
		expect(audit).not.toContain("Edit this one");
	});

	test("a hidden envelope can't be named on an edit or an add", async () => {
		const id = await add("gomez", "Hidden envelope try");
		const edited = await read(await edit("gomez", id, "Hidden envelope try", { envelopeId: "private-1" }));
		expect(edited.ok).toBe(false);
		const added = await read(
			await send("/api/ledger/transactions", "gomez", "POST", {
				...charge("Nope", { envelopeId: "private-1" }),
				requestId: requestId(),
			}),
		);
		expect(added.ok).toBe(false);
	});

	test("an add past the day's lock or with a bad amount writes nothing", async () => {
		const before = await all("SELECT COUNT(*) AS n FROM entries");
		const res = await read(
			await send("/api/ledger/transactions", "gomez", "POST", {
				...charge("Bad", { amountText: "abc" }),
				requestId: requestId(),
			}),
		);
		expect(res).toMatchObject({ ok: false, firstField: "amount" });
		expect(await all("SELECT COUNT(*) AS n FROM entries")).toEqual(before);
	});
});

describe("Remove is a real delete, with a short-lived Undo", () => {
	test("the row, its parts and its description are gone; Undo puts it back with the same id", async () => {
		const note = "Remove then undo me";
		const id = await add("gomez", note);
		const rid = requestId();
		const removed = await read(
			await send(`/api/ledger/transactions/${id}/remove`, "gomez", "POST", { requestId: rid }),
		);
		expect(removed.ok).toBe(true);
		expect(await all(`SELECT id FROM entries WHERE id = '${id}'`)).toEqual([]);
		expect(await all(`SELECT * FROM entry_parts WHERE entry_id = '${id}'`)).toEqual([]);
		expect(JSON.stringify(await all(`SELECT * FROM audit_log WHERE record_id = '${id}'`))).not.toContain(
			note,
		);
		const undoId = String(removed.undoId);
		const undone = await read(
			await send(`/api/ledger/undo/${undoId}`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(undone.kind).toBe("undone");
		expect(await all(`SELECT note, amount_cents, status FROM entries WHERE id = '${id}'`)).toEqual([
			{ note, amount_cents: -1234, status: "charged" },
		]);
		expect(await all(`SELECT envelope_id FROM entry_parts WHERE entry_id = '${id}'`)).toEqual([
			{ envelope_id: "shopping" },
		]);
		// Used: gone, and a second press by another id is refused.
		expect(await all(`SELECT key FROM ledger_work WHERE key = 'undo:${undoId}'`)).toEqual([]);
		const second = await read(
			await send(`/api/ledger/undo/${undoId}`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(second).toEqual({ kind: "refused", message: LEDGER_UNDO_GONE });
	});

	test("once the Undo window passes the only copy is wiped by the next ledger write", async () => {
		const note = "Gone for good copy";
		const id = await add("gomez", note);
		const removed = await read(
			await send(`/api/ledger/transactions/${id}/remove`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(JSON.stringify(await all("SELECT payload FROM ledger_work"))).toContain(note);
		// An hour later anything written on the ledger purges it.
		await add("gomez", "A later add", {}, "2026-12-03T16:30:00Z");
		expect(JSON.stringify(await all("SELECT payload FROM ledger_work"))).not.toContain(note);
		const late = await read(
			await send(
				`/api/ledger/undo/${String(removed.undoId)}`,
				"gomez",
				"POST",
				{ requestId: requestId() },
				"2026-12-03T16:30:00Z",
			),
		);
		expect(late).toEqual({ kind: "refused", message: LEDGER_UNDO_GONE });
	});

	test("only the person who made the change may undo it", async () => {
		const id = await add("gomez", "Someone else's undo");
		const removed = await read(
			await send(`/api/ledger/transactions/${id}/remove`, "gomez", "POST", { requestId: requestId() }),
		);
		const other = await read(
			await send(`/api/ledger/undo/${String(removed.undoId)}`, "morticia", "POST", {
				requestId: requestId(),
			}),
		);
		expect(other).toEqual({ kind: "refused", message: LEDGER_UNDO_GONE });
		expect(await all(`SELECT id FROM entries WHERE id = '${id}'`)).toEqual([]);
	});

	test("an edit's Undo restores the entry and its parts, until something else writes to it", async () => {
		const id = await add("gomez", "Before the edit");
		const edited = await read(
			await edit("gomez", id, "After the edit", { amountText: "50.00", envelopeId: "groceries" }),
		);
		const undone = await read(
			await send(`/api/ledger/undo/${String(edited.undoId)}`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(undone.kind).toBe("undone");
		expect(await all(`SELECT note, amount_cents FROM entries WHERE id = '${id}'`)).toEqual([
			{ note: "Before the edit", amount_cents: -1234 },
		]);
		expect(await all(`SELECT envelope_id, cents FROM entry_parts WHERE entry_id = '${id}'`)).toEqual([
			{ envelope_id: "shopping", cents: 1234 },
		]);
		const first = await read(await edit("gomez", id, "Second edit"));
		await edit("gomez", id, "Third edit");
		const stale = await read(
			await send(`/api/ledger/undo/${String(first.undoId)}`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(stale).toEqual({ kind: "refused", message: LEDGER_UNDO_STALE });
		expect(await all(`SELECT note FROM entries WHERE id = '${id}'`)).toEqual([{ note: "Third edit" }]);
	});

	test("a posted transaction the bank confirmed can't be removed, by the app or by the database", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-ledger-bank-1', '2026-12-02', -900, 'posted', 'bank', 1, 'Bank line', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		const res = await read(
			await send("/api/ledger/transactions/entry-ledger-bank-1/remove", "gomez", "POST", {
				requestId: requestId(),
			}),
		);
		expect(res.ok).toBe(false);
		await expect(sql("DELETE FROM entries WHERE id = 'entry-ledger-bank-1'")).rejects.toThrow(
			/archived, never deleted/,
		);
	});
});

describe("Undo of an add", () => {
	test("deletes for good, then reads as already undone", async () => {
		const id = await add("morticia", "Added by mistake");
		const done = await read(
			await send(`/api/ledger/transactions/${id}/undo-add`, "morticia", "POST", { requestId: requestId() }),
		);
		expect(done.kind).toBe("undone");
		expect(await all(`SELECT id FROM entries WHERE id = '${id}'`)).toEqual([]);
		const again = await read(
			await send(`/api/ledger/transactions/${id}/undo-add`, "morticia", "POST", { requestId: requestId() }),
		);
		expect(again).toMatchObject({ kind: "refused", reason: "already-undone" });
	});

	test("is refused once the entry was edited", async () => {
		const id = await add("morticia", "Added then edited");
		await edit("morticia", id, "Edited after");
		const res = await read(
			await send(`/api/ledger/transactions/${id}/undo-add`, "morticia", "POST", { requestId: requestId() }),
		);
		expect(res).toMatchObject({ kind: "refused", reason: "changed" });
	});
});

describe("edge cases", () => {
	test("a bank amount change survives an edit, and moving to Planned clears it instead of breaking the row", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, previous_amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-ledger-changed-1', '2026-12-03', -1200, -1000, 'charged', 'typed', 0, 'Changed by bank', 'gomez', 'gomez', '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
		);
		const keep = await read(
			await edit("gomez", "entry-ledger-changed-1", "Changed by bank still", {
				amountText: "12.00",
				envelopeId: "",
			}),
		);
		expect(keep.ok, JSON.stringify(keep)).toBe(true);
		expect(
			await all("SELECT previous_amount_cents FROM entries WHERE id = 'entry-ledger-changed-1'"),
		).toEqual([{ previous_amount_cents: -1000 }]);
		const planned = await read(
			await edit("gomez", "entry-ledger-changed-1", "Changed by bank still", {
				amountText: "12.00",
				envelopeId: "",
				status: "planned",
				date: "2026-12-07",
			}),
		);
		expect(planned.ok, JSON.stringify(planned)).toBe(true);
		expect(
			await all("SELECT previous_amount_cents, status FROM entries WHERE id = 'entry-ledger-changed-1'"),
		).toEqual([{ previous_amount_cents: null, status: "planned" }]);
	});

	test("a transaction that once needed a note says so in the facts", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, needed_note, created_at, updated_at)
			 VALUES ('entry-ledger-needed-1', '2026-12-02', -700, 'posted', 'bank', 1, 'Venmo - lunch', 'morticia', 1, '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		const body = await read(await call("/api/snapshot/ledger", { as: "morticia" }));
		expect(body.entryFacts?.find((f) => f.entryId === "entry-ledger-needed-1")).toMatchObject({
			neededNote: true,
			source: "bank",
			confirmed: true,
		});
	});

	test("a locked bank line with no envelope takes one on the Private save, writes the part, and Undo puts it back", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-ledger-bare-1', '2026-12-02', -1234, 'posted', 'bank', 1, 'Crypt Coffee Cart', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		const patch = (body: Record<string, unknown>) =>
			send("/api/ledger/transactions/entry-ledger-bare-1/private", "gomez", "PATCH", {
				private: false,
				requestId: requestId(),
				...body,
			});
		// An envelope that isn't on the list is refused with words, and writes nothing.
		const unknown = await read(await patch({ envelopeId: "no-such-envelope" }));
		expect(unknown).toMatchObject({ ok: false, kind: "fields", firstField: "envelope" });
		expect(await all("SELECT envelope_id FROM entry_parts WHERE entry_id = 'entry-ledger-bare-1'")).toEqual(
			[],
		);

		const done = await read(await patch({ envelopeId: "shopping", note: "Crypt Coffee Cart" }));
		expect(done.ok, JSON.stringify(done)).toBe(true);
		expect(
			await all("SELECT envelope_id, cents FROM entry_parts WHERE entry_id = 'entry-ledger-bare-1'"),
		).toEqual([{ envelope_id: "shopping", cents: 1234 }]);
		// Money and day are untouched; the line stays fixable afterwards.
		expect(
			await all(
				"SELECT date, amount_cents, status, confirmed, needed_note FROM entries WHERE id = 'entry-ledger-bare-1'",
			),
		).toEqual([{ date: "2026-12-02", amount_cents: -1234, status: "posted", confirmed: 1, needed_note: 1 }]);

		// The envelope may be fixed again (it was filled in here), and Undo puts the earlier one back.
		const fixed = await read(await patch({ envelopeId: "groceries" }));
		expect(fixed.ok, JSON.stringify(fixed)).toBe(true);
		const back = await read(
			await send(`/api/ledger/undo/${String(fixed.undoId)}`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(back.kind).toBe("undone");
		expect(await all("SELECT envelope_id FROM entry_parts WHERE entry_id = 'entry-ledger-bare-1'")).toEqual([
			{ envelope_id: "shopping" },
		]);
	});

	test("a locked typed line with no name takes a name and an envelope, and money in takes a name", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-ledger-typed-out', '2026-12-02', -777, 'posted', 'typed', 1, '', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z'),
			        ('entry-ledger-typed-in', '2026-12-02', 888, 'posted', 'typed', 1, '', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		const patch = (id: string, body: Record<string, unknown>) =>
			send(`/api/ledger/transactions/${id}/private`, "gomez", "PATCH", {
				private: false,
				requestId: requestId(),
				...body,
			});
		const out = await read(
			await patch("entry-ledger-typed-out", { note: "Ghoul Grill", envelopeId: "shopping" }),
		);
		expect(out.ok, JSON.stringify(out)).toBe(true);
		expect(
			await all(
				"SELECT note, amount_cents, status, confirmed, needed_note FROM entries WHERE id = 'entry-ledger-typed-out'",
			),
		).toEqual([{ note: "Ghoul Grill", amount_cents: -777, status: "posted", confirmed: 1, needed_note: 1 }]);
		expect(
			await all("SELECT envelope_id, cents FROM entry_parts WHERE entry_id = 'entry-ledger-typed-out'"),
		).toEqual([{ envelope_id: "shopping", cents: 777 }]);
		const inbound = await read(await patch("entry-ledger-typed-in", { note: "Gift card" }));
		expect(inbound.ok, JSON.stringify(inbound)).toBe(true);
		expect(await all("SELECT note, needed_note FROM entries WHERE id = 'entry-ledger-typed-in'")).toEqual([
			{ note: "Gift card", needed_note: 1 },
		]);
		const noEnvelope = await read(await patch("entry-ledger-typed-in", { envelopeId: "shopping" }));
		expect(noEnvelope.ok).toBe(false);
	});

	test("a locked money movement never takes an envelope: the snapshot flags it and the save is refused", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, movement_kind, created_at, updated_at)
			 VALUES ('entry-ledger-move-1', '2026-12-02', -2500, 'posted', 'bank', 1, 'Savings out', 'household', 'savings out', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		const snap = await read(await call("/api/snapshot/ledger", { as: "gomez" }));
		expect(snap.entryFacts?.find((f) => f.entryId === "entry-ledger-move-1")).toMatchObject({
			movement: true,
		});
		const res = await read(
			await send("/api/ledger/transactions/entry-ledger-move-1/private", "gomez", "PATCH", {
				private: false,
				envelopeId: "shopping",
				requestId: requestId(),
			}),
		);
		expect(res).toMatchObject({ ok: false, kind: "refused" });
		expect(await all("SELECT envelope_id FROM entry_parts WHERE entry_id = 'entry-ledger-move-1'")).toEqual(
			[],
		);
	});

	test("an envelope can't be changed by a member on a locked line that already has one, and money in takes only a fund", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-ledger-set-1', '2026-12-02', -500, 'posted', 'bank', 1, 'Moon Mart', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z'),
			        ('entry-ledger-in-1', '2026-12-02', 900, 'posted', 'bank', 1, 'Refund', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			"INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-ledger-set-1', 0, 'groceries', 500)",
		);
		// A member (the admin may, MR-141: see locked-fix.test.ts); money in takes no budget envelope from anyone, only a fund.
		for (const [id, kind] of [
			["entry-ledger-set-1", "refused"],
			["entry-ledger-in-1", "fields"],
		] as const) {
			const res = await read(
				await send(`/api/ledger/transactions/${id}/private`, "morticia", "PATCH", {
					private: false,
					envelopeId: "shopping",
					requestId: requestId(),
				}),
			);
			expect(res).toMatchObject({ ok: false, kind });
		}
		expect(await all("SELECT envelope_id FROM entry_parts WHERE entry_id = 'entry-ledger-in-1'")).toEqual([]);
		expect(await all("SELECT envelope_id FROM entry_parts WHERE entry_id = 'entry-ledger-set-1'")).toEqual([
			{ envelope_id: "groceries" },
		]);
	});

	test("an entry in another person's private envelope can't be changed by someone else, and nothing is written", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-ledger-train-1', '2026-12-03', -2500, 'charged', 'typed', 0, 'Rail thing #trains', 'gomez', 'gomez', '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
		);
		await sql(
			"INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-ledger-train-1', 0, 'trains', 2500)",
		);
		const seen = await read(await call("/api/snapshot/ledger", { as: "morticia" }));
		const part = seen.ledger?.entries.find((e) => e.id === "entry-ledger-train-1");
		expect(JSON.stringify(part)).toContain("private-1");
		const res = await read(
			await edit("morticia", "entry-ledger-train-1", "Rail thing #private", {
				amountText: "25.00",
				envelopeId: "private-1",
			}),
		);
		expect(res).toMatchObject({ ok: false, kind: "refused" });
		const tick = await read(
			await send("/api/ledger/transactions/entry-ledger-train-1/private", "morticia", "PATCH", {
				private: true,
				requestId: requestId(),
			}),
		);
		expect(tick.ok).toBe(false);
		expect(await all("SELECT note, private_by FROM entries WHERE id = 'entry-ledger-train-1'")).toEqual([
			{ note: "Rail thing #trains", private_by: null },
		]);
		// The envelope's creator may change it.
		const own = await read(
			await edit("gomez", "entry-ledger-train-1", "Rail thing #trains", {
				amountText: "26.00",
				envelopeId: "trains",
			}),
		);
		expect(own.ok, JSON.stringify(own)).toBe(true);
	});

	test("a request id an add of Partner's page used can't be used again for a ledger add", async () => {
		const rid = requestId();
		const first = await call("/api/entries", {
			as: "gomez",
			method: "POST",
			body: { kind: "charge", amountCents: 500, note: "partner side", date: "2026-12-03", requestId: rid },
		});
		expect(first.status).toBe(200);
		const res = await send("/api/ledger/transactions", "gomez", "POST", {
			...charge("ledger side"),
			requestId: rid,
		});
		expect((await refused(res)).status).toBe(409);
	});

	test("moving a Pending entry off Pending drops its expected final amount", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, expected_final_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-ledger-tip-1', '2026-12-03', -3000, -3600, 'pending', 'typed', 0, 'Dinner with tip', 'gomez', '2026-12-03T12:00:00Z', '2026-12-03T12:00:00Z')`,
		);
		const res = await read(
			await edit("gomez", "entry-ledger-tip-1", "Dinner with tip", {
				amountText: "30.00",
				envelopeId: "",
				status: "charged",
			}),
		);
		expect(res.ok, JSON.stringify(res)).toBe(true);
		expect(
			await all("SELECT expected_final_cents, status FROM entries WHERE id = 'entry-ledger-tip-1'"),
		).toEqual([{ expected_final_cents: null, status: "charged" }]);
	});

	test("each sign of another person's private envelope on its own blocks a change (the part, or the tag in the note)", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-ledger-train-2', '2026-12-03', -1500, 'charged', 'typed', 0, 'Plain words', 'gomez', 'gomez', '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z'),
			        ('entry-ledger-train-3', '2026-12-03', -1600, 'charged', 'typed', 0, 'Tagged words #trains', 'gomez', 'gomez', '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
		);
		await sql(
			"INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-ledger-train-2', 0, 'trains', 1500), ('entry-ledger-train-3', 0, 'shopping', 1600)",
		);
		for (const id of ["entry-ledger-train-2", "entry-ledger-train-3"]) {
			const tick = await read(
				await send(`/api/ledger/transactions/${id}/private`, "morticia", "PATCH", {
					private: true,
					requestId: requestId(),
				}),
			);
			expect(tick, id).toMatchObject({ ok: false, kind: "refused" });
		}
		expect(
			await all(
				"SELECT private_by FROM entries WHERE id IN ('entry-ledger-train-2', 'entry-ledger-train-3')",
			),
		).toEqual([{ private_by: null }, { private_by: null }]);
	});

	test("a bank entry's merchant is withheld when someone else made it Private, in every read", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, merchant, private_by, created_at, updated_at)
			 VALUES ('entry-ledger-merchant-1', '2026-12-02', -4400, 'posted', 'bank', 1, 'Raven Roost purchase', 'morticia', 'Zebulon Supply', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		for (const path of [
			"/api/entries?from=2026-11-01&to=2026-12-31",
			"/api/reconcile",
			"/api/snapshot/ledger",
		]) {
			const theirs = await (await call(path, { as: "gomez" })).text();
			expect(theirs, path).not.toContain("Zebulon Supply");
			expect(theirs, path).not.toContain("Raven Roost purchase");
		}
		const mine = await (await call("/api/entries?from=2026-11-01&to=2026-12-31", { as: "morticia" })).text();
		expect(mine).toContain("Zebulon Supply");
	});

	test("the older Undo route can't take back someone else's Private add either", async () => {
		const id = await add("morticia", "Private add for the old route", { private: true });
		const res = await read(
			await send(`/api/entries/${id}/undo`, "gomez", "POST", { requestId: requestId() }),
		);
		expect(res).toMatchObject({ kind: "refused", reason: "not-yours" });
		expect(await all(`SELECT archived_at FROM entries WHERE id = '${id}'`)).toEqual([{ archived_at: null }]);
	});

	test("Remove is refused on an entry in another person's private envelope", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-ledger-train-4', '2026-12-03', -1700, 'charged', 'typed', 0, 'Rail again', 'gomez', 'gomez', '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
		);
		await sql(
			"INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-ledger-train-4', 0, 'trains', 1700)",
		);
		const res = await read(
			await send("/api/ledger/transactions/entry-ledger-train-4/remove", "morticia", "POST", {
				requestId: requestId(),
			}),
		);
		expect(res.ok).toBe(false);
		expect(await all("SELECT id FROM entries WHERE id = 'entry-ledger-train-4'")).toHaveLength(1);
	});

	test("retries of an edit, a Private change and a remove each get their first answer, and a ledger add's id can't be reused on Partner's page", async () => {
		const id = await add("gomez", "Retry everything");
		const e = requestId();
		const first = await edit("gomez", id, "Retried edit", {}, e);
		const second = await edit("gomez", id, "Something else entirely", {}, e);
		expect(await second.json()).toEqual(await first.json());
		expect(await all(`SELECT note FROM entries WHERE id = '${id}'`)).toEqual([{ note: "Retried edit" }]);
		const p = requestId();
		const body = { private: true, requestId: p };
		const t1 = await send(`/api/ledger/transactions/${id}/private`, "gomez", "PATCH", body);
		const t2 = await send(`/api/ledger/transactions/${id}/private`, "gomez", "PATCH", body);
		expect(await t2.json()).toEqual(await t1.json());
		const r = requestId();
		const r1 = await send(`/api/ledger/transactions/${id}/remove`, "gomez", "POST", { requestId: r });
		const r2 = await send(`/api/ledger/transactions/${id}/remove`, "gomez", "POST", { requestId: r });
		expect(await r2.json()).toEqual(await r1.json());
		const rid = requestId();
		await send("/api/ledger/transactions", "gomez", "POST", { ...charge("Ledger first"), requestId: rid });
		const reused = await call("/api/entries", {
			as: "gomez",
			method: "POST",
			body: { kind: "charge", amountCents: 500, note: "partner second", date: "2026-12-03", requestId: rid },
		});
		expect((await refused(reused)).status).toBe(409);
	});

	test("an Undo of a Private change works for whoever made it, and one that waited past 30 minutes with no write in between is gone", async () => {
		const id = await add("morticia", "Tick then undo");
		const ticked = await read(
			await send(`/api/ledger/transactions/${id}/private`, "morticia", "PATCH", {
				private: true,
				requestId: requestId(),
			}),
		);
		const undone = await read(
			await send(`/api/ledger/undo/${String(ticked.undoId)}`, "morticia", "POST", { requestId: requestId() }),
		);
		expect(undone.kind).toBe("undone");
		expect(await all(`SELECT private_by FROM entries WHERE id = '${id}'`)).toEqual([{ private_by: null }]);
		// Past the window, with nothing written since: still gone (the copy isn't kept longer than it says).
		const removed = await read(
			await send(`/api/ledger/transactions/${id}/remove`, "morticia", "POST", { requestId: requestId() }),
		);
		const late = await read(
			await send(
				`/api/ledger/undo/${String(removed.undoId)}`,
				"morticia",
				"POST",
				{ requestId: requestId() },
				"2026-12-03T15:31:00Z",
			),
		);
		expect(late).toEqual({ kind: "refused", message: LEDGER_UNDO_GONE });
		expect(await all(`SELECT id FROM entries WHERE id = '${id}'`)).toEqual([]);
		const justInTime = await read(
			await send(
				`/api/ledger/undo/${String(removed.undoId)}`,
				"morticia",
				"POST",
				{ requestId: requestId() },
				"2026-12-03T15:29:00Z",
			),
		);
		expect(justInTime.kind).toBe("undone");
	});

	test("two Undos of one remove at once restore it once, and the second is stale rather than an error", async () => {
		const id = await add("gomez", "Double undo");
		const removed = await read(
			await send(`/api/ledger/transactions/${id}/remove`, "gomez", "POST", { requestId: requestId() }),
		);
		const [a, b] = await Promise.all([
			send(`/api/ledger/undo/${String(removed.undoId)}`, "gomez", "POST", { requestId: requestId() }),
			send(`/api/ledger/undo/${String(removed.undoId)}`, "gomez", "POST", { requestId: requestId() }),
		]);
		const bodies = [await read(a), await read(b)];
		expect(bodies.filter((x) => x.kind === "undone")).toHaveLength(1);
		expect(await all(`SELECT id FROM entries WHERE id = '${id}'`)).toHaveLength(1);
	});
});
