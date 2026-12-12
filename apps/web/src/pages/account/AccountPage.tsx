import { accountPage } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import { AvatarName } from "../../components/Avatar.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import type { AvatarPerson } from "../../avatar-model.ts";
import type { Role } from "../../data/data-source.ts";
import type { AccountLink } from "../../route-match.ts";
import { AccountLists } from "./AccountLists.tsx";

/** Everything the account page shows, as facts: who, in what role, where Log out goes (none on the demo), and whether this is the demo. */
export interface AccountPageFacts {
	readonly person: AvatarPerson;
	readonly role: Role;
	readonly signOutUrl: string | undefined;
	readonly demo: boolean;
}

/**
 * The account page (ADR 0032), top to bottom: your name and role, the lists of pages it leads to (the admin's "Manage" editors,
 * "Settings and help"), your own details (the `children`), and last of all Switch person with Log out. The words come from
 * core's `accountPage`; this only lays them out. Log out is a real link (it leaves the app for Access's logout address), not a
 * button that scripts a move. The pure view, so `/gallery` and the tests show every state.
 */
export function AccountPage({
	facts,
	links = [],
	children,
}: {
	facts: AccountPageFacts;
	/** The pages this person's Account page lists (`accountLinks`): the admin's editors and Settings. Help is added by the list. */
	links?: readonly AccountLink[];
	/** The person's own details (name, picture, phone, cards), shown between who is signed in and Switch person. */
	children?: ComponentChildren;
}) {
	const view = accountPage({
		name: facts.person.name,
		role: facts.role,
		signOut: facts.signOutUrl !== undefined,
		demo: facts.demo,
	});
	const whoId = useId();
	const outId = useId();
	const whoLabelled = useLabelledBy(whoId);
	const outLabelled = useLabelledBy(outId);
	return (
		<div class="acct">
			<h1 class="page-title">{view.title}</h1>
			<section class="card acct-card" aria-labelledby={whoLabelled}>
				{/* Not drawn (the header already shows who is signed in), but still a heading, so heading navigation and the landmark list keep this card, and a page that shows it more than once (the gallery) names each copy. */}
				<h2 id={whoId} class="visually-hidden">
					Name and role
				</h2>
				<dl class="acct-rows">
					{view.rows.map((row) => (
						<div class="acct-row" key={row.label}>
							<dt>{row.label}</dt>
							<dd>{row.label === "Name" ? <AvatarName person={facts.person} /> : row.value}</dd>
						</div>
					))}
				</dl>
				<p class="acct-note">{view.roleNote}</p>
			</section>
			<AccountLists links={links} />
			{children}
			<section class="card acct-card" aria-labelledby={outLabelled}>
				<h2 id={outId}>Switch person</h2>
				<p class="acct-note">{view.switchHint}</p>
				{view.logOut.kind === "button" && facts.signOutUrl !== undefined && (
					<LinkButton href={facts.signOutUrl}>{view.logOut.label}</LinkButton>
				)}
			</section>
		</div>
	);
}
