import { aliasCleanupInput, aliasFormCheck, aliasesPage } from "@home-budget/core";
import {
	aliasApplyPreviewResultSchema,
	aliasCleanupResultSchema,
	aliasMergeResultSchema,
	aliasNamesSchema,
	aliasSaveResultSchema,
	aliasesSnapshotSchema,
	cleanupWizardSnapshotSchema,
	ALIAS_GONE_WORDS,
} from "@home-budget/core/wire";
import { aliasesSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { cannedReply, mockCleanupProposal } from "../src/data/mock-alias-cleanup.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Aliases table. The API source answers the same shapes; its own tests (fake fetch) are in api-data-source.test.ts.
// The real Worker isn't part of the shared contract yet, so these run on the mock only.

const admin = (aliases?: "list" | "empty" | "problems") =>
	createMockDataSource({ as: "admin", ...(aliases === undefined ? {} : { aliases }) });

const NEW = {
	match: "Cobweb",
	merchant: "Cobweb Subscription Box",
	cardPayment: false,
	notes: "",
	requestId: "request-0001",
} as const;

describe("the names for the type-ahead (MR-201)", () => {
	it("gives the admin each name with its Match, and a Member the names alone", async () => {
		const asAdmin = await admin().aliasNames();
		expect(aliasNamesSchema.safeParse(asAdmin).success).toBe(true);
		expect(asAdmin.names.length).toBeGreaterThan(0);
		expect(asAdmin.names.every((n) => n.match !== undefined)).toBe(true);
		const asMember = await createMockDataSource({ as: "member" }).aliasNames();
		expect(aliasNamesSchema.safeParse(asMember).success).toBe(true);
		expect(asMember.names.every((n) => n.match === undefined)).toBe(true);
		// No alias of the demo household sits on a private envelope, so a Member reads the same names.
		expect(asMember.names.map((n) => n.name)).toEqual(asAdmin.names.map((n) => n.name));
	});

	it("a name saved a moment ago is there on the next read, and the error scenario rejects with its words", async () => {
		const source = admin();
		await source.saveAlias(NEW);
		expect((await source.aliasNames()).names.map((n) => n.name)).toContain(NEW.merchant);
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.aliasNames()).rejects.toThrow("Can't reach the server right now.");
	});
});

describe("reading", () => {
	it("starts with the usual table, which the wire schema accepts, and a fresh copy each time", async () => {
		const source = admin();
		const snapshot = await source.aliasesSnapshot();
		expect(aliasesSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot).toEqual(aliasesSnapshot("list"));
		expect(await source.aliasesSnapshot()).toEqual(snapshot);
	});

	it.each(["list", "empty", "problems"] as const)("?aliases=%s starts that table", async (name) => {
		const options = mockOptionsFromSearch(`?aliases=${name}`, true);
		expect(options.aliases).toBe(name);
		expect(await createMockDataSource({ as: "admin", ...options }).aliasesSnapshot()).toEqual(
			aliasesSnapshot(name),
		);
	});

	it("the switch is ignored when mock mode is off or the word is unknown", () => {
		expect(mockOptionsFromSearch("?aliases=empty", false)).toEqual({});
		expect(mockOptionsFromSearch("?aliases=nonsense", true)).toEqual({});
	});

	it("a Member's calls reject 403 and the error scenario rejects with its words", async () => {
		const member = createMockDataSource({ as: "member" });
		for (const call of [
			() => member.aliasesSnapshot(),
			() => member.saveAlias(NEW),
			() => member.removeAlias("alias-1", "request-0002"),
		]) {
			await expect(call()).rejects.toMatchObject({ name: "DataSourceError", status: 403 });
		}
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.aliasesSnapshot()).rejects.toThrow("Can't reach the server right now.");
		await expect(down.saveAlias(NEW)).rejects.toThrow("Can't reach the server right now.");
		await expect(down.removeAlias("alias-1", "request-0003")).rejects.toThrow(
			"Can't reach the server right now.",
		);
	});
});

