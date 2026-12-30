# The Lynx Ledger

The day-by-day view of the household's money: where checking is today, which days ahead get close to the cushion, and
every transaction, day by day. It lives at `/ledger` and is in the **Switch page** menu, for both roles. Everything on
it is worked out by the app's money rules (see [Money rules](./money-rules#the-lynx-ledger)) from the same snapshot the
other pages read; the page only shows the answer, in words and an icon, never in colour alone.

On the demo it runs on made-up data kept in the browser. On the real app it reads and writes through the server: every add,
edit, Private tick, Remove and Undo is saved there, and the server hides another person's Private description before anything
leaves it (see "What the server keeps" below).

## From the top

Under the heading is the [Ask Bob](./bob) box.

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

A bank closes on weekends and holidays, and posts what happened on them on the next business day. So each closed day has
a column of its own while it is still ahead or under way (Saturday and Sunday are two columns, with their own end-of-day
balances), and once the next business day has come, the closed days fold into it: Saturday and Sunday then show inside
Monday's column, which says "Weekend folded in". Each day shows its date, tags (Today, Payday, Day posted and
locked), the balance at the end of the day with a word, what came In and went Out, and its transactions.

A **phone shows one day** at a time and a **wide screen shows five**, with today in the middle. The wide layout starts
at a width measured in text sizes, not pixels, so a person with large text gets the one-day layout.

