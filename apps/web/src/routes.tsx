/**
 * Every page of the app, in one list. To add a page: write its component, add a route here. `/` sends each
 * person to their landing page by role.
 */

import { useCallback, useEffect, useState } from "preact/hooks";
import { APP_NAME } from "./app-name.ts";
import { LoadStatus } from "./components/LoadStatus.tsx";
import { lazyPage } from "./lazy-page.tsx";
import { getDataSource, MOCK_MODE } from "./data/index.ts";
import { personOfSession } from "./data/signed-in.ts";
import type { DataSource, Role } from "./data/data-source.ts";
import { galleryPartFrom } from "./gallery-parts.ts";
import { LazyGallery } from "./lazy-gallery.tsx";
import { EmergencyPage } from "./pages/help/EmergencyPage.tsx";
import { HelpPage } from "./pages/help/HelpPage.tsx";
import { loadHelp, loadRole } from "./pages/help/load.ts";
import { DesktopOnly } from "./components/DesktopOnly.tsx";
import { LogOutFallback } from "./pages/account/LogOutFallback.tsx";
import type { AvatarPerson } from "./avatar-model.ts";
import { sessionChanged } from "./session-refresh.ts";
import { navCounts } from "./nav-counts.ts";
import { HubPage } from "./pages/hub/HubPage.tsx";
import { SpendPage } from "./pages/spend/SpendPage.tsx";
import { ENVELOPE_CHARGES_ROUTE, PATHS } from "./paths.ts";
import { cameFrom, navigate } from "./router.ts";
import { accountLinks, hubLinks, type HubId, type Route } from "./route-match.ts";
import { useLoaded } from "./use-loaded.ts";

const DashboardPage = lazyPage((p) => p.DashboardPage, "Dashboard");
const AliasesPage = lazyPage((p) => p.AliasesPage, "Aliases");
const CleanupPage = lazyPage((p) => p.CleanupPage, "Merchant cleanup");
const CardsPage = lazyPage((p) => p.CardsPage, "Cards");
const TagsPage = lazyPage((p) => p.TagsPage, "Tags");
const RecurringPage = lazyPage((p) => p.RecurringPage, "Recurring items");
const BobPage = lazyPage((p) => p.BobPage, "Ask Bob");
const BreakdownPage = lazyPage((p) => p.BreakdownPage, "Spending breakdown");
const EnvelopesPage = lazyPage((p) => p.EnvelopesPage, "Envelopes");
const ReportPage = lazyPage((p) => p.ReportPage, "Report a problem");
const BillCalendarPage = lazyPage((p) => p.BillCalendarPage, "Bill calendar");
const DebtsPage = lazyPage((p) => p.DebtsPage, "Debts");
const CollegePage = lazyPage((p) => p.CollegePage, "College");
const RetirementPage = lazyPage((p) => p.RetirementPage, "Retirement");
const TaxesPage = lazyPage((p) => p.TaxesPage, "Taxes");
const ChristmasPage = lazyPage((p) => p.ChristmasPage, "Christmas");
const PlannedPage = lazyPage((p) => p.PlannedPage, "Planned costs");
const ReceiptsPage = lazyPage((p) => p.ReceiptsPage, "Receipts");
const RemindersPage = lazyPage((p) => p.RemindersPage, "Reminders");
const PlansPage = lazyPage((p) => p.PlansPage, "Savings plans");
const WhatIfPage = lazyPage((p) => p.WhatIfPage, "What if");
const YearReviewPage = lazyPage((p) => p.YearReviewPage, "Year in review");
const RecapPage = lazyPage((p) => p.RecapPage, "Monthly recap");
const EnvelopeChargesPage = lazyPage((p) => p.EnvelopeChargesPage, "Envelope");
const MoneyMovementsPage = lazyPage((p) => p.MoneyMovementsPage, "Money movements");
const LedgerPage = lazyPage((p) => p.LedgerPage, "The Lynx Ledger");
const LedgerSearchRoute = lazyPage((p) => p.LedgerSearchRoute, "Search the Ledger");
const ReconcilePage = lazyPage((p) => p.ReconcilePage, "Reconcile");
const AccountDetails = lazyPage((p) => p.AccountDetails, "Your account");
const AccountPage = lazyPage((p) => p.AccountPage, "Your account");
const SettingsPage = lazyPage((p) => p.SettingsPage, "Settings");
const SetupPage = lazyPage((p) => p.SetupPage, "Household setup");

