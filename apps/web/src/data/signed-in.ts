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

/** Reads the session and names the person; undefined when it can't be read (the header just shows nothing). */
export async function signedInPerson(): Promise<AvatarPerson | undefined> {
	return personOfSession(await (await getDataSource()).session());
}
