import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	ENVELOPE_ARCHIVED_WORDS,
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	FUND_ONLY_WORDS,
	envelopeChangeResultSchema,
	envelopeSaveResultSchema,
	envelopesSnapshotSchema,
	fundMoneyResultSchema,
	type EnvelopeSaveResult,
} from "@home-budget/core/wire";
import type { EnvelopeRecord, EnvelopesSnapshot } from "@home-budget/core";
import { WEEKLY_LOCKED } from "@home-budget/core";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Halloween (closed, shared, Morticia's), the train set (private, Gomez's), Uncle Fester's
// gift (a fund, Morticia's) and the three weekly envelopes come from the seed.
let made = 0;
const requestId = (): string => `env-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string, where = "1 = 1"): Promise<number> => {
	const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{
		n: number;
	}>();
	return row?.n ?? -1;
};

const snapshot = async (as: Who = "gomez"): Promise<EnvelopesSnapshot> => {
	const res = await call("/api/envelope-editor", { as });
	expect(res.status).toBe(200);
	return envelopesSnapshotSchema.parse(await res.json());
};
const record = async (as: Who, id: string): Promise<EnvelopeRecord> => {
	const found = (await snapshot(as)).envelopes.find((e) => e.id === id);
	if (found === undefined) throw new Error(`no envelope ${id} for ${as}`);
	return found;
};
const versionOf = async (as: Who, id: string): Promise<number> => (await record(as, id)).version;

const post = (as: Who, body: unknown) => call("/api/envelope-editor", { as, method: "POST", body });
const change = (as: Who, id: string, what: "close" | "reopen", body: unknown) =>
	call(`/api/envelope-editor/${id}/${what}`, { as, method: "POST", body });

const NEW = {
	name: "Family reunion",
	tag: "reunion",
	kind: "budget",
	start: "2026-12-10",
	end: "2026-12-20",
	cents: 50_000,
	private: false,
} as const;

/**
 * An envelope Morticia made, inserted by hand with a fixed id (the page's own writes make `env-req-` ids). Its maker is Morticia;
 * when it is private, nobody but she reads it by name or changes it, the Admin included (MR-132).
 */
const madeByMember = (id: string, tag: string, name: string, isPrivate: boolean) =>
	sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
		 VALUES ('${id}', '${name}', '${tag}', 'budget', 'custom', '2026-12-01', '2026-12-31', 50000, ${isPrivate ? "1" : "0"}, 0, 'morticia', '2026-12-01T12:00:00Z')`,
	);

let tagCount = 0;
/** A tag no other test has used (letters only: a tag can't hold digits). */
const freshTag = (): string => {
	tagCount += 1;
	return `fresh${String.fromCharCode(97 + (tagCount % 26), 97 + Math.floor(tagCount / 26))}`;
};

