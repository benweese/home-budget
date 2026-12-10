import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { aliasFormCheck, aliasesPage, parseIsoDate, tryLine, type AliasesSnapshot } from "@home-budget/core";
import {
	ALIAS_GONE_WORDS,
	aliasNamesSchema,
	aliasRemoveResultSchema,
	aliasSaveResultSchema,
	aliasesSnapshotSchema,
} from "@home-budget/core/wire";
import { bankLineWords, movementRows } from "@home-budget/mocks";
import { RECENT_LINE_DAYS, RECENT_LINE_LIMIT } from "../../src/api/aliases-data.ts";
import { persistAliasChange, persistAliasRemove } from "../../src/api/alias-writes.ts";
import { createDb } from "../../src/db/index.ts";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03, so the recent lines start on Fri 2026-09-04 (90 days back).
let made = 0;
const requestId = (): string => `alias-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string): Promise<number> => {
	const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
	return row?.n ?? -1;
};
const counts = async () => ({
	aliases: await count("aliases"),
	audit: await count("audit_log"),
});

const get = (as: Who) => call("/api/aliases/snapshot", { as });
const snapshot = async (as: Who = "gomez"): Promise<AliasesSnapshot> => {
	const res = await get(as);
	expect(res.status).toBe(200);
	return aliasesSnapshotSchema.parse(await res.json());
};
const post = (as: Who, body: unknown) => call("/api/aliases", { as, method: "POST", body });
const remove = (as: Who, id: string, body: unknown = { requestId: requestId() }) =>
	call(`/api/aliases/${id}/remove`, { as, method: "POST", body });

const FORM = {
	match: "Cobweb",
	merchant: "Cobweb Subscription Box",
	cardPayment: false,
	notes: "Monthly box.",
} as const;

/** Words no other test has used (a Match must be new for a save to go through); letters, so no digits matter. */
let freshCount = 0;
const fresh = (): string => {
	freshCount += 1;
	return `Fresh Words ${String.fromCharCode(97 + (freshCount % 26), 97 + Math.floor(freshCount / 26))}`;
};

const saved = async (body: object) => {
	const res = await post("gomez", { ...FORM, requestId: requestId(), ...body });
	expect(res.status).toBe(200);
	return aliasSaveResultSchema.parse(await res.json());
};

const bankEntry = (
	id: string,
	note: string,
	over: { date?: string; source?: string; amount?: number; archived?: boolean; envelope?: string } = {},
) =>
	sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at, archived_at)
		 VALUES ('${id}', '${over.date ?? "2026-12-01"}', ${String(over.amount ?? -1_500)}, 'posted', '${over.source ?? "bank"}', 1, '${note}', 'household',
		 '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z', ${over.archived === true ? "'2026-12-02T12:00:00.000Z'" : "NULL"})`,
	).then(() =>
		over.envelope === undefined
			? undefined
			: sql(
					`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${over.envelope}', 1500)`,
				),
	);

describe("GET /api/aliases/snapshot", () => {
	test("the page's data, in the shape the wire schema accepts", async () => {
		const snap = await snapshot();
		expect(snap.aliases.map((a) => a.id)).toEqual([
			"alias-001",
			"alias-002",
			"alias-003",
			"alias-004",
			"alias-005",
			"alias-006",
			"alias-007",
		]);
		expect(snap.aliases.find((a) => a.id === "alias-001")).toEqual({
			id: "alias-001",
			match: "Graveside",
			merchant: "Graveside Grocer",
			envelopeId: "groceries",
			notes: "",
		});
		// A flag that is off is left out, an owner that is set is kept.
		expect(snap.aliases.find((a) => a.id === "alias-006")).toEqual({
			id: "alias-006",
			match: "Crypt Card",
			merchant: "Crypt Card",
			owner: "household",
			cardPayment: true,
			notes: "",
		});
		expect(snap.movements).toEqual(movementRows);
		expect(snap.words).toEqual(bankLineWords);
	});

	test("an alias may point at open, shared spending envelopes only, and at people who can own an entry", async () => {
		const snap = await snapshot();
		expect(snap.envelopes).toEqual([
			{ value: "eatingout", label: "Eating out" },
			{ value: "groceries", label: "Groceries" },
			{ value: "shopping", label: "Shopping" },
		]);
		expect(snap.people).toEqual([
			{ value: "gomez", label: "Gomez" },
			{ value: "morticia", label: "Morticia" },
		]);
		// The closed one, the admin's own private one and a saving goal are all left out, and no private name is sent.
		expect(JSON.stringify(snap)).not.toContain("train set");
		expect(JSON.stringify(snap)).not.toContain("Halloween");
	});

	test("a Member is refused (403) and nobody is a 401", async () => {
		expect(await refused(await get("morticia"))).toMatchObject({ status: 403, code: "forbidden" });
		expect((await get("nobody")).status).toBe(401);
	});
});

