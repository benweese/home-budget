import { useId } from "preact/hooks";
import { PageRow } from "../../components/PageRow.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { AccountLink } from "../../route-match.ts";
import { accountLists, type AccountListModel } from "./account-links.ts";

/**
 * The Account page's lists of pages (ADR 0032): each list is a section with a visible heading ("Manage", "Settings and help")
 * and one `PageRow` per page. No script: native links, in reading order.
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
					<PageRow key={row.path} path={row.path} label={row.label} about={row.about} />
				))}
			</ul>
		</section>
	);
}
