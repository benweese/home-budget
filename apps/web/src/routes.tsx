/**
 * Every page of the app, in one list. To add a page: write its component, add a route here. `/` sends each
 * person to their landing page by role (the dashboard agent adds the admin's own page and changes one line below).
 */

import { useEffect, useState } from "preact/hooks";
import { APP_NAME } from "./app-name.ts";
import { Banner } from "./components/Banner.tsx";
import { Button } from "./components/Button.tsx";
import { getDataSource } from "./data/index.ts";
import type { DataSource, Role } from "./data/data-source.ts";
import { Gallery } from "./Gallery.tsx";
import { SpendPage } from "./pages/spend/SpendPage.tsx";
import { navigate } from "./router.ts";
import type { Route } from "./route-match.ts";

/** Where `/` sends each role. The admin lands on Partner's page too until their own dashboard exists. */
export const landingByRole: Readonly<Record<Role, string>> = {
	member: "/spend",
	admin: "/spend",
};

/** `/`: reads who is using the app, then replaces itself with that person's page (Back doesn't return here). */
function Landing() {
	const [failed, setFailed] = useState(false);
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		setFailed(false);
		getDataSource()
			.then((source) => source.session())
			.then(
				(session) => {
					navigate(landingByRole[session.role], { replace: true });
				},
				() => {
					setFailed(true);
				},
			);
	}, [attempt]);
	return (
		<div class="route-note">
			<h1 class="page-title">{APP_NAME}</h1>
			{failed ? (
				<Banner tone="bad" title="Couldn't tell who is using the app" live>
					<Button
						onPress={() => {
							setAttempt((n) => n + 1);
						}}
					>
						Try again
					</Button>
				</Banner>
			) : (
				<p role="status">Loading…</p>
			)}
		</div>
	);
}

/** The page's data source: the same one for every page load, handed to the page once it is ready. */
function SpendRoute() {
	const [source, setSource] = useState<DataSource | undefined>(undefined);
	useEffect(() => {
		void getDataSource().then(setSource);
	}, []);
	return source === undefined ? (
		<div class="route-note">
			<h1 class="page-title">Can I spend this?</h1>
			<p role="status">Loading…</p>
		</div>
	) : (
		<SpendPage source={source} />
	);
}

export const routes: readonly Route[] = [
	{ path: "/", title: APP_NAME, render: () => <Landing /> },
	{ path: "/spend", title: "Can I spend this?", render: () => <SpendRoute /> },
	{ path: "/gallery", title: "Component gallery", render: () => <Gallery /> },
];
