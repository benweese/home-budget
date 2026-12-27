/**
 * The Taxes page on the wire (MR-446 to MR-453): the rows a snapshot holds, what the page and its worksheet answer, and what each
 * write sends and gets back. The rules themselves are in `checklist.ts`, `forms.ts`, `reminders.ts`, `worksheet.ts` and `page.ts`;
 * this file only says what crosses the wire. Shapes are checked here, words and ranges by `taxValuesCheck`, `taxItemCheck` and
 * `taxYearCheck`, which the Worker runs again on its own rows.
 *
 * - `GET /api/taxes?year=<taxYear>`: {@link TaxesResponse} (everyone). `page.canEdit` says whether to show the buttons. A member's
 *   answer holds **no box values anywhere** (not in the snapshot, not in the page): the Worker strips them before it answers.
 * - Every write is admin only and answers {@link TaxWriteResult} (200 for saved, refused, stale and gone; 403 for a member).
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "../dates.ts";
import {
	TAX_ITEM_STATUSES,
	TAX_YEAR_MAX,
	TAX_YEAR_MIN,
	type TaxItem,
	type TaxItemField,
	type TaxItemInput,
	type TaxPerson,
	type TaxYearField,
} from "./checklist.ts";
import {
	TAX_FORM_KINDS,
	TAX_MAX_CENTS,
	type ChildcareValues,
	type Form1098Values,
	type Form1099IntValues,
	type Form1099RValues,
	type Form5498Values,
	type NeVehicleTaxValues,
	type Nest529Values,
	type TaxField,
	type TaxValues,
	type W2Values,
} from "./forms.ts";
import type { TaxesPage, TaxesSnapshot, TaxItemMove, TaxItemRow, TaxStartYear, TaxYearData } from "./page.ts";
import type { TaxReminder } from "./reminders.ts";
import type { TaxPrefillProposal } from "./prefill.ts";
import type { TaxYearActions } from "./year-actions.ts";
import { TAX_RESULT_KINDS, type TaxResult, type TaxResultField, type TaxResultView } from "./result.ts";
import type {
	Worksheet,
	WorksheetForm,
	WorksheetMissing,
	WorksheetRow,
	WorksheetSection,
	WorksheetTotal,
} from "./worksheet.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;
const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const id = z.string().min(1).max(64);
const requestId = z.string().min(1).max(54);
const basis = z.string().min(1).max(40);
const sum = z.number().int();
const cents = z.number().int();
/** The most a suggested amount may be (the forms' own limit). */
const TAX_WIRE_MAX_CENTS = TAX_MAX_CENTS;
const year = z.number().int().min(TAX_YEAR_MIN).max(TAX_YEAR_MAX);
/** A typed word: the length is a shape check only; `taxTextCheck` decides what is allowed (and refuses a Social Security number). */
const word = z.string().max(2_000);
const kind = z.enum(TAX_FORM_KINDS);
const status = z.enum(TAX_ITEM_STATUSES);

const w2Values: z.ZodType<W2Values> = z
	.object({
		kind: z.literal("w2"),
		employerName: word,
		employerEin: word,
		wagesCents: cents,
		federalWithheldCents: cents,
		ssWagesCents: cents,
		ssWithheldCents: cents,
		medicareWagesCents: cents,
		medicareWithheldCents: cents,
		box12: z.array(z.object({ code: word, cents }).strict()).max(100),
		stateWagesCents: cents,
		stateWithheldCents: cents,
	})
	.strict();
const form1098Values: z.ZodType<Form1098Values> = z
	.object({
		kind: z.literal("1098"),
		lenderName: word,
		interestCents: cents,
		principalCents: cents,
		insurancePremiumsCents: cents,
		pointsCents: cents,
	})
	.strict();
const form1099IntValues: z.ZodType<Form1099IntValues> = z
	.object({ kind: z.literal("1099-int"), payerName: word, interestCents: cents, federalWithheldCents: cents })
	.strict();
const form1099RValues: z.ZodType<Form1099RValues> = z
	.object({
		kind: z.literal("1099-r"),
		payerName: word,
		grossCents: cents,
		taxableCents: cents,
		federalWithheldCents: cents,
		distributionCode: word,
	})
	.strict();
const form5498Values: z.ZodType<Form5498Values> = z
	.object({
		kind: z.literal("5498"),
		trusteeName: word,
		iraContributionsCents: cents,
		fairMarketValueCents: cents,
	})
	.strict();
