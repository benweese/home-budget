/**
 * The bot's read-only questions about the numbers: `/balance`, `/spend`, `/envelopes` and `/funds`. Each is answered from core's own
 * view models on the household's snapshots (`household.ts`), exactly as the pages show them to a Member: private envelopes
 * masked, nothing admin-only, no trust account. Nothing here does a money rule (the figures and the Yes / No / Ask words are
 * core's) and nothing here writes: there is no Add it, no move, no undo.
 *
 * Replies are plain text under 2000 characters (a long list ends "…and N more"). A reply that can't be given (a bad amount,
 * an envelope that isn't there, the numbers can't be read) is private to the person who asked.
 */

import {
	dashboardHome,
	envelopesPage,
	formatDay,
	formatMoment,
	partnerCheck,
	partnerHome,
	salesTaxLine,
	type EnvelopeCard,
	type EnvelopeRowView,
	type PartnerCheckAnswer,
} from "@home-budget/core";
import { ApiError } from "../api/errors.ts";
import { SPEND_TAX_NONE } from "./definitions.ts";
import { couldntFind, echo, listReply, money, parseDollars, plain } from "./format.ts";
import { dashboardView, envelopesView, partnerView } from "./household.ts";
import { pickEnvelope, type Choice } from "./pick.ts";
import { say, type Handler } from "./reply.ts";

/** Said when the numbers can't be loaded. */
export const COULDNT_READ = "I couldn't read the numbers just now. Try again in a bit.";
/** Said before the bank has reported checking. */
export const NO_BALANCE = "The bank hasn't reported the checking balance yet, so I can't answer that.";

/** Turns anything that goes wrong while reading the numbers into one private line (nothing is logged, nothing leaks). */
const guarded =
	(run: Handler): Handler =>
	async (input) => {
		try {
			return await run(input);
		} catch (error) {
			const unknown = error instanceof ApiError && error.code === "balance_unknown";
			return say(unknown ? NO_BALANCE : COULDNT_READ, true);
		}
	};

// ---------------------------------------------------------------------------------------------------------------
// /balance

/** The `/balance` command. */
export const balance: Handler = guarded(async ({ env, now }) => {
	const snapshot = await dashboardView(env, now);
	const home = dashboardHome(snapshot, now);
	const { numbers, freshness } = home;
	const updated =
		freshness.updated === undefined ? "Not updated yet" : `Updated ${formatMoment(freshness.updated)}`;
	return say(
		[
			...(home.banner === undefined ? [] : [home.banner.text]),
			`Checking today: ${money(numbers.checkingCents)}`,
			`In the bank: ${money(numbers.inBankCents)}`,
			`${updated}.`,
			partnerHome(snapshot, now).paydayLine,
			`Lowest it gets: ${money(numbers.scariest.cents)} on ${formatDay(numbers.scariest.date)}.`,
		].join("\n"),
	);
});

// ---------------------------------------------------------------------------------------------------------------
// /spend

/** Reminds the reader that `/spend` writes nothing. */
export const CHECK_ONLY = "This only checks. Nothing was added.";
/** Points a move between envelopes to the app, since Discord can't make one. */
export const MOVE_IN_APP = "I can't move money here. Do that in the app.";

/** The line the verdict goes on: core's headline and the reason sentence, as the Partner page words them. */
function verdictLine(answer: PartnerCheckAnswer): string {
	return `**${answer.headline}.** ${answer.reason}`;
}

