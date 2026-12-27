/**
 * The Spending breakdown page's states for `/gallery`: the pure `BreakdownView` on a made-up report, in each way the page can
 * look. Sample words only: none of it is the mock household.
 */

import { parseIsoDate, type BreakdownPage, type BreakdownReport } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { BreakdownView, type BreakdownViewProps } from "./pages/breakdown/BreakdownPage.tsx";
import { EMPTY_FORM, type BreakdownForm, type PdfState } from "./pages/breakdown/breakdown-controller.ts";

const TODAY = parseIsoDate("2026-12-03");

const FUND: BreakdownReport = {
	title: "Sample fund",
	periodText: "Nov 1, 2026 to Dec 3, 2026",
	lines: [
		{
			id: "1",
			date: parseIsoDate("2026-11-05"),
			dayText: "Nov 5, 2026",
			name: "Sample Toy Shop",
			kind: "spent",
			amountCents: -4_500,
			partOfLarger: false,
		},
		{
			id: "2",
			date: parseIsoDate("2026-11-20"),
			dayText: "Nov 20, 2026",
			name: "Sample Department Store With A Very Long Name That Has To Wrap",
			kind: "spent",
			amountCents: -123_456,
			partOfLarger: true,
		},
	],
	figures: [
		{ label: "Started with", cents: 200_000 },
		{ label: "Spent", cents: 127_956 },
		{ label: "Left", cents: 72_044 },
	],
	plannedLeftOut: 1,
	receipts: [
		{
			id: "r1",
			lineId: "1",
			name: "Sample Toy Shop",
			dayText: "Nov 5, 2026",
			amountCents: -4_500,
			file: "image/jpeg",
			showsMore: false,
		},
		{
			id: "r2",
			lineId: "2",
			name: "Sample Department Store With A Very Long Name That Has To Wrap",
			dayText: "Nov 20, 2026",
			amountCents: -123_456,
			file: "application/pdf",
			showsMore: true,
		},
	],
};

const TAG: BreakdownReport = {
	title: "#sample",
	periodText: "Nov 5, 2026 to Dec 3, 2026",
	lines: [
		{
			id: "1",
			date: parseIsoDate("2026-11-05"),
			dayText: "Nov 5, 2026",
			name: "Sample Shoe Shop",
			note: "Winter boots",
			kind: "spent",
			amountCents: -6_000,
			partOfLarger: false,
		},
		{
			id: "2",
			date: parseIsoDate("2026-11-09"),
			dayText: "Nov 9, 2026",
			name: "Sample Shoe Shop",
			kind: "back",
			amountCents: 1_500,
			partOfLarger: false,
		},
	],
	figures: [
		{ label: "Spent", cents: 6_000 },
		{ label: "Came back", cents: 1_500 },
		{ label: "Total", cents: 4_500 },
	],
	plannedLeftOut: 0,
	receipts: [],
};

const page = (report?: BreakdownReport, over: Partial<BreakdownPage> = {}): BreakdownPage => ({
	today: TODAY,
	funds: [{ id: "sample", name: "Sample fund" }],
	tags: [{ key: "sample", label: "#sample" }],
	...(report === undefined ? {} : { report }),
	...over,
});

const nothing = (): void => undefined;

function view(over: Partial<BreakdownViewProps> & { form?: BreakdownForm }) {
	return (
		<BreakdownView
			state={{ kind: "ready", page: page() }}
			form={EMPTY_FORM}
			pdf={{ kind: "none" }}
			canShare={false}
			shareError=""
			onChoose={nothing}
			onWrite={nothing}
			onMake={nothing}
			onShare={nothing}
			onRetry={nothing}
			{...over}
		/>
	);
}

const fundForm: BreakdownForm = { ...EMPTY_FORM, pick: "fund:sample", heading: "Sample fund" };

const ready = (): PdfState => ({
	kind: "ready",
	url: "#gallery",
	file: new File([], "sample-fund-2026-12-03.pdf", { type: "application/pdf" }),
	pages: 1,
	unopened: [],
});

/** Every `/gallery` state of the Spending breakdown page: loading, failed, what can be picked, the PDF and a date mistake. */
export function breakdownStates(): { readonly title: string; readonly node: ComponentChildren }[] {
	return [
		{ title: "Loading", node: view({ state: { kind: "loading" } }) },
		{
			title: "Couldn't load",
			node: view({ state: { kind: "error", message: "Check the connection and try again." } }),
		},
		{ title: "Nothing picked", node: view({}) },
		{
			title: "Nothing to pick",
			node: view({ state: { kind: "ready", page: page(undefined, { funds: [], tags: [] }) } }),
		},
		{ title: "A fund", node: view({ state: { kind: "ready", page: page(FUND) }, form: fundForm }) },
		{
			title: "A tag with notes and money back",
			node: view({
				state: { kind: "ready", page: page(TAG) },
				form: { ...EMPTY_FORM, pick: "tag:sample", heading: "#sample", includeNotes: true },
			}),
		},
		{
			title: "PDF ready, with sharing",
			node: view({
				state: { kind: "ready", page: page(FUND) },
				form: fundForm,
				pdf: ready(),
				canShare: true,
			}),
		},
		{
			title: "No heading, and the PDF failed",
			node: view({
				state: { kind: "ready", page: page(FUND) },
				form: { ...fundForm, heading: "" },
				pdf: { kind: "failed", message: "The PDF couldn't be made. Try again." },
			}),
		},
		{
			title: "The pick is gone",
			node: view({ state: { kind: "ready", page: page(undefined, { notFound: true }) } }),
		},
		{
			title: "Days the wrong way round",
			node: view({
				state: { kind: "ready", page: page(FUND) },
				form: { ...fundForm, from: "2026-12-01", to: "2026-11-01" },
			}),
		},
	];
}