const childcareValues: z.ZodType<ChildcareValues> = z
	.object({
		kind: z.literal("childcare"),
		providerName: word,
		providerTaxId: word,
		amountPaidCents: cents,
		childLabel: word,
	})
	.strict();
const nest529Values: z.ZodType<Nest529Values> = z
	.object({ kind: z.literal("nest-529"), accountOwnerLabel: word, amountCents: cents })
	.strict();
const neVehicleTaxValues: z.ZodType<NeVehicleTaxValues> = z
	.object({ kind: z.literal("ne-vehicle-tax"), totalPaidCents: cents, taxPortionCents: cents })
	.strict();

/** The numbers copied off one form. A key the form does not have is refused, never dropped. */
export const taxValuesSchema: z.ZodType<TaxValues> = z.union([
	w2Values,
	form1098Values,
	form1099IntValues,
	form1099RValues,
	form5498Values,
	childcareValues,
	nest529Values,
	neVehicleTaxValues,
]);

/** Checks one checklist item in a snapshot. */
export const taxItemSchema: z.ZodType<TaxItem> = z.object({
	id,
	formKind: kind,
	label: z.string().min(1).max(200),
	holder: id,
	status,
	whereItLives: z.string().max(1_000),
	carriedFrom: z.boolean(),
	values: opt(taxValuesSchema),
});

const personSchema: z.ZodType<TaxPerson> = z.object({ id, name: z.string() });

/** The year's result: refund or owed, and whole cents (the range is checked by `taxResultCheck`). */
export const taxResultSchema: z.ZodType<TaxResult> = z
	.object({ kind: z.enum(TAX_RESULT_KINDS), cents })
	.strict();

const taxResultViewSchema: z.ZodType<TaxResultView> = z.object({
	kind: z.enum(TAX_RESULT_KINDS),
	cents,
	signedCents: cents,
	label: z.string(),
	text: z.string(),
});

const yearDataSchema: z.ZodType<TaxYearData> = z.object({
	taxYear: year,
	appointmentDate: opt(day),
	items: z.array(taxItemSchema),
	archived: opt(z.boolean()),
	result: opt(taxResultSchema),
	priorItems: opt(z.array(taxItemSchema)),
});

/** Checks the snapshot in a {@link TaxesResponse}. */
export const taxesSnapshotSchema: z.ZodType<TaxesSnapshot> = z.object({
	years: z.array(year),
	archivedYears: opt(z.array(year)),
	year: opt(yearDataSchema),
	people: z.array(personSchema),
});

/** Checks one reminder on the page. */
export const taxReminderSchema: z.ZodType<TaxReminder> = z.object({
	id: z.enum(["kickoff", "missing_docs", "appointment"]),
	date: day,
	state: z.enum(["upcoming", "due", "overdue"]),
	itemIds: z.array(id),
	title: z.string(),
	text: z.string(),
});

const worksheetRow: z.ZodType<WorksheetRow> = z.object({
	box: z.string(),
	label: z.string(),
	valueText: z.string(),
	copyText: z.string(),
	cents: opt(sum),
	warning: opt(z.string()),
});
const worksheetForm: z.ZodType<WorksheetForm> = z.object({
	itemId: id,
	kind,
	title: z.string(),
	rows: z.array(worksheetRow),
	warning: z.string(),
});
const worksheetMissing: z.ZodType<WorksheetMissing> = z.object({
	itemId: id,
	kind,
	title: z.string(),
	text: z.string(),
});
const worksheetTotal: z.ZodType<WorksheetTotal> = z.object({
	kind,
	box: z.string(),
	label: z.string(),
	cents: sum,
	formCount: z.number().int().min(2),
	text: z.string(),
	copyText: z.string(),
});
const worksheetSection: z.ZodType<WorksheetSection> = z.object({
	id: z.string(),
	title: z.string(),
	forms: z.array(worksheetForm),
	missing: z.array(worksheetMissing),
	totals: z.array(worksheetTotal),
	emptyText: z.string(),
});
/** Checks the H&R Block worksheet (admin only). */
export const worksheetSchema: z.ZodType<Worksheet> = z.object({
	note: z.string(),
	enteredCount: z.number().int().min(0),
	missingCount: z.number().int().min(0),
	summary: z.string(),
	sections: z.array(worksheetSection),
});

const move: z.ZodType<TaxItemMove> = z.object({ to: status, label: z.string(), blockedText: z.string() });