describe("saving", () => {
	it("a new row gets a new id, shows on the next read, and the snapshot's lines stay as seeded", async () => {
		const source = admin();
		const before = await source.aliasesSnapshot();
		const result = await source.saveAlias(NEW);
		expect(aliasSaveResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "saved", id: "alias-new-1" });
		const after = await source.aliasesSnapshot();
		expect(after.aliases).toHaveLength(before.aliases.length + 1);
		expect(after.aliases.at(-1)).toEqual({
			id: "alias-new-1",
			match: "Cobweb",
			merchant: "Cobweb Subscription Box",
			cardPayment: false,
			notes: "",
		});
		expect(after.lines).toEqual(before.lines);
		const second = await source.saveAlias({
			...NEW,
			match: "Hearse",
			merchant: "Hearse Rental",
			requestId: "request-0004",
		});
		expect(second).toEqual({ kind: "saved", id: "alias-new-2" });
	});

	it("keeps the envelope, owner and card payment, trimmed, and the page reads the new row", async () => {
		const source = admin();
		await source.saveAlias({
			requestId: "request-0005",
			match: "  Cobweb  ",
			merchant: " Cobweb Subscription Box ",
			envelopeId: "shopping",
			owner: "gomez",
			cardPayment: true,
			notes: " monthly ",
		});
		const snapshot = await source.aliasesSnapshot();
		expect(snapshot.aliases.at(-1)).toEqual({
			id: "alias-new-1",
			match: "Cobweb",
			merchant: "Cobweb Subscription Box",
			envelopeId: "shopping",
			owner: "gomez",
			cardPayment: true,
			notes: "monthly",
		});
		const row = aliasesPage(snapshot).rows.find((r) => r.id === "alias-new-1");
		expect(row).toMatchObject({ envelopeLabel: "Shopping", ownerLabel: "Gomez", cardPayment: true });
	});

	it("the same request id is the same answer and writes once", async () => {
		const source = admin();
		const first = await source.saveAlias(NEW);
		const again = await source.saveAlias(NEW);
		expect(again).toEqual(first);
		expect((await source.aliasesSnapshot()).aliases.filter((a) => a.match === "Cobweb")).toHaveLength(1);
	});

	it("an edit doesn't use up a new id: the next new row is the next number", async () => {
		const source = admin();
		await source.saveAlias({
			...NEW,
			id: "alias-1",
			match: "Graveside",
			merchant: "Graveside Grocery",
			requestId: "request-0020",
		});
		expect(await source.saveAlias({ ...NEW, requestId: "request-0021" })).toEqual({
			kind: "saved",
			id: "alias-new-1",
		});
	});

	it("an edit keeps the row's id and replaces the row in place", async () => {
		const source = admin();
		const before = await source.aliasesSnapshot();
		const old = before.aliases.find((a) => a.id === "alias-1");
		expect(old).toBeDefined();
		const result = await source.saveAlias({
			requestId: "request-0006",
			id: "alias-1",
			match: "Graveside",
			merchant: "Graveside Grocery",
			cardPayment: false,
			notes: "changed",
		});
		expect(result).toEqual({ kind: "saved", id: "alias-1" });
		const after = await source.aliasesSnapshot();
		expect(after.aliases).toHaveLength(before.aliases.length);
		expect(after.aliases.find((a) => a.id === "alias-1")).toEqual({
			id: "alias-1",
			match: "Graveside",
			merchant: "Graveside Grocery",
			cardPayment: false,
			notes: "changed",
		});
	});

	it("a form that isn't good is refused with core's own words, per field, and writes nothing", async () => {
		const source = admin();
		const snapshot = await source.aliasesSnapshot();
		const body = {
			...NEW,
			match: "",
			merchant: "",
			envelopeId: "nonesuch",
			owner: "nobody",
			requestId: "request-0007",
		};
		const result = await source.saveAlias(body);
		const expected = aliasFormCheck(snapshot, {
			match: "",
			merchant: "",
			envelopeId: "nonesuch",
			owner: "nobody",
			cardPayment: false,
			notes: "",
		});
		if (expected.ok || result.kind !== "refused") throw new Error("should be refused");
		expect(result.errors).toEqual(expected.errors);
		expect(result.first).toBe("match");
		expect(Object.keys(result.errors).sort()).toEqual(["envelope", "match", "merchant", "owner"]);
		expect(await source.aliasesSnapshot()).toEqual(snapshot);
		// A refusal isn't kept: the same id can be pressed again once the form is right.
		expect(await source.saveAlias({ ...NEW, requestId: "request-0007" })).toMatchObject({ kind: "saved" });
	});

	it("the same words as another row are refused on the Match", async () => {
		const result = await admin().saveAlias({ ...NEW, match: "graveside", requestId: "request-0008" });
		expect(result).toMatchObject({ kind: "refused", first: "match" });
	});

	it("an edit of a row that isn't there is gone, in words, and writes nothing", async () => {
		const source = admin();
		const before = await source.aliasesSnapshot();
		const result = await source.saveAlias({ ...NEW, id: "alias-404", requestId: "request-0009" });
		expect(result).toEqual({ kind: "gone", message: ALIAS_GONE_WORDS });
		expect(await source.aliasesSnapshot()).toEqual(before);
	});
});

