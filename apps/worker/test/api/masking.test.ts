import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { API_ROUTES } from "../../src/api/access.ts";
import { privacyFor, PRIVATE_NAME } from "../../src/api/privacy.ts";
import type { Household } from "../../src/api/load.ts";
import {
	auditHistoryPageSchema,
	christmasDataSchema,
	receiptGiftsResultSchema,
	envelopesSnapshotSchema,
	yearReviewViewSchema,
} from "@home-budget/core/wire";
import { call, client, ok, seedApi, sql } from "./helpers.ts";
import { OTHER_KEY, TEST_KEY } from "../simplefin/keys.ts";

seedApi();

// A private envelope Morticia made, with a charge in it. (The seed's private one is Gomez's train set.)
const surprise = async () => {
	await sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
		 VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
	);
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
		 VALUES ('entry-950', '2026-12-02', -3000, 'charged', 'typed', 0, 'Wrapping paper #surprise:30', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);
	await sql(
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-950', 0, 'surprise', 3000)`,
	);
};
beforeAll(surprise);

/** The Envelopes page's data: nobody but the maker reads a private envelope by name there either (MR-132). */
const ADMIN_READS_ALL = "/api/envelope-editor";

const envelopeList = async (as: "gomez" | "morticia") => {
	const res = await client(as).api.envelopes.$get({ query: {} });
	return ok(res, await res.json()).envelopes;
};

