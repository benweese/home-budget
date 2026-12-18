import { tagBasis, type DefinedTag } from "@home-budget/core";
import {
	definedTagsListSchema,
	tagArchiveResultSchema,
	tagSaveResultSchema,
	tagsSnapshotSchema,
} from "@home-budget/core/wire";
import { tagsSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's tag list. The API source answers the same shapes; its own tests (fake fetch) are in api-data-source.test.ts, and the
// real Worker runs the same cases in apps/worker/test/api/tags.test.ts.

const admin = (tags?: "list" | "empty" | "problems") =>
	createMockDataSource({ as: "admin", ...(tags === undefined ? {} : { tags }) });

const NEW = { name: "pets", label: "Pets", note: "", requestId: "request-0001" } as const;
const rowOf = async (source: ReturnType<typeof admin>, id: string): Promise<DefinedTag> => {
	const found = (await source.tagsSnapshot()).tags.find((t) => t.id === id);
	if (found === undefined) throw new Error(`no row ${id}`);
	return found;
};

describe("reading", () => {
	it("starts with the usual list, which the wire schema accepts, and a fresh copy each time", async () => {
		const source = admin();
		const snapshot = await source.tagsSnapshot();
		expect(tagsSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot).toEqual(tagsSnapshot("list"));
		expect(await source.tagsSnapshot()).toEqual(snapshot);
	});

	it.each(["list", "empty", "problems"] as const)("?tags=%s starts that list", async (name) => {
		const options = mockOptionsFromSearch(`?tags=${name}`, true);
		expect(options.tags).toBe(name);
		expect(await createMockDataSource({ as: "admin", ...options }).tagsSnapshot()).toEqual(
			tagsSnapshot(name),
		);
	});

	it("the switch is ignored when mock mode is off or the word is unknown", () => {
		expect(mockOptionsFromSearch("?tags=empty", false)).toEqual({});
		expect(mockOptionsFromSearch("?tags=nonsense", true)).toEqual({});
	});

	it("the pickers' list is open to a Member: the tags on the list by label, never an archived one", async () => {
		for (const as of ["admin", "member"] as const) {
			const list = await createMockDataSource({ as }).definedTags();
			expect(definedTagsListSchema.safeParse(list).success).toBe(true);
			// The tag list by label, then the sale events on now or coming (MR-443).
			expect(list.tags.map((t) => t.name)).toEqual([
				"bill",
				"gift",
				"subscription",
				"cobweb-clearance",
				"cyber-week",
				"gnome-sale",
			]);
		}
		expect((await admin("empty").definedTags()).tags.map((t) => t.name)).toEqual([
			"cobweb-clearance",
			"cyber-week",
			"gnome-sale",
		]);
		for (const row of (await admin("list").definedTags()).tags) expect(row).not.toHaveProperty("note");
	});

	it("leaves a tag out of the pickers once its word means something else, as the Worker does", async () => {
		// In `problems`, an envelope took #science after the row was added: the page flags it, and the picker no longer offers it.
		const snapshot = await admin("problems").tagsSnapshot();
		expect(snapshot.tags.map((t) => t.name)).toContain("science");
		const names = (await admin("problems").definedTags()).tags.map((t) => t.name);
		expect(names).not.toContain("science");
		expect(names).toContain("bill");
	});

	it("a Member's page calls reject 403 and the error scenario rejects with its words", async () => {
		const member = createMockDataSource({ as: "member" });
		const body = { requestId: "request-0002", basis: "x", archived: true };
		for (const call of [
			() => member.tagsSnapshot(),
			() => member.saveTag(NEW),
			() => member.archiveTag("tag-1", body),
		]) {
			await expect(call()).rejects.toMatchObject({ name: "DataSourceError", status: 403 });
		}
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.tagsSnapshot()).rejects.toThrow("Can't reach the server right now.");
		await expect(down.definedTags()).rejects.toThrow("Can't reach the server right now.");
		await expect(down.saveTag(NEW)).rejects.toThrow("Can't reach the server right now.");
		await expect(down.archiveTag("tag-1", body)).rejects.toThrow("Can't reach the server right now.");
	});
});