describe("the recent lines", () => {
	test("are the notes of the bank's entries in the last 90 days, newest first, tags stripped, counts kept", async () => {
		expect(RECENT_LINE_DAYS).toBe(90);
		await bankEntry("ln-old", "Too old line", { date: "2026-09-03" });
		await bankEntry("ln-edge", "Edge line", { date: "2026-09-04", amount: -900 });
		await bankEntry("ln-a", "Cobweb Box #shopping", { date: "2026-11-10", amount: -1_800 });
		await bankEntry("ln-b", "Cobweb Box", { date: "2026-11-10", amount: -1_800 });
		await bankEntry("ln-c", "Newest line", { date: "2026-12-02", amount: 2_500 });
		await bankEntry("ln-typed", "Typed line", { source: "typed" });
		await bankEntry("ln-gone", "Archived line", { archived: true });
		await bankEntry("ln-blank", "#shopping");
		await bankEntry("ln-empty", "   ");
		const lines = (await snapshot()).lines.filter((l) =>
			["Too old line", "Edge line", "Cobweb Box", "Newest line", "Typed line", "Archived line"].includes(
				l.text,
			),
		);
		expect(lines).toEqual([
			{ text: "Newest line", amountCents: 2_500 },
			{ text: "Cobweb Box", amountCents: -1_800 },
			{ text: "Cobweb Box", amountCents: -1_800 },
			{ text: "Edge line", amountCents: -900 },
		]);
		expect((await snapshot()).lines.some((l) => l.text === "")).toBe(false);
	});

	test("leave out a line that shows another person's private envelope: by its part, or by a tag in its note", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
		);
		await bankEntry("pv-part", "Wrapping paper line", { envelope: "surprise" });
		await bankEntry("pv-note", "Ribbon line #surprise");
		await bankEntry("pv-open", "Ordinary shop line", { envelope: "shopping" });
		const snap = await snapshot();
		const texts = snap.lines.map((l) => l.text);
		expect(texts).toContain("Ordinary shop line");
		expect(texts).not.toContain("Wrapping paper line");
		expect(texts).not.toContain("Ribbon line");
		expect(JSON.stringify(snap)).not.toMatch(/surprise|Fester surprise|Ribbon|Wrapping/i);
		// The envelope's own creator may see it: it is hers, and it is not in the Admin's choices either way.
		expect(snap.envelopes.map((e) => e.value)).not.toContain("surprise");
	});
});

describe("a charge someone ticked Private", () => {
	test("another person's Private bank line is not among the recent lines, even for the Admin; the Admin's own is", async () => {
		await bankEntry("pt-hers", "Hearse repair secret line");
		await bankEntry("pt-his", "Candle shop line");
		await bankEntry("pt-open", "Plain shop line");
		await sql("UPDATE entries SET private_by = 'morticia' WHERE id = 'pt-hers'");
		await sql("UPDATE entries SET private_by = 'gomez' WHERE id = 'pt-his'");
		const texts = (await snapshot()).lines.map((l) => l.text);
		expect(texts).toContain("Plain shop line");
		expect(texts).toContain("Candle shop line");
		expect(texts).not.toContain("Hearse repair secret line");
		const movements = await call("/api/money-movements/snapshot", { as: "gomez" });
		expect(movements.status).toBe(200);
		expect(await movements.text()).not.toContain("Hearse repair secret line");
	});
});

