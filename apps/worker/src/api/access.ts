/**
 * Who may call what: the table every route is listed in. `ADMIN_ACTIONS` names the things only an Admin may do
 * (Settings, the Reconcile page, the recurring / alias / card / money-movement editors, SimpleFIN, unlocking, weekly
 * envelope amounts, a fund's money); `API_ROUTES` lists every route with its access. The Envelopes page's save, close and reopen are `any` (MR-132: both
 * people make, change, close and reopen custom and fund envelopes); a fund's money is the Admin's. A test fails when a registered route is missing
 * here (or a row here has no route), so a new route has to be classified, and when a Member can reach an Admin row.
 */

/** What only an Admin may do, as it reads after "Only an Admin can …". */
export const ADMIN_ACTIONS = {
	settings: "see or change Settings",
	reconcile: "open the Reconcile page",
	recurring: "see or change the recurring items",
	aliases: "see or change the aliases",
	cards: "see or change the cards",
	tags: "see or change the defined tag list",
	saleEvents: "add or change a sale event",
	movements: "see or change the money movements",
	simplefin: "see or change the SimpleFIN connection",
	unlock: "unlock or lock again an entry, or unlock a day",
	bulkFix: "find lines on the Ledger and fix their envelopes in bulk",
	closeWeek: "close a weekly envelope for the week, or reopen it",
	weeklyAmounts: "see or change weekly envelope amounts",
	fundMoney:
		"change a fund's money: money back from savings, giving money back, or correcting what it has left",
	debts: "add or change a debt, mark one paid off, or set up, change or end a debt management plan",
	retirement:
		"add or change retirement accounts, balances, birth months, Social Security estimates and assumptions",
	christmasClose: "close a Christmas year",
	christmasBuyers: "change who buys Christmas gifts",
	college: "add, change or remove a kid on the College page, or change its assumptions",
	taxes:
		"start a tax year, set it aside, bring it back or delete it, type its result, or add, change, move, fill in or remove a tax form",
} as const;

/** One of the things only an Admin may do; `requireAdmin` takes it to guard a route. */
export type AdminAction = keyof typeof ADMIN_ACTIONS;

const LABELS = new Map<string, string>(Object.entries(ADMIN_ACTIONS));

const isAdminAction = (name: string): name is AdminAction => LABELS.has(name);

/** Every admin action, as a typed list. */
export const ADMIN_ACTION_NAMES: readonly AdminAction[] = Object.keys(ADMIN_ACTIONS).filter(isAdminAction);

/** What the action is, as it reads after "Only an Admin can …". */
export const adminActionLabel = (action: AdminAction): string => LABELS.get(action) ?? action;

/** What a role may open, per admin action (`false` = the route answers 403): for screens to hide what's refused. */
export function permissionsFor(role: "admin" | "member"): Record<AdminAction, boolean> {
	const admin = role === "admin";
	return {
		settings: admin,
		reconcile: admin,
		recurring: admin,
		aliases: admin,
		cards: admin,
		tags: admin,
		saleEvents: admin,
		movements: admin,
		simplefin: admin,
		unlock: admin,
		bulkFix: admin,
		closeWeek: admin,
		weeklyAmounts: admin,
		fundMoney: admin,
		debts: admin,
		retirement: admin,
		christmasClose: admin,
		christmasBuyers: admin,
		college: admin,
		taxes: admin,
	};
}

/** An HTTP method a route in {@link API_ROUTES} is registered with. */
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface PublicRoute {
	readonly method: Method;
	readonly path: string;
	/** No login needed. */
	readonly access: "public";
}

interface AnyRoute {
	readonly method: Method;
	readonly path: string;
	/** Any signed-in person; the response may differ by role. */
	readonly access: "any";
}

interface AdminRoute {
	readonly method: Method;
	readonly path: string;
	readonly access: "admin";
	readonly action: AdminAction;
	/** A write that isn't built yet: it refuses a Member (403) and answers an Admin 501. */
	readonly stub?: true;
}

/** One row of {@link API_ROUTES}: open to anyone, to any signed-in person, or to the Admin only. */
export type RouteAccess = PublicRoute | AnyRoute | AdminRoute;