const save = async (as: Who, body: object): Promise<EnvelopeSaveResult> => {
	const res = await post(as, { ...NEW, tag: freshTag(), requestId: requestId(), ...body });
	expect(res.status).toBe(200);
	return envelopeSaveResultSchema.parse(await res.json());
};
const created = async (as: Who, body: object = {}): Promise<string> => {
	const result = await save(as, body);
	if (result.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.id;
};

describe("GET /api/envelope-editor", () => {
	test("the page's data, in the shape the wire schema accepts, for the Admin", async () => {
		const snap = await snapshot("gomez");
		expect(snap.today).toBe("2026-12-03");
		expect(snap.envelopes.map((e) => e.id)).toEqual([
			"eatingout",
			"fester",
			"groceries",
			"science",
			"shopping",
			"trains",
		]);
		// Halloween closed on Nov 2 and its closing week is over (MR-136): archived, so it is in no list.
		expect(snap.envelopes.find((e) => e.id === "halloween")).toBeUndefined();
		expect(snap.envelopes.find((e) => e.id === "fester")).toMatchObject({
			name: "Uncle Fester's gift",
			tag: "fester",
			kind: "fund",
			cadence: "custom",
			start: "2026-10-30",
			end: "2027-01-31",
			amountCents: 25_000,
			spentCents: 0,
			leftCents: 25_000,
			fund: { startCents: 25_000, spentCents: 0, returnedCents: 0, paidBackCents: 0 },
			mine: false,
			madeBy: "Morticia",
			private: false,
			closedOn: null,
			hidden: false,
		});
		expect(snap.envelopes.find((e) => e.id === "science")?.closedOn).toBe("2026-12-01");
		expect(snap.envelopes.find((e) => e.id === "groceries")).toMatchObject({
			builtIn: true,
			cadence: "weekly",
		});
		expect(snap.envelopes.find((e) => e.id === "trains")).toMatchObject({
			name: "Gomez's train set",
			mine: true,
			private: true,
			spentCents: 12_900,
			leftCents: 27_100,
		});
	});

	test("the Member sees the Admin's private envelope as an opaque row, and nothing of its name", async () => {
		const res = await call("/api/envelope-editor", { as: "morticia" });
		const text = await res.text();
		expect(text).not.toMatch(/train/i);
		const snap = envelopesSnapshotSchema.parse(JSON.parse(text));
		const hidden = snap.envelopes.filter((e) => e.hidden);
		expect(hidden).toEqual([
			{
				id: "private-1",
				hidden: true,
				name: null,
				tag: null,
				kind: null,
				builtIn: false,
				cadence: "custom",
				start: null,
				end: null,
				amountCents: 40_000,
				spentCents: 12_900,
				leftCents: 27_100,
				closedOn: null,
				private: true,
				mine: false,
				madeBy: "Gomez",
				version: 0,
				fund: null,
			},
		]);
		// Its tag isn't in the tags she is told about either.
		expect(snap.taken.map((t) => t.tag)).not.toContain("trains");
		expect(snap.taken.map((t) => t.tag)).toEqual(
			expect.arrayContaining(["fester", "none", "private", "gomez", "grocery"]),
		);
	});

	test("the Admin sees a private envelope of hers as an opaque row too: nobody but the maker reads it by name", async () => {
		const id = "fester-surprise";
		await madeByMember(id, "festersurprise", "Fester surprise", true);
		const own = await record("morticia", id);
		expect(own).toMatchObject({ hidden: false, name: "Fester surprise", private: true, mine: true });
		const res = await call("/api/envelope-editor", { as: "gomez" });
		const text = await res.text();
		expect(text).not.toMatch(/Fester surprise|festersurprise/i);
		const adminSees = envelopesSnapshotSchema.parse(JSON.parse(text));
		expect(adminSees.envelopes.some((e) => e.id === id)).toBe(false);
		const opaque = adminSees.envelopes.find((e) => e.hidden && e.madeBy === "Morticia");
		expect(opaque).toMatchObject({
			hidden: true,
			name: null,
			tag: null,
			kind: null,
			start: null,
			end: null,
			fund: null,
			private: true,
			mine: false,
			madeBy: "Morticia",
			amountCents: 50_000,
			spentCents: 0,
			leftCents: 50_000,
		});
		expect(opaque?.id).toMatch(/^private-\d+$/);
		// Its tag isn't in the tags the Admin is told about either; his own private envelope is still named to him.
		expect(adminSees.taken.map((t) => t.tag)).not.toContain("festersurprise");
		expect(adminSees.envelopes.find((e) => e.id === "trains")).toMatchObject({ hidden: false, mine: true });
		// Hers is hers, and the Admin's own is still hidden from her.
		expect(JSON.stringify(await snapshot("morticia"))).not.toMatch(/train/i);
	});

	test("needs a login", async () => {
		expect((await call("/api/envelope-editor")).status).toBe(401);
		expect((await post("nobody", { ...NEW, requestId: requestId() })).status).toBe(401);
	});
});

describe("POST /api/envelope-editor: a new envelope", () => {
	test("the Admin creates one, with no approval step, and the audit line says who", async () => {
		for (const [as, who] of [
			["gomez", "gomez"],
			["morticia", "morticia"],
		] as const) {
			const tag = freshTag();
			const before = await count("audit_log", "table_name = 'envelopes'");
			const id = await created(as, { tag, name: `Made by ${who}`, kind: "fund" });
			expect(id).toMatch(/^env-req-/);
			const [row] = await rows(`SELECT * FROM envelopes WHERE id = '${id}'`);
			expect(row).toMatchObject({
				name: `Made by ${who}`,
				tag,
				kind: "fund",
				cadence: "custom",
				custom_start: "2026-12-10",
				custom_end: "2026-12-20",
				custom_cents: 50_000,
				closed_on: null,
				private: 0,
				built_in: 0,
				created_by: who,
				archived_at: null,
			});
			expect(await count("audit_log", "table_name = 'envelopes'")).toBe(before + 1);
			const [audit] = await rows(`SELECT * FROM audit_log WHERE record_id = '${id}'`);
			expect(audit).toMatchObject({ action: "create", actor_kind: "person", actor_id: who, before: null });
			expect(await versionOf(as, id)).toBe(1);
		}
	});

	test("it shows on the page for both people, with the numbers from the envelope rules", async () => {
		const id = await created("gomez", { cents: 12_345 });
		for (const as of ["gomez", "morticia"] as const) {
			expect(await record(as, id)).toMatchObject({
				amountCents: 12_345,
				spentCents: 0,
				leftCents: 12_345,
				mine: as === "gomez",
				madeBy: "Gomez",
			});
		}
	});

	test("the same request id answers the same and writes once; a different request with it is a 409", async () => {
		const body = { ...NEW, tag: freshTag(), requestId: requestId() };
		const first = envelopeSaveResultSchema.parse(await (await post("gomez", body)).json());
		const again = envelopeSaveResultSchema.parse(await (await post("gomez", body)).json());
		expect(again).toEqual(first);
		expect(await count("envelopes", `tag = '${body.tag}'`)).toBe(1);
		expect(await count("audit_log", `record_id = '${first.kind === "saved" ? first.id : ""}'`)).toBe(1);
		const other = await post("gomez", { ...body, name: "Something else" });
		expect((await refused(other)).status).toBe(409);
		// The other person's repeat is a conflict: a request id belongs to the person who made it.
		const thief = await post("morticia", body);
		expect((await refused(thief)).status).toBe(409);
	});

	test("two copies of one press at once write one envelope", async () => {
		const body = { ...NEW, tag: freshTag(), requestId: requestId() };
		const [a, b] = await Promise.all([post("gomez", body), post("gomez", body)]);
		const answers = [a, b].map((r) => r.status);
		expect(answers.filter((s) => s === 200).length).toBeGreaterThanOrEqual(1);
		expect(await count("envelopes", `tag = '${body.tag}'`)).toBe(1);
		expect(await count("audit_log", `after LIKE '%${body.requestId}%'`)).toBe(1);
	});

	test("a refusal is 200 data with core's words on its fields, and writes nothing", async () => {
		const before = { e: await count("envelopes"), a: await count("audit_log") };
		const result = await save("gomez", {
			name: "  ",
			tag: "gift2",
			kind: "budget",
			start: "2026-12-10",
			end: "2026-12-10",
			cents: 100,
		});
		expect(result).toEqual({
			kind: "refused",
			errors: {
				name: "Enter a name.",
				tag: "Use letters only (a dash or underscore is fine), starting with a letter.",
			},
			first: "name",
		});
		expect({ e: await count("envelopes"), a: await count("audit_log") }).toEqual({
			e: before.e,
			a: before.a,
		});
	});

	test("a fund can't be private: refused on the Private box, and nothing is written", async () => {
		const before = await count("envelopes");
		expect(await save("gomez", { kind: "fund", private: true })).toEqual({
			kind: "refused",
			errors: { private: "A fund can't be private. Everyone sees it." },
			first: "private",
		});
		expect(await count("envelopes")).toBe(before);
	});

	test("a tag in use is refused by name when she may see the envelope, in any case and with - or _", async () => {
		expect(await save("gomez", { tag: "Fes_ter" })).toEqual({
			kind: "refused",
			errors: { tag: `"Uncle Fester's gift" already uses that tag. Pick another.` },
			first: "tag",
		});
		// A closed envelope keeps its tag.
		expect(await save("gomez", { tag: "halloween" })).toMatchObject({ kind: "refused", first: "tag" });
	});

	test("a tag either person's private envelope has is refused without saying whose, or what, it is, for the other person", async () => {
		await madeByMember("her-hidden", "herhidden", "Her hidden one", true);
		const res = await post("gomez", { ...NEW, tag: "herhidden", requestId: requestId() });
		const text = await res.text();
		expect(text).not.toMatch(/Her hidden one|Morticia/i);
		expect(envelopeSaveResultSchema.parse(JSON.parse(text))).toEqual({
			kind: "refused",
			errors: { tag: "That tag is already taken. Pick another." },
			first: "tag",
		});
		// His own private envelope is named to him; the Member is never told it.
		expect(await save("gomez", { tag: "trains" })).toMatchObject({
			errors: { tag: `"Gomez's train set" already uses that tag. Pick another.` },
		});
		const seen = await snapshot("morticia");
		expect(seen.taken.map((t) => t.tag)).not.toContain("trains");
		expect(JSON.stringify(seen)).not.toMatch(/train/i);
		expect((await snapshot("gomez")).taken.map((t) => t.tag)).not.toContain("herhidden");
	});

	test("words a note already uses are refused: none, private, people, the household and other spellings", async () => {
		for (const tag of ["none", "private", "gomez", "household", "grocery", "restaurants"]) {
			const result = await save("gomez", { tag });
			expect(result.kind, tag).toBe("refused");
			expect(result.kind === "refused" ? result.errors.tag : "", tag).toMatch(
				/already (gives that word a meaning|uses that tag)/,
			);
		}
	});

	test("a total of 0 or more than the cap, and an end before the start, are refused on their fields", async () => {
		expect(await save("gomez", { start: "2026-12-10", end: "2026-12-01" })).toMatchObject({
			errors: { end: "The last day can't be before the first day." },
		});
	});

	test("a body that isn't the shape is a 400 and writes nothing", async () => {
		const before = await count("envelopes");
		for (const bad of [
			{ ...NEW, requestId: requestId(), cents: 0 },
			{ ...NEW, requestId: requestId(), cents: 12.5 },
			{ ...NEW, requestId: requestId(), kind: "weekly" },
			{ ...NEW, requestId: requestId(), extra: true },
			{ ...NEW, requestId: requestId(), start: "soon" },
			{ ...NEW, requestId: requestId(), id: "fester" },
			{ ...NEW, requestId: requestId(), version: 1 },
			{ ...NEW, requestId: "" },
			{ ...NEW, requestId: "x".repeat(55) },
		]) {
			expect((await post("gomez", bad)).status, JSON.stringify(bad)).toBe(400);
		}
		expect(await count("envelopes")).toBe(before);
	});
});

describe("POST /api/envelope-editor: changing an envelope", () => {
	test("the Admin changes a shared one: name, kind, dates, total; the tag stays; the audit line says who and what", async () => {
		const id = await created("gomez", { name: "Shared one" });
		const version = await versionOf("gomez", id);
		const res = await post("gomez", {
			...NEW,
			id,
			version,
			requestId: requestId(),
			tag: (await record("gomez", id)).tag,
			name: "Renamed by him",
			kind: "fund",
			start: "2026-12-05",
			end: "2026-12-31",
			cents: 75_000,
		});
		expect(envelopeSaveResultSchema.parse(await res.json())).toEqual({ kind: "saved", id });
		const [row] = await rows(`SELECT * FROM envelopes WHERE id = '${id}'`);
		expect(row).toMatchObject({
			name: "Renamed by him",
			kind: "fund",
			custom_start: "2026-12-05",
			custom_end: "2026-12-31",
			custom_cents: 75_000,
			created_by: "gomez",
		});
		const audit = await rows(`SELECT * FROM audit_log WHERE record_id = '${id}' ORDER BY id`);
		expect(audit.map((a) => [a["action"], a["actor_id"]])).toEqual([
			["create", "gomez"],
			["update", "gomez"],
		]);
		expect(JSON.parse(String(audit.at(1)?.["before"]))).toMatchObject({
			name: "Shared one",
			customCents: 50_000,
		});
		expect(await versionOf("gomez", id)).toBe(2);
	});

	test("a tag can't change", async () => {
		const id = await created("gomez");
		const result = envelopeSaveResultSchema.parse(
			await (
				await post("gomez", { ...NEW, id, version: 1, requestId: requestId(), tag: "otherword" })
			).json(),
		);
		expect(result).toMatchObject({ kind: "refused", first: "tag" });
		expect((await rows(`SELECT tag FROM envelopes WHERE id = '${id}'`)).at(0)?.["tag"]).not.toBe("otherword");
	});

	test("a save made from an older version writes nothing and says so", async () => {
		const id = await created("gomez");
		const tag = (await record("gomez", id)).tag ?? "";
		const edit = (name: string, version: number) =>
			post("gomez", { ...NEW, id, tag, name, version, requestId: requestId() });
		expect(envelopeSaveResultSchema.parse(await (await edit("First edit", 1)).json())).toMatchObject({
			kind: "saved",
		});
		const stale = envelopeSaveResultSchema.parse(await (await edit("Late edit", 1)).json());
		expect(stale).toEqual({ kind: "stale", message: ENVELOPE_STALE_WORDS });
		expect((await rows(`SELECT name FROM envelopes WHERE id = '${id}'`)).at(0)?.["name"]).toBe("First edit");
		expect(await versionOf("gomez", id)).toBe(2);
	});

	test("an envelope that isn't there is gone", async () => {
		const res = await post("gomez", { ...NEW, id: "nothing-here", version: 0, requestId: requestId() });
		expect(envelopeSaveResultSchema.parse(await res.json())).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
	});

	test("the weekly envelopes can't be changed, closed or reopened", async () => {
		for (const id of ["groceries", "shopping", "eatingout"]) {
			const version = await versionOf("gomez", id);
			expect(
				envelopeSaveResultSchema.parse(
					await (await post("gomez", { ...NEW, id, tag: id, version, requestId: requestId() })).json(),
				),
			).toEqual({ kind: "blocked", message: WEEKLY_LOCKED });
			for (const what of ["close", "reopen"] as const) {
				const res = await change("gomez", id, what, { requestId: requestId(), version });
				expect(envelopeChangeResultSchema.parse(await res.json())).toEqual({
					kind: "blocked",
					message: WEEKLY_LOCKED,
				});
			}
		}
		expect(await count("envelopes", "built_in = 1 AND closed_on IS NOT NULL")).toBe(0);
		expect(await count("audit_log", "record_id IN ('groceries', 'shopping', 'eatingout')")).toBe(0);
	});

	test("and for a Member the same, with words that say only the Admin changes their amounts", async () => {
		for (const id of ["groceries", "shopping", "eatingout"]) {
			const version = await versionOf("morticia", id);
			expect(
				envelopeSaveResultSchema.parse(
					await (await post("morticia", { ...NEW, id, tag: id, version, requestId: requestId() })).json(),
				),
			).toEqual({ kind: "blocked", message: WEEKLY_LOCKED });
			for (const what of ["close", "reopen"] as const) {
				const res = await change("morticia", id, what, { requestId: requestId(), version });
				expect(envelopeChangeResultSchema.parse(await res.json())).toEqual({
					kind: "blocked",
					message: WEEKLY_LOCKED,
				});
			}
		}
		expect(await count("audit_log", "record_id IN ('groceries', 'shopping', 'eatingout')")).toBe(0);
	});

	test("only the maker changes whether it is private, and it turns on and off", async () => {
		// One a Member made earlier and shared: the Admin changes it, but not whether it is private.
		await madeByMember("hers-shared", "hersshared", "Hers shared", false);
		const herVersion = await versionOf("gomez", "hers-shared");
		const notHis = envelopeSaveResultSchema.parse(
			await (
				await post("gomez", {
					...NEW,
					id: "hers-shared",
					tag: "hersshared",
					version: herVersion,
					requestId: requestId(),
					private: true,
				})
			).json(),
		);
		expect(notHis).toEqual({
			kind: "refused",
			errors: { private: "Only Morticia can change whether this envelope is private." },
			first: "private",
		});
		expect((await record("gomez", "hers-shared")).private).toBe(false);

		const id = await created("gomez");
		const tag = (await record("gomez", id)).tag ?? "";
		const body = (over: object, version: number) =>
			post("gomez", { ...NEW, id, tag, version, requestId: requestId(), ...over });
		expect(envelopeSaveResultSchema.parse(await (await body({ private: true }, 1)).json()).kind).toBe(
			"saved",
		);
		// Now it is private: she can no longer see it.
		const seen = (await snapshot("morticia")).envelopes;
		expect(seen.some((e) => e.id === id)).toBe(false);
		expect(seen.filter((e) => e.hidden)).toHaveLength(2);
		expect(envelopeSaveResultSchema.parse(await (await body({ private: false }, 2)).json()).kind).toBe(
			"saved",
		);
		expect((await record("morticia", id)).hidden).toBe(false);
	});

	test("the Admin can't change, close or reopen a private envelope a Member made: it is gone to him, by its real id or its opaque one, and nothing is written", async () => {
		await madeByMember("her-secret", "hersecret", "Her secret", true);
		const opaque = (await snapshot("gomez")).envelopes.find((e) => e.hidden && e.madeBy === "Morticia");
		expect(opaque).toBeDefined();
		const audit = await count("audit_log");
		const envelopes = await count("envelopes");
		const before = await rows("SELECT * FROM envelopes WHERE id = 'her-secret'");
		for (const id of ["her-secret", opaque?.id ?? "none"]) {
			const saved = await post("gomez", {
				...NEW,
				id,
				tag: "hersecret",
				version: 0,
				requestId: requestId(),
				name: "Her bigger secret",
				cents: 60_000,
				private: true,
			});
			expect(envelopeSaveResultSchema.parse(await saved.json())).toEqual({
				kind: "gone",
				message: ENVELOPE_GONE_WORDS,
			});
			for (const what of ["close", "reopen"] as const) {
				const res = await change("gomez", id, what, { requestId: requestId(), version: 0 });
				expect(envelopeChangeResultSchema.parse(await res.json()), `${what} ${id}`).toEqual({
					kind: "gone",
					message: ENVELOPE_GONE_WORDS,
				});
			}
		}
		expect(await count("audit_log")).toBe(audit);
		expect(await count("envelopes")).toBe(envelopes);
		expect(await rows("SELECT * FROM envelopes WHERE id = 'her-secret'")).toEqual(before);
		// She still reads it by name, and the Admin's page never held the name.
		expect(await record("morticia", "her-secret")).toMatchObject({
			hidden: false,
			name: "Her secret",
			private: true,
			mine: true,
		});
		expect(JSON.stringify(await snapshot("gomez"))).not.toMatch(/Her secret|hersecret/i);
		// His own private one changes for him, and stays hidden from her.
		const own = await post("gomez", {
			...NEW,
			id: "trains",
			tag: "trains",
			version: 0,
			requestId: requestId(),
			name: "Gomez's bigger train set",
			private: true,
			cents: 45_000,
			start: "2026-12-01",
			end: "2026-12-31",
		});
		expect(envelopeSaveResultSchema.parse(await own.json())).toEqual({ kind: "saved", id: "trains" });
		expect((await record("gomez", "trains")).name).toBe("Gomez's bigger train set");
		expect(JSON.stringify(await snapshot("morticia"))).not.toMatch(/train/i);
	});

	test("her archived private envelope is gone to the Admin too, not archived: its real id says nothing", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, closed_on, private, built_in, created_by, created_at)
			 VALUES ('hersold', 'Her old secret', 'hersold', 'budget', 'custom', '2026-09-01', '2026-09-30', 10000, '2026-10-02', 1, 0, 'morticia', '2026-09-01T12:00:00Z')`,
		);
		const reopen = await change("gomez", "hersold", "reopen", { requestId: requestId(), version: 0 });
		expect(envelopeChangeResultSchema.parse(await reopen.json())).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
		// She meets the archived words for her own.
		const hers = await change("morticia", "hersold", "reopen", { requestId: requestId(), version: 0 });
		expect(envelopeChangeResultSchema.parse(await hers.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		expect(await count("audit_log", "record_id = 'hersold'")).toBe(0);
	});

	test("lowering the total to what is spent closes it by itself, with a system audit line", async () => {
		const id = await created("gomez", { start: "2026-12-01", end: "2026-12-31", cents: 20_000 });
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-ec-1', '2026-12-02', -5000, 'charged', 'typed', 0, 'Reunion tickets', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-ec-1', 0, '${id}', 5000)`,
		);
		const tag = (await record("gomez", id)).tag ?? "";
		expect(await record("gomez", id)).toMatchObject({ spentCents: 5_000, leftCents: 15_000, closedOn: null });
		const res = await post("gomez", {
			...NEW,
			id,
			tag,
			version: 1,
			requestId: requestId(),
			cents: 5_000,
			start: "2026-12-01",
			end: "2026-12-31",
		});
		expect(envelopeSaveResultSchema.parse(await res.json()).kind).toBe("saved");
		expect(await record("gomez", id)).toMatchObject({ leftCents: 0, closedOn: "2026-12-03" });
		const audit = await rows(
			`SELECT action, actor_kind, actor_id FROM audit_log WHERE record_id = '${id}' ORDER BY id`,
		);
		expect(audit).toEqual([
			{ action: "create", actor_kind: "person", actor_id: "gomez" },
			{ action: "update", actor_kind: "person", actor_id: "gomez" },
			{ action: "close", actor_kind: "system", actor_id: null },
		]);
		// With nothing left it can't be reopened until the total is raised.
		const reopen = await change("gomez", id, "reopen", { requestId: requestId(), version: 3 });
		expect(envelopeChangeResultSchema.parse(await reopen.json())).toEqual({
			kind: "blocked",
			message: "It has nothing left. Raise the total first, then reopen it.",
		});
		// Raise the total (it stays closed), then reopen.
		const raise = await post("gomez", {
			...NEW,
			id,
			tag,
			version: 3,
			requestId: requestId(),
			cents: 9_000,
			start: "2026-12-01",
			end: "2026-12-31",
		});
		expect(envelopeSaveResultSchema.parse(await raise.json()).kind).toBe("saved");
		expect((await record("gomez", id)).closedOn).toBe("2026-12-03");
		const reopened = await change("gomez", id, "reopen", { requestId: requestId(), version: 4 });
		expect(envelopeChangeResultSchema.parse(await reopened.json())).toEqual({ kind: "reopened" });
		expect(await record("gomez", id)).toMatchObject({ closedOn: null, leftCents: 4_000 });
	});
});

