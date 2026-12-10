import { LoadStatus } from "../../../components/LoadStatus.tsx";
import { getDataSource } from "../../../data/index.ts";
import type { DataSource } from "../../../data/data-source.ts";
import { useLoaded } from "../../../use-loaded.ts";
import { LedgerSearchPage } from "./LedgerSearchPage.tsx";
import { SEARCH_WORDS as W } from "./search-words.ts";

/** The Ledger's Search page once its data source is ready (or "Loading…" / an error with Try again until then). */
export function LedgerSearchRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <LedgerSearchPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">{W.title}</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}
