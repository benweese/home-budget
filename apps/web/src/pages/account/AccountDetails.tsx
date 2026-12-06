import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { avatarChoices, type AccountField, type AccountProfile } from "@home-budget/core";
import { Avatar } from "../../components/Avatar.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { AvatarPerson } from "../../avatar-model.ts";
import type { DataSource } from "../../data/data-source.ts";
import {
	createAccountController,
	type AccountController,
	type AccountForm,
	type Confirming,
	type FocusTarget,
	type FormErrors,
	type Notice,
} from "./account-controller.ts";
import { ACCOUNT_WORDS as W } from "./account-words.ts";

/** Everything the sections need besides the profile: what is typed, what is on its way, what to say, and what a press does. */
export interface AccountUi {
	readonly form: AccountForm;
	readonly errors: FormErrors;
	/** The section whose save is on its way. */
	readonly busy: AccountField | undefined;
	/** The two-step question that is open, if any. */
	readonly confirming: Confirming | undefined;
	/** The card whose removal is on its way. */
	readonly removingCard: string | undefined;
	readonly notices: Readonly<Partial<Record<AccountField, Notice | undefined>>>;
	readonly onField: (field: keyof AccountForm, value: string) => void;
	readonly onSaveName: () => void;
	readonly onSaveAvatar: () => void;
	readonly onSavePhone: () => void;
	readonly onAskRemovePhone: () => void;
	readonly onCancelRemovePhone: () => void;
	readonly onRemovePhone: () => void;
	readonly onAddCard: () => void;
	readonly onAskRemoveCard: (id: string) => void;
	readonly onCancelRemoveCard: (id: string) => void;
	readonly onRemoveCard: (id: string) => void;
}

/** True while any save or removal is on its way. */
const saving = (ui: AccountUi): boolean => ui.busy !== undefined || ui.removingCard !== undefined;

/**
 * A button of a section other than the one that is saving says it is waiting (aria-disabled, with its reason), so a press
 * isn't lost without a word. The saving section's own button says "Saving…" and is aria-disabled by `busy`.
 */
const waiting = (ui: AccountUi, own: boolean): { readonly unavailableReason?: string } =>
	saving(ui) && !own ? { unavailableReason: W.waitForSave } : {};

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

/**
 * What the last press in a section said. The box exists before its words, so they are announced, and it takes focus after a save
 * (the button that was pressed may have gone).
 */
function StatusBox({ section, notice }: { section: AccountField; notice: Notice | undefined }) {
	const tone = notice === undefined ? undefined : NOTICE_TONE[notice.kind];
	return (
		<div tabIndex={-1} role="status" class="acct-notice-box" data-acct-focus={`status:${section}`}>
			{notice !== undefined &&
				(tone === undefined ? (
					<p class="acct-working">{notice.title}</p>
				) : (
					<Banner tone={tone} title={notice.title}>
						{notice.lines.map((line) => (
							<p key={line}>{line}</p>
						))}
					</Banner>
				))}
		</div>
	);
}

function Section({ title, intro, children }: { title: string; intro: string; children: ComponentChildren }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card acct-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{title}</h2>
			<p class="acct-note">{intro}</p>
			{children}
		</section>
	);
}

function NameSection({ ui }: { ui: AccountUi }) {
	const busy = ui.busy === "name";
	return (
		<Section title={W.nameHeading} intro={W.nameIntro}>
			<form
				class="acct-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveName();
				}}
			>
				<div data-acct-focus="field:name">
					<TextField
						label={W.nameLabel}
						hint={W.nameHint}
						value={ui.form.name}
						onInput={(value) => {
							ui.onField("name", value);
						}}
						autoComplete="name"
						error={ui.errors.name}
					/>
				</div>
				<div class="acct-actions">
					<Button submit busy={busy} {...waiting(ui, busy)}>
						{busy ? W.nameSaving : W.nameSave}
					</Button>
				</div>
			</form>
			<StatusBox section="name" notice={ui.notices.name} />
		</Section>
	);
}

