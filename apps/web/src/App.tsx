import { signal } from "@preact/signals";
import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { APP_NAME } from "./app-name.ts";
import { Banner } from "./components/Banner.tsx";
import { AppLink } from "./components/AppLink.tsx";
import { SiteHeader } from "./components/SiteHeader.tsx";
import { demoEpoch } from "./demo-switch.ts";
import type { AvatarPerson } from "./avatar-model.ts";
import type { Role } from "./data/data-source.ts";
import { personOfSession, readSession } from "./data/signed-in.ts";
import { MOCK_MODE } from "./data/index.ts";
import { checkHealth, statusText, type ApiStatus } from "./health.ts";
import { matchRoute, navLinks } from "./route-match.ts";
import { currentPath } from "./router.ts";
import { routes } from "./routes.tsx";

const apiStatus = signal<ApiStatus>("checking");

/** How long to wait before asking again after the session couldn't be read. */
const SESSION_RETRY_MS = 2000;

/**
 * Who is using the app (their name and role, for the header and the menu). A read that fails is tried once more
 * after a couple of seconds, and again whenever the person goes to another page, until it works; until then the role is
 * unknown and the menu offers nothing admin-only. `failed` is true while the last try failed.
 */
function useSession(
	path: string,
	epoch: number,
): {
	person: AvatarPerson | undefined;
	role: Role | undefined;
	failed: boolean;
} {
	const [person, setPerson] = useState<AvatarPerson | undefined>(undefined);
	const [role, setRole] = useState<Role | undefined>(undefined);
	const [failed, setFailed] = useState(false);
	const [retry, setRetry] = useState(0);
	// The demo's person switch (`epoch`) asks again even though a role is known.
	const readFor = useRef(epoch);
	useEffect(() => {
		if (role !== undefined && readFor.current === epoch) return undefined;
		readFor.current = epoch;
		let live = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		void readSession().then((session) => {
			if (!live) return;
			if (session === undefined) {
				setFailed(true);
				if (retry === 0)
					timer = setTimeout(() => {
						setRetry(1);
					}, SESSION_RETRY_MS);
				return;
			}
			setFailed(false);
			setPerson(personOfSession(session));
			setRole(session.role);
		});
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [path, retry, role, epoch]);
	return { person, role, failed };
}

/** The app shell: skip link, header, the page for the current path, and the footer. */
export function App() {
	const route = matchRoute(routes, currentPath.value);
	const title = route === undefined ? "Page not found" : route.title;

	const epoch = demoEpoch.value;
	const { person, role, failed } = useSession(currentPath.value, epoch);

	useEffect(() => {
		void checkHealth().then((s) => (apiStatus.value = s));
	}, []);

	useEffect(() => {
		// The gallery sets its own title (and noindex); every other page is "<page> – <app>".
		if (route?.path !== "/gallery") document.title = title === APP_NAME ? APP_NAME : `${title} – ${APP_NAME}`;
	}, [route, title]);

	return (
		<>
			<a class="skip-link" href="#main">
				Skip to main content
			</a>
			<SiteHeader
				links={navLinks(routes, currentPath.value, role)}
				person={person}
				failed={failed}
				demo={MOCK_MODE}
			/>
			<main id="main" tabIndex={-1} class="layout">
				{route === undefined ? (
					<div class="route-note">
						<h1 class="page-title">Page not found</h1>
						<Banner tone="info" title="There's nothing at this address.">
							<p>Check the link, or start again from the home page.</p>
						</Banner>
						<AppLink href="/" class="hb-footer-link">
							Go to the home page
						</AppLink>
					</div>
				) : (
					// The demo's person switch starts the page over (a new household, as a reload would).
					<Fragment key={epoch}>{route.render()}</Fragment>
				)}
			</main>
			<footer class="site-footer">
				<p>
					<a href="https://github.com/benweese/home-budget">Source code</a>
				</p>
				<p data-api-status={apiStatus.value}>{statusText[apiStatus.value]}</p>
			</footer>
		</>
	);
}
