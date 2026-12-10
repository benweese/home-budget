import { describe, expect, it } from "vitest";
import {
	TAG_GONE_WORDS,
	TAG_LABEL_MAX,
	TAG_NAME_MAX,
	TAG_NOTE_MAX,
	TAG_STALE_WORDS,
	tagArchiveCheck,
	tagBasis,
	tagBlankForm,
	tagFormCheck,
	tagFormFor,
	tagSaveCheck,
	tagsPage,
	type DefinedTag,
	type TagsSnapshot,
} from "../src/index.ts";

const tag = (name: string, label: string, extra: Partial<DefinedTag> = {}): DefinedTag => ({
	id: `tag-${name}`,
	name,
	label,
	note: "",
	archived: false,
	...extra,
});

const snapshot: TagsSnapshot = {
	tags: [
		tag("subscription", "Subscription", { note: "Streaming and boxes" }),
		tag("bill", "Bill"),
		tag("science", "Science"),
		tag("old-fees", "Old fees", { archived: true }),
	],
	words: [
		{ tag: "groceries", kind: "envelope" },
		{ tag: "eatingout", kind: "envelope" },
		{ tag: "science", kind: "envelope" },
		{ tag: "fester", kind: "fund" },
		{ tag: "gomez", kind: "owner" },
	],
	unlisted: [
		{ name: "pumpkins", count: 3 },
		{ name: "cobweb-repair", count: 1 },
	],
};
const bill = tag("bill", "Bill");

