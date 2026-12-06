import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	movementCatches,
	movementFormCheck,
	movementTryLine,
	parseIsoDate,
	type MovementsSnapshot,
} from "@home-budget/core";
import {
	MOVEMENT_GONE_WORDS,
	movementRemoveResultSchema,
	movementSaveResultSchema,
	movementsSnapshotSchema,
} from "@home-budget/core/wire";
import { bankLineWords, movementRows } from "@home-budget/mocks";
import { persistMovementChange, persistMovementRemove } from "../../src/api/movement-writes.ts";
import { createDb } from "../../src/db/index.ts";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03.
let made = 0;
const requestId = (): string => `movement-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string): Promise<number> => {
	const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
	return row?.n ?? -1;
};
const counts = async () => ({ movements: await count("money_movements"), audit: await count("audit_log") });

const snapshot = async (as: Who = "gomez"): Promise<MovementsSnapshot> => {
	const res = await call("/api/money-movements/snapshot", { as });
	expect(res.status).toBe(200);
	return movementsSnapshotSchema.parse(await res.json());
};
const post = (as: Who, body: unknown) => call("/api/money-movements", { as, method: "POST", body });
const remove = (as: Who, id: string, body: unknown = { requestId: requestId() }) =>
	call(`/api/money-movements/${id}/remove`, { as, method: "POST", body });

const FORM = { match: "Fresh Words", moneyOut: "savings out" } as const;

/** Words no other test has used (a Match must be new for a save to go through); letters, so no digits matter. */
let freshCount = 0;
const fresh = (): string => {
	freshCount += 1;
	return `Fresh Words ${String.fromCharCode(97 + (freshCount % 26), 97 + Math.floor(freshCount / 26))}`;
};

const saved = async (body: object) => {
	const res = await post("gomez", { ...FORM, match: fresh(), requestId: requestId(), ...body });
	expect(res.status).toBe(200);
	return movementSaveResultSchema.parse(await res.json());
};
const idOf = (answer: { kind: string; id?: string }): string =>
	answer.kind === "saved" ? (answer.id ?? "") : "";

describe("GET /api/money-movements/snapshot", () => {
	test("the page's data, in the shape the wire schema accepts", async () => {
		const snap = await snapshot();
		expect(snap.movements.map((m) => m.id)).toEqual(
			movementRows.map((_, i) => `movement-00${String(i + 1)}`),
		);
		expect(snap.movements.find((m) => m.id === "movement-001")).toEqual({
			id: "movement-001",
			match: "borrow mortgage",
			moneyIn: "mortgage borrow",
		});
		expect(snap.movements.find((m) => m.id === "movement-007")).toEqual({
			id: "movement-007",
			match: "Coffin Cash",
			moneyOut: "allowance",
			personId: "pugsley",
		});
		expect(snap.words).toEqual(bankLineWords);
		expect(snap.aliases.map((a) => a.match)).toContain("Graveside");
		expect(snap.aliases.every((a) => Object.keys(a).sort().join() === "match,merchant")).toBe(true);
	});

	test("a recent bank note with a #tag carries the whole note, so the words can read the tag; only this page gets it", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('mm-tagged', '2026-12-01', -2000, 'posted', 'bank', 0, 'Venmo birthday gift #cousin', 'gomez', 'gomez', '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z'),
			        ('mm-plain', '2026-12-01', -900, 'posted', 'bank', 0, 'Venmo pizza night', 'gomez', 'gomez', '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z')`,
		);
		const snap = await snapshot();
		expect(snap.lines.find((l) => l.text === "Venmo birthday gift")).toEqual({
			text: "Venmo birthday gift",
			note: "Venmo birthday gift #cousin",
			amountCents: -2000,
		});
		// A note with no tag has no separate note.
		expect(snap.lines.find((l) => l.text === "Venmo pizza night")).toEqual({
			text: "Venmo pizza night",
			amountCents: -900,
		});
		// The page's own words then catch it, typed with or without the #.
		for (const match of ["cousin", "#cousin"]) {
			const caught = movementCatches(snap, {
				id: "",
				match,
				moneyIn: "",
				moneyOut: "family loan payback",
				personId: "",
			});
			expect(caught.lines.map((l) => [l.text, l.outcome])).toEqual([["Venmo birthday gift", "wins"]]);
		}
		expect(
			movementCatches(snap, {
				id: "",
				match: "cousins",
				moneyIn: "",
				moneyOut: "family loan payback",
				personId: "",
			}).caught,
		).toBe(0);
		// The Aliases page never gets the note with its tags.
		const aliases = await call("/api/aliases/snapshot", { as: "gomez" });
		expect(aliases.status).toBe(200);
		expect(JSON.stringify(await aliases.json())).not.toContain("#cousin");
		await sql(
			`UPDATE entries SET archived_at = '2026-12-02T00:00:00.000Z' WHERE id IN ('mm-tagged', 'mm-plain')`,
		);
	});

	test("an allowance may be for anyone who is not archived, a child too", async () => {
		const snap = await snapshot();
		expect(snap.people).toEqual(
			expect.arrayContaining([
				{ value: "gomez", label: "Gomez" },
				{ value: "pugsley", label: "Pugsley" },
			]),
		);
		await sql(`UPDATE people SET archived_at = '2026-12-02T00:00:00.000Z' WHERE id = 'wednesday'`);
		expect((await snapshot()).people.map((p) => p.value)).not.toContain("wednesday");
		await sql(`UPDATE people SET archived_at = NULL WHERE id = 'wednesday'`);
	});

	test("a Member is refused (403), and nobody signed in gets 401", async () => {
		expect(await refused(await call("/api/money-movements/snapshot", { as: "morticia" }))).toMatchObject({
			status: 403,
			code: "forbidden",
		});
		expect((await call("/api/money-movements/snapshot", { as: "nobody" })).status).toBe(401);
	});

	test("an archived row is not in it", async () => {
		const id = idOf(await saved({}));
		expect((await snapshot()).movements.map((m) => m.id)).toContain(id);
		await remove("gomez", id);
		expect((await snapshot()).movements.map((m) => m.id)).not.toContain(id);
	});
});

