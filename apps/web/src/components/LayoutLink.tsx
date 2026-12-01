import { AppLink } from "./AppLink.tsx";

/**
 * The link from one layout to the other: Partner's page ("Open the dashboard", the admin only) and the dashboard
 * ("Open Can I spend this?"). A real link that keeps the query and doesn't reload.
 */
export function LayoutLink({ href, children }: { href: string; children: string }) {
	return (
		<p class="layout-link">
			<AppLink href={href} class="hb-footer-link">
				{children}
			</AppLink>
		</p>
	);
}
