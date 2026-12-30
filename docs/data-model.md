# The data model, roles and the clock

What the Worker stores, who may read and change it, how sign-in works, and how a local run pretends it is another
day. This page describes the code as it is. If the two ever disagree, the code wins: fix this page.

Sign-in checks the Cloudflare Access token on every request; only local runs and tests use an unchecked stub login
instead (below). Every example uses the made-up **Addams** household (Gomez is the admin, Morticia the member). The
reasons behind the big choices are in [ADR 0014](./adr/0014-d1-data-model) and
[ADR 0018](./adr/0018-roles-stub-sign-in-and-the-clock).

## Where it lives

- **One database,** Cloudflare D1 (SQLite), described in `apps/worker/src/db/schema.ts` with Drizzle. SQL migrations in
  `apps/worker/migrations/` build it; a test fails if the schema and the migrations drift apart.
- **No money math in the database or the Worker.** The Worker loads rows, hands them to `packages/core`, and shapes the
  answer. Money is whole cents ([ADR 0006](./adr/0006-money-integer-cents)); dates are `YYYY-MM-DD` days on the household's
  clock; moments are ISO times in UTC.
- **The database refuses bad rows** even if a route forgets to check: a cents column holds only whole numbers, a flag
  only 0 or 1, a date only a real date, and a fixed choice (an entry's status, say) only one of its listed words.

## The tables

The tables, grouped by what they are for.

### People and Settings

| Table      | What it holds                                                                                                                                                                                                                                                                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `people`   | Each person: name, **role** (Admin or Member; none for a child, who has no login), the tag typed in notes, their **avatar** (an icon key, a colour key and an optional uploaded picture; see below), the person's own **phone** (optional; see below), the sign-in name, and the order of their dashboard cards (blank = the app's own). |
| `settings` | Household facts, one row per key per start day. A change is a **new row** that takes over from a later day, never an edit.                                                                                                                                                                                                               |

Settings include the time zone, the cushion, the Escrow (the monthly mortgage), the reconcile mode (`live`, `dry-run` or `off`),
the optional spending limit for Add it, and the admin's phone number. The phone number is never sent as a field of its own:
it appears only inside the ready-made text-message link (and, for the Admin, in Settings). The Settings editor ([docs](./settings-page)) changes a setting by **adding a row** from today or a later day (`PUT /api/settings/:key`, Admin only), never by editing an old one; only a change that has not started yet can be edited or taken back (that row is first kept in the activity log, and migration 0009 is why the database allows that one delete), and an optional setting is turned off with a blank row. Its page and answers only ever show the phone number masked.

### A person's own details (Account page)

Each signed-in person changes only their own row from the Account page: **name**, **avatar** (below), **phone** and **cards**. The person
always comes from the session, never from the request.

- **Avatar** is three nullable `people` columns, added in migration 0043 as plain additions (apply it to D1 before the Worker that reads
  it is deployed): `avatar` is the icon key (`AVATAR_KEYS` in core: the six original badges, then Bobcat, Owl, Fish, Bird, Paw print,
  Heart and Star; none shows the person's initials), `avatar_colour` is one of the eight palette keys (`AVATAR_COLOURS`; none is the
  automatic colour, which is the same one a person always had), and `avatar_picture` is an uploaded picture. The picture is a
  `data:image/jpeg|png|webp;base64,...` address of at most 10 KB decoded, written only by the Account route after core's
  `checkAvatarPicture` (strict base64, no SVG or GIF, the first bytes and the ending must match the kind, 256 pixels or less on
  each side) and checked again whenever it is read, so a row edited by hand shows as no picture. The page shrinks a picked file to a
  96 by 96 JPEG in the browser first, which also drops the camera's details. The avatar is not private: `GET /api/people` carries
  each person's colour and picture (once per page load), and no snapshot ever does. When there is a picture it is what shows; Remove
  picture clears it and the colour and icon show again. The audit line says only "changed avatar".

