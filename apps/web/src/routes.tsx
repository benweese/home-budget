/**
 * Every page of the app, in one list. To add a page: write its component, add a route here. `/` sends each
 * person to their landing page by role (the dashboard page changes one line below when it exists).
 */

import { useCallback, useEffect, useState } from "preact/hooks";
import { APP_NAME } from "./app-name.ts";
import { LoadStatus } from "./components/LoadStatus.tsx";
import { getDataSource } from "./data/index.ts";
import type { DataSource, Role } from "./data/data-source.ts";
import { Gallery } from "./Gallery.tsx";
import { SpendPage } from "./pages/spend/SpendPage.tsx";
import { navigate } from "./router.ts";
import type { Route } from "./route-match.ts";

/** Where `/` sends each role. The admin lands on Partner's page too until the dashboard page exists. */
export const landingByRole: Readonly<Record<Role, string>> = {
	member: "/spend",
	admin: "/spend",
};

type Loaded<T> =
	{ readonly kind: "loading" } | { readonly kind: "error" } | { readonly kind: "ready"; readonly value: T };

/** Runs `load` on mount; says loading, error or the value, with a retry for when it fails. `load` must be stable. */
function useLoaded<T>(load: () => Promise<T>): [Loaded<T>, () => void] {
	const [state, setState] = useState<Loaded<T>>({ kind: "loading" });
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		setState({ kind: "loading" });
		load().then(
			(value) => {
				setState({ kind: "ready", value });
			},
			() => {
				setState({ kind: "error" });
			},
		);
	}, [attempt, load]);
	return [
		state,
		() => {
			setAttempt((n) => n + 1);
		},
	];
}

/** `/`: reads who is using the app, then replaces itself with that person's page (Back doesn't return here). */
export function Landing({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadSession = useCallback(() => load().then((source) => source.session()), [load]);
	const [state, retry] = useLoaded(loadSession);
	useEffect(() => {
		if (state.kind === "ready") navigate(landingByRole[state.value.role], { replace: true });
	}, [state]);
	return (
		<div class="route-note">
			<h1 class="page-title">{APP_NAME}</h1>
			<LoadStatus
				state={state.kind === "ready" ? "loading" : state.kind}
				title="Couldn't tell who is using the app"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Partner's page once its data source is ready (or "Loading…" / an error with Try again until then). */
export function SpendRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <SpendPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Can I spend this?</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

export const routes: readonly Route[] = [
	{ path: "/", title: APP_NAME, render: () => <Landing /> },
	{ path: "/spend", title: "Can I spend this?", render: () => <SpendRoute /> },
	{ path: "/gallery", title: "Component gallery", render: () => <Gallery /> },
];
