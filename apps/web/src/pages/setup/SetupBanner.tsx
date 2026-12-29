import { envelopeSkip, setupBannerWords } from "@home-budget/core";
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
	failure,
	onDismiss,
}: SetupBannerProps & { saving?: boolean; failure?: string | undefined; onDismiss: () => void }) {
	return (
		<Banner tone="info" title={title}>
			<p>{body}</p>
			{failure !== undefined && <p role="alert">{failure}</p>}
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
	const [failure, setFailure] = useState<string | undefined>(undefined);
	// Said once a "Don't ask" is saved, where focus goes: the button that was pressed is gone or has changed.
	const [saved, setSaved] = useState(false);
	const savedLine = useRef<HTMLParagraphElement>(null);
	useEffect(() => {
		if (saved) savedLine.current?.focus();
	}, [saved]);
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
		setFailure(undefined);
		try {
			const skip = envelopeSkip(await source.settingsSnapshot());
			if (skip.kind === "blocked") {
				setFailure(skip.message);
				return;
			}
			// "already" has nothing to send: it was saved somewhere else, so reading again is all that is left.
			if (skip.kind === "save") {
				const { key, value, effectiveFrom, expected } = skip.request;
				const requestId = requestIds.current.get(expected) ?? newRequestId();
				requestIds.current.set(expected, requestId);
				const result = await source.saveSetting(key, { requestId, value, effectiveFrom, expected });
				if (result.kind !== "saved") throw new Error(result.kind);
			}
			setSaved(true);
			setReads((n) => n + 1);
		} catch {
			setFailure(W.bannerSkipFailed);
		} finally {
			setSaving(false);
		}
	};

	const notice =
		words === undefined || away ? null : (
			<SetupBannerView
				{...words}
				saving={saving}
				failure={failure}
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
	if (!saved) return notice;
	return (
		<>
			<p ref={savedLine} role="status" tabIndex={-1}>
				{W.envelopesSkipped}
			</p>
			{notice}
		</>
	);
}
