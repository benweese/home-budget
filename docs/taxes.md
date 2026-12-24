# Taxes

A place to keep each year's tax forms in one list, tick them off as they arrive, say where each one lives, and keep the few numbers
a photo can't carry, for H&R Block ([MR-444 to MR-456](./money-rules)). **Budget Bob never works out a tax**, keeps no
Social Security number and stores no PDF: it mirrors what the forms say so the typing is quick and nothing is missed. The pure
rules and the page's words are in `packages/core/src/tax/`; the saved list and its API are in the Worker (below); the page is in the web app (`apps/web/src/pages/taxes/`).

## In plain words

- **A tax year** (2025 is filed in 2026) has a list of the forms the household expects: W-2, 1098, 1099-INT, 1099-R, 5498, a
  childcare statement, NEST 529 contributions and the Nebraska motor vehicle tax. Each has a name (usually the employer, bank
  or lender), whose it is (a person or the household) and a note on **where it lives** ("Filen, Taxes 2025 folder").
- **Each form is expected, received or entered**, one step at a time. A form can be marked entered only once its numbers are
  saved.
- **A new year starts from the last one**: every form carries forward as expected, with its note and no numbers. A form added
  that wasn't on last year's list says **new this year**.
- **Reminders** are worked out from today, never stored: a kickoff on Jan 2, a check for missing forms on Feb 15, and one a
  week before the appointment. They name the forms by label, never a number.
- **The year's result** (refund or owed, in dollars) is typed by the admin once the return is done, and shown in the page header to
  both people ([MR-454](./money-rules)). Owed is money out, so it is drawn in red with a minus.
- **A childcare form with no provider tax ID** can still be saved and marked entered. It carries a warning in words (H&R Block
  will ask for it, and a person's number isn't stored here) on the entry screen, the checklist row and the worksheet row.
- **The household files with H&R Block** (Online or DIY) and uses its app: photograph a form and have a professional look it over. So the **worksheet is short** (admin only): only what a photo cannot carry, which is the childcare provider's details, the Nebraska motor vehicle tax split and NEST 529 contributions, each box with its label and the value as you would type it, plus a total where two forms of one kind share a box. The W-2, 1098, 1099-INT, 1099-R and 5498 stay on the checklist and keep their entry screens (the page still tracks what was entered), but they are **not worksheet rows**.
- **The order of the worksheet's sections is unverified.** It is a best guess at H&R Block's screens (child and dependent care, then taxes paid, then the Nebraska return) made from how a return is built; **no H&R Block page that lists the interview's screen order or wording could be read** when this was written (its help pages were out of reach and a search found none). The page says so too. It is worth one look in a real H&R Block session in the spring.
- **A year can be set aside** (admin only): "Set this year aside" makes it read-only and moves it out of the year list into a **Set aside** group; "Bring it back" undoes that. Nothing is deleted ([MR-455](./money-rules)).
- **A year can be deleted for good** (admin only) only once it is set aside **and more than 4 tax years old** (in 2030, tax year 2025 can go, 2026 cannot). The page asks first, in plain words. The year and all its forms are removed and checked gone; the change history keeps only that the year was deleted, who did it and when ([MR-456](./money-rules)). The plan's encrypted export (a passphrase, a hash and a re-check of the saved file) and a typed confirmation are **not built**: the 4-year wait and the set-aside step are the safeguards here.

## The page

**Menu > Reports > Taxes** on a wide screen (a tablet turned sideways, or a computer). A phone shows a card that says the page needs a wider screen and never reads the numbers.