function PictureSection({ ui, person }: { ui: AccountUi; person: AvatarPerson }) {
	const busy = ui.busy === "avatar";
	const options = avatarChoices().map((choice) => ({
		value: choice.value,
		label: choice.label,
		adornment: <Avatar person={{ ...person, avatar: choice.key }} />,
	}));
	return (
		<Section title={W.pictureHeading} intro={W.pictureIntro}>
			<form
				class="acct-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveAvatar();
				}}
			>
				<div data-acct-focus="field:avatar">
					<ChoiceField
						legend={W.pictureLegend}
						value={ui.form.avatar}
						options={options}
						onChange={(value) => {
							ui.onField("avatar", value);
						}}
					/>
					{ui.errors.avatar !== undefined && <Banner tone="caution" title={ui.errors.avatar} />}
				</div>
				<div class="acct-actions">
					<Button submit busy={busy} {...waiting(ui, busy)}>
						{busy ? W.saving : W.pictureSave}
					</Button>
				</div>
			</form>
			<StatusBox section="avatar" notice={ui.notices.avatar} />
		</Section>
	);
}

function PhoneSection({ ui, profile }: { ui: AccountUi; profile: AccountProfile }) {
	const busy = ui.busy === "phone";
	const asking = ui.confirming?.kind === "phone";
	const hasPhone = profile.phoneEnd !== null;
	return (
		<Section title={W.phoneHeading} intro={W.phoneIntro}>
			<p class="acct-phone-now">{profile.phoneEnd === null ? W.phoneNone : W.phoneEnds(profile.phoneEnd)}</p>
			{hasPhone &&
				(asking ? (
					<div class="acct-confirm" role="group" aria-label={W.phoneRemoveGroup}>
						<p>{W.phoneRemoveQuestion}</p>
						<div class="acct-actions">
							<Button onPress={ui.onRemovePhone} variant="primary">
								{W.yesRemove}
							</Button>
							<span data-acct-focus="keep:phone">
								<Button onPress={ui.onCancelRemovePhone} variant="secondary">
									{W.noKeep}
								</Button>
							</span>
						</div>
					</div>
				) : (
					<div class="acct-actions" data-acct-focus="remove:phone">
						<Button onPress={ui.onAskRemovePhone} variant="secondary" busy={busy} {...waiting(ui, busy)}>
							{W.phoneRemove}
						</Button>
					</div>
				))}
			<form
				class="acct-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSavePhone();
				}}
			>
				<div data-acct-focus="field:phone">
					<TextField
						label={W.phoneLabel}
						hint={W.phoneHint}
						value={ui.form.phone}
						onInput={(value) => {
							ui.onField("phone", value);
						}}
						inputMode="tel"
						autoComplete="tel"
						error={ui.errors.phone}
					/>
				</div>
				<div class="acct-actions">
					<Button submit busy={busy} {...waiting(ui, busy)}>
						{busy ? W.saving : W.phoneSave}
					</Button>
				</div>
			</form>
			<StatusBox section="phone" notice={ui.notices.phone} />
		</Section>
	);
}

function CardRow({ id, last4, ui }: { id: string; last4: string; ui: AccountUi }) {
	const asking = ui.confirming?.kind === "card" && ui.confirming.id === id;
	return (
		<li class="acct-card-row">
			<span class="acct-card-text">{W.cardEnding(last4)}</span>
			{asking ? (
				<div class="acct-confirm" role="group" aria-label={W.cardRemoveGroup(last4)}>
					<p>{W.cardRemoveQuestion(last4)}</p>
					<div class="acct-actions">
						<Button
							onPress={() => {
								ui.onRemoveCard(id);
							}}
							variant="primary"
						>
							{W.yesRemove}
						</Button>
						<span data-acct-focus={`keep:card:${id}`}>
							<Button
								onPress={() => {
									ui.onCancelRemoveCard(id);
								}}
								variant="secondary"
							>
								{W.noKeep}
							</Button>
						</span>
					</div>
				</div>
			) : (
				<span class="acct-actions" data-acct-focus={`remove:card:${id}`}>
					<Button
						onPress={() => {
							ui.onAskRemoveCard(id);
						}}
						variant="secondary"
						busy={ui.removingCard === id}
						{...waiting(ui, ui.removingCard === id)}
						label={W.cardRemoveLabel(last4)}
					>
						{W.cardRemove}
					</Button>
				</span>
			)}
		</li>
	);
}

