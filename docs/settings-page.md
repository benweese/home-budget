# The Settings editor

The admin's way to change the household's settings: the cushion, the escrow target, the reconcile mode, the hours the jobs run,
the admin's phone number and the rest. Until now they could only be changed with `wrangler d1 execute`. It is **admin only**
and lives inside the **Settings** page (`/settings`), above the SimpleFIN connection. Anyone else who opens the page sees
"This page is for the admin" and none of the data.

It reads one thing, the Settings snapshot (`GET /api/settings/snapshot`), and core's view models word it
([MR-119](./money-rules)). The page decides nothing: the words, the checks and the confirm question all come from core.

## In plain words

A setting is not one cell you overwrite. Each change is a **new row that starts on a day**, and the value in force on any day is
the latest row on or before it. So the cushion can be $500 now and $600 from Dec 20, and a report for last month still uses
what was true last month.

**Saving never edits an old row.** It adds one, from today or a later day (at most a year ahead). A day that has already gone by
is refused, because the forecast and the old reports were worked out with the old value.

## What is on it

1. **The ones you change most.** The cushion, the escrow target, the reconcile mode, the bank pull hours, the job-health hour,
   the backup hour and the admin's phone number, each as a card. Under them, **Everything else** in native folds (money, the
   bank and the hourly jobs, people, words the app looks for, how the bank words its lines, household).
2. **Each card** shows the value **Now** and since when, any value **Starting later** with its day, what the setting does in
   plain words, and **History (n)**. A key that has no row yet says "Not set" and what the app does meanwhile.
3. **The form.** **Change** opens it for that one key. The value field fits the key: dollars for money, a native list for the
   reconcile mode (live, dry run, off) and for a person, a number for hours, a text field for words and the phone number. **Starts
   on** is a native date field that starts today. Each mistake is written on its own field and focus goes to the first one.
   When the form is good, "If you save" says what will happen, in words, before anything is sent.
4. **Required settings with no value.** A banner names them. A required key with no value in force yet must start today.

## The rules

- **Money** is typed as dollars and stored as whole cents; at most $10,000,000.00. The Add it limit must be above zero.
- **Hours** are 0 to 23 in the household's time zone. The pull hours are one to four different hours. The same check the
  hourly dispatcher uses (core's `jobScheduleProblems`) runs on them, so the page never accepts a schedule the dispatcher
  would refuse. The page does not enforce the order of the pulls, the backup and the health check; the help text says it.
- **The roll cap** is a whole number of business days, 0 to 30.
- **A blank is always refused.** A key is never left with no value, so an optional key can't be switched off here.
- **Refused:** an unknown key, an invalid value, a stale save, a day in the past, a day more than a year ahead, a day that
  already has a row for this key, and a value that is already in force from that day.
- **A stale save** (someone saved this key after the form opened) is refused and the rows are read again.
- **The time zone** must be a name the app knows. Changing it moves every day boundary, so "If you save" warns first.

## Going live

Changing the reconcile mode to **live** (from anything else, on that day) asks first: "Turn on live bank writes?" Live adds
lines from the bank, marks matches Posted and locked, and moves unposted entries on; dry run only reports; what live already
changed stays changed. **Yes, turn on live** saves; **No, go back** returns to the form with focus on the field. The server
asks too: it refuses the save until the answer is yes, whatever the page did.

## The admin's phone number

It is sensitive. The page and every answer carry only "A number ending in 99". The form starts empty and says the saved number
isn't shown. The number is checked for shape (7 to 15 digits, an optional +) and stored as digits. It is never in the audit
line (which says only that it changed), never logged and never sent to the page.

Note: the older `GET /api/settings` list (Admin only) still returns the raw rows, phone included. The editor never reads it.

## What is never offered

The sealed SimpleFIN row (`simplefin_access`) never appears and can't be changed here, even by a request that names it. Keys the
old Sheet had but the app doesn't read aren't in the list.

## What a press says

A status box sits above the list before it has words, so what a press says is announced: "Cushion saved" with what will happen,
"Nothing was saved" with the reason on the field, "Someone changed this setting", "That isn't a setting you can change", or
"Nothing changed" when the server couldn't be reached. After a save focus moves to the status box; a refused form puts it on the
first field to fix. A retry of the same press writes once, because it reuses the press's request id. If the rows can't be read
again after a write, they stay with "The settings may be out of date" and Try again.

## What the server does with a save

A save is **admin only**: a Member is refused (403) before the request is read. The Worker reads the key's rows fresh and runs
core's check again on them, so the words are the page's words. One audit line (table `settings`, record `<key>@<day>`) is
written first, and the row is inserted only while that line exists, in one guarded statement: if the key got another row since
the check, nothing is written and the answer is a stale save. A repeat of the same request id gets the first answer and writes
nothing more; the same id for another change, or from another person, is a 409. The Worker only ever inserts here (it never
replaces a settings row for this).

| Call                         | What it does                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/settings/snapshot` | The page's data (every catalog key's rows, the people a key may name, today). The sealed row and phone digits are left out. |
| `PUT /api/settings/:key`     | Add a row for a key. Answers `saved`, `refused`, `stale`, `confirm` or `unknown`.                                           |

## Known limits

- No editing or removing a row that waits for a later day: a mistaken scheduled row is corrected by saving another day.
- An optional key (such as the Add it limit) can't be switched off here; a blank is refused.
- The mortgage words, paycheck words and bank words are edited as lists of words, with the same checks the app reads them with.

## In the demo

The public demo keeps the rows in the tab only: what you save is in memory, and a reload starts again. The demo's switches are
`?settings=list|bare|scheduled`. The phone number in the demo is made up.