- `people.phone` (migration 0010) holds the digits the person typed, with an optional leading `+`. It is never sent back:
  every answer carries only its last four digits (`phoneEnd`), shown as "Ends in 4567". It is a different thing from the Settings
  row `admin_phone`, which feeds the Text link. The phone is in the encrypted nightly backup with the rest of `people`.
- Their cards are their own `cards` rows. A new card has no from or to dates; Remove archives it (`archived_at`), never deletes.
  The Worker refuses a last four that is on any non-archived card of anyone, so two rows can never claim one bank line.
  The refusal says only "That card is already on an account".
- A problem report writes two audit lines under the table name `bug_report` (`reserve`, then `logged` with the issue number): fixed words, the role and the source, never the report. The per-person hourly limit counts the `reserve` lines.
- The audit line for each change is fixed words (`changed name`, `added a card` and so on): it never holds the name, number or card.
- A name is trimmed, with any run of spaces inside it made one space, 1 to 40 characters, plain text only (no control,
  invisible or direction-changing characters, no line or paragraph separators), and not another active person's name.
  Capitals, spacing and look-alike forms (full-width letters, for example) don't count when names are compared.
- Adding a card checks and inserts in one statement: the last four is on no other non-archived card, the person has fewer
  than eight cards still in use, and the press's request id made no card before. Two presses at once cannot both get in.

**Known limits.**

- A card's last four digits belong to whoever registered them first. "That card is already on an account" is an honest
  answer, but it tells a signed-in person that those four digits are in use, so someone could try the 10,000 possibilities
  one by one (each try is a signed-in write, and the answer never says whose). A member could also register a last four
  before the person who really has that card does. Both are accepted for a household of a few trusted people
  (see the [threat model](./security/threat-model)). If someone holds a card they shouldn't, the admin removes it on the
  [Cards page](./cards-page) and the person then adds their own.

One Settings row, `simplefin_access`, is not a household fact: its `value` is empty and its `sealed_value` column holds the
SimpleFIN connection, **encrypted** (migration 0004; no new table). It is never listed or returned: the Admin's Settings
page shows only connected or not connected, and a disconnect sets the column back to empty. How it is kept safe is in the
[threat model](./security/threat-model); the key (`SETTINGS_KEY`) is in [Deploying](./deploy).

### The plan and the ledger

