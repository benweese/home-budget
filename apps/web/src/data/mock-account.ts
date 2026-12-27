/**
 * The mock of the Account page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but
 * memory). It answers what the Worker answers, with the same core checks on its own rows: a change is checked again by
 * `accountNameCheck`, `accountAvatarCheck`, `accountPhoneCheck` and `accountCardCheck` (a value that isn't good comes back
 * `refused` with core's words), the whole phone number stays in the store (`storedPhone()`, for tests) and only its last four
 * digits are answered, and a removed card is archived, never deleted. The signed-in person is the only one who can be changed
 * (the mock source is made for one person), but everyone in the Addams household has a name that another person can't take.
 * The audit notes are the Worker's: what happened, never the value.
 */

import {
	ACCOUNT_AUDIT_NOTES,
	accountAvatarChangeCheck,
	accountCardCheck,
	accountNameCheck,
	accountPhoneCheck,
	applyAvatarSet,
	phoneEndOf,
	type AccountProfile,
	type AvatarColour,
	type AvatarKey,
	type IsoDate,
} from "@home-budget/core";
import { ACCOUNT_CARD_GONE_WORDS, type AccountChangeBody, type AccountResult } from "@home-budget/core/wire";
import { cards as addamsCards, people as addamsPeople } from "@home-budget/mocks";
import { DataSourceError } from "./data-source.ts";

/** A person as the session shows them. */
export interface MockAccountPerson {
	readonly id: string;
	readonly name: string;
	readonly avatar: AvatarKey | null;
	readonly colour: AvatarColour | null;
	readonly picture: string | null;
}

/** A card row as stored (a removed one keeps its row and says when). */
export interface MockCardRow {
	readonly id: string;
	readonly last4: string;
	readonly owner: string;
	readonly to?: IsoDate;
	readonly archived: boolean;
}

/** What the mock data source uses for the Account page (demo and tests). */
export interface MockAccount {
	accountProfile: () => Promise<AccountProfile>;
	saveAccountProfile: (change: AccountChangeBody) => Promise<AccountResult>;
	addAccountCard: (last4: string, requestId: string) => Promise<AccountResult>;
	removeAccountCard: (id: string) => Promise<AccountResult>;
	/** Everyone, as the session shows them now (a saved name or picture is in it). */
	accountPeople: () => readonly MockAccountPerson[];
	/** The signed-in person's phone as stored, whole: for tests only; no answer carries it. */
	storedPhone: () => string | null;
	/** What the Worker would write in the audit log for each change, in order: fixed words, never the value. */
	accountAudit: () => readonly string[];
	/** Every card row, removed ones too, for tests to look at. */
	accountCards: () => readonly MockCardRow[];
}