describe("removing", () => {
	it("archives the row: it leaves the next read, and is kept for the record", async () => {
		const source = admin();
		const before = await source.aliasesSnapshot();
		expect(await source.removeAlias("alias-2", "request-0010")).toEqual({ kind: "removed" });
		const after = await source.aliasesSnapshot();
		expect(after.aliases.map((a) => a.id)).toEqual(
			before.aliases.filter((a) => a.id !== "alias-2").map((a) => a.id),
		);
		expect(source.archivedAliases().map((a) => a.id)).toEqual(["alias-2"]);
	});

	it("the same request id answers the same and removes once; another id finds the row gone", async () => {
		const source = admin();
		await source.removeAlias("alias-2", "request-0011");
		expect(await source.removeAlias("alias-2", "request-0011")).toEqual({ kind: "removed" });
		expect(await source.removeAlias("alias-2", "request-0012")).toEqual({
			kind: "gone",
			message: ALIAS_GONE_WORDS,
		});
		expect(source.archivedAliases()).toHaveLength(1);
	});

	it("a removed row can be saved again as a new row, and an edit of it is gone", async () => {
		const source = admin();
		await source.removeAlias("alias-1", "request-0013");
		expect(
			await source.saveAlias({
				...NEW,
				match: "Graveside",
				merchant: "Graveside Grocer",
				requestId: "request-0014",
			}),
		).toMatchObject({ kind: "saved" });
		expect(
			await source.saveAlias({
				...NEW,
				id: "alias-1",
				match: "Graveside",
				merchant: "Graveside Grocer",
				requestId: "request-0015",
			}),
		).toMatchObject({ kind: "gone" });
	});
});

