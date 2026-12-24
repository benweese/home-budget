# The Settings editor

The admin's way to change the household's settings: the cushion, the escrow target, the reconcile mode, the hours the jobs run,
the admin's phone number and the rest. Until now they could only be changed with `wrangler d1 execute`. It is **admin only**
and is the **Settings** page (`/settings`); the SimpleFIN connection is in its Bank section. Anyone else who opens the page sees
"This page is for the admin" and none of the data.

It reads one thing, the Settings snapshot (`GET /api/settings/snapshot`), and core's view models word it
([MR-121](./money-rules)). The page decides nothing: the words, the checks and the confirm question all come from core.

## In plain words

A setting is not one cell you overwrite. Each change is a **new row that starts on a day**, and the value in force on any day is
the latest row on or before it. So the cushion can be $500 now and $600 from Dec 20, and a report for last month still uses
what was true last month.

**Saving never edits an old row.** It adds one, from today or a later day (at most a year ahead). A day that has already gone by
is refused, because the forecast and the old reports were worked out with the old value.

The one exception is a change that **has not started yet**. A row that waits for a day after today can be **edited** (its value)
or **removed** (taken back), so a mistaken scheduled change can be corrected. A row in force, starting today or in the past is
history and is never touched.

## What is on it

1. **Sections that open.** The page is a short **list of sections**, each a native button with its name and a one-line sum-up
   ("Cushion: $500.00, Escrow: $1,500.00 and 4 more"; Bank leads with "Bank connection: Connected"). In this order: **Money**
   (cushion, escrow, owed to family, the backup fund target (MR-400), the Add it limit, the sales tax place), **Bank** (the SimpleFIN connection, a line that points to
   the reconcile mode, the bank pull hours), **Jobs** (health-check hour, backup hour, roll cap), **People** (the admin's phone
   number, the admin's and the member's Discord user id, the virtual card owner), **Words the app looks for** (the mortgage, paycheck and tag words, then the bank's own wording
   under a warning that changing it changes how every bank line is read), **Household** (the time zone, the hours worked in a week, and any setting that has no
   section of its own yet) and **Risky changes** last. A section that holds a required setting with no value says "Needs a value";
   Bank says "Needs a look" while the encryption key or the saved connection has a problem that stays until it is fixed.
2. **One section at a time.** On a phone a press opens the section as a page of its own (its name takes focus) with **Back to
   Settings** at the top; Back returns to the list with focus on that section's button, and closes any form or Remove question open in
   the section (a Disconnect question stays until it is answered; it says why while a save is on its way). From 56rem the list is a column on the left and the open section sits
   beside it (the first is open, the one open is marked and `aria-current`); there is no Back, and choosing another section closes
   a form open in the first. Nothing is saved between visits: it starts on the list.