/** Builds the mock Account store for the signed-in person. */
export function createMockAccount(
	personId: string,
	/** `?avatars=none`: everyone starts with no picture (a person can still pick one). */
	noAvatars: boolean,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
	today: () => IsoDate,
): MockAccount {
	let people: readonly MockAccountPerson[] = addamsPeople.map((p) => ({
		id: p.id,
		name: p.name,
		avatar: noAvatars ? null : (p.avatar ?? null),
		colour: null,
		picture: null,
	}));
	let phone: string | null = null;
	let cards: readonly MockCardRow[] = addamsCards.map((c, i) => ({
		id: `card-${String(i + 1).padStart(3, "0")}`,
		last4: c.last4,
		owner: c.owner,
		...(c.to === undefined ? {} : { to: c.to }),
		archived: false,
	}));
	const audit: string[] = [];
	/** The last four a press added, by its request id, so a retry writes once (other digits under the same id are a clash). */
	const made = new Map<string, string>();
	let counter = 0;

	const me = (): MockAccountPerson =>
		people.find((p) => p.id === personId) ?? {
			id: personId,
			name: "",
			avatar: null,
			colour: null,
			picture: null,
		};
	const mine = (): readonly MockCardRow[] =>
		cards.filter((c) => c.owner === personId && !c.archived && (c.to === undefined || c.to >= today()));
	const profile = (): AccountProfile => ({
		name: me().name,
		avatar: me().avatar,
		colour: me().colour,
		picture: me().picture,
		phoneEnd: phoneEndOf(phone),
		cards: mine().map((c) => ({ id: c.id, last4: c.last4 })),
	});
	const setMe = (change: Partial<Omit<MockAccountPerson, "id">>): void => {
		people = people.map((p) => (p.id === personId ? { ...p, ...change } : p));
	};
	const saved = (): Promise<AccountResult> => Promise.resolve({ kind: "saved", profile: profile() });
	const refused = (field: "name" | "avatar" | "phone" | "card", error: string): Promise<AccountResult> =>
		Promise.resolve({ kind: "refused", field, error });

	return {
		accountProfile: () => fail() ?? Promise.resolve(profile()),

		saveAccountProfile: (change) => {
			const blocked = fail();
			if (blocked !== undefined) return blocked;
			if (change.field === "name") {
				const checked = accountNameCheck(
					change.name,
					people.filter((p) => p.id !== personId).map((p) => p.name),
				);
				if (!checked.ok) return refused("name", checked.error);
				if (checked.value !== me().name) {
					setMe({ name: checked.value });
					audit.push(ACCOUNT_AUDIT_NOTES.name);
				}
				return saved();
			}
			if (change.field === "avatar") {
				const checked = accountAvatarChangeCheck({
					avatar: change.avatar,
					...(change.colour === undefined ? {} : { colour: change.colour }),
					...(change.picture === undefined ? {} : { picture: change.picture }),
				});
				if (!checked.ok) return refused("avatar", checked.error);
				const next = applyAvatarSet(me(), checked.value);
				if (next.avatar !== me().avatar || next.colour !== me().colour || next.picture !== me().picture) {
					setMe(next);
					audit.push(ACCOUNT_AUDIT_NOTES.avatar);
				}
				return saved();
			}
			if (change.phone === null) {
				if (phone !== null) {
					phone = null;
					audit.push(ACCOUNT_AUDIT_NOTES.phoneRemoved);
				}
				return saved();
			}
			const checked = accountPhoneCheck(change.phone);
			if (!checked.ok) return refused("phone", checked.error);
			if (checked.value !== phone) {
				phone = checked.value;
				audit.push(ACCOUNT_AUDIT_NOTES.phone);
			}
			return saved();
		},

		addAccountCard: (last4, requestId) => {
			const blocked = fail();
			if (blocked !== undefined) return blocked;
			const before = made.get(requestId);
			if (before !== undefined) {
				if (before !== last4.trim()) {
					return Promise.reject(
						new DataSourceError("That request id was already used for something else. Make a new request.", {
							status: 409,
							code: "conflict",
						}),
					);
				}
				return saved();
			}
			const checked = accountCardCheck(
				last4,
				cards.filter((c) => !c.archived).map((c) => c.last4),
				mine().length,
			);
			if (!checked.ok) return refused("card", checked.error);
			counter += 1;
			const id = `card-new-${String(counter)}`;
			cards = [...cards, { id, last4: checked.value, owner: personId, archived: false }];
			made.set(requestId, checked.value);
			audit.push(ACCOUNT_AUDIT_NOTES.cardAdded);
			return saved();
		},

		removeAccountCard: (id) => {
			const blocked = fail();
			if (blocked !== undefined) return blocked;
			// Not hers, not there, already removed and ended (the page doesn't list it) are all just "gone", as the Worker says.
			const row = mine().find((c) => c.id === id);
			if (row === undefined) {
				return Promise.resolve({ kind: "gone", message: ACCOUNT_CARD_GONE_WORDS, profile: profile() });
			}
			cards = cards.map((c) => (c.id === id ? { ...c, archived: true } : c));
			audit.push(ACCOUNT_AUDIT_NOTES.cardRemoved);
			return saved();
		},

		accountPeople: () => people,
		storedPhone: () => phone,
		accountAudit: () => audit,
		accountCards: () => cards,
	};
}
