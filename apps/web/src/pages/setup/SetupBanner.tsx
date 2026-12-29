import { envelopeSkipRequest, setupBannerWords } from "@home-budget/core";
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import { newRequestId } from "../spend/spend-controller.ts";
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
	/** Envelopes are on the list, so the button is "Don't ask about envelopes" (saved for the household). */
	readonly asksEnvelopes?: boolean;
}

/** The notice itself, from plain props (so `/gallery` and the tests can draw it). */
export function SetupBannerView({
	title,
	body,
	asksEnvelopes = false,
	saving = false,
	failed = false,
	onDismiss,
}: SetupBannerProps & { saving?: boolean; failed?: boolean; onDismiss: () => void }) {
	return (
		<Banner tone="info" title={title}>
			<p>{body}</p>
			{failed && <p role="alert">{W.bannerSkipFailed}</p>}
			<div class="setup-banner-link">
				<LinkButton href={PATHS.setup} internal variant="secondary">
					{W.bannerLink}
				</LinkButton>
				<Button variant="secondary" busy={saving} onPress={onDismiss}>
					{asksEnvelopes ? W.skipEnvelopes : W.bannerDismiss}
				</Button>
			</div>
		</Banner>
	);
}

/** One store for every notice (one object, so the effect keyed on it never restarts). */
const deviceStore = deviceDismissStore();

/**
 * "Finish setting up", for the admin only, on Can I spend this? and the dashboard while a payday or the weekly amounts are missing.
 * It reads only the paychecks, the envelopes and Settings (each on its own, so one failed read never hides what another found) after
 * the page has its own data, and says nothing when nothing is missing or nothing could be read: a notice must never get in the way
 * of the page. While envelopes are listed its button is "Don't ask about envelopes", which is saved as a household setting, so it
 * holds on every device and after every update. "Not now" (nothing about envelopes) puts it away on this device until something
 * different is missing. A Member's session never reads the admin's snapshots.
 */
export function SetupBanner({ source, store = deviceStore }: { source: DataSource; store?: DismissStore }) {
	const [words, setWords] = useState<SetupBannerProps | undefined>(undefined);
	const [away, setAway] = useState(false);
	const [saving, setSaving] = useState(false);
	const [failed, setFailed] = useState(false);
	const [reads, setReads] = useState(0);
	// One id per version of the setting: a retry of the same press is written once.
	const requestIds = useRef(new Map<string, string>());
	useEffect(() => {
		let alive = true;
		const run = async (): Promise<void> => {
			const session = await source.session();
			if (session.role !== "admin") return;
			const [recurring, envelopes, settings] = await Promise.allSettled([
				source.recurringSnapshot(),
				source.envelopesEditorSnapshot(),
				source.settingsSnapshot(),
			]);
			const found = setupBannerWords({
				recurring: recurring.status === "fulfilled" ? recurring.value : undefined,
				envelopes: envelopes.status === "fulfilled" ? envelopes.value : undefined,
				settings: settings.status === "fulfilled" ? settings.value : undefined,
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
	}, [source, store, reads]);

	const skipEnvelopes = async (): Promise<void> => {
		setSaving(true);
		setFailed(false);
		try {
			const request = envelopeSkipRequest(await source.settingsSnapshot());
			// None to send: it was saved somewhere else already, so reading again is all that is left.
			if (request !== undefined) {
				const { key, value, effectiveFrom, expected } = request;
				const requestId = requestIds.current.get(expected) ?? newRequestId();
				requestIds.current.set(expected, requestId);
				const result = await source.saveSetting(key, { requestId, value, effectiveFrom, expected });
				if (result.kind !== "saved") throw new Error(result.kind);
			}
			// The button may be gone after this read: focus goes to the page's main area, not to the top of the document.
			document.getElementById("main")?.focus();
			setReads((n) => n + 1);
		} catch {
			setFailed(true);
		} finally {
			setSaving(false);
		}
	};

	if (words === undefined || away) return null;
	return (
		<SetupBannerView
			{...words}
			saving={saving}
			failed={failed}
			onDismiss={() => {
				if (words.asksEnvelopes === true) {
					void skipEnvelopes();
					return;
				}
				dismissBanner(store, words.body);
				setAway(true);
				// The button is gone: focus goes to the page's main area, not to the top of the document.
				document.getElementById("main")?.focus();
			}}
		/>
	);
}