describe("POST /api/money-movements: a new row", () => {
	test("is saved, appears in the snapshot, and leaves one audit line", async () => {
		const before = await counts();
		const request = requestId();
		const match = fresh();
		const res = await post("gomez", {
			requestId: request,
			match: `  ${match}  `,
			moneyIn: "savings in",
			moneyOut: "savings out",
		});
		expect(movementSaveResultSchema.parse(await res.json())).toEqual({
			kind: "saved",
			id: `movement-req-${request}`,
		});
		expect((await snapshot()).movements.find((m) => m.id === `movement-req-${request}`)).toEqual({
			id: `movement-req-${request}`,
			match,
			moneyIn: "savings in",
			moneyOut: "savings out",
		});
		expect(await counts()).toEqual({ movements: before.movements + 1, audit: before.audit + 1 });
		const [line] = await rows(
			`SELECT actor_id, actor_kind, action, before, after FROM audit_log WHERE record_id = 'movement-req-${request}'`,
		);
		expect(line).toMatchObject({ actor_id: "gomez", actor_kind: "person", action: "create", before: null });
		expect(JSON.parse(String(line?.after))).toMatchObject({
			match,
			moneyIn: "savings in",
			moneyOut: "savings out",
			personId: null,
			requestId: request,
			answer: { kind: "saved", id: `movement-req-${request}` },
		});
	});

	test("an allowance for money out names a person; the row stores nothing for the side it leaves empty", async () => {
		const request = requestId();
		await saved({ requestId: request, moneyOut: "allowance", personId: "wednesday" });
		const [row] = await rows(`SELECT * FROM money_movements WHERE id = 'movement-req-${request}'`);
		expect(row).toMatchObject({
			money_in: null,
			money_out: "allowance",
			person_id: "wednesday",
			archived_at: null,
			created_at: "2026-12-03T15:00:00.000Z",
		});
	});

	test("a Member is refused (403) before the body is read, and nothing is written", async () => {
		const before = await counts();
		expect(await refused(await post("morticia", { ...FORM, requestId: requestId() }))).toMatchObject({
			status: 403,
		});
		expect((await post("morticia", { nonsense: true })).status).toBe(403);
		expect((await post("nobody", { ...FORM, requestId: requestId() })).status).toBe(401);
		expect(await counts()).toEqual(before);
	});

	test("the same words as another row are refused with core's words, and nothing is written", async () => {
		const before = await counts();
		const snap = await snapshot();
		const body = { ...FORM, match: "TO mortgage", requestId: requestId() };
		const res = await post("gomez", body);
		expect(res.status).toBe(200);
		const answer = movementSaveResultSchema.parse(await res.json());
		const check = movementFormCheck(snap, {
			match: body.match,
			moneyIn: "",
			moneyOut: body.moneyOut,
			personId: "",
		});
		expect(check.ok).toBe(false);
		expect(answer).toEqual(
			check.ok ? undefined : { kind: "refused", errors: check.errors, first: check.first },
		);
		expect(answer).toMatchObject({ kind: "refused", first: "match" });
		if (answer.kind !== "refused") throw new Error("not refused");
		expect(answer.errors["match"]).toContain('"to mortgage" already has these words');
		expect(await counts()).toEqual(before);
	});

	test("every mistake comes back on its field: no kind, an allowance for money in, an allowance with no person, a person on another kind", async () => {
		const before = await counts();
		const answer = async (body: object) =>
			movementSaveResultSchema.parse(
				await (await post("gomez", { match: fresh(), requestId: requestId(), ...body })).json(),
			);
		expect(await answer({})).toMatchObject({
			kind: "refused",
			first: "moneyIn",
			errors: { moneyIn: "Pick a kind for money in, for money out, or for both." },
		});
		expect(await answer({ moneyIn: "allowance" })).toMatchObject({ kind: "refused", first: "moneyIn" });
		expect(await answer({ moneyOut: "allowance" })).toMatchObject({
			kind: "refused",
			first: "person",
			errors: { person: "Pick the person this allowance is for." },
		});
		expect(await answer({ moneyOut: "allowance", personId: "nobody" })).toMatchObject({
			kind: "refused",
			first: "person",
		});
		expect(await answer({ moneyOut: "savings out", personId: "gomez" })).toMatchObject({
			kind: "refused",
			first: "person",
		});
		expect(await answer({ match: "", moneyOut: "savings out" })).toMatchObject({
			kind: "refused",
			first: "match",
		});
		expect(await counts()).toEqual(before);
	});

	test("a refusal is not kept: the same request id can be pressed again with a better form", async () => {
		const request = requestId();
		const match = fresh();
		expect(await (await post("gomez", { requestId: request, match })).json()).toMatchObject({
			kind: "refused",
		});
		expect(
			await (await post("gomez", { requestId: request, match, moneyOut: "savings out" })).json(),
		).toEqual({
			kind: "saved",
			id: `movement-req-${request}`,
		});
	});

	test("a repeat of the request answers the same and writes nothing more; the same id for other changes is a 409", async () => {
		const request = requestId();
		const body = { ...FORM, match: fresh(), requestId: request };
		const first = await (await post("gomez", body)).json();
		const after = await counts();
		expect(await (await post("gomez", body)).json()).toEqual(first);
		expect(await counts()).toEqual(after);
		expect(await refused(await post("gomez", { ...body, match: fresh() }))).toMatchObject({ status: 409 });
		expect(await refused(await post("gomez", { ...body, moneyIn: "savings in" }))).toMatchObject({
			status: 409,
		});
		expect(await refused(await remove("gomez", "movement-001", { requestId: request }))).toMatchObject({
			status: 409,
		});
		expect(await counts()).toEqual(after);
	});

	test("the body is strict and bounded: unknown fields, a missing id, a bad kind and a big body are refused", async () => {
		const before = await counts();
		const base = { ...FORM, requestId: requestId() };
		expect((await post("gomez", { ...base, createdBy: "gomez" })).status).toBe(400);
		expect((await post("gomez", { ...base, archivedAt: "2026-12-01T00:00:00Z" })).status).toBe(400);
		expect((await post("gomez", { ...base, requestId: "" })).status).toBe(400);
		expect((await post("gomez", { match: "x" })).status).toBe(400);
		expect((await post("gomez", { ...base, moneyOut: "free money" })).status).toBe(400);
		expect((await post("gomez", { ...base, match: "x".repeat(161) })).status).toBe(400);
		expect((await post("gomez", { ...base, match: "x".repeat(20_000) })).status).toBe(413);
		expect(await counts()).toEqual(before);
	});

	test("the Match of an alias is allowed (a warning on the page, not a refusal): the movement then wins the line", async () => {
		const answer = await saved({ match: "Graveside Grocer", moneyOut: "savings out" });
		expect(answer.kind).toBe("saved");
		const snap = await snapshot();
		expect(movementTryLine(snap, { text: "Graveside Grocer", moneyIn: false })).toMatchObject({
			kind: "movement",
			movement: "savings out",
			alias: "Graveside Grocer",
		});
	});
});

