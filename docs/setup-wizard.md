# The Household setup wizard

A guided first run for a new household: who is in it, the bank, paydays, envelopes and the few settings the app needs. It is
**admin only** (`/setup`) and fits a phone. It is a row on the Account page (the Manage list), and a **Finish setting up** note on
Can I spend this? and the dashboard shows to the admin while a payday or every weekly amount is missing (its **Not now** button puts it away on that device until something different is missing). Anyone else who opens it sees
"This page is for the admin" and none of the data.

The wizard is a front end only. It writes through the pages' own routes, so every rule those pages check still applies, and it
adds no new table, route or rule. It never changes a rule table (aliases, cards, tags, money movements, recurring) by itself: a
paycheck is added to Recurring only when the admin presses **Add this paycheck**.

## In plain words

The steps run one at a time ("Step 2 of 6"). Each step can be skipped and visited again, in any order, and the list under the
heading shows which steps are done. Nothing about your progress is stored: every time the page opens it looks at the household and
works out what is done, so a step you did on the Settings page counts too.

1. **Who is in the household.** The people who can sign in (read only: a person is added by whoever runs the server). An optional
   phone number for the admin, kept the way the Settings page keeps it: the page says "A number ending in 42" and never shows the
   number back.
2. **Bank connection.** The Settings page's own SimpleFIN panel: paste the setup token. Optional; a household can type every entry.
3. **Paydays.** Add a paycheck: who, how often (every week, every 2 weeks, monthly), next payday (today or later), amount, and
   whether it is the paycheck the mortgage window starts from. It is saved through the Recurring route as "&lt;name&gt; paycheck",
   moving to the business day before when the bank is closed.
4. **Envelopes.** Set what Groceries, Shopping and Eating out hold each week (the Envelopes page's weekly amount), and make an
   envelope for one purpose, from a few starter ideas (Holiday gifts, Summer trip, Car repairs, Birthday party) or your own name.
5. **Settings.** Household time zone, cushion and escrow (the ones the app needs), and a few optional ones. Each is saved from
   today, like on the Settings page. An empty or unchanged field is skipped.
6. **All set.** A summary and what is still to do. It has no links of its own: use the menu to open Can I spend this? or The Lynx Ledger.

**Skip for now** moves on without saving. **Save and next** saves what is on the step, then moves on. A mistake keeps you on the step,
puts focus on the first field to fix (with an error summary from two mistakes), and keeps what you typed.

## Where each part comes from

| Step      | Reads                          | Writes (the same call the page uses)          |
| --------- | ------------------------------ | --------------------------------------------- |
| People    | the Settings snapshot's people | the `admin_phone` setting (Settings route)    |
| Bank      | the SimpleFIN status read      | the SimpleFIN connect write                   |
| Paydays   | the Recurring snapshot         | a new Recurring row (the Recurring route)     |
| Envelopes | the Envelopes editor snapshot  | weekly amount and new envelope (their routes) |
| Settings  | the Settings snapshot          | one setting at a time (Settings route)        |

The checks are core's, not the page's: `setup-wizard.ts` reuses `recurringFormCheck`, the weekly amount and envelope checks, and
`settingValueCheck`. The progress ("3 of 5 steps are done.") is `setupProgress`, a pure function of four snapshots.

## When is it "done"

| Step      | Done when                                                               | Needs attention when              |
| --------- | ----------------------------------------------------------------------- | --------------------------------- |
| People    | someone can sign in                                                     |                                   |
| Bank      | SimpleFIN is connected                                                  | its key or saved connection fails |
| Paydays   | a paycheck is running or still to start                                 |                                   |
| Envelopes | every weekly envelope has an amount (or an envelope of your own exists) |                                   |
| Settings  | time zone, cushion and escrow have a value in force                     |                                   |

**"5 of 5 steps are done" is not "the app is fully configured".** The wizard asks for three settings, but the app needs about a dozen
more (the bank's wording lists, the reconcile mode and others) that a brand new database does not have. The last step says
**Everything is set up** only when all five steps are done **and** no required setting is missing. If the steps are done but some
settings still have no value, it says so ("All five steps are done, but the app is not fully set up yet") and names them; set them
on the Settings page.

The **Finish setting up** note counts only paydays and weekly amounts. It reads those two lists and Settings (a failure of one never
hides the others, and the bank is never read for it). One weekly amount is enough for the note, so a household that
leaves one weekly envelope blank on purpose is not nagged; the Envelopes step still wants every one. The bank is optional, so it
never nags.

**Don't ask about envelopes**, on the note and on the Envelopes step, is saved for the whole household as the **Envelope setup
reminder** setting, so it holds on every device and after every update. Set it back to asking on the Settings page (from the next day: a setting takes one value a day). While it is set,
the Envelopes step counts as done. If Settings can't be read, the note does not mention envelopes. **Not now**, on a note that is only
about paydays, is remembered on that device against what was missing: the note comes back when something different is missing.

## Things it does not do

- It does not add or remove people, change a role or a name. Ask whoever runs the server; names and pictures are on the Account page.
- It does not set a "bank lines start from" date or switch Bob on or off: the app has no such setting.
- It does not make the three weekly envelopes: they are built in, and only get an amount.
- A setting changed today can't be changed again the same day (the Settings page's own rule); the wizard shows that message as is.
- It never edits an earlier row: settings and paychecks are written from today.

## Trying it without a server

On the demo (the mock data), `?setup=empty|partial|done` starts a household in that state: **empty** has no paycheck, no weekly
amounts, no setting with a value and no bank (as a new database); **partial** has the bank connected and paychecks but no weekly amounts or settings;
**done** is the ordinary demo household. `?settings=unset|fresh` and `?envelopes=unset` set just those two (`unset` leaves the wizard's three settings without a value, `fresh` leaves every setting without one).
Open `/setup?setup=empty&as=admin`. The component gallery (`/gallery?part=setup`) shows every step and state.

## Accessibility

One step at a time, with the step's heading taking focus when the step changes; the heading carries "Step 3 of 6. 2 of 5 steps are done." as its description, so it is read with it. Every field has a visible label and its hint is
tied to it. Results are said in a status box (`role="status"`), and a mistake in an error summary. Every button is at least 44px
tall, nothing moves, and it reads at 320px wide and at 200 to 300 percent zoom. The automated check (axe, through
`npm run app:a11y`) finds no violations on the gallery states; that is not a claim the page is accessible.
