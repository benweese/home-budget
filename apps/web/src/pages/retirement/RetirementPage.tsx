/**
 * Retirement (MR-540 to MR-550): both people see what the household's savings and Social Security may make a month, as ranges in today's
 * dollars; only the admin types anything. Each person has a retirement age slider that moves the figures without saving. Every figure and
 * sentence about them is core's (`retirementPage`); the views below are drawn from plain props, so `/gallery` and the tests can show
 * every state.
 */

import {
	RETIREMENT_AGE_MAX,
	RETIREMENT_AGE_MIN,
	RETIREMENT_KIND_LABELS,
	RETIREMENT_PERSON_MAX_AGE,
	RETIREMENT_PERSON_MIN_AGE,
	RETIREMENT_ACCOUNT_KINDS,
	aprText,
	monthYearText,
	type CentsRange,
	type RetirementAccountKind,
	type RetirementAccountView,
	type RetirementPage as RetirementPageView,
	type RetirementPersonView,
} from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList, type SummaryItem } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createRetirementController,
	type FocusTarget,
	type Notice,
	type OpenForm,
	type RetirementController,
} from "./retirement-controller.ts";
import { FORM_ORDER } from "./retirement-form.ts";
import { RETIREMENT_WORDS as W } from "./retirement-words.ts";

const TRUSTEES_URL = "https://www.ssa.gov/oact/tr/2026/II_A_highlights.html";
const SSA_URL = "https://www.ssa.gov/myaccount/";
const RETURNS_URL =
	"https://am.jpmorgan.com/us/en/asset-management/adv/about-us/media/press-releases/jp-morgan-releases-2027-long-term-capital-market-assumptions/";
const WITHDRAWAL_URL =
	"https://www.morningstar.com/retirement/why-starting-safe-withdrawal-rates-are-looking-better-2027-retirees";

/** What the view shows besides the figures, and what a press does. */
export interface RetirementUi {
	readonly form: OpenForm | undefined;
	readonly saving: boolean;
	readonly notice: Notice | undefined;
	readonly confirmingRemove: string | undefined;
	readonly removing: string | undefined;
	readonly stale: boolean;
	readonly onAge: (personId: string, age: number) => void;
	readonly onSaveTarget: (personId: string) => void;
	readonly onProfile: (personId: string) => void;
	readonly onAddAccount: (personId: string) => void;
	readonly onEditAccount: (accountId: string) => void;
	readonly onBalance: (accountId: string) => void;
	readonly onEstimate: (personId: string) => void;
	readonly onAssumptions: () => void;
	readonly onField: RetirementController["setField"];
	readonly onKind: (kind: RetirementAccountKind) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	gone: "caution",
	stale: "caution",
	problem: "bad",
};

/** "$1.00 to $2.00": a range is always two figures and the word, never one figure. */
function Range({ range }: { range: CentsRange }) {
	return (
		<>
			<Money cents={range.lowCents} plain /> {W.to} <Money cents={range.highCents} plain />
		</>
	);
}

function Household({ view }: { view: RetirementPageView }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const { income, savings, notes } = view.household;
	const items: SummaryItem[] = [
		...(income === undefined
			? []
			: [
					{
						term: W.incomeTerm,
						value: (
							<>
								<Range range={income} /> {W.aMonth}
							</>
						),
					},
				]),
		...(savings === undefined ? [] : [{ term: W.savingsTerm, value: <Range range={savings} /> }]),
	];
	return (
		<section class="card retirement-household" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.householdHeading}</h2>
			{items.length > 0 && <SummaryList items={items} />}
			{notes.map((note) => (
				<p key={note} class="retirement-muted">
					{note}
				</p>
			))}
			<p class="retirement-muted">{W.notAdvice}</p>
		</section>
	);
}

/** The two typed monthly figures (an IRA has no employer one). */
function typedContributions(account: RetirementAccountView): SummaryItem[] {
	const monthly = (term: string, cents: number): SummaryItem => ({
		term,
		value: (
			<>
				<Money cents={cents} plain /> {W.aMonth}
			</>
		),
	});
	return [
		monthly(W.ownTerm, account.ownMonthlyCents),
		...(account.kind === "ira" ? [] : [monthly(W.employerTerm, account.employerMonthlyCents)]),
	];
}