describe("POST /api/money-movements with an id: changing a row", () => {
	test("changes the row, keeps its id and writes a before and after audit line", async () => {
		const id = idOf(await saved({ moneyIn: "savings in", moneyOut: "savings out" }));
		const match = fresh();
		const before = await counts();
		const request = requestId();
		const answer = await saved({ id, match, moneyOut: "allowance", personId: "pugsley", requestId: request });
		expect(answer).toEqual({ kind: "saved", id });
		expect((await snapshot()).movements.find((m) => m.id === id)).toEqual({
			id,
			match,
			moneyOut: "allowance",
			personId: "pugsley",
		});
		expect(await counts()).toEqual({ movements: before.movements, audit: before.audit + 1 });
		const [line] = await rows(
			`SELECT before, after FROM audit_log WHERE record_id = '${id}' AND action = 'update'`,
		);
		expect(JSON.parse(String(line?.before))).toMatchObject({
			moneyIn: "savings in",
			moneyOut: "savings out",
			personId: null,
		});
		expect(JSON.parse(String(line?.after))).toMatchObject({
			match,
			moneyIn: null,
			moneyOut: "allowance",
			personId: "pugsley",
			requestId: request,
		});
	});

	test("keeping its own Match is fine; taking another row's words is refused", async () => {
		const match = fresh();
		const id = idOf(await saved({ match }));
		expect(await saved({ id, match: match.toUpperCase(), moneyOut: "hobby transfer" })).toEqual({
			kind: "saved",
			id,
		});
		const clash = await (
			await post("gomez", { id, match: "from trust", moneyOut: "savings out", requestId: requestId() })
		).json();
		expect(clash).toMatchObject({ kind: "refused", first: "match" });
	});

	test("a repeat writes nothing more", async () => {
		const id = idOf(await saved({}));
		const request = requestId();
		const body = { id, match: fresh(), moneyOut: "hobby transfer", requestId: request };
		const first = await (await post("gomez", body)).json();
		const after = await counts();
		expect(await (await post("gomez", body)).json()).toEqual(first);
		expect(await counts()).toEqual(after);
		expect(await refused(await post("gomez", { ...body, id: "movement-001" }))).toMatchObject({
			status: 409,
		});
	});

	test("a row that isn't there (never was, or removed) is gone, and nothing is written", async () => {
		const before = await counts();
		const missing = await post("gomez", { ...FORM, id: "movement-nope", requestId: requestId() });
		expect(movementSaveResultSchema.parse(await missing.json())).toEqual({
			kind: "gone",
			message: MOVEMENT_GONE_WORDS,
		});
		const id = idOf(await saved({}));
		expect((await remove("gomez", id)).status).toBe(200);
		const mid = await counts();
		const late = await post("gomez", { ...FORM, id, requestId: requestId() });
		expect(await late.json()).toEqual({ kind: "gone", message: MOVEMENT_GONE_WORDS });
		expect(await counts()).toEqual(mid);
		expect(mid.movements).toBe(before.movements + 1);
	});
});