function CardsSection({ ui, profile }: { ui: AccountUi; profile: AccountProfile }) {
	const busy = ui.busy === "card";
	return (
		<Section title={W.cardsHeading} intro={W.cardsIntro}>
			{profile.cards.length === 0 ? (
				<p class="acct-phone-now">{W.cardsNone}</p>
			) : (
				<ul class="acct-card-list">
					{profile.cards.map((card) => (
						<CardRow key={card.id} id={card.id} last4={card.last4} ui={ui} />
					))}
				</ul>
			)}
			<form
				class="acct-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onAddCard();
				}}
			>
				<div data-acct-focus="field:card">
					<TextField
						label={W.cardLabel}
						hint={W.cardHint}
						value={ui.form.card}
						onInput={(value) => {
							ui.onField("card", value);
						}}
						inputMode="numeric"
						autoComplete="off"
						error={ui.errors.card}
					/>
				</div>
				<div class="acct-actions">
					<Button submit busy={busy} {...waiting(ui, busy)}>
						{busy ? W.adding : W.cardAdd}
					</Button>
				</div>
			</form>
			<StatusBox section="card" notice={ui.notices.card} />
		</Section>
	);
}

export interface AccountDetailsViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The person's own details; none until they have loaded. */
	readonly profile: AccountProfile | undefined;
	/** Who this is, for the picture choices' initials badge (its colour follows the person's id). */
	readonly person: AvatarPerson;
	readonly ui: AccountUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The four sections (name, picture, phone, cards) from plain props, so `/gallery` and the tests can show every state. */
export function AccountDetailsView({
	state,
	message,
	profile,
	person,
	ui,
	focus,
	onRetry,
}: AccountDetailsViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-acct-focus]")).find(
			(el) => el.dataset["acctFocus"] === focus.id,
		);
		// The status box takes focus itself; a wrapper hands it to the field or button inside.
		(focus.id.startsWith("status:")
			? target
			: (target?.querySelector<HTMLElement>("input, select, button") ?? target)
		)?.focus();
	}, [focus.id, focus.seq]);
	return (
		<div class="acct-details" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && profile !== undefined && (
				<>
					<NameSection ui={ui} />
					<PictureSection ui={ui} person={{ ...person, name: profile.name }} />
					<PhoneSection ui={ui} profile={profile} />
					<CardsSection ui={ui} profile={profile} />
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function AccountDetailsBody({ ctrl, person }: { ctrl: AccountController; person: AvatarPerson }) {
	const state = ctrl.load.value;
	return (
		<AccountDetailsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			profile={state.kind === "ready" ? state.profile : undefined}
			person={person}
			focus={ctrl.focusTarget.value}
			ui={{
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				busy: ctrl.busy.value,
				confirming: ctrl.confirming.value,
				removingCard: ctrl.removingCard.value,
				notices: ctrl.notices.value,
				onField: ctrl.setField,
				onSaveName: () => {
					void ctrl.saveName();
				},
				onSaveAvatar: () => {
					void ctrl.saveAvatar();
				},
				onSavePhone: () => {
					void ctrl.savePhone();
				},
				onAskRemovePhone: ctrl.askRemovePhone,
				onCancelRemovePhone: ctrl.cancelRemovePhone,
				onRemovePhone: () => {
					void ctrl.removePhone();
				},
				onAddCard: () => {
					void ctrl.addCard();
				},
				onAskRemoveCard: ctrl.askRemoveCard,
				onCancelRemoveCard: ctrl.cancelRemoveCard,
				onRemoveCard: (id) => {
					void ctrl.removeCard(id);
				},
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/**
 * The person's own details, wired to a data source: reads them when it appears, and tells `onChanged` after each save so the
 * header and the "Signed in as" card show the new name and picture without a reload.
 */
export function AccountDetails({
	source,
	person,
	onChanged,
}: {
	source: DataSource;
	person: AvatarPerson;
	onChanged?: (profile: AccountProfile) => void;
}) {
	const [ctrl] = useState(() =>
		createAccountController(source, onChanged === undefined ? {} : { onChanged }),
	);
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return <AccountDetailsBody ctrl={ctrl} person={person} />;
}
