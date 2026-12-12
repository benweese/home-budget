import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	PAY_REPEATS,
	STARTER_ENVELOPES,
	setupStepTitle,
	setupStepWords,
	type SetupStepId,
	type SetupStepView,
} from "@home-budget/core";
import { AppLink } from "../../components/AppLink.tsx";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import { ConnectionPanel, uiOf as bankUiOf } from "../settings/SettingsPage.tsx";
import { createSetupController, type SetupFocus } from "./setup-controller.ts";
import { modelOf, uiOf, type SetupFieldView, type SetupModel, type SetupUi } from "./setup-model.ts";
import { SETUP_WORDS as W } from "./setup-words.ts";

/** The id of a field of this copy of the wizard (`useId` makes the gallery's copies differ). */
const fieldId = (base: string, name: string): string => `${base}-${name}`;

/** One status box before it has words, so a save is announced. It takes focus after a save. */
function Status({ model }: { model: SetupModel }) {
	const notice = model.notice;
	return (
		<div tabIndex={-1} role="status" class="setup-status" data-setup-focus="status">
			{notice?.kind === "working" && <p class="setup-working">{notice.title}</p>}
			{notice !== undefined && notice.kind !== "working" && (
				<Banner
					tone={notice.kind === "saved" ? "good" : notice.kind === "problem" ? "caution" : "info"}
					title={notice.title}
				>
					{notice.lines.map((line) => (
						<p key={line}>{line}</p>
					))}
				</Banner>
			)}
			{model.stale && <p class="setup-stale">{W.staleList}</p>}
		</div>
	);
}

/** The list of steps with a word for each state (never only a mark). */
function Checklist({ model, ui, current }: { model: SetupModel; ui: SetupUi; current?: SetupStepId }) {
	const titleId = useId();
	const labelled = useLabelledBy(titleId);
	return (
		<section class="setup-list" aria-labelledby={labelled}>
			<h3 id={titleId}>{W.checklistHeading}</h3>
			<p>{model.progress.words}</p>
			<ol class="setup-steps">
				{model.progress.steps.map((s: SetupStepView) => (
					<li
						key={s.id}
						class={`setup-step setup-step--${s.state}`}
						aria-current={s.id === current ? "step" : undefined}
					>
						<div class="setup-step-head">
							<Icon name={s.state === "done" ? "check" : s.state === "attention" ? "alert" : "info"} />
							<strong>{`${String(s.number)}. ${s.title}`}</strong>
							<span class="setup-state">{s.stateWords}</span>
						</div>
						<p>{s.summary}</p>
						{s.id !== current && (
							<Button
								variant="secondary"
								label={W.goToStep(s.state === "done" ? "Review" : "Open", s.number, s.title)}
								onPress={() => {
									ui.onGo(s.id);
								}}
							>
								{s.state === "done" ? "Review" : "Open"}
							</Button>
						)}
					</li>
				))}
			</ol>
		</section>
	);
}

/** Back, and Next (or Skip for now while the step is still to do). */
function StepNav({ model, ui, step }: { model: SetupModel; ui: SetupUi; step: SetupStepId }) {
	const view = model.progress.steps.find((s) => s.id === step);
	const done = view?.state === "done";
	return (
		<div class="setup-nav">
			{step !== "welcome" && (
				<Button variant="secondary" onPress={ui.onBack}>
					{W.back}
				</Button>
			)}
			<Button variant="secondary" onPress={ui.onNext}>
				{done ? W.next : W.skip}
			</Button>
		</div>
	);
}