describe("a private envelope", () => {
	test("its creator sees it by name", async () => {
		const gomez = (await envelopeList("gomez")).find((e) => e.id === "trains");
		expect(gomez).toMatchObject({ name: "Gomez's train set", tag: "trains", private: true, mine: true });
		const morticia = (await envelopeList("morticia")).find((e) => e.id === "surprise");
		expect(morticia).toMatchObject({ name: "Fester surprise", tag: "surprise", private: true, mine: true });
	});

	test("everyone else sees it as Private, with its amounts only", async () => {
		const seen = (await envelopeList("morticia")).find((e) => e.name === PRIVATE_NAME);
		expect(seen).toMatchObject({
			name: PRIVATE_NAME,
			tag: null,
			private: true,
			mine: false,
			budgetCents: 40_000,
			spentCents: 12_900,
			leftCents: 27_100,
			over: false,
			reserveCents: 27_100,
		});
		// The Admin is no exception: only the creator sees the name.
		const admin = (await envelopeList("gomez")).find((e) => e.name === PRIVATE_NAME);
		expect(admin).toMatchObject({
			name: "Private",
			tag: null,
			mine: false,
			budgetCents: 15_000,
			spentCents: 3_000,
		});
	});

	test("the name, tag and id appear nowhere in any answer the other person gets", async () => {
		const paths = [
			"/api/me",
			"/api/people",
			"/api/entries?from=2026-01-01&to=2026-12-31",
			"/api/entries?from=2027-01-01&to=2027-03-31",
			"/api/envelopes",
			"/api/envelopes?date=2026-10-15&includeClosed=true",
			"/api/envelopes?date=2026-12-15",
			"/api/envelope-editor",
			// What the envelope's charges page reads: its card is "Private", totals only, for the Admin as for her.
			"/api/snapshot/ledger",
			"/api/forecast",
			"/api/balances",
			"/api/mortgage",
			"/api/job-health",
			"/api/dashboard",
			"/api/dashboard?layout=admin",
			"/api/dashboard?layout=member",
			"/api/insights",
			"/api/year-review",
			"/api/year-review?year=2026",
			// The monthly recap: amounts under their owner, never a private envelope's name or a Private purchase's store.
			"/api/recap",
			"/api/recap?month=2026-12",
			"/api/recap?owner=morticia",
			// The spending breakdown: it leaves the household, so a private envelope's words must never be in it.
			"/api/breakdown",
			"/api/breakdown?fund=fester",
			"/api/breakdown?fund=trains",
			"/api/breakdown?fund=surprise",
		];
		for (const [as, secret] of [
			["morticia", /train|trains/i],
			["gomez", /surprise/i],
		] as const) {
			for (const path of paths) {
				const res = await call(path, { as });
				expect(res.status, `${as} ${path}`).toBe(200);
				const body = await res.text();
				expect(body, `${as} must not see the other person's private envelope in ${path}`).not.toMatch(secret);
			}
		}
	});

	// The $30.00 more in her envelope is the charge the file's `surprise` setup already made.
	test("the year in review counts another person's private envelope and a purchase ticked Private, and names neither", async () => {
		const buy = async (
			id: string,
			cents: number,
			note: string,
			envelope: string,
			privateBy: string | null,
		) => {
			await sql(
				`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at, private_by)
				 VALUES ('${id}', '2026-12-02', -${String(cents)}, 'posted', 'typed', 0, '${note}', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z', ${privateBy === null ? "NULL" : `'${privateBy}'`})`,
			);
			await sql(
				`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelope}', ${String(cents)})`,
			);
		};
		await buy("yr-cobweb", 31_300, "Cobweb Boutique", "surprise", null);
		await buy("yr-locomotive", 6_500, "Gomez Locomotive Ltd", "trains", null);
		await buy("yr-hush", 4_100, "Hush Hush Gifts", "eatingout", "morticia");
		await buy("yr-rail", 2_700, "Gomez Rail Sundries", "eatingout", "gomez");
		const read = async (as: "gomez" | "morticia") =>
			yearReviewViewSchema.parse(await (await call("/api/year-review", { as })).json());
		const gomez = await read("gomez");
		const gomezText = JSON.stringify(gomez);
		// Gomez never reads Morticia's envelope or what she ticked Private: both count, as "Private" and as a private total.
		expect(gomezText).not.toMatch(/Fester surprise|Cobweb|Hush|surprise/i);
		expect(gomez.byEnvelope.find((r) => r.hidden)).toMatchObject({ name: "Private", cents: 31_300 + 3_000 });
		expect(gomez.merchants.rows.some((r) => r.name === "Hush Hush Gifts")).toBe(false);
		expect(gomez.merchants.privateCents).toBeGreaterThanOrEqual(4_100);
		// His own private envelope and his own tick are named to him.
		expect(gomez.byEnvelope.find((r) => r.id === "trains")).toMatchObject({ hidden: false });
		expect(gomez.merchants.rows.some((r) => r.name.includes("Gomez Rail Sundries"))).toBe(true);
		const morticia = await read("morticia");
		const morticiaText = JSON.stringify(morticia);
		expect(morticiaText).not.toMatch(/train|Locomotive|Model Rail|Gomez Rail/i);
		expect(morticia.byEnvelope.find((r) => r.id === "surprise")).toMatchObject({
			name: "Fester surprise",
			hidden: false,
			cents: 31_300 + 3_000,
		});
		expect(morticia.byEnvelope.some((r) => r.hidden && r.name === "Private")).toBe(true);
		expect(morticia.merchants.rows.some((r) => r.name === "Hush Hush Gifts")).toBe(true);
		expect(morticia.merchants.privateCents).toBeGreaterThanOrEqual(2_700);
		// The totals are the same for both people; only what is named differs.
		expect(morticia.totalCents).toBe(gomez.totalCents);
		expect(morticia.count).toBe(gomez.count);
		for (const view of [gomez, morticia]) {
			for (const id of view.byEnvelope.filter((r) => r.hidden).map((r) => r.id)) {
				expect(id).toMatch(/^private-\d+$/);
			}
		}
	});

	test("the Envelopes page is no exception: the Admin gets a Member's private envelope as an opaque row, numbers only", async () => {
		const seen = await (await call(ADMIN_READS_ALL, { as: "gomez" })).text();
		expect(seen).not.toMatch(/surprise/i);
		const rows = envelopesSnapshotSchema.parse(JSON.parse(seen)).envelopes.filter((e) => e.hidden);
		expect(rows).toHaveLength(1);
		expect(rows.at(0)).toMatchObject({ id: "private-1", name: null, tag: null, madeBy: "Morticia" });
		// Her page of it is unchanged, and the Admin's private envelope is still hidden from her there.
		const hers = await (await call(ADMIN_READS_ALL, { as: "morticia" })).text();
		expect(hers).toMatch(/Fester surprise/);
		expect(hers).not.toMatch(/train/i);
		// The envelope's charges and its entries stay masked, as everywhere else.
		const charges = await (await call("/api/envelopes", { as: "gomez" })).text();
		expect(charges).not.toMatch(/surprise/i);
		const entries = await (await call("/api/entries?from=2026-12-02&to=2026-12-02", { as: "gomez" })).text();
		expect(entries).not.toMatch(/surprise/i);
	});

	test("entries show it with a Private chip, and its tag in the note reads #private", async () => {
		const res = await client("morticia").api.entries.$get({
			query: { from: "2026-12-02", to: "2026-12-02" },
		});
		const entries = ok(res, await res.json()).entries;
		const train = entries.find((e) => e.id === "entry-004");
		expect(train?.parts).toEqual([{ envelopeId: "private-1", envelopeName: "Private", cents: 12_900 }]);
		expect(train?.note).toBe("Model Rail Emporium #private");
		// Her own private envelope: her view is unchanged.
		const own = entries.find((e) => e.id === "entry-950");
		expect(own?.parts).toEqual([{ envelopeId: "surprise", envelopeName: "Fester surprise", cents: 3_000 }]);
		expect(own?.note).toBe("Wrapping paper #surprise:30");
		// The Admin sees hers masked, and his own as written.
		const adminRes = await client("gomez").api.entries.$get({
			query: { from: "2026-12-02", to: "2026-12-02" },
		});
		const admin = ok(adminRes, await adminRes.json()).entries;
		expect(admin.find((e) => e.id === "entry-950")?.note).toBe("Wrapping paper #private:30");
		expect(admin.find((e) => e.id === "entry-950")?.parts.at(0)?.envelopeName).toBe("Private");
		expect(admin.find((e) => e.id === "entry-004")?.note).toBe("Model Rail Emporium #trains");
	});

	test("the Member layout's spend check offers her own private envelope, never the other person's", async () => {
		const res = await client("morticia").api.dashboard.$get({ query: {} });
		const body = ok(res, await res.json());
		const widget = body.widgets.find((w) => w.id === "spend-check");
		if (widget?.id !== "spend-check") throw new Error("no spend check");
		expect(widget.data.envelopes).toContainEqual({ id: "surprise", name: "Fester surprise" });
		expect(widget.data.envelopes.map((e) => e.id)).not.toContain("private-1");
		expect(widget.data.envelopes.map((e) => e.id)).not.toContain("trains");
		expect(JSON.stringify(widget.data)).not.toContain("Private");
	});

	test("the Admin's spend check offers his own private envelope, not hers", async () => {
		const res = await client("gomez").api.dashboard.$get({ query: { layout: "member" } });
		const widget = ok(res, await res.json()).widgets.find((w) => w.id === "spend-check");
		if (widget?.id !== "spend-check") throw new Error("no spend check");
		const ids = widget.data.envelopes.map((e) => e.id);
		expect(ids).toContain("trains");
		expect(ids).not.toContain("surprise");
		expect(ids).not.toContain("private-1");
		expect(ids).not.toContain("private-2");
	});

	test("the cleanup wizard (admin only) leaves a Member's private lines out whole: no step, no count, no example", async () => {
		// Three bank lines in her private envelope, one of them also tagged in its note, and one ticked Private.
		for (const [id, note, envelope, privateBy] of [
			["entry-960", "WRAPPING PAPER BAZAAR", "surprise", undefined],
			["entry-961", "WRAPPING PAPER BAZAAR", "surprise", undefined],
			["entry-962", "WRAPPING PAPER BAZAAR #surprise", undefined, undefined],
			["entry-963", "WRAPPING PAPER BAZAAR", undefined, "morticia"],
		] as const) {
			await sql(
				`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, private_by, created_at, updated_at)
				 VALUES ('${id}', '2026-12-02', -1800, 'posted', 'bank', 0, '${note}', 'morticia', ${privateBy === undefined ? "NULL" : `'${privateBy}'`}, '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
			);
			if (envelope !== undefined) {
				await sql(
					`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelope}', 1800)`,
				);
			}
		}
		const res = await call("/api/aliases/cleanup-wizard", { as: "gomez" });
		expect(res.status).toBe(200);
		const body = await res.text();
		expect(body).not.toMatch(/WRAPPING|BAZAAR|surprise|1800/i);
		expect((await call("/api/aliases/cleanup-wizard", { as: "morticia" })).status).toBe(403);
	});

	test("the cleanup wizard never prints the name of an alias tied to another person's private envelope", async () => {
		// An alias for her private envelope and a line its words fit: whatever the wizard says about that line, the alias's name
		// is not in it (core's own test covers the wording).
		await sql(
			`INSERT INTO aliases (id, match, merchant, envelope_id, created_at)
			 VALUES ('alias-960', 'MOTH BALL EMPORIUM', 'Hidden Moth Gift', 'surprise', '2026-12-01T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-964', '2026-12-02', -1800, 'posted', 'bank', 0, 'MOTH BALL EMPORIUM', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		const res = await call("/api/aliases/cleanup-wizard", { as: "gomez" });
		expect(res.status).toBe(200);
		expect(await res.text()).not.toMatch(/Hidden Moth/i);
	});

	test("the weekly amounts of an envelope carry no name to leak", async () => {
		const res = await client("gomez").api.envelopes[":id"]["weekly-amounts"].$get({
			param: { id: "groceries" },
		});
		expect(ok(res, await res.json())).toEqual({
			envelopeId: "groceries",
			amounts: [{ from: "2026-11-24", cents: 22_500 }],
		});
	});
});

describe("a move into or out of a private envelope", () => {
	test("shows an opaque id and Private, never the name", async () => {
		await sql(
			`INSERT INTO envelope_moves (id, period_start, from_envelope_id, to_envelope_id, cents, by_person_id, made_on, created_at)
			 VALUES ('move-out', '2026-12-01', 'trains', 'groceries', 500, 'gomez', '2026-12-02', '2026-12-02T10:00:00.000Z'),
			        ('move-in', '2026-12-01', 'shopping', 'trains', 700, 'gomez', '2026-12-02', '2026-12-02T10:00:00.000Z')`,
		);
		const res = await client("morticia").api.envelopes.$get({ query: {} });
		const moves = ok(res, await res.json()).moves;
		expect(moves.find((m) => m.id === "move-out")).toMatchObject({
			fromEnvelopeId: "private-1",
			fromName: "Private",
			toEnvelopeId: "groceries",
			toName: "Groceries",
		});
		expect(moves.find((m) => m.id === "move-in")).toMatchObject({
			fromEnvelopeId: "shopping",
			toEnvelopeId: "private-1",
			toName: "Private",
		});
		expect(JSON.stringify(moves)).not.toMatch(/train/i);
		// Its creator reads the real thing.
		const own = await client("gomez").api.envelopes.$get({ query: {} });
		expect(ok(own, await own.json()).moves.find((m) => m.id === "move-in")).toMatchObject({
			toEnvelopeId: "trains",
			toName: "Gomez's train set",
		});
	});
});

describe("privacyFor", () => {
	const envelope = (id: string, tag: string, createdBy: string, isPrivate: boolean) => ({
		id,
		name: id,
		tag,
		kind: "budget" as const,
		cadence: { kind: "weekly" as const, amounts: [] },
		private: isPrivate,
		createdBy,
		builtIn: false,
	});
	const household: Pick<Household, "everyEnvelope" | "settingRows" | "entries"> = {
		settingRows: [
			{
				key: "tag_aliases",
				effectiveFrom: "2026-01-01",
				value: '{"secret-gift":["present","Secret_Present"],"open":["public"]}',
				label: "Other spellings of note tags (JSON)",
				notes: "",
			},
		],
		everyEnvelope: [
			envelope("a", "secret-gift", "x", true),
			envelope("b", "open", "x", false),
			envelope("c", "mine", "me", true),
			envelope("d", "gift2", "x", true),
		],
		entries: [],
	};
	const privacy = privacyFor(household, { id: "me", name: "Me", role: "member" });
	const mask = privacy.note;

	test("hides a private tag (any case, any spelling of - and _) and keeps its amount", () => {
		expect(mask("gift #secret-gift")).toBe("gift #private");
		expect(mask("gift #SecretGift:12.50 and more")).toBe("gift #private:12.50 and more");
		expect(mask("#secret_gift")).toBe("#private");
	});

	test("hides another spelling of a hidden tag, and leaves the spellings of tags she may see", () => {
		expect(mask("gift #present")).toBe("gift #private");
		expect(mask("gift #Present:5")).toBe("gift #private:5");
		expect(mask("#secret-present")).toBe("#private");
		expect(mask("a #public b")).toBe("a #public b");
		expect(mask("#presents")).toBe("#presents");
	});

	test("hides a tag with digits by its exact text too", () => {
		expect(mask("a #gift2 b")).toBe("a #private b");
		expect(mask("#GIFT2:5")).toBe("#private:5");
		expect(mask("#gift20")).toBe("#gift20");
	});

	test("reads a digit like core does: it ends the word, and the rest stays text", () => {
		// `#secret-gift-2` is the tag `#secret-gift` followed by "-2", exactly as the note reader splits it.
		expect(mask("a #secret-gift-2 b")).toBe("a #private-2 b");
		expect(mask("#secret-gift-2:5")).toBe("#private-2:5");
		// `#gift2-x` can't be read by the pattern, so its exact text hides it (and the rest stays text).
		expect(mask("a #gift2-x b")).toBe("a #private-x b");
		expect(mask("#gift2 #gift2:5 #gift2x")).toBe("#private #private:5 #gift2x");
	});

	test("gives each hidden envelope an opaque id, in id order, and leaves the others' ids alone", () => {
		expect(["a", "b", "c", "d"].map(privacy.id)).toEqual(["private-1", "b", "c", "private-2"]);
		expect(["a", "b", "c", "d", "zzz"].map(privacy.hides)).toEqual([true, false, false, true, false]);
	});

	test("doesn't read a second # as the start of a tag", () => {
		expect(mask("##gift2")).toBe("##gift2");
		expect(mask("##secret-gift")).toBe("##secret-gift");
	});

	test("leaves other tags, words inside words and the viewer's own private tags alone", () => {
		expect(mask("#open #mine:5 #secret")).toBe("#open #mine:5 #secret");
		expect(mask("no tags here, secret-gift")).toBe("no tags here, secret-gift");
		expect(mask("a#secret-gift")).toBe("a#secret-gift");
	});
});

