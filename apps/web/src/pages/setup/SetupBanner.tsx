import { setupBannerWords, setupFactsOf, setupProgress } from "@home-budget/core";
import { useEffect, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import { SETUP_WORDS as W } from "./setup-words.ts";

/** What the banner says: the title and the line of what is still to do. */
export interface SetupBannerProps {
	readonly title: string;
	readonly body: string;
}

/** The notice itself, from plain props (so `/gallery` and the tests can draw it). */
export function SetupBannerView({ title, body }: SetupBannerProps) {
	return (
		<Banner tone="info" title={title} live>
			<p>{body}</p>
			<div class="setup-banner-link">
				<LinkButton href={PATHS.setup} internal variant="secondary">
					{W.bannerLink}
				</LinkButton>
			</div>
		</Banner>
	);
}

/**
 * "Finish setting up", for the admin only, on Can I spend this? and the dashboard while a payday or the weekly amounts are missing.
 * It reads the household after the page has its own data and says nothing when anything goes wrong or nothing is missing: a
 * notice that failed to load must never get in the way of the page. A Member's session never reads the admin's snapshots.
 */
export function SetupBanner({ source }: { source: DataSource }) {
	const [words, setWords] = useState<SetupBannerProps | undefined>(undefined);
	useEffect(() => {
		let alive = true;
		const run = async (): Promise<void> => {
			const session = await source.session();
			if (session.role !== "admin") return;
			const [settings, recurring, envelopes, bank] = await Promise.all([
				source.settingsSnapshot(),
				source.recurringSnapshot(),
				source.envelopesEditorSnapshot(),
				source.simplefinStatus(),
			]);
			const found = setupBannerWords(setupProgress(setupFactsOf({ settings, recurring, envelopes, bank })));
			if (alive) setWords(found);
		};
		void run().catch(() => undefined);
		return () => {
			alive = false;
		};
	}, [source]);
	return words === undefined ? null : <SetupBannerView title={words.title} body={words.body} />;
}
