# Partner's page: "Can I spend this?"

The page the member uses before buying something. Type what it costs, and the app says whether there is room, in words and
an icon. It lives at `/spend`, and both roles land on it when they open the app. The admin can use it too.

::: info The words are a draft
Every word on this page, and on [Help and Emergency](./help-and-emergency), is a first draft for the household to read
through. Expect the answers' wording, the button names and the messages to change once they have. The rules behind them
(see [Money rules](./money-rules)) are settled; only the words are open.
:::

## From the top

Under the heading is the [Ask Bob](./bob) box.

1. **An amber notice, only when the numbers may be old:** "Numbers may be out of date" and "The cards below show the last
   numbers we have." See [When the numbers are old](#when-the-numbers-are-old).
2. **The "Updated" line:** the time of the last good bank pull on record, such as "Updated today, 9:02 AM" or "Not updated yet".
3. **Next payday** and **Envelopes this week**. The Next payday block also says **Checking today**: the same balance as the dashboard's tile and the Ledger's header (MR-108), for the member and the admin alike. Money in is green, below zero is red with a minus (MR-160); when the numbers are out of date it adds "(As of ...)". Each envelope is a dark card with a thin outline, inside the outlined Envelopes card, saying what is left ("$X left of $Y"); an envelope spent past its amount says "−$X left" in red with a warning icon and, for a screen reader, "Over budget" in front (MR-160: the minus on "left", never "−$X over", a double negative). On a phone the cards start folded: the "Envelopes this week" button (a native button, 44px, saying open or closed) shows as a single "Open $X" line and opens them, one per row, full width; the question, the answer (which names its envelope and what it has left after this) and the next payday stay on screen, and the choice is not saved, so the next visit is folded again; on a wide screen (60rem and up) there is no button, the cards sit in a row, and Next payday (narrow, left) and Envelopes (wide, right) share the top row. The dashboard shows the same cards.
4. **The question form,** then the answer, then the "Added" message. On a wide screen they fill the left column; the form card stops at a readable width.
5. **Move money** and **Needs a note**, in the right column on a wide screen (below the form on a phone, in this order).
6. **Recently added** (the last five; one row per entry, with a thin line between rows, the amount at the right and Undo as an outlined button), after Needs a note on a phone, and on a wide screen a full-width row under both columns.
7. **Help and Emergency** links at the very end. They are there even when the page can't load.

## Asking

Fill in the form and press **Check**. Check saves nothing.

| Field                          | What to put                                                                                                                                                                                                                                  |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Amount**                     | Dollars and cents, like 12.50.                                                                                                                                                                                                               |
| **What is it?**                | A few words, so you know what it was later. Add it needs this.                                                                                                                                                                               |
| **When?**                      | **Today**, or **Pick a day** for another one. A picked day can be up to 28 days back or 120 ahead.                                                                                                                                           |
| **Which envelope?**            | The envelope it comes out of, or none.                                                                                                                                                                                                       |
| **Where are you buying this?** | The place whose sales tax is added: it starts on the household's default place; Lincoln, Omaha, Sioux Falls and Council Bluffs are on the list.                                                                                              |
| **No sales tax on this**       | A box, unticked. Tick it for something with no sales tax. Where the state exempts groceries it says "for example groceries"; where it taxes them (South Dakota) it says so and asks you to tick it only for things that really are tax free. |

If something can't be checked, "Can't check that yet" says what, in words, and focus moves to the field to fix.

### Sales tax

The household's default place is a Setting (**Sales tax place**, in Money; if it has no value the app uses the first place on the list).
The "Where are you buying this?" list starts there and changes the rate used for this one check; it goes back to the default for the next
purchase. The amount you type is the price: the check runs on the price **plus the tax**, and Add it writes that total. The answer
starts with the three numbers, **Price**, **Sales tax (place and rate)**, like "Sales tax (Omaha, NE 7%)", and **Total**. Tick **No sales
tax on this** and the tax is **None** and the total is the price. The box starts unticked every time, so the tax is on unless you say
otherwise; the app never guesses that something is groceries. A household set to "No sales tax added" hides the list, the box and the
three numbers, and the page works as it did before. The tax is worked out once per purchase and rounded to the nearest cent, half a cent
up ([MR-182](money-rules.md)). The Lynx Ledger's and the dashboard's add forms
take the amount as typed: they are for a charge that already has its tax in it.

## The answers

