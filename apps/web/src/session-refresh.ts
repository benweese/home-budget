/**
 * Tells the app shell that something about the signed-in person changed on the server (their name or picture, saved on the
 * Account page), so the header and the menu read the session again without a reload. The shell watches `sessionStamp`.
 */

import { signal } from "@preact/signals";

/** Counts the changes: the shell reads the session again when it moves. */
export const sessionStamp = signal(0);

/** Call after a save that changes what the session says. */
export function sessionChanged(): void {
	sessionStamp.value += 1;
}
