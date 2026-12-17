/**
 * The Account page's own-details states for `/gallery`: each is the pure `AccountDetailsView` on made-up data (a person called
 * Sample, with a made-up last four for the phone and the cards), with what is typed, said and asked set by hand. Kept out of
 * `Gallery.tsx` so that file stays a list. The picture choices are the real built-in badges beside their written names.
 */

import { CARD_WORDS, NAME_WORDS, PHONE_WORDS, PICTURE_WORDS, type AccountProfile } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { AvatarPerson } from "./avatar-model.ts";
import { GALLERY_PICTURE } from "./gallery-picture.ts";
import { AccountDetailsView, type AccountUi } from "./pages/account/AccountDetails.tsx";
import { ACCOUNT_WORDS as W } from "./pages/account/account-words.ts";

const PERSON: AvatarPerson = { id: "sample-1", name: "Sample One", avatar: "badge-3" };

const BARE: AccountProfile = {
	name: "Sample One",
	avatar: "badge-3",
	colour: null,
	picture: null,
	phoneEnd: null,
	cards: [],
};
const FULL: AccountProfile = {
	name: "Sample One",
	avatar: "badge-3",
	colour: null,
	picture: null,
	phoneEnd: "0042",
	cards: [
		{ id: "c-1", last4: "0007" },
		{ id: "c-2", last4: "0123" },
	],
};

const PICTURED: AccountProfile = { ...FULL, picture: GALLERY_PICTURE, colour: "teal", avatar: "bobcat" };

const UI: AccountUi = {
	form: {
		name: "Sample One",
		avatar: "badge-3",
		colour: "pink",
		picture: { kind: "keep" },
		phone: "",
		card: "",
	},
	dirtyAvatar: false,
	onPickPicture: () => {},
	onRemovePicture: () => {},
	onCancelAvatar: () => {},
	errors: {},
	busy: undefined,
	confirming: undefined,
	removingCard: undefined,
	notices: {},
	onField: () => {},
	onSaveName: () => {},
	onSaveAvatar: () => {},
	onSavePhone: () => {},
	onAskRemovePhone: () => {},
	onCancelRemovePhone: () => {},
	onRemovePhone: () => {},
	onAddCard: () => {},
	onAskRemoveCard: () => {},
	onCancelRemoveCard: () => {},
	onRemoveCard: () => {},
};
const FOCUS = { id: "status:name", seq: 0 } as const;

function view(
	profile: AccountProfile,
	ui: Partial<AccountUi> = {},
	person: AvatarPerson = PERSON,
): ComponentChildren {
	return (
		<AccountDetailsView
			state="ready"
			message=""
			profile={profile}
			person={person}
			ui={{ ...UI, ...ui }}
			focus={FOCUS}
			onRetry={() => {}}
		/>
	);
}

const saved = (title: string) => ({ kind: "saved", title, lines: [] }) as const;