describe("POST /api/aliases: a new row", () => {
	test("is saved, appears in the snapshot, and leaves one audit line", async () => {
		const before = await counts();
		const request = requestId();
		const res = await post("gomez", {
			...FORM,
			match: "  Cobweb  ",
			envelopeId: "shopping",
			owner: "morticia",
			requestId: request,
		});
		const answer = aliasSaveResultSchema.parse(await res.json());
		expect(answer).toEqual({ kind: "saved", id: `alias-req-${request}` });
		const row = (await snapshot()).aliases.find((a) => a.id === `alias-req-${request}`);
		expect(row).toEqual({
			id: `alias-req-${request}`,
			match: "Cobweb",
			merchant: "Cobweb Subscription Box",
			envelopeId: "shopping",
			owner: "morticia",
			notes: "Monthly box.",
		});
		expect(await counts()).toEqual({ aliases: before.aliases + 1, audit: before.audit + 1 });
		const [line] = await rows(
			`SELECT actor_id, actor_kind, action, before, after FROM audit_log WHERE record_id = 'alias-req-${request}'`,
		);
		expect(line).toMatchObject({ actor_id: "gomez", actor_kind: "person", action: "create", before: null });
		expect(JSON.parse(String(line?.after))).toMatchObject({
			match: "Cobweb",
			envelopeId: "shopping",
			owner: "morticia",
			cardPayment: false,
			requestId: request,
			answer: { kind: "saved", id: `alias-req-${request}` },
		});
	});

	test("a card payment with no envelope or owner stores nothing for those", async () => {
		const request = requestId();
		await saved({ match: "Cobweb Card", merchant: "Cobweb Card", cardPayment: true, requestId: request });
		const [row] = await rows(`SELECT * FROM aliases WHERE id = 'alias-req-${request}'`);
		expect(row).toMatchObject({ envelope_id: null, owner: null, card_payment: 1, archived_at: null });
		expect(row?.created_at).toBe("2026-12-03T15:00:00.000Z");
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
		const body = { ...FORM, match: "ravens roost", requestId: requestId() };
		const res = await post("gomez", body);
		expect(res.status).toBe(200);
		const answer = aliasSaveResultSchema.parse(await res.json());
		const check = aliasFormCheck(snap, {
			match: body.match,
			merchant: body.merchant,
			envelopeId: "",
			owner: "",
			cardPayment: false,
			notes: body.notes,
		});
		expect(check.ok).toBe(false);
		expect(answer).toEqual(
			check.ok ? undefined : { kind: "refused", errors: check.errors, first: check.first },
		);
		expect(answer).toMatchObject({ kind: "refused", first: "match" });
		if (answer.kind !== "refused") throw new Error("not refused");
		expect(answer.errors["match"]).toContain('"Ravens Roost" already has these words');
		expect(await counts()).toEqual(before);
	});

	test("an envelope that isn't offered (a private one, a closed one, a made-up one) and an unknown owner are refused", async () => {
		const before = await counts();
		for (const envelopeId of ["trains", "surprise", "halloween", "nope"]) {
			expect(
				await (
					await post("gomez", {
						...FORM,
						match: fresh(),
						merchant: fresh(),
						envelopeId,
						requestId: requestId(),
					})
				).json(),
			).toEqual({
				kind: "refused",
				errors: { envelope: "Pick one of the envelopes in the list." },
				first: "envelope",
			});
		}
		expect(
			await (
				await post("gomez", {
					...FORM,
					match: fresh(),
					merchant: fresh(),
					owner: "wednesday",
					requestId: requestId(),
				})
			).json(),
		).toEqual({
			kind: "refused",
			errors: { owner: "Pick one of the people in the list." },
			first: "owner",
		});
		expect(await counts()).toEqual(before);
	});

	test("words that are only bank filler or too long are refused too", async () => {
		const before = await counts();
		const long = await (
			await post("gomez", { ...FORM, match: fresh(), merchant: "x".repeat(81), requestId: requestId() })
		).json();
		expect(long).toMatchObject({ kind: "refused", first: "merchant" });
		const blank = await (await post("gomez", { ...FORM, match: "  ", requestId: requestId() })).json();
		expect(blank).toMatchObject({ kind: "refused", first: "match" });
		expect(await counts()).toEqual(before);
	});

	test("a repeat of one request gets the first answer and writes once; other changes under the same id are a 409", async () => {
		const request = requestId();
		const first = await saved({ match: "Repeat Rail", merchant: "Repeat Rail", requestId: request });
		const after = await counts();
		for (let i = 0; i < 2; i += 1) {
			const res = await post("gomez", {
				...FORM,
				match: "Repeat Rail",
				merchant: "Repeat Rail",
				requestId: request,
			});
			expect(aliasSaveResultSchema.parse(await res.json())).toEqual(first);
		}
		expect(await counts()).toEqual(after);
		const changed = await post("gomez", {
			...FORM,
			match: "Repeat Rail",
			merchant: "Other Name",
			requestId: request,
		});
		expect(await refused(changed)).toMatchObject({ status: 409, code: "conflict" });
		expect(await counts()).toEqual(after);
		// A repeat is the answer even after the row was changed since.
		await saved({ id: `alias-req-${request}`, match: "Repeat Rail", merchant: "Renamed Rail" });
		const again = await post("gomez", {
			...FORM,
			match: "Repeat Rail",
			merchant: "Repeat Rail",
			requestId: request,
		});
		expect(aliasSaveResultSchema.parse(await again.json())).toEqual(first);
	});

	test("the same request id with any one field different is a 409, and writes nothing", async () => {
		const request = requestId();
		const body = {
			...FORM,
			match: "Field Rail",
			merchant: "Field Rail Co",
			envelopeId: "shopping",
			owner: "gomez",
			cardPayment: true,
			requestId: request,
		};
		expect((await post("gomez", body)).status).toBe(200);
		const after = await counts();
		for (const change of [
			{ match: "Field Rail 2" },
			{ merchant: "Other" },
			{ envelopeId: "groceries" },
			{ owner: "morticia" },
			{ cardPayment: false },
			{ notes: "Other." },
			{ id: "alias-001" },
		]) {
			expect(
				await refused(await post("gomez", { ...body, ...change })),
				JSON.stringify(change),
			).toMatchObject({
				status: 409,
			});
		}
		const bare = {
			...FORM,
			match: "Field Rail",
			merchant: "Field Rail Co",
			cardPayment: true,
			requestId: request,
		};
		expect((await post("gomez", bare)).status).toBe(409);
		expect(await counts()).toEqual(after);
	});

	test("the repeat of a refusal is read again (nothing was kept), and its words can change", async () => {
		const request = requestId();
		const body = {
			...FORM,
			match: "Retry Rail",
			merchant: "Retry Rail",
			envelopeId: "nope",
			requestId: request,
		};
		expect(await (await post("gomez", body)).json()).toMatchObject({ kind: "refused" });
		const fixed = { ...FORM, match: "Retry Rail", merchant: "Retry Rail", requestId: request };
		expect(await (await post("gomez", fixed)).json()).toMatchObject({ kind: "saved" });
	});

	test("another person's request id, an answer that isn't a save's, or one used by a removal, is a 409", async () => {
		const asked = (match: string) =>
			JSON.stringify([null, match, FORM.merchant, null, null, false, FORM.notes]);
		const line = (actor: string, match: string, request: string, answer: object) =>
			sql(
				`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, before, after)
				 VALUES ('2026-12-03T14:00:00.000Z', 'person', '${actor}', 'create', 'aliases', 'alias-other', NULL, '${JSON.stringify({ requestId: request, request: asked(match), answer })}')`,
			);
		const theirs = requestId();
		await line("morticia", "Theirs Rail", theirs, { kind: "saved", id: "alias-other" });
		expect(
			await refused(await post("gomez", { ...FORM, match: "Theirs Rail", requestId: theirs })),
		).toMatchObject({ status: 409 });
		const odd = requestId();
		await line("gomez", "Odd Rail", odd, { kind: "removed" });
		expect(await refused(await post("gomez", { ...FORM, match: "Odd Rail", requestId: odd }))).toMatchObject({
			status: 409,
		});
		const used = requestId();
		const made = await saved({ match: "Used Rail", merchant: "Used Rail" });
		expect((await remove("gomez", made.kind === "saved" ? made.id : "", { requestId: used })).status).toBe(
			200,
		);
		expect(
			await refused(
				await post("gomez", { ...FORM, match: "Used Rail 2", merchant: "Used Rail", requestId: used }),
			),
		).toMatchObject({ status: 409 });
	});

	test("the body is strict and bounded: unknown fields, a missing field and a big body are refused", async () => {
		const before = await counts();
		const base = { ...FORM, requestId: requestId() };
		expect((await post("gomez", { ...base, createdBy: "gomez" })).status).toBe(400);
		expect((await post("gomez", { ...base, archivedAt: "2026-12-01T00:00:00Z" })).status).toBe(400);
		expect((await post("gomez", { ...base, requestId: "" })).status).toBe(400);
		expect((await post("gomez", { match: "x" })).status).toBe(400);
		expect((await post("gomez", { ...base, notes: "x".repeat(401) })).status).toBe(400);
		expect((await post("gomez", { ...base, notes: "x".repeat(20_000) })).status).toBe(413);
		expect(await counts()).toEqual(before);
	});
});

