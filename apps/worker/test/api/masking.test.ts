import { beforeAll, describe, expect, test } from "vitest";
import { privacyFor, PRIVATE_NAME } from "../../src/api/privacy.ts";
import type { Household } from "../../src/api/load.ts";
import { call, client, ok, seedApi, sql } from "./helpers.ts";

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
			"/api/forecast",
			"/api/balances",
			"/api/mortgage",
			"/api/job-health",
			"/api/dashboard",
			"/api/dashboard?layout=admin",
			"/api/dashboard?layout=member",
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
	const household: Pick<Household, "everyEnvelope" | "settingRows"> = {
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