/** Every state, in the order the gallery shows them: a caption and the sections in that state. */
export const accountStates = (): readonly (readonly [string, ComponentChildren])[] => [
	["Nothing saved yet: no phone, no cards", view(BARE)],
	["A phone and two cards saved", view(FULL)],
	[
		"A long name",
		view(
			{ ...FULL, name: "Maximilian Alexander Bartholomew Montgomery-Featherstonehaugh" },
			{
				form: { ...UI.form, name: "Maximilian Alexander Bartholomew Montgomery-Featherstonehaugh" },
			},
		),
	],
	["Initials picked, not saved yet", view(FULL, { form: { ...UI.form, avatar: "initials" } })],
	[
		"The name, a blank one",
		view(FULL, { form: { ...UI.form, name: "" }, errors: { name: NAME_WORDS.blank } }),
	],
	["The name, one another person has", view(FULL, { errors: { name: NAME_WORDS.taken } })],
	[
		"The name, saving",
		view(FULL, { busy: "name", notices: { name: { kind: "working", title: W.nameSaving, lines: [] } } }),
	],
	["The name, saved", view(FULL, { notices: { name: saved(W.nameSaved("Sample One")) } })],
	[
		"The avatar, a colour and an icon picked, not saved yet",
		view(FULL, { form: { ...UI.form, avatar: "bobcat", colour: "teal" }, dirtyAvatar: true }),
	],
	[
		"The avatar, saving",
		view(FULL, {
			busy: "avatar",
			form: { ...UI.form, avatar: "bobcat", colour: "teal" },
			dirtyAvatar: true,
			notices: { avatar: { kind: "working", title: W.saving, lines: [] } },
		}),
	],
	["The avatar, saved", view(FULL, { notices: { avatar: saved(W.pictureSaved) } })],
	[
		"The avatar, a picture saved (Remove picture offered)",
		view(PICTURED, { notices: { avatar: saved(W.pictureSavedPicture) } }),
	],
	[
		"The avatar, a new picture picked, not saved yet",
		view(FULL, {
			form: { ...UI.form, picture: { kind: "new", url: GALLERY_PICTURE } },
			dirtyAvatar: true,
			notices: { avatar: saved(W.uploadReady) },
		}),
	],
	[
		"The avatar, getting a picture ready",
		view(FULL, {
			form: { ...UI.form, picture: { kind: "reading" } },
			dirtyAvatar: true,
			notices: { avatar: { kind: "working", title: W.uploadReading, lines: [] } },
		}),
	],
	[
		"The avatar, Remove picture pressed, not saved yet",
		view(PICTURED, {
			form: { ...UI.form, picture: { kind: "remove" } },
			dirtyAvatar: true,
			notices: { avatar: saved(W.removePending) },
		}),
	],
	["The avatar, a file that is the wrong type", view(FULL, { errors: { avatar: PICTURE_WORDS.wrongType } })],
	["The avatar, a file that is too big", view(FULL, { errors: { avatar: PICTURE_WORDS.tooBigFile } })],
	["The avatar, a picture that can't be read", view(FULL, { errors: { avatar: PICTURE_WORDS.unreadable } })],
	[
		"The phone, a number that isn't one",
		view(FULL, { form: { ...UI.form, phone: "12" }, errors: { phone: PHONE_WORDS.shape } }),
	],
	["The phone, saved", view(FULL, { notices: { phone: saved(W.phoneSaved("0042")) } })],
	["The phone, Remove my phone asking first", view(FULL, { confirming: { kind: "phone" } })],
	["The phone, removed", view(BARE, { notices: { phone: saved(W.phoneRemoved) } })],
	[
		"A card, not four digits",
		view(FULL, { form: { ...UI.form, card: "12" }, errors: { card: CARD_WORDS.shape } }),
	],
	[
		"A card, already on an account",
		view(FULL, { form: { ...UI.form, card: "0999" }, errors: { card: CARD_WORDS.taken } }),
	],
	[
		"A card, the most there can be",
		view(FULL, { form: { ...UI.form, card: "0555" }, errors: { card: CARD_WORDS.tooMany } }),
	],
	["A card, added", view(FULL, { notices: { card: saved(W.cardAdded("0123")) } })],
	["A card, Remove asking first", view(FULL, { confirming: { kind: "card", id: "c-2" } })],
	[
		"A card, removed",
		view({ ...FULL, cards: FULL.cards.slice(0, 1) }, { notices: { card: saved(W.cardRemoved("0123")) } }),
	],
	[
		"A card that was already gone",
		view(FULL, {
			notices: {
				card: {
					kind: "gone",
					title: W.goneTitle,
					lines: ["That card is already gone. Your cards have been read again."],
				},
			},
		}),
	],
	[
		"A call that failed",
		view(FULL, { notices: { name: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] } } }),
	],
	[
		"Loading",
		<AccountDetailsView
			state="loading"
			message=""
			profile={undefined}
			person={PERSON}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
	[
		"An error",
		<AccountDetailsView
			state="error"
			message={W.unreadable}
			profile={undefined}
			person={PERSON}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
];
