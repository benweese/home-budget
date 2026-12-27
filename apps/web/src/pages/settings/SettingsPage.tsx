import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { SimplefinStatus } from "@home-budget/core/wire";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import {
	createSettingsController,
	type FocusTarget,
	type Notice,
	type NoticeFrom,
	type SettingsController,
} from "./settings-controller.ts";
import type { SectionId } from "./settings-sections.ts";
import { SETTINGS_WORDS as W } from "./settings-words.ts";
import { ValuesEditor, type SectionHints } from "./ValuesEditor.tsx";
import { PAGE_WORDS as P } from "./values-words.ts";

/** Everything the SimpleFIN card needs besides the status: what is typed, what is on its way, what to say, and what a press does. */
export interface SettingsUi {
	readonly token: string;
	readonly tokenError: string | undefined;
	readonly connecting: boolean;
	readonly disconnecting: boolean;
	/** "Disconnect" asked first: the two-step question is showing. */
	readonly confirming: boolean;
	readonly notice: Notice | undefined;
	/** Which press the notice answers: a Disconnect still on its way, or one that failed, is said beside Disconnect, everything else in Bank. */
	readonly noticeFrom: NoticeFrom;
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

/** The part of a notice Disconnect says beside its own button: that it is on its way, or didn't go. The rest is said in Bank. */
const isDisconnectNews = (ui: SettingsUi): boolean =>
	ui.noticeFrom === "disconnect" && (ui.notice?.kind === "working" || ui.notice?.kind === "problem");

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

/** The two-step Disconnect: the button asks, "Yes, disconnect" goes through, "No, keep it" has focus first. */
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

/** Moves focus to the element of `ids` that `focus` names, inside `root` (a wrapper hands focus to the button inside it). */
function useSetFocus(
	root: { current: HTMLElement | null },
	focus: FocusTarget,
	ids: readonly string[],
): void {
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null || !ids.includes(focus.id)) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-set-focus]")).find(
			(el) => el.dataset["setFocus"] === focus.id,
		);
		// The status box takes focus itself; a button's wrapper hands it to the button inside.
		(focus.id === "status" ? target : (target?.querySelector<HTMLElement>("button") ?? target))?.focus();
	}, [focus.id, focus.seq]);
}

/**
 * The bank connection (in the Bank section): what SimpleFIN is, whether the app is connected, the encryption key's state, the box
 * that says what the last press did, and the form that takes a setup token. Disconnecting is a risky change and lives with the
 * others ({@link DisconnectPanel}); its answer comes back in this box.
 */
