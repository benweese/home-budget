# The Tags page

The household's short list of **tags on purpose**: Bill, Subscription, Gift and the like. It is **admin only** (`/tags`, a row
in the Manage list on the Account page) and fits a phone. Anyone signed in reads the tags that aren't archived, to pick from.

## In plain words

A note has always been able to carry `#words`: `#groceries` puts a charge in that envelope, `#none` keeps it out of every
envelope, `#groceries:30` splits it, `#morticia` names an owner. **None of that changes.** A tag on the list is still written in the
note as `#name`, so splits, the bank import, the Discord bot and reconcile read notes the way they always did. The list only
says which other words are on purpose, gives each a label (the words people read) and a note about what it is for.

A word that already means something keeps that meaning and **can't be a tag**: an envelope's, a fund's, a person's, `#none`. The
list can never change where money goes. A note's word that is on none of those and not on the list is plain text; the page shows
those words under the list ("Used in notes, not on the list") with **Add to the tag list**, so a typo and a tag you meant to keep
are easy to tell apart.

A tag's **name never changes** once saved, because notes already write it. Change its label or note, or archive it and add a new
one. **Archive** takes it out of the pickers only: notes that say it still read it, and Restore puts it back. Nothing is deleted.

A person's own **note** on a line (MR-270, [the Ledger](./ledger-page#edit-make-private-and-remove)) can carry `#tags` too: they are read for search and the tag counts (`textWithLineNote`) and never place money or set an owner; only the line's own note does that.

A **mark** ("Look at this later" in a transaction's Edit form) is not a tag: a tag files money under what it was for and is written in the note; a mark is a separate note-to-self kept apart from the note, and it only raises a flag ([Warning flags](./flags#look-at-this-later)).

## Rules

[MR-190 to MR-193](./money-rules#tags) have the rules and worked examples: the list and what a name can be (MR-190), how a note is
read against it (MR-191), the usage numbers for Insights (MR-192) and the page's checks (MR-193).

## Where it lives

- `packages/core`: `defined-tags.ts` (the row, `tagNameProblem`, `takenWordProblem`, `resolveNoteTags`, `unlistedNoteTags`,
  `tagUsage`), `tags-page.ts` (the page's view model and checks) and `tags-wire.ts` (the shapes that cross the wire).
- `apps/worker`: table `tags` (migration `0031_tags.sql`, with triggers that keep a name from changing, a row from being replaced
  or deleted, and two names that differ only by hyphens from both existing), routes `GET /api/tags` (the pickers: id, name, label and archived, never the admin's note, and without a tag whose word an envelope, a fund, a person or a private envelope has taken since), `GET
/api/tags/snapshot`, `POST /api/tags` and `POST /api/tags/:id/archive` (admin). A write is checked by the same core functions as
  the page, repeats nothing for the same request id, and writes one audit line.
- `apps/web`: `pages/tags/` and the gallery states (`/gallery?part=tags`). The demo (`?tags=list|empty|problems`) has four
  fictional tags.

## What a note's tags look like to code

`resolveNoteTags(note, definedTags, words)` returns each `#word` once, in the order typed:

```ts
{ text: "#gift", name: "gift", kind: "defined", tag: { id, name, label, note, archived } }
```

`kind` is one of `owner`, `none`, `envelope`, `fund`, `defined` or `unknown`; `tag` is there only for `defined`.

`words` is the list of words that already mean something (`TagWord`: an envelope's, a fund's, a person's tag, or a `hidden` private
envelope's). The Worker builds it with `tagWordsOf` in `apps/worker/src/api/tags-data.ts`.

## Usage, for the Insights widgets

`tagUsage(entries, definedTags, { from, to }, words)` reads `{ date, amountCents, note }` entries (money out is negative) and
returns:

```ts
{
  rows: [{ tagId, name, label, archived, count, outCents, inCents }],
  unlisted: [{ name, count, outCents, inCents }],
  untaggedCount: number,
}
```

`rows` are the defined tags used in the range, most entries first. `unlisted` are the unknown words, with the same figures.
`untaggedCount` is the entries with no defined tag.

Both days of the range count. An entry with two tags counts in full under each, so sum one row, never the rows. Money out and in are
kept apart as positive cents. Nothing is stored. The **Tag totals** dashboard card (MR-276) shows it for this month so far: core's
`tagTotalsView` (`tag-totals.ts`) wraps `tagUsage`, keeps eight rows, and counts a line the viewer may not read (a Private purchase,
or one on another person's private envelope) in one **Private** row with no tag name. It rides on `GET /api/insights` as `tagTotals`.

## Tag chips on a Ledger line

A line whose note carries a tag from the list shows it under the line as a link to the Search page for that word (MR-275). Only
defined tags make a chip (`lineTagChips` in `tag-chips.ts`); `ledgerView(snapshot, now, focus, tags)` puts them on each line's
`tagChips`. The link is `/ledger/search?tag=word`, spelled the way the note spells it, because Search matches the word typed.

## Picking a tag while typing a note

The Lynx Ledger's **Add a transaction** and **Edit transaction** forms have a **Tags** group under the note (MR-194): one checkbox for
each tag on the list that isn't archived. The note is still the only place a tag is kept, so the boxes hold no copy of it:

- Ticking a box writes `#name` on the end of the note, and unticking takes it out (with its space; the rest of the note stays as typed).
- A `#tag` typed in the note shows ticked, by its name or its label in any case. A word on no list stays plain text with no box.
- A tick that wouldn't fit in the note's length says so in words and changes nothing.
- The pure functions are `tagChoices`, `pickTag` and `unpickTag` in `packages/core/src/tag-picker.ts`; the control is
  `apps/web/src/components/TagPicker.tsx`, read from `GET /api/tags`. A list that can't be read, or an empty one, leaves the form as it was.

## The kind of a transaction

Separate from tags, every line on the Ledger says in words what kind it is: Bill, Subscription, Income, Money in, Transfer or
Other (MR-195); another person's Private transaction has none. It is worked out, never stored: a line made from a recurring item has that item's
kind; with no item, a money movement is a Transfer and money in typed by hand is Money in (Income is only for a recurring item of kind
Income); otherwise it has none.

## Known limits

- A tag can't be renamed; archive it and add a new one.
- The picker reads only the tags on the list. A word that already means an envelope, a fund or a person is not ticked by it, but
  the pickers don't know which envelopes exist, so a list row that clashes with a newer envelope's word is shown ticked by the picker
  (the Tags page marks that row "Needs fixing", and the note still reads as the envelope).
- A bank alias could one day carry a kind of its own (a bank line for a streaming service reading Subscription before reconcile
  links it to an item). It doesn't yet: a bank line with no recurring item has no kind until it is made from one, apart from money in
  (Income) and a money movement (Transfer).
- The Money movements page's own notes are about a rule, not a transaction, so they have no picker.
- Tag totals and chips read each line's note only. A person's own note on a line (a separate PR) is not read by them until that lands.
- A chip searches the word as the note spells it, so another spelling of the same tag is not found by it.
- Notes that already say a word are not rewritten when a tag is added, archived or restored: the list changes how a word is read, never
  the note.
