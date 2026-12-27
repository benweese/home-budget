# Worker notes: the API

Moved out of `apps/worker/CLAUDE.md` so the file that loads on every session stays short. Covers the route layout, auth, privacy masking, the page snapshots, page writes, undo and the Reconcile buttons, and the settings the snapshots read. The rules are unchanged; the folder's `CLAUDE.md` keeps the short list of rules that prevent real mistakes and links here.

## API (Hono + Zod; read routes, page snapshots, page writes)

- **Layout:** `src/index.ts` (root app: `secureHeaders`, `/api`, JSON 404 and 500; exports `AppType`) · `src/api/app.ts`
  (the `/api` chain: `no-store`, now override, `/health`, auth, clock, then routes) · `api/routes/read.ts` (everyone
  signed in) · `api/routes/admin.ts` (Admin-only routes; a route marked `stub: true` in `API_ROUTES` answers 501) ·
  `access.ts` (`API_ROUTES`, the table of every route and who may call it) · `auth.ts` · `clock.ts` · `errors.ts` ·
  `schemas.ts` (Zod query/param schemas, `validate`) · `load.ts` (one `db.batch` read of the household; a rolled entry's roll-state origin becomes its `spentOn`, the day an unposted charge counts for its envelope, MR-050) · `model.ts`
  (core inputs from rows) · `views.ts`, `dashboard.ts`, `reconcile-data.ts`, `job-health.ts`, `needs-note.ts`
  (response shapes). All money math is in `packages/core`; the Worker loads rows, calls core, shapes JSON.
- **Types for the front end:** `import type { AppType } from "@home-budget/worker"` and `hc<AppType>(base)`.
  `test/api/client.test.ts` proves the typed client works.
- **Errors:** every failure is `{ "error": { "code", "message", "issues"? } }` (`errors.ts`). Bad query or param
  is 400 `invalid_request` with `issues`; unknown path 404 `not_found`; anything thrown 500 `internal` with no detail.
- **Who may call what:** `access.ts` `API_ROUTES` lists every route as `public` | `any` | `admin`. A test fails when a
  registered route is missing from the table. Add the route to the table in the same change.
- **Auth has two modes** (`auth.ts`, `access-jwt.ts`); either way the token's `sub` is matched to
  `people.access_subject`, the role comes from `people.role`, and an unknown login is 403, an archived person or no
  role is 403.
  - **Stub** (`AUTH_MODE=stub` exactly; a var in the local `wrangler.jsonc` and the test bindings): reads the
    `Cf-Access-Jwt-Assertion` header and decodes the payload WITHOUT verifying it. Never set `AUTH_MODE` in demo or
    production config: the generator (`config:generate`) never writes it, and `test/api/deployed-config.test.ts` proves a
    Worker with only the generated vars has the dev routes and `X-Now` off.
  - **Verified** (any other value, or no `AUTH_MODE`: every deployed environment): `jose` checks the token. RS256
    only, key chosen by the token's `kid` from `${TEAM_DOMAIN}/cdn-cgi/access/certs` (the URL comes from the var,
    never from the token), `iss` equals `TEAM_DOMAIN`, `aud` contains `POLICY_AUD`, `exp` required, `exp` and `nbf`
    with 60 s tolerance. Keys are cached per isolate (10 min) and an unknown `kid` refetches at most every 30 s.
    The unsigned stub tokens are refused here. There is no stale-key fallback: a key endpoint that fails
    (non-200, bad body, redirect, offline) after the cache expires means 401 for everyone until it answers.
  - **Two vars, set in the generated demo and production config (not in `wrangler.jsonc`):** `TEAM_DOMAIN`
    (`https://<name>.cloudflareaccess.com`: https, one name, no path, no port, one trailing slash ignored; anything else counts
    as missing) and `POLICY_AUD` (the Access application's audience tag, non-blank). If either is missing or odd,
    every route but `/api/health` is 401 (fails closed). A failed check is the same 401 ("Sign in to use the
    budget.") whatever the reason, and the token is never logged. Not covered: the Access policy itself (who may
    sign in) lives in Cloudflare.
  - **Tests:** `test/api/jwt-helpers.ts` makes RSA keys and signs tokens; `access-jwt.test.ts` is the verifier with an
    injected key source; `auth-verify.test.ts` goes through the app with `fetch` stubbed for the keys. Route tests
    that need a deployed-style login pass `{ AUTH_MODE: undefined, TEAM_DOMAIN, POLICY_AUD }` as bindings. No test
    touches the network.
- **Admin-only page writes with private numbers** (Taxes, `docs/dev/worker-pages.md`): the page-form write pattern (guarded audit line in one `db.batch`, `requestId` idempotency, `stale` / `gone` as 200 answers) with one rule on top: the audit line holds ids, kinds, status words and counts, never a figure or a word the household typed, and the request fingerprint leaves them out too. Only the admin reads the figures (a member's answer is stripped of them on the server); the log and the change history never carry them.
- **Rate limits and cross-site writes** (`api/rate-limit.ts`, `api/cross-site.ts`; numbers in `docs/security/hardening.md`): `limitWrites`
  runs after the login and the clock and answers a write (`POST`, `PUT`, `PATCH`, `DELETE`) over its person's limit with a 429
  (`too_many_requests`, `Retry-After`, plain words; "wait about N minutes" past 90 seconds; not `report_limit`, which is the bug reporter's own five-an-hour limit; a report's `reserve` and `logged` lines share the request's moment, so it counts once, and the Report page says the general 429 in its own words) before the body is read. It counts DISTINCT `audit_log.at` moments for the
  person, so a write's audit lines must carry the request's `clock.now` (one request, one moment, however many lines), and
  a write that leaves no audit line is not counted. Bob's `POST /api/bob` checks its own per-minute count of `bob_asks` before
  `reserveAsk`. `refuseCrossSiteWrites` runs first: a write with `Sec-Fetch-Site` of `cross-site` or `same-site` is a 403, then `requireJsonBody`: a write with a body that isn't `application/json` is a 415 (`unsupported_media_type`), so a body-less schema never reads it as `{}`. The limit reads through the index `audit_log_actor_at_idx` (migration 0036). A new
  write route needs nothing extra for either, except to stamp `clock.now` on its audit lines. Tests: `rate-limit.test.ts` (seed audit lines at chosen moments with `X-Now`),
  `cross-site.test.ts`, `no-cookies.test.ts` (no route sets or reads a cookie; keep it that way or use `__Host-`).
- **Admin-only writes:** only a route marked `stub: true` in `API_ROUTES` (`access.ts`) is a stub: Member 403, Admin 501 `not_implemented`. Today that is `POST /api/simplefin/test` and `POST /api/days/:date/unlock`; every other write is built (the weekly amount, the Reconcile buttons, SimpleFIN, the editors and the rest, below). Settings, Reconcile,
  Recurring, aliases, cards, tags, money movements, SimpleFIN and weekly amounts are Admin-only.
- **One clock:** `api/clock.ts` is the only file that calls `new Date()`. Every route reads `c.var.clock`
  (`today`, `now`, `timeZone`, from Settings). `X-Now: <ISO instant with zone>` overrides it, but only when
  `NOW_OVERRIDE=allowed` (local var); otherwise 400 `now_override_not_allowed`. A bad value is 400 `invalid_now`.
- **Private envelopes** (`privacy.ts`): only the creator sees one. Everyone else gets an opaque id
  (`private-1`, `private-2`, in id order), the name `Private`, no tag, and `#private` where a note carried its `#tag`;
  the numbers stay. It is built from EVERY envelope row, archived ones too, so archiving never un-hides one. Build every
  new view that carries an envelope id, name, tag or note through `privacyFor(household, viewer)`. **There is no exception, not for the
  Admin and not for the Envelopes page or its writes (MR-132):** the page's read and every write go through `privacyFor` too, so
  a Member's private envelope is an opaque row for the Admin, and a write on it is `gone`.
  `test/api/masking.test.ts` scans every route's answer for the other person's private name, tag and id. Notes are
  masked by the tag pattern and by the tag's exact text (a tag the pattern can't read, such as one imported with digits). A private envelope is never offered to
  another person to add to: the spend check's envelope list leaves it out, and a write naming it (by `private-N` or
  its real id) is refused as an unknown envelope. Bank-balance trust and job-health detail
  (`lastGoodPullAt`, mode, errors) are Admin-only.
- **Needs a note** is core's rule (`needsPaymentNote`, `needsNoteRows`: Venmo with no real words; filler
  words and digits don't count; last 45 days). The API never keeps its own copy. Venmo is the only payment app, and
  adding its notes is the member's job: the admin's Partner's-page list is empty and `PATCH /api/entries/:id/note`
  from the admin is a `problem` answer naming who adds them (the dashboard still counts them). A save works on a locked
  (Posted + confirmed) payment: it writes the note and nothing else.
- **Days:** a date in a query, path or `X-Now` must be a real day from 2000-01-01 through 2100-12-31 (`limits.ts`),
  else 400. A known path with the wrong method is a 405 with `Allow`. `/api/health` ignores `X-Now`.
- **Locks are computed** (core `isLocked`, `lockWindow`, `recordBalanceOnDay`), never stored.
- **Archived rows** are hidden from every list.
- **Try it locally:** `npm run db:reset:local -w @home-budget/worker`, `npm run app:build`, `npm run dev:worker`; then
  `npm run dev:token -- gomez` (or `morticia`) prints a stub token, and `npm run dev:token -- gomez --curl /api/me`
  prints a ready `curl`. Add `-H 'X-Now: 2026-03-02T15:00:00Z'` to pretend it is another moment.
- **Debugging** (local only; never `--remote`): `.vscode/extensions.json` recommends "Cloudflare Workers" (`cloudflare.cloudflare-workers-bindings-extension`, manages a Worker's
  bindings) and "Microsoft Edge Tools for VS Code" (`ms-edgedevtools.vscode-edge-devtools`, DevTools inside the editor for the web app).
  - _Browse the local D1:_ run `npm run db:reset:local -w @home-budget/worker`, `npm run app:build`, then `npm run dev:worker`, and press `e` in that
    terminal (or open `/cdn-cgi/local/explorer` on the dev server's address): Wrangler's Local Explorer lists the tables and runs SQL against the same local
    state the Worker reads. From the command line, in `apps/worker`: `npx wrangler d1 execute DB --local --command "SELECT id, name FROM people"`.
  - _Breakpoint a route:_ open VS Code's command palette, "Debug: JavaScript Debug Terminal", run `npm run dev:worker` there (VS Code attaches to it),
    set a breakpoint in a `src/**/*.ts` file, then call the route: `npm run dev:token -- gomez --curl /api/me` prints a ready `curl`. Outside VS Code,
    `wrangler dev` serves an inspector on port 9229 (`--inspector-port` changes it) and the `d` key opens DevTools on it (`d` is off inside a debug
    terminal). Tests run in workerd (`npm test`), not under this inspector.
- **Tests:** `test/api/helpers.ts` (`seedApi`, `call`, `withToken`, `NOW`) · call the app with a role, never with
  a fake session. Seed with `seedAddams`; the dev logins (`src/dev/logins.ts`) are added by `seedApi`.
- **Page snapshots** (`snapshots.ts`, `routes/pages.ts`): `GET /api/snapshot/partner` and `/dashboard` return core's
  `PartnerSnapshot` / `DashboardSnapshot` exactly (built from the loaded household with `model.ts`, parsed through the wire
  schema on the way out). **Only the entries the pages can read** (`ledger.entries` goes through core's `entriesForSnapshot`: old Posted lines drop out, everything not Posted and a fund's whole run stay, so every number matches the full history; the read routes (`/api/entries` and the rest) still see everything). Same masking as every read (`privacyFor`); the trust account is in neither. Notes' private tags
  read `#private`, and so does any other spelling of a private envelope's tag (`tag_aliases`, every row ever). **A Member's
  pull facts are the small shape** (`memberFreshness`: `{ trouble, lastLiveOkAt? }`): no mode, login state, bank day, last
  good pull or last failure, and no Settings problems; the Admin's are unchanged. Both snapshots' `people` carry
  `avatar` (a built-in key, or null: a stored value core doesn't know reads as null) and both roles get `adminSmsLink`.
  **`added`** (`added.ts`, both snapshots, the two page reads only): the facts core's `recentlyAdded` / `canUndo` read. One
  `AddedFact` per entry a person typed in (`source: typed`, `created_by` set, not archived), added no earlier than
  `RECENT_ADDS_DAYS + 2` days ago (a margin for the time zone: core cuts the exact day) and not after the clock's moment, newest first,
  at most `RECENT_ADDS_LIMIT`. `changedSince` comes from the audit log (one `SELECT DISTINCT` of entries with a non-create line since the
  window start, `loadChangedEntryIds`); `confirmed` from the row. **Who gets what:** every typed entry is already in the viewer's ledger
  (private envelopes masked there), so a fact adds only who and when. The row's change stamp, the audit-log flag and `confirmed` go to the
  Admin and the entry's creator only; for anyone else the fact reads "untouched, not confirmed" (`updatedAt` = `addedAt`, no `changedSince`,
  `confirmed: false`): their undo answer is "not yours" whatever the facts say, and a Member learns nothing about somebody else's entry's
  history or reconcile state. The Admin does see them for every entry, including one in a Member's private envelope: by design, it matches
  the undo refusal he would get (the reason is the entry's own state, and the envelope is masked in the row). A write's own check (Add it, move, note)
  builds the snapshot without `added` (it doesn't need it).
- **Page writes** (`writes.ts`; Member and Admin): `POST /api/entries` (`kind: "add"` with an optional accepted pull, or
  `"charge"`), `PATCH /api/entries/:id/note`, `POST /api/envelope-moves`. **Add it's answer names the entry**: a `write` carries `entryId` (`entry-<requestId>`, also on a repeat; it is not stored
  in the audit line, it is derived), so the page can offer Undo at once. Each loads fresh rows, runs core
  (`partnerAdd`, `dashboardAddCharge`, `partnerSaveNote`, `partnerMove`) on the viewer's masked snapshot, and persists only a
  `write` / `saved` result in one `db.batch`: the entry (`source: typed`), its parts, the move a pull made, and an audit line
  that also keeps the answer. Core's `problem` / `changed` answers are 200 data and write nothing. A body over 16 KB is a 413
  `payload_too_large` (hono `bodyLimit`, before it is read). A request id is 8 to 58 characters (`MAX_REQUEST_ID_LENGTH`: `entry-<id>` must stay within the 64-character id limit every read checks). Every cents number in a request is bounded (`MAX_REQUEST_CENTS`,
  $10,000,000, in the wire schema) and Add it also honours the `add_sanity_cap` Setting (an optional spending limit, none if left out; it reaches the snapshot as
  `sanityCapCents`) and the optional `sales_tax_place` Setting (MR-182: the household's default tax place, an id from core's `TAX_PLACES` or `none`; none, blank or unreadable is the default place, an unreadable one is also in `settingsProblems` and said once a day by the tick; it reaches the snapshot as `salesTaxPlace`, a request's `placeId` is where this purchase is made and its `noTax` is "No sales tax on this"); a
  `RangeError` out of core is a `problem` answer (`safely`), never a 500. **Idempotent on `requestId`**:
  row ids are `entry-<requestId>` / `move-<requestId>` (a pull's move is `pullmove-<requestId>`); an id already used by the OTHER
  write route is a 409; a same-person repeat with a different body gets the first answer; a repeat gets the first answer back (from the audit line), a repeat
  from someone else is 409 `conflict`; two at once write once (the guard triggers refuse the second insert, the route answers
  from the first). The body is strict: no owner or creator from the client, `created_by` is always the session person. The
  note save UPDATEs only `note` and `updated_at`, guarded on the note it read (a changed entry is 409, no audit line), so
  it works on a locked (Posted + confirmed) entry, which is the one allowed change. A note's private tag is kept in the
  stored note (core runs a second time on the unmasked rows to build it) and masked in the answer. The PATCH answers from the viewer's own (masked) run, like Add it, so what she types is never checked against rows she
  can't see; the stored note comes from the unmasked run. Both writes are one atomic batch, but core's check and the write are
  two steps (two presses at once can both pass a check, e.g. an envelope's last dollar): a known limit. Nothing is replaced or
  deleted.
- **Undo and the Reconcile buttons** (`item-writes.ts`; rules in core: `canUndo`, `reconcileLists`, `planReconcileAction`).
  `POST /api/entries/:id/undo` (body `{ requestId }`, Member and Admin): archives the entry (and the move an accepted pull
  made, found from the entry's create audit line) only while it is typed, Planned or Charged, never touched (`updated_at` =
  `created_at`, no later audit line) and not locked, and only for the person in `created_by` or the Admin (anyone else just reads "not yours", whatever the entry). A refusal is 200
  `{ kind: "refused", reason, message }` in plain words and writes nothing; success is `{ kind: "undone", entryId, movedBack, message }`.
  **Undo the last reconcile** (`api/reconcile-undo.ts`, MR-370; Admin only, 403 before the body is read): `POST /api/reconcile/undo` (body `{ requestId, runId }`, `runId` the run the question named: any other newest run is a `stale` refusal that writes nothing; answers
  `{ kind: "done", reverted, leftEdited, leftGone, message }` or `{ kind: "refused", reason: "nothing" | "already" | "stale", message }`, both 200) works on the newest live ok run that wrote anything. One
  guarded `db.batch`, set-based (the audit inserts are also guarded on there being no undo line yet, so a retry of the same press can't write a second set): archive the lines the run added whose `updated_at` is still the run's, restore the changed columns from `before_json` (and `roll_state`), mark each row
  `reverted` / `edited` / `gone`, insert the `reconcile_undos` row, and write audit lines (one `undo` on `reconcile_runs`, content-free, and one `reconcile-undo` per entry). The guard is "no undo row for this run
  and no newer live run that wrote", so a race or a double press writes once; a repeat of the same `requestId` gets the first answer (another person's is 409). `GET /api/reconcile` carries
  `undo` (core's `UndoOffer`) and each run's `undoneAt`. **The change history** (`api/audit-history-data.ts`, MR-371; Admin only): `GET /api/reconcile/history?area=&skip=` reads `audit_log` (and the runs, for their counts)
  newest first, 25 a time, by area; it leaves out `scheduled_job`, `ledger_work`, system lines on `entries` and the per-entry undo lines, and sends only who, area, verb, noun, when and counts: never `before_json` / `after_json`.
  `POST /api/reconcile/actions` (body `{ itemId, action, requestId }`, Admin only, 403 before the body is read): `itemId` is
  `<kind>:<entry id>`. Still coming restarts the roll cap (`roll_state.origin` = today); Skip this one / Drop this? archive the
  entry; Ended archives it and sets the recurring item's `end_date` to the day before its occurrence (the entry's `scheduled_date`, else the schedule's occurrence on the day it started rolling; an item that ended on its first occurrence is archived instead). Answers `done` / `refused`
  (200). Both are idempotent on `requestId` (the audit line keeps the id and the answer; a repeat gets the first answer, another
  person reusing the id, the same id for another button, or the Add it's own id is 409 in words), guarded on the entry's `updated_at` (a stale press writes nothing) and write their audit
  lines in the same batch under the same condition. `GET /api/reconcile`'s `needsAdmin` has `didntPost` and `notAtBank`
  beside `amountDiffers` and `dropAsks`; each item is core's item (`id`, `kind`, `actions`, ...) plus `entry` (an `EntryView`,
  masked). The lists read only what the newest LIVE run left (roll state, confirmed entries), so a household that is only on
  dry-run sees none. `EntryView` carries `createdBy` (who added it; null for bank / schedule entries), `createdAt`, `updatedAt`, and `postedOn` (`entries.posted_on`, migration 0005: the day the bank posted the entry, null until then; a date only, so it is sent even for a Private note). Reconcile's write plan sets it and the live pull writes it (`pull/persist.ts`); the Ledger's `entryFacts.postedOn` will read it.
- **Reconcile demo rows (local only, opt-in):** the Addams seed has a live run and one amount that differs but nothing waiting on the Admin. `npm run db:seed:demo:local -w @home-budget/worker`
  (after `db:reset:local`) adds made-up rows from `src/dev/demo-reconcile.ts`: three Didn't post (one is Thing's manicure, so Ended has a schedule), one Drop this?, one Not at bank, none with an
  envelope or a creator (they stay out of Partner's envelopes and Recently added). Each statement is guarded by a "row isn't there yet" check (the guard triggers refuse an insert over an existing key, so
  `OR IGNORE` doesn't work), so applying it twice changes nothing. It is never part of `seedSql()`; `npm run smoke:local` applies it.
- **`X-Server-Now`** is on every signed-in answer: the moment the request used (the override when one was sent).
- **Settings the snapshots read** (all optional unless noted; effective-dated like every setting): `admin_phone` (text; the
  Worker turns it into `adminSmsLink`, the ready-made start of the text link `sms:<number>?&body=`, and the bare number is
  never a field of any answer. `GET /api/settings` is the Admin's own Settings page and does list the row. A value that
  isn't a phone number gives no link and a warning for the Admin); `tag_aliases` (JSON `{ "<tag>": ["<other spelling>"] }`;
  `withTagAliases` adds the spellings to the tag vocabulary beside their tag, an unreadable list means none plus a warning,
  a spelling that clashes or a tag nothing uses is skipped with a warning; edited in the Settings editor); the Escrow (the Admin's dashboard line warns "The mortgage amount isn't filled in" while it is missing). The
  Admin's warnings (`DashboardSnapshot.settingsProblems`, from `settings.settingsProblems` and the alias check) never reach a Member.
  Known limit: the Admin's "already a tag" warning can reveal that a typed spelling equals someone's private tag (accepted:
  only the Admin edits Settings, and the warning names no envelope). A Member's vocabulary never gets it: the spellings are applied
  before hidden envelopes drop out.
- **Dashboard layout** (`people.dashboard_layout`, migration 0015, MR-120; `dashboard_order`, migration 0007, is the older single order: still read, it seeds an uncustomized screen, and the PUT sets it to NULL (saving either screen retires it, so Back to the usual layout can clear it)): a person's own layouts of the dashboard, nullable JSON `{ "wide": [...], "phone": [...] }`, each a list of core's `StoredEntry` (card id, width, hidden, tiles, chart days), no CHECK: it is read through core's `cleanDashboardLayout`, so an unknown or odd value reads as the app's own layout. `PUT /api/dashboard/layout` (any signed-in person, body `{ mode, entries | null }`) replaces ONE screen's list for the caller's own row only (the id is the viewer's, never the body's), with SQLite's `json_set` / `json_remove` in one statement so two devices saving the two screens can't overwrite each other; `null` removes the screen's list, and an empty object stores NULL. It leaves no audit line (no money, nobody else's data). `dashboardLayoutOf` in `snapshots.ts` puts only the viewer's layouts in the dashboard snapshot. **Deploy order:** `api/load.ts` reads every `people` column, so apply migration 0015 to a D1 BEFORE the Worker that has this column goes live (old code ignoring the column is safe the other way round).
- **Avatars:** `people.avatar` (migration 0003) holds one of core's `AVATAR_KEYS` or nothing; no CHECK, so the list changes
  in code alone. Never an image.
- **Wire schemas** live in `packages/core/src/wire.ts` (`@home-budget/core/wire`); the Worker validates request bodies with
  them and the app parses answers with them.
- **Running it with the app** (API source, seeded local D1, stub login): `npm run db:reset:local -w @home-budget/worker`,
  `npm run app:build:local` (repo root), `npm run dev:worker`, open `http://localhost:8787/dashboard?login=gomez`
  (`?login=morticia` for Partner's view, `/spend`; `&now=2026-12-03T15:00:00Z` pins the clock to the seed's Thursday;
  the seed has no Venmo payment, so Needs a note is empty until you add one).