describe("tagsPage", () => {
	it("lists the tags on the list by label, then the archived ones, with whole-list counts", () => {
		const page = tagsPage(snapshot);
		expect(page.rows.map((r) => r.title)).toEqual(["#bill", "#science", "#subscription"]);
		expect(page.countText).toBe("3 tags.");
		expect(page.problemText).toBe("1 needs fixing.");
		expect(page.archivedCount).toBe(1);
		expect(page.kind).toBe("rows");
		expect(page.rows.at(0)).toMatchObject({ statusText: "On the list", status: "listed", problems: [] });
		expect(page.unlisted).toEqual([
			{
				name: "pumpkins",
				title: "#pumpkins",
				usedText: "Used in 3 notes.",
				addLabel: "Add to the tag list: #pumpkins",
			},
			{
				name: "cobweb-repair",
				title: "#cobweb-repair",
				usedText: "Used in 1 note.",
				addLabel: "Add to the tag list: #cobweb-repair",
			},
		]);
	});

	it("flags a tag whose word now means something else, in words that name the meaning", () => {
		const row = tagsPage(snapshot).rows.find((r) => r.name === "science");
		expect(row?.problems).toEqual([
			"Its word is now an envelope's tag, and that meaning wins in notes, so this tag does nothing. Archive it.",
		]);
		const fund = tagsPage({ ...snapshot, tags: [tag("fester", "Fester")] })
			.rows.at(0)
			?.problems.at(0);
		expect(fund).toMatch(/a fund's tag/);
		const person = tagsPage({ ...snapshot, tags: [tag("gomez", "Gomez")] })
			.rows.at(0)
			?.problems.at(0);
		expect(person).toMatch(/a person's tag/);
		// An archived row has nothing to fix, and a word spelled differently still counts (ignoring - and _).
		expect(tagsPage({ ...snapshot, tags: [tag("science", "S", { archived: true })] }).problemText).toBe("");
		expect(tagsPage({ ...snapshot, tags: [tag("eating-out", "Eating")] }).rows.at(0)?.problems).toHaveLength(
			1,
		);
	});

	it("narrows by Show and by Find, and counts against the right base", () => {
		const fixing = tagsPage(snapshot, { show: "fixing" });
		expect(fixing.rows.map((r) => r.name)).toEqual(["science"]);
		expect(fixing.countText).toBe("Showing 1 of 3.");
		const archived = tagsPage(snapshot, { show: "archived" });
		expect(archived.rows.map((r) => r.name)).toEqual(["old-fees"]);
		expect(archived.countText).toBe("Showing 1 of 1 archived tag.");
		const found = tagsPage(snapshot, { filter: "stream" });
		expect(found.rows.map((r) => r.name)).toEqual(["subscription"]);
		expect(found.countText).toBe("Showing 1 of 3.");
		expect(found.searching).toBe(true);
		expect(tagsPage(snapshot).searching).toBe(false);
		// Find reads the name, the label and the note, every word.
		expect(tagsPage(snapshot, { filter: "bill" }).rows.map((r) => r.name)).toEqual(["bill"]);
		expect(tagsPage(snapshot, { filter: "sub boxes" }).rows.map((r) => r.name)).toEqual(["subscription"]);
		expect(tagsPage(snapshot, { filter: "sub nothing" }).rows).toEqual([]);
		// The archived choice finds archived rows only; a search that matches only rows it doesn't show says none of them is archived.
		const noArchived = tagsPage(snapshot, { show: "archived", filter: "bill" });
		expect(noArchived).toMatchObject({ kind: "none-archived", searching: true });
	});

	it("says why the list is empty", () => {
		const none = tagsPage({ ...snapshot, tags: [], unlisted: [] });
		expect(none).toMatchObject({ kind: "empty", countText: "No tags yet.", problemText: "", rows: [] });
		expect(tagsPage(snapshot, { filter: "zzz" })).toMatchObject({ kind: "no-match", rows: [] });
		const clean = { ...snapshot, tags: [bill] };
		expect(tagsPage(clean, { show: "fixing" }).kind).toBe("none-fixing");
		expect(tagsPage(clean, { show: "archived" }).kind).toBe("none-archived");
		const all = tagsPage({ ...snapshot, tags: [tag("old", "Old", { archived: true })] });
		expect(all).toMatchObject({ kind: "all-archived", rows: [], countText: "0 tags." });
		expect(tagsPage({ ...snapshot, tags: [bill, tag("b2", "Another")] }).countText).toBe("2 tags.");
		expect(tagsPage({ ...snapshot, tags: [bill] }).countText).toBe("1 tag.");
		expect(
			tagsPage(
				{
					...snapshot,
					tags: [bill, tag("old", "Old", { archived: true }), tag("o2", "O2", { archived: true })],
				},
				{ show: "archived" },
			).countText,
		).toBe("Showing 2 of 2 archived tags.");
	});
});

describe("tagFormCheck", () => {
	const good = { name: "gift", label: "Gift", note: "" };

	it("starts blank, and fills from a saved row", () => {
		expect(tagBlankForm()).toEqual({ name: "", label: "", note: "" });
		expect(tagFormFor(tag("bill", "Bill", { note: "n" }))).toEqual({
			name: "bill",
			label: "Bill",
			note: "n",
		});
	});

	it("takes a good form, tidied", () => {
		const checked = tagFormCheck(snapshot, {
			name: "  #Gift ",
			label: "  Gift   box ",
			note: "  for presents ",
		});
		expect(checked).toEqual({ ok: true, request: { name: "gift", label: "Gift box", note: "for presents" } });
	});

	it("puts each mistake on its own field, first one first", () => {
		const bad = tagFormCheck(snapshot, { name: "Eating Out", label: "", note: "n".repeat(TAG_NOTE_MAX + 1) });
		expect(bad).toMatchObject({ ok: false, first: "name" });
		if (!bad.ok) {
			expect(Object.keys(bad.errors)).toEqual(["name", "label", "note"]);
			expect(bad.errors.label).toBe("Enter the label people will read, like Subscription.");
			expect(bad.errors.note).toBe(`Use at most ${String(TAG_NOTE_MAX)} characters.`);
		}
		const onlyLabel = tagFormCheck(snapshot, { ...good, label: "" });
		expect(onlyLabel).toMatchObject({ ok: false, first: "label" });
	});

	it("refuses a name that is already on the list, archived or not", () => {
		const twin = tagFormCheck(snapshot, { ...good, name: "bill", label: "Another" });
		expect(twin).toMatchObject({
			ok: false,
			first: "name",
			errors: { name: "#bill is already on the list." },
		});
		const spelled = tagFormCheck(snapshot, { ...good, name: "sub-scription", label: "Other" });
		expect(spelled).toMatchObject({ ok: false, errors: { name: "#subscription is already on the list." } });
		const old = tagFormCheck(snapshot, { ...good, name: "old-fees", label: "Fees" });
		expect(old).toMatchObject({
			ok: false,
			errors: { name: "An archived tag already has the name #old-fees. Restore it instead." },
		});
	});

	it("refuses a new name that is another tag's label, spelled any way the note reader would take it", () => {
		const labelled: TagsSnapshot = {
			...snapshot,
			tags: [...snapshot.tags, tag("present", "Gift"), tag("dinner", "Treat night", { archived: true })],
		};
		const gift = tagFormCheck(labelled, { name: "gift", label: "Birthday", note: "" });
		expect(gift).toMatchObject({
			ok: false,
			first: "name",
			errors: { name: "Another tag already uses those words (#present)." },
		});
		// Hyphens and case don't matter, and an archived tag's label still counts.
		expect(tagFormCheck(labelled, { name: "treat-night", label: "Dinner out", note: "" })).toMatchObject({
			ok: false,
			errors: { name: "Another tag already uses those words (#dinner)." },
		});
		expect(tagFormCheck(labelled, { name: "giftcard", label: "Gift card", note: "" }).ok).toBe(true);
		// Its own label, on its own row, is not a clash.
		const own = tag("present", "Gift");
		expect(
			tagFormCheck(labelled, { id: own.id, basis: tagBasis(own), name: "present", label: "Gift", note: "" })
				.ok,
		).toBe(true);
	});

	it("refuses a word an envelope, a fund or a person already uses, and says so in words", () => {
		for (const [name, owner] of [
			["groceries", "an envelope's tag"],
			["eating-out", "an envelope's tag"],
			["fester", "a fund's tag"],
			["gomez", "a person's tag"],
		] as const) {
			const checked = tagFormCheck(snapshot, { name, label: "Mine", note: "" });
			expect(checked, name).toMatchObject({
				ok: false,
				errors: { name: `#${name} is already ${owner}, and that meaning stays. Pick another word.` },
			});
		}
		const none = tagFormCheck(snapshot, { name: "none", label: "Mine", note: "" });
		expect(none).toMatchObject({ ok: false, first: "name" });
	});

	it("checks the label: a length, letters, another tag's words and a word that already means something", () => {
		const long = tagFormCheck(snapshot, { ...good, label: "L".repeat(TAG_LABEL_MAX + 1) });
		expect(long).toMatchObject({
			ok: false,
			errors: { label: `Use at most ${String(TAG_LABEL_MAX)} characters.` },
		});
		const exact = tagFormCheck(snapshot, { ...good, label: "L".repeat(TAG_LABEL_MAX) });
		expect(exact.ok).toBe(true);
		const symbols = tagFormCheck(snapshot, { ...good, label: "!!!" });
		expect(symbols).toMatchObject({ ok: false, errors: { label: "Use at least one letter or digit." } });
		const same = tagFormCheck(snapshot, { ...good, label: "bill" });
		expect(same).toMatchObject({
			ok: false,
			errors: { label: "Another tag already uses those words (#bill)." },
		});
		const byName = tagFormCheck(snapshot, { ...good, label: "Sub-Scription" });
		expect(byName).toMatchObject({
			ok: false,
			errors: { label: "Another tag already uses those words (#subscription)." },
		});
		const meaning = tagFormCheck(snapshot, { ...good, label: "Groceries" });
		expect(meaning).toMatchObject({ ok: false, first: "label" });
		const none = tagFormCheck(snapshot, { ...good, label: "None" });
		expect(none).toMatchObject({ ok: false, first: "label" });
		// A label that repeats a name already marked wrong adds no second mistake.
		const once = tagFormCheck(snapshot, { name: "groceries", label: "Groceries", note: "" });
		expect(once).toMatchObject({ ok: false });
		if (!once.ok) expect(Object.keys(once.errors)).toEqual(["name"]);
		// A label that only matches its own tag's name is fine.
		expect(
			tagFormCheck(snapshot, { name: "bill", label: "BILL", note: "", id: "tag-bill", basis: tagBasis(bill) })
				.ok,
		).toBe(true);
	});

	it("keeps a saved tag's name: changing it is refused, the label and note may change", () => {
		const row = bill;
		const base = { id: row.id, basis: tagBasis(row) };
		const renamed = tagFormCheck(snapshot, { ...base, name: "bills", label: "Bill", note: "" });
		expect(renamed).toMatchObject({ ok: false, first: "name" });
		const relabelled = tagFormCheck(snapshot, { ...base, name: "bill", label: "Bills due", note: "Rent" });
		expect(relabelled).toEqual({
			ok: true,
			request: { ...base, name: "bill", label: "Bills due", note: "Rent" },
		});
		// A saved row whose word now means something else can still be fixed (its name is not re-checked).
		const science = snapshot.tags.find((t) => t.name === "science");
		if (science === undefined) throw new Error("no science");
		expect(
			tagFormCheck(snapshot, {
				id: science.id,
				basis: tagBasis(science),
				name: "science",
				label: "Science fair",
				note: "",
			}).ok,
		).toBe(true);
	});
});

describe("tagSaveCheck", () => {
	it("creates a new row", () => {
		expect(tagSaveCheck(snapshot, { name: "gift", label: "Gift", note: "" })).toEqual({
			ok: true,
			plan: { kind: "create", fields: { name: "gift", label: "Gift", note: "" } },
		});
	});

	it("edits a row where it is, or does nothing when nothing differs", () => {
		const request = { id: bill.id, basis: tagBasis(bill), name: "bill", label: "Bills", note: "" };
		expect(tagSaveCheck(snapshot, request)).toEqual({
			ok: true,
			plan: {
				kind: "edit",
				id: bill.id,
				before: { name: "bill", label: "Bill", note: "" },
				fields: { name: "bill", label: "Bills", note: "" },
			},
		});
		expect(tagSaveCheck(snapshot, { ...request, label: "Bill" })).toEqual({
			ok: true,
			plan: { kind: "same", id: bill.id },
		});
		// Only the note differs: still a change.
		expect(tagSaveCheck(snapshot, { ...request, label: "Bill", note: "x" })).toMatchObject({
			ok: true,
			plan: { kind: "edit" },
		});
	});

	it("is stale when the row changed, gone when it isn't there, refused when the form is wrong", () => {
		const request = { id: bill.id, basis: tagBasis(bill), name: "bill", label: "Bills", note: "" };
		expect(tagSaveCheck(snapshot, { ...request, basis: tagBasis({ ...bill, label: "Older" }) })).toEqual({
			ok: false,
			kind: "stale",
			message: TAG_STALE_WORDS,
		});
		expect(tagSaveCheck(snapshot, { ...request, id: "nope" })).toEqual({
			ok: false,
			kind: "gone",
			message: TAG_GONE_WORDS,
		});
		expect(tagSaveCheck(snapshot, { ...request, label: "" })).toMatchObject({
			ok: false,
			kind: "refused",
			first: "label",
		});
		expect(tagSaveCheck(snapshot, { name: "", label: "", note: "" })).toMatchObject({
			ok: false,
			kind: "refused",
			first: "name",
		});
	});
});

describe("tagArchiveCheck", () => {
	it("archives or restores a row as the person saw it, and says when it is already so", () => {
		const request = { id: bill.id, basis: tagBasis(bill), archived: true };
		expect(tagArchiveCheck(snapshot, request)).toEqual({
			ok: true,
			before: { name: "bill", label: "Bill", note: "" },
			same: false,
		});
		expect(tagArchiveCheck(snapshot, { ...request, archived: false })).toMatchObject({
			ok: true,
			same: true,
		});
		const old = snapshot.tags.find((t) => t.archived);
		if (old === undefined) throw new Error("no archived tag");
		expect(tagArchiveCheck(snapshot, { id: old.id, basis: tagBasis(old), archived: false })).toMatchObject({
			ok: true,
			same: false,
		});
		expect(tagArchiveCheck(snapshot, { id: old.id, basis: tagBasis(old), archived: true })).toMatchObject({
			ok: true,
			same: true,
		});
	});

	it("is stale or gone", () => {
		expect(tagArchiveCheck(snapshot, { id: bill.id, basis: "[]", archived: true })).toEqual({
			ok: false,
			kind: "stale",
			message: TAG_STALE_WORDS,
		});
		expect(tagArchiveCheck(snapshot, { id: "nope", basis: "[]", archived: true })).toEqual({
			ok: false,
			kind: "gone",
			message: TAG_GONE_WORDS,
		});
	});

	it("writes the basis from the name, label, note and whether it is archived", () => {
		expect(tagBasis({ name: "a", label: "B", note: "c", archived: false })).toBe('["a","B","c",false]');
		expect(tagBasis({ name: "a", label: "B", note: "c", archived: true })).not.toBe(tagBasis(bill));
	});
});

describe("the list's limits and orders", () => {
	it("keeps the limits the database checks too: 30, 40 and 200 characters, the last one still fine", () => {
		expect([TAG_NAME_MAX, TAG_LABEL_MAX, TAG_NOTE_MAX]).toEqual([30, 40, 200]);
		const form = { name: "n".repeat(30), label: "L".repeat(40), note: "x".repeat(200) };
		expect(tagFormCheck(snapshot, form)).toMatchObject({ ok: true });
		expect(tagFormCheck(snapshot, { ...form, name: "n".repeat(31) })).toMatchObject({
			ok: false,
			first: "name",
		});
		expect(tagFormCheck(snapshot, { ...form, label: "L".repeat(41) })).toMatchObject({
			ok: false,
			first: "label",
		});
		expect(tagFormCheck(snapshot, { ...form, note: "x".repeat(201) })).toMatchObject({
			ok: false,
			first: "note",
		});
	});

	it("still names a label that means something else when the name is wrong too", () => {
		const check = tagFormCheck(snapshot, { name: "Bad Name", label: "Groceries", note: "" });
		expect(check).toMatchObject({ ok: false, first: "name" });
		if (check.ok) throw new Error("expected a refusal");
		expect(Object.keys(check.errors)).toEqual(["name", "label"]);
	});

	it("orders rows with the same label by name", () => {
		const twins: TagsSnapshot = {
			tags: [tag("b-one", "Same"), tag("a-one", "Same")],
			words: [],
			unlisted: [],
		};
		expect(tagsPage(twins).rows.map((r) => r.name)).toEqual(["a-one", "b-one"]);
	});
});
