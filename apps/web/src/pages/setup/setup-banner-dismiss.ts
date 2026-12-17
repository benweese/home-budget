/**
 * "Not now" on the Finish setting up notice lasts for the tab (`sessionStorage`), not for good: a household that really has no
 * paycheck to enter can put it away for the visit, and it comes back next time, because the spend check is only as good as the
 * paydays and weekly amounts behind it. Nothing is written to the server.
 */

const STORAGE_KEY = "setup-banner-dismissed";

/** Where the tab keeps the choice (a fake in tests). */
export interface DismissStore {
	read(): string | null;
	write(value: string): void;
}

/** The tab's own storage; with none (a private window) the notice just comes back on the next page. */
export const tabDismissStore = (): DismissStore => ({
	read: () => {
		try {
			return sessionStorage.getItem(STORAGE_KEY);
		} catch {
			return null;
		}
	},
	write: (value) => {
		try {
			sessionStorage.setItem(STORAGE_KEY, value);
		} catch {
			// No storage: it comes back on the next page.
		}
	},
});

export const bannerDismissed = (store: DismissStore): boolean => store.read() === "1";

export const dismissBanner = (store: DismissStore): void => {
	store.write("1");
};
