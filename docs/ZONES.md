# Zones

A person draws this map. The zone of a path says what an agent may do there, and how much attention a review needs.
CI reads the tables below (`scripts/zone.mjs`) and labels every pull request with its highest zone (`zone:green`,
`zone:yellow` or `zone:red`), so this file is the one place the map lives.

| Zone      | Meaning                                        | The verb                                                                                                         |
| --------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 🟢 green  | Low risk, good tests, nothing depends on it    | **Loop.** An agent iterates alone; the review is a skim.                                                         |
| 🟡 yellow | Mixed: tested, but a mistake costs real use    | **Tests first.** Pin today's behaviour in a separate pass, then change it. Review the tests as well as the code. |
| 🔴 red    | Money rules, auth, data shape, secrets, deploy | **Draft and ask.** Draft PR with a "Question for the owner"; never in an unattended chain; one change per PR.    |

## The rules

- **A person draws the map, not an agent.** Edit this file in its own PR; the PR is red.
- **The highest zone wins.** A PR that touches one red path is a red PR. A path that matches no row is yellow, so a new
  folder is reviewed carefully until someone files it.
- **A path matching several rows takes the highest.** There is no ordering to get wrong.
- **Zones move only when earned.** Yellow becomes green once the area has characterization tests and the person who
  owns it has reviewed an agent's first changes there. Say so in the PR that moves it.
- **The code is the source of truth.** This file records only what the code can't say: where a mistake is expensive.

## The map

Patterns: `*` is any characters inside one folder, `**` crosses folders. Paths are from the repo root.

### Red

| Zone | Pattern                                                  | Why                                                                          |
| ---- | -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| red  | `docs/money-rules.md`                                    | The MR rules are the contract; a wrong word here changes what the tests mean |
| red  | `docs/ZONES.md`                                          | Only a person redraws the map                                                |
| red  | `packages/core/src/forecast.ts`                          | MR: the balance forecast                                                     |
| red  | `packages/core/src/reconcile*.ts`                        | MR: matching the bank to entries; a wrong match moves real money             |
| red  | `packages/core/src/placement.ts`                         | MR: which day a bank line sits on                                            |
| red  | `packages/core/src/balance-anchor.ts`                    | MR: where the balance starts                                                 |
| red  | `packages/core/src/mortgage*.ts`                         | MR: the Escrow split and its change-over                                     |
| red  | `packages/core/src/{fund,family-loan}.ts`                | MR: savings funds and the family loan                                        |
| red  | `packages/core/src/{roll,schedule,weeks}.ts`             | MR: rolling forward, paydays and envelope weeks                              |
| red  | `packages/core/src/{close-week,weekly-amount}.ts`        | MR: closing and funding envelope weeks                                       |
| red  | `packages/core/src/{spend,matching,undo}.ts`             | MR: "Can I spend this?", name matching, undo                                 |
| red  | `packages/core/src/{entries,envelopes,writes}.ts`        | MR: what an entry and an envelope are, and how a write is checked            |
| red  | `packages/core/src/{pull,pull-overdue,bank-calendar}.ts` | MR: the bank pull and its calendar                                           |
| red  | `packages/core/src/sales-tax*.ts`                        | MR: tax added to a spend                                                     |
| red  | `packages/core/src/plans/**`                             | MR: savings plans move money between envelopes                               |
| red  | `apps/worker/migrations/**`                              | Data shape: a migration can't be taken back once it has run on real data     |
| red  | `apps/worker/src/db/schema.ts`                           | Data shape, same as the migrations                                           |
| red  | `apps/worker/src/db/settings.ts`                         | Settings are effective-dated rules that every reader depends on              |
| red  | `apps/worker/src/api/access*.ts`                         | Cloudflare Access: who gets in                                               |
| red  | `apps/worker/src/api/auth.ts`                            | Who the caller is, and whether admin                                         |
| red  | `apps/worker/src/api/{app,env}.ts`                       | The middleware chain (auth, Access) and the bindings the Worker reads        |
| red  | `apps/worker/src/api/privacy.ts`                         | What each person may see (private envelopes and plans)                       |
| red  | `apps/worker/src/discord/verify.ts`                      | Discord signature check: the only door into the bot                          |
| red  | `apps/worker/src/pull/**`                                | The bank pull: writes to real entries from outside                           |
| red  | `apps/worker/src/simplefin/**`                           | Bank access, tokens and sealed secrets                                       |
| red  | `apps/worker/src/backup/**`                              | Backups and their encryption                                                 |
| red  | `apps/*/wrangler*.jsonc`                                 | Worker config: bindings, routes, crons                                       |
| red  | `apps/worker/scripts/generate-config*`                   | Builds the production and demo config                                        |
| red  | `apps/worker/test/db/rule-table-*`                       | Guard: only people write the rule tables                                     |
| red  | `apps/worker/scripts/migrations-chain.test.ts`           | Guard: the migration chain                                                   |
| red  | `.github/workflows/{deploy,release-please,pages}.yml`    | Deploy and release workflows                                                 |
| red  | `release-please-config.json`                             | Decides the next version                                                     |
| red  | `apps/worker/scripts/{backup-*,public-demo-config*}`     | Backup decryption and the public demo's config                               |
| red  | `apps/*/public/_headers`                                 | The CSP and security headers every page is served with                       |
| red  | `.claude/*.json`                                         | The guardrail, privacy and accessibility hook settings                       |
| red  | `.release-please-manifest.json`                          | The current version                                                          |
| red  | `.githooks/**`                                           | The commit-time secret scan                                                  |