function FieldFor({
	view,
	base,
	ui,
	hint,
}: {
	view: SetupFieldView;
	base: string;
	ui: SetupUi;
	hint?: string;
}) {
	const { field } = view;
	const id = fieldId(base, `set-${field.key}`);
	const label = field.required ? field.label : `${field.label} (optional)`;
	const help = [hint ?? field.hint, field.key === "admin_phone" ? "" : W.settingsNow(field.now)]
		.filter((x) => x !== "")
		.join(" ");
	if (field.type === "choice" || field.type === "person") {
		const none = { value: "", label: W.settingsPersonNone };
		return (
			<SelectField
				id={id}
				label={label}
				value={view.value}
				options={[none, ...field.choices]}
				onChange={(v) => {
					ui.onSetting(field.key, v);
				}}
				hint={help}
				error={view.error}
			/>
		);
	}
	return (
		<TextField
			id={id}
			label={label}
			value={view.value}
			onInput={(v) => {
				ui.onSetting(field.key, v);
			}}
			hint={help}
			error={view.error}
			autoComplete="off"
			{...(field.type === "cents" ? { inputMode: "decimal" as const } : {})}
			{...(field.type === "discord-user" ? { inputMode: "numeric" as const } : {})}
		/>
	);
}

function WelcomeStep({ model, ui, base }: { model: SetupModel; ui: SetupUi; base: string }) {
	const phone = model.phone;
	const id = fieldId(base, "set-admin_phone");
	return (
		<>
			<p>{W.welcomeBody}</p>
			<Checklist model={model} ui={ui} current="welcome" />
			<section class="setup-block">
				<h3>{W.peopleHeading}</h3>
				<p>{W.peopleBody}</p>
				{model.people.length === 0 ? (
					<p>{W.peopleNone}</p>
				) : (
					<ul class="setup-people">
						{model.people.map((p) => (
							<li key={p.id}>
								<AvatarName person={{ id: p.id, name: p.name, avatar: p.avatar }}>
									{p.you ? W.peopleYou(p.name) : p.name}
								</AvatarName>
							</li>
						))}
					</ul>
				)}
				<p>{W.phoneAccountNote}</p>
			</section>
			<form
				class="setup-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSavePhoneNext();
				}}
			>
				<h3>{W.phoneHeading}</h3>
				<p>{W.phoneBody}</p>
				<p>{W.phoneNow(phone.field.now)}</p>
				<TextField
					id={id}
					label={phone.field.label}
					value={phone.value}
					onInput={ui.onPhone}
					hint={W.phoneHint}
					error={phone.error}
					inputMode="tel"
					autoComplete="off"
				/>
				<div class="setup-nav">
					<Button submit busy={model.saving} label={W.saveNext}>
						{model.saving ? W.saving : W.saveNext}
					</Button>
					<Button variant="secondary" onPress={ui.onNext}>
						{W.skip}
					</Button>
				</div>
			</form>
		</>
	);
}

function BankStep({ model, ui }: { model: SetupModel; ui: SetupUi }) {
	const { bank } = model;
	return (
		<>
			<p>{W.bankBody}</p>
			{bank.status === undefined ? (
				<LoadStatus
					state={bank.error === undefined ? "loading" : "error"}
					title={W.loadErrorTitle}
					message={bank.error ?? ""}
					onRetry={bank.onRetry}
				/>
			) : (
				<ConnectionPanel status={bank.status} ui={bank.ui} focus={bank.focus} level={3} />
			)}
			{bank.status?.connected === true ? <p>{W.bankDone}</p> : <p>{W.bankLater}</p>}
			<StepNav model={model} ui={ui} step="bank" />
		</>
	);
}