/** Where `/` sends each role: both to Partner's page; the admin reaches the dashboard from the Menu. */
export const landingByRole: Readonly<Record<Role, string>> = {
	member: PATHS.spend,
	admin: PATHS.spend,
};

/** `/`: reads who is using the app, then replaces itself with that person's page (Back doesn't return here). */
export function Landing({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadSession = useCallback(() => load().then((source) => source.session()), [load]);
	const [state, retry] = useLoaded(loadSession);
	useEffect(() => {
		if (state.kind === "ready") navigate(landingByRole[state.value.role], { replace: true });
	}, [state]);
	return (
		<div class="route-note">
			<h1 class="page-title">{APP_NAME}</h1>
			<LoadStatus
				state={state.kind === "ready" ? "loading" : state.kind}
				title="Couldn't tell who is using the app"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Partner's page once its data source is ready (or "Loading…" / an error with Try again until then). */
export function SpendRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <SpendPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Can I spend this?</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** The admin's dashboard once its data source is ready (or "Loading…" / an error with Try again until then). */
export function DashboardRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <DashboardPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Dashboard</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** The Lynx Ledger once its data source is ready (or "Loading…" / an error with Try again until then). */
export function LedgerRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <LedgerPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">The Lynx Ledger</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Reconcile: needs to know the role first. The admin gets the page on any screen (a phone included: the admin checks
 * the bank pull from a phone); anyone else gets a plain "This page is for the admin" note, never the page or its data.
 */
export function ReconcileRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <ReconcilePage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Reconcile</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Settings: needs to know the role first. The admin gets the page (the SimpleFIN connection); anyone else gets a plain "This
 * page is for the admin" note and the page's data is never read. It fits a phone, so no desktop-only wrapper.
 */
export function SettingsRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <SettingsPage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Settings</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Household setup: needs to know the role first. The admin gets the wizard; anyone else gets a plain "This page is for the admin"
 * note and none of the household's data is read. It fits a phone, so no desktop-only wrapper.
 */
export function SetupRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <SetupPage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Household setup</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Aliases: needs to know the role first. The admin gets the page; anyone else gets a plain "This page is for the admin" note and
 * the page's data is never read. It fits a phone (stacked cards), so no desktop-only wrapper.
 */
export function AliasesRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <AliasesPage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Aliases</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Merchant cleanup: needs to know the role first. The admin gets the wizard; anyone else gets a plain "This page is for the admin" note and
 * the page's data is never read. It fits a phone (one card at a time), so no desktop-only wrapper.
 */
export function CleanupRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <CleanupPage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Merchant cleanup</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Tags: needs to know the role first. The admin gets the page; anyone else gets a plain "This page is for the admin" note and the
 * page's data is never read. It fits a phone (stacked cards), so no desktop-only wrapper.
 */
export function TagsRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <TagsPage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Tags</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Cards: needs to know the role first. The admin gets the page; anyone else gets a plain "This page is for the admin" note and
 * the page's data is never read. It fits a phone (stacked cards), so no desktop-only wrapper.
 */
export function CardsRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <CardsPage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Cards</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Recurring items: same shape as Aliases. The admin gets the editor; anyone else gets a plain "This page is for the admin" note and
 * the page's data is never read.
 */
export function RecurringRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <RecurringPage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Recurring items</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Envelopes: both people read it and both edit custom and fund envelopes (MR-132), so it takes the role only for its words. It
 * fits a phone (stacked cards), so no desktop-only wrapper.
 */
export function EnvelopesRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") return <EnvelopesPage role={state.value.role} source={state.value.source} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Envelopes</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** The Bill calendar: both people read it (it reads Partner's snapshot, which already holds back what a Member may not see), so it needs no role. */
export function BillCalendarRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <BillCalendarPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Bill calendar</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Savings plans: both people read and write it, and the Worker decides who sees which plan, so it needs no role. */
export function PlansRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <PlansPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Savings plans</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** College: both people read the page (the Worker answers the role in `canEdit`), so it needs no role here. */
export function CollegeRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <CollegePage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">College</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Retirement: both people can read it (the page answers the role in `canEdit`); it is a row in Goals. */
export function RetirementRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <RetirementPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Retirement</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Debts: both people read the household's list (the Worker answers the role in `page.canEdit`), so it needs no role here. */
export function DebtsRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <DebtsPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Debts</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Reminders: both people share one list, so it needs no role here. */
export function RemindersRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <RemindersPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Reminders</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Receipts: both people add and check them, so it needs no role here; the server hides what is private to the other (MR-505). */
export function ReceiptsRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <ReceiptsPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Receipts</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Taxes: both people read the checklist and the result, the admin alone the numbers (the Worker answers the role in `page.canEdit` and strips a member's numbers), so it needs no role here. It is a
 * wide-screen page: below 56rem the "This screen is desktop only" card is shown and the page's data is never read.
 */
export function TaxesRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	return (
		<DesktopOnly title="Taxes">
			{state.kind === "ready" ? (
				<TaxesPage source={state.value} />
			) : (
				<div class="route-note">
					<h1 class="page-title">Taxes</h1>
					<LoadStatus
						state={state.kind}
						title="Couldn't load the page"
						message="Check the connection and try again."
						onRetry={retry}
					/>
				</div>
			)}
		</DesktopOnly>
	);
}

/** Christmas: both people use it (the admin alone closes a year, and the page hides that button from a member), so it needs no role here. */
export function ChristmasRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <ChristmasPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Christmas</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Planned costs: both people use it (the adder or the admin changes a row), so it needs no role here. */
export function PlannedCostsRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <PlannedPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Planned costs</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** What if: both people use it, and it only reads Partner's snapshot (nothing is saved), so it needs no role. */
export function WhatIfRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <WhatIfPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">What if</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Monthly recap: both people read it and the Worker decides what each may see by name, so it needs no role. */
export function RecapRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <RecapPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Monthly recap</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Year in review: both people read it and the Worker decides what each may see by name, so it needs no role. */
export function YearReviewRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <YearReviewPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Year in review</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** The Spending breakdown once its data source is ready (or "Loading…" / an error with Try again until then). */
export function BreakdownRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <BreakdownPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Spending breakdown</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Report a problem: both people use it; it needs no role. It reads the page the person came from, to prefill which page it was about. */
export function ReportRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") {
		return <ReportPage source={state.value} cameFrom={cameFrom.value} demo={MOCK_MODE} />;
	}
	return (
		<div class="route-note">
			<h1 class="page-title">Report a problem</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/** Ask Bob: both people use it and it reads nothing of its own (Bob answers for whoever is signed in), so it needs no role. */
export function BobRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <BobPage source={state.value} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Ask Bob</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * One envelope's charges (`/envelopes/:id`): reads the Lynx Ledger's snapshot, so it needs no role. The id is the address's
 * (an empty one, from a broken address, is no envelope: the page says so). It fits a phone, so no desktop-only wrapper.
 */
export function EnvelopeChargesRoute({
	envelopeId,
	load = getDataSource,
}: {
	envelopeId: string;
	load?: () => Promise<DataSource>;
}) {
	const [state, retry] = useLoaded(load);
	if (state.kind === "ready") return <EnvelopeChargesPage source={state.value} envelopeId={envelopeId} />;
	return (
		<div class="route-note">
			<h1 class="page-title">Envelope</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load this envelope"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Money movements: needs to know the role first. The admin gets the page; anyone else gets a plain "This page is for the admin" note
 * and the page's data is never read. It fits a phone (stacked cards), so no desktop-only wrapper.
 */
export function MoneyMovementsRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadWho = useCallback(
		() => load().then(async (source) => ({ source, role: (await source.session()).role })),
		[load],
	);
	const [state, retry] = useLoaded(loadWho);
	if (state.kind === "ready") {
		return <MoneyMovementsPage role={state.value.role} source={state.value.source} />;
	}
	return (
		<div class="route-note">
			<h1 class="page-title">Money movements</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message="Check the connection and try again."
				onRetry={retry}
			/>
		</div>
	);
}

/**
 * Account: who is signed in, their role, and Log out. Everyone has it (no role check: it shows only the viewer's own
 * facts). It reads the session itself, since the name and the sign-out address come from it. A session with no name for
 * the person gets the same "Couldn't load" note with Try again as any page.
 */
export function AccountRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadFacts = useCallback(async () => {
		const source = await load();
		const session = await source.session();
		// A login with no name on file still gets the page (and its Log out), saying so, not a retry that can't work.
		const person = personOfSession(session) ?? {
			id: session.personId,
			name: "No name on file",
			avatar: null,
		};
		return { source, facts: { person, role: session.role, signOutUrl: session.signOutUrl, demo: MOCK_MODE } };
	}, [load]);
	const [state, retry] = useLoaded(loadFacts);
	// What was saved here (name, picture): the name-and-role card shows it at once, and the shell reads the session again.
	const [saved, setSaved] = useState<AvatarPerson | undefined>(undefined);
	if (state.kind === "ready") {
		const { source, facts } = state.value;
		const person = saved ?? facts.person;
		return (
			<AccountPage facts={{ ...facts, person }} links={accountLinks(routes, facts.role)}>
				<AccountDetails
					source={source}
					person={person}
					onChanged={(profile) => {
						setSaved({
							...facts.person,
							name: profile.name,
							avatar: profile.avatar,
							colour: profile.colour,
							picture: profile.picture,
						});
						sessionChanged();
					}}
				/>
			</AccountPage>
		);
	}
	return (
		<div class="route-note">
			<h1 class="page-title">Your account</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't load your account"
				message="Check the connection and try again."
				onRetry={retry}
			/>
			{state.kind === "error" && <LogOutFallback />}
		</div>
	);
}

/** A hub: a page of links to the pages it holds. It reads nothing: the rows come from the table, the counts from the shell. */
export function HubRoute({ hub, title }: { hub: HubId; title: string }) {
	return <HubPage title={title} rows={hubLinks(routes, hub, navCounts.value)} />;
}

/** Help: fixed words, and the admin's name from the data (the words still show when it can't be read). */
export function HelpRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadFacts = useCallback(() => loadHelp(load), [load]);
	const loadWho = useCallback(() => loadRole(load), [load]);
	return <HelpPage load={loadFacts} loadRole={loadWho} />;
}

/** Emergency: what to do when the admin can't be reached (the same facts as Help). */
export function EmergencyRoute({ load = getDataSource }: { load?: () => Promise<DataSource> }) {
	const loadFacts = useCallback(() => loadHelp(load), [load]);
	const loadWho = useCallback(() => loadRole(load), [load]);
	return <EmergencyPage load={loadFacts} loadRole={loadWho} />;
}

/**
 * Every page of the app: `App` matches the address against this list and builds the navigation from it. See `Route` for
 * what each field does.
 */
export const routes: readonly Route[] = [
	{
		path: PATHS.home,
		title: APP_NAME,
		navExcluded: "Redirects each person to their landing page",
		render: () => <Landing />,
	},
	{
		path: PATHS.spend,
		title: "Can I spend this?",
		askBobDock: true,
		nav: "Can I spend this?",
		render: () => <SpendRoute />,
	},
	{
		path: PATHS.dashboard,
		title: "Dashboard",
		askBobDock: true,
		nav: "Dashboard",
		// The count of open warning flags (`flags-count.ts`): "3" drawn, ", 3 flags" in words, ", 1 flag" for one.
		badgeNoun: "flags",
		badgeNounOne: "flag",
		render: () => <DashboardRoute />,
	},
	{
		path: PATHS.ledger,
		title: "The Lynx Ledger",
		askBobDock: true,
		nav: "The Lynx Ledger",
		render: () => <LedgerRoute />,
	},
	{
		path: PATHS.ledgerSearch,
		title: "Search the Ledger",
		navExcluded: "Reached from the Search link on the Lynx Ledger, never from the Menu",
		render: () => <LedgerSearchRoute />,
	},
	{
		path: PATHS.envelopes,
		title: "Envelopes",
		askBobDock: true,
		nav: "Envelopes",
		render: () => <EnvelopesRoute />,
	},
	{
		path: PATHS.bills,
		title: "Bills and dates",
		nav: "Bills and dates",
		hub: "bills",
		// What its rows count: the reminders that are due.
		badgeNoun: "due",
		render: () => <HubRoute hub="bills" title="Bills and dates" />,
	},
	{
		path: PATHS.goals,
		title: "Goals",
		nav: "Goals",
		hub: "goals",
		render: () => <HubRoute hub="goals" title="Goals" />,
	},
	{
		path: PATHS.reports,
		title: "Reports",
		nav: "Reports",
		hub: "reports",
		render: () => <HubRoute hub="reports" title="Reports" />,
	},
	{
		path: PATHS.bob,
		title: "Ask Bob",
		nav: "Ask Bob",
		render: () => <BobRoute />,
	},
	{
		path: PATHS.billCalendar,
		title: "Bill calendar",
		nav: "Bill calendar",
		home: "bills",
		about: "What is due, day by day.",
		render: () => <BillCalendarRoute />,
	},
	{
		path: PATHS.reminders,
		title: "Reminders",
		nav: "Reminders",
		home: "bills",
		about: "The things to do by a date, shared by both of you.",
		// The count of open reminders that are due or overdue (`reminders-count.ts`): "2" drawn, ", 2 due" in words.
		badgeNoun: "due",
		render: () => <RemindersRoute />,
	},
	{
		path: PATHS.planned,
		title: "Planned costs",
		nav: "Planned costs",
		home: "bills",
		about: "One-off costs coming up, so they are not a surprise.",
		render: () => <PlannedCostsRoute />,
	},
	{
		path: PATHS.receipts,
		title: "Receipts",
		nav: "Receipts",
		home: "bills",
		about: "Photos and PDFs of receipts, and what was read from them.",
		render: () => <ReceiptsRoute />,
	},
	{
		path: PATHS.plans,
		title: "Savings plans",
		nav: "Savings plans",
		home: "goals",
		about: "Save up for something, a bit at a time.",
		render: () => <PlansRoute />,
	},
	{
		path: PATHS.christmas,
		title: "Christmas",
		nav: "Christmas",
		home: "goals",
		about: "Gift lists, budgets and the Christmas fund.",
		render: () => <ChristmasRoute />,
	},
	{
		path: PATHS.debts,
		title: "Debts",
		nav: "Debts",
		home: "goals",
		about: "What is owed and the plan to pay it off.",
		render: () => <DebtsRoute />,
	},
	{
		// In Goals for both people: a Member reads it, only the admin changes it (the Worker decides).
		path: PATHS.retirement,
		title: "Retirement",
		nav: "Retirement",
		home: "goals",
		about: "What savings and Social Security may make a month in retirement, as ranges.",
		render: () => <RetirementRoute />,
	},
	{
		path: PATHS.college,
		title: "College",
		nav: "College",
		home: "goals",
		about: "What college may cost each kid, and what their 529 savings may cover.",
		render: () => <CollegeRoute />,
	},
	{
		path: PATHS.recap,
		title: "Monthly recap",
		nav: "Monthly recap",
		home: "reports",
		about:
			"How last month went against the average of the six before it, by envelope and store, and who spent it.",
		render: () => <RecapRoute />,
	},
	{
		path: PATHS.yearReview,
		title: "Year in review",
		nav: "Year in review",
		home: "reports",
		about:
			"Where the year's money went: what each envelope took, the stores you spent most at, what the funds saved and seven short insights.",
		render: () => <YearReviewRoute />,
	},
	{
		path: PATHS.breakdown,
		title: "Spending breakdown",
		nav: "Spending breakdown",
		home: "reports",
		about: "One fund's or one tag's spending as a PDF, to email or hand to someone.",
		render: () => <BreakdownRoute />,
	},
	{
		path: PATHS.whatIf,
		title: "What if",
		nav: "What if",
		home: "reports",
		about: "Try a raise, a lost job or a cut, without saving anything.",
		render: () => <WhatIfRoute />,
	},
	{
		path: PATHS.taxes,
		title: "Taxes",
		nav: "Taxes",
		home: "reports",
		about: "A tax checklist and an estimate of what the year will cost.",
		desktopOnly: true,
		render: () => <TaxesRoute />,
	},
	{
		path: ENVELOPE_CHARGES_ROUTE,
		title: "Envelope charges",
		navExcluded: "Reached from an envelope's card or row, never from the Menu",
		render: (id) => <EnvelopeChargesRoute envelopeId={id ?? ""} />,
	},
	{
		path: PATHS.reconcile,
		title: "Reconcile",
		nav: "Reconcile",
		audience: "admin",
		home: "account",
		accountSection: "Manage",
		about: "Check the bank's latest lines against what was entered.",
		render: () => <ReconcileRoute />,
	},
	{
		path: PATHS.aliases,
		title: "Aliases",
		nav: "Aliases",
		audience: "admin",
		home: "account",
		accountSection: "Manage",
		about: "Bank words that name a merchant, and the envelope they usually go to.",
		render: () => <AliasesRoute />,
	},
	{
		path: PATHS.cleanup,
		title: "Merchant cleanup",
		nav: "Merchant cleanup",
		audience: "admin",
		home: "account",
		accountSection: "Manage",
		about: "Walk the merchants the bank names, one at a time, and give each a clean name.",
		render: () => <CleanupRoute />,
	},
	{
		path: PATHS.cards,
		title: "Cards",
		nav: "Cards",
		audience: "admin",
		home: "account",
		accountSection: "Manage",
		about: "Which card ends in which four digits, and who it belongs to.",
		render: () => <CardsRoute />,
	},
	{
		path: PATHS.tags,
		title: "Tags",
		nav: "Tags",
		audience: "admin",
		home: "account",
		accountSection: "Manage",
		about: "The tags the household chose on purpose, like bill or subscription.",
		render: () => <TagsRoute />,
	},
	{
		path: PATHS.recurring,
		title: "Recurring items",
		nav: "Recurring",
		audience: "admin",
		home: "account",
		accountSection: "Manage",
		about: "Bills and paychecks that come back every week or month.",
		render: () => <RecurringRoute />,
	},
	{
		path: PATHS.setup,
		title: "Household setup",
		nav: "Household setup",
		audience: "admin",
		home: "account",
		accountSection: "Manage",
		about: "Step by step: the bank, paydays, envelopes and the few numbers a new household needs.",
		render: () => <SetupRoute />,
	},
	{
		path: PATHS.moneyMovements,
		title: "Money movements",
		nav: "Money movements",
		audience: "admin",
		home: "account",
		accountSection: "Manage",
		about: "Words that mean money moving between the household's own pots.",
		render: () => <MoneyMovementsRoute />,
	},
	{
		path: PATHS.account,
		title: "Your account",
		nav: "Account",
		home: "foot",
		render: () => <AccountRoute />,
	},
	{
		path: PATHS.settings,
		title: "Settings",
		nav: "Settings",
		audience: "admin",
		home: "account",
		about: "The bank connection, and the household's numbers and rules.",
		render: () => <SettingsRoute />,
	},
	{
		path: PATHS.report,
		title: "Report a problem",
		nav: "Report a problem",
		home: "account",
		about: "Something broken, confusing or missing? Say what went wrong and it is sent to be fixed.",
		render: () => <ReportRoute />,
	},
	{
		path: PATHS.help,
		title: "Help",
		navExcluded: "A footer link on Partner's page and the dashboard (HelpLinks)",
		render: () => <HelpRoute />,
	},
	{
		path: PATHS.emergency,
		title: "Emergency",
		navExcluded: "A footer link on Partner's page and the dashboard (HelpLinks)",
		render: () => <EmergencyRoute />,
	},
	{
		path: PATHS.gallery,
		title: "Component gallery",
		navExcluded: "A developer page: not for the household",
		render: () => <LazyGallery part={galleryPartFrom(location.search)} />,
	},
];
