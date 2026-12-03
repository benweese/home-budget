/** The person using the app, as the header and the menu show them (their avatar and name). */

import type { AvatarPerson } from "../avatar-model.ts";
import type { Session } from "./data-source.ts";
import { getDataSource } from "./index.ts";

/** The signed-in person from a session, or undefined when the session has no name for them. */
export function personOfSession(session: Session): AvatarPerson | undefined {
	const name = session.displayNames[session.personId];
	if (name === undefined) return undefined;
	return { id: session.personId, name, avatar: session.avatars[session.personId] ?? null };
}

/** Reads the session; undefined when it can't be read (the header shows no name, the menu offers only the common pages). */
export async function readSession(): Promise<Session | undefined> {
	try {
		return await (await getDataSource()).session();
	} catch {
		return undefined;
	}
}
