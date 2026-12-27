import type { ComponentChildren } from "preact";
import { addressFor } from "../route-match.ts";
import { navigate } from "../router.ts";

/** What an in-app link takes; use it instead of a bare `<a>` for any address inside the app. */
export interface AppLinkProps {
	/** A path inside the app, like "/dashboard", or a path with its own query, like "/what-if?raise=5". */
	href: string;
	children: ComponentChildren;
	class?: string;
	/** Marks the link that points at the page being shown. */
	current?: boolean;
	/** Marks a link to the section the page being shown is in (`aria-current="true"`; the page's own link uses `current`). */
	currentSection?: boolean;
	/** Called after the page changed (a menu closes itself here). */
	onNavigated?: () => void;
	/** The id of text that describes the page (a link's one-line "what it is for"); read after the name. */
	describedBy?: string;
}

/**
 * A real `<a>` to another page of the app. A plain click changes the page without a reload (so the mock's in-memory
 * writes survive) and keeps the query string (the mock switches); the address still works when opened in a new tab,
 * with the keyboard's "open in new tab", or without scripts. Focus moves to the page's `main`, so the keyboard and a
 * screen reader start at the top of the new page, not on a link that is gone.
 */
export function AppLink({
	href,
	children,
	class: className,
	current = false,
	currentSection = false,
	onNavigated,
	describedBy,
}: AppLinkProps) {
	return (
		<a
			class={className}
			href={`${addressFor(href, location.search).path}${addressFor(href, location.search).search}`}
			aria-current={current ? "page" : currentSection ? "true" : undefined}
			aria-describedby={describedBy}
			onClick={(event) => {
				if (event.defaultPrevented || event.button !== 0) return;
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
				event.preventDefault();
				navigate(href);
				window.scrollTo(0, 0);
				document.getElementById("main")?.focus();
				onNavigated?.();
			}}
		>
			{children}
		</a>
	);
}