### Yellow

| Zone   | Pattern                       | Why                                                          |
| ------ | ----------------------------- | ------------------------------------------------------------ |
| yellow | `packages/core/**`            | Pure and well tested, but every money rule sits in it        |
| yellow | `packages/mocks/**`           | The fixtures the tests and the demo stand on                 |
| yellow | `apps/worker/src/**`          | The API, the jobs, Bob and the Discord bot                   |
| yellow | `apps/worker/test/**`         | Tests that pin the Worker                                    |
| yellow | `apps/web/src/data/**`        | The data source every page reads through                     |
| yellow | `apps/web/src/*.ts`           | The shell: router, session, paths                            |
| yellow | `scripts/**`                  | Checks and the history import                                |
| yellow | `.github/workflows/**`        | The CI that judges every other change                        |
| yellow | `apps/*/*.{ts,json,html}`     | Each app's build and test config                             |
| yellow | `apps/web/src/*.{tsx,css}`    | The shell: routes, the app frame, global styles              |
| yellow | `apps/web/src/move/**`        | Drag and move logic                                          |
| yellow | `apps/web/src/toast/**`       | The change notice and its Undo: wraps write-path controllers |
| yellow | `apps/worker/scripts/**`      | Worker scripts and their tests (the red ones are above)      |
| yellow | `*.{json,mjs,ts}`             | Root config: ESLint, TypeScript, Vitest                      |
| yellow | `.*`                          | Root dotfiles: Node version, Prettier, editorconfig          |
| yellow | `.github/{scripts,docker}/**` | Helper scripts and the images CI runs                        |
| yellow | `.github/dependabot.yml`      | What gets updated automatically                              |
| yellow | `**/CLAUDE.md`                | What agents are told: a wrong line steers every later run    |
| yellow | `package.json`                | Dependencies and scripts                                     |
| yellow | `docs/*.json`                 | The docs site's dependencies and config                      |
| yellow | `package-lock.json`           | Dependencies                                                 |
| yellow | `apps/*/package.json`         | Dependencies and scripts                                     |
| yellow | `packages/*/package.json`     | Dependencies and scripts                                     |

### Green

| Zone  | Pattern                      | Why                                                            |
| ----- | ---------------------------- | -------------------------------------------------------------- |
| green | `apps/web/src/pages/**`      | Pages read through the data source; the tests cover each state |
| green | `apps/web/src/components/**` | Components, each with a component test                         |
| green | `apps/web/test/**`           | Web tests                                                      |
| green | `apps/landing/**`            | The script-free landing page                                   |
| green | `packages/ui-tokens/**`      | Tokens and base styles; the accessibility run covers them      |
| green | `docs/**`                    | The docs site (the red rows above win for their files)         |
| green | `apps/web/public/**`         | Icons and the manifest (the headers file is red above)         |
| green | `LICENSE`                    | The licence text                                               |
| green | `.vscode/**`                 | Editor suggestions                                             |
| green | `*.md`                       | Readmes and notes                                              |

A green row never lowers a path that a yellow or red row also matches, so a folder is only green when no other row
covers it. (Discord's folder is yellow for that reason: its wording and its commands share files.)

## Reading a label

- `zone:green`: skim, merge when CI is green.
- `zone:yellow`: read the tests first, then the code. A change with no new or changed test is a finding.
- `zone:red`: read everything. The PR is a draft, says what it keeps true (invariants) and how to roll it back.

`node scripts/zone.mjs` (no arguments) prints the zone of the files changed against `origin/main`; `node scripts/zone.mjs <path>...`
prints the zone of the paths you name.
