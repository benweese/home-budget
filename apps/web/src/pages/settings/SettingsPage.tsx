import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { SimplefinStatus } from "@home-budget/core/wire";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import {
	createSettingsController,
	type FocusTarget,
	type Notice,
	type SettingsController,
} from "./settings-controller.ts";
import { SETTINGS_WORDS as W } from "./settings-words.ts";
import { ValuesEditor } from "./ValuesEditor.tsx";

/** Everything the SimpleFIN card needs besides the status: what is typed, what is on its way, what to say, and what a press does. */
export interface SettingsUi {
	readonly token: string;
	readonly tokenError: string | undefined;
	readonly connecting: boolean;
	readonly disconnecting: boolean;
	/** "Disconnect" asked first: the two-step question is showing. */
	readonly confirming: boolean;
	readonly notice: Notice | undefined;
	readonly onToken: (value: string) => void;
	readonly onConnect: () => void;
	readonly onAskDisconnect: () => void;
	readonly onCancelDisconnect: () => void;
	readonly onDisconnect: () => void;
}

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	switch (notice.kind) {
		case "working":
			return <p class="set-working">{notice.text}</p>;
		case "connected":
			return (
				<Banner tone="good" title={W.connectedNoticeTitle}>
					<p>{W.connectedNoticeBody}</p>
				</Banner>
			);
		case "disconnected":
			return (
				<Banner tone="good" title={W.disconnectedNoticeTitle}>
					<p>{W.disconnectedNoticeBody}</p>
				</Banner>
			);
		case "refused":
			return (
				<Banner tone="caution" title={W.refusedTitle}>
					<p>{notice.text}</p>
				</Banner>
			);
		case "problem":
			return (
				<Banner tone="bad" title={W.problemTitle}>
					<p>{notice.text}</p>
				</Banner>
			);
	}
}

/** The encryption key's state, when it isn't ready, and a stored connection the key can't open. */
function KeyNotices({ status }: { status: SimplefinStatus }) {
	return (
		<>
			{status.key === "missing" && (
				<Banner tone="caution" title={W.keyMissingTitle}>
					<p>{W.keyMissingBody}</p>
				</Banner>
			)}
			{status.key === "invalid" && (
				<Banner tone="caution" title={W.keyInvalidTitle}>
					<p>{W.keyInvalidBody}</p>
				</Banner>
			)}
			{status.unreadable && (
				<Banner tone="caution" title={W.unreadableTitle}>
					<p>{W.unreadableBody}</p>
				</Banner>
			)}
		</>
	);
}

function Disconnect({ ui }: { ui: SettingsUi }) {
	if (ui.confirming) {
		return (
			<div class="set-confirm" role="group" aria-label="Disconnect from SimpleFIN?">
				<p>{W.disconnectQuestion}</p>
				<div class="set-actions">
					<Button onPress={ui.onDisconnect} busy={ui.disconnecting} variant="primary">
						{W.yesDisconnect}
					</Button>
					<span data-set-focus="keep">
						<Button onPress={ui.onCancelDisconnect} variant="secondary">
							{W.noKeep}
						</Button>
					</span>
				</div>
			</div>
		);
	}
	return (
		<div class="set-actions" data-set-focus="disconnect">
			<Button onPress={ui.onAskDisconnect} variant="secondary" busy={ui.disconnecting}>
				{W.disconnect}
			</Button>
		</div>
	);
}

function Card({ status, ui, focus }: { status: SimplefinStatus; ui: SettingsUi; focus: FocusTarget }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const root = useRef<HTMLElement>(null);
	const tokenBox = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		if (focus.id === "token") {
			tokenBox.current?.focus();
			return;
		}
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-set-focus]")).find(
			(el) => el.dataset["setFocus"] === focus.id,
		);
		// The status box takes focus itself; a button's wrapper hands it to the button inside.
		(focus.id === "status" ? target : (target?.querySelector<HTMLElement>("button") ?? target))?.focus();
	}, [focus.id, focus.seq]);

	const keyReady = status.key === "ready";
	const canDisconnect = status.connected || status.unreadable;
	return (
		<section ref={root} class="card set-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.heading}</h2>
			<p class="set-intro">{W.intro}</p>
			<p class={`set-status set-status--${status.connected ? "good" : "off"}`}>
				<Icon name={status.connected ? "check" : "info"} />
				<span>
					{W.statusLabel}: <strong>{status.connected ? W.connected : W.notConnected}</strong>
				</span>
			</p>
			{status.connected && <p class="set-help">{W.connectedHelp}</p>}
			<KeyNotices status={status} />
			<div tabIndex={-1} role="status" class="set-notice-box" data-set-focus="status">
				{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
			</div>
			{canDisconnect && <Disconnect ui={ui} />}
			{!status.connected && (
				<form
					class="set-form"
					noValidate
					onSubmit={(event) => {
						event.preventDefault();
						ui.onConnect();
					}}
				>
					<TextField
						label={W.tokenLabel}
						hint={W.tokenHint}
						value={ui.token}
						onInput={ui.onToken}
						autoComplete="off"
						verbatim
						error={ui.tokenError}
						inputRef={tokenBox}
					/>
					<div class="set-actions">
						<Button
							submit
							busy={ui.connecting}
							label={ui.connecting ? W.connectingLabel : W.connect}
							{...(keyReady ? {} : { unavailableReason: W.keyUnavailable })}
						>
							{ui.connecting ? W.connecting : W.connect}
						</Button>
					</div>
				</form>
			)}
		</section>
	);
}

export interface SettingsViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The status; none until it has loaded. */
	readonly status: SimplefinStatus | undefined;
	readonly ui: SettingsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function SettingsView({ state, message, status, ui, focus, onRetry }: SettingsViewProps) {
	return (
		<div class="set-body">
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && status !== undefined && <Card status={status} ui={ui} focus={focus} />}
		</div>
	);
}

/** The view wired to the page's controller. */
export function SettingsBody({ ctrl }: { ctrl: SettingsController }) {
	const state = ctrl.load.value;
	return (
		<SettingsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			status={state.kind === "ready" ? state.status : undefined}
			focus={ctrl.focusTarget.value}
			ui={{
				token: ctrl.token.value,
				tokenError: ctrl.tokenError.value,
				connecting: ctrl.connecting.value,
				disconnecting: ctrl.disconnecting.value,
				confirming: ctrl.confirming.value,
				notice: ctrl.notice.value,
				onToken: ctrl.setToken,
				onConnect: () => {
					void ctrl.connect();
				},
				onAskDisconnect: ctrl.askDisconnect,
				onCancelDisconnect: ctrl.cancelDisconnect,
				onDisconnect: () => {
					void ctrl.disconnect();
				},
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/**
 * Settings: today the SimpleFIN connection (paste a setup token, see connected or not, disconnect). Admin only: anyone else
 * gets a plain "not for you" note and nothing of the page; the source is never read for them.
 */
export function SettingsPage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">{W.forAdminTitle}</h1>
				<p>{W.forAdminBody}</p>
				<AppLink href={PATHS.spend} class="hb-footer-link">
					Open Can I spend this?
				</AppLink>
			</div>
		);
	}
	return <AdminSettings source={source} />;
}

function AdminSettings({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createSettingsController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="set">
			<h1 class="page-title">{W.title}</h1>
			<AppLink href={PATHS.dashboard} class="hb-footer-link">
				Back to the dashboard
			</AppLink>
			<ValuesEditor source={source} />
			<SettingsBody ctrl={ctrl} />
		</div>
	);
}
