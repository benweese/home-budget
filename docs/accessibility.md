# Accessibility

## Statement

home-budget aims to meet **WCAG 2.2 level AA**, plus the stricter rules below.

- **How it's checked:** axe (WCAG 2.2 AA rules) runs on every page and component state in CI, including this
  docs site; keyboard, contrast and large-text checks run in the end-to-end tests; and phone-facing changes get
  a manual pass on real iPhones with VoiceOver and the largest text sizes.
- **Limits:** automated checks find only part of what WCAG covers, so passing them isn't the same as being
  accessible, and this project never claims to be "compliant". Problems found by hand are fixed like any bug.
- **Feedback:** the app is built for one household, so there's no public feedback channel (issues are turned
  off on this repository). Security problems can be reported privately through GitHub's
  [private vulnerability reporting](https://github.com/benweese/home-budget/security/advisories/new).

## Rules

How text size, the font, Increase Contrast, forced colours and Smart Invert are handled, and why:
[ADR 0010](./adr/0010-typography-and-reader-settings).

home-budget targets **WCAG 2.2 AA**, plus the rules below. They apply to every page and component, and
automated checks (axe) plus a manual pass on real iPhones are part of "done". Automated checks cover only
part of WCAG, so nothing here is described as "compliant".

### Text and contrast

- Text follows the reader's settings: iOS Dynamic Type (`-apple-system-body` root, every size in `rem`) and
  the browser's font size and zoom.
- Self-hosted Atkinson Hyperlegible; tabular numerals for amounts.
- Always dark, with low-glare whites; every text and UI colour pair meets AA contrast.
- iOS settings honoured: Increase Contrast (muted text goes full white, borders get stronger), Smart Invert
  and forced colours.
- Amounts and cards wrap at the largest text sizes; nothing truncates. Cards have a 1px outline in the `border` colour (3:1 on the page and on the card, stronger under Increase Contrast, system colours in forced colours), so a card's edge is never a fill difference alone.
- Icons are decoration (`aria-hidden`, drawn in the text's own colour, so forced colours give them the system text colour): the state is always in the words beside them. The careful and note icons have a shape of their own (a triangle with a bar, a ring with an "i" or "?"), so they stay readable where colour is replaced, and every icon sits just below the text's baseline, whether inline or in a row.
- A chosen radio is a ring with a dot, in forced colours too (system colours only, never a solid fill).
- People's avatars are decoration: the name is always written beside them, the picture is hidden from screen
  readers (`aria-hidden`), it is never the only way to tell people apart, it uses system colours and a visible ring in
  forced colours, and it follows the page under Smart Invert (nothing special: inline SVG does invert there, and the
  shape and ring stay readable).

### Interaction

- No animations or motion (loading is a plain "Loading…" line).
- Targets at least 44×44 px, generous spacing.
- No gestures, nothing that depends on sound, and nothing that needs a drag. A drag is only ever a shortcut for something that also works with a keyboard and with single taps (WCAG 2.2 SC 2.5.7): the Lynx Ledger's drag-to-another-day has Shift with the left or right arrow and the edit form's Which day? field, and the dashboard's rearrange mode has Move up and Move down buttons on each card's bar ([ADR 0023](./adr/0023-moving-by-drag-and-key)). The drop sign is an outline, not motion; a move is said in words on the status line (the Ledger's with Undo; the dashboard's is saved at once and Back to the usual order undoes it).
- Every input has a visible label; native HTML controls first (native selects). A hint sits under the field, in small muted text, and is read with the field (`aria-describedby`), then the error.
- A choice between a few options is a group of native radios drawn as outlined pills of at least 44px; the chosen one has a brand outline and a ring with a dot (never colour alone).
- Visible focus; full keyboard use (iPad keyboard and desktop).
- VoiceOver and Voice Control work: role and label first, the accessible name matches the visible label.
- Adding an entry can be undone (Undo covers entries only). Undo is a native button of at least 44px named for its row ("Undo socks, $15.00"); when an entry can't be undone the reason is written beside it, not hidden behind a greyed-out button. The words after an Undo go in a `role="status"` box that is on the page before the words and takes focus (the pressed button leaves with its row).
- The Move money form (From, To, How much to move?) uses native selects and a text field with visible labels, each named differently from the Add-it form's fields so a screen reader's field list and Voice Control never meet two of the same name. Every mistake is written on its own field (`aria-invalid`, linked with `aria-describedby`, an icon and words) and focus moves to the first one; a refusal or a lost connection is written in the form's `role="status"` box, which is on the page before the words and takes focus. A move writes at once, with no confirmation step: it only ever counts for the week it is made in (the form says which week), and it is reversed by moving the money back.
- The dashboard's verdict says "Nothing to judge yet" (a question mark, and the reason in words) when the bank has never been read, only dry-run pulls have worked, or no paycheck is set up (and the account is not already below zero today): it never says "okay" or "not okay" without numbers to judge by ([MR-101](./money-rules)). The balance chart's labels (the "Below zero" cross and words, and the cushion's words) are placed by a tested rule so that none sits on the balance line, the zero, cushion or today lines, or another label: a label tries its words first, then its cross alone, and is left off when even the cross has no free spot (the hatched area, the red line, the legend, the caption and the table still say the balance is below zero); at the largest text the cushion's amount stands alone or is left off, and the caption, legend and table carry the same facts. At 200% text a phone's plot is small, and the table under "Show the numbers" is the reliable way to read it.
- The Reconcile page ([The Reconcile page](./reconcile-page)) is for the admin on a wide screen. Each button is a native button of at least 44px whose name includes its item ("Still coming: Thing's manicure, Mon, Nov 23"); Drop this? is a two-step choice ("Yes, drop it" / "No, keep it") and focus lands on "No, keep it". What a press says goes into a status box that is on the page before it has words, and focus moves to that box after a press that worked (like Undo and Move money); a refused or failed "Yes, drop it" puts focus back on its "Drop this?" button. The status box and each row show a focus ring. Entries with no button sit under their own heading, "For your information". The run filter is a native radio group ("Show runs"), the history shows 25 runs and a native "Show more" button adds more (it stays on the page, focused, and says why when no more are left), the bank pulls are a real table (caption, column and row headers), and a failed pull or a dry run is marked in words and an icon, never colour alone.
- The Settings page (admin only; today the SimpleFIN connection) is one card on any screen width, with native controls only: one labelled text field ("SimpleFIN setup token", its hint read with it) and native buttons of at least 44px. Connect and Disconnect never go through a greyed-out button: a button that can't act (the encryption key isn't set up) stays focusable, `aria-disabled`, with the reason written beside it. Disconnect is a two-step choice ("Yes, disconnect" / "No, keep it") and focus lands on "No, keep it". What a press says goes into a status box that is on the page before it has words, and focus moves to that box after a press; an empty paste is said on the field itself (`aria-invalid`, an icon and words) with focus there. Every notice (connected, disconnected, each refusal, a failed call, the key states) is a banner with an icon and words, never colour alone, and the connection itself is never on screen: only "Connected" or "Not connected". Nothing animates.
- The Aliases page (admin only) is a list of stacked cards (never a table that forces sideways scrolling), with native controls only: a labelled "Find an alias" field, a form of labelled text fields, native selects and a native checkbox that is a 44px target, and native buttons of at least 44px. Each row's Edit and Remove buttons are named for the row ("Edit Graveside"). Remove is a two-step choice ("Yes, remove it" / "No, keep it") and focus lands on "No, keep it". Each form mistake is written on its own field (`aria-invalid`, linked with `aria-describedby`, an icon and words) and focus goes to the first one; a refusal from the server is written the same way. What a press says goes into a status box that is on the page before it has words, and focus moves there after a save or a removal. "What this would catch" has one short live line (its summary, `aria-live="polite"`); the lines under it are plain text with an icon and words, never colour alone. "Try a bank line" has its own status region. Nothing animates.
- The Recurring items page (admin only) is a list of stacked cards (never a table that forces sideways scrolling), with native controls only: a labelled "Find an item" field, a form of labelled text fields, native selects, native radio buttons for which way the money goes, native date fields (the platform's own picker) and a native checkbox, each a 44px target, and native buttons of at least 44px. Each row's Edit, End and Remove buttons are named for the item ("Edit Crypt insurance"). Remove is a two-step choice ("Yes, remove it" / "No, keep it") and focus lands on "No, keep it"; End opens a labelled "Last day" box and focus lands on the day. Each form mistake is written on its own field (`aria-invalid`, linked with `aria-describedby`, an icon and words) and focus goes to the first one; a refusal from the server is written the same way. What a press says goes into a status box that is on the page before it has words, and focus moves there after a save, an End or a removal. "When it falls" has one short live line (`aria-live="polite"`); the days under it are plain text. A row that needs fixing says why in words with an icon, and an ended item says "Ended" in words, never colour alone. Nothing animates.
- The "Switch page" navigation is one named `nav` landmark, with one native `<details>` menu at every width: a bordered "Menu" button (three lines and the word; Enter and Space open it, Escape closes it and returns to its button, tabbing out or a press elsewhere closes it, picking a page closes it), and the pages as links of at least 44px inside it. The page you are on is `aria-current="page"` and bold with a 2px underline, never colour alone. The menu comes from one routes table and offers only pages that exist; Reconcile, Aliases and Settings are offered to the admin only, never when the role isn't known; Reconcile, because it needs a wide screen, only from 56rem (a direct visit on a phone shows the "This screen is desktop only" card), while Aliases and Settings fit a phone and are in the Menu at every width. The header is a grid: the name, the Menu button, then the login; under 40rem the login is a full-width second row, and nothing overlaps at 320px or at large text. In the demo the login is one button, "Logged in as &lt;name&gt;", with the avatar after the name (decoration); a hidden hint says who a press switches to, focus stays on the button, and a status line says who the demo is now.
- A page that needs a wide screen (Reconcile) shows "This screen is desktop only" below 56rem, in plain words, with links to pages that fit and what to do (a computer, a tablet turned sideways, zooming out or smaller text). The line is in rem, so large text and zoom count as a narrower screen; this is chosen by CSS, so nothing flashes, and the hidden half is `display: none`, so a screen reader meets only one of them. The card keeps a visible border in forced colours and has no animation.
- The Help and Emergency pages ([Help and Emergency](./help-and-emergency)) are fixed words in named sections, at a larger text size than the other pages. They open even when the data can't be read (the words say "the admin" and a Try again button waits), and the footer links to them stay on Partner's page and the dashboard in every state, including an error.

### Content

- Plain language; no puns in verdicts, warnings, errors or screen-reader labels.
- Words before charts: every chart has the same information as text.
- Fewer things on screen at once.