/** The `/spend` command: core's "Can I spend this?" answer, on the Member's view. */
export const spend: Handler = guarded(async ({ env, now, options }) => {
	const amount = parseDollars(options.get("amount"));
	if ("problem" in amount) return say(amount.problem, true);

	const snapshot = await partnerView(env, now);
	const home = partnerHome(snapshot, now);
	// Only envelopes the Member may use are offered: another person's private envelope is never among them.
	const choices: Choice[] = home.envelopeOptions.flatMap((option) => {
		const envelope = snapshot.ledger.envelopes.find((e) => e.id === option.value);
		// "No envelope" (value "") matches none, so it is never offered by name.
		return envelope === undefined ? [] : [{ id: option.value, name: option.label, tag: envelope.tag }];
	});

	const typedRaw = options.get("envelope");
	const typed = typeof typedRaw === "string" ? typedRaw.trim() : "";
	let chosen: Choice | undefined;
	if (typed !== "") {
		const found = pickEnvelope(typed, choices);
		if (found.kind === "several") {
			return say(`More than one envelope fits "${echo(typed)}". Use its #tag instead.`, true);
		}
		if (found.kind === "none") {
			return say(
				couldntFind(
					typed,
					choices.map((c) => c.name),
				),
				true,
			);
		}
		chosen = found.choice;
	}

	const placeRaw = options.get("place");
	const result = partnerCheck(
		snapshot,
		{
			amountCents: amount.cents,
			note: "",
			date: home.today,
			...(chosen === undefined ? {} : { envelopeId: chosen.id }),
			// "tax: none" (groceries, for example): the household's sales tax is added unless the person says there is none.
			...(options.get("tax") === SPEND_TAX_NONE ? { noTax: true } : {}),
			// "place": where it is bought; left out, the household's default place.
			...(typeof placeRaw === "string" && placeRaw !== "" ? { placeId: placeRaw } : {}),
		},
		now,
	);
	if (!result.ok) return say(result.problems.join(" "), true);
	const taxLine = salesTaxLine(result.price, home.salesTax.defaultPlaceId);
	return say(
		[
			`Can we spend ${money(amount.cents)}${chosen === undefined ? "" : ` from ${plain(chosen.name)}`}?`,
			...(taxLine === "" ? [] : [taxLine]),
			verdictLine(result),
			...(result.answer === "pull" ? [MOVE_IN_APP] : []),
			CHECK_ONLY,
		].join("\n"),
	);
});

// ---------------------------------------------------------------------------------------------------------------
// /envelopes

/** One envelope as a list line, shared by `/envelopes` and the morning brief. */
export function envelopeLine(card: EnvelopeCard): string {
	const notes = [
		...(card.status === "over" ? ["over its amount"] : []),
		card.small,
		// Another person's private envelope shows its amounts only, as the app does: no dates.
		...(card.cadence === "custom" && !card.private ? [`through ${formatDay(card.periodEnd)}`] : []),
	];
	return `• ${plain(card.name)}: ${card.big} (${notes.join(", ")})`;
}

/** The `/envelopes` command. */
export const envelopes: Handler = guarded(async ({ env, now }) => {
	const home = partnerHome(await partnerView(env, now), now);
	const cards = [...home.envelopes.cards, ...home.envelopes.more];
	return say(
		listReply(
			[
				...(home.banner === undefined ? [] : [home.banner.text]),
				`What's left in each open envelope (week of ${formatDay(home.moveForm.week.start)}):`,
			],
			cards.map(envelopeLine),
		),
	);
});

// ---------------------------------------------------------------------------------------------------------------
// /funds

/** Said by `/funds` when there is no fund. */
export const NO_FUNDS = "There are no funds right now.";

/** The parts of a fund's row the reply says, in the Envelopes page's own words. */
const FUND_FACTS = ["Started with", "Left", "Owed to checking", "Checking is ahead by"];

/** One fund as a list line, shared by `/funds` and the morning brief. */
export function fundLine(row: EnvelopeRowView): string {
	const facts = row.facts
		.filter((f) => FUND_FACTS.includes(f.term))
		.map((f) => (f.term === "Left" ? f.text : `${f.term} ${f.text}`));
	const closed = row.chips.includes("Closed") ? " (closed)" : "";
	const settle = row.settlement === "" ? "" : ` ${row.settlement}`;
	return `• ${plain(row.title)}${closed}: ${facts.join(", ")}.${settle}`;
}

/** A fund's line with where it stands against its goal (MR-320), when it has one; the words are core's, never the bot's. */
export function fundGoalLine(row: EnvelopeRowView): string {
	const goal = row.goal;
	return goal.state === "none"
		? fundLine(row)
		: `${fundLine(row)} Goal: ${[goal.short, goal.pace].filter((t) => t !== "").join(" ")}`;
}

/** The `/funds` command. */
export const funds: Handler = guarded(async ({ env, now }) => {
	const page = envelopesPage(await envelopesView(env, now), "member");
	// A fund is never private, and another person's private envelope's row carries no "Fund" chip (its kind is hidden).
	const rows = [...page.open, ...page.closed].filter((r) => r.chips.includes("Fund"));
	if (rows.length === 0) return say(NO_FUNDS);
	return say(listReply(["What's in each fund, and what savings owes checking:"], rows.map(fundGoalLine)));
});
