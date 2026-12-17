/**
 * Every word the Account page's own-details sections say besides core's checks (the per-field mistakes come from core's
 * `account-form.ts`, because the Worker says the same). Plain sentences, no sentence over 25 words, no digit runs, no links, no
 * names but the ones passed in: never inline words in a component. A word that takes a number or a name is a function of it.
 */

export const ACCOUNT_WORDS = {
	loadErrorTitle: "Couldn't load your details",
	unreadable: "Can't load your details right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",
	tryAgain: "Try again",

	// Your name
	nameHeading: "Your name",
	nameIntro: "This is how the app writes your name. Your tag in notes stays the same.",
	nameLabel: "Name",
	nameHint: "Up to 40 characters. Nobody else in the household can have the same name.",
	nameSave: "Save name",
	nameSaving: "Saving…",
	nameSaved: (name: string): string => `Saved. You are now ${name}.`,

	// Your avatar: a colour and an icon, or your own picture
	pictureHeading: "Your avatar",
	pictureIntro:
		"Pick a colour and an icon, or upload your own picture. The icon or your initials always show on the colour. Everyone in the household can see it.",
	pictureLegend: "Icon",
	colourLegend: "Colour",
	previewLabel: "How it looks",
	previewNote: (name: string): string => `This is ${name}'s avatar.`,
	uploadLabel: "Or upload your own picture",
	uploadHint:
		"A JPEG, PNG or WebP under 10 MB. The app crops it to a square and shrinks it to 96 pixels. Where and when it was taken is left out.",
	uploadReading: "Getting your picture ready…",
	uploadReady: "Your picture is ready. It is used when you save.",
	uploadReplaces: "Your picture shows instead of the colour and icon. Remove it to go back to them.",
	removePicture: "Remove picture",
	removePending: "Your picture will be removed when you save.",
	cancel: "Cancel",
	pictureSave: "Save avatar",
	pictureSaved: "Saved. Your avatar is updated.",
	pictureSavedPicture: "Saved. Your picture is your avatar.",
	pictureSavedRemoved: "Saved. Your picture is gone, and your colour and icon show again.",

	// Your phone
	phoneHeading: "Your phone",
	phoneIntro: "Your own number, so the household can reach you. Only the last four digits are ever shown.",
	phoneEnds: (end: string): string => `Ends in ${end}`,
	phoneNone: "No phone number saved.",
	phoneLabel: "New phone number",
	phoneHint: "Digits only, 10 to 15. Spaces and dashes are fine. A new number replaces the old one.",
	phoneSave: "Save phone",
	phoneSaved: (end: string): string => `Saved. Your phone number now ends in ${end}.`,
	phoneRemove: "Remove my phone",
	phoneRemoveQuestion: "Remove your phone number? The app will forget it.",
	phoneRemoveGroup: "Remove your phone number?",
	phoneRemoved: "Removed. No phone number is saved.",

	// Your cards
	cardsHeading: "Your cards",
	cardsIntro: "The last four digits of cards that are yours, so bank lines on them count as yours.",
	cardsNone: "No cards yet.",
	cardEnding: (last4: string): string => `Card ending ${last4}`,
	cardLabel: "Last four digits of a card",
	cardHint: "Four digits, nothing else. The app never asks for the whole number.",
	cardAdd: "Add card",
	cardAdded: (last4: string): string => `Added the card ending ${last4}.`,
	cardRemove: "Remove",
	cardRemoveLabel: (last4: string): string => `Remove card ending ${last4}`,
	cardRemoveQuestion: (last4: string): string =>
		`Remove the card ending ${last4}? Bank lines on it stop counting as yours. The row is kept, not deleted.`,
	cardRemoveGroup: (last4: string): string => `Remove card ending ${last4}?`,
	cardRemoved: (last4: string): string => `Removed the card ending ${last4}.`,

	// Shared
	waitForSave: "Another save is on its way. Wait a moment.",
	yesRemove: "Yes, remove it",
	noKeep: "No, keep it",
	removing: "Removing…",
	saving: "Saving…",
	adding: "Adding…",
	refusedTitle: "Nothing was saved",
	refusedBody: "Fix the field marked below, then try again.",
	problemTitle: "Nothing changed",
	goneTitle: "Already gone",
} as const;