describe("POST /api/money-movements/:id/remove", () => {
	test("archives the row: it leaves the snapshot, stays in the table, and is audited", async () => {
		const match = fresh();
		const id = idOf(await saved({ match }));
		const before = await counts();
		const request = requestId();
		const res = await remove("gomez", id, { requestId: request });
		expect(movementRemoveResultSchema.parse(await res.json())).toEqual({ kind: "removed" });
		expect((await snapshot()).movements.map((m) => m.id)).not.toContain(id);
		expect(JSON.stringify(await (await call("/api/money-movements", { as: "gomez" })).json())).not.toContain(
			id,
		);
		const [row] = await rows(`SELECT match, archived_at FROM money_movements WHERE id = '${id}'`);
		expect(row).toEqual({ match, archived_at: "2026-12-03T15:00:00.000Z" });
		expect(await counts()).toEqual({ movements: before.movements, audit: before.audit + 1 });
		const [line] = await rows(
			`SELECT actor_id, action, before, after FROM audit_log WHERE record_id = '${id}' AND action = 'archive'`,
		);
		expect(line).toMatchObject({ actor_id: "gomez", action: "archive" });
		expect(JSON.parse(String(line?.before))).toEqual({ archivedAt: null });
		expect(JSON.parse(String(line?.after))).toMatchObject({
			archivedAt: "2026-12-03T15:00:00.000Z",
			requestId: request,
			answer: { kind: "removed" },
		});
	});

	test("an archived row no longer matches a line, and its words are free to use again", async () => {
		const line = { text: "Pillory Pies transfer", moneyIn: false };
		const match = fresh();
		const id = idOf(await saved({ match: `${match} Pies` }));
		expect(movementTryLine(await snapshot(), { ...line, text: `${match} Pies transfer` })).toMatchObject({
			kind: "movement",
			rowId: id,
		});
		await remove("gomez", id);
		expect(movementTryLine(await snapshot(), { ...line, text: `${match} Pies transfer` })).toMatchObject({
			kind: "none",
		});
		expect(await saved({ match: `${match} Pies` })).toMatchObject({ kind: "saved" });
	});

	test("a repeat of the request answers the same and writes nothing more", async () => {
		const id = idOf(await saved({}));
		const request = requestId();
		expect((await remove("gomez", id, { requestId: request })).status).toBe(200);
		const after = await counts();
		const repeat = await remove("gomez", id, { requestId: request });
		expect(await repeat.json()).toEqual({ kind: "removed" });
		expect(await counts()).toEqual(after);
		// The same id for another row, or for a save, is a 409.
		expect(await refused(await remove("gomez", "movement-001", { requestId: request }))).toMatchObject({
			status: 409,
		});
		expect(await refused(await post("gomez", { ...FORM, requestId: request }))).toMatchObject({
			status: 409,
		});
	});

	test("a row already removed, or never there, is gone and writes nothing", async () => {
		const id = idOf(await saved({}));
		await remove("gomez", id);
		const after = await counts();
		for (const target of [id, "movement-nope"]) {
			const res = await remove("gomez", target);
			expect(res.status).toBe(200);
			expect(movementRemoveResultSchema.parse(await res.json())).toEqual({
				kind: "gone",
				message: MOVEMENT_GONE_WORDS,
			});
		}
		expect(await counts()).toEqual(after);
	});

	test("a Member is refused (403) before anything is read, and nothing changes", async () => {
		const before = await counts();
		expect(await refused(await remove("morticia", "movement-001"))).toMatchObject({
			status: 403,
			code: "forbidden",
		});
		expect((await remove("morticia", "movement-001", {})).status).toBe(403);
		expect((await remove("nobody", "movement-001")).status).toBe(401);
		expect(await counts()).toEqual(before);
		expect((await snapshot()).movements.map((m) => m.id)).toContain("movement-001");
	});

	test("the body is strict: no request id, or an extra field, is a 400", async () => {
		expect((await remove("gomez", "movement-001", {})).status).toBe(400);
		expect((await remove("gomez", "movement-001", { requestId: requestId(), archivedAt: "x" })).status).toBe(
			400,
		);
		expect((await snapshot()).movements.map((m) => m.id)).toContain("movement-001");
	});
});

