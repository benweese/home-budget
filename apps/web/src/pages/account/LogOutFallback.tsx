import { useEffect, useState } from "preact/hooks";
import { LinkButton } from "../../components/LinkButton.tsx";
import { signOutFallback } from "../../data/index.ts";

/**
 * Log out for when the session can't be read (a login the app has no person for): the Account page's own Log out needs the
 * session, and the sidebar no longer has one, so the page that couldn't load still offers it. Nothing is drawn on the demo or
 * a local setup (no address), or while the address is on its way.
 */
export function LogOutFallback({ load = signOutFallback }: { load?: () => Promise<string | undefined> }) {
	const [href, setHref] = useState<string | undefined>(undefined);
	useEffect(() => {
		let live = true;
		void load().then(
			(url) => {
				if (live) setHref(url);
			},
			() => undefined,
		);
		return () => {
			live = false;
		};
	}, [load]);
	return href === undefined ? null : <LinkButton href={href}>Log out</LinkButton>;
}
