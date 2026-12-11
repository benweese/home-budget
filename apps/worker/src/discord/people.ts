/**
 * Who a Discord user is (ADR 0030). The admin sets two Settings rows, `discord_user_admin` and `discord_user_member`: the
 * Discord user id of each. A pressing user whose id is the id of ONE setting, and whose role has exactly one active person, is that
 * person; anyone else (a stranger, an id nobody set, two people with the role) is nobody, and nothing can be saved for them.
 *
 * The person is returned as a Member whatever their role in the app: Discord is a shared surface, so what it can write is what a
 * Member may write (a plan, a charge), never an admin-only change. The id is only an address, not a secret; it can't sign in.
 */

import { DISCORD_USER_ID, type BobAsker } from "@home-budget/core";
import { and, eq, isNull } from "drizzle-orm";
import type { Clock } from "../api/env.ts";
import { settingColumns, settings, type Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { optionalSettingOn, SETTING_KEYS } from "../db/settings.ts";

const KEYS = [
	{ key: SETTING_KEYS.discordUserAdmin, role: "admin" },
	{ key: SETTING_KEYS.discordUserMember, role: "member" },
] as const;

/** The person a Discord user id is, as a Member, or undefined. */
export async function discordPerson(
	db: Db,
	clock: Clock,
	userId: string | undefined,
): Promise<BobAsker | undefined> {
	if (userId === undefined || !DISCORD_USER_ID.test(userId)) return undefined;
	const rows = await db.select(settingColumns).from(settings);
	const roles = KEYS.filter(({ key }) => optionalSettingOn(rows, key, clock.today)?.value.trim() === userId);
	// The same id on both settings would make one Discord user two people: nobody.
	const [only] = roles;
	if (roles.length !== 1 || only === undefined) return undefined;
	const people = await db
		.select({ id: t.people.id, name: t.people.name })
		.from(t.people)
		.where(and(eq(t.people.role, only.role), isNull(t.people.archivedAt)));
	const [person] = people;
	return people.length === 1 && person !== undefined
		? { id: person.id, name: person.name, role: "member" }
		: undefined;
}