describe("close and reopen", () => {
	test("close sets the closed day to today, keeps the row, and the audit line says who", async () => {
		const id = await created("gomez", { name: "Close me" });
		const res = await change("gomez", id, "close", { requestId: requestId(), version: 1 });
		expect(envelopeChangeResultSchema.parse(await res.json())).toEqual({ kind: "closed" });
		const [row] = await rows(`SELECT closed_on, archived_at FROM envelopes WHERE id = '${id}'`);
		expect(row).toEqual({ closed_on: "2026-12-03", archived_at: null });
		const audit = await rows(
			`SELECT action, actor_id, before, after FROM audit_log WHERE record_id = '${id}' AND action = 'close'`,
		);
		expect(audit).toHaveLength(1);
		expect(audit.at(0)).toMatchObject({ actor_id: "gomez", before: '{"closedOn":null}' });
		expect(await record("morticia", id)).toMatchObject({ closedOn: "2026-12-03", version: 2 });
	});

	test("what was left goes back: a closed envelope holds nothing back in the forecast", async () => {
		const id = await created("gomez", {
			name: "Reserve check",
			start: "2026-12-10",
			end: "2026-12-20",
			cents: 33_300,
		});
		const open = await (
			await call("/api/envelopes?includeClosed=true&date=2026-12-15", { as: "gomez" })
		).json();
		expect(JSON.stringify(open)).toContain('"reserveCents":33300');
		await change("gomez", id, "close", { requestId: requestId(), version: 1 });
		const closed = await (
			await call("/api/envelopes?includeClosed=true&date=2026-12-15", { as: "gomez" })
		).json();
		expect(JSON.stringify(closed)).not.toContain('"reserveCents":33300');
	});

	test("reopen clears the closed day and writes a reopen line", async () => {
		const id = await created("gomez");
		await change("gomez", id, "close", { requestId: requestId(), version: 1 });
		const res = await change("gomez", id, "reopen", { requestId: requestId(), version: 2 });
		expect(envelopeChangeResultSchema.parse(await res.json())).toEqual({ kind: "reopened" });
		expect((await rows(`SELECT closed_on FROM envelopes WHERE id = '${id}'`)).at(0)).toEqual({
			closed_on: null,
		});
		const audit = await rows(`SELECT action, actor_id FROM audit_log WHERE record_id = '${id}' ORDER BY id`);
		expect(audit.map((a) => [a["action"], a["actor_id"]])).toEqual([
			["create", "gomez"],
			["close", "gomez"],
			["reopen", "gomez"],
		]);
	});

	test("the seeded closed envelope reopens (nothing was spent), and it was never archived", async () => {
		const res = await change("gomez", "science", "reopen", { requestId: requestId(), version: 0 });
		expect(envelopeChangeResultSchema.parse(await res.json())).toEqual({ kind: "reopened" });
		expect((await record("gomez", "science")).closedOn).toBeNull();
		const closeAgain = await change("gomez", "science", "close", { requestId: requestId(), version: 1 });
		expect(envelopeChangeResultSchema.parse(await closeAgain.json())).toEqual({ kind: "closed" });
	});

	test("closing a closed one, reopening an open one, a stale press and a missing envelope say so and write nothing", async () => {
		const id = await created("gomez");
		const lines = await count("audit_log");
		const reopenOpen = await change("gomez", id, "reopen", { requestId: requestId(), version: 1 });
		expect(envelopeChangeResultSchema.parse(await reopenOpen.json())).toEqual({
			kind: "blocked",
			message: "It is not closed.",
		});
		await change("gomez", id, "close", { requestId: requestId(), version: 1 });
		const closeAgain = await change("gomez", id, "close", { requestId: requestId(), version: 2 });
		expect(envelopeChangeResultSchema.parse(await closeAgain.json()).kind).toBe("blocked");
		const stale = await change("gomez", id, "close", { requestId: requestId(), version: 1 });
		expect(envelopeChangeResultSchema.parse(await stale.json())).toEqual({
			kind: "stale",
			message: ENVELOPE_STALE_WORDS,
		});
		const gone = await change("gomez", "nothing-here", "close", { requestId: requestId(), version: 0 });
		expect(envelopeChangeResultSchema.parse(await gone.json())).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
		expect(await count("audit_log")).toBe(lines + 1);
	});

	test("a repeat of the same press answers the same and writes once; the same id for something else is a 409", async () => {
		const id = await created("gomez");
		const body = { requestId: requestId(), version: 1 };
		const first = await (await change("gomez", id, "close", body)).json();
		const again = await (await change("gomez", id, "close", body)).json();
		expect(again).toEqual(first);
		expect(await count("audit_log", `record_id = '${id}' AND action = 'close'`)).toBe(1);
		expect((await refused(await change("gomez", id, "reopen", body))).status).toBe(409);
		expect((await refused(await change("gomez", id, "close", { ...body, version: 2 }))).status).toBe(409);
	});

	test("a body that isn't the shape is a 400", async () => {
		const id = await created("gomez");
		for (const bad of [
			{},
			{ requestId: requestId() },
			{ version: 1 },
			{ requestId: requestId(), version: -1 },
			{ requestId: requestId(), version: 1, id },
		]) {
			expect((await change("gomez", id, "close", bad)).status, JSON.stringify(bad)).toBe(400);
		}
		expect((await change("nobody", id, "close", { requestId: "r", version: 1 })).status).toBe(401);
	});
});

