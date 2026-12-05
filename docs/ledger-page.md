# The Lynx Ledger

The day-by-day view of the household's money: where checking is today, which days ahead get close to the cushion, and
every transaction, day by day. It lives at `/ledger` and is in the **Switch page** menu, for both roles. Everything on
it is worked out by the app's money rules (see [Money rules](./money-rules#the-lynx-ledger)) from the same snapshot the
other pages read; the page only shows the answer, in words and an icon, never in colour alone.

Today the page runs on the demo data. Connecting it to the server comes later: until then the real app shows
"The ledger isn't connected to the server yet." with a Try again button.

## From the top

1. **An amber notice, only when the numbers may be old.** "Numbers may be out of date." The numbers below show the last
   ones we have.
2. **Checking today.** Where checking is expected to end today, with a word for it ("Above the cushion", "Under the
   cushion", "Below zero"), the lowest day ahead and when the bank was last read.
3. **Danger zone and Add a transaction.** The Danger zone button is yellow when some day ahead ends under the cushion
   and red when one ends below zero (the button says it in words too). Press it to jump to the first of those days,
   press again for the next; focus lands on the day's heading and a line says "Danger zone 1 of 3". When no day goes
   under the cushion the button is not there and a line with a check says so.
4. **Envelopes this week**, the same cards as Partner's page.
5. **Add a transaction**, when it is open (below).
6. **The day buttons** and **Pick a day**.
7. **The days.**

## The days

A bank closes on weekends and holidays, so those days are folded into the next business day: Saturday and Sunday show
inside Monday's column, which says "Weekend folded in". Each day shows its date, tags (Today, Payday, Day posted and
locked), the balance at the end of the day with a word, what came In and went Out, and its transactions.

A **phone shows one day** at a time and a **wide screen shows five**, with today in the middle. The wide layout starts
at a width measured in text sizes, not pixels, so a person with large text gets the one-day layout.

Each transaction says its amount with a sign ("-$19.50", "+$3,100.00"; a screen reader hears "Money out" or "Money in"),
its status as a word and a shape (Planned, Charged, Pending, Posted), a lock on a Posted transaction the bank has
confirmed, a clock on a Pending one, and tags such as its envelope, who it belongs to, "From the bank", "Recurring",
"Private" and "Needs a note". Transactions are plain text for now; they will open for editing in a later change.

A **locked day** (every transaction Posted and confirmed by the bank) takes nothing new and has no Add button; it says why.

## Moving around

- **Yesterday / Today / Tomorrow** on a phone (Day before / Day after when you are away from today), **Last week / Next
  week / Back to today** on a wide screen. A button that cannot go anywhere says why. Moving puts focus on the day's
  heading and says the day and its balance.
- **Pick a day** is a date field with a **Show this day** button. Typing does not move anything until you press it.

## Add a transaction

Press **Add a transaction** (or a day's own Add button, which fills that day in). The form opens on the page, no pop-up,
and focus goes to Amount.

- **Is it money out or money in?** A charge or income. Income has no envelope: that field is switched off, with the reason
  beside it.
- **Amount, What is it?, Which day?** Each mistake appears on its own field and once in a summary ("Nothing was added.
  Fix the 3 marked fields and try again."); focus goes to the first one. A locked day is refused in words.
- **Private** hides what it was from the other person. They still see the amount, day and envelope.
- **Close** puts the form away; while an add is on its way it says "Wait until it is added." and does nothing, so the outcome is always said where you are looking.
- **Add transaction** writes it and a box under the form says "Added. Gloom Coffee, -$6.40, Thu Dec 3. It is Charged ...".
- **Undo** sits in that box. Unlike Recently added on Partner's page (which archives), the ledger's Undo **deletes the
  new transaction for good**, and says so: "deleted for good".

## What a Member sees

The same page. A Private transaction of someone else's reads "Private transaction" to everyone, the admin included.

## Trying it

On the demo, `?as=admin` or `?as=member` picks who is looking, `?now=` sets the clock, and `?mock=` shows a state:
`red` (a stretch below zero), `clear` (no Danger zone), `stale`, `empty`, `error` and `loading`.
