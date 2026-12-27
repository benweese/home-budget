import type { FunctionComponent } from "preact";
import { useEffect, useState } from "preact/hooks";
import { LoadStatus } from "./components/LoadStatus.tsx";

/**
 * The pages a person doesn't see first live in one second file (`other-pages.ts`), so the first page parses less than
 * half the script. `main.tsx` asks for that file right after the first page is up, so by the time a link is pressed
 * it is normally here and the page draws at once; until then the page shows its title and "Loading…".
 */
type Pages = typeof import("./other-pages.ts");

let pages: Pages | undefined;
let loading: Promise<Pages> | undefined;

/** Fetches the second file once. A failed fetch is forgotten, so the next ask tries again. */
export function loadOtherPages(): Promise<Pages> {
	loading ??= import("./other-pages.ts").then(
		(loaded) => (pages = loaded),
		(error: unknown) => {
			loading = undefined;
			throw error;
		},
	);
	return loading;
}

/**
 * A browser remembers a failed import, and after a deploy the old file is gone: only a reload gets a page that names
 * the new one (and, when the login has run out, reaches the login).
 */
const reload = (): void => {
	location.reload();
};

/** A page from the second file. `title` is the heading shown until it arrives. */
export function lazyPage<Props extends object>(
	pick: (pages: Pages) => FunctionComponent<Props>,
	title: string,
): FunctionComponent<Props> {
	return function LazyPage(props: Props) {
		// Chosen once per mount and then only ever filled in: swapping it on a later render would restart the page.
		const [module, setModule] = useState(() => pages);
		const [failed, setFailed] = useState(false);
		useEffect(() => {
			if (module !== undefined) return undefined;
			let live = true;
			loadOtherPages().then(
				(loaded) => {
					if (live) setModule(() => loaded);
				},
				() => {
					if (live) setFailed(true);
				},
			);
			return () => {
				live = false;
			};
		}, [module]);
		if (module !== undefined) {
			const Page = pick(module);
			return <Page {...props} />;
		}
		return (
			<div class="route-note">
				<h1 class="page-title">{title}</h1>
				<LoadStatus
					state={failed ? "error" : "loading"}
					title="Couldn't load the page"
					message="Check the connection and try again."
					onRetry={reload}
				/>
			</div>
		);
	};
}
