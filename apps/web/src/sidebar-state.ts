/**
 * Which sidebar groups a person has closed, remembered on this device (localStorage), one entry per person. The key holds
 * the person's id, so on a shared device each person keeps their own choice and the demo's switch between its two people
 * never carries one's groups over to the other. The first visit has everything open; a group the person has never touched
 * is open. Only the closed groups are stored (a group added later starts open). Nothing here needs the browser: a test hands
 * in any `Pick<Storage, "getItem" | "setItem">`, and where storage is missing or refuses (private browsing) the choice is
 * kept for the visit only.
 */

/** The part of `Storage` this needs. */
export type GroupStorage = Pick<Storage, "getItem" | "setItem">;

/** The key one person's choice is kept under. */
export function sidebarStorageKey(personId: string): string {
	return `hb-sidebar-groups:${personId}`;
}

/** The browser's storage, or undefined where it is missing or throws on access (some privacy modes do). */
export function browserStorage(): GroupStorage | undefined {
	try {
		return typeof localStorage === "undefined" ? undefined : localStorage;
	} catch {
		return undefined;
	}
}

function isStringList(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** The names of the groups this person has closed; anything unreadable (no entry, bad JSON, another shape) is none. */
export function readClosedGroups(
	storage: GroupStorage | undefined,
	personId: string | undefined,
): Set<string> {
	if (storage === undefined || personId === undefined) return new Set();
	try {
		const raw = storage.getItem(sidebarStorageKey(personId));
		if (raw === null) return new Set();
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || !("closed" in parsed)) return new Set();
		return isStringList(parsed.closed) ? new Set(parsed.closed) : new Set();
	} catch {
		return new Set();
	}
}

/** Remembers the closed groups for this person; a refusal (storage full or blocked) is ignored: the choice lasts the visit. */
export function writeClosedGroups(
	storage: GroupStorage | undefined,
	personId: string | undefined,
	closed: ReadonlySet<string>,
): void {
	if (storage === undefined || personId === undefined) return;
	try {
		storage.setItem(sidebarStorageKey(personId), JSON.stringify({ closed: [...closed].sort() }));
	} catch {
		// Kept in memory only.
	}
}