| Table                     | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recurring`               | Bills, paychecks and transfers with their schedule (weekly, monthly or yearly) and a start and end day.                                                                                                                                                                                                                                                                                                                                              |
| `envelopes`               | Budget and fund envelopes: weekly or a custom date range, private or not, closed or open. A savings plan is its goal columns (cost, planned amount, target date, notes, private). A fund's own goal is two more nullable columns, `fund_target_cents` and `fund_target_date` (MR-320, migration 0041).                                                                                                                                               |
| `envelope_weekly_amounts` | A weekly envelope's amount from a period's first day. A change is a new row (or, for a week that already has one, a new `cents` on that row; the admin's Change amount, MR-183).                                                                                                                                                                                                                                                                     |
| `envelope_closures`       | A weekly envelope closed for one week (MR-184): the envelope, the week's first day, who closed it and when, and when it was reopened. One row per envelope and week; a reopen fills `reopened_at`, closing the same week again clears it. Never deleted.                                                                                                                                                                                             |
| `envelope_moves`          | Money moved from one envelope to another inside one period.                                                                                                                                                                                                                                                                                                                                                                                          |
| `fund_corrections`        | A fund's dated correction of what it has left (MR-138): the signed difference taken off Left, never an entry. Undo marks the row, nothing is deleted.                                                                                                                                                                                                                                                                                                |
| `plan_deposits`           | The money set aside for a savings plan, one row per set-aside (a day and an amount), so a plan's saved total can always be added up again and an undo removes one row.                                                                                                                                                                                                                                                                               |
| `entries`                 | One amount on one day: Planned, Charged, Pending or Posted, typed in or from the bank, with a note. It also keeps the day the bank posted it, once it did, who ticked Private, a note a person wrote about it (`user_note`, migration 0039: apart from `note`, which the bank and the aliases may rewrite; at most 200 characters, checked by core and the route) and where the household put it among its day's lines (`sort_order`, display only). |
| `entry_parts`             | The envelopes an entry is split across (one row for a plain charge, two or three for a split).                                                                                                                                                                                                                                                                                                                                                       |
| `roll_state`              | Working data for reconcile: the day an entry started rolling forward, and the day its bank item vanished.                                                                                                                                                                                                                                                                                                                                            |
| `bank_links`              | Which entry each pending bank line is, by the bank's own id (no amount or words), and whether a person removed it (MR-499).                                                                                                                                                                                                                                                                                                                          |
| `bank_accounts`           | How every account SimpleFIN returns is doing: names, last 4, last balance and whether it needs a login or is stuck (MR-600). Status only.                                                                                                                                                                                                                                                                                                            |
| `ledger_work`             | The Lynx Ledger's short-lived working rows: the answer a request got (so a retry writes once) and the copy an Undo needs. Wiped after 30 minutes.                                                                                                                                                                                                                                                                                                    |

- `recurring.subkind` (migration 0014) names the Subscription and Other kinds. The `kind` column's CHECK can't take a new value without rebuilding the table, so a subscription is stored as `kind = 'fixed'` and Other as `kind = 'transfer'`, each with `subkind` set (the CHECK allows no other pairing); null = the kind column says it all. `db/map.ts` (`kindColumns`, `kindFromColumns`) is the only place that knows.

### Matching words

| Table             | What it holds                                                                        |
| ----------------- | ------------------------------------------------------------------------------------ |
| `aliases`         | Words that pick out a merchant, with its usual envelope and owner.                   |
| `money_movements` | Words that mean a kind of money movement (the kinds themselves are fixed in code).   |
| `cards`           | A card's last four digits and whose it is, with dates.                               |
| `tags`            | The defined tag list: a name, a label and a note for each, and when it was archived. |

### The household's own lists and records

| Table                 | What it holds                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reminders`           | Free-form reminders: text, a day, when it was ticked off, when Bob pinged Discord, who added it, and when it was removed (archived).                                                                                                                                                                                                                 |
| `receipts`            | A receipt: store, day, total, tax, lines, the charge that paid it, the kept file, whether a person checked it, and when removed.                                                                                                                                                                                                                     |
| `planned_costs`       | Costs the household plans for: a name, an amount, a day or an event, need or want, who added it, and when it was removed (archived).                                                                                                                                                                                                                 |
| `christmas_buyers`    | Who buys gifts: name, optional Ledger tag, order, and when removed. Seeded with the four built in; archived, never deleted.                                                                                                                                                                                                                          |
| `christmas_gifts`     | One gift on a Christmas list: the year, recipient, item, links, budget and real price, buyer (a `christmas_buyers` row, or none yet), store, the day it was bought, wrapped and sent ticks, a note, the fund envelope a Fund gift is paid from, the receipt it was marked bought from, who added it, and when it was removed or archived (archived). |
| `christmas_people`    | A person listed by name on a year's list, with or without gifts.                                                                                                                                                                                                                                                                                     |
| `christmas_cards`     | The Christmas card list: name, delivery (email or shipping), address or email (personal data: never in an audit line or a log), who it is from, a note and the last Christmas it was sent for.                                                                                                                                                       |
| `christmas_plans`     | A year's December plans: the day, an optional time, what and done.                                                                                                                                                                                                                                                                                   |
| `christmas_budgets`   | A year's budget for one buyer (one row per year and buyer, set in place), who set it and when.                                                                                                                                                                                                                                                       |
| `christmas_seasons`   | A Christmas year that was closed: the day, and who. A year with no row is open; a closed year stays closed.                                                                                                                                                                                                                                          |
| `sale_events`         | A one-off sale: name, word, first and last day (both included) and budget in cents.                                                                                                                                                                                                                                                                  |
| `college_kids`        | A kid: name, birth month and year (no day), goal, start year, 529 balance and its day, monthly saving, cost per year and the school year that price is for, and when removed.                                                                                                                                                                        |
| `college_assumptions` | One row: the growth rate, the cost increase and a year’s cost for four-year and community college, each with the school year its price is for.                                                                                                                                                                                                       |
| `accounts`            | Which bank account is checking, savings or the trust, and the bank's last balances.                                                                                                                                                                                                                                                                  |

