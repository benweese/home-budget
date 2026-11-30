/**
 * Local development only: signs in to a local Worker (`AUTH_MODE=stub`) without Cloudflare Access, and sets the
 * server's clock. It is reached through ONE dynamic import in `index.ts`, behind `import.meta.env.VITE_LOCAL_LOGIN`,
 * which only `vite build --mode localdev` (`npm run app:build:local`) turns on: in any other build the condition is
 * false at build time, nothing here is bundled and `test/bundle.test.ts` proves it (no login names, no token code).
 *
 * The address chooses the person: `?login=gomez` (Admin) or `?login=morticia` (Member); a whole token can be passed as
 * `?token=<token>` (what `npm run dev:token` prints). The choice is kept for the tab in `sessionStorage`, so a reload
 * on another page stays signed in. `?now=<ISO instant with zone>` pretends it is another moment (`X-Now`).
 * The stub token is unsigned and public by design (the Worker only decodes it, and only with `AUTH_MODE=stub`).
 */

import type { ApiSourceOptions } from "./api-data-source.ts";
import { DEFAULT_LOGIN, LOCAL_LOGINS, stubToken } from "./stub-token.ts";

const STORAGE_KEY = "local-login";

/** What the tab chose before: a login name or a whole token, as text. */
export interface ChoiceStore {
	read(): string | null;
	write(value: string): void;
}

const sessionChoice = (): ChoiceStore => ({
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
			// No storage (a private window): the address still works, the choice just isn't kept.
		}
	},
});

/** The token, and the pretend "now", for a page address. */
export function localSignIn(search: string, store: ChoiceStore = sessionChoice()): ApiSourceOptions {
	const params = new URLSearchParams(search);
	const login = params.get("login");
	const token = params.get("token");
	const kept = store.read();
	const subject =
		Object.entries(LOCAL_LOGINS).find(([name]) => name === (login ?? kept ?? DEFAULT_LOGIN))?.[1] ??
		undefined;
	const chosen =
		token !== null && token !== "" ? token : subject === undefined ? undefined : stubToken(subject);
	if (token !== null && token !== "") store.write(token);
	else if (login !== null && subject !== undefined) store.write(login);
	const raw = params.get("now");
	const now = raw === null || raw === "" ? undefined : new Date(raw);
	return {
		...(chosen === undefined ? {} : { token: chosen }),
		...(now === undefined || Number.isNaN(now.getTime()) ? {} : { now }),
	};
}