describe("POST /api/aliases with an id: changing a row", () => {
	test("changes the row, keeps its id and writes a before and after audit line", async () => {
		const created = await saved({ match: "Change Rail", merchant: "Change Rail", envelopeId: "shopping" });
		const id = created.kind === "saved" ? created.id : "";
		const before = await counts();
		const request = requestId();
		const answer = await saved({
			id,
			match: "Change Rail",
			merchant: "Changed Rail Co.",
			owner: "gomez",
			cardPayment: true,
			notes: "Now with an owner.",
			requestId: request,
		});
		expect(answer).toEqual({ kind: "saved", id });
		expect((await snapshot()).aliases.find((a) => a.id === id)).toEqual({
			id,
			match: "Change Rail",
			merchant: "Changed Rail Co.",
			owner: "gomez",
			cardPayment: true,
			notes: "Now with an owner.",
		});
		expect(await counts()).toEqual({ aliases: before.aliases, audit: before.audit + 1 });
		const [line] = await rows(
			`SELECT action, before, after FROM audit_log WHERE record_id = '${id}' AND action = 'update'`,
		);
		expect(JSON.parse(String(line?.before))).toEqual({
			match: "Change Rail",
			merchant: "Change Rail",
			envelopeId: "shopping",
			owner: null,
			cardPayment: false,
			varies: false,
			notes: "Monthly box.",
		});
		expect(JSON.parse(String(line?.after))).toMatchObject({
			merchant: "Changed Rail Co.",
			envelopeId: null,
			owner: "gomez",
			cardPayment: true,
			requestId: request,
		});
	});

	test("keeping its own Match is fine; taking another row's words is refused", async () => {
		const created = await saved({ match: "Own Rail", merchant: "Own Rail" });
		const id = created.kind === "saved" ? created.id : "";
		expect(await saved({ id, match: "own rail", merchant: "Own Rail 2" })).toEqual({ kind: "saved", id });
		const clash = await (
			await post("gomez", { ...FORM, id, match: "Model Rail", merchant: "x", requestId: requestId() })
		).json();
		expect(clash).toMatchObject({ kind: "refused", first: "match" });
	});

	test("a repeat writes nothing more", async () => {
		const created = await saved({ match: "Twice Rail", merchant: "Twice Rail" });
		const id = created.kind === "saved" ? created.id : "";
		const request = requestId();
		const body = { ...FORM, id, match: "Twice Rail", merchant: "Twice Rail II", requestId: request };
		const first = await (await post("gomez", body)).json();
		const after = await counts();
		expect(await (await post("gomez", body)).json()).toEqual(first);
		expect(await counts()).toEqual(after);
		expect(await refused(await post("gomez", { ...body, id: "alias-001" }))).toMatchObject({ status: 409 });
	});

	test("a row that isn't there (never was, or removed) is gone, and nothing is written", async () => {
		const before = await counts();
		const missing = await post("gomez", { ...FORM, id: "alias-nope", requestId: requestId() });
		expect(aliasSaveResultSchema.parse(await missing.json())).toEqual({
			kind: "gone",
			message: ALIAS_GONE_WORDS,
		});
		const created = await saved({ match: "Soon Gone Rail", merchant: "Soon Gone Rail" });
		const id = created.kind === "saved" ? created.id : "";
		expect((await remove("gomez", id)).status).toBe(200);
		const mid = await counts();
		const late = await post("gomez", { ...FORM, id, requestId: requestId() });
		expect(await late.json()).toEqual({ kind: "gone", message: ALIAS_GONE_WORDS });
		expect(await counts()).toEqual(mid);
		expect(mid.aliases).toBe(before.aliases + 1);
	});
});