### The bank and what reconcile did

| Table                    | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reconcile_runs`         | One row per run: when, live or dry run, how it ended, its counts and the balance check.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `reconcile_changes`      | What each live run wrote (migration 0042): one row per entry it added or changed (run, entry, kind), the opaque bank line id of an added one and, for a changed one, the columns it had before; and, once an undo has dealt with it, `reverted`, `edited` or `gone`. Never deleted or replaced; only that last mark can be set, once (MR-370). `entry_id` has no foreign key (a Ledger Remove really deletes a Planned line; a missing entry reads as "gone"), and `bank_line_id` is only NOT NULL (whatever id the bank sends is kept). One small `before_json` per rolled or changed line, about 1 MB a year, never purged.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `reconcile_undos`        | One row per undone run (migration 0042; the run id is the key): who, when, the request id and how many lines were taken back and left alone. Never changed after it is written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `pull_log`               | One row per account per bank pull. Never changed after it is written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `job_health`             | A single row the "is the bank data fresh?" line reads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `audit_log`              | Who changed what and when, with the row before and after, for every write. Never changed after it is written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `bob_asks`               | What Bob's model spent: two rows per typed question (a reserve, then the real cost: the day, who, channel, neurons, calls), never the words. Never changed after it is written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `flag_dismissals`        | Which warning flags the household dismissed or took back (MR-245): one row per press (flag id, dismissed or undone, who, when, an optional last day). The newest row for a flag says which; the household's, so either person hides it for both. Never changed after it is written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `flag_asks`              | A Member's request that the admin update the recurring amount behind a price that went up (MR-282): one row per flag at most (a unique index on the flag's stable id), with who asked and when. Never changed after it is written; it changes nothing else, and the flag id is a hash with no household text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `entry_flag_marks`       | The "look at this later" marks on Ledger lines (MR-248 to MR-250): one row per press (the line's id, marked or taken off, who, when). The newest row for a line says which; the household's, so either person marks for both. Never changed after it is written, and the line id is not a foreign key (a removed line keeps its history).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `occurrence_changes`     | One planned date of a recurring item changed or skipped on its own (MR-251 to MR-253): one row per press (the item, the schedule's own day, skip / override / restore, the new amount, name or day, who, when). The newest row for an (item, day) is in force; Put it back is a `restore` row. The recurring item is never touched. Never changed after it is written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `bob_proposals`          | What Bob suggested that writes (ADR 0030): who it is for, the channel, the payload core made, the words shown, a status and the answer; a row is decided once and kept (never deleted or replaced), an Undo is a row that points at the one it takes back. A suggestion lasts 15 minutes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `debt_plans`             | The household's debt management plan (MR-480 to MR-483, migration 0052): a name (1 to 60 characters), the one existing bill that pays it (`recurring_id`, nullable, one bill to one plan, ever; never a paycheck), a status (active or ended), the day it ended, who made it, and the rollover order (`rollover_order`, migration 0054, MR-488: `smallest_balance` by default or `highest_rate`). At most one plan is active (a unique partial index). Never deleted: ending sets the status and the day, and an ended plan can't be changed. The CHECKs say what core's `debtPlanCheck` says.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `debts`                  | What the household owes (MR-420 to MR-425, migration 0048): a name, a kind, the balance and the day it was entered, the rate in basis points, the monthly payment, an end day or a store deal's deadline, the interest held back so far, the status (active or paid off) and the day it was paid off, and the recurring item that pays it (one item belongs to one debt, ever), and whether it is the family loan (`tracks_family_loan`, money owed to a person only, one active at most; migration 0049), and the debt management plan it is in (`plan_id`, nullable; a credit card or a loan with an end day only, and then with no `recurring_id` of its own; migration 0052), and its tag (`tag`, nullable, MR-484: the tag list's shape, unique; the family loan may have one, migration 0059; a Ledger note carrying it moves the live balance, MR-485; a paid-off debt keeps it; migration 0053). Edited in place with an audit line; never deleted: paying off sets the status, the day and a balance of 0. The CHECKs say what core's `debtCheck` says. |
| `tax_years`              | A tax year the household keeps a checklist for (MR-446, migration 0050): the year (2025 is filed in 2026; one row per year), an optional appointment day in the filing year, the typed result (`result_kind` refund or owed, `result_cents`; both null until the admin types it, MR-454), who started it and when. Edited in place (the appointment and the result), with `updated_at` as its basis for stale detection; set aside with `archived_at` (read-only, brought back by clearing it, MR-455); deleted only by the guarded delete of a set-aside year more than 4 tax years old, which leaves a tombstone audit line (MR-456). A new year's forms are copied from the newest earlier one. The CHECKs say what core's `taxYearCheck` says.                                                                                                                                                                                                                                                                                                               |
| `tax_items`              | One expected tax form of a year (MR-446 to MR-449, migration 0050): its kind (W-2, 1098, 1099-INT, 1099-R, 5498, childcare, NEST 529, Nebraska vehicle tax), a label, whose it is (a person's id or `household`), where it stands (expected, received, entered), a "where it lives" note, the numbers copied off it as JSON (`values_json`, null until saved; an entered form always has them and their kind is the form's kind), whether it was carried from last year, and its place in the list. Edited in place; Remove sets `archived_at` once (a removed form is never brought back); deleted only with its year by that guarded delete. A kind and a year never change. **No column holds a Social Security number, and the numbers never go into an audit line or a log.**                                                                                                                                                                                                                                                                               |
| `retirement_profiles`    | A person's birth **month** (`YYYY-MM`, never a full date, or null) and target retirement age (MR-542, migration 0063). One row a person.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `retirement_accounts`    | A 401(k)/403(b) or IRA account (MR-550): whose, name, kind, own and employer money a month, the last 4 for the bank link and the bank account it was filled from. Set aside with `archived_at`, never deleted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `retirement_balances`    | An account's balance on a day (MR-546): cents and whether it was typed or came from the bank. One row per account and day; the newest day is the one used.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `retirement_estimates`   | A person's Social Security estimates as typed in one year (MR-543): the monthly amounts at 62, 67 and 70. Saving again archives the old row; the newest year's is used.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `retirement_assumptions` | One row (`household`): growth after inflation, the spread, the withdrawal rate and the Social Security low case (MR-541, MR-544, MR-545). Without it the defaults apply.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `retirement_pay`         | A 401(k)/403(b) account's own percent, company percent and salary (MR-593, migration 0069): shown to the admin, never worked from. One row an account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `deposit_feeds`          | How long a savings row's bank account has been watched without a gap (MR-591, migration 0069): first and last day. One row per holder and bank account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `deposit_lines`          | The posted lines of a savings row's bank account as first seen (MR-590, migration 0069): day, signed cents and the bank's words. Never changed or deleted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### What is computed, never stored

- **Locks.** An entry stores whether reconcile confirmed it, and `entries.unlocked` (migration 0018, 0 or 1, only with Posted and not confirmed): the one mark an admin's unlock leaves (MR-140). A Posted, confirmed entry is locked; a day locks from
  its entries and the bank's balance. Both are worked out when asked. Reconcile clears `unlocked` on every update of the entry it matches.
- **The bank's posted day.** An entry's day is where it sits (a weekend's posts spread over the closed days, an older entry typed on another day). `entries.posted_on` keeps the day the bank itself posted it, set by reconcile when it adds or posts an entry, and
  `GET /api/entries` sends it as `postedOn` (null until then, and for entries written before it was kept). It is a fact for words only: it changes no balance, lock or placement.
- **Balances.** The only balances kept are the ones the bank last reported (on `accounts`). Every other balance is
  worked out from the entries.
- **The forecast.** The day-by-day balances and each envelope's reserve are built each time they are asked for.

## Nothing is deleted

Rows are archived (they get an `archived_at` time), never removed.

- Database triggers refuse a `DELETE` on every history table (three exceptions: the Lynx Ledger's Remove really deletes a Planned, Charged or Pending entry the bank has not confirmed, a setting change that hasn't started can be taken back, and a set-aside tax year more than 4 tax years old can be deleted with its forms), and `audit_log`, `pull_log`, `bob_asks`, `flag_dismissals`, `flag_asks`, `entry_flag_marks` and `occurrence_changes` refuse `UPDATE` too.
- A second set of triggers refuses an `INSERT` that would replace a row, because SQLite's replace deletes the old row
  without a trace. A row's id (and a setting's key and day) never changes.
- Only `settings` and `job_health` may be replaced on purpose. `entry_parts`, `roll_state`, `bank_links`, `bank_accounts` and `ledger_work` are working data and can
  be deleted. The Worker's own code never uses replace or upsert, and a test checks its source for them.
- Triggers stop a stray query. They do not stop someone who has the right to change the database's structure.

Undo, Skip this one, Ended, Drop this? and Undo the last reconcile (the lines it added) all work by archiving. See [the Bank page](./reconcile-page).

## Rule tables are written by people only

`aliases`, `recurring`, `cards` and `tags` hold the household's rules. Only a person, through the Worker's API (`apps/worker/src/api/`), writes them.
Anything automatic (the hourly jobs, the bank pull, Bob, the Discord bot) may only propose a change. A test (`apps/worker/test/db/rule-table-writes.test.ts`)
fails when other code writes one of these tables, reaches an API function that does, or writes an audit line for one with `actor_kind` `system` or `reconcile` (the two automatic actors; `person` is the only other); a writer that is allowed on purpose is named there with its reason (today: the hourly mortgage set-aside change-over, which ends old set-aside items because ending one is not a new rule).

The test reads source text, so it is a guard rail and not a proof. It scans the Worker's source, the Worker's scripts and the repo's `scripts/`. It does not scan `packages/core` (pure rules, no database), `apps/web` (the browser, which reaches data only through the API) or `apps/worker/migrations` (the schema history, applied by a person and reviewed as a diff of its own). Its blind spots (a table reached through a variable, SQL built from pieces, a variable named `tags` or `cards` that looks like a table) are listed at the bottom of `rule-table-scan.ts`.

## Roles

The app has two roles, set on the person's row in `people`. A person with no role has no login.

| Role   | Who in the Addams household |
| ------ | --------------------------- |
| Admin  | Gomez                       |
| Member | Morticia                    |
| none   | Wednesday and Pugsley       |

### What each role may do

| Area                                                                                                | Admin | Member |
| --------------------------------------------------------------------------------------------------- | ----- | ------ |
| Read the entries, envelopes, forecast, mortgage pot, people and a role summary                      | Yes   | Yes    |
| Open Partner's page and the dashboard (each is built for the person asking)                         | Yes   | Yes    |
| Add it, Add a charge, Move money                                                                    | Yes   | Yes    |
| Save a note on a payment that needs one (the Member's job)                                          | No    | Yes    |
| Undo an entry they added                                                                            | Yes   | Yes    |
| Undo an entry somebody else added                                                                   | Yes   | No     |
| Read Settings and the recurring items, aliases, cards, tags, money movements                        | Yes   | No     |
| Read the tags to pick from (the ones not archived, and the sale events on now or coming)            | Yes   | Yes    |
| Read the sale events and what is left of each budget                                                | Yes   | Yes    |
| Add or change a sale event                                                                          | Yes   | No     |
| Read the SimpleFIN status and weekly envelope amounts                                               | Yes   | No     |
| Paste a SimpleFIN setup token, or disconnect SimpleFIN                                              | Yes   | No     |
| Add, change, close or reopen a custom or fund envelope, or set a fund's goal                        | Yes   | Yes    |
| Move a fund's money (put it back, give it back, correct what's left)                                | Yes   | No     |
| Close a weekly envelope for the week, or change its amount                                          | Yes   | No     |
| Use a shared savings plan (read, add, change, close, set money aside)                               | Yes   | Yes    |
| Read or change a private plan (its maker only; nobody else, the Admin included, sees even its name) | Own   | Own    |
| Save or remove an alias (a removal archives it)                                                     | Yes   | No     |
| Add, change, end or remove a recurring item (a removal archives it)                                 | Yes   | No     |
| Open the Bank page and press its buttons                                                            | Yes   | No     |
| See the trust account's balance                                                                     | Yes   | No     |
| See the reconcile mode, last good pull and errors                                                   | Yes   | No     |
| Planned costs: read and add; change or remove (a Member only their own)                             | Yes   | Yes    |
| Reminders, receipts and Christmas gifts and budgets (read and change)                               | Yes   | Yes    |
| Read debts, retirement, college and taxes (a Member sees no tax form's numbers)                     | Yes   | Yes    |
| Change debts, retirement, college or taxes; close a Christmas year or change the list of buyers     | Yes   | No     |

A Member is refused with a 403 in plain words ("Only an Admin can ..."), before the request's inputs are even read, so a
refusal teaches them nothing about the route.

### What a Member never sees

The Worker removes these before an answer leaves it, so the page never has them to hide:

- **The trust account.** A Member sees only the mortgage pot built from it.
- **Reconcile detail.** A Member's "is the data fresh?" answer is the small version: whether there is trouble and the last
  good live run. No mode, login state, bank day or error text. The Bank link is there but disabled.
- **Settings warnings.** Problems with a setting (a phone number that isn't one, a clashing tag spelling) go to the Admin only.
- **Other people's private envelopes.** Only the person who made a private envelope sees its name, tag and id. Everyone
  else sees the name "Private", an opaque id, and `#private` where a note had its tag. The numbers stay,
  so the totals still add up. Archiving never un-hides one. **There is no exception for the Admin:** the Envelopes page, its
  charges, the Ledger, the dashboard, notes and Discord all read a Member's private envelope as "Private" to the Admin too (the
  Envelopes page gives it as an opaque row with no button, and the Worker answers an Admin's write on it with `gone`; MR-132).
