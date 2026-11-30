<!-- claude-projects-attribution: {"github_login":"benweese"} -->
_Requested by **Ben** · [project thread](https://claude.ai/code/project/chan_01FsNnQ6TDLwhNNtyN1mrbhm?thread=cmsg_01FsNnQ6TDLwhNNtyN1mrbhmK9UKumgisxnoqG6syW4ftf)_

Stacked on https://github.com/benweese/home-budget/pull/55
Also carries https://github.com/benweese/home-budget/pull/54 (API routes) merged in; that diff drops out when it merges.

## Summary

A second `DataSource` for the app, backed by the local API, so `/spend` and `/dashboard` run against `wrangler dev` with the seeded local D1. The mock stays the default; nothing here deploys, nothing touches a remote or a secret.

```
 browser (Preact)                      Worker (Hono, /api)                 D1 (seeded)
 ----------------                      -------------------                 -----------
 getDataSource()
   mock   (default build) ---------->  (not used)
   api    (VITE_DATA_SOURCE=api)
   api + stub login (localdev build)
     createApiDataSource()
       hc<AppType>  ---- GET  /api/snapshot/partner|dashboard ---> core view models --> rows
                    ---- POST /api/entries (Add it | charge) ----> core re-check --> db.batch
                    ---- PATCH /api/entries/:id/note ------------> guarded UPDATE + audit
                    ---- POST /api/envelope-moves ---------------> core re-check --> db.batch
       answers parsed with @home-budget/core/wire (Zod); any failure -> DataSourceError
       now() = server's X-Server-Now + a monotonic timer (the device clock is never read)
```

**Scope extension (the one):** the three thin write routes. The brief for this step needed the pages to write, so the Worker now has `POST /api/entries`, `PATCH /api/entries/:id/note` and `POST /api/envelope-moves` (Member and Admin). Everything else that writes (Settings, unlock, Reconcile, recurring...) is still an Admin-only 501 stub.

New in the Worker:
- `GET /api/snapshot/partner` and `GET /api/snapshot/dashboard`: core's `PartnerSnapshot` / `DashboardSnapshot` exactly, parsed through the wire schema on the way out. Same private-envelope masking as every read; the trust account is in neither; a Member gets no `lastGoodPullAt` / `lastFailedAt`.
- The writes above. Each loads fresh rows, runs core's own check (`partnerAdd`, `dashboardAddCharge`, `partnerSaveNote`, `partnerMove`) on the viewer's masked snapshot, and persists only a `write` / `saved` result in one `db.batch`. Idempotent on `requestId` (row ids derive from it; the audit line keeps the answer; a repeat gets the first answer, someone else's repeat is 409, two at once write once). Owner and `created_by` come from the session, never the body (the body is strict). No REPLACE, no DELETE; the note save UPDATEs only `note` and `updated_at`, guarded on the note it read, so it works on a locked entry (the one allowed change).
- `X-Server-Now` on every signed-in answer; `conflict` error code; five rows in `API_ROUTES` (all "any signed-in").
- `packages/core/src/wire.ts` (`@home-budget/core/wire`): the Zod schemas for both snapshots, the write requests and their answers, as `z.ZodType<CoreType>` (no casts). Runs Zod `jitless` so the strict CSP has nothing to report.

New in the app:
- `createApiDataSource()` through `hc<AppType>` (type-only import of the Worker). The session comes from `/api/me`. `?mock=` / `?as=` / `?now=` are inert in an API build.
- The stub login (`?login=gomez|morticia`, `?token=`, `?now=`) exists only in a `vite build --mode localdev` build (`npm run app:build:local`); `vite.config.ts` pins it off in every other mode, and a bundle test builds both and looks for it.

**Assumptions:** (1) The write routes are in scope as the minimum the pages need, and answer with core's result types (`problem` / `changed` are 200 data, not errors). (2) A request id belongs to the person who made it; request ids are 8 to 64 letters, digits, `-`, `_`; one id is one request (an id used by the other write route is a 409). (2b) Any cents number in a request is at most $10,000,000 (`MAX_REQUEST_CENTS`), and Add it also honours a new `sanity_cap` Setting (seeded at $100,000.00; a household with no row has only the wire bound). (3) A Member's snapshot keeps `mode` and `needsReauth` (core's stale rule and the Member's job line read them) and drops only the pull timestamps. (4) The Vite mode is `localdev` ("local" is illegal in Vite) and the login switch is `?login=`. (5) `X-Server-Now` is a new response header, and `@home-budget/core` gains a `zod` dependency (only through `/wire`). (6) The seed has no Venmo or Zelle payment, so Needs a note is empty locally until one is added. (7) Two ADR files are numbered 0014 after the merge (the addendum goes in the data-source one); no new number was taken.

## Evidence

- **Gates (zero warnings):** `npm test` 85 files, 1743 passed (3 todo, existing); `npm run lint`; `npm run typecheck`; `npm run format:check`. `npm run app:a11y` alone on the default (mock) build: "No automated violations found in 287 checks" (rerun after the review fixes, alone, `APP_A11Y_PORT=8870`).
- **One contract, two sources:** `apps/web/test/contract/data-source-contract.ts` runs against the mock in Node and against the real Worker plus seeded D1 in workerd (`apps/worker/test/api/data-source-contract.test.ts`, with API-only extras: error mapping, headers, request bodies, pinned and moving clocks).
- **Failing before, passing after:** the contract suite, the snapshot and write tests, the role table test and the bundle test did not exist before this branch; the CSP check failed (`script-src blocked eval` on every app page) on a build with the API source until Zod was made jitless, and `apps/web/test/csp-eval.test.ts` now pins it.
- **Mutation sweeps** on the new logic (route persistence, idempotency, token guard, error mapping, snapshots), then again on the lines changed by the review fixes. First pass: 66 mutants, 16 survived, tests added for 13. Second pass (review fixes): 21 mutants, 1 survives. The 4 that remain are not killable: (a) `by` / `madeOn` in `sessionMove` (core already makes the move for the same person and day; kept as a second guard), (b) the `||` in the "envelope exists" check before a plain move (core has already refused unknown envelopes; kept as a guard), (c) `new DataSourceError(UNREACHABLE)` inside the fetch wrapper (the outer `call` wraps any other error the same way), (d) the `entry === undefined` guard in the note route (core answering "saved" means the entry is in the snapshot; kept to narrow the type).
- **Real browser smoke against real `wrangler dev`** (seeded local D1, `scratchpad/shots/api-smoke.mjs`), phone and desktop widths: 15/15 (rerun after the fixes). The Member's Check gives Yes, Add it writes, the entry shows on the Admin's dashboard (Eating out changed), Add a charge writes, Needs a note saves (phone), a bad login shows words, and no console error or CSP violation on any page. The review's amount repro against the same `wrangler dev`: two adds of 9007199254740991 cents are 400s, and the next normal add and both snapshots are 200. Screenshots in `scratchpad/shots/api/` (I looked at the dashboard and the phone page after Add it: real numbers, the Added line, envelope cards, Needs a note, the connected footer).
- **Local review:** a fresh-context reviewer (not the writer) ran the workflow's review prompt plus this body, with probes against a real `wrangler dev`. Findings and fixes (additive commits, `bd5a69c`):
  1. MUST: no cap on amounts (two adds of 9007199254740991 made every later Add a 500 for both people). Fixed: every cents number in a request is bounded in the wire schemas (`MAX_REQUEST_CENTS`), the `sanity_cap` Setting reaches the snapshot (core already refuses at or above it), and a `RangeError` out of core is a `problem` answer. Regression tests include the repro.
  2. The note save masked what the viewer had just typed and answered differently when a typed tag was another person's private tag (a probe). Fixed: the PATCH answers from the viewer's own masked run, like Add it, and is tested for both routes.
  3. A request id reused across `/entries` and `/envelope-moves` was a 500 (a pull's move id was `move-<id>`). Fixed: the pull's move is `pullmove-<id>`, and an id used by the other route is a 409. Commented that a same-person repeat with a different body gets the first answer.
  4. No test that a write is atomic. Added (a failing second insert leaves no entry, part or audit line).
  5. `persistNote` guarded on the note only. Fixed: `amount_cents` is in both the conditional audit INSERT and the UPDATE guard, with a test.
  6. No body size limit. Fixed: hono `bodyLimit` (16 KB) on the three write routes, a 413 in the one error shape, tested.
  7. `moveBetweenEnvelopes` made its own request id on every call. Fixed: it takes the press's `requestId` (optional), so a retry writes once; tested.
  8. A test indexed `setAside[0]`. Fixed (`.at(0)`). Nits: the `access.ts` comment points at `routes/pages.ts`; the `D1Database` stand-in is now `type D1Database = object` and the `eslint-disable` is gone.
- **Manual test (click by click):**
  1. In a terminal at the repo root run `npm run db:reset:local -w @home-budget/worker`. ✅ It ends with "success": true.
  2. Run `npm run app:build:local`. ✅ "built in" with no errors.
  3. Run `npm run dev:worker` and leave it running. ✅ It says Ready on port 8787.
  4. Open `http://localhost:8787/spend?login=morticia&now=2026-12-03T15:00:00Z`. ✅ "Can I spend this?" with envelope cards and "Connected" at the bottom.
  5. Type 18.40 in Amount and "lunch" in What is it?, leave the envelope on Eating out, press Check. ✅ A Yes answer.
  6. Press Add it. ✅ A green "Added $18.40 for "lunch" ..." line, and Eating out shows less left.
  7. Open `http://localhost:8787/dashboard?login=gomez&now=2026-12-03T15:00:00Z`. ✅ The Eating out card shows the lower number.
  8. Type 5.00 and "stamps", press Add charge. ✅ "Added $5.00 ..."
  9. Open `http://localhost:8787/spend?token=not.a.token`. ✅ "Couldn't load the page" with a Try again button.
  10. Open `http://localhost:8787/spend?mock=over`. ✅ The mock switch does nothing (still the real numbers).

## Known limits

- A refused local login shows the page's generic "Check the connection and try again", not the server's words.
- The tag vocabulary the API gives has no alternate spellings (the mock knows "grocery"); the Admin phone and the sanity cap are not in the API snapshot yet.
- Core's mock ledger and the seed differ (fewer envelopes, a 2027 set-aside row, another opening balance), so the golden tests compare what is comparable.
- After the merge there are two ADR files numbered 0014 (the existing one from the pages work and this branch's base); both are listed in the docs index. Renumbering is left to the maintainer.
- The default (mock) build is the one `app:a11y` checks; the API build is covered by the smoke (no CSP violation) and the bundle test, not by `app:a11y`.
- Core's check and the write are two steps (one atomic batch, but not one transaction with the check): two presses at once can both pass a check (an envelope's last dollar, a cap). A repeat of one id is safe; two different ids are not serialized.
- Row ids are `entry-<requestId>` / `move-<requestId>` / `pullmove-<requestId>`: the request id is the namespace, so ids a client picks can't collide across routes but they are not random.
- If the unmasked note run would refuse what the viewer's own run accepts (a typed tag that is another person's private tag), the viewer's text is stored without that private tag logic; any private tag already in the note is then shown as `#private` in the stored note. Rare and by design (no probe).
- `POST /api/envelope-moves` is not used by any page yet; it stays because the `DataSource` interface has `moveBetweenEnvelopes`.

## Merge danger

**Door:** two-way
**Blast radius:** worker, web

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01TtemMsKowRDGmVMAUAevx7