describe("archiving a private envelope", () => {
	test("never shows it: its name, tag and id stay hidden from everyone else", async () => {
		await sql(`UPDATE envelopes SET archived_at = '2026-12-03T09:00:00Z' WHERE id = 'trains'`);
		const entries = await client("morticia").api.entries.$get({
			query: { from: "2026-12-02", to: "2026-12-02" },
		});
		const train = ok(entries, await entries.json()).entries.find((e) => e.id === "entry-004");
		expect(train?.note).toBe("Model Rail Emporium #private");
		expect(train?.parts).toEqual([{ envelopeId: "private-1", envelopeName: "Private", cents: 12_900 }]);
		for (const path of [
			"/api/entries?from=2026-01-01&to=2026-12-31",
			"/api/envelopes",
			"/api/envelopes?includeClosed=true",
			"/api/forecast",
			"/api/dashboard?layout=admin",
			"/api/dashboard?layout=member",
		]) {
			const body = await (await call(path, { as: "morticia" })).text();
			expect(body, path).not.toMatch(/train/i);
		}
		// Its creator still reads his own note as written.
		const own = await client("gomez").api.entries.$get({ query: { from: "2026-12-02", to: "2026-12-02" } });
		expect(ok(own, await own.json()).entries.find((e) => e.id === "entry-004")?.note).toBe(
			"Model Rail Emporium #trains",
		);
	});
});