- **How someone else's entry has changed, in Recently added and Undo.** The facts behind those two (edited since it was
  added, confirmed by reconcile) go to the Admin and the person who added it. For anyone else the entry reads as untouched
  and Undo says it isn't theirs. This is only those two. The entries list (`/api/entries`) still returns every entry's
  confirmed flag, previous amount, adder and change time to a Member.

### The table that keeps it honest

`apps/worker/src/api/access.ts` lists every route as **public**, **any signed-in person** or **Admin**, and is the full
list of who may do what. A test fails when a route is missing from the list, when a listed route doesn't exist, or when a
Member can reach an Admin row.

## Sign-in

Every route needs a login except `/api/health` and `POST /api/discord/interactions` (signature and server guarded; ADR 0026): a `Cf-Access-Jwt-Assertion` header holding a token of three parts. Either
way the Worker reads the token's `sub` (who it is), finds the person whose sign-in name matches, and uses **that
person's role from the database** as the role of the request. A token naming nobody is 403, and so is a person who is
archived or has no role. A role is never read from the token.

What differs is whether the token is checked:

| Mode           | When                                                                | What the Worker does with the token                                                                                |
| -------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Verified**   | Every deployed environment (the variable `AUTH_MODE` is not `stub`) | Checks the signature, issuer, audience and expiry against the keys Cloudflare Access publishes for the team.       |
| **Local stub** | Only when `AUTH_MODE` is exactly `stub`: the local config and tests | Reads the `sub` **without checking the signature**, so a local run and the tests can sign in as Gomez or Morticia. |