const itemRow: z.ZodType<TaxItemRow> = z.object({
	id,
	formKind: kind,
	formLabel: z.string(),
	label: z.string(),
	holder: z.string(),
	holderText: z.string(),
	status,
	statusText: z.string(),
	hasValues: z.boolean(),
	warning: z.string(),
	whereItLives: z.string(),
	whereText: z.string(),
	carriedFrom: z.boolean(),
	newThisYear: z.boolean(),
	forward: opt(move),
	back: opt(move),
});

const startYear: z.ZodType<TaxStartYear> = z.object({
	taxYear: year,
	copyFromYear: opt(year),
	text: z.string(),
});

const yearAction = { label: z.string(), text: z.string(), blockedText: z.string() };
const yearActionsSchema: z.ZodType<TaxYearActions> = z.object({
	setAside: opt(z.object(yearAction)),
	bringBack: opt(z.object(yearAction)),
	delete: opt(z.object({ ...yearAction, confirmText: z.string() })),
});

/** Checks the built page in a {@link TaxesResponse}. */
export const taxesPageSchema: z.ZodType<TaxesPage> = z.object({
	empty: z.boolean(),
	canEdit: z.boolean(),
	years: z.array(year),
	archivedYears: z.array(year),
	archived: z.boolean(),
	yearActions: opt(yearActionsSchema),
	taxYear: opt(year),
	title: z.string(),
	counts: z.object({
		expected: z.number().int().min(0),
		received: z.number().int().min(0),
		entered: z.number().int().min(0),
		total: z.number().int().min(0),
	}),
	countText: z.string(),
	appointmentText: z.string(),
	result: taxResultViewSchema.nullable(),
	resultText: z.string(),
	reminders: z.array(taxReminderSchema),
	items: z.array(itemRow),
	emptyText: z.string(),
	worksheet: worksheetSchema.nullable(),
	startYear: opt(startYear),
});

/** What the page needs to write one item or the year back. */
export interface TaxMeta {
	/** Send it back as `basis`: a change made since is refused as `stale`. */
	readonly basis: string;
}
/** Checks a {@link TaxMeta}. */
export const taxMetaSchema: z.ZodType<TaxMeta> = z.object({ basis });

/** What `GET /api/taxes` answers. */
export interface TaxesResponse {
	readonly snapshot: TaxesSnapshot;
	readonly page: TaxesPage;
	/** By item id, for every item in `snapshot.year`. */
	readonly items: Readonly<Record<string, TaxMeta>>;
	/** The shown year's own basis (for changing its appointment); null when no year is shown. */
	readonly yearMeta: TaxMeta | null;
}

/** Checks a {@link TaxesResponse}. */
export const taxesResponseSchema: z.ZodType<TaxesResponse> = z.object({
	snapshot: taxesSnapshotSchema,
	page: taxesPageSchema,
	items: z.record(id, taxMetaSchema),
	yearMeta: taxMetaSchema.nullable(),
});

/** What `GET /api/taxes` reads from the query: the tax year to show (the newest when left out). */
export const taxesQuerySchema = z
	.object({
		year: z
			.string()
			.regex(/^\d{4}$/u, { error: "Use a four-digit tax year." })
			.transform(Number)
			.pipe(year)
			.optional(),
	})
	.strict();

const itemInput: z.ZodType<TaxItemInput> = z
	.object({ formKind: kind, label: word, holder: z.string().max(64), whereItLives: word })
	.strict();

/** Body of `POST /api/taxes/years` (admin). */
export interface TaxYearCreateBody {
	readonly requestId: string;
	readonly taxYear: number;
	readonly appointmentDate?: string | undefined;
}
/** Starts a year; its checklist is copied from the newest earlier year. */
export const taxYearCreateBodySchema: z.ZodType<TaxYearCreateBody> = z
	.object({ requestId, taxYear: z.number().int(), appointmentDate: opt(z.string().max(32)) })
	.strict();

/** Body of `PATCH /api/taxes/years` (admin): the appointment day. */
export interface TaxYearEditBody {
	readonly requestId: string;
	readonly taxYear: number;
	readonly basis: string;
	/** "" clears the appointment. */
	readonly appointmentDate: string;
}
/** Checks a {@link TaxYearEditBody}. */
export const taxYearEditBodySchema: z.ZodType<TaxYearEditBody> = z
	.object({ requestId, taxYear: z.number().int(), basis, appointmentDate: z.string().max(32) })
	.strict();