/** The percents and salary, the admin's only, for reading (MR-593). */
function payItems({ pay }: RetirementAccountView): SummaryItem[] {
	if (pay === undefined) return [];
	const { ownPercentBp, employerPercentBp, salaryCents } = pay;
	return [
		...(ownPercentBp === undefined ? [] : [{ term: W.ownPercentTerm, value: aprText(ownPercentBp) }]),
		...(employerPercentBp === undefined
			? []
			: [{ term: W.employerPercentTerm, value: aprText(employerPercentBp) }]),
		...(salaryCents === undefined
			? []
			: [
					{
						term: W.salaryTerm,
						value: (
							<>
								<Money cents={salaryCents} plain /> {W.aYear}
							</>
						),
					},
				]),
	];
}

/** The newest lines the bank listed, so it can be seen what counts and what doesn't (MR-590). */
function BankLines({ name, lines }: { name: string; lines: RetirementAccountView["bankLines"] }) {
	return (
		<details class="retirement-lines">
			<summary>
				{W.bankLines(lines.length)}
				<span class="visually-hidden">{`, ${name}`}</span>
			</summary>
			<ul>
				{lines.map((line, i) => (
					<li key={`${String(i)}:${line.dayText}`}>
						<span>
							{line.dayText}: <Money cents={line.cents} flow />
						</span>
						<span>{line.text === "" ? W.noBankText : line.text}</span>
						<span class="retirement-muted">{line.counted ? W.counted : W.notCounted}</span>
					</li>
				))}
			</ul>
		</details>
	);
}

function AccountCard({
	account,
	canEdit,
	ui,
}: {
	account: RetirementAccountView;
	canEdit: boolean;
	ui: RetirementUi;
}) {
	const headingId = useId();
	const askId = useId();
	const confirming = ui.confirmingRemove === account.id;
	return (
		<li class="card retirement-account" aria-labelledby={headingId}>
			<h4 id={headingId} class="retirement-name">
				{account.name}
			</h4>
			<div class="retirement-chips">
				<Chip>{account.kindLabel}</Chip>
				{account.staleText !== "" && (
					<Chip tone="caution" icon="alert">
						{account.staleText}
					</Chip>
				)}
			</div>
			<SummaryList
				items={[
					...(account.balanceCents === undefined
						? []
						: [{ term: W.balanceTerm, value: <Money cents={account.balanceCents} plain /> }]),
					...(account.bankMonthlyCents === undefined
						? typedContributions(account)
						: [
								{
									term: W.goesInTerm,
									value: (
										<>
											<Money cents={account.bankMonthlyCents} plain /> {W.aMonth}, {W.fromBank}
										</>
									),
								},
							]),
					...(account.last4 === undefined ? [] : [{ term: W.lastFourTerm, value: account.last4 }]),
					...payItems(account),
				]}
			/>
			<p class="retirement-muted">{account.asOfText}</p>
			{account.linkText !== "" && <p class="retirement-muted">{account.linkText}</p>}
			{account.depositsText !== "" && <p class="retirement-muted">{account.depositsText}</p>}
			{account.bankLines.length > 0 && <BankLines name={account.name} lines={account.bankLines} />}
			{canEdit &&
				(confirming ? (
					<div class="retirement-confirm" role="group" aria-labelledby={askId}>
						<p>
							<strong id={askId}>{W.removeAsk(account.name)}</strong> {W.removeWords}
						</p>
						<div class="retirement-actions">
							<span data-retirement-focus={`keep:${account.id}`}>
								<Button
									variant="secondary"
									onPress={() => {
										ui.onCancelRemove(account.id);
									}}
								>
									{W.removeKeep}
								</Button>
							</span>
							<Button
								variant="danger"
								busy={ui.removing === account.id}
								onPress={() => {
									ui.onRemove(account.id);
								}}
							>
								{W.removeYes(account.name)}
							</Button>
						</div>
					</div>
				) : (
					<div class="retirement-actions">
						<span data-retirement-focus={`balance:${account.id}`}>
							<Button
								label={`${W.addBalance}: ${account.name}`}
								onPress={() => {
									ui.onBalance(account.id);
								}}
							>
								{W.addBalance}
							</Button>
						</span>
						<span data-retirement-focus={`edit:${account.id}`}>
							<Button
								variant="secondary"
								label={`${W.change} ${account.name}`}
								onPress={() => {
									ui.onEditAccount(account.id);
								}}
							>
								{W.change}
							</Button>
						</span>
						<span data-retirement-focus={`remove:${account.id}`}>
							<Button
								variant="secondary"
								label={`${W.remove} ${account.name}`}
								onPress={() => {
									ui.onAskRemove(account.id);
								}}
							>
								{W.remove}
							</Button>
						</span>
					</div>
				))}
		</li>
	);
}