In the verified mode a token that is unsigned, signed with the wrong key, meant for another team or application, expired,
or using a swapped algorithm is the same 401. The Worker needs two settings, `TEAM_DOMAIN` and `POLICY_AUD`, which the
generated demo and production configs carry; if either is missing or odd, every route except `/api/health` and `POST /api/discord/interactions` is 401 (it fails
closed), and the unsigned stub tokens are refused. Who may sign in at all (the Access policy and MFA) is set in
Cloudflare, not in this repo. The exact checks are in the [Worker notes](./dev/worker-api).

`AUTH_MODE=stub` is set only in the local `wrangler.jsonc` and the test setup. The config generator never writes it, and a
test proves a Worker with only the generated settings has the stub and the `X-Now` override off. The token is never
logged. Because the roles come from the database, the role checks and the masking are the same in both modes (see
[ADR 0018](./adr/0018-roles-stub-sign-in-and-the-clock)).

## The clock and the `now` override

Every route gets the same "now" from one place (`api/clock.ts`), and no other file asks the computer for the time. That is
what lets a test or a demo pin the day.

- **Today** is the calendar day in the household's time zone (the `time_zone` setting), not in UTC.
- **The override** is the `X-Now` request header, a full moment with a zone, like `2026-12-03T15:00:00Z`.
- **Only when allowed.** The override works only while the variable `NOW_OVERRIDE` is exactly `allowed`. Otherwise the
  request is refused with 400 `now_override_not_allowed`. The header is never quietly ignored and never used. The check
  comes before sign-in, so everyone gets the same answer.