describe("a stored SimpleFIN connection never appears in any answer", () => {
	const PLAIN_PASSWORD = "mask-pass-4c1e";
	const PLAIN_USER = "mask-user";
	const ACCESS_URL = `https://${PLAIN_USER}:${PLAIN_PASSWORD}@bridge.example.com/simplefin`;
	const TOKEN = btoa("https://bridge.example.com/simplefin/claim/MASK-ONE-TIME-CODE");
	/** Everything that must never leave the Worker: the plain value, its ciphertext (and each part of it), the setup token and the keys. */
	let needles: string[] = [];
	const bodies: { where: string; text: string }[] = [];

	/** The first needle a response's text (headers included) carries, if any. */
	const leak = (text: string): string | undefined => needles.find((needle) => text.includes(needle));
	const read = async (where: string, res: Response): Promise<number> => {
		bodies.push({ where, text: `${[...res.headers].join("\n")}\n${await res.text()}` });
		return res.status;
	};

	beforeAll(async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response(ACCESS_URL)));
		const connected = await call("/api/simplefin/token", {
			as: "gomez",
			method: "POST",
			body: { token: TOKEN },
			bindings: { SETTINGS_KEY: TEST_KEY },
		});
		expect(await connected.json()).toEqual({ kind: "connected" });
		vi.restoreAllMocks();
		const row = await env.DB.prepare(
			`SELECT sealed_value AS s FROM settings WHERE key = 'simplefin_access'`,
		).first<{
			s: string;
		}>();
		const sealed = row?.s ?? "";
		expect(sealed).toMatch(/^v1\./);
		needles = [
			PLAIN_PASSWORD,
			PLAIN_USER,
			ACCESS_URL,
			"MASK-ONE-TIME-CODE",
			TOKEN,
			TEST_KEY,
			OTHER_KEY,
			...sealed.split(".").slice(1),
			sealed,
		];
	});
	afterAll(() => {
		vi.restoreAllMocks();
	});

	test("the scan can see a leak (it is not vacuous)", () => {
		expect(leak(`x ${PLAIN_PASSWORD} y`)).toBe(PLAIN_PASSWORD);
		expect(leak(`{"a":"${needles.at(-1) ?? "missing"}"}`)).toBeDefined();
		expect(leak("nothing to see")).toBeUndefined();
		expect(needles.length).toBeGreaterThan(8);
	});

	test("every GET route, as the Admin, a Member and nobody, with and without the key", async () => {
		const gets = API_ROUTES.filter((r) => r.method === "GET");
		expect(gets.length).toBeGreaterThanOrEqual(15);
		let answered = 0;
		for (const route of gets) {
			const path = route.path.replace(":id", "groceries");
			for (const as of ["gomez", "morticia", "nobody"] as const) {
				for (const bindings of [{ SETTINGS_KEY: TEST_KEY }, { SETTINGS_KEY: OTHER_KEY }, {}]) {
					const status = await read(`${as} ${path}`, await call(path, { as, bindings }));
					if (status === 200) answered += 1;
				}
			}
		}
		// Real answers, not a wall of refusals: the Admin and the Member both read plenty.
		expect(answered).toBeGreaterThan(60);
		for (const { where, text } of bodies) expect(leak(text), where).toBeUndefined();
		// Every GET route times three logins times three keys: it grows with the app, and CI runners passed 5 s.
	}, 30_000);

	test("the Settings list, the snapshots and the dashboard also hold nothing of it, whatever the layout", async () => {
		for (const path of [
			"/api/settings",
			"/api/snapshot/partner",
			"/api/snapshot/dashboard",
			"/api/dashboard?layout=admin",
			"/api/dashboard?layout=member",
			"/api/job-health",
			"/api/reconcile",
		]) {
			for (const as of ["gomez", "morticia"] as const) {
				const res = await call(path, { as, bindings: { SETTINGS_KEY: TEST_KEY } });
				expect(leak(await res.text()), `${as} ${path}`).toBeUndefined();
			}
		}
	});

	test("every write's answer, success or refusal, holds nothing of it either", async () => {
		const withKey = { SETTINGS_KEY: TEST_KEY };
		vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response(ACCESS_URL)));
		const answers: [string, Response][] = [
			[
				"connect again",
				await call("/api/simplefin/token", {
					as: "gomez",
					method: "POST",
					body: { token: TOKEN },
					bindings: withKey,
				}),
			],
			[
				"connect, no key",
				await call("/api/simplefin/token", { as: "gomez", method: "POST", body: { token: TOKEN } }),
			],
			[
				"connect, a Member",
				await call("/api/simplefin/token", {
					as: "morticia",
					method: "POST",
					body: { token: TOKEN },
					bindings: withKey,
				}),
			],
			[
				"connect, bad body",
				await call("/api/simplefin/token", {
					as: "gomez",
					method: "POST",
					body: { token: TOKEN, more: ACCESS_URL },
					bindings: withKey,
				}),
			],
			[
				"the test stub",
				await call("/api/simplefin/test", { as: "gomez", method: "POST", bindings: withKey }),
			],
			["an unknown path", await call(`/api/simplefin/${PLAIN_USER}`, { as: "gomez", bindings: withKey })],
			["the wrong method", await call("/api/simplefin", { as: "gomez", method: "PUT", bindings: withKey })],
		];
		for (const [where, res] of answers) {
			await read(where, res);
			const { text } = bodies.at(-1) ?? { text: "" };
			// The answers repeat what was sent only where it is the caller's own request (a path); never the stored value.
			const stored = needles.filter((n) => n !== TOKEN && n !== PLAIN_USER && n !== ACCESS_URL);
			expect(
				stored.find((n) => text.includes(n)),
				where,
			).toBeUndefined();
			if (!where.startsWith("an unknown")) expect(leak(text), where).toBeUndefined();
		}
		const gone = await call("/api/simplefin", { as: "gomez", method: "DELETE", bindings: withKey });
		expect(leak(await gone.text())).toBeUndefined();
	});
});