/** The retirement age slider: a native range, labelled, saying the age and the month to a screen reader. */
function AgeSlider({
	person,
	canEdit,
	ui,
}: {
	person: RetirementPersonView;
	canEdit: boolean;
	ui: RetirementUi;
}) {
	const id = useId();
	return (
		<div class="retirement-slider">
			<label class="hb-label" for={id}>
				{W.sliderLabel(person.name)}
			</label>
			<input
				id={id}
				type="range"
				min={RETIREMENT_AGE_MIN}
				max={RETIREMENT_AGE_MAX}
				step={1}
				value={person.age}
				aria-valuetext={person.ageValueText}
				onInput={(event) => {
					ui.onAge(person.id, Number(event.currentTarget.value));
				}}
			/>
			<p class="retirement-when">{person.whenText}</p>
			{person.age !== person.targetAge && (
				<>
					<p class="retirement-muted">{W.targetNote(person.targetAge)}</p>
					{canEdit && (
						<div class="retirement-actions">
							<Button
								variant="secondary"
								busy={ui.saving}
								onPress={() => {
									ui.onSaveTarget(person.id);
								}}
							>
								{W.saveTarget(person.name, person.age)}
							</Button>
						</div>
					)}
				</>
			)}
		</div>
	);
}

function PersonSection({
	person,
	canEdit,
	ui,
}: {
	person: RetirementPersonView;
	canEdit: boolean;
	ui: RetirementUi;
}) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const accountsId = useId();
	const items: SummaryItem[] = [
		{ term: W.birthTerm, value: person.birthText },
		...(person.savings === undefined
			? []
			: [
					{ term: W.savingsLow, value: <Money cents={person.savings.lowCents} plain /> },
					{ term: W.savingsMiddle, value: <Money cents={person.savings.middleCents} plain /> },
					{ term: W.savingsHigh, value: <Money cents={person.savings.highCents} plain /> },
				]),
		...(person.fromSavings === undefined
			? []
			: [
					{
						term: W.fromSavingsTerm,
						value: (
							<>
								<Range range={person.fromSavings} /> {W.aMonth}
							</>
						),
					},
				]),
		...(person.socialSecurity === undefined
			? []
			: [
					{
						term: W.socialTerm,
						value: (
							<>
								<Range range={person.socialSecurity} /> {W.aMonth},{" "}
								{W.claimingAt(person.socialSecurity.claimAge)}
							</>
						),
					},
				]),
	];
	return (
		<section class="retirement-section" aria-labelledby={labelledBy} data-person={person.id}>
			<h2 id={headingId}>
				<AvatarName person={{ id: person.id, name: person.name, avatar: null }} />
			</h2>
			<div class="card retirement-figures">
				<AgeSlider person={person} canEdit={canEdit} ui={ui} />
				<h3>{W.incomeTerm}</h3>
				{person.income !== undefined && (
					<p class="retirement-headline">
						<Range range={person.income} /> {W.aMonth}
					</p>
				)}
				{person.incomeNote !== "" && <p class="retirement-muted">{person.incomeNote}</p>}
				<SummaryList items={items} />
				{person.savingsNote !== "" && <p class="retirement-muted">{person.savingsNote}</p>}
				{person.socialSecurityNote !== "" && <p class="retirement-muted">{person.socialSecurityNote}</p>}
				<p class="retirement-muted">{person.estimateText}</p>
				{person.warnings.map((warning) => (
					<p key={warning} class="retirement-warning">
						<Chip tone="caution" icon="alert">
							{warning}
						</Chip>
					</p>
				))}
				{canEdit && (
					<div class="retirement-actions">
						<span data-retirement-focus={`profile:${person.id}`}>
							<Button
								variant="secondary"
								onPress={() => {
									ui.onProfile(person.id);
								}}
							>
								{W.setBirthMonth(person.name)}
							</Button>
						</span>
						<span data-retirement-focus={`estimate:${person.id}`}>
							<Button
								variant="secondary"
								onPress={() => {
									ui.onEstimate(person.id);
								}}
							>
								{W.enterEstimate(person.name)}
							</Button>
						</span>
					</div>
				)}
			</div>
			<h3 id={accountsId}>{W.accountsHeading}</h3>
			{person.accounts.length === 0 ? (
				<p class="retirement-muted">{W.noAccounts}</p>
			) : (
				<ul class="retirement-list" aria-labelledby={accountsId}>
					{person.accounts.map((account) => (
						<AccountCard key={account.id} account={account} canEdit={canEdit} ui={ui} />
					))}
				</ul>
			)}
			{canEdit && (
				<div class="retirement-actions" data-retirement-focus={`add:${person.id}`}>
					<Button
						onPress={() => {
							ui.onAddAccount(person.id);
						}}
					>
						{W.addAccount(person.name)}
					</Button>
				</div>
			)}
		</section>
	);
}

