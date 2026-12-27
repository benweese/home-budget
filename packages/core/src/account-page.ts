/**
 * The account page: who is signed in (name and role), what that role can open, and how to log out or switch
 * person. Pure: the facts go in, plain words come out; the page decides nothing. Not a money rule, so no MR id.
 */

type PageRole = "admin" | "member";

/** What the app knows about the session, which decides the words and whether Log out shows. */
export interface AccountPageFacts {
	/** The signed-in person's written name. */
	readonly name: string;
	readonly role: PageRole;
	/** The data source has a sign-out address (the real app behind Cloudflare Access). */
	readonly signOut: boolean;
	/** The public demo (mock data, no login). */
	readonly demo: boolean;
}

/** One label and value on the account page. */
export interface AccountPageRow {
	readonly label: string;
	readonly value: string;
}

/** Everything the account page draws, already worded. */
export interface AccountPageView {
	readonly title: string;
	readonly rows: readonly AccountPageRow[];
	readonly roleNote: string;
	/** `button`: show a Log out control. `none`: show nothing, the hint says why. */
	readonly logOut: { readonly kind: "button"; readonly label: string } | { readonly kind: "none" };
	readonly switchHint: string;
}

const ROLE_WORDS: Readonly<Record<PageRole, { readonly label: string; readonly note: string }>> = {
	admin: { label: "Admin", note: "You can open every page, including Reconcile, Aliases and Settings." },
	member: { label: "Member", note: "You can't open the admin's pages: Reconcile, Aliases and Settings." },
};

const SWITCH_REAL =
	"To switch person, log out, then sign in with the other person's Google account. If Google signs you straight back in as the same person, choose “Use another account” on Google's page.";
const SWITCH_DEMO =
	"This is the demo, so there is no login. Use the “Logged in as” button at the top to switch person.";
const SWITCH_NONE = "Logging out isn't available in this setup.";

/** Words the account page. Log out is offered only where there is a real sign-in to end, so never in the public demo. */
export function accountPage(facts: AccountPageFacts): AccountPageView {
	const words = ROLE_WORDS[facts.role];
	const canLogOut = facts.signOut && !facts.demo;
	let switchHint = SWITCH_NONE;
	if (facts.demo) switchHint = SWITCH_DEMO;
	else if (canLogOut) switchHint = SWITCH_REAL;
	return {
		title: "Your account",
		rows: [
			{ label: "Name", value: facts.name },
			{ label: "Role", value: words.label },
		],
		roleNote: words.note,
		logOut: canLogOut ? { kind: "button", label: "Log out" } : { kind: "none" },
		switchHint,
	};
}
