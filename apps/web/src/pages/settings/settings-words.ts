/**
 * Every word the Settings page says besides the Worker's refusals (`SIMPLEFIN_REFUSAL_WORDS`, shared with the Worker). Plain
 * sentences, no sentence over 25 words, no money, nothing that holds a token or a connection: the page never has one.
 */

export const SETTINGS_WORDS = {
	title: "Settings",
	heading: "SimpleFIN bank connection",
	intro:
		"SimpleFIN is how the app reads the bank. Paste a setup token from SimpleFIN Bridge and the app keeps the connection it gets, encrypted. It is never shown again.",
	statusLabel: "Status",
	connected: "Connected",
	notConnected: "Not connected",
	connectedHelp: "The app can read the saved connection. It stays encrypted and is never shown here.",
	tokenLabel: "SimpleFIN setup token",
	tokenHint: "Make one in SimpleFIN Bridge, then paste the whole thing here. A token works once.",
	connect: "Connect",
	connecting: "Connecting…",
	connectingLabel: "Connecting to SimpleFIN",
	disconnect: "Disconnect",
	disconnectQuestion:
		"Disconnect from SimpleFIN? The saved connection is erased. To connect again you need a new setup token.",
	yesDisconnect: "Yes, disconnect",
	noKeep: "No, keep it",
	disconnecting: "Disconnecting…",
	keyMissingTitle: "The encryption key isn't set up",
	keyMissingBody:
		"The app keeps the connection encrypted with a key called SETTINGS_KEY, and it isn't there yet. Until it is, this page can't save a connection. The deploy guide says how to add it.",
	keyInvalidTitle: "The encryption key can't be used",
	keyInvalidBody:
		"SETTINGS_KEY must be 32 random bytes written in base64. The one the app has isn't. The deploy guide says how to make a new one.",
	keyUnavailable: "The encryption key isn't usable yet. See the notice above.",
	unreadableTitle: "The saved connection can't be read",
	unreadableBody:
		"It was saved with a different key, or the key is missing. Connect again with a new setup token to replace it, or disconnect.",
	connectedNoticeTitle: "Connected to SimpleFIN",
	connectedNoticeBody: "The connection is saved, encrypted. The setup token is not kept.",
	disconnectedNoticeTitle: "Disconnected",
	disconnectedNoticeBody: "The saved connection was erased.",
	refusedTitle: "Couldn't connect",
	problemTitle: "Nothing changed",
	loadErrorTitle: "Couldn't load the page",
	forAdminTitle: "This page is for the admin",
	forAdminBody: "It isn't available to you. You can check a purchase on the Can I spend this? page.",
} as const;