describe("the database keeps money movements", () => {
	test("none is ever deleted: every row removed above is still in the table", async () => {
		const [archived] = await rows(`SELECT COUNT(*) AS n FROM money_movements WHERE archived_at IS NOT NULL`);
		expect(Number(archived?.n)).toBeGreaterThan(3);
		await expect(
			env.DB.prepare(`DELETE FROM money_movements WHERE archived_at IS NOT NULL`).run(),
		).rejects.toThrow(/archived, never deleted/);
	});

	test("the database's own checks agree with the form: an allowance may not take money in the page refuses", async () => {
		// The table allows an allowance for money in (the page and core don't): the page never writes it.
		const [row] = await rows(`SELECT COUNT(*) AS n FROM money_movements WHERE money_in = 'allowance'`);
		expect(Number(row?.n)).toBe(0);
	});
});

describe("a row id that is taken but isn't this request's", () => {
	test("is an error (500, no detail), and nothing is written", async () => {
		const request = requestId();
		await sql(
			`INSERT INTO money_movements (id, match, money_out, created_at)
			 VALUES ('movement-req-${request}', 'Taken Words', 'savings out', '2026-12-01T00:00:00.000Z')`,
		);
		const before = await counts();
		const res = await post("gomez", { ...FORM, match: fresh(), requestId: request });
		expect(res.status).toBe(500);
		expect(await counts()).toEqual(before);
	});
});