describe("the change history and the undo offer (MR-370, MR-371)", () => {
	test("hold nothing of a private envelope or its charge, for the Admin either", async () => {
		// Morticia's audit lines for the private charge hold its words, as the page editors' lines do.
		await sql(
			`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, before, after)
			 VALUES ('2026-12-02T12:00:00.000Z', 'person', 'morticia', 'create', 'entries', 'entry-950', NULL,
			 '{"note":"Wrapping paper #surprise:30","envelope":"Fester surprise","amountCents":-3000}')`,
		);
		await sql(
			`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, before, after)
			 VALUES ('2026-12-02T12:01:00.000Z', 'person', 'morticia', 'update', 'envelopes', 'surprise',
			 '{"name":"Fester surprise"}', '{"name":"Fester surprise two"}')`,
		);
		for (const path of [
			"/api/reconcile/history",
			"/api/reconcile/history?area=lines",
			"/api/reconcile/history?area=envelopes",
		]) {
			const res = await call(path, { as: "gomez" });
			expect(res.status, path).toBe(200);
			const text = await res.text();
			expect(text, path).not.toMatch(/Fester|Wrapping|surprise|entry-950|3000|30\.00/);
		}
		// The undo offer is counts and a run's id only.
		const offer: unknown = JSON.parse(await (await call("/api/reconcile", { as: "gomez" })).text());
		expect(
			JSON.stringify(typeof offer === "object" && offer !== null && "undo" in offer ? offer.undo : offer),
		).not.toMatch(/Fester|Wrapping|surprise|entry-/);
		// It does list that something changed, by whom, and nothing more.
		const raw: unknown = JSON.parse(
			await (await call("/api/reconcile/history?area=envelopes", { as: "gomez" })).text(),
		);
		const first = auditHistoryPageSchema.parse(raw).lines.at(0);
		expect(first).toMatchObject({ actor: "morticia", verb: "changed", noun: "envelope" });
		expect(Object.keys(first ?? {}).sort()).toEqual(["actor", "area", "at", "id", "noun", "verb"]);
	});
});