/** Body of `PATCH /api/taxes/years/result`. */
export interface TaxYearResultBody {
	readonly requestId: string;
	readonly taxYear: number;
	readonly basis: string;
	/** The typed result; `null` clears it. */
	readonly result: { readonly kind: string; readonly cents: number } | null;
}
/** Types or clears the year's result (admin only). The kind and range are checked by `taxResultCheck`. */
export const taxYearResultBodySchema: z.ZodType<TaxYearResultBody> = z
	.object({
		requestId,
		taxYear: z.number().int(),
		basis,
		result: z
			.object({ kind: z.string().max(20), cents })
			.strict()
			.nullable(),
	})
	.strict();

/** Body of the set-aside, bring-back and delete routes (MR-455, MR-456). */
export interface TaxYearAsideBody {
	readonly requestId: string;
	readonly taxYear: number;
	readonly basis: string;
}
/** Sets a year aside, brings it back, or deletes it (admin only; three routes, one body). The year is the one the page shows. */
export const taxYearAsideBodySchema: z.ZodType<TaxYearAsideBody> = z
	.object({ requestId, taxYear: z.number().int(), basis })
	.strict();

/** Body of `POST /api/taxes/items` (admin). */
export interface TaxItemCreateBody {
	readonly requestId: string;
	readonly taxYear: number;
	readonly item: TaxItemInput;
}
/** Checks a {@link TaxItemCreateBody}. */
export const taxItemCreateBodySchema: z.ZodType<TaxItemCreateBody> = z
	.object({ requestId, taxYear: z.number().int(), item: itemInput })
	.strict();

/** Body of `PATCH /api/taxes/items/:id` (admin). */
export interface TaxItemEditBody {
	readonly requestId: string;
	readonly basis: string;
	readonly item: TaxItemInput;
}
/** Checks a {@link TaxItemEditBody}. */
export const taxItemEditBodySchema: z.ZodType<TaxItemEditBody> = z
	.object({ requestId, basis, item: itemInput })
	.strict();

/** Body of `PATCH /api/taxes/items/:id/status` (admin). */
export interface TaxItemStatusBody {
	readonly requestId: string;
	readonly basis: string;
	readonly to: TaxItem["status"];
}
/** Checks a {@link TaxItemStatusBody}. */
export const taxItemStatusBodySchema: z.ZodType<TaxItemStatusBody> = z
	.object({ requestId, basis, to: status })
	.strict();

/** Body of `PATCH /api/taxes/items/:id/values` (admin): the numbers off the form. */
export interface TaxItemValuesBody {
	readonly requestId: string;
	readonly basis: string;
	readonly values: TaxValues;
}
/** Checks a {@link TaxItemValuesBody}. */
export const taxItemValuesBodySchema: z.ZodType<TaxItemValuesBody> = z
	.object({ requestId, basis, values: taxValuesSchema })
	.strict();

/** Body of `POST /api/taxes/items/:id/archive` (admin). */
export interface TaxItemArchiveBody {
	readonly requestId: string;
	readonly basis: string;
}
/** Checks a {@link TaxItemArchiveBody}. */
export const taxItemArchiveBodySchema: z.ZodType<TaxItemArchiveBody> = z
	.object({ requestId, basis })
	.strict();

/** The form fields a refusal can name: an item's, the year's and a form's boxes, and `status`. */
export type TaxWriteField = TaxItemField | TaxYearField | TaxField | TaxResultField | "status";

const writeFields = [
	"formKind",
	"label",
	"holder",
	"whereItLives",
	"taxYear",
	"appointmentDate",
	"employerName",
	"employerEin",
	"box1",
	"box2",
	"box3",
	"box4",
	"box5",
	"box6",
	"box7",
	"box12",
	"box16",
	"box17",
	"box2a",
	"name",
	"providerTaxId",
	"amountPaid",
	"childLabel",
	"accountOwnerLabel",
	"amount",
	"totalPaid",
	"taxPortion",
	"resultKind",
	"resultAmount",
	"status",
] as const satisfies readonly TaxWriteField[];

/** The answer to every tax write; a refusal, a stale page and a missing row are not errors. */
export type TaxWriteResult =
	| {
			readonly result: "saved";
			readonly message: string;
			readonly itemId?: string;
			readonly taxYear?: number;
	  }
	| {
			readonly result: "refused";
			readonly message: string;
			readonly errors: Readonly<Partial<Record<TaxWriteField, string>>>;
			readonly first: TaxWriteField | null;
	  }
	| { readonly result: "stale" | "gone"; readonly message: string };

