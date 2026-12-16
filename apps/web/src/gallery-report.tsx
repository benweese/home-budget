/**
 * The Report a problem page's states for `/gallery`: each is the pure `ReportView` on made-up words, with what is typed, said and
 * sent set by hand. Kept out of `Gallery.tsx` so that file stays a list.
 */

import type { ComponentChildren } from "preact";
import { ReportView, type ReportUi } from "./pages/report/ReportPage.tsx";

const UI: ReportUi = {
	text: "",
	page: "/ledger",
	error: undefined,
	phase: { kind: "idle" },
	focus: { id: "none", seq: 0 },
	onText: () => {},
	onPage: () => {},
	onSend: () => {},
	onAnother: () => {},
};

const TYPED = "The Save button on the edit form does nothing when I press it.";

const view = (on: boolean, ui: Partial<ReportUi> = {}, demo = false): ComponentChildren => (
	<ReportView on={on} demo={demo} ui={{ ...UI, ...ui }} />
);

/** Every state, in the order the gallery shows them. */
export const reportStates = (): readonly { readonly title: string; readonly node: ComponentChildren }[] => [
	{ title: "Report a problem: a first visit, the page filled in", node: view(true) },
	{ title: "Report a problem: no page to fill in", node: view(true, { page: "" }) },
	{ title: "Report a problem: words typed", node: view(true, { text: TYPED }) },
	{
		title: "Report a problem: near the limit",
		node: view(true, { text: "x".repeat(990) }),
	},
	{
		title: "Report a problem: at the limit",
		node: view(true, { text: "x".repeat(1000) }),
	},
	{
		title: "Report a problem: Send pressed with nothing typed",
		node: view(true, { error: "Say what went wrong first." }),
	},
	{
		title: "Report a problem: sending",
		node: view(true, { text: TYPED, phase: { kind: "sending" } }),
	},
	{
		title: "Report a problem: sent",
		node: view(true, { phase: { kind: "sent", number: 12 } }),
	},
	{
		title: "Report a problem: too many reports this hour",
		node: view(true, { text: TYPED, phase: { kind: "limit" } }),
	},
	{
		title: "Report a problem: too many changes at once",
		node: view(true, {
			text: TYPED,
			phase: {
				kind: "busy",
				message:
					"That's a lot of changes in a short time. Nothing was lost. Wait about 13 seconds and try again.",
			},
		}),
	},
	{
		title: "Report a problem: GitHub didn't take it",
		node: view(true, { text: TYPED, phase: { kind: "failed" } }),
	},
	{
		title: "Report a problem: the server can't be reached",
		node: view(true, { text: TYPED, phase: { kind: "unreachable" } }),
	},
	{ title: "Report a problem: not set up yet", node: view(false) },
	{
		title: "Report a problem: found not to be set up when sending",
		node: view(true, { text: TYPED, phase: { kind: "off" } }),
	},
	{ title: "Report a problem: the demo", node: view(true, {}, true) },
];