- **Reminders** are on top, each with its state in words (coming up, due now, overdue) and the forms it is about.
- **The year at a glance** counts the forms by status, names the appointment and says the year's **result**: "Refund: $1,425.00" or "Owed: −$380.00" (money out is red with a minus, MR-160), or that it isn't typed yet. The admin types or clears it with **Type the result of the return** (refund or owed, and the dollars). The admin can set or change the appointment, start the next year (the words say last year's forms come along as expected) and switch to an earlier year to look it up.
- **Forms to collect** is one card for each form: its kind, whose it is, its status in words (expected, received, entered), **new this year** or **carried from last year**, and **where it lives**. The admin moves a form one step with a button (Mark entered stays unavailable, with its reason beside it, until the numbers are saved), enters or changes its numbers, changes its name, holder or where-it-lives note, or removes it (after being asked in the page).
- **Enter the numbers** is one screen for each kind of form, with a labelled box for each box on the paper form ("Box 1: Wages, tips, other compensation"; the W-2's box 12 is a list of code and amount lines). Type dollars the way the form prints them; a box left blank is $0.00. A mistake is said on its own box in the same words the server uses, and anything shaped like a Social Security number is refused in every name and note.
- **The worksheet** (the admin only, "Worksheet for H&R Block") is short: only what a photo can't carry (the childcare provider's details, the Nebraska motor vehicle tax and NEST 529 contributions), section by section in a best-guess, **unverified** order that the page says so about. Each row has a **Copy** button that puts the value on the clipboard as it is typed into H&R Block (no dollar sign or comma). A form not entered yet is listed as "not entered yet". The photo forms (W-2, 1098, 1099-INT, 1099-R, 5498) are on the checklist but not on the worksheet.
- **Set this year aside** (the admin only) takes a year out of the year switcher and files it under **Set aside**, where it can still be read but not changed. **Bring it back** reverses that. A set-aside year that is more than 4 tax years old also offers **Delete this year for good**: the page asks first in plain words ("Yes, delete tax year N for good" or "Keep it set aside"), the delete takes the year's forms with it, and what stays is one line in the audit with the year number, who and when (MR-455, MR-456). A member sees the Set aside group but no buttons.
- A member reads the checklist, the reminders and the result, and sees **no numbers**: no "Enter the numbers", no worksheet and no figure from a form, and no button at all. A childcare form saved with no provider tax ID carries a warning in words on its card and on the entry screen (and, for the admin, on its worksheet row).
- If someone else changed a form first, the page says so in words and reads the list again; a form that was removed says so too.

## What is never stored

- A **Social Security number**. There is no field for one, and every text field refuses anything shaped like one (`ddd-dd-dddd`,
  nine digits in a row, or those digits split by spaces, dots, slashes or dashes). An employer's or provider's number is typed `12-3456789`
  and a number shaped like a person's is refused.
- A **PDF or a picture** of a form.
- A web address with a **password or token** in it.
- A **computed tax**: nothing here adds a tax up. The only sum is a box's total across several forms of one kind.

## Who may do what

Both people see the checklist (forms, status, where each lives, reminders) and the year's result. **Only the admin sees the numbers
copied off the forms**: a member gets no box values on the page, no worksheet, and the Worker strips them from what it answers, so
they are not in the data a member's browser receives. Only the admin starts a year, adds or changes a form, saves its numbers,
types the result, moves a form along or removes it.

## Saving it

The years and forms are saved in two tables (`tax_years`, `tax_items`) and read and written through `/api/taxes`. Starting a year
copies last year's forms as expected, with their notes and no numbers. **The numbers are the household's own tax data**: only
the admin reads them (the Worker strips them from a member's answer), and they never go into an audit line, a log, a reminder or a count (the change history says that
a form changed, never what it held). A removed form stays in the table with the moment it was removed.

## Suggest from my spending

On the numbers form of a childcare, NEST 529 or Nebraska vehicle tax statement, the admin can ask Bob to suggest the amount ([MR-489](./money-rules)). Bob reads only the names of the year's payments, never amounts or dates, and never a private envelope or a Private charge. He names the places that fit; the app adds up their payments. You untick anything that doesn't belong, press **Use this amount**, check the box and save as usual. Nothing is saved by Bob.

## For developers

`packages/core/src/tax/`: `text.ts` (what text may hold, `looksLikeSsn`), `forms.ts` (the eight forms and `taxValuesCheck`),
`checklist.ts` (years, items, status, carrying forward), `reminders.ts` (`remindersFor`), `worksheet.ts` (`worksheetFor`),
`result.ts` (`taxResultCheck`), `year-actions.ts` (set a year aside, bring it back, delete it), `page.ts` (`taxesPage`, `taxesSnapshotFor`) and `prefill.ts` (Bob's suggested amounts: what the model sees, how its answer is read, the sums) and `wire.ts` (the Zod shapes and the API's bodies). Notes: `docs/dev/core-modules.md`. The Worker side: `docs/dev/worker-pages.md` ("Taxes") and `docs/data-model.md`. The page: `docs/dev/web-pages.md` ("Taxes page"). The demo's mock (`?taxes=list|none|empty|done|owed|aside|old`) and the shared contract test are in `apps/web/src/data/mock-taxes.ts` and `apps/web/test/contract/data-source-contract.ts`.