function PaydaysStep({ model, ui, base }: { model: SetupModel; ui: SetupUi; base: string }) {
	const { input, errors } = model.payday;
	const items = (["who", "repeat", "next", "amount"] as const)
		.filter((f) => errors[f] !== undefined)
		.map((f) => ({ key: f, fieldId: fieldId(base, `payday-${f}`), message: errors[f] ?? "" }));
	return (
		<>
			<p>{W.paydaysBody}</p>
			<section class="setup-block">
				<h3>{W.paydaysListHeading}</h3>
				{model.paychecks.length === 0 ? (
					<p>{W.paydaysNone}</p>
				) : (
					<ul class="setup-paychecks">
						{model.paychecks.map((p) => (
							<li key={p.id}>
								<strong>{p.name}</strong>: {p.words}, <Money cents={p.amountCents} flow />
							</li>
						))}
					</ul>
				)}
			</section>
			<form
				class="setup-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onAddPayday();
				}}
			>
				<h3>{W.paydayFormHeading}</h3>
				<ErrorSummary
					items={items}
					level={4}
					onPick={(key) => ui.onPick(`field:payday-${key}`)}
					focusAttrs={{ "data-setup-focus": "summary" }}
				/>
				<SelectField
					id={fieldId(base, "payday-who")}
					label={W.paydayWho}
					value={input.who}
					options={[
						{ value: "", label: W.paydayWhoPick },
						...model.choices.map((c) => ({ value: c.value, label: c.label })),
					]}
					onChange={(v) => {
						ui.onPayday("who", v);
					}}
					error={errors.who}
				/>
				<SelectField
					id={fieldId(base, "payday-repeat")}
					label={W.paydayRepeat}
					value={input.repeat}
					options={PAY_REPEATS.map((r) => ({ value: r.value, label: r.label }))}
					onChange={(v) => {
						ui.onPayday("repeat", v);
					}}
					error={errors.repeat}
				/>
				<DateField
					id={fieldId(base, "payday-next")}
					label={W.paydayNext}
					value={input.next}
					onInput={(v) => {
						ui.onPayday("next", v);
					}}
					hint={W.paydayNextHint}
					error={errors.next}
				/>
				<TextField
					id={fieldId(base, "payday-amount")}
					label={W.paydayAmount}
					value={input.amount}
					onInput={(v) => {
						ui.onPayday("amount", v);
					}}
					hint={W.paydayAmountHint}
					error={errors.amount}
					inputMode="decimal"
					autoComplete="off"
				/>
				<CheckboxField
					label={W.paydayMortgage}
					hint={W.paydayMortgageHint}
					checked={input.mortgage}
					onChange={(v) => {
						ui.onPayday("mortgage", v);
					}}
				/>
				<div class="setup-nav">
					<Button submit busy={model.saving} label={W.paydayAdd}>
						{model.saving ? W.saving : W.paydayAdd}
					</Button>
				</div>
			</form>
			<StepNav model={model} ui={ui} step="paydays" />
		</>
	);
}

