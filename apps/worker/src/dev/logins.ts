/**
 * The local logins: which `access_subject` each seeded person signs in with under the stub. Local development and
 * tests only (the seed leaves `access_subject` empty; production sets real ones). Nothing in the Worker's request
 * path imports this.
 */

import { eq } from "drizzle-orm";
import { people, type Db } from "../db/index.ts";
import { sqlLiteral } from "../db/seed-sql.ts";

/** Person id → the stub login's subject. The Addams household: Gomez is the Admin, Morticia the Member. */
export const DEV_LOGINS = { gomez: "dev-gomez", morticia: "dev-morticia" } as const;

/** Sets the dev logins on the seeded people (tests call this after `seedAddams`). */
export async function seedDevLogins(db: Db): Promise<void> {
	for (const [id, subject] of Object.entries(DEV_LOGINS)) {
		await db.update(people).set({ accessSubject: subject }).where(eq(people.id, id));
	}
}

/** The same as SQL, one statement per line, for the local database's seed script. */
export function devLoginSql(): string {
	return `${Object.entries(DEV_LOGINS)
		.map(
			([id, subject]) =>
				`UPDATE "people" SET "access_subject" = ${sqlLiteral(subject)} WHERE "id" = ${sqlLiteral(id)};`,
		)
		.join("\n")}\n`;
}
