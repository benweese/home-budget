/**
 * The Account page's own routes, for anyone signed in (Member and Admin): the signed-in person's profile, a change to its name,
 * picture or phone, and adding or removing one of their own cards. The person is ALWAYS the session's (`viewer`): no body or
 * address names who is being changed, and the bodies are strict, so one that tries is a 400. Core checks every value again on
 * the Worker's own rows (`account-form.ts`); a value that isn't good is a 200 `refused` answer with its words and writes
 * nothing. The full phone number is only ever read here, to be compared with what was typed: no answer carries it.
 */

import {
	accountAvatarChangeCheck,
	accountCardCheck,
	accountNameCheck,
	accountPhoneCheck,
	CARD_WORDS,
	phoneEndOf,
	type AccountProfile,
} from "@home-budget/core";
import {
	ACCOUNT_CARD_GONE_WORDS,
	accountCardBodySchema,
	accountChangeBodySchema,
	accountProfileSchema,
	accountRemoveBodySchema,
	accountResultSchema,
	type AccountChangeBody,
	type AccountResult,
} from "@home-budget/core/wire";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import * as t from "../../db/schema.ts";
import { inUse, loadAccount } from "../account-data.ts";
import { cardIdFor, persistCardRemove, persistNewCard, persistPersonChange } from "../account-writes.ts";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { emptyQuery, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** The person's own row can vanish between sign-in and a read (archived a moment ago): that is a 403, like any other archived login. */
const noPerson = (): ApiError =>
	new ApiError(403, "forbidden", "This login doesn't have access to the budget.");

export const accountRoutes = new Hono<AppEnv>()
	// The signed-in person's own details. Checked on the way out against the wire schema the page parses.
	.get("/account", validate("query", emptyQuery), async (c) => {
		const state = await loadAccount(c.get("db"), c.get("viewer").id, c.get("clock").today);
		if (state === undefined) throw noPerson();
		return c.json(accountProfileSchema.parse(state.profile));
	})

	// Change the name, the picture or the phone of the signed-in person. "Set it to this": a repeat is harmless, and a change
	// to what is already saved writes nothing.
	.put("/account", smallBody, validate("json", accountChangeBodySchema), async (c) => {
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const body: AccountChangeBody = c.req.valid("json");
		const state = await loadAccount(db, viewer.id, clock.today);
		if (state === undefined) throw noPerson();
		const saved = (profile: AccountProfile): AccountResult => ({ kind: "saved", profile });

		if (body.field === "name") {
			const checked = accountNameCheck(body.name, state.otherNames);
			if (!checked.ok)
				return c.json(accountResultSchema.parse({ kind: "refused", field: "name", error: checked.error }));
			if (checked.value === state.profile.name) return c.json(saved(state.profile));
			await persistPersonChange(db, viewer, clock, { name: checked.value });
			return c.json(saved({ ...state.profile, name: checked.value }));
		}
		if (body.field === "avatar") {
			const checked = accountAvatarChangeCheck({
				avatar: body.avatar,
				...(body.colour === undefined ? {} : { colour: body.colour }),
				...(body.picture === undefined ? {} : { picture: body.picture }),
			});
			// The words never repeat what was sent (a picture least of all).
			if (!checked.ok)
				return c.json({ kind: "refused" as const, field: "avatar" as const, error: checked.error });
			const next: AccountProfile = {
				...state.profile,
				avatar: checked.value.avatar,
				...(checked.value.colour === undefined ? {} : { colour: checked.value.colour }),
				...(checked.value.picture === undefined ? {} : { picture: checked.value.picture }),
			};
			const same =
				next.avatar === state.profile.avatar &&
				next.colour === state.profile.colour &&
				next.picture === state.profile.picture;
			if (same) return c.json(saved(state.profile));
			await persistPersonChange(db, viewer, clock, {
				avatar: checked.value.avatar,
				...(checked.value.colour === undefined ? {} : { avatarColour: checked.value.colour }),
				...(checked.value.picture === undefined ? {} : { avatarPicture: checked.value.picture }),
			});
			return c.json(saved(next));
		}
		if (body.phone === null) {
			if (state.storedPhone === null) return c.json(saved(state.profile));
			await persistPersonChange(db, viewer, clock, { phone: null });
			return c.json(saved({ ...state.profile, phoneEnd: null }));
		}
		const checked = accountPhoneCheck(body.phone);
		if (!checked.ok)
			return c.json({ kind: "refused" as const, field: "phone" as const, error: checked.error });
		if (checked.value === state.storedPhone) return c.json(saved(state.profile));
		await persistPersonChange(db, viewer, clock, { phone: checked.value });
		return c.json(saved({ ...state.profile, phoneEnd: phoneEndOf(checked.value) }));
	})

	// Add a card to the signed-in person. The same press sent again (the same request id) gets the same answer and writes once.
	.post("/account/cards", smallBody, validate("json", accountCardBodySchema), async (c) => {
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const body = c.req.valid("json");
		const id = cardIdFor(body.requestId);
		const typed = body.last4.trim();

		const answerFor = async (): Promise<AccountResult> => {
			const state = await loadAccount(db, viewer.id, clock.today);
			if (state === undefined) throw noPerson();
			return { kind: "saved", profile: state.profile };
		};
		const clash = (): ApiError =>
			new ApiError(
				409,
				"conflict",
				"That request id was already used for something else. Make a new request.",
			);
		/** This press already made a card: it is the answer. Someone else's id, or other digits under the same id, is a clash. */
		const answeredBefore = async (): Promise<AccountResult | undefined> => {
			const existing = await db.select().from(t.cards).where(eq(t.cards.id, id)).get();
			if (existing === undefined) return undefined;
			if (existing.owner !== viewer.id || existing.last4 !== typed) throw clash();
			return answerFor();
		};
		const before = await answeredBefore();
		if (before !== undefined) return c.json(before);
		const state = await loadAccount(db, viewer.id, clock.today);
		if (state === undefined) throw noPerson();
		const checked = accountCardCheck(body.last4, state.takenLast4, state.profile.cards.length);
		if (!checked.ok)
			return c.json({ kind: "refused" as const, field: "card" as const, error: checked.error });
		// The insert checks again, in the same statement: two presses at once with different ids cannot both get in.
		if (!(await persistNewCard(db, viewer, clock, body.requestId, checked.value))) {
			// Either this very press got in a moment ago (a double submit: its answer is the answer), or the rows changed
			// under us, and the check, run again on the rows as they are now, says why.
			const twice = await answeredBefore();
			if (twice !== undefined) return c.json(twice);
			const now = await loadAccount(db, viewer.id, clock.today);
			if (now === undefined) throw noPerson();
			const again = accountCardCheck(body.last4, now.takenLast4, now.profile.cards.length);
			return c.json({
				kind: "refused" as const,
				field: "card" as const,
				error: again.ok ? CARD_WORDS.taken : again.error,
			});
		}
		return c.json(await answerFor());
	})

	// Remove (archive) one of the signed-in person's own cards. Another person's card, one that isn't there, one already
	// removed and one that has ended (the page doesn't list it) are all just "gone".
	.post("/account/cards/remove", smallBody, validate("json", accountRemoveBodySchema), async (c) => {
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const { id } = c.req.valid("json");
		const mine = await db
			.select({ archivedAt: t.cards.archivedAt, toDate: t.cards.toDate })
			.from(t.cards)
			.where(and(eq(t.cards.id, id), eq(t.cards.owner, viewer.id)))
			.get();
		const removable = mine !== undefined && mine.archivedAt === null && inUse(mine.toDate, clock.today);
		if (removable) await persistCardRemove(db, viewer, clock, id);
		const state = await loadAccount(db, viewer.id, clock.today);
		if (state === undefined) throw noPerson();
		const answer: AccountResult = removable
			? { kind: "saved", profile: state.profile }
			: { kind: "gone", message: ACCOUNT_CARD_GONE_WORDS, profile: state.profile };
		return c.json(answer);
	});
