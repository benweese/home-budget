import { describe, expect, it } from "vitest";
import { LEGACY_SIDEBAR_KEY_PREFIX, removeLegacySidebarMemory } from "../src/legacy-storage.ts";

/** A tiny in-memory storage with the parts the cleanup reads. */
function fakeStorage(entries: Record<string, string>) {
	const map = new Map(Object.entries(entries));
	return {
		map,
		get length() {
			return map.size;
		},
		key: (index: number) => [...map.keys()].at(index) ?? null,
		removeItem: (key: string) => {
			map.delete(key);
		},
	};
}

describe("removeLegacySidebarMemory", () => {
	it("removes the old per-person sidebar group entries and nothing else", () => {
		const storage = fakeStorage({
			[`${LEGACY_SIDEBAR_KEY_PREFIX}gomez`]: '{"closed":["Manage"]}',
			[`${LEGACY_SIDEBAR_KEY_PREFIX}morticia`]: '{"closed":[]}',
			"hb-other": "keep",
		});
		removeLegacySidebarMemory(storage);
		expect([...storage.map.keys()]).toEqual(["hb-other"]);
	});

	it("does nothing when there is no storage or no old entry", () => {
		expect(() => {
			removeLegacySidebarMemory(undefined);
		}).not.toThrow();
		const storage = fakeStorage({ "hb-other": "keep" });
		removeLegacySidebarMemory(storage);
		expect(storage.map.size).toBe(1);
	});

	it("carries on when storage refuses (private browsing)", () => {
		const refusing = {
			get length(): number {
				throw new Error("blocked");
			},
			key: () => null,
			removeItem: () => {
				throw new Error("blocked");
			},
		};
		expect(() => {
			removeLegacySidebarMemory(refusing);
		}).not.toThrow();
	});
});