function EnvelopesStep({ model, ui, base }: { model: SetupModel; ui: SetupUi; base: string }) {
	const { input, errors } = model.envelope;
	const weeklyItems = model.weekly
		.filter((r) => r.error !== undefined)
		.map((r) => ({ key: r.id, fieldId: fieldId(base, `weekly-${r.id}`), message: r.error ?? "" }));
	const customItems = (["name", "total", "last"] as const)
		.filter((f) => errors[f] !== undefined)
		.map((f) => ({ key: f, fieldId: fieldId(base, `env-${f}`), message: errors[f] ?? "" }));
	return (
		<>
			<p>{W.envelopesBody}</p>
			<form
				class="setup-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveWeekly();
				}}
			>
				<h3>{W.weeklyHeading}</h3>
				{model.weekly.length === 0 ? (
					<p>{W.weeklyNoneListed}</p>
				) : (
					<>
						<ErrorSummary
							items={weeklyItems}
							level={4}
							onPick={(key) => ui.onPick(`field:weekly-${key}`)}
							focusAttrs={{ "data-setup-focus": "summary" }}
						/>
						{model.weekly.map((row) => (
							<TextField
								key={row.id}
								id={fieldId(base, `weekly-${row.id}`)}
								label={W.weeklyLabel(row.name)}
								value={row.value}
								onInput={(v) => {
									ui.onWeekly(row.id, v);
								}}
								hint={W.weeklyHint}
								error={row.error}
								inputMode="decimal"
								autoComplete="off"
							/>
						))}
						<p class="setup-now">
							{model.weekly.map((row) => (
								<span key={row.id} class="setup-now-row">
									{row.name}: {row.cents === null ? W.weeklyNone : <Money cents={row.cents} plain />}
								</span>
							))}
						</p>
						<div class="setup-nav">
							<Button submit busy={model.saving} label={W.weeklySave}>
								{model.saving ? W.saving : W.weeklySave}
							</Button>
						</div>
					</>
				)}
			</form>
			<form
				class="setup-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onAddEnvelope();
				}}
			>
				<h3>{W.customHeading}</h3>
				<p>{W.customBody}</p>
				<p>{W.customCount(model.customCount)}</p>
				<p id={fieldId(base, "starters")}>{W.customStarters}</p>
				<ul class="setup-starters" aria-labelledby={fieldId(base, "starters")}>
					{STARTER_ENVELOPES.map((s) => (
						<li key={s.name}>
							<Button
								variant="secondary"
								label={W.customStarter(s.name)}
								onPress={() => {
									ui.onStarter(s.name);
								}}
							>
								{s.name}
							</Button>
						</li>
					))}
				</ul>
				<ErrorSummary
					items={customItems}
					level={4}
					onPick={(key) => ui.onPick(`field:env-${key}`)}
					focusAttrs={{ "data-setup-focus": "summary" }}
				/>
				<TextField
					id={fieldId(base, "env-name")}
					label={W.customName}
					value={input.name}
					onInput={(v) => {
						ui.onEnvelope("name", v);
					}}
					error={errors.name}
					autoComplete="off"
				/>
				<TextField
					id={fieldId(base, "env-total")}
					label={W.customTotal}
					value={input.total}
					onInput={(v) => {
						ui.onEnvelope("total", v);
					}}
					hint={W.customTotalHint}
					error={errors.total}
					inputMode="decimal"
					autoComplete="off"
				/>
				<DateField
					id={fieldId(base, "env-last")}
					label={W.customLast}
					value={input.last}
					onInput={(v) => {
						ui.onEnvelope("last", v);
					}}
					error={errors.last}
				/>
				<CheckboxField
					label={W.customPrivate}
					hint={W.customPrivateHint}
					checked={input.private}
					onChange={(v) => {
						ui.onEnvelope("private", v);
					}}
				/>
				<div class="setup-nav">
					<Button submit busy={model.saving} label={W.customAdd}>
						{model.saving ? W.saving : W.customAdd}
					</Button>
				</div>
			</form>
			<StepNav model={model} ui={ui} step="envelopes" />
		</>
	);
}

function SettingsStep({ model, ui, base }: { model: SetupModel; ui: SetupUi; base: string }) {
	const required = model.settings.filter((s) => s.field.required);
	const optional = model.settings.filter((s) => !s.field.required);
	const items = model.settings
		.filter((s) => s.error !== undefined)
		.map((s) => ({ key: s.field.key, fieldId: fieldId(base, `set-${s.field.key}`), message: s.error ?? "" }));
	return (
		<>
			<p>{W.settingsBody}</p>
			<form
				class="setup-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveSettingsNext();
				}}
			>
				<ErrorSummary
					items={items}
					level={4}
					onPick={(key) => ui.onPick(`field:set-${key}`)}
					focusAttrs={{ "data-setup-focus": "summary" }}
				/>
				<h3>{W.settingsRequiredHeading}</h3>
				{required.map((s) => (
					<FieldFor
						key={s.field.key}
						view={s}
						base={base}
						ui={ui}
						{...(s.field.key === "escrow" ? { hint: W.settingsEscrowHint } : {})}
					/>
				))}
				<h3>{W.settingsOptionalHeading}</h3>
				{optional.map((s) => (
					<FieldFor key={s.field.key} view={s} base={base} ui={ui} />
				))}
				<div class="setup-nav">
					<Button variant="secondary" onPress={ui.onBack}>
						{W.back}
					</Button>
					<Button submit busy={model.saving} label={W.saveNext}>
						{model.saving ? W.saving : W.saveNext}
					</Button>
					<Button variant="secondary" onPress={ui.onNext}>
						{W.skip}
					</Button>
				</div>
			</form>
		</>
	);
}