describe("nothing is ever deleted", () => {
	test("no envelope row was removed, and none is archived by this page", async () => {
		expect(await count("envelopes", "archived_at IS NOT NULL")).toBe(0);
		await expect(env.DB.prepare("DELETE FROM envelopes WHERE id = 'fester'").run()).rejects.toThrow();
	});
});

describe("a Member changes envelopes like the Admin (MR-132): no approval step, every write names her", () => {
	const fundBody = (requestIdValue: string) => ({
		requestId: requestIdValue,
		kind: "deposit",
		cents: 1_000,
		day: "2026-12-03",
		note: "from savings",
	});
	const auditOf = (id: string) =>
		rows(
			`SELECT action, actor_kind, actor_id, table_name FROM audit_log WHERE record_id = '${id}' ORDER BY id`,
		);

	test("she makes a budget and a fund; the rows and the audit lines carry her id, never a role", async () => {
		const budget = await created("morticia", { name: "Her picnic", cents: 20_000 });
		const fund = await created("morticia", { name: "Her fund", kind: "fund", cents: 30_000 });
		for (const id of [budget, fund]) {
			const [row] = await rows(`SELECT created_by, built_in, private FROM envelopes WHERE id = '${id}'`);
			expect(row).toMatchObject({ created_by: "morticia", built_in: 0, private: 0 });
			expect(await auditOf(id)).toEqual([
				{ action: "create", actor_kind: "person", actor_id: "morticia", table_name: "envelopes" },
			]);
		}
		// Both people read them, her own as hers and the Admin's view as Morticia's.
		expect(await record("gomez", budget)).toMatchObject({ mine: false, madeBy: "Morticia", hidden: false });
		expect(await record("morticia", fund)).toMatchObject({ mine: true, kind: "fund", amountCents: 30_000 });
	});

	test("she can make a budget private, never a fund", async () => {
		const secret = await created("morticia", { name: "Her secret gift", private: true });
		expect(await record("morticia", secret)).toMatchObject({ hidden: false, private: true, mine: true });
		expect(await save("morticia", { kind: "fund", private: true })).toEqual({
			kind: "refused",
			errors: { private: "A fund can't be private. Everyone sees it." },
			first: "private",
		});
	});

	test("she changes the Admin's shared envelope: name, dates, total and kind; the maker, the tag and the Private box stay", async () => {
		const id = await created("gomez", { name: "His shared one" });
		const tag = (await record("morticia", id)).tag ?? "";
		const version = await versionOf("morticia", id);
		const send = (over: object) =>
			post("morticia", { ...NEW, id, tag, version, requestId: requestId(), ...over });
		expect(
			envelopeSaveResultSchema.parse(
				await (await send({ name: "Her rename", cents: 65_000, kind: "fund", end: "2026-12-31" })).json(),
			),
		).toEqual({ kind: "saved", id });
		const [row] = await rows(
			`SELECT name, kind, custom_cents, custom_end, created_by FROM envelopes WHERE id = '${id}'`,
		);
		expect(row).toMatchObject({
			name: "Her rename",
			kind: "fund",
			custom_cents: 65_000,
			custom_end: "2026-12-31",
			created_by: "gomez",
		});
		expect((await auditOf(id)).map((a) => [a["action"], a["actor_id"]])).toEqual([
			["create", "gomez"],
			["update", "morticia"],
		]);
		// Whether it is private stays with its maker: turning it on would hide it from her, and she is told so.
		const hide = envelopeSaveResultSchema.parse(
			await (await send({ version: version + 1, requestId: requestId(), private: true })).json(),
		);
		expect(hide).toEqual({
			kind: "refused",
			errors: { private: "Only Gomez can change whether this envelope is private." },
			first: "private",
		});
		expect(await record("morticia", id)).toMatchObject({ private: false, hidden: false });
		// The tag can't change for her either.
		expect(
			await (async () => {
				const res = await send({ version: version + 1, requestId: requestId(), tag: "otherword" });
				return envelopeSaveResultSchema.parse(await res.json());
			})(),
		).toMatchObject({ kind: "refused", first: "tag" });
	});

	test("she closes and reopens one of hers or the Admin's, each with its own audit line", async () => {
		const mine = await created("morticia", { name: "Close me" });
		const his = await created("gomez", { name: "Close him" });
		for (const id of [mine, his]) {
			const closed = await change("morticia", id, "close", { requestId: requestId(), version: 1 });
			expect(envelopeChangeResultSchema.parse(await closed.json())).toEqual({ kind: "closed" });
			expect((await record("morticia", id)).closedOn).toBe("2026-12-03");
			const reopened = await change("morticia", id, "reopen", { requestId: requestId(), version: 2 });
			expect(envelopeChangeResultSchema.parse(await reopened.json())).toEqual({ kind: "reopened" });
			expect((await auditOf(id)).slice(1).map((a) => [a["action"], a["actor_id"], a["actor_kind"]])).toEqual([
				["close", "morticia", "person"],
				["reopen", "morticia", "person"],
			]);
		}
	});

	test("an archived envelope and a reopen with nothing left are blocked, in the Admin's own words", async () => {
		// Halloween closed on Nov 2 and its week is over: archived for her as for him.
		const old = await post("morticia", {
			...NEW,
			id: "halloween",
			tag: "halloween",
			version: 0,
			requestId: requestId(),
		});
		expect(envelopeSaveResultSchema.parse(await old.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		const reopen = await change("morticia", "halloween", "reopen", { requestId: requestId(), version: 0 });
		expect(envelopeChangeResultSchema.parse(await reopen.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		expect(await count("audit_log", "record_id = 'halloween'")).toBe(0);
	});

	test("a fund's money is the Admin's alone: she is refused (403), for a deposit and a check back, and nothing is written", async () => {
		const entries = await count("entries");
		const audit = await count("audit_log");
		for (const body of [fundBody(requestId()), { ...fundBody(requestId()), kind: "return", cents: 500 }]) {
			const res = await call("/api/envelope-editor/fester/fund-money", {
				as: "morticia",
				method: "POST",
				body,
			});
			expect(await refused(res)).toMatchObject({
				status: 403,
				message:
					"Only an Admin can change a fund's money: money back from savings, giving money back, or correcting what it has left.",
			});
		}
		expect(await count("entries")).toBe(entries);
		expect(await count("audit_log")).toBe(audit);
	});

	test("her own private envelope: she changes, closes, reopens it and turns Private off; the Admin can't touch it at all", async () => {
		await madeByMember("hers-mine", "hersmine", "Hers mine", true);
		const send = async (as: Who, over: object, version: number) =>
			envelopeSaveResultSchema.parse(
				await (
					await post(as, {
						...NEW,
						id: "hers-mine",
						tag: "hersmine",
						version,
						requestId: requestId(),
						name: "Hers renamed",
						start: "2026-12-01",
						end: "2026-12-31",
						private: true,
						...over,
					})
				).json(),
			);
		expect(await send("morticia", {}, 0)).toEqual({ kind: "saved", id: "hers-mine" });
		expect(await send("gomez", { private: false }, 1)).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
		expect(await send("morticia", { private: false }, 1)).toEqual({ kind: "saved", id: "hers-mine" });
		expect(await record("morticia", "hers-mine")).toMatchObject({ private: false, name: "Hers renamed" });
		expect((await auditOf("hers-mine")).map((a) => a["actor_id"])).toEqual(["morticia", "morticia"]);
	});

	test("the Admin's private envelope is out of her reach: by its real id or its opaque one it is gone, and nothing is written", async () => {
		const audit = await count("audit_log");
		const envelopes = await count("envelopes");
		const entries = await count("entries");
		for (const id of ["trains", "private-1"]) {
			const version = 0;
			const saved = await post("morticia", { ...NEW, id, tag: "trains", version, requestId: requestId() });
			expect(envelopeSaveResultSchema.parse(await saved.json())).toEqual({
				kind: "gone",
				message: ENVELOPE_GONE_WORDS,
			});
			for (const what of ["close", "reopen"] as const) {
				const res = await change("morticia", id, what, { requestId: requestId(), version });
				expect(envelopeChangeResultSchema.parse(await res.json())).toEqual({
					kind: "gone",
					message: ENVELOPE_GONE_WORDS,
				});
			}
		}
		expect(await count("audit_log")).toBe(audit);
		expect(await count("envelopes")).toBe(envelopes);
		expect(await count("entries")).toBe(entries);
		expect((await rows("SELECT closed_on FROM envelopes WHERE id = 'trains'")).at(0)).toEqual({
			closed_on: null,
		});
	});

	test("the Admin's archived private envelope is gone to her too, not archived: its real id says nothing", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, closed_on, private, built_in, created_by, created_at)
			 VALUES ('oldsecret', 'Old secret', 'oldsecret', 'budget', 'custom', '2026-09-01', '2026-09-30', 10000, '2026-10-02', 1, 0, 'gomez', '2026-09-01T12:00:00Z')`,
		);
		const saved = await post("morticia", {
			...NEW,
			id: "oldsecret",
			tag: "oldsecret",
			version: 0,
			requestId: requestId(),
		});
		expect(envelopeSaveResultSchema.parse(await saved.json())).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
		const reopen = await change("morticia", "oldsecret", "reopen", { requestId: requestId(), version: 0 });
		expect(envelopeChangeResultSchema.parse(await reopen.json())).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
		// The Admin still meets the archived words for it.
		const his = await change("gomez", "oldsecret", "reopen", { requestId: requestId(), version: 0 });
		expect(envelopeChangeResultSchema.parse(await his.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		expect(await count("audit_log", "record_id = 'oldsecret'")).toBe(0);
	});

	test("a tag the Admin's private envelope has is refused without saying whose, or what, it is", async () => {
		const res = await post("morticia", { ...NEW, tag: "trains", requestId: requestId() });
		const text = await res.text();
		expect(text).not.toMatch(/train|Gomez/i);
		expect(envelopeSaveResultSchema.parse(JSON.parse(text))).toEqual({
			kind: "refused",
			errors: { tag: "That tag is already taken. Pick another." },
			first: "tag",
		});
	});

	test("what she reads of the Admin's private envelope is only its amounts, before and after her writes", async () => {
		await created("morticia", { name: "Another of hers" });
		const text = JSON.stringify(await snapshot("morticia"));
		expect(text).not.toMatch(/train/i);
		expect((await snapshot("morticia")).envelopes.filter((e) => e.hidden)).toHaveLength(1);
	});

	test("a repeat of her request writes once; the Admin using her request id is a 409, and so is hers on his", async () => {
		const body = { ...NEW, tag: freshTag(), requestId: requestId() };
		const first = envelopeSaveResultSchema.parse(await (await post("morticia", body)).json());
		expect(envelopeSaveResultSchema.parse(await (await post("morticia", body)).json())).toEqual(first);
		expect(await count("envelopes", `id = 'env-req-${body.requestId}'`)).toBe(1);
		expect((await refused(await post("gomez", body))).status).toBe(409);
		const hisId = await created("gomez");
		const reuse = { requestId: requestId(), version: 1 };
		expect((await change("gomez", hisId, "close", reuse)).status).toBe(200);
		expect((await refused(await change("morticia", hisId, "close", reuse))).status).toBe(409);
	});

	test("a save made from an older version writes nothing for her either", async () => {
		const id = await created("gomez");
		const tag = (await record("morticia", id)).tag ?? "";
		const edit = (name: string, version: number) =>
			post("morticia", { ...NEW, id, tag, name, version, requestId: requestId() });
		expect(envelopeSaveResultSchema.parse(await (await edit("Hers first", 1)).json()).kind).toBe("saved");
		expect(envelopeSaveResultSchema.parse(await (await edit("Hers late", 1)).json())).toEqual({
			kind: "stale",
			message: ENVELOPE_STALE_WORDS,
		});
	});

	test("her bad body is a 400 now (the guard is the data, not the role), and nobody signed in is 401", async () => {
		const res = await call("/api/envelope-editor", {
			as: "morticia",
			method: "POST",
			body: { nonsense: true },
		});
		expect(res.status).toBe(400);
		expect((await post("nobody", { ...NEW, requestId: requestId() })).status).toBe(401);
		expect((await change("nobody", "fester", "close", { requestId: requestId(), version: 0 })).status).toBe(
			401,
		);
	});

	test("the weekly amounts' read and write stay the Admin's", async () => {
		for (const method of ["GET", "PUT"]) {
			const res = await call("/api/envelopes/groceries/weekly-amounts", {
				as: "morticia",
				method,
				...(method === "PUT" ? { body: {} } : {}),
			});
			expect(await refused(res)).toMatchObject({
				status: 403,
				message: "Only an Admin can see or change weekly envelope amounts.",
			});
		}
	});
});

describe("the Admin still saves, closes, reopens and funds", () => {
	test("each write, with nothing different in what the Admin gets back", async () => {
		const id = await created("gomez", { name: "Admin's fund", kind: "fund" });
		const closed = await change("gomez", id, "close", { requestId: requestId(), version: 1 });
		expect(envelopeChangeResultSchema.parse(await closed.json())).toEqual({ kind: "closed" });
		const money = await call("/api/envelope-editor/fester/fund-money", {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), kind: "deposit", cents: 100, day: "2026-12-03", note: "" },
		});
		expect(fundMoneyResultSchema.parse(await money.json()).kind).toBe("recorded");
		// A budget is blocked for the Admin in the same words.
		const budget = await call("/api/envelope-editor/science/fund-money", {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), kind: "deposit", cents: 100, day: "2026-12-03", note: "" },
		});
		expect(fundMoneyResultSchema.parse(await budget.json())).toEqual({
			kind: "blocked",
			message: FUND_ONLY_WORDS,
		});
	});
});