describe("saving", () => {
	it("a new row gets a new id and shows on the next read; the words and unknown words stay as seeded", async () => {
		const source = admin();
		const before = await source.tagsSnapshot();
		const result = await source.saveTag(NEW);
		expect(tagSaveResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "saved", id: "tag-new-1", change: "created" });
		const after = await source.tagsSnapshot();
		expect(after.tags).toHaveLength(before.tags.length + 1);
		expect(after.tags.at(-1)).toEqual({
			id: "tag-new-1",
			name: "pets",
			label: "Pets",
			note: "",
			archived: false,
		});
		expect(after.words).toEqual(before.words);
		expect(after.unlisted).toEqual(before.unlisted);
		expect(source.allTags()).toHaveLength(before.tags.length + 1);
	});

	it("the same request id answers the same and writes once", async () => {
		const source = admin();
		const first = await source.saveTag(NEW);
		expect(await source.saveTag(NEW)).toEqual(first);
		expect((await source.tagsSnapshot()).tags.filter((t) => t.name === "pets")).toHaveLength(1);
	});

	it("a form core refuses comes back refused with core's words, and nothing is written", async () => {
		const source = admin();
		const before = await source.tagsSnapshot();
		const result = await source.saveTag({ ...NEW, name: "Bad Name", label: "" });
		expect(result).toMatchObject({ kind: "refused", first: "name" });
		expect(tagSaveResultSchema.safeParse(result).success).toBe(true);
		expect(await source.tagsSnapshot()).toEqual(before);
		// Refused again with the same id: a refusal isn't remembered, so a fixed form with that id is saved.
		expect(await source.saveTag({ ...NEW })).toMatchObject({ kind: "saved", change: "created" });
	});

	it("a change edits the label and note where they are, and nothing is different is `same`", async () => {
		const source = admin();
		const row = await rowOf(source, "tag-1");
		const edit = {
			requestId: "request-0003",
			id: row.id,
			basis: tagBasis(row),
			name: row.name,
			label: "Bills",
			note: "Due dates",
		};
		expect(await source.saveTag(edit)).toEqual({ kind: "saved", id: "tag-1", change: "edited" });
		expect(await rowOf(source, "tag-1")).toEqual({ ...row, label: "Bills", note: "Due dates" });
		const again = await rowOf(source, "tag-1");
		expect(await source.saveTag({ ...edit, requestId: "request-0004", basis: tagBasis(again) })).toEqual({
			kind: "saved",
			id: "tag-1",
			change: "same",
		});
	});

	it("is stale when the row changed since it was read and gone when it isn't there", async () => {
		const source = admin();
		const row = await rowOf(source, "tag-2");
		const edit = { id: row.id, basis: tagBasis(row), name: row.name, label: "One", note: "" };
		expect(await source.saveTag({ ...edit, requestId: "request-0005" })).toMatchObject({ kind: "saved" });
		expect(await source.saveTag({ ...edit, requestId: "request-0006", label: "Two" })).toMatchObject({
			kind: "stale",
		});
		expect(await source.saveTag({ ...edit, requestId: "request-0007", id: "tag-nope" })).toMatchObject({
			kind: "gone",
		});
	});
});

describe("archiving", () => {
	it("archives a row (it leaves the pickers, never the list) and restores it", async () => {
		const source = admin();
		const row = await rowOf(source, "tag-3");
		const archived = await source.archiveTag("tag-3", {
			requestId: "request-0008",
			basis: tagBasis(row),
			archived: true,
		});
		expect(tagArchiveResultSchema.safeParse(archived).success).toBe(true);
		expect(archived).toEqual({ kind: "archived", archived: true, same: false });
		expect((await source.definedTags()).tags.map((t) => t.id)).not.toContain("tag-3");
		expect(await rowOf(source, "tag-3")).toMatchObject({ archived: true });
		const now = await rowOf(source, "tag-3");
		const restored = await source.archiveTag("tag-3", {
			requestId: "request-0009",
			basis: tagBasis(now),
			archived: false,
		});
		expect(restored).toEqual({ kind: "archived", archived: false, same: false });
		expect((await source.definedTags()).tags.map((t) => t.id)).toContain("tag-3");
		// A repeat of the same press answers the same.
		expect(
			await source.archiveTag("tag-3", { requestId: "request-0008", basis: tagBasis(row), archived: true }),
		).toEqual(archived);
	});

	it("says when it is already so, and stale or gone are answers", async () => {
		const source = admin();
		const row = await rowOf(source, "tag-1");
		expect(
			await source.archiveTag("tag-1", { requestId: "request-0010", basis: tagBasis(row), archived: false }),
		).toEqual({ kind: "archived", archived: false, same: true });
		expect(
			await source.archiveTag("tag-1", { requestId: "request-0011", basis: "[]", archived: true }),
		).toMatchObject({
			kind: "stale",
		});
		expect(
			await source.archiveTag("tag-x", { requestId: "request-0012", basis: "[]", archived: true }),
		).toMatchObject({
			kind: "gone",
		});
	});
});