function DoneStep({ model, ui }: { model: SetupModel; ui: SetupUi }) {
	return (
		<>
			<p>{model.progress.complete ? W.doneComplete : W.doneIncomplete}</p>
			{model.otherMissing.length > 0 && <p>{W.doneOtherSettings(model.otherMissing)}</p>}
			<Checklist model={model} ui={ui} current="done" />
			<section class="setup-block">
				<h3>{W.linksHeading}</h3>
				<ul class="setup-links">
					<li>
						<AppLink href={PATHS.spend} class="hb-button hb-button--primary hb-link-button">
							{W.linkSpend}
						</AppLink>
					</li>
					<li>
						<AppLink href={PATHS.ledger} class="hb-button hb-button--secondary hb-link-button">
							{W.linkLedger}
						</AppLink>
					</li>
				</ul>
			</section>
			<div class="setup-nav">
				<Button variant="secondary" onPress={ui.onBack}>
					{W.back}
				</Button>
			</div>
		</>
	);
}

export interface SetupViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly model: SetupModel | undefined;
	readonly ui: SetupUi;
	readonly focus: SetupFocus;
	readonly onRetry: () => void;
}

/** The wizard from plain props, so `/gallery` and the tests can draw every step and state. */
export function SetupView({ state, message, model, ui, focus, onRetry }: SetupViewProps) {
	const base = useId();
	const titleId = useId();
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const named = focus.id.startsWith("field:")
			? document.getElementById(fieldId(base, focus.id.slice("field:".length)))
			: root.current.querySelector<HTMLElement>(`[data-setup-focus="${focus.id}"]`);
		named?.focus();
	}, [focus.id, focus.seq, base]);
	const step = model?.step;
	return (
		<div ref={root} class="setup" aria-labelledby={useLabelledBy(titleId)} role="region">
			<h1 id={titleId} class="page-title">
				{W.title}
			</h1>
			{model === undefined && (
				<LoadStatus
					state={state === "ready" ? "loading" : state}
					title={W.loadErrorTitle}
					message={message}
					onRetry={onRetry}
				/>
			)}
			{model !== undefined && step !== undefined && (
				<div class="card setup-card">
					<p class="setup-where">{`${setupStepWords(step)}. ${model.progress.words}`}</p>
					<h2 tabIndex={-1} data-setup-focus="heading" class="setup-heading">
						{setupStepTitle(step)}
					</h2>
					<Status model={model} />
					{step === "welcome" && <WelcomeStep model={model} ui={ui} base={base} />}
					{step === "bank" && <BankStep model={model} ui={ui} />}
					{step === "paydays" && <PaydaysStep model={model} ui={ui} base={base} />}
					{step === "envelopes" && <EnvelopesStep model={model} ui={ui} base={base} />}
					{step === "settings" && <SettingsStep model={model} ui={ui} base={base} />}
					{step === "done" && <DoneStep model={model} ui={ui} />}
				</div>
			)}
		</div>
	);
}

function AdminSetup({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createSetupController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	const load = ctrl.load.value;
	const bankUi = bankUiOf(ctrl.bank);
	const model = modelOf(ctrl, bankUi);
	return (
		<SetupView
			state={load.kind}
			message={load.kind === "error" ? load.message : ""}
			model={model}
			ui={uiOf(ctrl)}
			focus={ctrl.focus.value}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/**
 * Household setup: the admin's guided first run. A Member gets a plain "This page is for the admin" note and none of the data is
 * read.
 */
export function SetupPage({ role, source }: { role: Role; source: DataSource }) {
	return role === "admin" ? <AdminSetup source={source} /> : <NotForYou />;
}

/** What anyone but the admin is shown: a plain note, and nothing of the household's data. */
export function NotForYou() {
	return (
		<div class="route-note">
			<h1 class="page-title">{W.forAdminTitle}</h1>
			<p>{W.forAdminBody}</p>
		</div>
	);
}
