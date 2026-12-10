import { PATHS } from "../../../paths.ts";
import { useEffect, useState } from "preact/hooks";
import { AppLink } from "../../../components/AppLink.tsx";
import { LoadStatus } from "../../../components/LoadStatus.tsx";
import type { DataSource } from "../../../data/data-source.ts";
import { LedgerSearchView, type SearchActions, type SearchUi } from "./LedgerSearchView.tsx";
import { createLedgerSearchController, type LedgerSearchController } from "./search-controller.ts";
import { SEARCH_WORDS as W } from "./search-words.ts";

/** The controller's signals as the plain values the view takes (read here, so a change of any of them draws the page again). */
function uiOf(ctrl: LedgerSearchController, choices: SearchUi["choices"]): SearchUi {
	return {
		choices,
		form: ctrl.form.value,
		errors: ctrl.errors.value,
		moreOpen: ctrl.moreOpen.value,
		state: ctrl.state.value,
		days: ctrl.days.value,
		found: ctrl.found.value,
		hasMore: ctrl.nextCursor.value !== undefined,
		shown: ctrl.days.value.reduce((n, day) => n + day.lines.length, 0),
		loadingMore: ctrl.loadingMore.value,
		moreError: ctrl.moreError.value,
		narrowed: ctrl.narrowed(),
		focus: ctrl.focus.value,
	};
}

const actionsOf = (ctrl: LedgerSearchController): SearchActions => ({
	setField: ctrl.setField,
	setMoreOpen: (open) => {
		ctrl.moreOpen.value = open;
	},
	search: () => {
		void ctrl.search();
	},
	retry: () => {
		void ctrl.retry();
	},
	more: () => {
		void ctrl.more();
	},
	clear: () => {
		void ctrl.clear();
	},
});

/**
 * The Ledger's Search page (MR-196 to MR-199, `/ledger/search`): everyone, the admin and the member, searches the transactions they
 * may read. It reads only through the `source` it is given: the envelopes and people to choose from, then each page of matches.
 */
export function LedgerSearchPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createLedgerSearchController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	const open = ctrl.open.value;
	return (
		<div class="ledger-search">
			<h1 class="page-title">{W.title}</h1>
			<p class="ls-back">
				<AppLink href={PATHS.ledger} class="hb-footer-link">
					{W.back}
				</AppLink>
			</p>
			<p class="ls-intro">{W.intro}</p>
			<LoadStatus
				state={open.kind === "ready" ? "ready" : open.kind}
				title={W.loadingTitle}
				message={open.kind === "error" ? open.message : W.loadingMessage}
				onRetry={() => {
					void ctrl.start();
				}}
			/>
			{open.kind === "ready" && <LedgerSearchView ui={uiOf(ctrl, open.choices)} actions={actionsOf(ctrl)} />}
		</div>
	);
}