function Assumptions({ view, ui }: { view: RetirementPageView; ui: RetirementUi }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="card retirement-assumptions" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.assumptionsHeading}</h2>
			<ul>
				{view.assumptionLines.map((line) => (
					<li key={line}>{line}</li>
				))}
			</ul>
			<p class="retirement-muted">{W.startingFigures}</p>
			<p>
				<a href={RETURNS_URL} target="_blank" rel="noopener noreferrer">
					{W.returnsLink}
				</a>
			</p>
			<p>
				<a href={WITHDRAWAL_URL} target="_blank" rel="noopener noreferrer">
					{W.withdrawalLink}
				</a>
			</p>
			<p>{view.limitsNote}</p>
			<p class="retirement-muted">{W.rothNote}</p>
			<p class="retirement-muted">{W.trustees}</p>
			<p>
				<a href={TRUSTEES_URL} target="_blank" rel="noopener noreferrer">
					{W.trusteesLink}
				</a>
			</p>
			<p>
				<a href={SSA_URL} target="_blank" rel="noopener noreferrer">
					{W.ssaLink}
				</a>
			</p>
			{view.canEdit && (
				<div class="retirement-actions" data-retirement-focus="assumptions">
					<Button variant="secondary" onPress={ui.onAssumptions}>
						{W.changeAssumptions}
					</Button>
				</div>
			)}
		</section>
	);
}

const MONTH_OPTIONS = [
	{ value: "", label: W.choose },
	...Array.from({ length: 12 }, (_, i) => {
		const value = String(i + 1).padStart(2, "0");
		return { value, label: monthYearText(`2000-${value}`).split(" ")[0] ?? value };
	}),
];

/** The years a birth month may be in: ages 16 to 100 this year. */
const yearOptions = (thisYear: number) => [
	{ value: "", label: W.choose },
	...Array.from({ length: RETIREMENT_PERSON_MAX_AGE - RETIREMENT_PERSON_MIN_AGE + 2 }, (_, i) => {
		const value = String(thisYear - RETIREMENT_PERSON_MIN_AGE - i);
		return { value, label: value };
	}),
];

const headingOf = (form: OpenForm, view: RetirementPageView): string => {
	const nameOf = (id: string): string => view.people.find((p) => p.id === id)?.name ?? "";
	const accountName = (id: string): string =>
		view.people.flatMap((p) => p.accounts).find((a) => a.id === id)?.name ?? "";
	switch (form.kind) {
		case "profile":
			return W.profileHeading(nameOf(form.personId));
		case "account":
			return form.accountId === undefined
				? W.accountNewHeading(nameOf(form.personId))
				: W.accountEditHeading(accountName(form.accountId));
		case "balance":
			return W.balanceHeading(accountName(form.accountId));
		case "estimate":
			return W.estimateHeading(nameOf(form.personId));
		default:
			return W.assumptionsFormHeading;
	}
};