| Answer                         | What it means                                                                                  | What to do                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Yes**                        | There is room. It shows the lowest the balance gets and what the envelope has left after this. | Press **Add it** to put it on the list.                                                    |
| **Ask** (and the admin's name) | It would only work with money from the mortgage pot, or the numbers are old.                   | Do not buy yet. Ask the admin first (see [Text and Copy message](#text-and-copy-message)). |
| **No**                         | The money isn't there right now. It names why and the next payday.                             | Don't buy it. If it is already spent, use **Log it anyway**.                               |
| **Unknown**                    | The budget doesn't reach that far ahead yet.                                                   | Ask the admin.                                                                             |
| **Over the envelope**          | The envelope is short, but there is money elsewhere. It says how much.                         | Choose one of the offers below.                                                            |

Each answer has an icon as well as words, so it never depends on colour. Focus moves to the answer's heading when it
appears, so a screen reader reads it first.

### Over the envelope

The page offers buttons such as "Yes, take $5.00 from Shopping ($40.00 left)", one for each envelope that can cover it,
and **No thanks**.

- **Yes, take ...** moves that money into the envelope as part of **Add it**. It is saved together, so Undo takes both back.
- **No thanks** leaves the other envelopes alone, and the answer becomes **Yes**.

## Add it

**Add it** puts the purchase on the household's list. It is there after every answer except **Over the envelope**, where
it waits until you choose an offer or **No thanks**. It never stops you: on an **Ask** or **Unknown**, wait for the admin
before pressing it. It needs a note.

- After it works the page says **Added** with an **Undo** button beside it.
- If the amount is at or above the household's spending limit for the app (an optional Settings value), **Check** and
  **Add it** both refuse: "Can't check that yet" says so and asks you to ask the admin to add it. An amount that large is
  better written down by a person.
- If the connection drops and the same press is sent again, it is saved once, not twice.

### Log it anyway

On a **No**, **Add it** first asks **"Already spent it? Log it anyway?"** with two buttons, **Log it anyway** and **Cancel**.
Use it when the money has already gone and you want the list to be true. It saves the purchase; it does **not** change the
answer. The question is there so nobody saves a "No" purchase by accident.

## Text and Copy message

On an **Ask**, an **Unknown** or an old-numbers answer, the card has a ready message such as "Can I spend that?" with the
amount and what it is for. Only an **Unknown** message also has the day.

- **Text (the admin's name)** is a link that opens your messages with the words filled in. You press send. The app never
  sends anything itself. It is there only when the household has set the admin's number, and the page never shows the number.
- **Copy message** copies the same words to paste somewhere else. On a phone it is hidden when the Text link is there; on a
  wider screen it is always there, since a link to messages doesn't help on a computer. It says "Message copied." or, when
  the browser refuses, "Couldn't copy. Select the message above and copy it."
- The admin sees neither, since there is no one else to text.

## Undo and Recently added

**Recently added** lists what the household added through the page in the last two weeks, newest first, up to five, each with
the amount, the day, the envelope and who added it.

A row has **Undo** only while it can still be taken back. When it can't, the reason is written beside it instead:

| Reason shown                                                                                 | Why                                                               |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| "Only the person who added this, or the admin, can undo it."                                 | A member can undo their own entries. The admin can undo anyone's. |
| "The bank has already posted this one and reconcile locked it, so it can't be undone."       | Once the bank has posted it, it is part of the record.            |
| "This one changed after it was added, so it can't be undone here."                           | Someone edited it or reconcile touched it.                        |
| "That was already undone."                                                                   | It is already gone.                                               |
| "That one came from the bank or a schedule, not from this page, so it can't be undone here." | Only entries added through the page can be undone here.           |

Undo does not delete. The entry is archived and stays in the record. If it came with a move from **Over the envelope**, the
move goes back too. After an Undo, focus moves to the message so you hear what happened.

## Move money

Take money from one envelope and put it in another. It counts for **this week only**, and the card names the week.

1. Pick **From envelope** (each shows what it has left) and **To envelope**.
2. Type **How much to move?**
3. Press **Move money**.

Each mistake is said under its own field. A move can't be for more than the envelope has left, and can't be to the same envelope.
To take a move back, move the money the other way. If the numbers may be old the page says "Numbers may be out of date, so
nothing was moved." The card needs at least two weekly envelopes you can use; a member whose card says so is told to ask
the admin to set them up. Private envelopes belonging to someone else are never offered.

## Needs a note

Venmo payments that came in without a real note can't say what they were for. They appear here for the member to
explain: "What were these Venmo payments for?" with one box and a **Save** for each. Saving changes only the note, and
the row leaves the list. When none are left the card says "That's all of them." The admin's page has no such list; the
[dashboard](./dashboard) only counts them.

## When the numbers are old

If the numbers may be out of date (no good live bank pull in 36 hours or more, no live pull ever, the bank needs a new login, bank pulls are off, or the
bank's own day for checking is older than the previous business day), the page shows the amber notice and:

- **Check** answers **Ask** (the admin's name), with no offer to take money from another envelope.
- **Move money** doesn't work.
- **Add it** still saves what you buy.

The scheduled bank pull ([Hourly jobs](./hourly-jobs)) keeps the numbers fresh, and the page reads how old the last pull on
record is. Wait for the numbers to catch up, or ask the admin. [Help](./help-and-emergency) says the same in the app's own words.

## What the admin sees differently

The same page. The admin never gets a Text link or a Copy message (there is no one to
ask), and no Needs a note list. A **Finish setting up** note shows to the admin while the [household setup](./setup-wizard) is missing paydays or weekly amounts. Check, Add it, Undo and Move money work the same, and the admin can undo anyone's entry.

## Accessibility

The page follows the [accessibility rules](./accessibility): one `h1`, a named region for each card, visible labels, targets
of at least 44px, no animation, a status box that exists before its words so each result is announced, and focus that
moves to the news after an answer, an Add it or an Undo.
