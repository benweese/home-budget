/**
 * The envelope charges page's states for `/gallery`: each is the pure `EnvelopeChargesView` on made-up facts (one household,
 * "Sample 1" the admin and "Wednesday" the member, read through core's own `envelopeCharges`, so the words are the real
 * ones). Nothing here is real data, and none of it is the mock household. Kept out of `Gallery.tsx` so that file stays a list.
 */

import {
	envelopeCharges,
	parseIsoDate,
	type Envelope,
	type ForecastEntry,
	type IsoDate,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { LoadStatus } from "./components/LoadStatus.tsx";
import { EnvelopeChargesView, EnvelopeNotFound } from "./pages/envelope-charges/EnvelopeChargesPage.tsx";

const d = parseIsoDate;
const HOUR = 3_600_000;
/** Thu Dec 3 2026, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");

const weekly = (id: string, name: string, cents: number, extra: Partial<Envelope> = {}): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "sample-1",
	builtIn: true,
	...extra,
});
const custom = (id: string, name: string, extra: Partial<Envelope> = {}): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "custom", start: d("2026-11-20"), end: d("2026-11-30"), cents: 60_000 },
	private: false,
	createdBy: "sample-1",
	builtIn: false,
	...extra,
});

let counter = 0;
/** A line on `date` for an envelope (money out unless `cents` is negative: money in). */
function line(
	date: string,
	cents: number,
	envelopeId: string,
	note: string,
	extra: Partial<ForecastEntry> = {},
): ForecastEntry {
	counter += 1;
	return {
		id: `gc-${String(counter)}`,
		date: d(date),
		amountCents: -cents,
		status: "posted",
		note,
		parts: [{ envelopeId, cents: Math.abs(cents) }],
		...extra,
	};
}

const BASE: LedgerSnapshot = {
	viewerId: "sample-1",
	people: [
		{ id: "sample-1", name: "Sample 1", role: "admin", avatar: "badge-1" },
		{ id: "sample-b", name: "Wednesday", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	sanityCapCents: 500_000,
	freshness: { mode: "live", lastLiveOkAt: NOW.getTime() - 5 * HOUR, needsReauth: false },
	tagVocabulary: { envelopes: [], owners: [] },
	escrow: [],
	familyLoanOwed: [],
	ledger: { openingCents: 900_000, entries: [], recurring: [], envelopes: [], moves: [] },
	entryFacts: [],
};

/** The household with these envelopes and lines; `facts` say who each line belongs to (by its position). */
function snapshotOf(
	envelopes: readonly Envelope[],
	entries: readonly ForecastEntry[],
	facts: readonly (Omit<LedgerEntryFacts, "entryId" | "source" | "confirmed"> | undefined)[] = [],
	viewerId = "sample-1",
): LedgerSnapshot {
	return {
		...BASE,
		viewerId,
		ledger: { ...BASE.ledger, envelopes, entries },
		entryFacts: entries.map((e, i) => ({
			entryId: e.id,
			source: "typed" as const,
			confirmed: false,
			...(facts[i] ?? {}),
		})),
	};
}

const groceries = weekly("groceries", "Groceries", 24_500);
const owned = (ownerId: string) => ({ ownerId });

/** One captioned state of the envelope charges page on `/gallery`. */
export interface ChargesState {
	readonly title: string;
	readonly node: ComponentChildren;
}

function viewOf(
	snapshot: LedgerSnapshot,
	envelopeId: string,
	weekOf?: IsoDate,
	admin = false,
): ComponentChildren {
	const charges = envelopeCharges(snapshot, NOW, envelopeId, weekOf);
	return (
		<div class="envc">
			{charges.kind === "ready" ? (
				<EnvelopeChargesView
					charges={charges}
					onWeek={() => {
						// A picture of the page: the buttons do nothing here.
					}}
					{...(admin
						? {
								undo: {
									busy: false,
									onUndo: () => {
										// Also a picture.
									},
								},
							}
						: {})}
				/>
			) : (
				<EnvelopeNotFound />
			)}
		</div>
	);
}

/** Every state of the envelope charges page, in the order the gallery draws them. */
export function envelopeChargesStates(): readonly ChargesState[] {
	const week = [
		line("2026-12-01", 8_740, "groceries", "Sample market", { status: "posted" }),
		line("2026-12-02", 3_480, "groceries", "Sample corner store", { status: "pending" }),
		line("2026-12-03", 1_250, "groceries", "Sample bakery", { status: "charged" }),
	];
	const weekFacts = [owned("sample-b"), owned("sample-1"), undefined];
	const notCounted = [
		...week,
		line("2026-12-02", -1_500, "groceries", "Sample market refund"),
		line("2026-12-05", 2_000, "groceries", "Sample weekend run", { status: "planned" }),
	];
	const rolled = [
		line("2026-12-01", 4_000, "groceries", "Sample Friday run", {
			status: "charged",
			spentOn: d("2026-11-30"),
		}),
	];
	const secret = line("2026-12-02", 4_500, "groceries", "Private transaction");
	const trip = custom("trip", "Sample trip");
	const fund = custom("fund", "Sample fund", {
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-11-01"), end: d("2026-12-31"), cents: 30_000 },
	});
	const other = weekly("surprise", "Sample surprise", 30_000, {
		private: true,
		builtIn: false,
		createdBy: "sample-1",
	});
	return [
		{
			title: "Charges this week (every status, two owners)",
			node: viewOf(snapshotOf([groceries], week, weekFacts), "groceries"),
		},
		{ title: "Nothing counted this week", node: viewOf(snapshotOf([groceries], []), "groceries") },
		{
			title: "Over budget",
			node: viewOf(
				snapshotOf([groceries], [line("2026-12-02", 30_000, "groceries", "Sample big shop")]),
				"groceries",
			),
		},
		{
			title: "A refund and a line dated later, listed apart (not counted)",
			node: viewOf(snapshotOf([groceries], notCounted, weekFacts), "groceries"),
		},
		{
			title: "A rolled charge, in the week it was spent (last week)",
			node: viewOf(snapshotOf([groceries], rolled), "groceries", d("2026-11-25")),
		},
		{
			title: "A private line of another person's: amount, day and owner stay, the words do not",
			node: viewOf(
				snapshotOf([groceries], [secret], [{ ownerId: "sample-b", privateBy: "sample-b" }]),
				"groceries",
			),
		},
		{
			title: "A custom envelope (its own range, a refund taken off)",
			node: viewOf(
				snapshotOf(
					[trip],
					[
						line("2026-11-21", 20_000, "trip", "Sample deposit"),
						line("2026-11-25", -5_000, "trip", "Sample deposit refund"),
					],
					[owned("sample-1")],
				),
				"trip",
			),
		},
		{
			title: "A fund (spent, paid back, given back)",
			node: viewOf(
				snapshotOf(
					[fund],
					[
						line("2026-11-02", -30_000, "fund", "Sample paid back"),
						line("2026-11-20", 8_000, "fund", "Sample presents"),
						line("2026-11-25", 2_000, "fund", "Sample check back", { fundReturn: true }),
					],
				),
				"fund",
			),
		},
		{
			title: "A fund with a correction of what is left, as the admin sees it (Undo on its line)",
			node: viewOf(
				snapshotOf(
					[
						{
							...fund,
							corrections: [
								{
									id: "sample-fix",
									date: d("2026-11-22"),
									cents: 5_000,
									note: "Fix a mis-typed move",
									by: "sample-1",
								},
							],
						},
					],
					[
						line("2026-11-02", -30_000, "fund", "Sample paid back"),
						line("2026-11-20", 8_000, "fund", "Sample presents"),
					],
				),
				"fund",
				undefined,
				true,
			),
		},
		{
			title: "Another person's private envelope (totals only)",
			node: viewOf(
				snapshotOf([other], [line("2026-12-02", 6_000, "surprise", "Hidden")], [], "sample-b"),
				"surprise",
			),
		},
		{
			title: "Not found (an unknown or archived envelope)",
			node: viewOf(snapshotOf([groceries], []), "nope"),
		},
		{
			title: "Loading",
			node: (
				<div class="envc">
					<h2>Envelope</h2>
					<LoadStatus
						state="loading"
						title="Couldn't load this envelope"
						message=""
						onRetry={() => undefined}
					/>
				</div>
			),
		},
		{
			title: "Error",
			node: (
				<div class="envc">
					<h2>Envelope</h2>
					<LoadStatus
						state="error"
						title="Couldn't load this envelope"
						message="Check the connection and try again."
						onRetry={() => undefined}
					/>
				</div>
			),
		},
	];
}
