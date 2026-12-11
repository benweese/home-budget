import { describe, expect, it } from "vitest";
import {
	browserStorage,
	readClosedGroups,
	sidebarStorageKey,
	writeClosedGroups,
	type GroupStorage,
} from "../src/sidebar-state.ts";

/** A storage in memory, like the browser's. */
function memory(initial: Record<string, string> = {}): GroupStorage & { data: Map<string, string> } {
	const data = new Map(Object.entries(initial));
	return {
		data,
		getItem: (key) => data.get(key) ?? null,
		setItem: (key, value) => {
			data.set(key, value);
		},
	};
}

describe("the key", () => {
	it("holds the person's id, so each person on a device has their own", () => {
		expect(sidebarStorageKey("gomez")).toBe("hb-sidebar-groups:gomez");
		expect(sidebarStorageKey("morticia")).toBe("hb-sidebar-groups:morticia");
		expect(sidebarStorageKey("gomez")).not.toBe(sidebarStorageKey("morticia"));
	});
});

describe("reading what was closed", () => {
	it("is nothing on a first visit: every group is open", () => {
		expect([...readClosedGroups(memory(), "gomez")]).toEqual([]);
	});

	it("is nothing when there is no storage or no person to key it by", () => {
		expect([...readClosedGroups(undefined, "gomez")]).toEqual([]);
		const storage = memory({ [sidebarStorageKey("gomez")]: '{"closed":["Manage"]}' });
		expect([...readClosedGroups(storage, undefined)]).toEqual([]);
	});

	it('never reads with no person, not even under the word "undefined" (nothing is leaked between people)', () => {
		const asked: string[] = [];
		const storage: GroupStorage = {
			getItem: (key) => {
				asked.push(key);
				return '{"closed":["Manage"]}';
			},
			setItem: () => undefined,
		};
		expect([...readClosedGroups(storage, undefined)]).toEqual([]);
		expect(asked).toEqual([]);
	});

	it("reads the closed groups of that person only", () => {
		const storage = memory({
			[sidebarStorageKey("gomez")]: '{"closed":["Manage","Bob"]}',
			[sidebarStorageKey("morticia")]: '{"closed":["Daily"]}',
		});
		expect([...readClosedGroups(storage, "gomez")]).toEqual(["Manage", "Bob"]);
		expect([...readClosedGroups(storage, "morticia")]).toEqual(["Daily"]);
		expect([...readClosedGroups(storage, "someone-else")]).toEqual([]);
	});

	it.each([
		["not JSON", "{oops"],
		["JSON null", "null"],
		["a number", "7"],
		["an object without closed", "{}"],
		["closed that is not a list", '{"closed":"Manage"}'],
		["closed with a non-string in it", '{"closed":["Manage",3]}'],
	])("treats %s as nothing closed", (_name, raw) => {
		expect([...readClosedGroups(memory({ [sidebarStorageKey("gomez")]: raw }), "gomez")]).toEqual([]);
	});

	it("is nothing when the storage throws", () => {
		const broken: GroupStorage = {
			getItem: () => {
				throw new Error("blocked");
			},
			setItem: () => undefined,
		};
		expect([...readClosedGroups(broken, "gomez")]).toEqual([]);
	});
});

describe("remembering", () => {
	it("writes the closed groups, sorted, under that person's key and no other", () => {
		const storage = memory();
		writeClosedGroups(storage, "gomez", new Set(["Manage", "Bob"]));
		expect([...storage.data.keys()]).toEqual(["hb-sidebar-groups:gomez"]);
		expect(storage.data.get("hb-sidebar-groups:gomez")).toBe('{"closed":["Bob","Manage"]}');
		expect([...readClosedGroups(storage, "gomez")]).toEqual(["Bob", "Manage"]);
		expect([...readClosedGroups(storage, "morticia")]).toEqual([]);
	});

	it("an emptied set is written too, so reopening every group is remembered", () => {
		const storage = memory({ [sidebarStorageKey("gomez")]: '{"closed":["Manage"]}' });
		writeClosedGroups(storage, "gomez", new Set());
		expect([...readClosedGroups(storage, "gomez")]).toEqual([]);
	});

	it("writes nothing with no storage or no person (the choice lasts the visit)", () => {
		const storage = memory();
		writeClosedGroups(storage, undefined, new Set(["Manage"]));
		writeClosedGroups(undefined, "gomez", new Set(["Manage"]));
		expect(storage.data.size).toBe(0);
	});

	it("does not throw when the storage refuses (full, or private browsing)", () => {
		const full: GroupStorage = {
			getItem: () => null,
			setItem: () => {
				throw new Error("quota");
			},
		};
		expect(() => {
			writeClosedGroups(full, "gomez", new Set(["Manage"]));
		}).not.toThrow();
	});
});

describe("the browser's storage", () => {
	it("is undefined where there is no localStorage (a plain Node test)", () => {
		expect(browserStorage()).toBeUndefined();
	});
});