describe("the Taxes page carries no envelope", () => {
	// A tax form is the household's own (both people read every number); the page names people, never an envelope, a tag or a note,
	// so it has no private envelope to hide. This pins that: if it ever carried one, `privacyFor` is where it goes.
	test("neither role's read holds a private envelope's name, tag or id, and the change history of a tax write is words only", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const res = await call("/api/taxes", { as });
			expect(res.status).toBe(200);
			const text = await res.text();
			expect(text).not.toMatch(/Fester|surprise|train set|trains|Wrapping|entry-950/i);
		}
		const write = await call("/api/taxes/items", {
			as: "gomez",
			method: "POST",
			now: "2026-12-04T09:00:00Z",
			body: {
				requestId: "masking-tax-0001",
				taxYear: 2025,
				item: { formKind: "nest-529", label: "Masking Plan", holder: "household", whereItLives: "" },
			},
		});
		expect(write.status).toBe(200);
		const history = await (await call("/api/reconcile/history", { as: "gomez" })).text();
		expect(history).not.toMatch(/Masking|masking-tax|tax-item-/);
	});
});

describe("the Christmas page and a private fund", () => {
	// A Fund gift can name a fund envelope. Another person's private fund is an opaque id and "Private" there, never its name or tag,
	// and it is not offered in the list of funds to pick from; the maker reads it by name.
	test("only its maker reads a private fund's name; everyone else gets Private and an opaque id", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('hush-fund', 'Fester hush fund', 'hushfund', 'fund', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
		);
		await sql(
			`INSERT INTO christmas_gifts (id, year, recipient, item, planned_cents, buyer, fund_id, created_by, created_at)
			 VALUES ('xmas-mask', 2026, 'Cousin Itt', 'Hat', 1000, 'fund', 'hush-fund', 'morticia', '2026-12-01T00:00:00Z')`,
		);
		const gomezText = await (await call("/api/christmas", { as: "gomez" })).text();
		expect(gomezText).not.toMatch(/hush|Fester hush/i);
		const gomezData: unknown = JSON.parse(gomezText);
		const seen = christmasDataSchema.parse(gomezData).gifts[0];
		expect(seen?.fundName).toBe("Private");
		expect(seen?.fundId).toMatch(/^private-\d+$/);
		const morticia = christmasDataSchema.parse(
			await (await call("/api/christmas", { as: "morticia" })).json(),
		);
		expect(morticia.gifts[0]).toMatchObject({ fundId: "hush-fund", fundName: "Fester hush fund" });
		expect(morticia.funds.map((f) => f.id)).toContain("hush-fund");
	});
});

