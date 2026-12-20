import { setupBannerWords } from "@home-budget/core";
import { useEffect, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import {
	bannerDismissed,
	dismissBanner,
	deviceDismissStore,
	type DismissStore,
} from "./setup-banner-dismiss.ts";
import { SETUP_WORDS as W } from "./setup-words.ts";

/** What the banner says: the title and the line of what is still to do. */
export interface SetupBannerProps {
	readonly title: string;
	readonly body: string;
}

/** The notice itself, from plain props (so `/gallery` and the tests can draw it). */
export function SetupBannerView({ title, body, onDismiss }: SetupBannerProps & { onDismiss: () => void }) {
	return (
		<Banner tone="info" title={title}>
			<p>{body}</p>
			<div class="setup-banner-link">
				<LinkButton href={PATHS.setup} internal variant="secondary">
					{W.bannerLink}
				</LinkButton>
				<Button variant="secondary" onPress={onDismiss}>
					{W.bannerDismiss}
				</Button>
			</div>
		</Banner>
	);
}

/** One store for every notice (one object, so the effect keyed on it never restarts). */
const deviceStore = deviceDismissStore();

/**
 * "Finish setting up", for the admin only, on Can I spend this? and the dashboard while a payday or the weekly amounts are missing.
 * It reads only the paychecks and the envelopes (each on its own, so one failed read never hides what the other found) after the
 * page has its own data, and says nothing when nothing is missing or nothing could be read: a notice must never get in the way
 * of the page. "Not now" puts it away on this device until something different is missing. A Member's session never reads the admin's snapshots.
 */
export function SetupBanner({ source, store = deviceStore }: { source: DataSource; store?: DismissStore }) {
	const [words, setWords] = useState<SetupBannerProps | undefined>(undefined);
	const [away, setAway] = useState(false);
	useEffect(() => {
		let alive = true;
		const run = async (): Promise<void> => {
			const session = await source.session();
			if (session.role !== "admin") return;
			const [recurring, envelopes] = await Promise.allSettled([
				source.recurringSnapshot(),
				source.envelopesEditorSnapshot(),
			]);
			const found = setupBannerWords({
				recurring: recurring.status === "fulfilled" ? recurring.value : undefined,
				envelopes: envelopes.status === "fulfilled" ? envelopes.value : undefined,
			});
			if (alive) {
				setWords(found);
				setAway(found !== undefined && bannerDismissed(store, found.body));
			}
		};
		void run().catch(() => undefined);
		return () => {
			alive = false;
		};
	}, [source, store]);
	if (words === undefined || away) return null;
	return (
		<SetupBannerView
			title={words.title}
			body={words.body}
			onDismiss={() => {
				dismissBanner(store, words.body);
				setAway(true);
				// The button is gone: focus goes to the page's main area, not to the top of the document.
				document.getElementById("main")?.focus();
			}}
		/>
	);
}