describe("also apply to earlier entries", () => {
	const FORM = {
		match: NEW.match,
		merchant: NEW.merchant,
		cardPayment: false,
		notes: "",
	} as const;
	const merchants = (source: ReturnType<typeof admin>): (string | undefined)[] =>
		source.aliasEntries().map((e) => e.merchant);

	it("the question counts what the alias would change, with a sample, and changes nothing", async () => {
		const source = admin();
		const before = merchants(source);
		const preview = await source.previewAliasApply(FORM);
		expect(preview).toMatchObject({
			kind: "preview",
			count: 3,
			question: "Also apply to 3 earlier entries?",
		});
		if (preview.kind !== "preview") throw new Error("no preview");
		expect(preview.sample).toHaveLength(3);
		expect(aliasApplyPreviewResultSchema.safeParse(preview).success).toBe(true);
		expect(merchants(source)).toEqual(before);
		expect(await source.aliasesSnapshot()).toEqual(aliasesSnapshot("list"));
	});

	it("an alias that fits nothing asks nothing: count 0", async () => {
		const preview = await admin().previewAliasApply({ ...FORM, match: "Hearse", merchant: "Hearse Rental" });
		expect(preview).toMatchObject({ kind: "preview", count: 0 });
	});

	it("a bad form is refused with core's words and a row that is not there is gone, as on a save", async () => {
		const source = admin();
		expect(await source.previewAliasApply({ ...FORM, match: " " })).toMatchObject({
			kind: "refused",
			first: "match",
		});
		expect(await source.previewAliasApply({ ...FORM, id: "alias-404" })).toEqual({
			kind: "gone",
			message: ALIAS_GONE_WORDS,
		});
	});

	it("Yes saves and applies in one step, and the same request id answers the same and applies once", async () => {
		const source = admin();
		const preview = await source.previewAliasApply(FORM);
		if (preview.kind !== "preview") throw new Error("no preview");
		const apply = { asOf: preview.asOf, count: preview.count };
		const first = await source.saveAlias({ ...NEW, apply });
		expect(first).toMatchObject({ kind: "saved", applied: { applied: 3, skipped: 0, rest: 0 } });
		expect(aliasSaveResultSchema.safeParse(first).success).toBe(true);
		expect(merchants(source).filter((m) => m === NEW.merchant)).toHaveLength(3);
		const again = await source.saveAlias({ ...NEW, apply });
		expect(again).toEqual(first);
		expect(merchants(source).filter((m) => m === NEW.merchant)).toHaveLength(3);
	});

	it("saving without an apply leaves the earlier entries as they were", async () => {
		const source = admin();
		const before = merchants(source);
		const saved = await source.saveAlias(NEW);
		expect(saved).toEqual({ kind: "saved", id: "alias-new-1" });
		expect(merchants(source)).toEqual(before);
	});

	it("an entry changed after the question is skipped and counted, and the rest are applied", async () => {
		const source = admin();
		const preview = await source.previewAliasApply(FORM);
		if (preview.kind !== "preview") throw new Error("no preview");
		source.changeAliasEntryMeanwhile("bank-0007");
		const saved = await source.saveAlias({ ...NEW, apply: { asOf: preview.asOf, count: preview.count } });
		expect(saved).toMatchObject({
			kind: "saved",
			applied: { applied: 2, skipped: 1, rest: 0, words: "2 applied, 1 changed meanwhile and was skipped." },
		});
		expect(source.aliasEntries().find((e) => e.id === "bank-0007")?.merchant).toBeUndefined();
	});

	it("the window is cut first (the newest entries the question showed), then a changed entry is dropped from it", async () => {
		const source = admin();
		const preview = await source.previewAliasApply(FORM);
		if (preview.kind !== "preview") throw new Error("no preview");
		// The question showed the newest two (bank-0008 and bank-0007); bank-0007 changes meanwhile.
		source.changeAliasEntryMeanwhile("bank-0007");
		const saved = await source.saveAlias({ ...NEW, apply: { asOf: preview.asOf, count: 2 } });
		expect(saved).toMatchObject({ kind: "saved", applied: { applied: 1, skipped: 1, rest: 1 } });
		const byId = (id: string) => source.aliasEntries().find((e) => e.id === id)?.merchant;
		expect(byId("bank-0008")).toBe(NEW.merchant);
		expect(byId("bank-0007")).toBeUndefined();
		// The oldest was never in the window, so it is not pulled in behind the changed one.
		expect(byId("bank-0006")).toBeUndefined();
	});

	it("a Member's question is a 403, and the error scenario is the server's words", async () => {
		await expect(createMockDataSource({ as: "member" }).previewAliasApply(FORM)).rejects.toMatchObject({
			status: 403,
		});
		await expect(
			createMockDataSource({ as: "admin", scenario: "error" }).previewAliasApply(FORM),
		).rejects.toThrow("Can't reach the server right now.");
	});
});

