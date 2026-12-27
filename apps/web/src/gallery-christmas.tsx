/**
 * The Christmas page's states for `/gallery`: each is the pure `ChristmasView` on the made-up household's season (read through core's own
 * view model, so the words are the real ones), with the form and the notices set by hand. Kept out of `Gallery.tsx` so that file stays a
 * list. Nothing here is real data.
 */

import {
	christmasBlankForm,
	christmasEntryBlank,
	christmasPage,
	parseIsoDate,
	builtInChristmasBuyers,
	type ChristmasBuyer,
	type ChristmasBuyerInfo,
	type ChristmasData,
	type ChristmasGift,
	type ChristmasPageView,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { BudgetForm, ChristmasForm } from "./pages/christmas/christmas-controller.ts";
import { ChristmasView, type ChristmasUi } from "./pages/christmas/ChristmasPage.tsx";
import { CHRISTMAS_WORDS as W } from "./pages/christmas/christmas-words.ts";

const none = (): void => undefined;
const FOCUS = { id: "status", seq: 0 } as const;
const NO_BUDGET: BudgetForm = { buyer: "", amountText: "" };

const ui = (over: Partial<ChristmasUi> = {}): ChristmasUi => ({
	tab: "dashboard",
	person: "",
	personForm: { name: "" },
	onTab: none,
	onPerson: none,
	onPersonName: none,
	onAddPerson: none,
	entryForm: undefined,
	buyerForm: undefined,
	onAddEntry: none,
	onEditEntry: none,
	onEntryInput: none,
	onSaveEntry: none,
	onCancelEntry: none,
	onTickEntry: none,
	onRemoveEntry: none,
	form: undefined,
	budget: NO_BUDGET,
	saving: false,
	notice: undefined,
	confirmingRemove: undefined,
	removing: undefined,
	toggling: undefined,
	confirmingClose: false,
	closing: false,
	stale: false,
	onAddBuyer: none,
	onEditBuyer: none,
	onBuyerInput: none,
	onSaveBuyer: none,
	onCancelBuyer: none,
	onBuyerRemoved: none,
	onYear: none,
	onAdd: none,
	onEdit: none,
	onField: none,
	onSave: none,
	onCancel: none,
	onGoToField: none,
	onTick: none,
	onAskRemove: none,
	onCancelRemove: none,
	onRemove: none,
	onBudgetBuyer: none,
	onBudgetAmount: none,
	onSaveBudget: none,
	onAskClose: none,
	onCancelClose: none,
	onClose: none,
	onRefresh: none,
	...over,
});

type ChristmasScenario = "list" | "empty" | "over" | "closed" | "tagged" | "removed";

const gift = (
	id: string,
	recipient: string,
	item: string,
	buyer: ChristmasBuyer,
	plannedCents: number,
	extra: Partial<Omit<ChristmasGift, "buyer" | "plannedCents">> = {},
): ChristmasGift => ({
	id,
	year: 2026,
	recipient,
	item,
	buyer,
	plannedCents,
	links: [],
	wrapped: false,
	sent: false,
	archived: false,
	...extra,
});

/** The buyers a season shows: the built-in four; renamed and tagged, or with two removed. */
function buyersOf(scenario: ChristmasScenario, role: "admin" | "member"): ChristmasBuyerInfo[] {
	return builtInChristmasBuyers().map((b) => ({
		...b,
		...(scenario === "tagged" && b.id === "fund" ? { name: "Uncle Fester" } : {}),
		...(scenario === "tagged" && role === "admin" ? { tag: b.id.replace("_", "-") } : {}),
		archived: scenario === "removed" && (b.id === "santa" || b.id === "secret_santa"),
	}));
}

/** The made-up household's season (kept here, not read from the mocks package, so the real build never carries the demo's data). */
const seasonOf = (scenario: ChristmasScenario, role: "admin" | "member"): ChristmasData => {
	const bought = (day: string) => parseIsoDate(`2026-${day}`);
	const gifts: ChristmasGift[] =
		scenario === "empty"
			? []
			: [
					gift("g1", "Wednesday", "Crossbow kit", "santa", 8_000, {
						purchasedOn: bought("11-27"),
						actualCents: 7_500,
						wrapped: true,
						store: "Curio Toy Shop",
					}),
					gift("g2", "Wednesday", "Black velvet cloak", "santa", 6_000, {
						links: ["https://example.com/cloak", "https://example.org/cloak-second-shop"],
						note: "Size small, hooded",
					}),
					gift("g3", "Pugsley", "Chess set", "family", 4_000, { purchasedOn: bought("11-28") }),
					gift("g4", "Pugsley", "Dynamite plunger", "santa", 3_500, {
						...(scenario === "over" ? { purchasedOn: bought("12-02"), actualCents: 9_000 } : {}),
					}),
					gift("g5", "Grandmama", "Herbal tea tin", "fund", 2_500, {
						fundId: "fester",
						fundName: "Uncle Fester's gift",
					}),
					gift("g6", "Uncle Fester", "Spare light bulbs", "secret_santa", 1_500, {
						purchasedOn: bought("12-01"),
					}),
					gift("g7", "Lurch", "Organ sheet music", "family", 2_800, { note: "Ask Morticia about the key" }),
				].map((g) => (scenario === "closed" && g.purchasedOn === undefined ? { ...g, archived: true } : g));
	return {
		// A renamed Fund buyer and the Ledger's tagged totals (MR-530, MR-532), made up.
		buyers: buyersOf(scenario, role),
		...(scenario === "tagged"
			? {
					tagged: { santa: 9_000, family: 2_000, fund: 3_000, secret_santa: 0 },
				}
			: {}),
		today: parseIsoDate(scenario === "closed" ? "2026-12-27" : "2026-12-03"),
		year: 2026,
		years: [2026, 2025],
		...(scenario === "closed" ? { closedOn: parseIsoDate("2026-12-26") } : {}),
		gifts,
		people: scenario === "empty" ? [] : [{ id: "p1", year: 2026, name: "Stockings" }],
		cards:
			scenario === "empty"
				? []
				: [
						{
							id: "c1",
							name: "Cousin Itt",
							delivery: "shipping",
							address: "1 Example Lane, Sampleville",
							fromBuyer: "family",
							sentYear: 2026,
						},
						{ id: "c2", name: "The Frumps", delivery: "email", note: "Email is in the family contacts" },
						{ id: "c3", name: "Lurch", delivery: "shipping", note: "Hand it over" },
					],
		plans:
			scenario === "empty"
				? []
				: [
						{ id: "t1", year: 2026, day: 12, what: "Put up the tree", done: true },
						{ id: "t2", year: 2026, day: 19, time: "18:00", what: "See the lights", done: false },
						{ id: "t3", year: 2026, day: 19, what: "Bake cookies", done: false },
					],
		budgets:
			scenario === "empty"
				? []
				: [
						{ buyer: "santa", cents: scenario === "over" ? 15_000 : 25_000 },
						{ buyer: "family", cents: 10_000 },
						{ buyer: "fund", cents: 2_500 },
					],
		funds: [{ id: "fester", name: "Uncle Fester's gift" }],
		viewerRole: role,
	};
};

const viewOf = (scenario: ChristmasScenario, role: "admin" | "member" = "admin"): ChristmasPageView =>
	christmasPage(seasonOf(scenario, role));

const shown = (title: string, view: ChristmasPageView | undefined, u: ChristmasUi) => ({
	title,
	node: (
		<div class="christmas">
			<h2>{W.title}</h2>
			<ChristmasView state="ready" message="" view={view} ui={u} focus={FOCUS} onRetry={none} />
		</div>
	),
});

const loading = () => ({
	title: "Christmas: loading",
	node: (
		<div class="christmas">
			<h2>{W.title}</h2>
			<ChristmasView state="loading" message="" view={undefined} ui={ui()} focus={FOCUS} onRetry={none} />
		</div>
	),
});

/** Every `/gallery` state of the Christmas page: its tabs, both people, a closed year, the forms with mistakes and the notices. */
export function christmasStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const list = viewOf("list");
	const crossbow = list.groups.flatMap((g) => g.gifts).find((g) => g.item === "Crossbow kit");
	const fundGift = list.groups.flatMap((g) => g.gifts).find((g) => g.buyer === "fund");
	const wrong: ChristmasForm = {
		input: {
			...christmasBlankForm(),
			plannedText: "abc",
			purchased: true,
			date: "2027-01-01",
			actualText: "x",
		},
		errors: {
			recipient: "Enter who the gift is for.",
			item: "Enter what the gift is.",
			planned: "Enter an amount in dollars and cents, like 12.50.",
			buyer: "Pick who is buying it.",
			date: "Pick today or an earlier day.",
			actual: "Enter an amount in dollars and cents, like 12.50.",
		},
	};
	const filled: ChristmasForm = {
		input: {
			...christmasBlankForm(),
			recipient: "Cousin Itt",
			item: "Tiny top hat",
			plannedText: "24.00",
			buyer: "fund",
			fundId: "fester",
		},
		errors: {},
	};
	return [
		loading(),
		{
			title: "Christmas: error with Try again",
			node: (
				<div class="christmas">
					<h2>{W.title}</h2>
					<ChristmasView
						state="error"
						message="Check the connection and try again."
						view={undefined}
						ui={ui()}
						focus={FOCUS}
						onRetry={none}
					/>
				</div>
			),
		},
		shown("Christmas: nothing yet (Gomez)", viewOf("empty"), ui()),
		shown("Christmas: nothing yet, the wishlist", viewOf("empty"), ui({ tab: "wishlist" })),
		shown("Christmas: the wishlist", list, ui({ tab: "wishlist" })),
		shown(
			"Christmas: a person with no gifts, removing",
			list,
			ui({ tab: "wishlist", person: "Stockings", confirmingRemove: "p1" }),
		),
		shown(
			"Christmas: adding a person listed already",
			list,
			ui({ tab: "wishlist", personForm: { name: "Pugsley", error: "That person is already on the list." } }),
		),
		shown("Christmas: shop and wrap", list, ui({ tab: "shop" })),
		shown("Christmas: shop and wrap, a closed year", viewOf("closed"), ui({ tab: "shop" })),
		shown("Christmas: the card list", list, ui({ tab: "cards" })),
		shown("Christmas: no cards yet", viewOf("empty"), ui({ tab: "cards" })),
		shown("Christmas: removing a card, asking first", list, ui({ tab: "cards", confirmingRemove: "c1" })),
		shown("Christmas: December plans", list, ui({ tab: "plans" })),
		shown("Christmas: no plans yet", viewOf("empty"), ui({ tab: "plans" })),
		shown("Christmas: plans of a closed year", viewOf("closed"), ui({ tab: "plans" })),
		shown(
			"Christmas: add a card, mistakes",
			list,
			ui({
				entryForm: {
					input: christmasEntryBlank("card"),
					errors: { name: "Enter a name." },
				},
			}),
		),
		shown(
			"Christmas: change a plan",
			list,
			ui({
				entryForm: {
					id: "t2",
					basis: "",
					input: { list: "plan", day: "19", time: "18:00", what: "See the lights", done: false },
					errors: {},
				},
			}),
		),
		shown("Christmas: Gomez's list, 22 days to go", list, ui()),
		shown("Christmas: Morticia's list (no close button)", viewOf("list", "member"), ui()),
		shown("Christmas: over budget", viewOf("over"), ui()),
		shown("Christmas: a named Fund buyer and Ledger tags", viewOf("tagged"), ui()),
		shown("Christmas: the buyer list", list, ui({ tab: "buyers" })),
		shown("Christmas: the buyer list (Member)", viewOf("list", "member"), ui({ tab: "buyers" })),
		shown("Christmas: removed buyers, one with gifts", viewOf("removed"), ui({ tab: "buyers" })),
		shown("Christmas: a removed buyer still on the dashboard", viewOf("removed"), ui()),
		shown("Christmas: remove a buyer asking first", list, ui({ tab: "buyers", confirmingRemove: "santa" })),
		shown(
			"Christmas: add a buyer with mistakes",
			list,
			ui({
				buyerForm: {
					name: "Santa",
					tag: "gomez",
					errors: {
						name: "Another buyer already has that name.",
						tag: "#gomez is already a person's tag, and that meaning stays. Pick another word.",
					},
				},
			}),
		),
		shown("Christmas: a closed year (read-only)", viewOf("closed"), ui()),
		shown("Christmas: Remove asking first", list, ui({ tab: "wishlist", confirmingRemove: crossbow?.id })),
		shown("Christmas: close asking first", list, ui({ confirmingClose: true })),
		shown(
			"Christmas: a gift's bought flag on its way",
			list,
			ui({ toggling: crossbow?.id, notice: { kind: "working", title: W.saving } }),
		),
		shown("Christmas: saved", list, ui({ notice: { kind: "saved", title: W.tickDone.bought } })),
		shown(
			"Christmas: refused",
			list,
			ui({ notice: { kind: "refused", title: "This year is closed, so its list can't be changed." } }),
		),
		shown("Christmas: problem", list, ui({ notice: { kind: "problem", title: W.problemSave } })),
		shown("Christmas: the list may be out of date", list, ui({ stale: true })),
		shown(
			"Christmas: the budget form with a mistake",
			list,
			ui({
				budget: {
					buyer: "",
					amountText: "abc",
					buyerError: W.budgetBuyerPick,
					amountError: "Enter an amount in dollars and cents, like 12.50.",
				},
			}),
		),
		shown(
			"Christmas: add a gift, nothing typed",
			list,
			ui({ form: { input: christmasBlankForm(), errors: {} } }),
		),
		shown("Christmas: add a gift, every field wrong", list, ui({ form: wrong })),
		shown("Christmas: add a Fund gift, filled in", list, ui({ form: filled })),
		shown(
			"Christmas: changing a gift",
			list,
			ui({ form: { input: fundGift?.form ?? christmasBlankForm(), errors: {} } }),
		),
		shown(
			"Christmas: saving",
			list,
			ui({ form: filled, saving: true, notice: { kind: "working", title: W.saving } }),
		),
	];
}
