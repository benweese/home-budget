# Decisions (ADRs)

Each architecture decision record says what was decided, why, and what it costs. They're numbered in the order
they were made and never deleted: a changed decision gets a new ADR that supersedes the old one. How to write
one: [ADR 0001](./0001-record-architecture-decisions).

| ADR                                                               | Decision                                                                             | Status                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------- |
| [0001](./0001-record-architecture-decisions)                      | Record decisions as ADRs                                                             | Accepted                        |
| [0002](./0002-stack)                                              | Stack: Hono, Preact + Signals, Vite, D1 + Drizzle on Workers                         | Accepted                        |
| [0003](./0003-npm-workspaces)                                     | npm workspaces for the monorepo                                                      | Accepted                        |
| [0004](./0004-css-custom-properties)                              | Plain CSS custom properties, no Tailwind                                             | Accepted                        |
| [0005](./0005-unit-test-runner)                                   | Vitest + `@cloudflare/vitest-plugin`, Istanbul coverage                              | Accepted                        |
| [0006](./0006-money-integer-cents)                                | Money is integer cents                                                               | Accepted                        |
| [0007](./0007-typescript-strictness)                              | TypeScript strictness; TypeScript 6.0 for now                                        | Accepted                        |
| [0008](./0008-squash-conventional-commits-release-please)         | Squash merge, Conventional Commit titles, release-please                             | Accepted, amended by 0053       |
| [0009](./0009-actions-supply-chain)                               | Actions allow list, SHA pins, image-pinned tools                                     | Accepted                        |
| [0010](./0010-typography-and-reader-settings)                     | Atkinson Hyperlegible Next, Dynamic Type root font, reader settings                  | Accepted                        |
| [0011](./0011-serving-and-security-headers)                       | Workers Static Assets, strict CSP proven in CI                                       | Accepted                        |
| [0012](./0012-component-kit)                                      | Accessible component kit; Vitest browser mode + gallery checks                       | Accepted                        |
| [0013](./0013-pwa-manifest-no-service-worker)                     | Installable PWA: manifest + icons, no service worker yet                             | Accepted                        |
| [0014](./0014-d1-data-model)                                      | D1 data model: CHECKed cents and dates, archive-only, computed locks                 | Accepted                        |
| [0015](./0015-pages-routing-and-data-source)                      | Pages, a tiny router, and one data-source module                                     | Accepted                        |
| [0016](./0016-view-models-in-core)                                | Page view models live in core; mock scenarios are switches                           | Accepted                        |
| [0017](./0017-history-import)                                     | History import: local one-time tool, replace by archiving                            | Accepted                        |
| [0018](./0018-roles-stub-sign-in-and-the-clock)                   | Two roles, a route access table, token sign-in with a local stub, gated clock        | Accepted                        |
| [0019](./0019-nightly-encrypted-backup)                           | Nightly backup: read through the binding, encrypt in the Worker, keep by count       | Accepted                        |
| [0020](./0020-the-lynx-ledger-page)                               | The Lynx Ledger page: rem breakpoint, folded columns, mock first, own Undo           | Accepted                        |
| [0021](./0021-public-demo-is-files-only)                          | Public demo: the built files only, no Worker code, database or login                 | Accepted                        |
| [0022](./0022-the-landing-page)                                   | The landing page: its own script-free static site, always dark                       | Accepted                        |
| [0023](./0023-moving-by-drag-and-key)                             | Moving by drag and by key: a shortcut, never the only way                            | Accepted                        |
| [0024](./0024-discord-alerts-by-webhook)                          | Discord alerts: a channel webhook, one message per tick, words never values          | Accepted                        |
| [0025](./0025-reordering-the-lines-of-a-day)                      | Reordering the lines of a day: one saved order for the household, display only       | Accepted                        |
| [0026](./0026-discord-bot-over-http-interactions)                 | Discord bot over HTTP: one server, read-only, a signed public route                  | Accepted, amended by 0030       |
| [0027](./0027-bob-one-model-facts-only-numbers)                   | Bob: one model, facts-only numbers                                                   | Accepted, amended by 0030       |
| [0028](./0028-gridstack-for-the-dashboard-grid)                   | Gridstack for the dashboard grid: drag to move and resize, loaded only editing       | Accepted                        |
| [0029](./0029-savings-plans-on-envelopes)                         | Savings plans: goals on envelopes, one write path, private from the admin too        | Accepted                        |
| [0030](./0030-bob-proposes-the-app-writes)                        | Bob proposes, a person confirms, the app writes: held proposals, deterministic first | Accepted                        |
| [0031](./0031-a-grouped-sidebar-replaces-the-top-menu)            | A grouped, collapsible sidebar replaces the top menu                                 | Partly superseded by 0032, 0033 |
| [0032](./0032-flat-sidebar-and-account-page)                      | A flat sidebar, and the Account page as the hub for the rest                         | Partly superseded by 0033, 0052 |
| [0033](./0033-phone-bottom-tab-bar)                               | A bottom tab bar of five icons on a phone, with the Menu as the fifth                | Accepted                        |
| [0034](./0034-what-if-is-a-copy-of-the-forecast)                  | What if is the forecast with changes tried on a copy, and nothing is saved           | Accepted                        |
| [0035](./0035-what-if-runway-follows-the-scenario-links-and-cuts) | The runway follows the scenario, Bob links to the page, and cuts are ranked by core  | Accepted                        |
| [0036](./0036-fund-goals-on-funds)                                | A fund's goal is two columns on the fund, worded by core                             | Accepted                        |
| [0037](./0037-ledger-drag-to-a-day-and-a-place)                   | Ledger: drag a line to a day and a place, with Move to a day; no second drag library | Accepted                        |
| [0038](./0038-debts-and-the-payoff-plan-in-core)                  | Debts: the payoff plan is pure maths in core, in cents and basis points              | Accepted                        |
| [0039](./0039-debt-management-plan)                               | Debt management plan: one agency payment that splits across enrolled debts           | Accepted                        |
| [0050](./0050-forwarded-bills-by-email)                           | Forwarded bills by email: allowlist, no guessing, a threshold, no bodies kept        | Accepted                        |
| [0051](./0051-retirement-ranges-in-todays-dollars)                | Retirement: ranges in today's dollars, worked out in core                            | Accepted                        |
| [0052](./0052-hub-menu)                                           | A shorter menu: three hubs for bills, goals and reports                              | Accepted                        |
| [0053](./0053-releases-happen-inside-the-deploy)                  | Releases happen inside the deploy, with no release PR                                | Accepted                        |
