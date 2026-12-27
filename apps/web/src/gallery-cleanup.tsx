/**
 * The Merchant cleanup wizard's states for `/gallery`: each is the pure `CleanupView` on made-up data (the Addams mock lines, read
 * through core's own `cleanupWizardSnapshot` and `cleanupWizardView`, so the words and the order are the real ones). Kept apart from
 * `Gallery.tsx` so that file stays a list.
 */

import {
	cleanupWizardSnapshot,
	parseIsoDate,
	cleanupWizardView,
	wizardMove,
	WIZARD_START,
	type AliasesSnapshot,
	type CleanupWizardSnapshot,
	type WizardLine,
	type WizardState,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { CleanupView, type CleanupUi } from "./pages/cleanup/CleanupPage.tsx";
import type { Ask, StepForm } from "./pages/cleanup/cleanup-controller.ts";

const noop = (): void => undefined;

/** Made-up aliases and bank lines (not the demo household's: the real build must not carry it). */
const TABLE: AliasesSnapshot = {
	envelopes: [
		{ value: "groceries", label: "Groceries" },
		{ value: "shopping", label: "Shopping" },
	],
	people: [
		{ value: "alex", label: "Alex" },
		{ value: "sam", label: "Sam" },
	],
	movements: [],
	words: {
		virtualCard: { start: "VCX", marker: "VCARDCO" },
		debitLeads: [],
		cardWord: "Card",
		placeCodes: ["NJ", "NY"],
		transferWords: ["transfer"],
	},
	lines: [],
	aliases: [
		{ id: "alias-1", match: "Maple", merchant: "Maple Market", envelopeId: "groceries", notes: "" },
		{ id: "alias-3", match: "Pine & Co", merchant: "Pine & Co.", envelopeId: "shopping", notes: "" },
	],
};

type Scenario = "list" | "one" | "empty" | "elsewhere";
let seq = 0;
const at = (date: string, text: string, amountCents: number): WizardLine => ({
	id: `g-${String(++seq).padStart(3, "0")}`,
	date: parseIsoDate(date),
	text,
	amountCents,
	hidden: false,
});

function linesFor(scenario: Scenario): WizardLine[] {
	seq = 0;
	const known = [at("2026-12-01", "MAPLE MARKET #12", -8_412), at("2026-11-29", "PINE & CO", -4_206)];
	const cobweb = [
		at("2026-12-01", "COBWEB SUBSCRIPTION BOX #1021", -1_800),
		at("2026-11-01", "COBWEB SUBSCRIPTION BOX #0988", -1_800),
		at("2026-10-01", "COBWEB SUBSCRIPTION BOX #0931", -1_800),
	];
	if (scenario === "empty") return known;
	if (scenario === "one") return [...known, ...cobweb];
	if (scenario === "elsewhere")
		return [...known, at("2026-12-02", "Card", -1_500), at("2026-11-12", "&", -700)];
	return [
		...known,
		at("2026-12-02", "MOONLIT MARKET #4412", -4_000),
		at("2026-11-26", "MOONLIT MARKET #4398", -5_500),
		at("2026-11-19", "MOONLIT MARKET #4377", -3_120),
		at("2026-11-10", "MOONLIT MARKET #4351", -6_890),
		...cobweb,
		at("2026-12-03", "WITCH HAZEL APOTHECARY", -2_450),
		at("2026-11-15", "WITCH HAZEL APOTHECARY", -1_975),
		at("2026-11-30", "CAULDRON & CO", -3_330),
		at("2026-12-02", "Card", -1_500),
	];
}

const read = (scenario: Scenario): CleanupWizardSnapshot =>
	cleanupWizardSnapshot({
		snapshot: TABLE,
		lines: linesFor(scenario),
		read: { since: parseIsoDate("2025-12-03"), truncated: false },
	});

/** The question before an apply: four earlier entries, one of them losing the envelope it has now. */
const ASKED = (created: boolean): Ask => ({
	preview: {
		kind: "preview",
		asOf: "2026-12-03T15:00:00.000Z",
		count: 4,
		total: 5,
		rest: 1,
		question: "Also apply to 4 earlier entries?",
		sample: [
			"Thu, Dec 3: MOONLIT MARKET #4412, −$40.00. Merchant becomes Moonlit Market. Envelope becomes none (was Shopping).",
			"Thu, Nov 26: MOONLIT MARKET #4398, −$55.00. Merchant becomes Moonlit Market.",
			"Thu, Nov 19: MOONLIT MARKET #4377, −$31.20. Merchant becomes Moonlit Market.",
		],
		sampleMore: "And 1 more.",
		heldWords: ["1 locked entry keeps what the bank confirmed."],
		capWords: 'Only the newest 4 are applied now. 1 more waits for "Apply the rest".',
	},
	merchant: "Moonlit Market",
	created,
	match: "MOONLIT MARKET",
	request: { match: "MOONLIT MARKET", merchant: "Moonlit Market", cardPayment: false, notes: "" },
	note: undefined,
	placeId: undefined,
	formKey: "",
});

const BLANK: StepForm = { kind: "new", name: "", existingId: "", match: "MOONLIT MARKET", apply: false };

function ui(snapshot: CleanupWizardSnapshot, over: Partial<CleanupUi> = {}): CleanupUi {
	return {
		form: BLANK,
		errors: {},
		saving: false,
		ask: undefined,
		notice: undefined,
		bob: { kind: "idle" },
		bobName: undefined,
		places: snapshot.merchants.map((m) => ({ value: m.aliasId, label: m.name })),
		onKind: noop,
		onName: noop,
		onExisting: noop,
		onMatch: noop,
		onApply: noop,
		onSave: noop,
		onYes: noop,
		onNo: noop,
		onCancelAsk: noop,
		onSkip: noop,
		onBack: noop,
		onNext: noop,
		onReview: noop,
		onLookAgain: noop,
		onAskBob: noop,
		onUseBob: noop,
		...over,
	};
}

function view(
	snapshot: CleanupWizardSnapshot,
	state: WizardState = WIZARD_START,
	over: Partial<CleanupUi> = {},
): ComponentChildren {
	const wizard = cleanupWizardView(snapshot, state);
	return (
		<CleanupView
			state="ready"
			message=""
			snapshot={snapshot}
			wizard={wizard}
			ui={ui(snapshot, over)}
			focus={{ id: "", seq: 0 }}
			onRetry={noop}
		/>
	);
}

/** Every `/gallery` state of the Merchant cleanup wizard, as [caption, content] pairs. */
export function cleanupStates(): [string, ComponentChildren][] {
	const several = read("list");
	const one = read("one");
	const skipped = wizardMove(several, WIZARD_START, { kind: "skip" });
	const saved = wizardMove(several, WIZARD_START, { kind: "saved", as: "Moonlit Market" });
	const allDone = [0, 1, 2, 3].reduce<WizardState>(
		(s, i) =>
			wizardMove(several, s, i === 1 ? { kind: "saved", as: "Cobweb Subscription Box" } : { kind: "skip" }),
		WIZARD_START,
	);
	const last = { at: 3, marks: {} } satisfies WizardState;
	return [
		[
			"Cleanup: loading",
			<CleanupView
				state="loading"
				message=""
				snapshot={undefined}
				wizard={undefined}
				ui={ui(several)}
				focus={{ id: "", seq: 0 }}
				onRetry={noop}
			/>,
		],
		[
			"Cleanup: couldn't load",
			<CleanupView
				state="error"
				message="Can't load the Merchant cleanup page right now. Check the connection and try again."
				snapshot={undefined}
				wizard={undefined}
				ui={ui(several)}
				focus={{ id: "", seq: 0 }}
				onRetry={noop}
			/>,
		],
		["Cleanup: the first of four steps, a new place (nothing typed)", view(several)],
		[
			"Cleanup: a name and words typed, also apply ticked",
			view(several, WIZARD_START, { form: { ...BLANK, name: "Moonlit Market", apply: true } }),
		],
		[
			"Cleanup: also apply to earlier entries? (a new place: the envelope goes)",
			view(several, WIZARD_START, {
				ask: ASKED(true),
				form: { ...BLANK, name: "Moonlit Market", apply: true },
			}),
		],
		[
			"Cleanup: also apply to earlier entries? (a place that exists)",
			view(several, WIZARD_START, {
				ask: { ...ASKED(false), merchant: "Pine & Co.", placeId: "alias-3" },
				form: { ...BLANK, kind: "existing", existingId: "alias-3", apply: true },
			}),
		],
		[
			"Cleanup: a long name from Bob",
			view(several, WIZARD_START, {
				bob: { kind: "ready", proposals: [] },
				bobName: "The Extraordinarily Long Moonlit Market And Apothecary Of Greater Maple Hollow",
			}),
		],
		[
			"Cleanup: the read was cut at 3,000 lines",
			view(
				cleanupWizardSnapshot({
					snapshot: TABLE,
					lines: linesFor("one"),
					read: { since: parseIsoDate("2026-02-01"), truncated: true },
				}),
				WIZARD_START,
				{ form: { ...BLANK, match: "COBWEB SUBSCRIPTION BOX" } },
			),
		],
		[
			"Cleanup: a place that exists picked",
			view(several, WIZARD_START, { form: { ...BLANK, kind: "existing", existingId: "alias-3" } }),
		],
		[
			"Cleanup: the name and the words refused",
			view(several, WIZARD_START, {
				form: { ...BLANK, name: "and", match: "" },
				errors: { name: "That name is only joining words.", match: "Type the bank words to look for." },
			}),
		],
		[
			"Cleanup: no place picked",
			view(several, WIZARD_START, {
				form: { ...BLANK, kind: "existing" },
				errors: { choice: "Pick a place from the list." },
			}),
		],
		[
			"Cleanup: Bob suggests a name",
			view(several, WIZARD_START, {
				bob: { kind: "ready", proposals: [] },
				bobName: "Moonlit Market",
			}),
		],
		["Cleanup: Bob is reading", view(several, WIZARD_START, { bob: { kind: "running" } })],
		[
			"Cleanup: Bob is resting",
			view(several, WIZARD_START, {
				bob: {
					kind: "problem",
					text: "I'm resting for now: the model shares a daily allowance, and today's is used up. It starts over at 7:00 PM today.",
				},
			}),
		],
		["Cleanup: Bob had no idea", view(several, WIZARD_START, { bob: { kind: "ready", proposals: [] } })],
		[
			"Cleanup: saving",
			view(several, WIZARD_START, {
				saving: true,
				form: { ...BLANK, name: "Moonlit Market" },
				notice: { kind: "working", title: "Saving…", lines: [] },
			}),
		],
		[
			"Cleanup: saved, on to the next step",
			view(several, saved, {
				form: { ...BLANK, match: "COBWEB SUBSCRIPTION BOX" },
				notice: {
					kind: "saved",
					title: "Saved Moonlit Market.",
					lines: ["Applied to 4 entries."],
				},
			}),
		],
		[
			"Cleanup: a save the server couldn't finish",
			view(several, WIZARD_START, {
				form: { ...BLANK, name: "Moonlit Market" },
				notice: {
					kind: "problem",
					title: "Nothing was saved",
					lines: ["Couldn't reach the server, so nothing changed. Try again."],
				},
			}),
		],
		[
			"Cleanup: a step you skipped, shown again",
			view(several, { ...skipped, at: 0 }, { form: { ...BLANK } }),
		],
		["Cleanup: a step you saved, shown again", view(several, { ...saved, at: 0 })],
		[
			"Cleanup: the last step (Save and finish)",
			view(several, last, { form: { ...BLANK, match: "CAULDRON & CO" } }),
		],
		[
			"Cleanup: one name only (no Back)",
			view(one, WIZARD_START, { form: { ...BLANK, match: "COBWEB SUBSCRIPTION BOX" } }),
		],
		["Cleanup: the end, with names skipped", view(several, allDone)],
		["Cleanup: nothing to clean up", view(read("empty"))],
		[
			"Cleanup: nothing to clean up in what was read (cut at 3,000 lines)",
			view(
				cleanupWizardSnapshot({
					snapshot: TABLE,
					lines: linesFor("empty"),
					read: { since: parseIsoDate("2026-02-01"), truncated: true },
				}),
			),
		],
		["Cleanup: only names an alias can't fix", view(read("elsewhere"))],
	];
}