describe("merging aliases (MR-175)", () => {
	const SEEDS = [
		["Cobweb", "Cobweb Box"],
		["Cobweb Subscription", "Cobweb Subscription"],
		["Cobweb Subscription Box", "Cobweb Subscription Box Co"],
	] as const;
	async function seeded() {
		const source = admin();
		let n = 0;
		for (const [match, merchant] of SEEDS) {
			await source.saveAlias({ ...NEW, requestId: `seed-${String((n += 1))}`, match, merchant });
		}
		const snapshot = await source.aliasesSnapshot();
		const ids = SEEDS.map(([match]) => snapshot.aliases.find((a) => a.match === match)?.id ?? "");
		const body = {
			ids,
			keepId: ids.at(0) ?? "",
			merchant: "Cobweb Subscription Box",
			removeCovered: true,
		};
		return { source, ids, body };
	}

	it("previews what 'Also apply' would change on the table as the merge leaves it, and writes nothing", async () => {
		const { source, body } = await seeded();
		const before = await source.aliasesSnapshot();
		const preview = await source.previewAliasMerge(body);
		expect(aliasApplyPreviewResultSchema.safeParse(preview).success).toBe(true);
		expect(preview).toMatchObject({
			kind: "preview",
			count: 3,
			question: "Also apply to 3 earlier entries?",
		});
		expect(await source.aliasesSnapshot()).toEqual(before);
	});

	it("merges: the covered rows leave the table, the kept row has the new name, and a repeat of the request id gets the first answer", async () => {
		const { source, body } = await seeded();
		const first = await source.mergeAliases({ ...body, requestId: "request-0100" });
		expect(aliasMergeResultSchema.safeParse(first).success).toBe(true);
		expect(first).toMatchObject({ kind: "merged", id: body.keepId, removed: 2 });
		const after = await source.aliasesSnapshot();
		expect(after.aliases.map((a) => a.match)).not.toContain("Cobweb Subscription");
		expect(after.aliases.find((a) => a.id === body.keepId)?.merchant).toBe("Cobweb Subscription Box");
		expect(await source.mergeAliases({ ...body, requestId: "request-0100" })).toEqual(first);
		expect((await source.aliasesSnapshot()).aliases).toEqual(after.aliases);
	});

	it("'Yes' applies to the entries the question named, in the same step", async () => {
		const { source, body } = await seeded();
		const preview = await source.previewAliasMerge(body);
		if (preview.kind !== "preview") throw new Error("no preview");
		const result = await source.mergeAliases({
			...body,
			requestId: "request-0101",
			apply: { asOf: preview.asOf, count: preview.count },
		});
		expect(result).toMatchObject({ kind: "merged", applied: { applied: 3, skipped: 0, rest: 0 } });
		expect(source.aliasEntries().filter((e) => e.merchant === "Cobweb Subscription Box")).toHaveLength(3);
	});

	it("refuses what core refuses (no name, one row) and says gone for a row that isn't there", async () => {
		const { source, body } = await seeded();
		expect(await source.mergeAliases({ ...body, merchant: " ", requestId: "request-0102" })).toMatchObject({
			kind: "refused",
			first: "merchant",
		});
		expect(await source.previewAliasMerge({ ...body, ids: body.ids.slice(0, 1) })).toMatchObject({
			kind: "refused",
			first: "ids",
		});
		expect(
			await source.mergeAliases({ ...body, ids: [...body.ids, "alias-nope"], requestId: "request-0103" }),
		).toEqual({ kind: "gone", message: ALIAS_GONE_WORDS });
		expect(await source.previewAliasMerge({ ...body, ids: [...body.ids, "alias-nope"] })).toEqual({
			kind: "gone",
			message: ALIAS_GONE_WORDS,
		});
	});

	it("a Member's merge is a 403, and the error scenario is the server's words", async () => {
		const { body } = await seeded();
		const member = createMockDataSource({ as: "member" });
		await expect(member.mergeAliases({ ...body, requestId: "request-0104" })).rejects.toMatchObject({
			status: 403,
		});
		await expect(member.previewAliasMerge(body)).rejects.toMatchObject({ status: 403 });
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.mergeAliases({ ...body, requestId: "request-0105" })).rejects.toThrow(
			"Can't reach the server right now.",
		);
		await expect(down.previewAliasMerge(body)).rejects.toThrow("Can't reach the server right now.");
	});
});

describe("Tidy up with Bob (canned)", () => {
	it("proposes made-up groups from the demo table, names only refs the batch holds, and writes nothing", async () => {
		const source = admin();
		const before = JSON.stringify((await source.aliasesSnapshot()).aliases);
		const answer = await source.proposeAliasCleanup({});
		expect(aliasCleanupResultSchema.safeParse(answer).success).toBe(true);
		expect(answer.kind).toBe("proposal");
		if (answer.kind !== "proposal") return;
		expect(answer.groups.map((g) => g.name)).toEqual([
			"Hemlock & Co.",
			"The Raven's Roost",
			"Wednesday Wigs",
		]);
		expect(answer.groups.map((g) => g.id)).toEqual(["g1", "g2", "g3"]);
		expect(answer.remaining).toBe(0);
		expect(JSON.stringify((await source.aliasesSnapshot()).aliases)).toBe(before);
	});

	it("a Member's call rejects 403; the error scenario rejects with its words", async () => {
		await expect(createMockDataSource({ as: "member" }).proposeAliasCleanup({})).rejects.toMatchObject({
			status: 403,
		});
		await expect(
			createMockDataSource({ as: "admin", scenario: "error" }).proposeAliasCleanup({}),
		).rejects.toThrow("Can't reach the server right now.");
	});

	it("an empty alias table still proposes bank-name-only groups (new aliases), from the demo's own bank names", () => {
		const answer = mockCleanupProposal({ ...aliasesSnapshot("empty"), lines: [] }, {});
		expect(answer.kind).toBe("proposal");
		if (answer.kind !== "proposal") return;
		expect(answer.groups.every((g) => g.aliasIds.length === 0)).toBe(true);
		expect(answer.groups.map((g) => g.name)).toEqual(["Hemlock & Co.", "Wednesday Wigs"]);
	});

	it("a cursor from the answer continues after it (and a stale one still answers)", async () => {
		const source = admin();
		const first = await source.proposeAliasCleanup({});
		expect(first.kind).toBe("proposal");
		const again = await source.proposeAliasCleanup({ cursor: "zzzz" });
		expect(again).toMatchObject({ kind: "proposal", groups: [], remaining: 0 });
	});

	it("the canned reply only names refs that the batch holds, and drops a group it can't fill", () => {
		const input = aliasCleanupInput([], ["Hemlock Cafe 12"], {});
		const reply: unknown = JSON.parse(cannedReply(input));
		expect(reply).toEqual({ groups: [] });
	});
});

