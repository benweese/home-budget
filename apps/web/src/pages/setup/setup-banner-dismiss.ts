/**
 * "Not now" on the Finish setting up notice is remembered on this device (`localStorage`), against what it said was missing: a
 * household that really has no paycheck or envelope to enter is not nagged on every visit, and the notice comes back only when
 * something different is missing. Nothing is written to the server.
 */

const STORAGE_KEY = "setup-banner-dismissed";

/** Where the tab keeps the choice (a fake in tests). */
export interface DismissStore {
	read(): string | null;
	write(value: string): void;
}

/** This device's storage; with none (a private window) the notice just comes back on the next page. */
export const deviceDismissStore = (): DismissStore => ({
	read: () => {
		try {
			return localStorage.getItem(STORAGE_KEY);
		} catch {
			return null;
		}
	},
	write: (value) => {
		try {
			localStorage.setItem(STORAGE_KEY, value);
		} catch {
			// No storage: it comes back on the next page.
		}
	},
});

/** Put away for exactly this list of missing things (`body` is the notice's line). */
export const bannerDismissed = (store: DismissStore, body: string): boolean => store.read() === body;

/** Hides the Finish setting up notice on this device until what it lists changes. */
export const dismissBanner = (store: DismissStore, body: string): void => {
	store.write(body);
};
