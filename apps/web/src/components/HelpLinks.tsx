import { linkWords } from "../pages/help/help-words.ts";
import { AppLink } from "./AppLink.tsx";

/**
 * The footer links to Help and Emergency, at the end of Partner's page and the admin's dashboard. They are always on
 * the page, even when the page itself couldn't load (that is when someone needs them most).
 */
export function HelpLinks() {
	const words = linkWords("member");
	return (
		<nav class="help-links" aria-label={words.footerLabel}>
			<ul role="list">
				<li>
					<AppLink href="/help" class="hb-footer-link">
						{words.help}
					</AppLink>
				</li>
				<li>
					<AppLink href="/emergency" class="hb-footer-link">
						{words.emergency}
					</AppLink>
				</li>
			</ul>
		</nav>
	);
}