Each transaction says its amount by the one money rule (MR-160: out is red with a minus, "−$19.50"; in is green with no sign, "$3,100.00"; a screen reader hears "Money out" or "Money in"),
its status as a word and a shape (Planned, Charged, Pending, Posted), a lock on a Posted transaction the bank has
confirmed, a clock on a Pending one, and tags such as its **kind** (Bill, Subscription, Income, Money in, Transfer or Other: MR-195), its envelope, who it belongs to, "From the bank", "Recurring",
"Private" and "Needs a note" (a recurring item's Planned row shows its usual owner too, MR-186). The kind comes from the recurring item a line was made from; with no such item, a money movement reads Transfer and money in typed by hand reads Money in, and anything else has no kind (the app never guesses "Bill"). Nothing about it is stored. Each transaction is a button: pressing it opens it for editing (see Edit, make Private and remove). A tag from the [tag list](./tags) in a line's note shows under it as a link to Search for that tag.

A **locked day** (every transaction Posted and confirmed by the bank) takes nothing new and has no Add button; it says why.

## Moving around

- **Yesterday / Today / Tomorrow** on a phone (Day before / Day after when you are away from today), **Last week / Next
  week / Back to today** on a wide screen. A button that cannot go anywhere says why. Moving puts focus on the day's
  heading and says the day and its balance.
- **Pick a day** is a date field with a **Show this day** button. Typing does not move anything until you press it.

## Add a transaction

Press **Add a transaction** (or a day's own Add button, which fills that day in). The form opens on the page, no pop-up,
and focus goes to Amount.

- **Is it money out or money in?** A charge or income. Income takes no envelope except a fund (MR-135): the field lists only funds, and is switched off, with the
  reason beside it, when there is none.
- **Amount, What is it?, Which day?** Each mistake appears on its own field and once in a summary ("Nothing was added.
  Fix the 3 marked fields and try again."); focus goes to the first one. A locked day is refused in words.
- **Type-ahead (MR-201).** "What is it?" lists the names of the aliases that fit what is typed, in the browser's own list under the field
  (a native `datalist`, so no script handles focus: the field is a combobox to a screen reader). Both people get it; only the admin's
  list also reaches a name by the bank's words in its Match. It never offers an archived alias, one on a private envelope the viewer
  can't see, the name already typed, or anything after a `#tag` begins. Picking one only fills the field: a typed name is just as good.
  The same list is on the edit form's "What is it?".
- **Tags** (under the note, when the household has a tag list): one checkbox for each tag on the list (see [Tags](./tags)). Ticking one writes `#name` into the note, unticking takes it out, and a `#tag` you type shows ticked: the note is the one place a tag is kept (MR-194). Optional; a pick that wouldn't fit in the note says so and changes nothing.
- **Whose is it?** starts on you. Pick the other person, or the household, when you are adding it for them. Once the bank shows
  the line, the card used decides (MR-186).
- **Private** hides what it was from the other person. They still see the amount, day and envelope.
- **Close** puts the form away; while an add is on its way it says "Wait until it is added." and does nothing, so the outcome is always said where you are looking.
- **Add transaction** writes it and a box under the form says "Added. Gloom Coffee, -$6.40, Thu Dec 3. It is Charged ...".
- **Undo** sits in that box. Unlike Recently added on Partner's page (which archives), the ledger's Undo **deletes the
  new transaction for good**, and says so: "deleted for good".

## Edit, make Private and remove

Press a transaction. Its form opens on the page in the Add form's spot, above the days, and the entry you pressed gets a
brand outline while it is open. Focus goes to the first thing you can change. Opening one closes the Add form and the other
way round; while an add is on its way, pressing a transaction does nothing, so the Add's answer stays where you are looking.

- **Planned, Charged, Pending, or Posted and not yet confirmed:** every field is open. Amount, What is it?, Which day?,
  Which envelope? and Status, each mistake on its own field and once in a summary ("Nothing was saved. Fix the 2 marked
  fields and try again."), with focus on the first. **Whose is it?** is open on a Planned or Charged line; on a Pending or
  Posted one it is switched off with the reason beside it, because the card used decides. A day that is posted and locked takes nothing moved onto it.
  A bank-sourced entry's Amount can be changed until it posts; once Posted it is read-only (the bank sets it). A Planned, Charged or Pending entry can be removed; a removed pending charge isn't added again, and if the bank posts it, it comes back. Income can only go to a fund, with the reason beside it.
- **The fields are a grid.** Amount, What is it? and Which day? share one row, Which envelope? and Status the next (the Add form's
  three share one too). In a row every control is the same height (44px at least) with the same top and bottom edge, and the
  labels, hints and errors each line up too, so a long hint or an error under one field never moves its neighbour's box. The
  columns are measured in rem on the form's own width: three from 34rem (What is it? a half wider than the other two), two from 28rem, one below that, so a phone, a 320px
  screen and large text (300%) get one full-width column and never scroll sideways. Tab order is the order drawn.
- **Status by hand.** You can set an unconfirmed entry to Planned, Charged or Pending, both ways. You can't set Posted:
  only the bank's check posts a line, so the posted balance is always the bank's. (An old hand-set Posted shows "Awaiting
  the bank" and is not locked until the bank confirms it; it can be set back to Charged or Pending.)
- **Locked (Posted and confirmed by the bank):** read-only, with the reason (the banner says who can unlock it: "Only Gomez can unlock it." for a Member, with the admin's name from the household's people). **Private** is always
  open, with its own Save. For a Member the note stays open only when the entry needed one (a bare Venmo) or has no name, and stays
  open after it is filled in, in case you got it wrong; the envelope only where it has none.
- **The admin fixes a locked line directly (MR-141).** For the admin a locked line's **Which envelope?** and **What is it?** are open
  in the normal form, with one **Save** and no unlock step; the amount, day and status are not fields. The envelope list is the
  one that covered the line's own day (closed ones included, archived ones not). The banner says so, and says to unlock "only to
  change its amount or day". Each save writes one audit line (the envelope's tag before and after, and whether the note changed).
  After Save the form shuts, the page stays on the same day, and focus goes back to the line's button, so the next old line is one
  press away.
- **Unlock this line (admin only, MR-140): only needed to change an amount or a day.** On a locked line the admin sees **Unlock this line**. It asks first (a group
  with "Unlock this line?", what changes, **Yes, unlock it** and **Keep it locked**; focus goes to the question, and back to the
  button on Keep it locked). Unlocking changes only the lock: the line stays Posted and is still the bank's line, so the next bank
  check that still sees it finds it where it sits (no second line) and locks it again; an older line stays unlocked until **Lock it again** is pressed. Meanwhile it opens like any other line (note, envelope, status,
  Private), but its **Amount and Which day? are read-only** and say why (set the status to Charged first to change them), it can't be
  dragged, and its button says **Unlocked**. **Lock it again** puts the lock back by hand (one press; it drops anything not saved yet).
  Neither leaves an Undo (the other button is the way back); each writes one line to the audit log. A Member sees no button.
- **Rename a bank line, and make it an alias (admin only, MR-202).** When the admin changes the name of a line **the bank made**, one
  box appears under the first row of fields, never ticked. If the new name is an alias's name it reads "Also add the bank's name as
  another match for Hemlock & Co." (the old name becomes another spelling after a `|` in that alias's Match, so there is still one
  alias per place, MR-200); if no alias has the name it reads "Make "Raven Roost Cafe" an alias" (one new alias: the old name as its
  Match, no envelope or owner, not applied to earlier entries). A hint under the box says what it will do. **It acts on Save, after the
  line is saved**, through the Aliases page's own save and check, and the same box says the result ("Made ... an alias." or "The alias
  was not added. There's already an alias called ...", or "Couldn't reach the server, so the alias may not have been added: check the
  Aliases page." when the connection drops during the write); the line stays saved either way. Just before it writes, the page reads
  the Aliases table again and works the offer out afresh, so it never saves an old copy of the alias over a newer one (the route has
  no stale guard; a change in the instant between that read and the write is still overwritten). When the Aliases changed in a way
  that makes it a different offer, nothing is written and the notice says so. When the old name is already read by another alias or a
  money movement (the line's note is then that alias's own name, not the bank's words), the line says why there is no box, in a polite
  live region (not a second status: the form has one): adding it to another alias would take that alias's lines. A Member never sees it.
  The old name used is the line's note as reconcile kept it (the shortened merchant, without #tags), never the bank's raw text,
  which the app does not store.
- **Someone else's Private transaction** opens as "Private transaction", read-only, and says only they can undo it.
- **Look at this later (MR-248 to MR-250).** Under the Private box (and on a locked or someone else's Private line too: it changes
  nothing about the line) a group named **Look at this later** holds ONE button, **Mark to look at later** or **Take the mark off**, with
  the state in words and a status line of its own. It writes its own row, never the line (**Save changes** is not needed and does not
  carry it), and focus stays on the button. A marked line shows **"Flag: look at this later"** under it, an ordinary flag disclosure with
  the reason and It's fine / Remind me in a week (see [Warning flags](./flags#look-at-this-later)). There is no such button in the list of
  days. A mark is not a tag.
- **Your note (MR-270 to MR-272).** A group named **Note on this transaction** (above Look at this later) has one text box, **Your note**, its own
  **Save note** button and a status line. Either person can write, change or take off a note on **any** line they can read: a bank line, a bare Venmo line
  and a locked one included, with no unlock. It is kept **apart from the line's name** (which a bank pull or an alias may rewrite), so it is never overwritten,
  and it changes nothing about the line. At most 200 characters, one line (an empty box and Save note take it off). Enter in the box saves the note, not the
  form. The note shows as **"Note: ..."** under the line (outside its button), and Search finds a line by a word in it or a `#tag` in it. A `#tag` in a note is read
  for search and tag counts only and never places money. Someone else's Private line shows no note and takes none. Each save leaves one audit line (who and
  when, never the words); a save that changes nothing says so and writes nothing.
- **A reason on a "Savings in" line (MR-402).** On a line that pulled money from savings into checking, the same box is worded as a question: the group is
  **Why did you pull this from savings?**, the box **Reason (optional)** and the button **Save reason**. It is skippable (nothing is asked again), it is
  the line's note (up to 200 characters, an empty box keeps none) and it changes nothing about the money. The Year in review will read these later.
- **Save changes** writes it. A box under the form says what was done ("Saved. Lurch Hardware, -$35.00, Charged.") with
  **Undo**; focus goes back to the entry's button.
- **Remove this transaction** (Planned, Charged and Pending; a Posted one says why there is no button) asks first:
  "Remove Lurch Hardware, -$32.10?" It leaves the balance, and it is deleted for good. **Keep it** changes nothing and puts
  focus back on Remove.
- **Undo** sits in the box after a save or a remove and puts back exactly what was there. It works only until that entry is
  written to again, and says so in words if it can't ("Not undone"). The ledger says "deleted for good"; Partner's Recently
  added and Help keep their own word, "archived".
- **Close** puts the form away and saves nothing (a mark already made stays: it was written when pressed).

**The bank's posted day.** Reconcile places a bank entry on the bank's posted day (a weekend folds into the next bank
day). It can still sit on a different day than the bank posted it (older data, a line moved by hand, imported history).
When the bank posted it on a day that is neither the day it sits on nor the column it is folded into, the entry says so
in words: "Posted Wed Dec 2", and so do the read-only facts of its form (a locked or
someone else's Private entry): "Bank posted it: Wed Dec 2". An open form shows no such line. Typed entries never have it;
Private entries keep it (a date only). It changes no balance, lock or placement. The server already stores the bank's posted day on an entry the bank posts (the entry's `postedOn`, kept by reconcile), so the ledger endpoint fills this fact from it. Try Pick a day Nov 27 on the demo.

A big bank charge (over the app's size limit) stays editable: the limit applies to an amount you change, not to one you leave alone.

The server's audit log records only that a change happened ("Edited on the Lynx Ledger."), never what it held.

## Move a transaction to another day

Drag a transaction onto another day's column (a mouse, or a finger where the browser drags, like an iPad), or select it
and press **Shift with the left or right arrow** to move it one column. Both are shortcuts for the edit form's
**Which day?** field, which is always there, so nothing needs a drag. Only what the edit form leaves open can move
(Planned, Charged, Pending, or Posted and not yet confirmed); a locked entry, someone else's Private one and a recurring
occurrence with no entry row are not draggable. A day that is posted and locked, or the entry's own day, shows no drop
sign. Dropping on a weekend or holiday column that holds several days lands on that column's day, the one its Add
button uses.

- The line under the days' buttons says how ("To move a transaction to another day, drag it there, ...").
- A move says what it did ("Moved Gloom Coffee to Fri Dec 4.") with **Undo**, and focus lands on the entry on its new day
  (on a phone, which shows one day, on the status line). A refused move says "Not moved." and why; at the first or last
  day on show it says so and points to the day buttons and the edit form.
- Only the day changes: status, amount, envelope, Private and who made it stay. It is saved through the same write as
  Save changes, so the server's checks and Undo apply.
- While an edit form is open nothing is draggable, and the keys say to close the form first.
- The mover (`apps/web/src/move/drag-move.ts`) knows only ids, so another page can use it.

## Search (everyone, MR-196 to MR-199)

To find a transaction you remember, old ones too. **Search** is a link beside "Add a transaction" (both people see it, and it is not in
the Menu); it opens its own page, `/ledger/search`; the Menu, or on a phone the Ledger tab in the bottom bar, is the way back (the page has no "Back to ..." link of its own). Nothing is written.

- **One Find box**, labelled "Find in names and notes". Every word has to be there, in any case, and part of a word is enough
  ("loom" finds "Gloom Coffee"). It also reads the bank's own name for a line.
- **More filters** is a native fold under it, with labelled fields: **From** and **To** (both days included), **Smallest amount**
  and **Largest amount** (dollars with a point for the cents, like 12.50, and no minus sign: the hint under each field says so; `12,50` is refused
  with "Use a point for the cents, like 12.50." instead of being read as $1,250; the size of the amount, whichever way the money goes),
  **Which way did the money go?** (money in or out, money out, money in), **Envelope** (Any, No envelope, or one of the household's, funds and
  closed ones too), **Owner** (Anyone, The household, or a person), **Status** (Planned, Charged, Pending or Posted), **Tag** ("A word
  from a #tag": any case, and `eating-out` finds `#eatingout`; several words, any one matches; only marks such as `#` or a comma is a
  mistake on the field, not "every line". The spellings added to a tag in Settings (tag aliases) and the household's list of defined tags are **not** applied: type the
  tag the way the note has it) and **Only recurring items**.
- **Search** (or Enter in a field) runs it. Searching with nothing typed lists every transaction, newest first. **Clear** appears once
  something is typed or chosen; it puts the form back and lists everything again.
- **The answer** is a heading that says how many and what went out and came in ("12 matches, $40.00 out, $3,100.00 in", or "No
  matches"), then the matches **by day, newest day first**. A line shows its name, its amount (the one money rule: out is red with a
  minus and says "Money out", in is green and says "Money in"), its status, its envelope and, when it has one, its owner with their
  avatar. The count and the two totals are of **every** match, not only the ones shown. Focus goes to that heading after a search.
- **Fifty at a time.** "Showing 50 of 140." and **Show more** read the next page (never more than 200 a page). When the last page is
  in, focus goes back to the heading, because the button is gone.
- **No match** says so in words with **Clear the search**; a Ledger with nothing in it says that instead. A search that fails says
  so with **Try again**, which reads the same search again.
- **Mistakes** (a day that isn't a day, the last day before the first, an amount that isn't dollars and cents, the largest under the
  smallest, a tag of only marks) are worded on their own field, and from two mistakes also in a "There is a problem" summary of links. A mistake inside
  More filters opens it and puts focus on the field.
- **There is no link from a result to the Ledger's day yet** (the Ledger has no address for a day), so a result is a plain line.
- **Privacy (MR-197).** Search reads only what you can read. Another person's Private transaction is found as the words "Private
  transaction", never by its note, its tags or the bank's name for it; its amount, day, status, envelope and owner are what the
  Ledger already shows everyone, so it is in the count and the totals for both of you. Its maker finds it by its words.
- **Where it reads.** The Ledger's page carries only the recent days, so the page asks the server (`GET /api/ledger/find`, both roles),
  which runs core's `searchLedger` over every line the viewer may see; the demo runs the same function over its own ledger. A
  recurring item's coming days that no transaction stands for yet are forecasts, not lines, and are not searched. There is no
  migration. A **kind** filter (bill, subscription, income, transfer) and a list of defined tags are not here yet: each is one more
  field and one more line in core's filter list.
- **For a screen reader.** The page reads h1, then the form's own h2 ("Find a transaction"; the "There is a problem" summary is an h3 under it),
  then the results' h2 and an h3 for each day, so no level is skipped. A day is a plain block, not a landmark. A line reads in order, with a
  pause between its parts: name, amount, status, envelope, owner. "Showing 50 of 140." and "Couldn't load more. Try again." sit in status boxes
  that are always in the page, so what lands in them is announced.

## Find and fix (admin only, MR-180)

For old lines whose envelope needs fixing. **Find and fix** is a button beside "Add a transaction" (not a menu entry, and a
Member never sees it); it opens a panel above the envelopes, and **Close** puts focus back on the button.

- **Search every line.** The page itself carries only the recent days, but the search reads all of the history. Fields: words in
  the note or the bank's merchant (every word has to be there), tags like #bfund or #xmas (any one matches), a first and a last
  day, an envelope (any, No envelope, or one of the household's, closed and archived ones too) and money in or out. It opens on
  today and earlier (the last day starts as today), newest first, 50 at a time (**Show more lines**, never more than 200 a page). After a search focus goes to the results
  heading ("42 lines found, showing 50").
- **Results are a list.** Each line has a checkbox named with its note, amount, day, state and envelope. Money out reads with a
  minus and in red ("−$18.00"), money in with no sign and in green; the sign and the words carry it. A line that can't be fixed
  here (not locked yet, money in, split, a money movement, a recurring item's line) has no box and says why in words. Another
  person's Private line is never listed.
- **Pick many.** **Select all N shown**, a live count ("3 lines picked", read out as you tick), and at most 100 a press.
- **Choose an envelope.** The picker lists "Pick an envelope", then No envelope and the envelopes that covered the day of
  **every** picked line, then (with how many lines each takes) the ones that covered only some; the lines they don't cover are
  skipped, and the question says so.
- **One question.** **Review the change** shows "Put 18 lines in Gifts?", the first five changes in words, how many are
  already there and how many would be skipped, with **Yes, fix them** and **Keep them as they are**. Focus goes to the question.
- **One press.** Everything goes in one request. Only the envelope changes (no amount, day or lock; locked and posted lines are
  fine). A line that changed after you listed it is skipped, never overwritten: "18 fixed, 2 changed meanwhile and were
  skipped." The result names each skipped line and why, takes focus, and the list is read again. Each changed line writes one
  audit line (the envelope's tag before and after, never an amount or a note).
- **Undo this batch.** Puts every line of the press back, for 30 minutes and only for a line nobody has changed since; lines
  changed since stay as they are and are counted. After a press with nothing fixed there is nothing to undo. The result and its
  Undo stay while you search again or ask a new question, until you press Done or make another press. The days behind the panel
  read the change too, so closing the panel shows them as they are now.
- **If something fails.** **Try again** after a failed search sends the search that failed (the days and words you had), not the
  opening list; on "The list may be out of date" it reads the same list again. A press or an Undo that was cut off and is sent
  again counts what it already did as done, and writes nothing twice.
- **Limits.** One press takes at most 100 lines: each line is its own guarded write, and a Worker request may make only so many
  database calls, so a press (about one call per line) and its Undo (about four per line) stay inside that. Lines to come ("Not locked yet") stay out until the last day is moved later; there is nothing locked to fix on them.
  A search needs the server (the panel says so, with Try again). There is no migration: it reads and writes the same tables.

## Put a day's lines in order

**Reorder lines** (above the days) turns on a bar under each line you can pick up. Move up and Move down show on a day that
has two or more lines to move; a day with one has the handle and **Move to a day** only. The order
is the household's: it is saved on the server, the same for everyone, and shows after a reload. It is **display only**
([MR-155](./money-rules#the-lynx-ledger)): no balance, total, lock or envelope changes, and a day ends with the same
balance whatever order its lines are in.

- **Four ways to move.** Drag a line by its handle (44px; a mouse, a finger or a pen); press **Move up** or
  **Move down** (named for the line and its place, so two lines with one name differ: "Move up, Gloom Coffee, 2 of 5"); or press **Shift with the up or down arrow** on the line or
  on either button. The line's place is on its bar ("2 of 5").
- **What is said.** "Moved Gloom Coffee up. It is now 2 of 5." in the page's live region. At the top or bottom: "Gloom Coffee
  can't go any higher." Focus stays on the button or line you used. Nothing is animated.
- **Back to the usual order** (one button for each day) puts the day back as the app would draw it: money in first, then
  as stored. It is unavailable, with its reason, when the day is already in the usual order.
- **Which lines move.** Any line with a row whose description you can read, including a Posted and locked one (only where it
  is drawn changes). Someone else's Private line and a planned recurring occurrence stay where they are; a day in its own
  order draws planned occurrences after the placed lines.
- **A new line**, or a line moved to another day by the edit form or a key, starts at the end of its day. Dropped at a place
  or moved with **Move to a day**, it takes that place on the new day (below).
- **If it can't be saved** (no connection, or the day changed meanwhile) the day goes back to what the server has and the
  status line says why.
- While reordering is on, a whole line is not picked up (its handle is); **Move to a day**, **Shift with the left or right
  arrow** and the edit form's day field move it to another day, and the line under the days' buttons says so. **Done
  reordering** takes the bars away and brings the usual line back.
- The server's audit log says only "Reordered a day on the Lynx Ledger.", never which lines.

### Drag a line to another day and a place (a wide screen), or use Move to a day

With reordering on, the handle works across days, like the cards on the dashboard's grid:

- **Drop on a line of another day** and the line lands in that line's place (the lines below shift down). **Drop on the empty
  part of another day** (its heading, its totals, its blank space) and it goes to the end of that day. The line it would
  take the place of, or the day, gets a brand outline while the handle is held; the line you hold has a dashed outline.
  Nothing animates. A day that is posted and locked, a line that can't leave its day (bank-confirmed, unlocked by the admin,
  or someone else's Private one) and anything else that takes nothing show no outline and drop nothing; a cancelled drag
  drops nothing. On a phone, or whenever one day is shown (a screen narrower than 60rem of the person's own text size,
  which includes 200% to 300% zoom), only that day is on screen, so the handle reorders inside it, as before.
- **Move to a day** (a button on every bar, named for the line and its place: "Move to a day, Gloom Coffee, 2 of 5") is the
  way that needs no drag, on every screen. It opens a small form under the line: **Day** (the days that take the line; the
  ones that don't are named under it with the reason, "Not listed: Tue Dec 1 (posted and locked)"), **Place in the day**
  ("3 of 5, after Gloom Coffee"), **Move** and **Cancel**. Focus goes to Day. **Move** is unavailable, with its reason, when
  the pick is where the line already is. Escape and Cancel close it and give focus back to the button. A refusal stays in
  the form, in words (drawn there and said once by the page's live region, not a second alert): a place the line already
  holds, which other people's Private lines can make of a different pick, says "Not moved. It stays where it is."; a save
  still going says "Another change is still saving. Try again in a moment." Only one form is open at a time, and turning reordering off closes it.
- **What is said**, in the page's live region and on the status line: "Moved Gloom Coffee to Sat Dec 5, position 2 of 3."
  (the place the line really holds: a Private line of someone else keeps its place, so the line can land one place off the
  one asked for). A move to another day has the edit's **Undo** ("Undo moving Gloom Coffee"), which puts the line back on its
  old day; the place on the new day isn't a separate step.
- **Two writes, the Ledger's own.** A line going to another day is saved by the same write as the edit form's day (day lock,
  the envelope check, the stale-page refusal, a request id so a retry writes once), then the place on the new day by the
  day's reorder (display only, MR-155). If the second can't be saved the line stays on its new day where the usual order
  puts it, and the status line says the order wasn't saved. A day too long to put in order (more than 200 lines) keeps the
  move and adds "It could not be put in that place."
- The pure parts are core's `ledgerPlaceForm`, `ledgerPlaceCheck`, `ledgerOrderTo` and their words (`ledger-place.ts`,
  `ledger-reorder.ts`); the page does no ordering of its own.

## Change or skip one planned date (MR-251 to MR-254)

A planned line that comes from a recurring item has no transaction behind it, so it used to have no Edit. Now each one
is a button, "Edit this one: &lt;name>", and the panel it opens says in words that it changes only this date ("Changes only
this date. The recurring item and every other date stay as they are.").

- **Edit this one** changes the amount, the name or the day for that one date (the day within 31 days of the schedule's
  own day, never before today). The line then says what changed ("Was $X, planned Dec 10"). The rule on the Recurring
  page is untouched.
- **Skip this one** takes the date out of the day and lists it under the day as "Skipped for &lt;day> only", with
  **Put it back**. Later dates still come.
- **Put it back** (also in the edit panel of a changed date) removes the change, so the date reads as the schedule says.
- Both people may do this (it is the household's plan, not an admin setting). Each write is audited with fixed words and no
  amounts, can be retried safely, and is kept in an append-only table (`occurrence_changes`; the newest row for a date wins).
- **When the bank posts it:** the bank pull pairs with real transactions only. Once a transaction stands for the date
  (`recurring_id` plus `scheduled_date`), a change or skip for that date is ignored (MR-253) and the transaction counts.
  A planned line that was changed and is then charged by the bank shows both until it is cleared, as any planned line does.

### A bill that changes (MR-255 and MR-256)

- A **variable bill** (the Recurring page's kind) plans what the bank last posted for it, when that is another amount than the
  rule's: the line says "Planned at the last charge. The schedule says −$78.00." and its edit panel's button reads
  **Set this month's amount**. The Recurring page's amount is untouched and stays the fallback.
- After a date is saved at a new amount, the admin is asked **Update the recurring amount from now on?** with
  **Yes, update the recurring amount** (the Recurring page's own save, from this date on, with its audit line and its history of
  rows) and **No, just this time** (this date keeps its own amount). A Member is not asked. Both buttons are native and 44px tall,
  and focus stays on the status line that says what happened.
- A **The price went up** flag on a bill or subscription ([Flags](./flags)) asks the same question, under that line and on the Flags
  card, with the same two answers (**Yes, update the recurring amount** and **No, just this time**).
- In Discord, `/bill name amount` sets the next planned date of a bill ([Discord bot](./discord-bot)).

## What the server keeps

- **Private is hidden by the server, not the page.** The person who ticked Private is stored on the transaction. Everyone
  else, the admin included, gets "Private transaction" in place of the description from every read that shows entries: the
  ledger, Partner's page, the dashboard, the lists and the forecast. Amounts, days, statuses and envelopes stay. Only the
  person who ticked it can untick it, edit it, remove it or undo its add.
- **Remove is a real delete.** The row and its envelope parts are deleted; the database only allows that for a Planned, Charged
  or Pending transaction the bank has not confirmed (every other table and row still refuses a delete).
- **Undo is a short-lived copy.** An edit, a Private change or a Remove keeps the transaction as it was for 30 minutes, for the
  person who made the change only, and it is gone once it is used or something else writes to the transaction. After 30
  minutes the next change on the ledger wipes it, so a removed transaction leaves nothing behind but the fixed words in the
  audit log.
- **A retry writes once.** Every write carries a request id, and the answer is kept 30 minutes for a retry of the same press.

## What a Member sees

The same page. A Private transaction of someone else's reads "Private transaction" to everyone, the admin included, and opens read-only. Anyone can tick Private on their own transaction; only the person who ticked it can untick it.

## Trying it

On the demo, `?as=admin` or `?as=member` picks who is looking, `?now=` sets the clock, and `?mock=` shows a state:
`red` (a stretch below zero), `clear` (no Danger zone), `stale`, `empty`, `error` and `loading`.
