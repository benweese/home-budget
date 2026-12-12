import { PATHS } from "../../paths.ts";
import { ACCOUNT_SECTIONS, type AccountLink, type AccountSection } from "../../route-match.ts";

/**
 * Rows of the Account page's lists that are not a registry entry with `home: "account"`: a page every person reaches from
 * elsewhere too (Help), or a row that opens no page of its own. Each is the same shape as a registry row. To add a row to the
 * Account page, add ONE entry here (or, for an admin page, give its route `home: "account"`, `nav` and `about`); the list
 * code draws it, in its section, after the registry's rows.
 */
export const ACCOUNT_EXTRA_LINKS: readonly AccountLink[] = [
	{
		path: PATHS.help,
		label: "Help and emergency",
		about: "How the app works in plain words, and what to do when something looks wrong.",
		section: "Settings and help",
	},
];

/** One drawn list: its heading and its rows. */
export interface AccountListModel {
	readonly title: AccountSection;
	readonly rows: readonly AccountLink[];
}

/**
 * The lists the Account page draws: the registry's rows (already filtered to this person's role) and the extra rows, filed
 * under their section in `ACCOUNT_SECTIONS`'s order, the registry's order kept inside each. A section with no row is not drawn
 * (a Member has no "Manage").
 */
export function accountLists(
	links: readonly AccountLink[],
	extra: readonly AccountLink[] = ACCOUNT_EXTRA_LINKS,
): AccountListModel[] {
	const all = [...links, ...extra];
	return ACCOUNT_SECTIONS.flatMap((title) => {
		const rows = all.filter((row) => row.section === title);
		return rows.length === 0 ? [] : [{ title, rows }];
	});
}
