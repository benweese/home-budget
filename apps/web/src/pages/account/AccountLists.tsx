import { useId } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { AccountLink } from "../../route-match.ts";
import { accountLists, type AccountListModel } from "./account-links.ts";

/**
 * The Account page's lists of pages (ADR 0032): each list is a section with a visible heading ("Manage", "Settings and help")
 * and one row per page, drawn like the section index: the page's name as a real link, and one plain line under it saying
 * what it is for. The whole row is the press target (the link's box is stretched over it, so the target is large and the
 * link's accessible name stays just the page's name; the line is its description). No script: native links, in reading order.
 */
export function AccountLists({
	links,
	extra,
}: {
	/** The rows offered to this person (`accountLinks`); the Account page's own extra rows are added here. */
	links: readonly AccountLink[];
	extra?: readonly AccountLink[];
}) {
	const lists = accountLists(links, extra);
	return (
		<>
			{lists.map((list) => (
				<AccountList key={list.title} list={list} />
			))}
		</>
	);
}

function AccountList({ list }: { list: AccountListModel }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="acct-links" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{list.title}</h2>
			<ul class="acct-link-list">
				{list.rows.map((row) => (
					<AccountRow key={row.path} row={row} />
				))}
			</ul>
		</section>
	);
}

function AccountRow({ row }: { row: AccountLink }) {
	const aboutId = useId();
	return (
		<li class="acct-link-row">
			<AppLink href={row.path} class="acct-link" describedBy={aboutId}>
				{row.label}
			</AppLink>
			<p id={aboutId} class="acct-link-about">
				{row.about}
			</p>
		</li>
	);
}
