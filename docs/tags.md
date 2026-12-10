# The Tags page

The household's short list of **tags on purpose**: Bill, Subscription, Gift and the like. It is **admin only** (`/tags`, under
Manage) and fits a phone. Anyone signed in reads the tags that aren't archived, to pick from.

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

## Rules

[MR-190 to MR-193](./money-rules#tags) have the rules and worked examples: the list and what a name can be (MR-190), how a note is
read against it (MR-191), the usage numbers for Insights (MR-192) and the page's checks (MR-193).

## Where it lives

- `packages/core`: `defined-tags.ts` (the row, `tagNameProblem`, `takenWordProblem`, `resolveNoteTags`, `unlistedNoteTags`,
  `tagUsage`), `tags-page.ts` (the page's view model and checks) and `tags-wire.ts` (the shapes that cross the wire).
- `apps/worker`: table `tags` (migration `0031_tags.sql`, with triggers that keep a name from changing, a row from being replaced
  or deleted, and two names that differ only by hyphens from both existing), routes `GET /api/tags` (the pickers: id, name, label and archived, never the admin's note), `GET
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
kept apart as positive cents. Nothing is stored; no page shows it yet.

## Known limits

- A tag can't be renamed; archive it and add a new one.
- The list is for notes. The kind of a transaction (Bill, Subscription, Income, Transfer) comes from its recurring item, not from a
  tag, and is a separate piece of work.
- Notes that already say a word are not rewritten when a tag is added, archived or restored: the list changes how a word is read, never
  the note.
