import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { tagBasis, type DefinedTag, type TagsSnapshot } from "@home-budget/core";
import {
	definedTagsListSchema,
	tagArchiveResultSchema,
	tagSaveResultSchema,
	tagsSnapshotSchema,
} from "@home-budget/core/wire";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Its tags: bill, subscription, gift (on the list) and old-crypt-fees (archived).
let made = 0;
const requestId = (): string => `tag-request-${String(++made).padStart(4, "0")}`;
let freshCount = 0;
/** A name no other test has used (letters and hyphens only: a tag name can't hold a digit). */
const fresh = (): string => {
	freshCount += 1;
	const letters = "abcdefghijklmnopqrstuvwxyz";
	const word = `${letters.charAt(Math.floor(freshCount / 26) % 26)}${letters.charAt(freshCount % 26)}`;
	return `fresh-${word}`;
};

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;
const counts = async () => ({ tags: await count("tags"), audit: await count("audit_log") });

/** Morticia's private envelope (Gomez may not see it): added once for the file. */
const addSurprise = async (): Promise<void> => {
	const there = await env.DB.prepare("SELECT 1 AS n FROM envelopes WHERE id = 'surprise'").first();
	if (there !== null) return;
	await env.DB.prepare(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
		 VALUES ('surprise', 'Surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 5000, 1, 0, 'morticia', '2026-12-01T10:00:00.000Z')`,
	).run();
};

const snapshot = async (as: Who = "gomez"): Promise<TagsSnapshot> => {
	const res = await call("/api/tags/snapshot", { as });
	expect(res.status).toBe(200);
	return tagsSnapshotSchema.parse(await res.json());
};
const tagOf = async (id: string): Promise<DefinedTag | undefined> =>
	(await snapshot()).tags.find((t) => t.id === id);
const post = (as: Who, body: unknown) => call("/api/tags", { as, method: "POST", body });
const archive = (as: Who, id: string, body: unknown) =>
	call(`/api/tags/${id}/archive`, { as, method: "POST", body });

const saved = async (body: object = {}) => {
	const name = fresh();
	const res = await post("gomez", {
		requestId: requestId(),
		name,
		label: `Label ${name}`,
		note: "",
		...body,
	});
	expect(res.status).toBe(200);
	return tagSaveResultSchema.parse(await res.json());
};
const made1 = async (over: object = {}): Promise<DefinedTag> => {
	const answer = await saved(over);
	if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
	const found = await tagOf(answer.id);
	if (found === undefined) throw new Error("not listed");
	return found;
};
const asBody = (t: DefinedTag, over: object = {}) => ({
	requestId: requestId(),
	id: t.id,
	basis: tagBasis(t),
	name: t.name,
	label: t.label,
	note: t.note,
	...over,
});

describe("GET /api/tags (the pickers' list)", () => {
	test("gives anyone signed in the tags on the list, by label, and leaves out an archived one", async () => {
		for (const who of ["gomez", "morticia"] as const) {
			const res = await call("/api/tags", { as: who });
			expect(res.status).toBe(200);
			const list = definedTagsListSchema.parse(await res.json());
			const names = list.tags.map((t) => t.name);
			expect(names.slice(0, 3)).toEqual(["bill", "gift", "subscription"]);
			expect(names).not.toContain("old-crypt-fees");
			expect(list.tags.every((t) => !t.archived)).toBe(true);
		}
		expect((await call("/api/tags")).status).toBe(401);
	});

	test("never carries the admin's note on a tag: a Member (and the picker) gets the id, name and label only", async () => {
		// The seeded Bill and Subscription rows hold a note for the admin.
		const rowsWithNotes = await rows("SELECT name FROM tags WHERE note <> '' AND archived_at IS NULL");
		expect(rowsWithNotes.length).toBeGreaterThan(0);
		for (const who of ["morticia", "gomez"] as const) {
			const res = await call("/api/tags", { as: who });
			const parsed = await res.clone().json<{ tags: Record<string, unknown>[] }>();
			const body = await res.text();
			expect(parsed.tags.length).toBeGreaterThan(0);
			for (const row of parsed.tags)
				expect(Object.keys(row).sort()).toEqual(["archived", "id", "label", "name"]);
			expect(body).not.toContain("Rent, power");
			expect(body).not.toContain("Streaming");
		}
		// The admin still reads the notes where they belong: the Tags page's own snapshot.
		const snap = await snapshot();
		expect(snap.tags.some((t) => t.note !== "")).toBe(true);
		expect((await call("/api/tags/snapshot", { as: "morticia" })).status).toBe(403);
	});
});

describe("GET /api/tags/snapshot", () => {
	test("is every row (archived too), the words that already mean something and the unknown words in the notes", async () => {
		const s = await snapshot();
		expect(s.tags.slice(0, 4).map((t) => [t.name, t.archived])).toEqual([
			["bill", false],
			["subscription", false],
			["gift", false],
			["old-crypt-fees", true],
		]);
		const kind = (tag: string) => s.words.find((w) => w.tag === tag)?.kind;
		expect(kind("groceries")).toBe("envelope");
		expect(kind("grocery")).toBe("envelope");
		expect(kind("fester")).toBe("fund");
		expect(kind("gomez")).toBe("owner");
		expect(kind("household")).toBe("owner");
		expect(kind("private")).toBe("hidden");
		// Gomez made the train set private to himself: he reads its tag.
		expect(kind("trains")).toBe("envelope");
	});

	test("hides another person's private envelope tag from the words, and reads a note's unknown words", async () => {
		await addSurprise();
		await env.DB.prepare(
			`UPDATE entries SET note = 'Candles #pumpkins #surprise #Pumpkins' WHERE id = 'entry-001'`,
		).run();
		const s = await snapshot("gomez");
		expect(s.words.map((w) => w.tag)).not.toContain("surprise");
		// The note reads #private to Gomez, which is a hidden word: it is not offered, and the real tag never leaves.
		expect(s.unlisted).toEqual([{ name: "pumpkins", count: 1 }]);
		expect(JSON.stringify(s)).not.toContain("surprise");
	});

	test("a Member is refused (403) and nobody is a 401", async () => {
		expect(await refused(await call("/api/tags/snapshot", { as: "morticia" }))).toMatchObject({
			status: 403,
			code: "forbidden",
		});
		expect((await call("/api/tags/snapshot")).status).toBe(401);
	});

	test("a Member is refused (403) before the body is read, and nobody is a 401, on every write route", async () => {
		const before = await counts();
		for (const path of ["/api/tags", "/api/tags/tag-1/archive"]) {
			expect(
				(await call(path, { as: "morticia", method: "POST", body: { nonsense: true } })).status,
				path,
			).toBe(403);
			expect((await call(path, { method: "POST", body: { nonsense: true } })).status, path).toBe(401);
		}
		expect(await counts()).toEqual(before);
	});
});

describe("POST /api/tags: a new row", () => {
	test("adds it, writes one audit line, and a repeat of the press writes nothing", async () => {
		const before = await counts();
		const request = requestId();
		const name = fresh();
		const body = {
			requestId: request,
			name: `  #${name.toUpperCase()} `,
			label: "  New   tag ",
			note: " What it is ",
		};
		const res = await post("gomez", body);
		expect(res.status).toBe(200);
		const answer = tagSaveResultSchema.parse(await res.json());
		expect(answer).toEqual({ kind: "saved", id: `tag-req-${request}`, change: "created" });
		expect(await counts()).toEqual({ tags: before.tags + 1, audit: before.audit + 1 });
		const [row] = await rows(`SELECT * FROM tags WHERE id = 'tag-req-${request}'`);
		expect(row).toMatchObject({
			name,
			label: "New tag",
			note: "What it is",
			created_at: "2026-12-03T15:00:00.000Z",
			archived_at: null,
		});
		const [line] = await rows(
			`SELECT action, table_name, actor_id, before, after FROM audit_log WHERE after LIKE '%${request}%'`,
		);
		expect(line).toMatchObject({ action: "create", table_name: "tags", actor_id: "gomez", before: null });
		expect(JSON.parse(String(line?.after))).toMatchObject({ name, label: "New tag", requestId: request });
		const again = await post("gomez", body);
		expect(tagSaveResultSchema.parse(await again.json())).toEqual(answer);
		expect(await counts()).toEqual({ tags: before.tags + 1, audit: before.audit + 1 });
		const other = await post("gomez", { ...body, label: "Another" });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		// Someone else's repeat of the id is refused too.
		const theirs = await post("morticia", body);
		expect(theirs.status).toBe(403);
		expect(await counts()).toEqual({ tags: before.tags + 1, audit: before.audit + 1 });
	});

	test("refuses a form core refuses, in core's words, and writes nothing", async () => {
		const before = await counts();
		const res = await post("gomez", {
			requestId: requestId(),
			name: "Eating Out",
			label: "",
			note: "n".repeat(250),
		});
		const answer = tagSaveResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "refused", first: "name" });
		if (answer.kind === "refused") expect(Object.keys(answer.errors)).toEqual(["name", "label", "note"]);
		expect(await counts()).toEqual(before);
	});

	test("refuses a name already on the list (archived or not), or a word that already means something", async () => {
		const before = await counts();
		const cases: [string, RegExp][] = [
			["bill", /already on the list/],
			["sub-scription", /already on the list/],
			["old-crypt-fees", /Restore it instead/],
			["groceries", /already an envelope's tag/],
			["grocery", /already an envelope's tag/],
			["eating-out", /already an envelope's tag/],
			["fester", /already a fund's tag/],
			["gomez", /already a person's tag/],
			["none", /takes a charge out of the envelopes/],
			["private", /can't be used as a tag/],
		];
		for (const [name, words] of cases) {
			const answer = tagSaveResultSchema.parse(
				await (await post("gomez", { requestId: requestId(), name, label: `X ${name}`, note: "" })).json(),
			);
			expect(answer, name).toMatchObject({ kind: "refused", first: "name" });
			if (answer.kind === "refused") expect(answer.errors.name, name).toMatch(words);
		}
		expect(await counts()).toEqual(before);
	});

	test("refuses a new name that is another tag's label, however it is spelled, and writes nothing", async () => {
		const row = await made1({ label: "Quarterly Treat" });
		const before = await counts();
		for (const name of ["quarterly-treat", "quarterlytreat"]) {
			const answer = tagSaveResultSchema.parse(
				await (await post("gomez", { requestId: requestId(), name, label: "Another one", note: "" })).json(),
			);
			expect(answer, name).toMatchObject({
				kind: "refused",
				first: "name",
				errors: { name: `Another tag already uses those words (#${row.name}).` },
			});
		}
		expect(await counts()).toEqual(before);
	});

	test("never says what another person's private envelope tag is", async () => {
		await addSurprise();
		const answer = tagSaveResultSchema.parse(
			await (
				await post("gomez", { requestId: requestId(), name: "surprise", label: "A secret", note: "" })
			).json(),
		);
		expect(answer).toMatchObject({
			kind: "refused",
			errors: { name: "#surprise can't be used as a tag. Pick another word." },
		});
	});

	test("the database refuses a twin name the page missed (hyphens ignored) and a changed name", async () => {
		const tag = await made1({ name: "twin-test", label: "Twin test" });
		await expect(
			env.DB.prepare(
				`INSERT INTO tags (id, name, label, note, created_at) VALUES ('x-twin', 'twintest', 'T', '', '2026-12-03T15:00:00.000Z')`,
			).run(),
		).rejects.toThrow(/already on the list/);
		await expect(
			env.DB.prepare(`UPDATE tags SET name = 'other' WHERE id = ?`).bind(tag.id).run(),
		).rejects.toThrow(/never changes/);
		await expect(env.DB.prepare(`DELETE FROM tags WHERE id = ?`).bind(tag.id).run()).rejects.toThrow(
			/never deleted/,
		);
		await expect(
			env.DB.prepare(
				`INSERT INTO tags (id, name, label, note, created_at) VALUES ('x-bad', 'Bad-', 'T', '', '2026-12-03T15:00:00.000Z')`,
			).run(),
		).rejects.toThrow(/CHECK/);
	});
});

describe("POST /api/tags: changing a row", () => {
	test("changes the label and note where it is, writes one audit line with before and after", async () => {
		const row = await made1();
		const before = await counts();
		const request = requestId();
		const res = await post("gomez", asBody(row, { requestId: request, label: "Changed", note: "Now noted" }));
		expect(tagSaveResultSchema.parse(await res.json())).toEqual({
			kind: "saved",
			id: row.id,
			change: "edited",
		});
		expect(await counts()).toEqual({ tags: before.tags, audit: before.audit + 1 });
		expect(await tagOf(row.id)).toMatchObject({ name: row.name, label: "Changed", note: "Now noted" });
		const [line] = await rows(`SELECT action, before, after FROM audit_log WHERE after LIKE '%${request}%'`);
		expect(line?.action).toBe("update");
		expect(JSON.parse(String(line?.before))).toEqual({ name: row.name, label: row.label, note: "" });
		expect(JSON.parse(String(line?.after))).toMatchObject({
			label: "Changed",
			note: "Now noted",
			requestId: request,
		});
	});

	test("refuses to rename a saved tag, and says nothing changed when nothing differs", async () => {
		const row = await made1();
		const before = await counts();
		const renamed = tagSaveResultSchema.parse(
			await (await post("gomez", asBody(row, { name: "something-else" }))).json(),
		);
		expect(renamed).toMatchObject({ kind: "refused", first: "name" });
		const same = tagSaveResultSchema.parse(await (await post("gomez", asBody(row))).json());
		expect(same).toEqual({ kind: "saved", id: row.id, change: "same" });
		expect(await counts()).toEqual(before);
	});

	test("is stale when the row changed since it was read, gone when it isn't there", async () => {
		const row = await made1();
		await post("gomez", asBody(row, { label: "First change" }));
		const before = await counts();
		const stale = tagSaveResultSchema.parse(
			await (await post("gomez", asBody(row, { label: "Second" }))).json(),
		);
		expect(stale).toMatchObject({ kind: "stale" });
		const gone = tagSaveResultSchema.parse(
			await (await post("gomez", asBody(row, { id: "tag-nope" }))).json(),
		);
		expect(gone).toMatchObject({ kind: "gone" });
		expect(await counts()).toEqual(before);
		expect((await tagOf(row.id))?.label).toBe("First change");
	});

	test("can fix the label of an archived tag", async () => {
		const row = await made1();
		await archive("gomez", row.id, { requestId: requestId(), basis: tagBasis(row), archived: true });
		const archivedRow = await tagOf(row.id);
		if (archivedRow === undefined) throw new Error("gone");
		const res = await post("gomez", asBody(archivedRow, { label: "Fixed while archived" }));
		expect(tagSaveResultSchema.parse(await res.json())).toMatchObject({ kind: "saved", change: "edited" });
		expect(await tagOf(row.id)).toMatchObject({ archived: true, label: "Fixed while archived" });
	});
});

describe("POST /api/tags/:id/archive", () => {
	test("archives a row (it leaves the pickers, never the table) and restores it, each with one audit line", async () => {
		const row = await made1();
		const before = await counts();
		const request = requestId();
		const res = await archive("gomez", row.id, { requestId: request, basis: tagBasis(row), archived: true });
		expect(tagArchiveResultSchema.parse(await res.json())).toEqual({
			kind: "archived",
			archived: true,
			same: false,
		});
		expect(await counts()).toEqual({ tags: before.tags, audit: before.audit + 1 });
		const [line] = await rows(
			`SELECT action, table_name, record_id FROM audit_log WHERE after LIKE '%${request}%'`,
		);
		expect(line).toMatchObject({ action: "archive", table_name: "tags", record_id: row.id });
		const [stored] = await rows(`SELECT archived_at FROM tags WHERE id = '${row.id}'`);
		expect(stored?.archived_at).toBe("2026-12-03T15:00:00.000Z");
		const list = definedTagsListSchema.parse(await (await call("/api/tags", { as: "morticia" })).json());
		expect(list.tags.map((t) => t.id)).not.toContain(row.id);
		// A repeat of the press gets the first answer and writes once.
		const again = await archive("gomez", row.id, {
			requestId: request,
			basis: tagBasis(row),
			archived: true,
		});
		expect(tagArchiveResultSchema.parse(await again.json())).toEqual({
			kind: "archived",
			archived: true,
			same: false,
		});
		expect(await counts()).toEqual({ tags: before.tags, audit: before.audit + 1 });
		// Restore it.
		const archivedRow = await tagOf(row.id);
		if (archivedRow === undefined) throw new Error("gone");
		const restored = await archive("gomez", row.id, {
			requestId: requestId(),
			basis: tagBasis(archivedRow),
			archived: false,
		});
		expect(tagArchiveResultSchema.parse(await restored.json())).toEqual({
			kind: "archived",
			archived: false,
			same: false,
		});
		const [back] = await rows(`SELECT archived_at FROM tags WHERE id = '${row.id}'`);
		expect(back?.archived_at).toBeNull();
		const [restoreLine] = await rows(
			`SELECT action FROM audit_log WHERE record_id = '${row.id}' ORDER BY id DESC LIMIT 1`,
		);
		expect(restoreLine?.action).toBe("restore");
	});

	test("says so when it is already so, writing nothing; stale and gone are answers", async () => {
		const row = await made1();
		const before = await counts();
		const same = await archive("gomez", row.id, {
			requestId: requestId(),
			basis: tagBasis(row),
			archived: false,
		});
		expect(tagArchiveResultSchema.parse(await same.json())).toEqual({
			kind: "archived",
			archived: false,
			same: true,
		});
		const stale = await archive("gomez", row.id, { requestId: requestId(), basis: "[]", archived: true });
		expect(tagArchiveResultSchema.parse(await stale.json())).toMatchObject({ kind: "stale" });
		const gone = await archive("gomez", "tag-nope", { requestId: requestId(), basis: "[]", archived: true });
		expect(tagArchiveResultSchema.parse(await gone.json())).toMatchObject({ kind: "gone" });
		expect(await counts()).toEqual(before);
	});

	test("refuses a body with something extra (strict), a 400", async () => {
		const row = await made1();
		const res = await archive("gomez", row.id, {
			requestId: requestId(),
			basis: tagBasis(row),
			archived: true,
			extra: 1,
		});
		expect(res.status).toBe(400);
	});
});

describe("GET /api/tags drops a tag whose word has come to mean something else", () => {
	// A tag row can be on the list first and an envelope made with the same word afterwards (or the row is old): ticking it in a note
	// would then write a word that moves money. The picker is told nothing about why, so the row just isn't offered.
	const inserted = [
		["zz-taken-envelope", "ticket", "Ticket"],
		["zz-taken-spelling", "grocery", "Grocery run"],
		["zz-taken-fund", "fester", "Fester gift"],
		["zz-taken-person", "morticia", "Morticia stuff"],
		["zz-taken-none", "none", "None"],
		["zz-taken-private", "private", "Private"],
		["zz-taken-hidden", "surprise", "Surprise"],
		["zz-taken-own", "trains", "Trains"],
		["zz-taken-free", "freeword", "Free word"],
	] as const;

	const offered = async (as: Who): Promise<string[]> =>
		definedTagsListSchema.parse(await (await call("/api/tags", { as })).json()).tags.map((t) => t.name);

	test("leaves out an envelope's, a spelling's, a fund's, a person's, #none's and a private envelope's word, for everyone", async () => {
		await addSurprise();
		await env.DB.prepare(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('ticket', 'Tickets', 'ticket', 'budget', 'custom', '2026-12-01', '2026-12-31', 5000, 0, 0, 'gomez', '2026-12-01T10:00:00.000Z')`,
		).run();
		for (const [id, name, label] of inserted) {
			await env.DB.prepare(
				"INSERT INTO tags (id, name, label, note, created_at) VALUES (?, ?, ?, '', '2026-12-01T10:00:00.000Z')",
			)
				.bind(id, name, label)
				.run();
		}
		for (const who of ["gomez", "morticia"] as const) {
			const names = await offered(who);
			expect(names, who).toContain("freeword");
			expect(names, who).toContain("bill");
			for (const [, name] of inserted.filter(([, name]) => name !== "freeword")) {
				expect(names, `${who}: #${name}`).not.toContain(name);
			}
		}
	});

	test("says nothing about why: every row is the same four fields, and nothing else comes with the list", async () => {
		for (const who of ["gomez", "morticia"] as const) {
			const body = await (await call("/api/tags", { as: who })).json<{ tags: Record<string, unknown>[] }>();
			expect(Object.keys(body)).toEqual(["tags"]);
			for (const row of body.tags)
				expect(Object.keys(row).sort()).toEqual(["archived", "id", "label", "name"]);
		}
	});

	test("brings a row back once its word is free again (nothing was deleted)", async () => {
		await env.DB.prepare(
			"UPDATE envelopes SET archived_at = NULL, tag = 'tickets' WHERE id = 'ticket'",
		).run();
		expect(await offered("gomez")).toContain("ticket");
		const stored = await rows("SELECT archived_at FROM tags WHERE name = 'ticket'");
		expect(stored).toEqual([{ archived_at: null }]);
	});
});