/** Every route under `/api`, with who may call it. Paths are Hono's (`:id` for a parameter). */
export const API_ROUTES: readonly RouteAccess[] = [
	{ method: "GET", path: "/api/health", access: "public" },
	// Discord signs it instead of logging in (a bypass at Cloudflare Access for this one path): signature and server checks in routes/discord.ts.
	{ method: "POST", path: "/api/discord/interactions", access: "public" },
	{ method: "GET", path: "/api/me", access: "any" },
	{ method: "GET", path: "/api/people", access: "any" },
	{ method: "GET", path: "/api/entries", access: "any" },
	{ method: "GET", path: "/api/envelopes", access: "any" },
	{ method: "GET", path: "/api/forecast", access: "any" },
	{ method: "GET", path: "/api/balances", access: "any" },
	{ method: "GET", path: "/api/mortgage", access: "any" },
	{ method: "GET", path: "/api/job-health", access: "any" },
	{ method: "GET", path: "/api/dashboard", access: "any" },
	// The pages' own data: exactly core's PartnerSnapshot / DashboardSnapshot (see snapshots.ts).
	{ method: "GET", path: "/api/snapshot/partner", access: "any" },
	{ method: "GET", path: "/api/snapshot/dashboard", access: "any" },
	// The writes the two pages need (Add it, Add a charge, Needs a note, a move). Member and Admin; see routes/pages.ts.
	{ method: "POST", path: "/api/entries", access: "any" },
	// Each person's own order of the dashboard's cards (MR-120): Member and Admin, only their own row.
	{ method: "PUT", path: "/api/dashboard/layout", access: "any" },
	{ method: "PATCH", path: "/api/entries/:id/note", access: "any" },
	{ method: "POST", path: "/api/envelope-moves", access: "any" },
	// Undo after Add it: the person who added the entry, or the admin (the rule is core's `canUndo`).
	{ method: "POST", path: "/api/entries/:id/undo", access: "any" },
	// Bob, the in-app helper: a question in, an answer out, and the suggested questions for the asker's role. Member and Admin; see routes/bob.ts.
	{ method: "POST", path: "/api/bob", access: "any" },
	{ method: "GET", path: "/api/bob/chips", access: "any" },
	// Confirm or cancel a held Bob suggestion: only the person it was made for, in the channel it was made in (ADR 0030); see routes/bob.ts.
	{ method: "POST", path: "/api/bob/proposals/:id/confirm", access: "any" },
	{ method: "POST", path: "/api/bob/proposals/:id/cancel", access: "any" },
	// Report a problem: whether it is set up, and one report (files one GitHub issue; see routes/bug-report.ts). Member and Admin.
	{ method: "GET", path: "/api/bug-report", access: "any" },
	{ method: "POST", path: "/api/bug-report", access: "any" },
	// Warning flags (MR-240 to MR-250): what is raised, and the household's dismiss and undo of one. Member and Admin; see routes/flags.ts.
	{ method: "GET", path: "/api/flags", access: "any" },
	{ method: "POST", path: "/api/flags/dismiss", access: "any" },
	{ method: "POST", path: "/api/flags/undo", access: "any" },
	// A Member asks the admin to update the recurring amount behind a price that went up (MR-282): any role may call it; the route refuses the admin (403) since the update is theirs.
	{ method: "POST", path: "/api/flags/ask", access: "any" },
	// A "look at this later" mark on a Ledger line, or taking it off (MR-248 to MR-250): either person, household-wide.
	{ method: "POST", path: "/api/flags/marks", access: "any" },
	// The Lynx Ledger: its snapshot and its writes (add, edit, Private, remove, Undo). Member and Admin; see routes/ledger.ts.
	{ method: "GET", path: "/api/snapshot/ledger", access: "any" },
	// One planned date of a recurring item: edit it, skip it, put it back (MR-251 to MR-253). Member and Admin; never the item itself.
	{ method: "POST", path: "/api/ledger/occurrences/edit", access: "any" },
	{ method: "POST", path: "/api/ledger/occurrences/skip", access: "any" },
	{ method: "POST", path: "/api/ledger/occurrences/restore", access: "any" },
	{ method: "POST", path: "/api/ledger/transactions", access: "any" },
	{ method: "PATCH", path: "/api/ledger/transactions/:id", access: "any" },
	{ method: "PATCH", path: "/api/ledger/transactions/:id/private", access: "any" },
	{ method: "POST", path: "/api/ledger/transactions/:id/remove", access: "any" },
	// Plan a borrow, the commit (MR-285): the Admin only; the plan is checked again on the Worker's own rows. See routes/ledger.ts.
	{ method: "POST", path: "/api/ledger/borrow", access: "admin", action: "movements" },
	// A note a person writes about any line, a bank line or a locked one included (MR-270): both roles.
	{ method: "POST", path: "/api/ledger/transactions/:id/note", access: "any" },
	{ method: "POST", path: "/api/ledger/transactions/:id/undo-add", access: "any" },
	{ method: "POST", path: "/api/ledger/undo/:id", access: "any" },
	// Putting a day's lines in order (MR-155): display only, one order for the household. Member and Admin.
	{ method: "POST", path: "/api/ledger/days/:date/order", access: "any" },
	// A weekly envelope closed for this week (MR-184, MR-185): the Admin only, written for real; see routes/envelope-week.ts.
	{ method: "POST", path: "/api/envelopes/:id/close-week", access: "admin", action: "closeWeek" },
	{ method: "POST", path: "/api/envelopes/:id/reopen-week", access: "admin", action: "closeWeek" },
	// The Insights widgets' one read (MR-230): where the money is going, built for whoever asks (private amounts shown, names hidden). Member and Admin; see routes/insights.ts.
	{ method: "GET", path: "/api/insights", access: "any" },
	// The Year in review's one read (MR-291 to MR-300): the year's spending by envelope and store, the funds and seven insights, built for whoever asks. Member and Admin; see routes/year-review.ts.
	{ method: "GET", path: "/api/year-review", access: "any" },
	// The Net worth card's one read (MR-640 to MR-643): balances both people already see on their own pages. Member and Admin; see routes/net-worth.ts.
	{ method: "GET", path: "/api/net-worth", access: "any" },
	// The monthly recap's one read (MR-410 to MR-416): one month against the average of the six before it, and who spent it, built for whoever asks (private amounts shown, names hidden). Member and Admin; see routes/recap.ts.
	{ method: "GET", path: "/api/recap", access: "any" },
	// The spending breakdown's one read (MR-510 to MR-513): one fund's or tag's lines to send on, built for whoever asks. Member and Admin; see routes/breakdown.ts.
	{ method: "GET", path: "/api/breakdown", access: "any" },
	// The Envelopes page (MR-130 to MR-133): Member and Admin both read its data and save, close or reopen a custom or fund
	// envelope (MR-132); no approval step, the audit line names the signed-in person. What stays locked for both (a weekly envelope,
	// an archived one) and for both (another person's private envelope) is decided on the Worker's rows in routes/envelope-editor.ts.
	{ method: "GET", path: "/api/envelope-editor", access: "any" },
	{ method: "POST", path: "/api/envelope-editor", access: "any" },
	{ method: "POST", path: "/api/envelope-editor/:id/close", access: "any" },
	{ method: "POST", path: "/api/envelope-editor/:id/reopen", access: "any" },
	// A fund's goal (MR-320): set or clear it, Member and Admin alike like any change to a fund; checked again on the Worker's rows.
	{ method: "POST", path: "/api/envelope-editor/:id/goal", access: "any" },
	// A fund's money back from savings and its check back (MR-135): a typed entry tagged to the fund. The Admin's, with the correction.
	{ method: "POST", path: "/api/envelope-editor/:id/fund-money", access: "admin", action: "fundMoney" },
	// Correct what a fund has left, and undo one correction (MR-138): a dated, audited line; nothing old is rewritten. The Admin's:
	// MR-132 opens only make, change, close and reopen to both people.
	{
		method: "POST",
		path: "/api/envelope-editor/:id/fund-correction",
		access: "admin",
		action: "fundMoney",
	},
	{
		method: "POST",
		path: "/api/envelope-editor/:id/fund-correction/:cid/undo",
		access: "admin",
		action: "fundMoney",
	},
	// The Savings plans page (MR-220 to MR-226): its data (another person's private plan is only an amount) and its one write
	// (make, change, close, reopen, set money aside). Member and Admin; see routes/plans.ts.
	{ method: "GET", path: "/api/plans", access: "any" },
	{ method: "POST", path: "/api/plans", access: "any" },
	// The Debts page (MR-420 to MR-425): everyone signed in reads the household's debts; add, change and mark paid off are the admin's.
	{ method: "GET", path: "/api/debts", access: "any" },
	{ method: "POST", path: "/api/debts", access: "admin", action: "debts" },
	{ method: "PATCH", path: "/api/debts/:id", access: "admin", action: "debts" },
	{ method: "POST", path: "/api/debts/:id/paid-off", access: "admin", action: "debts" },
	// The Christmas page (MR-491 to MR-495): everyone signed in reads and edits an open year's gifts and budgets; closing a year and the buyer list are the admin's. See routes/christmas.ts.
	{ method: "GET", path: "/api/christmas", access: "any" },
	{ method: "POST", path: "/api/christmas/gifts", access: "any" },
	{ method: "POST", path: "/api/christmas/gifts/:id/remove", access: "any" },
	{ method: "POST", path: "/api/christmas/entries", access: "any" },
	{ method: "POST", path: "/api/christmas/entries/:id/remove", access: "any" },
	{ method: "PUT", path: "/api/christmas/budgets", access: "any" },
	{ method: "POST", path: "/api/christmas/close", access: "admin", action: "christmasClose" },
	{ method: "POST", path: "/api/christmas/buyers", access: "admin", action: "christmasBuyers" },
	{ method: "POST", path: "/api/christmas/buyers/:id/archive", access: "admin", action: "christmasBuyers" },
	// The debt management plan (MR-480 to MR-483): set it up, change it, end it. Reading it is part of GET /api/debts.
	{ method: "POST", path: "/api/debts/plan", access: "admin", action: "debts" },
	{ method: "PATCH", path: "/api/debts/plan/:id", access: "admin", action: "debts" },
	{ method: "POST", path: "/api/debts/plan/:id/end", access: "admin", action: "debts" },
	// The College page (MR-560 to MR-566): everyone signed in reads it; every write is the admin's.
	{ method: "GET", path: "/api/college", access: "any" },
	{ method: "POST", path: "/api/college/kids", access: "admin", action: "college" },
	{ method: "PATCH", path: "/api/college/kids/:id", access: "admin", action: "college" },
	{ method: "POST", path: "/api/college/kids/:id/remove", access: "admin", action: "college" },
	{ method: "PUT", path: "/api/college/assumptions", access: "admin", action: "college" },
	// The Retirement page (MR-540 to MR-550): everyone signed in reads it; every write is the admin's.
	{ method: "GET", path: "/api/retirement", access: "any" },
	{ method: "PUT", path: "/api/retirement/people/:id", access: "admin", action: "retirement" },
	{ method: "POST", path: "/api/retirement/accounts", access: "admin", action: "retirement" },
	{ method: "PATCH", path: "/api/retirement/accounts/:id", access: "admin", action: "retirement" },
	{ method: "POST", path: "/api/retirement/accounts/:id/archive", access: "admin", action: "retirement" },
	{ method: "POST", path: "/api/retirement/accounts/:id/balance", access: "admin", action: "retirement" },
	{ method: "POST", path: "/api/retirement/estimates", access: "admin", action: "retirement" },
	{ method: "PUT", path: "/api/retirement/assumptions", access: "admin", action: "retirement" },
	// The Taxes page (MR-446 to MR-456): everyone signed in reads the tax years, forms and each year's result (only the admin gets the numbers copied off the forms); every write is the admin's.
	{ method: "GET", path: "/api/taxes", access: "any" },
	{ method: "POST", path: "/api/taxes/years", access: "admin", action: "taxes" },
	{ method: "PATCH", path: "/api/taxes/years", access: "admin", action: "taxes" },
	{ method: "PATCH", path: "/api/taxes/years/result", access: "admin", action: "taxes" },
	{ method: "POST", path: "/api/taxes/prefill", access: "admin", action: "taxes" },
	{ method: "POST", path: "/api/taxes/years/set-aside", access: "admin", action: "taxes" },
	{ method: "POST", path: "/api/taxes/years/bring-back", access: "admin", action: "taxes" },
	{ method: "POST", path: "/api/taxes/years/delete", access: "admin", action: "taxes" },
	{ method: "POST", path: "/api/taxes/items", access: "admin", action: "taxes" },
	{ method: "PATCH", path: "/api/taxes/items/:id", access: "admin", action: "taxes" },
	{ method: "PATCH", path: "/api/taxes/items/:id/status", access: "admin", action: "taxes" },
	{ method: "PATCH", path: "/api/taxes/items/:id/values", access: "admin", action: "taxes" },
	{ method: "POST", path: "/api/taxes/items/:id/archive", access: "admin", action: "taxes" },
	// Unlock one locked line and lock it again (MR-140): the Admin only, written for real; see routes/ledger.ts.
	{ method: "POST", path: "/api/entries/:id/unlock", access: "admin", action: "unlock" },
	{ method: "POST", path: "/api/entries/:id/relock", access: "admin", action: "unlock" },
	// Search the Ledger (MR-196 to MR-199): every line the viewer may read, with filters. Member and Admin; see routes/ledger.ts.
	{ method: "GET", path: "/api/ledger/find", access: "any" },
	// Find and fix (MR-180): search every line, put many in one envelope, undo the batch. The Admin only; see routes/ledger.ts.
	{ method: "GET", path: "/api/ledger/search", access: "admin", action: "bulkFix" },
	{ method: "POST", path: "/api/ledger/bulk-fix", access: "admin", action: "bulkFix" },
	{ method: "POST", path: "/api/ledger/bulk-fix/undo", access: "admin", action: "bulkFix" },
	// The Account page (everyone, only their own details): the profile, a change to the name, picture or phone, a card added or removed. See routes/account.ts.
	{ method: "GET", path: "/api/account", access: "any" },
	{ method: "PUT", path: "/api/account", access: "any" },
	{ method: "POST", path: "/api/account/cards", access: "any" },
	{ method: "POST", path: "/api/account/cards/remove", access: "any" },
	{ method: "GET", path: "/api/settings", access: "admin", action: "settings" },
	// The Settings editor (MR-121): its data, and a change (a new row from today or a later day). Written for real.
	{ method: "GET", path: "/api/settings/snapshot", access: "admin", action: "settings" },
	{ method: "PUT", path: "/api/settings/:key", access: "admin", action: "settings" },
	// Turn an optional key off from a day, edit a change that waits for a later day, remove one (its row is kept in the audit log).
	{ method: "POST", path: "/api/settings/:key/off", access: "admin", action: "settings" },
	{ method: "PUT", path: "/api/settings/:key/:day", access: "admin", action: "settings" },
	{ method: "POST", path: "/api/settings/:key/:day/remove", access: "admin", action: "settings" },
	{ method: "GET", path: "/api/reconcile", access: "admin", action: "reconcile" },
	// The Reconcile page's buttons (Still coming, Skip this one, Ended, Drop this?): Admin only, written for real.
	{ method: "POST", path: "/api/reconcile/actions", access: "admin", action: "reconcile" },
	// "Pull now": runs the bank pull and reconcile on demand, in the mode Settings say. Admin only, written for real.
	{ method: "POST", path: "/api/reconcile/pull", access: "admin", action: "reconcile" },
	// "Undo the last reconcile" (MR-370) and the change history (MR-371): Admin only. The undo is written for real, once per run.
	{ method: "POST", path: "/api/reconcile/undo", access: "admin", action: "reconcile" },
	{ method: "GET", path: "/api/reconcile/history", access: "admin", action: "reconcile" },
	{ method: "GET", path: "/api/recurring", access: "admin", action: "recurring" },
	// The Recurring items page (MR-124): its data, saving an item (new, changed or a new rule), ending one and removing (archiving) one.
	{ method: "GET", path: "/api/recurring/snapshot", access: "admin", action: "recurring" },
	{ method: "POST", path: "/api/recurring", access: "admin", action: "recurring" },
	{ method: "POST", path: "/api/recurring/:id/end", access: "admin", action: "recurring" },
	{ method: "POST", path: "/api/recurring/:id/remove", access: "admin", action: "recurring" },
	{ method: "GET", path: "/api/aliases", access: "admin", action: "aliases" },
	// The names the Ledger's "What is it?" field suggests (MR-201): Member and Admin; a Member never gets a Match. See routes/read.ts.
	{ method: "GET", path: "/api/aliases/names", access: "any" },
	// The Aliases page (MR-118): its data, saving a row and removing (archiving) one. Written for real.
	{ method: "GET", path: "/api/aliases/snapshot", access: "admin", action: "aliases" },
	{ method: "POST", path: "/api/aliases", access: "admin", action: "aliases" },
	{ method: "POST", path: "/api/aliases/apply-preview", access: "admin", action: "aliases" },
	{ method: "GET", path: "/api/aliases/cleanup-wizard", access: "admin", action: "aliases" },
	{ method: "POST", path: "/api/aliases/cleanup-proposal", access: "admin", action: "aliases" },
	{ method: "POST", path: "/api/aliases/merge", access: "admin", action: "aliases" },
	{ method: "POST", path: "/api/aliases/merge-preview", access: "admin", action: "aliases" },
	{ method: "POST", path: "/api/aliases/:id/remove", access: "admin", action: "aliases" },
	{ method: "GET", path: "/api/cards", access: "admin", action: "cards" },
	// The Cards page (MR-126): its data, saving a row, ending one (or clearing its last day) and removing (archiving) one. Written for real.
	{ method: "GET", path: "/api/cards/snapshot", access: "admin", action: "cards" },
	{ method: "POST", path: "/api/cards", access: "admin", action: "cards" },
	{ method: "POST", path: "/api/cards/:id/end", access: "admin", action: "cards" },
	{ method: "POST", path: "/api/cards/:id/remove", access: "admin", action: "cards" },
	// The defined tag list (MR-190 to MR-193): the list the pickers read (everyone), and the Tags page's data and writes (the Admin only). See routes/tags.ts.
	{ method: "GET", path: "/api/tags", access: "any" },
	{ method: "GET", path: "/api/tags/snapshot", access: "admin", action: "tags" },
	{ method: "POST", path: "/api/tags", access: "admin", action: "tags" },
	{ method: "POST", path: "/api/tags/:id/archive", access: "admin", action: "tags" },
	// Planned costs (MR-430 to MR-435): any signed-in person reads and adds; changing or removing a row is the adder's or the admin's, decided in the check. See routes/planned-costs.ts.
	{ method: "GET", path: "/api/planned-costs", access: "any" },
	{ method: "POST", path: "/api/planned-costs", access: "any" },
	{ method: "POST", path: "/api/planned-costs/:id/remove", access: "any" },
	// Sale events (MR-440 to MR-443): everyone reads what is left of each budget; only the Admin adds or changes one. See routes/sale-events.ts.
	{ method: "GET", path: "/api/sale-events", access: "any" },
	{ method: "POST", path: "/api/sale-events", access: "admin", action: "saleEvents" },
	// Reminders (MR-471 to MR-474): the household's shared list; any signed-in person reads, adds, changes, ticks off and removes. See routes/reminders.ts.
	{ method: "GET", path: "/api/reminders", access: "any" },
	{ method: "POST", path: "/api/reminders", access: "any" },
	{ method: "POST", path: "/api/reminders/:id/done", access: "any" },
	{ method: "POST", path: "/api/reminders/:id/remove", access: "any" },
	// Receipts (MR-502 to MR-507): both people send, check and read them; one attached to another person's private line is left out.
	{ method: "GET", path: "/api/receipts", access: "any" },
	{ method: "POST", path: "/api/receipts/upload", access: "any" },
	{ method: "POST", path: "/api/receipts/:id/read", access: "any" },
	{ method: "POST", path: "/api/receipts", access: "any" },
	{ method: "POST", path: "/api/receipts/:id/remove", access: "any" },
	{ method: "GET", path: "/api/receipts/:id/file", access: "any" },
	{ method: "GET", path: "/api/receipts/:id/gifts", access: "any" },
	{ method: "POST", path: "/api/receipts/:id/gifts", access: "any" },
	{ method: "GET", path: "/api/money-movements", access: "admin", action: "movements" },
	// The Money movements page (MR-122): its data, saving a row and removing (archiving) one. Written for real.
	{ method: "GET", path: "/api/money-movements/snapshot", access: "admin", action: "movements" },
	{ method: "POST", path: "/api/money-movements", access: "admin", action: "movements" },
	{ method: "POST", path: "/api/money-movements/:id/remove", access: "admin", action: "movements" },
	{ method: "GET", path: "/api/simplefin", access: "admin", action: "simplefin" },
	// Paste a setup token (the Worker claims it and keeps the access URL encrypted), and disconnect (wipes it). Written for real.
	{ method: "POST", path: "/api/simplefin/token", access: "admin", action: "simplefin" },
	{ method: "DELETE", path: "/api/simplefin", access: "admin", action: "simplefin" },
	{ method: "GET", path: "/api/envelopes/:id/weekly-amounts", access: "admin", action: "weeklyAmounts" },
	// Change a weekly envelope's amount from a week's first day (MR-183). Written for real; see routes/weekly-amount.ts.
	{ method: "PUT", path: "/api/envelopes/:id/weekly-amounts", access: "admin", action: "weeklyAmounts" },
	// Local only: one hourly tick at the X-Now moment (404 unless NOW_OVERRIDE=allowed); see routes/dev-jobs.ts.
	{ method: "POST", path: "/api/dev/run-jobs", access: "admin", action: "reconcile" },
	// Writes that come with later work: the guard is in place and tested; nothing is written.
	{ method: "POST", path: "/api/simplefin/test", access: "admin", action: "simplefin", stub: true },
	{ method: "POST", path: "/api/days/:date/unlock", access: "admin", action: "unlock", stub: true },
];