- **A bad value** (not a full moment, or a day outside 2000 to 2100) is a 400 `invalid_now`, everywhere.
- **Every signed-in answer** carries an `X-Server-Now` header with the moment the request used, so the app keeps time from
  the server and never from the device. `/api/health` ignores `X-Now`.

Like `AUTH_MODE`, `NOW_OVERRIDE=allowed` lives only in the local config. The app's own `?now=` and
`?login=gomez` / `?login=morticia` address options exist only in a build made for local work, `npm run app:build:local`;
a production API build ignores them, and a test looks for them in its output. The demo build (mock data) has its own
`?now=` and `?as=` switches, which only the mock reads.

## Try it locally

The local database is a SQLite file made by Wrangler. Nothing here touches Cloudflare. Run these from the repo root:

| Command                                             | What it does                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `npm run db:reset:local -w @home-budget/worker`     | Wipes the local database, applies the migrations and loads the Addams household.                        |
| `npm run db:seed:demo:local -w @home-budget/worker` | Adds the Reconcile demo rows (below). Run it after a reset.                                             |
| `npm run app:build:local`                           | Builds the app for the local Worker (API data, stub login).                                             |
| `npm run app:build:public-demo`                     | Builds the files-only public demo (mock data that follows today's date; ADR 0021).                      |
| `npm run dev:worker`                                | Starts the Worker and the built app at `http://localhost:8787`.                                         |
| `npm run dev:token -- gomez`                        | Prints a stub token for the Admin (`morticia` for the Member). Add `--curl /api/me` for a ready `curl`. |

Then open `http://localhost:8787/dashboard?login=gomez`, or `/spend?login=morticia` for Partner's page. Add
`&now=2026-12-03T15:00:00Z` to pin the clock to the seed's Thursday.

### The seed and the demo rows

- **The seed** is every table's rows from `packages/mocks`, written as SQL. The Worker has no route that seeds anything. It
  starts the reconcile mode at `dry-run`, and gives Gomez and Morticia their stub sign-in names. Running it twice fails
  on the first duplicate: use `db:reset:local` to start over.
- **The demo rows** are opt-in and local only. The seed has a live reconcile run and one amount that differs, but nothing
  waiting on the Admin, so the Bank page's lists would all be empty. `db:seed:demo:local` adds a few made-up entries:
  three that **Didn't post** (one is Thing's manicure, so Ended has a schedule to end), one **Drop this?** and one **Not at
  bank**. None has an envelope or an adder, so they stay out of Partner's envelopes and Recently added.
- **Safe to run twice.** Each row is inserted only if it isn't there yet (the no-replace triggers would refuse a plain
  insert over a row).
- **Never part of the tests' seed.** `npm run smoke:local` applies them, then drives the app in a real browser.

## Not built yet

- Two Admin-only routes still answer "not implemented" (a 501 after the Admin check, nothing written): unlocking a day
  (`POST /api/days/:date/unlock`) and SimpleFIN's "test the connection" (`POST /api/simplefin/test`). Unlocking one entry
  is built.
- Two presses at once can both pass core's check before either writes (for example an envelope's last dollar). The
  write is one atomic batch, but the check and the write are two steps.
