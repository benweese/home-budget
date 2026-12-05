# apps/web

The front end: Preact + Signals, built by Vite into `dist/`, which the Worker serves as static assets.

- Entry `src/main.tsx` imports `@home-budget/ui-tokens/tokens.css`, then `base.css`, then `app.css`.
- The app name lives in `src/app-name.ts` only (also hard-coded once in `index.html`'s `<title>` and
  `<noscript>`; change all three together).
- **Strict CSP** (`public/_headers`): no inline `<script>` or `<style>`, no `style=""` attributes in HTML,
  no third-party origins. Setting styles from JS through the CSSOM is fine. `npm run app:a11y` fails on any
  violation.
- `vite.config.ts` dedupes `preact`: the docs workspace hoists Preact 10, and without the dedupe
  `@preact/signals` binds to it and signal updates never re-render. Keep it.
- Layout: 1 → 2 → 3 columns at 40rem / 64rem (rem, so large text gets fewer columns). Every size from tokens.
- Words before colour: every status has text (`statusText` in `src/health.ts`).
- **Components** (`src/components/`, ADR 0012): Button (no disabled style: `unavailableReason` → aria-disabled +
  linked visible reason; presses blocked; `submit` for forms), LinkButton, TextField, DateField, SelectField (native),
  ChoiceField (native radios), AnswerCard (good / tight / bad / neutral), Banner (info / good / caution / bad),
  FooterLink, HelpLinks (the "Help and emergency" footer nav), TextAdmin ("Text <admin>" link + Copy message, shared by Partner's answers and the Help pages), Icon, Avatar / AvatarName / SignedIn (below), DemoLogin (`DemoLoginButton` is one "Log in as <name>" button: the person's avatar on the left, the words beside it), AppLink (in-app link: no reload, keeps the query), SiteNav ("Switch page": a row on a phone, a
  `<details>` menu from 56rem, from the routes' `nav` labels; the row leaves out `desktopOnly` pages), DesktopOnly (the "This screen is desktop only" card, below), LayoutLink (the link between the two layouts).
  Every state goes on `/gallery` (made-up data only), which `npm run app:a11y` checks; it also opens `/spend` in
  every mock state and after each answer (the `interactions` list in `scripts/app-a11y.mjs`).
- **Avatars** (`components/Avatar.tsx`, pure helpers in `src/avatar-model.ts`): `Avatar` draws a person as a round 2rem inline-SVG badge: one of
  six original shapes for the key in `person.avatar` (`AvatarKey`, from core; `Record<AvatarKey, …>` makes a new key a type error until it is
  drawn), or the person's initials when it is null, coloured by a stable pick from their id. It is decoration: `aria-hidden`, `focusable="false"`,
  no title or label. **A person is named on screen only with `AvatarName`** (avatar + written name, wrapping not cutting; `children` replaces the
  name, e.g. "Log in as Gomez"): the Recently-added rows and any new place a person is named use it. `SignedIn` is the header line
  ("Signed in as ..."), fed by `data/signed-in.ts` from `Session.avatars`. Badge colours are the `avatar1` to `avatar6` tokens; forced colours use
  system colours with a visible ring (`forced-color-adjust: none`, in `components.css`); Smart Invert has no rule (ADR 0010). Draw a new
  badge in `SHAPES`, add its colour pair to ui-tokens' `pairs`, and put it on `/gallery`.
- **Pages and routes** (ADR 0015): `src/routes.tsx` is the list of pages (`/` lands everyone on Partner's page, `/dashboard` the admin's dashboard, `/spend` Partner's page,
  `/reconcile` the admin's Reconcile page, `/ledger` the Lynx Ledger, `/help` and `/emergency`, `/gallery`); `src/router.ts` is the path signal; `src/paths.ts` holds the addresses a link names. A page is `src/pages/<name>/`: a controller (signals, talks to
  the `DataSource`, no money maths: core does that), components, a CSS file imported in `main.tsx`. Pages read
  only through `src/data/index.ts` (`getDataSource()`): the mock by default, the API when built for it (switches: see Data source).
- **The menu and desktop-only pages** (`routes.tsx`, `route-match.ts`, `components/DesktopOnly.tsx`, `LayoutLink.tsx`): the routes table is the one source of the "Switch page" menu. Every route has
  a `nav` label or a `navExcluded` reason (a test enforces it, and that every menu entry matches a real route); `audience: "admin"` keeps a page out of a Member's menu (`navLinks(routes, path, role)`;
  the role comes from the session read in `App`, and an unknown role gets nothing admin-only); `desktopOnly: true` (Reconcile) drops it from the phone's row. A desktop-only page is wrapped
  in `DesktopOnly` from the first paint, also while the role is read (`ReconcileRoute`, so a phone never shows "Loading…" before the card, which has no links until the role is known and its own Try again when the read fails; the page half is only mounted from 56rem (`useMatchMedia`), so a phone never builds the page or reads its data; a Member then gets "This page is for the admin" on any screen and the page's data is never read): the page and the card are both in the DOM and CSS picks one at 56rem
  (`display: none`, so no flash, nothing doubled for a screen reader). The page-level `h1` shows on both. `LayoutLink`: "Open the dashboard" on Partner's page (admin only) and "Open Can I spend
  this?" on the dashboard. Tests: `test/components/menu.test.tsx`, `test/route-match.test.ts`, `test/desktop-only-css.test.ts`. `getDataSource` keeps one source per query on the mock (a link keeps the query, so it is one per visit), so tests can open the shell as different people.
  The shell's session read (`useSession` in `App.tsx`) retries once after 2 s and on the next page change; while it fails the menu has nothing admin-only and a quiet line says so (`test/components/menu-session.test.tsx`).
- **Footer status line** (`health.ts` `statusLine`): "Connected" / "Checking…" / "Can't reach the server right now", except on the demo (mock) build, where a missing server
  reads "Demo: nothing you do here is saved." The public demo is served as files only (ADR 0021), so no server answering is normal there. The default build is that demo: `test/bundle.test.ts`
  holds it to no email address, no Cloudflare Access words and no API client; keep the demo's words ("Demo data") in a script, `npm run security:check:public` looks for them.
- **Gallery and states** (`Gallery.tsx`, `gallery-dashboard.ts`, `components/StateScope.tsx`): `/gallery` shows every state of Recently added, Move money, the Reconcile page and the dashboard (the dashboard's through core's `dashboardHome` on made-up facts, `DashboardReady` without the form). A view shown several times needs a name for each landmark (axe `landmark-unique`): wrap each copy in `State` (a visible caption plus a `StateScope`), and give a landmark `aria-labelledby={useLabelledBy(titleId)}`, which adds the caption's id to its heading's. `npm run app:a11y` runs axe's best-practice rules too. Add a state to the gallery when you add one to a page, and to `test/components/Gallery.test.tsx`'s counts.
- **Dashboard chart:** hand-drawn SVG (`pages/dashboard/BalanceChart.tsx`; pure geometry in `chart-geometry.ts`, the day
  table in `chart-rows.ts`). Geometry only through SVG attributes, never `style=` (the CSP). Desktop-only widgets
  (`layout[].mobile === false`) are `display: none` below 56rem. The chart follows text size up to 200%. Its labels are placed by `placeLabel` in
  `chart-geometry.ts` (a search over the plot for the spot touching no line or other label, nearest the zero line and its run; the cushion's words hug their line, and are
  shortened to the amount or left off when there is no room; a "Below zero" label tries its words, then its cross alone, then is left off). `chart-layout.ts` (`layoutOf`, pure) holds that and `BalanceChart` memoizes it; a browser test measures the drawn text and plates (`getBBox`) against the drawn lines at a phone, a desktop and 200% text, for each state with a stretch below zero (two stretches too). The verdict
  card can be neutral ("Nothing to judge yet", core's `noVerdict`): no paycheck set up (`?mock=empty`, and not already below zero today), only dry-run pulls worked, or the bank never read (MR-101).
- Tests: pure helpers in Node (`test/*.test.ts`); components in a real browser via Vitest browser mode
  (`test/components/`, `vitest.components.config.ts`). Grid tracks use `minmax(0, 1fr)` (large text).
- Dev: `npm run dev:web` (vite build --watch) + `npm run dev:worker` (wrangler dev) in two terminals.
- **PWA** (ADR 0013): `public/manifest.webmanifest` + `public/icons/` (the icon source). No service worker yet.
  Keep 192/512 `any` and the maskable 512 as separate entries; `test/manifest.test.ts` checks it all.
  `budget-ben-icon-1024.png` and `budget-ben-icon-maskable.svg` are source art (not linked): regenerate the
  PNGs from the SVGs; the maskable art stays scaled to ≤ 0.8 (safe zone; tested).
- **Data source** (`src/data/`, ADR 0015, view models: ADR 0016): pages read and write through the one `DataSource` interface (session, `partnerSnapshot`,
  `dashboardSnapshot`, `ledgerSnapshot` / `addTransaction` / `undoTransaction` / `editTransaction` / `setPrivate` / `removeTransaction` / `undoLedgerChange(undoId, requestId)` (the Lynx Ledger; the mock keeps Undo tokens source-side, valid until that entry is written to again, claims a request id for one kind of write only, and records content-free notes you can read with `ledgerAudit()`; the API source rejects them with "The ledger isn't connected to the server yet."), `addEntry`, `addCharge`, `saveNote`, `moveBetweenEnvelopes` (optionally with the press's `requestId`, so a retry writes once), `undo(entryId, requestId)` (answers core's `UndoResult`; a refusal is an answer, not an error), `reconcileSnapshot()` + `reconcileAction({ itemId, action, requestId })` (the Reconcile page; admin only, a Member's call rejects 403), `now`). `addEntry`'s write carries the new `entryId` (the mock and the API both set it; the wire's `PartnerAddAnswer`). `createMockDataSource` backs it with `@home-budget/mocks` and an
  in-memory store (writes show on the next read); `createApiDataSource` (below) implements the same interface. Mock switches, dev and
  tests only (`mockOptionsFromSearch(search, enabled)`): `?mock=stale|empty|error|loading|over|lock|unknown|tight|bad|locked|unlocked|red|clear` (`red` / `clear` are the ledger's: a stretch below zero, no day under the cushion),
  `?as=member|admin`, `?now=<instant>`, `?avatars=none` (everyone shows initials), `recent` (five seeded "Recently added" rows: undoable, not yours, locked, changed, private), `noruns` / `cleanrun` / `failedpull` (the Reconcile page with no runs, a clean run, a failed latest pull; every other state shows items of every kind waiting). `unlocked` moves the clock to Tue Dec 8 (the mortgage window is open); the
  ordinary Thursday is already locked (`locked` names it). Partner's page and the dashboard share one in-memory store.
  `suggestedCheck` is a request that reaches the scenario's answer. Pages call
  core's view models (`partnerHome`, `partnerCheck`) on the snapshot; no money maths in a page.
- **API data source** (`src/data/api-data-source.ts`, ADR 0015 addendum): the same `DataSource`, through `hc<AppType>` (type-only
  import of `@home-budget/worker`; `src/worker-types.d.ts` is the one-line `D1Database` stand-in that lets tsc read it). Answers are parsed
  with the wire schemas (`@home-budget/core/wire`); any failure is a `DataSourceError` (`status`, `code` when known). `now()` is the
  server's moment (`X-Server-Now`, carried on by a monotonic timer). Build it with `VITE_DATA_SOURCE=api npm run app:build` (Access
  adds the login; nothing is sent) or, for a local Worker, `npm run app:build:local` (`--mode localdev`): the API source plus the
  local stub login (`local-login.ts`, `stub-token.ts`): `?login=gomez|morticia` (kept for the tab), `?token=<token>`, `?now=<ISO instant>`.
  Those exist only in the `localdev` build (`vite.config.ts` pins `VITE_LOCAL_LOGIN` off in every other mode; `test/bundle.test.ts` builds
  both and looks). The `?mock=` / `?as=` switches are inert in an API build. Run both sources through
  `test/contract/data-source-contract.ts` (mock: `test/data-source-contract.test.ts`; API: `apps/worker/test/api/data-source-contract.test.ts`).
  Local run: `npm run db:reset:local -w @home-budget/worker`, `npm run app:build:local`, `npm run dev:worker`, open `/dashboard?login=gomez`.
- **API source: Undo, Recently added, moves** (`api-data-source.ts`): `undo(entryId, requestId)` posts `{ requestId }` to `/api/entries/:id/undo` (the id is URL-encoded: hono's client doesn't) and parses
  core's `UndoResult` with the wire schema; a refusal (locked, changed, not yours, already undone) is an answer, a reused request id (409), an odd answer or no connection is a `DataSourceError` in words.
  "Recently added" needs nothing of its own: the Worker fills `snapshot.added` and the page's `recentlyAdded(snapshot, now)` builds the rows, so the mock and the API show the same list. A move sends the press's
  `requestId` (or makes one). Tests: `test/api-data-source.test.ts` (fake `fetch`: what is sent, how answers and failures read), the shared contract (`test/contract`, "Undo and Recently added", mock and API) and
  `apps/worker/test/api/data-source-contract.test.ts` (one store, two people). The Reconcile reads and buttons are covered the same way (fake-fetch tests in the same file: the people come from the session, a Member's 403, a reused request id, odd answers). Smoke it in a real browser against the local Worker: `npm run smoke:local` (see the root README / `scripts/smoke-local.mjs`).
- **Settings page** (`pages/settings/`, `/settings`, admin only, in the menu on every screen width; docs: `docs/accessibility.md`): today one card, the SimpleFIN connection. `SettingsPage({ role, source })` (a Member gets "This page is for the admin"
  and the source is never read); the controller (`settings-controller.ts`) holds the status load, the pasted `token` (sent once, cleared on success and when it is spent: already used / bad answer / not saved, kept for the other refusals),
  `connecting`, the two-step `confirming` Disconnect, a status-box `notice` and a `focusTarget`. `SettingsView` is the pure component (props: state, status, `ui`, focus) so `/gallery` and the tests show every state; the words are `settings-words.ts`
  and, for refusals, the Worker's own (`SIMPLEFIN_REFUSAL_WORDS`, core). The connection itself is never on screen or in the data source: `simplefinStatus()` / `simplefinConnect(token)` / `simplefinDisconnect()` carry only connected, key state and words.
  With the key missing or unusable the Connect button is `aria-disabled` with its reason beside it. The mock (`data/mock-simplefin.ts`) answers like the Worker: a token starting `used` is "already used", `offline` is "can't reach SimpleFIN", anything else
  token-shaped connects; `?simplefin=connected|nokey|badkey|unreadable` picks the start. Tests: `test/settings-controller.test.ts`, `test/components/SettingsPage.test.tsx`, the API source's in `test/api-data-source.test.ts`.
- **Recently added and Undo** (`pages/spend/RecentlyAdded.tsx`, controller `undo` / `recentLoading` / `recentError` / `listNotice`): under the
  Add-it form. The rows come from core's `recentlyAdded(snapshot, now)` (in the controller's ready state as `recent`); the page decides nothing about who may
  undo what: a row has an Undo button only when core says `canUndo`, else the reason is visible text. `RecentList` is the pure component (props: rows, loading,
  error, undoing, notice) so `/gallery` and the tests can show every state; `RecentlyAdded` wires it to the controller. After Add it the "Added" message offers
  Undo for the entry just written only if the list read after the write says it can be undone. Undo uses its own request id per press; the words after it
  (undone / refused / couldn't reach the server) go into a `role="status"` box that exists first and takes focus (the pressed button leaves with its row): the
  box under the form for the message's Undo, the list's own box for a row's. The list reloads after every Undo; if it can't, the rows stay with a "may be out of date" banner and Try again.
  The admin's Add-a-charge page doesn't show the list yet (it would need its own copy of this wiring).
- **Move money** (`pages/spend/MoveMoney.tsx`, controller `moveFrom` / `moveTo` / `moveAmount` / `moveErrors` / `moveFocus` / `moving` / `moveNotice`): in the side column of Partner's
  page, above Needs a note. `MoveMoneyView` is the pure component (so `/gallery` and the tests show every state); `MoveMoney` wires it to the controller. The labels are "From envelope",
  "To envelope" and "How much to move?" on purpose: the Add-it form already has an "Amount", and two fields with one name confuse a screen reader's list, Voice Control and tests. The
  lists come from core's `moveForm` (open weekly envelopes the person may use, never another person's private one, with what each has left), not the cards list. Core's
  `moveFormCheck` checks the form before anything is sent (each mistake on its own field, focus to the first one; stale numbers as a status); the data source's `moveBetweenEnvelopes`
  checks again on its own numbers (a refusal comes back as words in the status box, and the numbers are read again). Every press has a request id that a retry of the _same_ move reuses, so a
  lost answer writes once. After a move the cards and the list are read again and the form clears; a move is not an entry, so it is not in Recently added.
- **Help and Emergency** (`pages/help/`, `/help` and `/emergency`, docs: `docs/help-and-emergency.md`): fixed words in cards, with the admin's name and the "Text" link read from core's
  `partnerHelp(snapshot)` (through `loadHelp`, which reads Partner's snapshot: the one read both roles may make). All the words (headings, links and load messages too) are in `help-words.ts` (pure, so a Node test can hold them for every role and contact kind: no digits, no links or addresses,
  no sentence over 25 words, no capitalised word mid-sentence except the app's own, names only as arguments); never inline words in a component. `factsOf(help, app)` turns the page's facts into the words' inputs (role, and contact: link / copy / none / self). The name is the admin's from settings or "the admin" (`ADMIN_FALLBACK_NAME`, capitalised with `upperFirst` where a
  sentence starts with it). The pages open even when the data can't be read: `HelpPage` / `EmergencyPage` take a `load` (the name and text link) and a `loadRole` (who is looking, from the session alone: `loadRole` in `load.ts`, through `useHelp`) and show the words with "the admin" plus Try again on an error (while loading, the same words show with "the admin", then the name swaps in). An admin keeps the admin's words and Back link while the name loads or fails; when neither can be read Back goes to the start (`/`). Any admin gets no text link (`partnerHelp` leaves it out), so the words say `self`. The Help answer cards are labelled "Example" (`AnswerCard`'s `example` prop makes each a named group). The Emergency page says it is not for life or safety trouble. They are footer links (`HelpLinks`, always rendered at the end of Partner's page and the dashboard, error states too), not in the Switch page menu (no `nav` label on the routes). `BreaksCard` is the "If
  <app> breaks" card (five steps; the text step is the Text link, or for the admin "Check for a failed pull"; step 3 names the Updated line for a member and the dashboard's Bank line for the admin); it uses `APP_NAME`, so it follows a rename. The Emergency page only points to "the household
  emergency password vault": never put a vault's name, address or any credential in the code. Each section is a `HelpSection` (named region, id from `useId`, so the gallery can show several).
- **Reconcile page** (`pages/reconcile/`, docs: `docs/reconcile-page.md`, MR-106): `ReconcilePage({ role, source })` (a Member gets "This page is for the admin" and the source is never read), inside `DesktopOnly` from `ReconcileRoute`.
  The controller (`reconcile-controller.ts`) holds the load state, the run filter, the `pressed` item, the Drop this? `confirming` item, the status `notice` and a `focusTarget`
  (`{ id, seq }`) and the `historyLimit` (25, `showMore()` adds 25, a filter change resets it); it calls core's `reconcilePage` for the words (the view is kept until the snapshot, filter, limit or day changes) and the source for the buttons (a press reuses its request id until it is answered, so a retry writes once; `needsItemIds` says what is still listed, once per press). `ReconcileView`
  is the pure component (props: state, view, `ui`, focus) so `/gallery` and the tests show every state; `ReconcileBody` wires it. Every item row is an `li` with `data-rec-focus`; after a press that
  worked, focus goes to the status box (`data-rec-focus="status"`, `role="status"`, in the page before it has words); a refused or failed "Yes, drop it" whose item is still listed puts it back on that item's "Drop this?" button. Only entries with a button count in "Needs you"; Not at bank and Amount differs are a separate "For your information" card. The history has a native "Show more" button (kept, aria-disabled with its reason, once all runs show). Button names
  are core's `ActionView.name` ("Still coming: <what>, <day>"); Drop this? is two steps ("Yes, drop it" / "No, keep it", focus on No). The filter is `ChoiceField` radios; the pulls are a real table.
  The mock keeps the effect of each button in memory (`mock-data-source.ts`, `planReconcileAction` from core; `reconcileWrites()` lists the plans for tests) and the same contract tests run against the API source. A replay is looked up by entry and request id, as the Worker does: the same id on another item is a new press, on the same item with another button a 409.
- **The Lynx Ledger** (`pages/ledger/`, `/ledger`, docs: `docs/ledger-page.md`, ADR 0020, MR-107 to MR-117): `LedgerPage({ source })` runs `ledger-controller.ts` (signals: load, `focusDate`, `moved` (focus goes to the day's heading), `announcement`
  (the live region), the Danger zone jump, the add form, `notice` + `undo`) over core's `ledgerView` / `ledgerDangerJump` / `ledgerAddForm` / `ledgerAddCheck`; no money maths. `LedgerReady` is the pure view (the gallery and tests
  show every state; `gallery-ledger.ts` builds them from made-up facts). All days are in the page: below 60rem (rem, like `ENVELOPES_WIDE`) CSS shows only the focused one, from it five, aligned by a subgrid; the nav has a wide and a
  narrow set and CSS shows one. An entry (`EntryButton`) is a button (`data-entry-id`, `aria-expanded`) that opens `EditTransaction` in the Add form's spot (core's `ledgerEditForm`; signals `editId`, `eAmount` ... , `confirmRemove`, `eNotice`; opening one closes the Add form and the reverse, and an Add on its way keeps the spot); the always-dark page needs no theme rules. Components added for it: `Button variant="danger"` (red text and border, never filled) and `TextField` `readOnly` (dashed border, `aria-readonly`). Undo on the ledger deletes the new row for good (its own
  `undoTransaction`, same `canUndo` rule) and says so. Components added: `CheckboxField`, `SelectField` `disabled` (a reason in the hint), the icons for lock, pending, alert, eye-off, plus, calendar.