/** The one open form, with each field's mistake on it and, from two on, a summary at the top. */
function FormView({
	form,
	view,
	thisYear,
	ui,
}: {
	form: OpenForm;
	view: RetirementPageView;
	thisYear: number;
	ui: RetirementUi;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const idOf = (field: string): string => `${titleId}-${field}`;
	const errors = form.errors;
	const items = FORM_ORDER[form.kind].flatMap((field) => {
		const message = errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	const text = (
		name: string,
		label: string,
		value: string,
		extra: {
			hint?: string;
			error?: string | undefined;
			inputMode?: "decimal" | "numeric";
			maxLength?: number;
		},
		field = name,
	) => (
		<div data-retirement-focus={`field:${field}`}>
			<TextField
				id={idOf(field)}
				label={label}
				value={value}
				onInput={(next) => {
					ui.onField(name, next);
				}}
				{...extra}
			/>
		</div>
	);
	return (
		<section class="card card--form retirement-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-retirement-focus="form-heading">
				{headingOf(form, view)}
			</h2>
			{form.kind === "profile" && <p class="retirement-muted">{W.profileHelp}</p>}
			{form.kind === "estimate" && <p class="retirement-muted">{W.estimateHelp}</p>}
			<form
				class="retirement-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-retirement-focus": "summary" }}
				/>
				{form.kind === "profile" && (
					<>
						<div data-retirement-focus="field:birthMonth">
							<SelectField
								id={idOf("birthMonth")}
								label={W.month}
								value={form.input.month}
								options={MONTH_OPTIONS}
								error={errors.birthMonth}
								onChange={(value) => {
									ui.onField("month", value);
								}}
							/>
						</div>
						<SelectField
							label={W.year}
							value={form.input.year}
							options={yearOptions(thisYear)}
							onChange={(value) => {
								ui.onField("year", value);
							}}
						/>
					</>
				)}
				{form.kind === "account" && (
					<>
						{text("name", W.accountName, form.input.name, {
							hint: W.accountNameHint,
							error: errors.name,
							maxLength: 60,
						})}
						<div data-retirement-focus="field:kind">
							<SelectField
								id={idOf("kind")}
								label={W.kind}
								value={form.input.kind}
								error={errors.kind}
								options={RETIREMENT_ACCOUNT_KINDS.map((kind) => ({
									value: kind,
									label: RETIREMENT_KIND_LABELS[kind],
								}))}
								onChange={(value) => {
									const kind = RETIREMENT_ACCOUNT_KINDS.find((k) => k === value);
									if (kind !== undefined) ui.onKind(kind);
								}}
							/>
						</div>
						{text("own", W.own, form.input.own, {
							hint: W.ownHint,
							error: errors.own,
							inputMode: "decimal",
						})}
						{form.input.kind === "workplace" &&
							text("employer", W.employer, form.input.employer, {
								hint: W.employerHint,
								error: errors.employer,
								inputMode: "decimal",
							})}
						{text("last4", W.last4, form.input.last4, {
							hint: W.last4Hint,
							error: errors.last4,
							inputMode: "numeric",
							maxLength: 4,
						})}
						{form.input.kind === "workplace" && (
							<>
								{text("ownPercent", W.ownPercent, form.input.ownPercent, {
									hint: W.payHint,
									error: errors.ownPercent,
									inputMode: "decimal",
								})}
								{text("employerPercent", W.employerPercent, form.input.employerPercent, {
									error: errors.employerPercent,
									inputMode: "decimal",
								})}
								{text("salary", W.salary, form.input.salary, {
									error: errors.salary,
									inputMode: "decimal",
								})}
							</>
						)}
						{form.accountId === undefined && (
							<>
								{text("balance", W.balanceOptional, form.input.balance, {
									error: errors.balance,
									inputMode: "decimal",
								})}
								<div data-retirement-focus="field:asOf">
									<DateField
										id={idOf("asOf")}
										label={W.asOf}
										value={form.input.asOf}
										error={errors.asOf}
										onInput={(value) => {
											ui.onField("asOf", value);
										}}
									/>
								</div>
							</>
						)}
					</>
				)}
				{form.kind === "balance" && (
					<>
						{text("balance", W.balance, form.input.balance, {
							error: errors.balance,
							inputMode: "decimal",
						})}
						<div data-retirement-focus="field:asOf">
							<DateField
								id={idOf("asOf")}
								label={W.asOf}
								value={form.input.asOf}
								error={errors.asOf}
								onInput={(value) => {
									ui.onField("asOf", value);
								}}
							/>
						</div>
					</>
				)}
				{form.kind === "estimate" && (
					<>
						{text("at62", W.at62, form.input.at62, { error: errors.at62, inputMode: "decimal" })}
						{text("at67", W.at67, form.input.at67, { error: errors.at67, inputMode: "decimal" })}
						{text("at70", W.at70, form.input.at70, { error: errors.at70, inputMode: "decimal" })}
					</>
				)}
				{form.kind === "assumptions" && (
					<>
						{text("growth", W.growth, form.input.growth, {
							hint: W.growthHint,
							error: errors.growth,
							inputMode: "decimal",
						})}
						{text("spread", W.spread, form.input.spread, {
							hint: W.spreadHint,
							error: errors.spread,
							inputMode: "decimal",
						})}
						{text("withdrawal", W.withdrawal, form.input.withdrawal, {
							hint: W.withdrawalHint,
							error: errors.withdrawal,
							inputMode: "decimal",
						})}
						{text("ssLow", W.ssLow, form.input.ssLow, {
							hint: W.ssLowHint,
							error: errors.ssLow,
							inputMode: "numeric",
						})}
					</>
				)}
				<div class="retirement-actions">
					<Button submit busy={ui.saving}>
						{W.save}
					</Button>
					<Button variant="secondary" onPress={ui.onCancel}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}

/** What the Retirement page is drawn from. */
export interface RetirementViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: RetirementPageView | undefined;
	/** This year, for the birth year choices. */
	readonly thisYear: number;
	readonly ui: RetirementUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function RetirementView({ state, message, view, thisYear, ui, focus, onRetry }: RetirementViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(
			root.current?.querySelectorAll<HTMLElement>("[data-retirement-focus]") ?? [],
		).find((el) => el.dataset["retirementFocus"] === name);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex") || target.tagName === "BUTTON" || target.tagName === "INPUT";
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const fallbacks = /^field:|^summary$/.test(focus.id) ? ["form-heading"] : ["status"];
		[focus.id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	return (
		<div class="retirement-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="retirement-notice-box" data-retirement-focus="status">
						{ui.notice !== undefined && (
							<NoticeBanner notice={ui.notice} tones={NOTICE_TONE} workingClass="retirement-muted" />
						)}
					</div>
					{ui.stale && (
						<div class="retirement-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{ui.form !== undefined && <FormView form={ui.form} view={view} thisYear={thisYear} ui={ui} />}
					<div class="retirement-main" hidden={ui.form !== undefined}>
						<p class="retirement-muted">{W.intro}</p>
						{!view.canEdit && <p class="retirement-muted">{W.memberNote}</p>}
						{view.reminder !== undefined && (
							<Banner tone="caution" title={view.reminder.title}>
								<p>{view.reminder.text}</p>
							</Banner>
						)}
						{view.empty && (
							<div class="card retirement-empty">
								<h2>{W.emptyTitle}</h2>
								<p>{view.canEdit ? W.emptyAdmin : W.emptyMember}</p>
							</div>
						)}
						{!view.empty && <Household view={view} />}
						{view.people.map((person) => (
							<PersonSection key={person.id} person={person} canEdit={view.canEdit} ui={ui} />
						))}
						<Assumptions view={view} ui={ui} />
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function RetirementBody({ ctrl }: { ctrl: RetirementController }) {
	const state = ctrl.load.value;
	const today = state.kind === "ready" ? state.response.snapshot.today : undefined;
	return (
		<RetirementView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			thisYear={Number(today?.slice(0, 4) ?? 0)}
			focus={ctrl.focusTarget.value}
			onRetry={() => {
				void ctrl.start();
			}}
			ui={{
				form: ctrl.form.value,
				saving: ctrl.saving.value,
				notice: ctrl.notice.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				removing: ctrl.removing.value,
				stale: ctrl.staleList.value,
				onAge: ctrl.setAge,
				onSaveTarget: (id) => {
					void ctrl.saveTarget(id);
				},
				onProfile: ctrl.openProfile,
				onAddAccount: ctrl.openAccountNew,
				onEditAccount: ctrl.openAccountEdit,
				onBalance: ctrl.openBalance,
				onEstimate: ctrl.openEstimate,
				onAssumptions: ctrl.openAssumptions,
				onField: ctrl.setField,
				onKind: ctrl.setKind,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onAskRemove: ctrl.askRemove,
				onCancelRemove: ctrl.cancelRemove,
				onRemove: (id) => {
					void ctrl.remove(id);
				},
				onRefresh: () => {
					void ctrl.refresh();
				},
			}}
		/>
	);
}

/** Retirement: both people read it; only the admin types anything. */
export function RetirementPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createRetirementController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="retirement">
			<h1 class="page-title">{W.title}</h1>
			<RetirementBody ctrl={ctrl} />
		</div>
	);
}