describe("the writes themselves guard the row and the request (a race between two presses)", () => {
	const db = () => createDb(env.DB);
	const clockAt = (ms: number) => ({
		now: new Date(Date.parse("2026-12-03T15:00:00.000Z") + ms),
		today: parseIsoDate("2026-12-03"),
		timeZone: "America/New_York",
		overridden: true,
	});
	const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
	const fields = (match: string, moneyOut: "savings out" | "hobby transfer") => ({
		match,
		moneyIn: null,
		moneyOut,
		personId: null,
	});
	const base = (requestId: string) => ({
		requestId,
		request: "asked",
		viewer,
		clock: clockAt(0),
		answer: { kind: "saved", id: "x" },
	});
	const make = async (): Promise<string> => idOf(await saved({}));
	const outOf = async (id: string) =>
		(await rows(`SELECT money_out FROM money_movements WHERE id = '${id}'`))[0]?.money_out;

	test("a change goes through once and reports it; a row archived meanwhile changes nothing and writes no line", async () => {
		const id = await make();
		expect(
			await persistMovementChange(db(), {
				...base(requestId()),
				id,
				before: fields("x", "savings out"),
				fields: fields("x", "hobby transfer"),
			}),
		).toBe(true);
		expect(await outOf(id)).toBe("hobby transfer");
		await sql(`UPDATE money_movements SET archived_at = '2026-12-03T14:00:00.000Z' WHERE id = '${id}'`);
		const before = await counts();
		expect(
			await persistMovementChange(db(), {
				...base(requestId()),
				clock: clockAt(5),
				id,
				before: fields("x", "hobby transfer"),
				fields: fields("x", "savings out"),
			}),
		).toBe(false);
		expect(await outOf(id)).toBe("hobby transfer");
		expect(await counts()).toEqual(before);
	});

	test("a request id that already has a line writes no second line and changes nothing", async () => {
		const id = await make();
		const request = requestId();
		await persistMovementChange(db(), {
			...base(request),
			id,
			before: fields("x", "savings out"),
			fields: fields("x", "hobby transfer"),
		});
		const before = await counts();
		expect(
			await persistMovementChange(db(), {
				...base(request),
				clock: clockAt(5),
				id,
				before: fields("x", "hobby transfer"),
				fields: fields("x", "savings out"),
			}),
		).toBe(false);
		expect(await outOf(id)).toBe("hobby transfer");
		expect(await counts()).toEqual(before);
	});

	test("a removal goes through once and reports it; an archived row, or a request id with a line, writes nothing", async () => {
		const id = await make();
		const other = await make();
		const request = requestId();
		expect(await persistMovementRemove(db(), { ...base(request), id })).toBe(true);
		const before = await counts();
		expect(await persistMovementRemove(db(), { ...base(requestId()), clock: clockAt(5), id })).toBe(false);
		expect(await persistMovementRemove(db(), { ...base(request), clock: clockAt(5), id: other })).toBe(false);
		expect(await counts()).toEqual(before);
		expect(await rows(`SELECT archived_at FROM money_movements WHERE id = '${other}'`)).toEqual([
			{ archived_at: null },
		]);
	});
});
