import type { ChristmasPageView } from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	CHRISTMAS_TABS,
	createChristmasController,
	type ChristmasController,
	type FocusTarget,
	type Notice,
} from "./christmas-controller.ts";
import type { ChristmasUi } from "./christmas-ui.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";
import { Dashboard } from "./Dashboard.tsx";
import { BuyerFormView, Buyers } from "./Buyers.tsx";
import { EntryFormView } from "./EntryForm.tsx";
import { Cards, Plans } from "./Extras.tsx";
import { GiftFormView } from "./GiftForm.tsx";
import { ShopAndWrap, Wishlist } from "./Gifts.tsx";

export type { ChristmasUi } from "./christmas-ui.ts";

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	problem: "bad",
};

function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="christmas-working">{notice.title}</p>;
	return <Banner tone={tone} title={notice.title} />;
}

/** What the Christmas page is drawn from. */
export interface ChristmasViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: ChristmasPageView | undefined;
	readonly ui: ChristmasUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function ChristmasView({ state, message, view, ui, focus, onRetry }: ChristmasViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(
			root.current?.querySelectorAll<HTMLElement>("[data-christmas-focus]") ?? [],
		).find((el) => el.dataset["christmasFocus"] === name);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex") || target.tagName === "BUTTON" || target.tagName === "INPUT";
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id;
		const fallbacks = /^(edit|remove|keep|toggle):|^add$|^close/.test(id) ? ["add", "status"] : [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const covering = ui.form !== undefined || ui.entryForm !== undefined;
	const yearId = useId();
	return (
		<div class="christmas-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="christmas-notice-box" data-christmas-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{ui.stale && (
						<div class="christmas-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{ui.form !== undefined && <GiftFormView ui={ui} view={view} />}
					{ui.entryForm !== undefined && <EntryFormView ui={ui} view={view} />}
					{ui.buyerForm !== undefined && <BuyerFormView ui={ui} />}
					<div class="christmas-main" hidden={covering}>
						{view.yearOptions.length > 1 && (
							<div data-christmas-focus="year" class="christmas-year">
								<SelectField
									id={yearId}
									label={W.year}
									hint={W.yearHint}
									value={String(view.year)}
									options={view.yearOptions.map((o) => ({ value: String(o.year), label: o.label }))}
									onChange={(value) => {
										const next = view.yearOptions.find((o) => String(o.year) === value);
										if (next !== undefined) ui.onYear(next.year);
									}}
								/>
							</div>
						)}
						<div role="group" aria-label={W.sectionsLabel} class="christmas-tabs">
							{CHRISTMAS_TABS.map((tab) => (
								<Button
									key={tab}
									variant={ui.tab === tab ? "primary" : "secondary"}
									pressed={ui.tab === tab}
									onPress={() => {
										ui.onTab(tab);
									}}
								>
									{W.tabs[tab]}
								</Button>
							))}
						</div>
						{ui.tab === "dashboard" && <Dashboard view={view} ui={ui} />}
						{ui.tab === "wishlist" && <Wishlist view={view} ui={ui} />}
						{ui.tab === "shop" && <ShopAndWrap view={view} ui={ui} />}
						{ui.tab === "cards" && <Cards view={view} ui={ui} />}
						{ui.tab === "plans" && <Plans view={view} ui={ui} />}
						{ui.tab === "buyers" && <Buyers view={view} ui={ui} />}
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function ChristmasBody({ ctrl }: { ctrl: ChristmasController }) {
	const state = ctrl.load.value;
	return (
		<ChristmasView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				tab: ctrl.tab.value,
				person: ctrl.person.value,
				personForm: ctrl.personForm.value,
				form: ctrl.form.value,
				entryForm: ctrl.entryForm.value,
				budget: ctrl.budgetForm.value,
				buyerForm: ctrl.buyerForm.value,
				saving: ctrl.saving.value,
				notice: ctrl.notice.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				removing: ctrl.removing.value,
				toggling: ctrl.toggling.value,
				confirmingClose: ctrl.confirmingClose.value,
				closing: ctrl.closing.value,
				stale: ctrl.staleList.value,
				onYear: (year) => {
					void ctrl.pickYear(year);
				},
				onTab: ctrl.pickTab,
				onPerson: ctrl.pickPerson,
				onPersonName: ctrl.setPersonName,
				onAddPerson: () => {
					void ctrl.addPerson();
				},
				onAddEntry: ctrl.openAddEntry,
				onEditEntry: ctrl.openEditEntry,
				onEntryInput: ctrl.setEntryInput,
				onSaveEntry: () => {
					void ctrl.saveEntry();
				},
				onCancelEntry: ctrl.cancelEntry,
				onTickEntry: (list, id, on) => {
					void ctrl.tickEntry(list, id, on);
				},
				onRemoveEntry: (list, id) => {
					void ctrl.removeEntry(list, id);
				},
				onAddBuyer: ctrl.openAddBuyer,
				onEditBuyer: ctrl.openEditBuyer,
				onBuyerInput: ctrl.setBuyerInput,
				onSaveBuyer: () => {
					void ctrl.saveBuyer();
				},
				onCancelBuyer: ctrl.cancelBuyer,
				onBuyerRemoved: (id, removed) => {
					void ctrl.setBuyerRemoved(id, removed);
				},
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onTick: (id, box, on) => {
					void ctrl.tick(id, box, on);
				},
				onAskRemove: ctrl.askRemove,
				onCancelRemove: ctrl.cancelRemove,
				onRemove: (id) => {
					void ctrl.remove(id);
				},
				onBudgetBuyer: ctrl.setBudgetBuyer,
				onBudgetAmount: ctrl.setBudgetAmount,
				onSaveBudget: () => {
					void ctrl.saveBudget();
				},
				onAskClose: ctrl.askClose,
				onCancelClose: ctrl.cancelClose,
				onClose: () => {
					void ctrl.close();
				},
				onRefresh: () => {
					void ctrl.refresh();
				},
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/** Christmas: both people read and write it; the admin closes a year. The season comes from the data source and every figure and sentence from core. */
export function ChristmasPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createChristmasController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="christmas">
			<h1 class="page-title">{W.title}</h1>
			<img class="christmas-bob" src="/brand/bob-christmas.png" alt="" width="286" height="416" />
			<p class="christmas-muted">{W.intro}</p>
			<ChristmasBody ctrl={ctrl} />
		</div>
	);
}
