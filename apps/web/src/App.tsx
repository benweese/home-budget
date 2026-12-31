import { signal } from "@preact/signals";
import { Fragment } from "preact";
import { useEffect, useState } from "preact/hooks";
import { APP_NAME } from "./app-name.ts";
import { Banner } from "./components/Banner.tsx";
import { AppLink } from "./components/AppLink.tsx";
import { SiteChrome } from "./components/SiteChrome.tsx";
import { PhoneTabBar } from "./components/TabBar.tsx";
import { demoEpoch } from "./demo-switch.ts";
import { sessionStamp } from "./session-refresh.ts";
import { AvatarLooksContext, type AvatarLooks } from "./avatar-looks.ts";
import type { AvatarPerson } from "./avatar-model.ts";
import type { Role } from "./data/data-source.ts";
import { personOfSession, readSession } from "./data/signed-in.ts";
import { MOCK_MODE, getDataSource } from "./data/index.ts";
import { checkHealth, statusLine, type ApiStatus } from "./health.ts";
import { accountFoot, matchRoute, navLinks, routeParam } from "./route-match.ts";
import { navCounts, shownCounts } from "./nav-counts.ts";
import { DockContext } from "./pages/bob/dock-context.ts";
import { clearOpenFlags, readOpenFlags } from "./pages/flags/flags-count.ts";
import { clearDueReminders, readDueReminders } from "./pages/reminders/reminders-count.ts";
import { currentPath } from "./router.ts";
import { routes } from "./routes.tsx";

const apiStatus = signal<ApiStatus>("checking");

/** Until the session is read nobody has a colour or a picture to draw (and the same object each time, so nothing re-renders for it). */
const NO_LOOKS: AvatarLooks = {};

/** How long to wait before asking again after the session couldn't be read. */
const SESSION_RETRY_MS = 2000;

/**
 * Who is using the app (their name and role, for the header and the menu). A read that fails is tried once more
 * after a couple of seconds, and again whenever the person goes to another page, until it works; until then the role is
 * unknown and the menu offers nothing admin-only. `failed` is true while the last try failed.
 * Everything read is stamped with the demo's person-switch count (`epoch`): after a switch the old person and role are
 * not used (not even for a moment, or if the new read fails) and the retry starts fresh.
 * `changed` counts saves that change what the session says (the Account page's name and picture): the session is read again
 * and swapped in when it arrives, so the header never blinks and a failed read keeps what was shown.
 */
function useSession(
	path: string,
	epoch: number,
	changed: number,
): {
	person: AvatarPerson | undefined;
	role: Role | undefined;
	looks: AvatarLooks;
	failed: boolean;
} {
	const [session, setSession] = useState<
		{ epoch: number; person: AvatarPerson | undefined; role: Role; looks: AvatarLooks } | undefined
	>(undefined);
	const [failedAt, setFailedAt] = useState<number | undefined>(undefined);
	const [retried, setRetried] = useState<number | undefined>(undefined);
	const current = session?.epoch === epoch ? session : undefined;
	const known = current !== undefined;
	const retriedNow = retried === epoch;
	useEffect(() => {
		if (known) return undefined;
		let live = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		void readSession().then((read) => {
			if (!live) return;
			if (read === undefined) {
				setFailedAt(epoch);
				if (!retriedNow)
					timer = setTimeout(() => {
						setRetried(epoch);
					}, SESSION_RETRY_MS);
				return;
			}
			setFailedAt(undefined);
			setSession({ epoch, person: personOfSession(read), role: read.role, looks: read.looks });
		});
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [path, retriedNow, known, epoch]);
	useEffect(() => {
		if (changed === 0) return undefined;
		let live = true;
		void readSession().then((read) => {
			if (!live || read === undefined) return;
			setSession({ epoch, person: personOfSession(read), role: read.role, looks: read.looks });
		});
		return () => {
			live = false;
		};
	}, [changed, epoch]);
	return {
		person: current?.person,
		role: current?.role,
		looks: current?.looks ?? NO_LOOKS,
		failed: failedAt === epoch,
	};
}

/** The app shell: skip link, header, the page for the current path, and the footer. */
export function App() {
	const route = matchRoute(routes, currentPath.value);
	const title = route === undefined ? "Page not found" : route.title;

	const epoch = demoEpoch.value;
	const { person, role, looks, failed } = useSession(currentPath.value, epoch, sessionStamp.value);

	useEffect(() => {
		void checkHealth().then((s) => (apiStatus.value = s));
	}, []);

	// The count of open flags on the Dashboard link: one read once the person is known (a page that reads the flags first has already
	// said it), never again on a page change; the flags' own pages and their presses keep it right. Another person starts over.
	const signedIn = role !== undefined;
	useEffect(() => {
		if (!signedIn) {
			clearOpenFlags();
			clearDueReminders();
			return;
		}
		void readOpenFlags(getDataSource);
		void readDueReminders(getDataSource);
	}, [signedIn, epoch]);

	useEffect(() => {
		// The gallery sets its own title (and noindex); every other page is "<page> – <app>".
		if (route?.path !== "/gallery") document.title = title === APP_NAME ? APP_NAME : `${title} – ${APP_NAME}`;
	}, [route, title]);

	return (
		<>
			<a class="skip-link" href="#main">
				Skip to main content
			</a>
			<AvatarLooksContext.Provider value={looks}>
				<div class="shell">
					<div class="shell-body">
						<SiteChrome
							links={navLinks(routes, currentPath.value, role, shownCounts(navCounts.value))}
							known={role !== undefined}
							person={person}
							failed={failed}
							demo={MOCK_MODE}
							foot={accountFoot(routes, currentPath.value)}
						/>
						<div class="shell-page">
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
									<Fragment key={epoch}>
										<DockContext.Provider value={route.askBobDock === true}>
											{route.render(routeParam(route, currentPath.value))}
										</DockContext.Provider>
									</Fragment>
								)}
							</main>
							<footer class="site-footer">
								<p>
									<a href="https://github.com/benweese/home-budget">Source code</a>
								</p>
								<p data-api-status={apiStatus.value}>{statusLine(apiStatus.value, MOCK_MODE)}</p>
							</footer>
						</div>
					</div>
				</div>
			</AvatarLooksContext.Provider>
			{/* Last in the page, as it is drawn at the bottom of the screen: the focus order is the DOM order. Outside `.shell`,
			    whose container query contains layout, which would make a fixed box fixed to the shell and not the screen. */}
			<PhoneTabBar routes={routes} path={currentPath.value} role={role} />
		</>
	);
}