/** Checks a {@link TaxWriteResult}. */
export const taxWriteResultSchema: z.ZodType<TaxWriteResult> = z.union([
	z.object({ result: z.literal("saved"), message: z.string(), itemId: opt(id), taxYear: opt(year) }),
	z.object({
		result: z.literal("refused"),
		message: z.string(),
		errors: z.partialRecord(z.enum(writeFields), z.string()),
		first: z.enum(writeFields).nullable(),
	}),
	z.object({ result: z.enum(["stale", "gone"]), message: z.string() }),
]);

/** Said when the form changed after the page read it. */
export const TAX_STALE_WORDS = "This form was changed since you opened it. Reload the page and try again.";
/** Said when the item is no longer on the list. */
export const TAX_GONE_WORDS = "That form is not on the list any more.";
/** Said when the year is no longer on the list. */
export const TAX_YEAR_GONE_WORDS = "That tax year is not on the list any more.";
/** The line over a refusal's per-field words (the same on the Worker and the mock). */
export const TAX_REFUSED_WORDS = "Some of what you entered needs another look.";

// ---------------------------------------------------------------------------------------------------------------
// AI prefill (admin only): `POST /api/taxes/prefill`
// ---------------------------------------------------------------------------------------------------------------

/** Asks Bob to suggest amounts for a year's childcare, NEST 529 and vehicle tax forms. */
export interface TaxPrefillBody {
	readonly taxYear: number;
}
/** Checks the body of `POST /api/taxes/prefill` (admin). */
export const taxPrefillBodySchema: z.ZodType<TaxPrefillBody> = z.object({ taxYear: year }).strict();

const prefillName = z.object({
	ref: z.string().min(1).max(10),
	name: z.string().min(1).max(60),
	count: z.number().int().min(1),
	totalCents: z.number().int().min(1).max(TAX_WIRE_MAX_CENTS),
});

const prefillProposal: z.ZodType<TaxPrefillProposal> = z.object({
	formKind: z.enum(TAX_FORM_KINDS),
	fieldKey: z.string().min(1).max(40),
	label: z.string().min(1).max(80),
	names: z.array(prefillName).min(1).max(120),
	totalCents: z.number().int().min(0).max(TAX_WIRE_MAX_CENTS),
});

/**
 * What a prefill answers. A refusal to work (resting, no model, an answer that couldn't be read) is still an answer, never an
 * error: only a body that doesn't fit, or a person who isn't the admin, is. Nothing about a proposal is stored.
 */
export type TaxPrefillResult =
	| {
			readonly kind: "proposal";
			readonly taxYear: number;
			readonly proposals: readonly TaxPrefillProposal[];
			/** Groups the model proposed that did not pass the checks and were thrown away. */
			readonly dropped: number;
			/** How many places the year's spending was grouped into for the model, and how many more were cut for size. */
			readonly looked: number;
			readonly omitted: number;
	  }
	| { readonly kind: "resting"; readonly text: string; readonly back: string }
	| { readonly kind: "unavailable"; readonly text: string }
	| { readonly kind: "junk"; readonly text: string };

/** Checks a {@link TaxPrefillResult}. */
export const taxPrefillResultSchema: z.ZodType<TaxPrefillResult> = z.union([
	z.object({
		kind: z.literal("proposal"),
		taxYear: year,
		proposals: z.array(prefillProposal).max(3),
		dropped: z.number().int().min(0),
		looked: z.number().int().min(0),
		omitted: z.number().int().min(0),
	}),
	z.object({ kind: z.literal("resting"), text: z.string(), back: z.string() }),
	z.object({ kind: z.literal("unavailable"), text: z.string() }),
	z.object({ kind: z.literal("junk"), text: z.string() }),
]);

/** The words for each way a prefill can fail to give a proposal (the Worker and the mock say the same). */
export const TAX_PREFILL_UNAVAILABLE_WORDS =
	"Bob's model isn't available right now, so there is nothing to suggest. Nothing was changed. Try again later.";
/** Said when the model's answer couldn't be read. */
export const TAX_PREFILL_JUNK_WORDS = "Bob couldn't read his own answer: try again. Nothing was changed.";
/** Said when the year has no form a prefill can fill. */
export const TAX_PREFILL_NONE_WORDS =
	"This year has no childcare, NEST 529 or vehicle tax form to suggest an amount for. Add one first.";
