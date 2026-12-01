import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { APP_NAME } from "./app-name.ts";
import { Banner } from "./components/Banner.tsx";
import { AppLink } from "./components/AppLink.tsx";
import { DemoLoginBar } from "./components/DemoLogin.tsx";
import { SignedIn } from "./components/SignedIn.tsx";
import { SiteNav } from "./components/SiteNav.tsx";
import type { AvatarPerson } from "./avatar-model.ts";
import type { Role } from "./data/data-source.ts";
import { personOfSession, readSession } from "./data/signed-in.ts";
import { MOCK_MODE } from "./data/index.ts";
import { checkHealth, statusText, type ApiStatus } from "./health.ts";
import { matchRoute, navLinks } from "./route-match.ts";
import { currentPath } from "./router.ts";
import { routes } from "./routes.tsx";

const apiStatus = signal<ApiStatus>("checking");

/** The app shell: skip link, header, the page for the current path, and the footer. */
export function App() {
	const route = matchRoute(routes, currentPath.value);
	const title = route === undefined ? "Page not found" : route.title;

	const [person, setPerson] = useState<AvatarPerson | undefined>(undefined);
	const [role, setRole] = useState<Role | undefined>(undefined);
	useEffect(() => {
		let live = true;
		void readSession().then((session) => {
			if (!live || session === undefined) return;
			setPerson(personOfSession(session));
			setRole(session.role);
		});
		return () => {
			live = false;
		};
	}, []);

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
			<header class="site-header">
				<p class="app-name">{APP_NAME}</p>
				<SiteNav links={navLinks(routes, currentPath.value, role)} />
				{person !== undefined && (
					<div class="site-person">
						<SignedIn person={person} />
					</div>
				)}
				{MOCK_MODE && <DemoLoginBar />}
			</header>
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
					route.render()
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