describe("POST /api/aliases/:id/remove", () => {
	test("archives the row: it leaves the snapshot and the list, stays in the table, and is audited", async () => {
		const created = await saved({ match: "Remove Rail", merchant: "Remove Rail" });
		const id = created.kind === "saved" ? created.id : "";
		const before = await counts();
		const request = requestId();
		const res = await remove("gomez", id, { requestId: request });
		expect(aliasRemoveResultSchema.parse(await res.json())).toEqual({ kind: "removed" });
		expect((await snapshot()).aliases.map((a) => a.id)).not.toContain(id);
		expect(JSON.stringify(await (await call("/api/aliases", { as: "gomez" })).json())).not.toContain(id);
		const [row] = await rows(`SELECT match, archived_at FROM aliases WHERE id = '${id}'`);
		expect(row).toEqual({ match: "Remove Rail", archived_at: "2026-12-03T15:00:00.000Z" });
		expect(await counts()).toEqual({ aliases: before.aliases, audit: before.audit + 1 });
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

	test("an archived alias no longer matches a bank line, and the words are free to use again", async () => {
		const line = { text: "Purchase authorized on 12/01 PILLORY PIES NJ", moneyIn: false };
		const created = await saved({ match: "Pillory Pies", merchant: "Pillory Pies" });
		const id = created.kind === "saved" ? created.id : "";
		expect(tryLine(await snapshot(), line)).toMatchObject({ kind: "alias", aliasId: id });
		await remove("gomez", id);
		expect(tryLine(await snapshot(), line)).toMatchObject({ kind: "none" });
		expect(await saved({ match: "Pillory Pies", merchant: "Pillory Pies Again" })).toMatchObject({
			kind: "saved",
		});
	});

	test("a repeat of the request answers the same and writes nothing more", async () => {
		const created = await saved({ match: "Again Rail", merchant: "Again Rail" });
		const id = created.kind === "saved" ? created.id : "";
		const request = requestId();
		expect((await remove("gomez", id, { requestId: request })).status).toBe(200);
		const after = await counts();
		const repeat = await remove("gomez", id, { requestId: request });
		expect(await repeat.json()).toEqual({ kind: "removed" });
		expect(await counts()).toEqual(after);
		// The same id for another row, or for a save, is a 409.
		expect(await refused(await remove("gomez", "alias-001", { requestId: request }))).toMatchObject({
			status: 409,
		});
		expect(await refused(await post("gomez", { ...FORM, requestId: request }))).toMatchObject({
			status: 409,
		});
	});

	test("a row already removed, or never there, is gone and writes nothing", async () => {
		const created = await saved({ match: "Twice Removed", merchant: "Twice Removed" });
		const id = created.kind === "saved" ? created.id : "";
		await remove("gomez", id);
		const after = await counts();
		for (const target of [id, "alias-nope"]) {
			const res = await remove("gomez", target);
			expect(res.status).toBe(200);
			expect(aliasRemoveResultSchema.parse(await res.json())).toEqual({
				kind: "gone",
				message: ALIAS_GONE_WORDS,
			});
		}
		expect(await counts()).toEqual(after);
	});

	test("a Member is refused (403) before anything is read, and nothing changes", async () => {
		const before = await counts();
		expect(await refused(await remove("morticia", "alias-001"))).toMatchObject({
			status: 403,
			code: "forbidden",
		});
		expect((await remove("morticia", "alias-001", {})).status).toBe(403);
		expect((await remove("nobody", "alias-001")).status).toBe(401);
		expect(await counts()).toEqual(before);
		expect((await snapshot()).aliases.map((a) => a.id)).toContain("alias-001");
	});

	test("the body is strict: no request id, or an extra field, is a 400", async () => {
		expect((await remove("gomez", "alias-001", {})).status).toBe(400);
		expect((await remove("gomez", "alias-001", { requestId: requestId(), archivedAt: "x" })).status).toBe(
			400,
		);
		expect((await snapshot()).aliases.map((a) => a.id)).toContain("alias-001");
	});
});

describe("the database keeps aliases", () => {
	test("none is ever deleted: every row removed above is still in the table", async () => {
		const [archived] = await rows(`SELECT COUNT(*) AS n FROM aliases WHERE archived_at IS NOT NULL`);
		expect(Number(archived?.n)).toBeGreaterThan(3);
		await expect(env.DB.prepare(`DELETE FROM aliases WHERE archived_at IS NOT NULL`).run()).rejects.toThrow(
			/archived, never deleted/,
		);
	});
});

describe("the most recent lines are capped", () => {
	test("at 200, the newest first", async () => {
		expect(RECENT_LINE_LIMIT).toBe(200);
		const statements = Array.from({ length: 205 }, (_, i) =>
			env.DB.prepare(
				`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
				 VALUES (?, '2026-11-15', -100, 'posted', 'bank', 1, ?, 'household', '2026-11-15T12:00:00.000Z', '2026-11-15T12:00:00.000Z')`,
			).bind(`cap-${String(i).padStart(3, "0")}`, `Capped line ${String(i).padStart(3, "0")}`),
		);
		await env.DB.batch(statements);
		const lines = (await snapshot()).lines;
		expect(lines).toHaveLength(200);
		// Everything dated after the 15th comes first; then the 15th's lines, last id first.
		const capped = lines.map((l) => l.text).filter((text) => text.startsWith("Capped line"));
		expect(capped[0]).toBe("Capped line 204");
		expect(lines.map((l) => l.text)).not.toContain("Edge line");
	});
});

describe("a row id that is taken but isn't this request's", () => {
	test("is an error (500, no detail), and nothing is written", async () => {
		const request = requestId();
		await sql(
			`INSERT INTO aliases (id, match, merchant, card_payment, notes, created_at)
			 VALUES ('alias-req-${request}', 'Taken Rail', 'Taken Rail', 0, '', '2026-12-01T00:00:00.000Z')`,
		);
		const before = await counts();
		const res = await post("gomez", { ...FORM, match: fresh(), merchant: fresh(), requestId: request });
		expect(res.status).toBe(500);
		expect(await counts()).toEqual(before);
	});
});

describe("the writes themselves guard the row and the request (a race between two presses)", () => {
	const db = () => createDb(env.DB);
	/** The moment of a press: a later press is a few milliseconds later. */
	const clockAt = (ms: number) => ({
		now: new Date(Date.parse("2026-12-03T15:00:00.000Z") + ms),
		today: parseIsoDate("2026-12-03"),
		timeZone: "America/New_York",
		overridden: true,
	});
	const clock = clockAt(0);
	const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
	const fields = (merchant: string) => ({
		match: "Race Rail",
		merchant,
		envelopeId: null,
		owner: null,
		cardPayment: false,
		varies: false,
		notes: "",
	});
	const base = (requestId: string) => ({
		requestId,
		request: "asked",
		viewer,
		clock,
		answer: { kind: "saved", id: "x" },
	});
	const make = async (match: string): Promise<string> => {
		const made = await saved({ match, merchant: match });
		return made.kind === "saved" ? made.id : "";
	};
	const merchantOf = async (id: string) =>
		(await rows(`SELECT merchant FROM aliases WHERE id = '${id}'`))[0]?.merchant;

	test("a change goes through once and reports it; a row archived meanwhile changes nothing and writes no line", async () => {
		const id = await make("Race One");
		const request = requestId();
		expect(
			await persistAliasChange(db(), {
				...base(request),
				id,
				before: fields("Race One"),
				fields: fields("Changed"),
			}),
		).toBe(true);
		expect(await merchantOf(id)).toBe("Changed");
		await sql(`UPDATE aliases SET archived_at = '2026-12-03T14:00:00.000Z' WHERE id = '${id}'`);
		const before = await counts();
		expect(
			await persistAliasChange(db(), {
				...base(requestId()),
				clock: clockAt(5),
				id,
				before: fields("Changed"),
				fields: fields("Late"),
			}),
		).toBe(false);
		expect(await merchantOf(id)).toBe("Changed");
		expect(await counts()).toEqual(before);
	});

	test("a request id that already has a line writes no second line and changes nothing", async () => {
		const id = await make("Race Two");
		const request = requestId();
		await persistAliasChange(db(), {
			...base(request),
			id,
			before: fields("Race Two"),
			fields: fields("First"),
		});
		const before = await counts();
		expect(
			await persistAliasChange(db(), {
				...base(request),
				clock: clockAt(5),
				id,
				before: fields("First"),
				fields: fields("Second"),
			}),
		).toBe(false);
		expect(await merchantOf(id)).toBe("First");
		expect(await counts()).toEqual(before);
	});

	test("a removal goes through once and reports it; an archived row, or a request id with a line, writes nothing", async () => {
		const id = await make("Race Three");
		const other = await make("Race Four");
		const request = requestId();
		expect(await persistAliasRemove(db(), { ...base(request), id })).toBe(true);
		const before = await counts();
		expect(await persistAliasRemove(db(), { ...base(requestId()), clock: clockAt(5), id })).toBe(false);
		expect(await persistAliasRemove(db(), { ...base(request), clock: clockAt(5), id: other })).toBe(false);
		expect(await counts()).toEqual(before);
		expect(await rows(`SELECT archived_at FROM aliases WHERE id = '${other}'`)).toEqual([
			{ archived_at: null },
		]);
	});
});

describe("GET /api/aliases/names: what the Ledger's type-ahead suggests from (MR-201)", () => {
	const names = async (as: Who) => {
		const res = await call("/api/aliases/names", { as });
		expect(res.status).toBe(200);
		return aliasNamesSchema.parse(await res.json()).names;
	};

	test("is open to both roles; the Admin gets each Match, a Member names only", async () => {
		const admin = await names("gomez");
		expect(admin.find((n) => n.name === "Graveside Grocer")).toEqual({
			name: "Graveside Grocer",
			match: "Graveside",
		});
		const member = await names("morticia");
		expect(member.map((n) => n.name)).toEqual(admin.map((n) => n.name));
		expect(JSON.stringify(member)).not.toContain("match");
		expect((await call("/api/aliases/names", { as: "nobody" })).status).toBe(401);
	});

	test("leaves out an archived alias, and one tied to a private envelope the viewer did not make", async () => {
		await sql(
			`INSERT INTO aliases (id, match, merchant, envelope_id, card_payment, notes, created_at)
			 VALUES ('nm-private', 'Tiny Tracks', 'Tiny Tracks Hobby', 'trains', 0, '', '2026-12-01T00:00:00.000Z')`,
		);
		await sql(
			`INSERT INTO aliases (id, match, merchant, card_payment, notes, created_at, archived_at)
			 VALUES ('nm-gone', 'Old Haunt', 'Old Haunt Diner', 0, '', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z')`,
		);
		// The train set is Gomez's own private envelope: he sees the alias tied to it, Morticia never does.
		expect((await names("gomez")).map((n) => n.name)).toContain("Tiny Tracks Hobby");
		const member = JSON.stringify(await names("morticia"));
		expect(member).not.toContain("Tiny Tracks");
		for (const who of ["gomez", "morticia"] as const) {
			expect(JSON.stringify(await names(who))).not.toContain("Old Haunt");
		}
	});
});

describe("one alias per place (MR-200)", () => {
	test("a new alias for a place that has one is refused with the one named, and writes nothing", async () => {
		const before = await counts();
		for (const merchant of ["Hemlock & Co.", "hemlock and co", " HEMLOCK  &  CO "]) {
			const res = await post("gomez", {
				...FORM,
				match: fresh(),
				merchant,
				requestId: requestId(),
			});
			expect(await res.json()).toEqual({
				kind: "refused",
				errors: { merchant: 'There\'s already an alias called "Hemlock & Co.": use it, or merge them.' },
				first: "merchant",
			});
		}
		expect(await counts()).toEqual(before);
	});

	test("renaming a row into another row's name is refused; keeping its own name is fine", async () => {
		const before = await counts();
		const clash = await post("gomez", {
			...FORM,
			id: "alias-002",
			match: "Graveside Fuel",
			merchant: "graveside grocer",
			requestId: requestId(),
		});
		expect(await clash.json()).toMatchObject({
			kind: "refused",
			errors: { merchant: 'There\'s already an alias called "Graveside Grocer": use it, or merge them.' },
		});
		expect(await counts()).toEqual(before);
		const same = await post("gomez", {
			...FORM,
			id: "alias-002",
			match: "Graveside Fuel",
			merchant: "Graveside Fuel",
			notes: "Fuel is not groceries.",
			requestId: requestId(),
		});
		expect(await same.json()).toEqual({ kind: "saved", id: "alias-002" });
	});

	test("an old duplicate still loads, is flagged with the rest of its name's group, and can still be edited", async () => {
		await sql(
			`INSERT INTO aliases (id, match, merchant, card_payment, notes, created_at)
			 VALUES ('dup-1', 'Dup Spot One', 'Dup Spot', 0, '', '2026-12-01T00:00:00.000Z'),
			        ('dup-2', 'Dup Spot Two', 'dup spot', 0, '', '2026-12-01T00:00:00.000Z')`,
		);
		const snap = await snapshot();
		expect(snap.aliases.filter((a) => a.merchant.toLowerCase() === "dup spot")).toHaveLength(2);
		const page = aliasesPage(snap);
		expect(page.rows.find((r) => r.id === "dup-1")?.sameNameIds).toEqual(["dup-1", "dup-2"]);
		expect(page.rows.find((r) => r.id === "dup-1")?.problems).toEqual([
			'1 other alias is also called "Dup Spot": merge them into one',
		]);
		const edit = await post("gomez", {
			...FORM,
			id: "dup-2",
			match: "Dup Spot Two",
			merchant: "dup spot",
			notes: "Edited.",
			requestId: requestId(),
		});
		expect(await edit.json()).toEqual({ kind: "saved", id: "dup-2" });
	});
});

describe("one alias, several spellings (MR-200)", () => {
	test("an edit adds a spelling to the Match, and a line with it now reads as the alias", async () => {
		const res = await post("gomez", {
			...FORM,
			id: "alias-003",
			match: "Hemlock & Co | HLMK CO",
			merchant: "Hemlock & Co.",
			envelopeId: "shopping",
			notes: "",
			requestId: requestId(),
		});
		expect(await res.json()).toEqual({ kind: "saved", id: "alias-003" });
		const snap = await snapshot();
		expect(snap.aliases.find((a) => a.id === "alias-003")?.match).toBe("Hemlock & Co | HLMK CO");
		expect(tryLine(snap, { text: "HLMK CO 12", moneyIn: false })).toMatchObject({
			kind: "alias",
			aliasId: "alias-003",
		});
	});

	test("a spelling another alias already has is refused, naming that alias", async () => {
		const res = await post("gomez", {
			...FORM,
			id: "alias-001",
			match: "Graveside | hlmk co!",
			merchant: "Graveside Grocer",
			envelopeId: "groceries",
			notes: "",
			requestId: requestId(),
		});
		const answer = aliasSaveResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "refused", first: "match" });
		expect(answer.kind === "refused" ? answer.errors.match : "").toContain("Hemlock & Co | HLMK CO");
	});

	test("a Match too long for one alias is refused in words by the same check", async () => {
		const spots = Array.from({ length: 50 }, (_, i) => `Spot ${String(i)}`).join(" | ");
		const res = await post("gomez", { ...FORM, match: spots, merchant: fresh(), requestId: requestId() });
		expect(await res.json()).toMatchObject({
			kind: "refused",
			errors: { match: "Keep the Match to 400 characters in all." },
		});
	});
});
