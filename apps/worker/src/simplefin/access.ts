/**
 * The saved SimpleFIN access URL, opened for a pull: read the sealed text (`store.ts`), open it with the `SETTINGS_KEY`
 * secret (`sealed.ts`) and split it into a bare address and a Basic `Authorization` header (`splitAccessUrl`). The result
 * is held for the length of one pull and never logged, returned in an answer or written anywhere. A failure is a reason.
 */

import type { Db } from "../db/index.ts";
import { loadSettingsKey, openText } from "./sealed.ts";
import { splitAccessUrl, type AccessParts } from "./setup-token.ts";
import { loadSealed, SIMPLEFIN_KEY } from "./store.ts";

/** The opened bank access, or why there is none. */
export type AccessOutcome =
	| { readonly ok: true; readonly access: AccessParts }
	| { readonly ok: false; readonly reason: "not-connected" | "key-missing" | "key-invalid" | "unreadable" };

/** `settingsKey` is the Worker secret's text (the caller reads the binding). */
export async function loadAccess(db: Db, settingsKey: string | undefined): Promise<AccessOutcome> {
	const sealed = await loadSealed(db);
	if (sealed === null) return { ok: false, reason: "not-connected" };
	const key = await loadSettingsKey(settingsKey);
	if (!key.ok) return { ok: false, reason: key.problem === "missing" ? "key-missing" : "key-invalid" };
	const text = await openText(key.key, sealed, SIMPLEFIN_KEY);
	if (text === undefined) return { ok: false, reason: "unreadable" };
	const access = splitAccessUrl(text);
	return access === undefined ? { ok: false, reason: "unreadable" } : { ok: true, access };
}