describe("the merchant cleanup wizard's read (MR-228)", () => {
	const wizard = (cleanup?: "list" | "one" | "empty" | "elsewhere") =>
		createMockDataSource({ as: "admin", ...(cleanup === undefined ? {} : { cleanup }) });

	it("starts with several names, which the wire schema accepts, and never the private ones", async () => {
		const snap = await wizard().cleanupWizard();
		expect(cleanupWizardSnapshotSchema.safeParse(snap).success).toBe(true);
		expect(snap.groups.map((g) => g.match)).toEqual([
			"MOONLIT MARKET",
			"COBWEB SUBSCRIPTION BOX",
			"WITCH HAZEL APOTHECARY",
			"CAULDRON & CO",
		]);
		expect(JSON.stringify(snap)).not.toMatch(/SECRET|BAKERY/);
	});

	it("hides only another person's private envelope, as the API does: the admin's own is on the list (S4)", async () => {
		// The demo admin made the "trains" envelope (private), so the place tied to it is theirs to see.
		const snap = await wizard().cleanupWizard();
		expect(snap.merchants.map((m) => m.name)).toContain("Model Rail Emporium");
	});

	it("says where the read starts and that nothing was cut", async () => {
		expect(await wizard().cleanupWizard()).toMatchObject({ since: "2025-12-03", truncated: false });
	});

	it("each start is one switch away: one name, none, only names it can't fix", async () => {
		expect((await wizard("one").cleanupWizard()).groups.map((g) => g.match)).toEqual([
			"COBWEB SUBSCRIPTION BOX",
		]);
		expect(await wizard("empty").cleanupWizard()).toMatchObject({ groups: [], elsewhere: [] });
		const rest = await wizard("elsewhere").cleanupWizard();
		expect(rest.groups).toEqual([]);
		expect(rest.elsewhere.map((e) => e.name)).toEqual(["Card", "&"]);
		expect(mockOptionsFromSearch("?cleanup=one", true).cleanup).toBe("one");
		expect(mockOptionsFromSearch("?cleanup=nope", true).cleanup).toBeUndefined();
		expect(mockOptionsFromSearch("?cleanup=one", false)).toEqual({});
	});

	it("a saved alias takes its name off the list, and a place that exists takes the words as a spelling", async () => {
		const source = wizard();
		const [first, , , last] = (await source.cleanupWizard()).groups;
		const saved = await source.saveAlias({
			match: first?.match ?? "",
			merchant: "Moonlit Market",
			cardPayment: false,
			notes: "",
			requestId: "wizard-0001",
		});
		expect(saved.kind).toBe("saved");
		const after = await source.cleanupWizard();
		expect(after.groups.map((g) => g.match)).not.toContain("MOONLIT MARKET");
		expect(after.merchants.map((m) => m.name)).toContain("Moonlit Market");
		expect(last?.match).toBe("CAULDRON & CO");
	});

	it("a Member's read rejects 403 and the error scenario rejects with its words", async () => {
		await expect(createMockDataSource({ as: "member" }).cleanupWizard()).rejects.toMatchObject({
			status: 403,
		});
		await expect(createMockDataSource({ as: "admin", scenario: "error" }).cleanupWizard()).rejects.toThrow(
			"Can't reach the server right now.",
		);
	});
});