export function ConnectionPanel({
	status,
	ui,
	focus,
	level = 3,
}: {
	status: SimplefinStatus;
	ui: SettingsUi;
	focus: FocusTarget;
	/** The heading's level: 3 on its own, 4 inside a Settings section (whose own title is the 3). */
	level?: 3 | 4;
}) {
	const Heading = level === 3 ? "h3" : "h4";
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const root = useRef<HTMLElement>(null);
	const tokenBox = useRef<HTMLInputElement>(null);
	useSetFocus(root, focus, ["status"]);
	useLayoutEffect(() => {
		if (focus.seq === 0 || focus.id !== "token") return;
		tokenBox.current?.focus();
	}, [focus.id, focus.seq]);
	const keyReady = status.key === "ready";
	return (
		<section ref={root} class="set-conn" aria-labelledby={labelledBy}>
			<Heading id={titleId}>{P.connectionHeading}</Heading>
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
				{ui.notice !== undefined && !isDisconnectNews(ui) && <NoticeBanner notice={ui.notice} />}
			</div>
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

/** Disconnect, with the risky changes: only offered while there is a connection (or one the key can't open) to erase. */
export function DisconnectPanel({
	status,
	ui,
	focus,
}: {
	status: SimplefinStatus;
	ui: SettingsUi;
	focus: FocusTarget;
}) {
	const root = useRef<HTMLDivElement>(null);
	useSetFocus(root, focus, ["disconnect", "keep"]);
	const canDisconnect = status.connected || status.unreadable;
	return (
		<div ref={root} class="set-disc">
			<div role="status" class="set-notice-box">
				{ui.notice !== undefined && isDisconnectNews(ui) && <NoticeBanner notice={ui.notice} />}
			</div>
			{canDisconnect ? <Disconnect ui={ui} /> : <p class="set-help">{P.riskyNotConnected}</p>}
		</div>
	);
}

/** What the admin's Settings page is drawn from. */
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

/**
 * The connection and Disconnect together, from plain props (so `/gallery` and the tests can show every state of them). On the page
 * they are apart: the connection in the Bank section and Disconnect under the risky changes.
 */
export function SettingsView({ state, message, status, ui, focus, onRetry }: SettingsViewProps) {
	return (
		<div class="set-body">
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && status !== undefined && (
				<div class="card set-card">
					<ConnectionPanel status={status} ui={ui} focus={focus} />
					<DisconnectPanel status={status} ui={ui} focus={focus} />
				</div>
			)}
		</div>
	);
}

/** What the page's controller says, as the plain props the panels take. */
export function uiOf(ctrl: SettingsController): SettingsUi {
	return {
		token: ctrl.token.value,
		tokenError: ctrl.tokenError.value,
		connecting: ctrl.connecting.value,
		disconnecting: ctrl.disconnecting.value,
		confirming: ctrl.confirming.value,
		notice: ctrl.notice.value,
		noticeFrom: ctrl.noticeFrom.value,
		onToken: ctrl.setToken,
		onConnect: () => {
			void ctrl.connect();
		},
		onAskDisconnect: ctrl.askDisconnect,
		onCancelDisconnect: ctrl.cancelDisconnect,
		onDisconnect: () => {
			void ctrl.disconnect();
		},
	};
}

/** The connection, wired to the page's controller (it reads the status itself, so its own loading and error show in the Bank section). */
export function ConnectionBody({ ctrl }: { ctrl: SettingsController }) {
	const state = ctrl.load.value;
	return (
		<>
			<LoadStatus
				state={state.kind}
				title={W.loadErrorTitle}
				message={state.kind === "error" ? state.message : ""}
				onRetry={() => {
					void ctrl.start();
				}}
			/>
			{state.kind === "ready" && (
				<ConnectionPanel status={state.status} ui={uiOf(ctrl)} focus={ctrl.focusTarget.value} level={4} />
			)}
		</>
	);
}

/** Disconnect, wired to the page's controller. Nothing until the status has been read. */
export function DisconnectBody({ ctrl }: { ctrl: SettingsController }) {
	const state = ctrl.load.value;
	if (state.kind !== "ready") return null;
	return <DisconnectPanel status={state.status} ui={uiOf(ctrl)} focus={ctrl.focusTarget.value} />;
}

/**
 * Settings: the household's values in sections (Money, Bank, Jobs, People, Words the app looks for, Household), the SimpleFIN
 * connection in Bank, and the risky changes last (live bank writes, turning a setting off, Disconnect). Admin only: anyone else
 * gets a plain "not for you" note and nothing of the page; the source is never read for them.
 */
export function SettingsPage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">{W.forAdminTitle}</h1>
				<p>{W.forAdminBody}</p>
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
	// Bank holds what the connection says: after a press (Disconnect is in another section), when it can't be read, and when the
	// key or the saved connection has a problem. A search never hides those, and a problem that stays is flagged in the list.
	const connection = ctrl.load.value;
	const bankProblem =
		connection.kind === "error" ||
		(connection.kind === "ready" && (connection.status.key !== "ready" || connection.status.unreadable));
	const keepSlots: SectionId[] = [];
	if (bankProblem || ctrl.notice.value !== undefined) keepSlots.push("bank");
	if (ctrl.confirming.value) keepSlots.push("risky");
	// What a press says lands in the status box in Bank (Disconnect is pressed under Risky changes): that section opens to show it.
	const pressed = ctrl.focusTarget.value;
	const hints: SectionHints = {
		keepSlots,
		attention: bankProblem ? ["bank"] : [],
		...(connection.kind === "ready"
			? { facts: { bank: P.bankFact(connection.status.connected ? W.connected : W.notConnected) } }
			: {}),
		...(pressed.id === "status" ? { showSection: { id: "bank", seq: pressed.seq } } : {}),
	};
	return (
		<div class="set">
			<h1 class="page-title">{W.title}</h1>
			<ValuesEditor
				source={source}
				bank={<ConnectionBody ctrl={ctrl} />}
				risky={<DisconnectBody ctrl={ctrl} />}
				hints={hints}
			/>
		</div>
	);
}
