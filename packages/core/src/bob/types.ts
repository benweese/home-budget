/**
 * Bob's shapes: who asks, what the tools return (facts), what a tool call looks like and what Bob answers. Plain JSON
 * throughout, so the Worker, the app and the Discord bot hold the same types. See `docs/bob.md`.
 */

import type { DashboardSnapshot } from "../dashboard.ts";
import type { FlagRule } from "../flags/types.ts";
import type { FlagsView } from "../flags/compute.ts";
import type { InsightsView } from "../insights/types.ts";
import type { PartnerSnapshot } from "../partner.ts";
import type { RecurringSnapshot } from "../recurring-page.ts";
import type { TaxesPage } from "../tax/page.ts";
import { YEAR_INSIGHT_IDS, type YearReviewView } from "../year-review/types.ts";

/** Bob has the household's two roles and no others. */
export const BOB_ROLES = ["admin", "member"] as const;
/** Who is asking; decides which tools may run. */
export type BobRole = (typeof BOB_ROLES)[number];

/** Where a question came from. The answer is the same in both; the channel is for the Worker's own logs and limits. */
export type BobChannel = "app" | "discord";

/** The person asking, as the Worker resolved them from the signed-in session or the linked Discord account. */
export interface BobAsker {
	readonly id: string;
	readonly name: string;
	readonly role: BobRole;
}

/** What `askBob` is handed. */
export interface BobAskInput {
	readonly asker: BobAsker;
	readonly question: string;
	readonly channel: BobChannel;
	/**
	 * Discord only: the person the pressing Discord user is (the Worker maps the user id to a person), who would confirm a
	 * request that writes. Without it nothing can be proposed. In the app the asker is the person.
	 */
	readonly proposeAs?: BobAsker;
}

/** The longest question taken, in characters (the request body is checked against it). */
export const BOB_QUESTION_MAX = 500;
/** The longest answer text, in characters: under Discord's 2,000-character message limit. */
export const BOB_TEXT_MAX = 1900;

/**
 * One thing a tool found, in words. `text` is a whole sentence with every figure already written as the app writes it
 * (money out has the minus). `cents` is the same figure as a number when the sentence has one worth keeping;
 * the validator reads both.
 */
export interface BobFact {
	readonly label: string;
	readonly text: string;
	readonly cents?: number;
}

/** What a tool returns: every number Bob may say in an answer. */
export interface BobFacts {
	readonly tool: BobToolName;
	readonly facts: readonly BobFact[];
}

/** Every tool name; a pick that isn't one of these is rejected. */
export const BOB_TOOL_NAMES = [
	"can_i_spend",
	"balances",
	"envelopes",
	"funds",
	"subscriptions",
	"upcoming",
	"explain_low_point",
	"next_payday",
	"insights",
	"flags",
	"explain_flag",
	"week_ahead",
	"year_review",
	"taxes",
] as const;
/** The name of one tool. */
export type BobToolName = (typeof BOB_TOOL_NAMES)[number];

/**
 * What a year in review call is about: the year in a few lines ("overview"), what the funds saved, or one of the seven insights
 * (MR-301). Every topic is answered with a sentence core already made.
 */
export const BOB_YEAR_TOPICS = ["overview", "funds", ...YEAR_INSIGHT_IDS] as const;
/** What a year-in-review call asks about. */
export type BobYearTopic = (typeof BOB_YEAR_TOPICS)[number];

/**
 * What a taxes call is about: the year in a few lines ("overview"), the forms still to come in ("forms"), what the return came to
 * ("result") or the reminders ("reminders"). Every topic is answered with a sentence the Taxes page already makes.
 */
export const BOB_TAX_TOPICS = ["overview", "forms", "result", "reminders"] as const;
/** What a taxes call asks about. */
export type BobTaxTopic = (typeof BOB_TAX_TOPICS)[number];

/**
 * A tool call, as the model picks it or a chip maps to it. `amountCents` is whole cents; `envelope` is an envelope's
 * name or id; `date` is a `YYYY-MM-DD` day, "today" or "tomorrow". The tool checks each of them again.
 */
export type BobToolCall =
	| {
			readonly tool: "can_i_spend";
			readonly amountCents: number;
			readonly envelope?: string;
			readonly date?: string;
			/** "none": no sales tax on this one (groceries, for example). Left out, the household's sales tax is added (MR-182). */
			readonly tax?: "none";
			/** A tax place id (`TAX_PLACES`): the question says where the purchase is made. Left out, the household's default place. */
			readonly place?: string;
	  }
	| { readonly tool: "balances" }
	| { readonly tool: "envelopes" }
	| { readonly tool: "funds" }
	| { readonly tool: "subscriptions" }
	| { readonly tool: "upcoming" }
	| { readonly tool: "explain_low_point" }
	| { readonly tool: "next_payday" }
	| { readonly tool: "insights" }
	| { readonly tool: "flags" }
	| {
			readonly tool: "explain_flag";
			/** Only the flags on this day: `YYYY-MM-DD`, `MM-DD` (any year), "today" or "yesterday". Left out, the highest flags. */
			readonly date?: string;
			/** Only the flags of this kind. */
			readonly rule?: FlagRule;
	  }
	| { readonly tool: "week_ahead" }
	| { readonly tool: "year_review"; readonly insight?: BobYearTopic }
	| { readonly tool: "taxes"; readonly topic?: BobTaxTopic };