describe("marking gifts from a receipt and a private fund", () => {
	// The gifts a receipt offers carry what a press must send back; a private fund is in it as the same opaque id, and the press works.
	test("never sends the fund's id to someone else, who can still mark the gift", async () => {
		const typed = await (
			await call("/api/receipts", {
				as: "gomez",
				method: "POST",
				body: {
					requestId: "masking-receipt-0001",
					store: "Toy Shop",
					receiptNumber: null,
					boughtOn: "2026-12-01",
					totalCents: 1000,
					taxCents: null,
					lines: [{ description: "Hat", cents: 1000 }],
					entryId: null,
					acceptGap: false,
				},
			})
		).json<{ id: string }>();
		const text = await (await call(`/api/receipts/${typed.id}/gifts`, { as: "gomez" })).text();
		expect(text).not.toMatch(/hush/i);
		const offered = receiptGiftsResultSchema.parse(JSON.parse(text));
		if (offered.kind !== "ready") throw new Error(offered.message);
		const gift = offered.data.gifts.find((g) => g.id === "xmas-mask");
		expect(gift?.basis).toMatch(/private-\d+/);
		const marked = await call(`/api/receipts/${typed.id}/gifts`, {
			as: "gomez",
			method: "POST",
			body: {
				requestId: "masking-receipt-0002",
				basis: offered.data.basis,
				picks: [{ line: 0, giftId: "xmas-mask", basis: gift?.basis, cents: 1000 }],
			},
		});
		expect(await marked.json()).toEqual({ kind: "marked", count: 1 });
		const stored = await env.DB.prepare(
			"SELECT fund_id, purchased_on FROM christmas_gifts WHERE id = 'xmas-mask'",
		).first();
		expect(stored).toEqual({ fund_id: "hush-fund", purchased_on: "2026-12-01" });
	});
});
