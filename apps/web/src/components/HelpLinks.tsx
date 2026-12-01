import { AppLink } from "./AppLink.tsx";

/**
 * The footer links to Help and Emergency, at the end of Partner's page and the admin's dashboard. They are always on
 * the page, even when the page itself couldn't load (that is when someone needs them most).
 */
export function HelpLinks() {
	return (
		<nav class="help-links" aria-label="Help and emergency">
			<ul>
				<li>
					<AppLink href="/help" class="hb-footer-link">
						Help
					</AppLink>
				</li>
				<li>
					<AppLink href="/emergency" class="hb-footer-link">
						Emergency
					</AppLink>
				</li>
			</ul>
		</nav>
	);
}
