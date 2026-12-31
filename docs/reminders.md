# Reminders

Free-form reminders: a line of text and a day, tied to no bill or charge ("cancel the trial on the 28th", "call the insurance guy
Friday"). The page is **Reminders** in **Bills and dates** (`/reminders`), for both the admin and a member. The household shares **one list**:
anyone signed in can add, change, tick off, put back or remove any reminder.

## In plain words

- A reminder has **text** (up to 200 characters) and a **day** (today or later, within two years). The day is the household's own day,
  in the time zone in Settings.
- On its day a reminder is **due**; after that, if nobody has ticked it off, it is **overdue**. It stays on the page, saying how many
  days it is late, until someone presses **Mark done** or **Remove**. A done reminder moves to a **Done** list and can be **put back**.
- A due or overdue reminder counts in the badge on **Dashboard**, together with the open [flags](./flags) ("5 to do"). Bills and dates
  and Reminders have no badge of their own.
- The dashboard's **To do card** lists the due and overdue reminders (oldest first, at most five, the rest counted, an **Open
  Reminders** link). There each has **Mark done** and **Remind me in a week** (the day moves to 7 days from today, so Bob pings again
  on that day), with **Undo**. If the reminders can't be read, the card shows nothing extra and no error.
- **Bob pings Discord once.** From the first hourly tick between 07:00 and 21:00 on the reminder's day (or later, if that tick missed
  it), Bob posts **one message** in the household's channel listing every open reminder that is due and has not been pinged. A reminder
  pings once: Bob notes it only after Discord has taken the message, so a failed post is tried again at the next tick. Changing a
  reminder's day makes it ping again on the new day. With no Discord webhook set (the local app, the demo) nothing is sent; the list
  is the same.
- **Remove** asks first. A removed reminder leaves the list but its row is kept in the history.
- The list holds at most 200 reminders.

## Rules

[MR-471 to MR-475](./money-rules#free-form-reminders) have the rules and worked examples: what a reminder is and what a form accepts
(MR-471), due, overdue and done and what the page shows (MR-472), who may change a reminder (MR-473), the Discord ping (MR-474) and the dashboard's To do list (MR-475).
No money is involved.

## Where it lives

- `packages/core`: `reminders.ts` (the form and write checks, `remindersPage`, `remindersToPing`, `reminderPingText`, `dueRemindersForFlags`, `reminderSnoozeRequest`), `todo.ts` (the To do list's order) and
  `reminders-wire.ts` (the shapes that cross the wire).
- `apps/worker`: table `reminders` (migration `0051_reminders.sql`, with triggers that refuse a delete or a replace and keep the id,
  who added it and the archive day from changing), routes `GET /api/reminders`, `POST /api/reminders`, `POST /api/reminders/:id/done`
  and `POST /api/reminders/:id/remove`, and the hourly job `jobs/reminders.ts`. Writes are checked by the same core functions as the
  page, repeat nothing for the same request id, and write one audit line.
- `apps/web`: `pages/reminders/` and the gallery states (`/gallery?part=reminders`). The demo (`?reminders=list|empty`) has four
  fictional reminders.
