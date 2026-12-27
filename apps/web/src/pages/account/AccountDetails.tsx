import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	avatarChoices,
	avatarColourChoices,
	type AccountField,
	type AccountProfile,
} from "@home-budget/core";
import { Avatar, AvatarName } from "../../components/Avatar.tsx";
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
	type FormTextField,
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
	readonly onField: (field: FormTextField, value: string) => void;
	readonly onSaveName: () => void;
	readonly onSaveAvatar: () => void;
	/** Whether the icon, colour or picture differs from what is saved (Cancel is offered only then). */
	readonly dirtyAvatar: boolean;
	readonly onPickPicture: (file: File) => void;
	readonly onRemovePicture: () => void;
	readonly onCancelAvatar: () => void;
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

function PictureSection({
	ui,
	person,
	profile,
}: {
	ui: AccountUi;
	person: AvatarPerson;
	profile: AccountProfile;
}) {
	const busy = ui.busy === "avatar";
	const draft = ui.form.picture;
	const reading = draft.kind === "reading";
	const dirty = ui.dirtyAvatar;
	const uploadId = useId();
	const hintId = `${uploadId}-hint`;
	const picture = draft.kind === "new" ? draft.url : draft.kind === "remove" ? null : profile.picture;
	// What the form says now: the icon and colour picked (a value that isn't one falls back to the saved ones), and the picture the
	// form would leave: this is also what the preview and every choice's little badge draw.
	const icon = avatarChoices().find((choice) => choice.value === ui.form.avatar)?.key ?? null;
	const colour = avatarColourChoices().find((choice) => choice.value === ui.form.colour)?.value ?? null;
	const now: AvatarPerson = { ...person, name: profile.name, avatar: icon, colour, picture: null };
	const colours = avatarColourChoices().map((choice) => ({
		value: choice.value,
		label: choice.label,
		adornment: <Avatar person={{ ...now, colour: choice.value }} />,
	}));
	const icons = avatarChoices().map((choice) => ({
		value: choice.value,
		label: choice.label,
		adornment: <Avatar person={{ ...now, avatar: choice.key }} />,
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
				<div class="acct-preview">
					<span class="hb-label">{W.previewLabel}</span>
					<AvatarName person={{ ...now, picture }}>{W.previewNote(profile.name)}</AvatarName>
					{picture !== null && <p class="acct-note">{W.uploadReplaces}</p>}
				</div>
				<div data-acct-focus="field:avatar">
					<ChoiceField
						legend={W.colourLegend}
						value={ui.form.colour}
						options={colours}
						onChange={(value) => {
							ui.onField("colour", value);
						}}
					/>
				</div>
				<ChoiceField
					legend={W.pictureLegend}
					value={ui.form.avatar}
					options={icons}
					onChange={(value) => {
						ui.onField("avatar", value);
					}}
				/>
				<div class="hb-field" data-acct-focus="field:upload">
					<label class="hb-label" for={uploadId}>
						{W.uploadLabel}
					</label>
					<input
						id={uploadId}
						class="hb-input acct-file"
						type="file"
						accept="image/jpeg,image/png,image/webp"
						aria-describedby={hintId}
						aria-invalid={ui.errors.avatar === undefined ? undefined : "true"}
						onChange={(event) => {
							const input = event.currentTarget;
							const file = input.files?.item(0);
							// Cleared so the same file can be picked again after a mistake.
							if (file !== null && file !== undefined) {
								ui.onPickPicture(file);
								input.value = "";
							}
						}}
					/>
					<p class="hb-hint" id={hintId}>
						{W.uploadHint}
					</p>
				</div>
				{ui.errors.avatar !== undefined && <Banner tone="caution" title={ui.errors.avatar} />}
				<div class="acct-actions">
					<Button submit busy={busy} {...waiting(ui, busy)}>
						{busy ? W.saving : W.pictureSave}
					</Button>
					{dirty && (
						<Button onPress={ui.onCancelAvatar} variant="secondary" {...waiting(ui, false)}>
							{W.cancel}
						</Button>
					)}
					{picture !== null && (
						<Button
							onPress={ui.onRemovePicture}
							variant="secondary"
							{...(reading ? { unavailableReason: W.uploadReading } : waiting(ui, false))}
						>
							{W.removePicture}
						</Button>
					)}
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

/** Everything the Account page's own-details sections are drawn from, so any state can be shown without data. */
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
					<PictureSection ui={ui} person={person} profile={profile} />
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
				dirtyAvatar: ctrl.avatarDirty(),
				onPickPicture: (file) => {
					void ctrl.pickPicture(file);
				},
				onRemovePicture: ctrl.removePicture,
				onCancelAvatar: ctrl.cancelAvatar,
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
 * header and the name-and-role card show the new name and picture without a reload.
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
		createAccountController(source, {
			personId: person.id,
			...(onChanged === undefined ? {} : { onChanged }),
		}),
	);
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return <AccountDetailsBody ctrl={ctrl} person={person} />;
}
