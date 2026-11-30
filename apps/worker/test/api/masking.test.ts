import { beforeAll, describe, expect, test } from "vitest";
import { noteMasker, PRIVATE_NAME } from "../../src/api/views.ts";
import type { Household } from "../../src/api/load.ts";
import { client, ok, seedApi, sql } from "./helpers.ts";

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
		const seen = (await envelopeList("morticia")).find((e) => e.id === "trains");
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
		const admin = (await envelopeList("gomez")).find((e) => e.id === "surprise");
		expect(admin).toMatchObject({
			name: "Private",
			tag: null,
			mine: false,
			budgetCents: 15_000,
			spentCents: 3_000,
		});
	});

	test("the name and tag appear nowhere in what the other person gets", async () => {
		for (const [as, secrets] of [
			// Ids are keys, not names (the seed's happen to spell their tags): the name, the tag field and the note's #tag are
			// what must stay hidden.
			["morticia", ["train set", '"tag":"trains"', "#trains"]],
			["gomez", ["Fester surprise", '"tag":"surprise"', "#surprise"]],
		] as const) {
			const c = client(as);
			const bodies = await Promise.all([
				c.api.envelopes.$get({ query: {} }).then((r) => r.text()),
				c.api.entries.$get({ query: {} }).then((r) => r.text()),
				c.api.forecast.$get({ query: {} }).then((r) => r.text()),
				c.api.dashboard.$get({ query: {} }).then((r) => r.text()),
				c.api.dashboard
					.$get({ query: { layout: as === "gomez" ? "member" : "admin" } })
					.then((r) => r.text()),
			]);
			for (const body of bodies) {
				for (const secret of secrets) expect(body, `${as} must not see ${secret}`).not.toContain(secret);
			}
		}
	});

	test("entries show it with a Private chip, and its tag in the note reads #private", async () => {
		const res = await client("morticia").api.entries.$get({
			query: { from: "2026-12-02", to: "2026-12-02" },
		});
		const entries = ok(res, await res.json()).entries;
		const train = entries.find((e) => e.id === "entry-004");
		expect(train?.parts).toEqual([{ envelopeId: "trains", envelopeName: "Private", cents: 12_900 }]);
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
		expect(admin.find((e) => e.id === "entry-950")?.parts[0]?.envelopeName).toBe("Private");
		expect(admin.find((e) => e.id === "entry-004")?.note).toBe("Model Rail Emporium #trains");
	});

	test("the Member layout's spend check lists it by the name the viewer may see", async () => {
		const res = await client("morticia").api.dashboard.$get({ query: {} });
		const body = ok(res, await res.json());
		const widget = body.widgets.find((w) => w.id === "spend-check");
		if (widget?.id !== "spend-check") throw new Error("no spend check");
		expect(widget.data.envelopes).toContainEqual({ id: "trains", name: "Private" });
		expect(widget.data.envelopes).toContainEqual({ id: "surprise", name: "Fester surprise" });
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

describe("noteMasker", () => {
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
	const household: Household = {
		people: [],
		settingRows: [],
		recurring: [],
		envelopes: [
			envelope("a", "secret-gift", "x", true),
			envelope("b", "open", "x", false),
			envelope("c", "mine", "me", true),
		],
		moves: [],
		entries: [],
		movementRows: [],
		accounts: [],
	};
	const mask = noteMasker(household, { id: "me", name: "Me", role: "member" });

	test("hides a private tag (any case, any spelling of - and _) and keeps its amount", () => {
		expect(mask("gift #secret-gift")).toBe("gift #private");
		expect(mask("gift #SecretGift:12.50 and more")).toBe("gift #private:12.50 and more");
		expect(mask("#secret_gift")).toBe("#private");
	});

	test("leaves other tags, words inside words and the viewer's own private tags alone", () => {
		expect(mask("#open #mine:5 #secret")).toBe("#open #mine:5 #secret");
		expect(mask("no tags here, secret-gift")).toBe("no tags here, secret-gift");
		expect(mask("a#secret-gift")).toBe("a#secret-gift");
	});
});
