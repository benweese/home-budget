/**
 * The sidebar used to remember which groups a person had closed, in `localStorage` under `hb-sidebar-groups:<personId>`
 * (ADR 0031). The flat sidebar (ADR 0032) remembers nothing, so the old entries are only clutter: they are removed once, when
 * the app loads. Storage may be missing or refuse access (private browsing); then there is nothing to remove.
 */

/** The start of every key the old sidebar wrote. */
export const LEGACY_SIDEBAR_KEY_PREFIX = "hb-sidebar-groups:";

/** The part of `Storage` the cleanup needs. */
export type LegacyStorage = Pick<Storage, "length" | "key" | "removeItem">;

/** The browser's storage, or undefined where it is missing or throws on access. */
function browserStorage(): LegacyStorage | undefined {
	try {
		return typeof localStorage === "undefined" ? undefined : localStorage;
	} catch {
		return undefined;
	}
}

/** Removes every old sidebar-group entry; never throws. */
export function removeLegacySidebarMemory(storage: LegacyStorage | undefined = browserStorage()): void {
	if (storage === undefined) return;
	try {
		const stale: string[] = [];
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key !== null && key.startsWith(LEGACY_SIDEBAR_KEY_PREFIX)) stale.push(key);
		}
		for (const key of stale) storage.removeItem(key);
	} catch {
		// Nothing to do: the entries stay, and nothing reads them.
	}
}