/** One thing to confirm: the proposal's id, its button's name and the exact words of what would be saved. */
export interface BobProposalChoice {
	readonly id: string;
	readonly label: string;
	readonly text: string;
}

/**
 * A link an answer carries: a native link in the app (`/what-if?raise=5`) and a path in Discord. `path` starts with the What if
 * page's own path and holds only the query core's codec writes (`what-if-query.ts`); `label` is what the link says.
 */
export interface BobLink {
	readonly label: string;
	readonly path: string;
}

/**
 * What Bob answers. `text` is plain text, safe to post as it is (no markup, no mentions, no links). `resetsAt` is when a
 * resting Bob wakes up: an ISO 8601 instant in UTC. Core only ever makes "answer", "refused" and "unavailable"; "resting"
 * is the Worker's neuron guard.
 */
export type BobAnswer =
	| {
			readonly kind: "answer";
			readonly text: string;
			/** Where to see it: a what-if opens the What if page with its scenarios loaded. */
			readonly link?: BobLink;
	  }
	/**
	 * Something to confirm (ADR 0030): `text` is core's own sentence(s); each choice is a proposal the Worker holds, named by
	 * `id` (all a button ever sends), with `text` the exact words of what would be saved. One choice is a Confirm / Cancel
	 * card, several are options to pick from. `expiresAt` is an ISO 8601 instant (UTC).
	 */
	| {
			readonly kind: "proposal";
			readonly text: string;
			readonly choices: readonly BobProposalChoice[];
			readonly expiresAt: string;
	  }
	| { readonly kind: "resting"; readonly text: string; readonly resetsAt: string }
	| { readonly kind: "refused"; readonly text: string }
	| { readonly kind: "unavailable"; readonly text: string };

/** Which snapshot a tool reads. The smallest that serves it. */
export type BobNeed = "partner" | "dashboard" | "recurring" | "insights" | "flags" | "year_review" | "taxes";

/**
 * A view the Worker built for one person, with that person's id beside it: an Insights, Flags or year-in-review view carries no
 * viewer of its own, so the tool checks the id against the asker (as it does for a Partner snapshot) before it says a word.
 */
export interface BobViewed<T> {
	readonly viewerId: string;
	readonly view: T;
}

/**
 * The snapshots a tool may read, all of them already shaped for the asker (the Worker builds them as it does for the pages,
 * so another person's private envelope is masked here exactly as the asker would see it). A dashboard snapshot is also a
 * partner snapshot, so a caller that has one need not load the other.
 */
export interface BobSnapshots {
	readonly partner?: PartnerSnapshot;
	readonly dashboard?: DashboardSnapshot;
	readonly recurring?: RecurringSnapshot;
	readonly insights?: BobViewed<InsightsView>;
	readonly flags?: BobViewed<FlagsView>;
	readonly yearReview?: BobViewed<YearReviewView>;
	/** The Taxes page as the asker reads it, with no worksheet (no box value ever reaches Bob). */
	readonly taxes?: BobViewed<TaxesPage>;
}

type MaybePromise<T> = T | Promise<T>;

/** Loads a snapshot only when a tool needs it. A missing method, or `undefined`, means the data is not available. */
export interface BobSnapshotLoader {
	readonly partner: () => MaybePromise<PartnerSnapshot | undefined>;
	readonly dashboard?: () => MaybePromise<DashboardSnapshot | undefined>;
	readonly recurring?: () => MaybePromise<RecurringSnapshot | undefined>;
	readonly insights?: () => MaybePromise<BobViewed<InsightsView> | undefined>;
	readonly flags?: () => MaybePromise<BobViewed<FlagsView> | undefined>;
	readonly yearReview?: () => MaybePromise<BobViewed<YearReviewView> | undefined>;
	readonly taxes?: () => MaybePromise<BobViewed<TaxesPage> | undefined>;
}

/** The loader for snapshots already in hand. */
export function bobLoaderOf(snapshots: BobSnapshots): BobSnapshotLoader {
	return {
		partner: () => snapshots.partner ?? snapshots.dashboard,
		dashboard: () => snapshots.dashboard,
		recurring: () => snapshots.recurring,
		insights: () => snapshots.insights,
		flags: () => snapshots.flags,
		yearReview: () => snapshots.yearReview,
		taxes: () => snapshots.taxes,
	};
}

/** One message to the model. */
export interface BobMessage {
	readonly role: "system" | "user" | "assistant";
	readonly content: string;
}

/** The model, injected: the Worker wraps Workers AI, tests script it. Core never calls out. */
export interface BobModel {
	readonly complete: (messages: readonly BobMessage[]) => Promise<{
		readonly text: string;
		readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
		/** The neurons the service says this call cost, when it says. Preferred over pricing the tokens. */
		readonly neurons?: number;
	}>;
}