3. **Find a setting.** One labelled field above the list of sections (a phone's section page has none: Back returns to it). It looks
   at the name, what the setting does, its value now and what the app does while it has none, and says "Showing n of 26". Sections
   with nothing to show leave the list and a section's sum-up names only what matched. It never hides a required setting with no
   value or the row a form is open on. Nothing matching shows "No setting matches that" with a Clear button (focus goes back to the
   field).
4. **Each setting** is a compact row: its name, then the value now and since when, and one **`Change <name>`** button beside them
   (under them when there is no room). Under it: a "Starts Sun, Dec 20, 2026: $600.00" badge for each change that waits, with its
   Edit and Remove; and one native fold, **What it does, and history (n)**, holding what the setting does in plain words and its
   history. An optional key with no value also says what the app does meanwhile. A key that has no row yet says "Not set".
5. **The form** opens in place, under its row, on every screen width (no side panel). Only one is open at a time. The value field fits
   the key: dollars for money, a native list for the reconcile mode (live, dry run, off) and for a person, a number for hours, a text
   field for words and the phone number. **Starts on** is a native date field that starts today. Each mistake is written on its own
   field; with two at once "There is a problem" sits at the top of the form with a link to each field and focus on it, with one focus
   goes to the field. When the form is good, "If you save" says what will happen, in words, before anything is sent.
6. **Required settings with no value.** A banner above the list names them, with a link to each row that opens its section and puts focus on
   the row's Change button. A required key with no value in force yet must start today.
7. **Risky changes** (the last section) holds what changes what the app does with the bank, or switches something off. Going live and Disconnect ask first (a two-step question); turning a setting off asks for the day it stops:
   **Live bank writes** (the reconcile mode, with the question before going live), **Turn off a setting** (a line and a **Turn off `<name>`**
   button for each optional key that has a value, which opens a form with only the day it stops) and **Disconnect the bank**
   (the SimpleFIN connection's two-step question; its answer, "Disconnected", is said in Bank's status box, so Bank opens with
   focus there, while a Disconnect that is on its way or didn't go is said beside the button). A required key never has Turn off. A key that is off says "Turned off" and what the
   app does instead (for example "Add it has no spending limit.").
8. **Edit and Remove.** Each change under "Starting later" has **Edit** and **Remove**, named for the change they act on
   ("Edit cushion change on Sun, Dec 20, 2026"). Edit opens the form with the row's value; its day is written out and can't change
   (to move a change, remove it and make a new one). Remove asks first: "Remove the change to the new value on that day? The
   setting stays as it is now." with **Yes, remove it** and **No, keep it** (focus starts on No).

## The rules

- **Money** is typed as dollars and stored as whole cents; at most $10,000,000.00. The Add it limit must be above zero.
- **Hours** are 0 to 23 in the household's time zone. The pull hours are one to four different hours. The same check the
  hourly dispatcher uses (core's `jobScheduleProblems`) runs on them, so the page never accepts a schedule the dispatcher
  would refuse. The page does not enforce the order of the pulls, the backup and the health check; the help text says it.
- **The roll cap** is a whole number of business days, 0 to 30.
- **Hours worked in a week** (`hours_per_week`, optional, in Household) is a whole number of hours, 1 to 80. [Year in review](./year-review) uses it for the true hourly cost, and nothing else does. It is dated like every setting, so a change from a later day waits for that day. **Turn off** (or never setting it) makes the insight say plainly that an admin has to set it, and where. The Admin edits it; both people see the review.
- **Christmas** (its own section, all optional): the name the [Christmas page](./christmas) uses for the Fund buyer, and one Ledger tag for each buyer. The tags are typed without the `#`; a tag that is also an envelope's or a fund's is allowed with a warning ([MR-530 to MR-532](./money-rules#christmas)). The Admin edits them.
- **A blank is refused in a save.** A key is never left with no value by accident. To have none, an optional key uses **Turn
  off**.
- **Turn off** adds a new row from today or a later day whose value is blank. Every reader of an optional key reads a blank as
  "none": the Add it limit means no limit, the phone has no Text link, the tag spellings are none, an hour is its default, and the
  family-loan lender name goes back to "family". It is refused for a required key, for a key with no value from that day,
  and for a key already off from that day.
- **Edit and remove** are only for a row strictly after today, and only while the key is as the page showed it (an edit counts as a
  change). An edit keeps the row's day and is checked like a save, including the question before going live; the same value is
  refused. A remove archives the row: it is written in full to the activity log first, then removed, so the key carries on as it
  was and the day is free again. A row that is gone or has started is answered "That change has gone or has started" and the page
  is read again.
- **Refused:** an unknown key, an invalid value, a stale save, a day in the past, a day more than a year ahead, a day that
  already has a row for this key, and a value that is already in force from that day.
- **A stale save** (someone saved this key after the form opened) is refused and the rows are read again.
- **The time zone** must be a name the app knows. Changing it moves every day boundary, so "If you save" warns first.

## Going live

The reconcile mode is changed under Risky changes. Changing it to **live** (from anything else, on that day) asks first: "Turn on live bank writes?" Live adds
lines from the bank, marks matches Posted and locked, and moves unposted entries on; dry run only reports; what live already
changed stays changed. **Yes, turn on live** saves; **No, go back** returns to the form with focus on the field. The server
asks too: it refuses the save until the answer is yes, whatever the page did.

## The admin's phone number

It is sensitive. The page and every answer carry only "A number ending in 99". The form starts empty and says the saved number
isn't shown. The number is checked for shape (7 to 15 digits, an optional +) and stored as digits. It is never in the audit
line (which says only that it changed), never logged and never sent to the page.

The older `GET /api/settings` list (Admin only) is masked the same way ("A number ending in 99"; a turned-off blank row stays
blank) and keeps its shape. The editor never reads it.

## What is never offered

The sealed SimpleFIN row (`simplefin_access`) never appears and can't be changed here, even by a request that names it. Keys the
old Sheet had but the app doesn't read aren't in the list.

## What a press says

A status box sits above the list before it has words, so what a press says is announced: "Cushion saved" with what will happen,
"Nothing was saved" with the reason on the field, "Someone changed this setting", "That isn't a setting you can change", or
"Nothing changed" when the server couldn't be reached. After a save focus moves to the status box; a refused form puts it on the
first field to fix. A retry of the same press writes once, because it reuses the press's request id. If the rows can't be read
again after a write, they stay with "The settings may be out of date" and Try again.

## What the server does with a write

Every write (save, turn off, edit, remove) is **admin only**: a Member is refused (403) before the request is read. The Worker reads the key's rows fresh and runs
core's check again on them, so the words are the page's words. One audit line (table `settings`, record `<key>@<day>`) is
written first, and the row is inserted only while that line exists, in one guarded statement: if the key got another row since
the check, nothing is written and the answer is a stale save. A repeat of the same request id gets the first answer and writes
nothing more; the same id for another change, or from another person, is a 409. A save and a turn off only insert (the Worker never
replaces a settings row). An edit is one guarded UPDATE of the value, and a remove one guarded DELETE, each under the same kind of
audit line (`update`, `archive`) and each only while the key's rows are exactly what the check saw and the row starts after today.
The stamp the page carries is `<rows>@<newest day>#<fingerprint of every day and value>`, so an edit also makes an old stamp stale.

**Why a delete is allowed here.** Rows are never deleted anywhere else. Migration 0009 changes the one guard on `settings`: the
database refuses a DELETE unless the newest line in the activity log is an `archive` line for that very row (`<key>@<day>`), and
the sealed SimpleFIN row can never go. The Worker writes that line (holding the whole row, except the phone number, which is
only recorded as set) and the DELETE in one batch.

| Call                                  | What it does                                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/settings/snapshot`          | The page's data (every catalog key's rows, the people a key may name, today). The sealed row and phone digits are left out. |
| `PUT /api/settings/:key`              | Add a row for a key. Answers `saved`, `refused`, `stale`, `confirm` or `unknown`.                                           |
| `POST /api/settings/:key/off`         | Turn an optional key off from a day (a blank row). Answers like a save.                                                     |
| `PUT /api/settings/:key/:day`         | Edit the value of the row waiting on that day. Answers like a save, or `gone`.                                              |
| `POST /api/settings/:key/:day/remove` | Take back the row waiting on that day. Answers `removed`, `stale`, `gone` or `unknown`.                                     |

## Known limits

- A change's day can't be edited: remove it and make a new one.
- A change that has started can't be undone here: change the setting from today instead.
- The mortgage words, paycheck words and bank words are edited as lists of words, with the same checks the app reads them with.

## In the demo

The public demo keeps the rows in the tab only: what you save is in memory, and a reload starts again. The demo's switches are
`?settings=list|bare|scheduled|off` (`off` starts with the Add it limit turned off). The phone number in the demo is made up.
