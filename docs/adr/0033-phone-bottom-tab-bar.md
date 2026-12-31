# 0033. A bottom tab bar of five icons on a phone, with the Menu as the fifth

- **Status:** Accepted (the Ask Bob tab was dropped later, see Update)
- **Date:** 2026-12-12
- **Supersedes:** only the "Menu" button in the header on a phone, from [ADR 0031](./0031-a-grouped-sidebar-replaces-the-top-menu)
  and [ADR 0032](./0032-flat-sidebar-and-account-page). What still stands there: the sidebar is a 15rem column from 74rem of the
  page's own text size and a modal panel below it; the panel's behaviour (focus in, Escape, Close, a press on the page behind,
  focus back); the flat list; the Account page; the routes table as the one source.

## Context

On a phone every page but the one you are on was behind the header's Menu button at the top, the hardest place to reach with
a thumb, and the four pages used every day (Can I spend this?, the Lynx Ledger, Savings plans, Ask Bob) took two presses each. The
owner picked the bottom tab bar from the nav research ("A3"), with icons instead of words: the research found five labelled
tabs break mid-word at 200% text and take about 17% of the screen, and the household is low vision, so the words go and the
icons carry it, done safely. The third tab was first Envelopes; the owner swapped it for Savings plans (Envelopes stays in the
Menu's panel, and the Menu marks it as the current section), so the bar's pages are the ones the household opens most.

## Decision

- **Where.** Wherever the sidebar is not permanent: below 74rem of the page's own text size, measured with the same
  `useRemWide(SIDEBAR_FROM_REM)` and container-query machinery, so 200% text on a desktop gets the bar too. From 74rem there is
  no bar and nothing changes.
- **Five tabs, icons only, in this order:** Can I spend this?, The Lynx Ledger, Savings plans, Ask Bob, Menu. The first four are
  real links (`<a>`, through `AppLink`) in one `<nav aria-label="Pages">`; the fifth is a native `<button>` named exactly
  "Menu" that opens the existing modal panel (the flat list with Dashboard and Envelopes, and the Account link). The header
  keeps the brand and the demo login and loses its Menu button. Panel behaviour is unchanged; focus returns to the Menu tab.
- **Icons never stand alone.** Every tab has its full name (exactly the page's label in the routes table) as visually hidden
  text, so a screen reader and voice control hear it. The icons are in `Icon.tsx`, drawn in rem-relative size so they grow with
  the text (1.75em, but never more than half a column, so the bar stays one row at 300% text on 320px): a wallet, an open
  ledger, a piggy bank in profile with a coin dropping into the slot on its back, a bobcat's face, and the Menu's three lines.
- **Where you are is never colour alone.** The current tab has a 4px bar on top, a heavier filled icon, a lighter background,
  bold, AND `aria-current`: `"page"` for the page itself, `"true"` for the section a page is inside (the Ledger's Search page
  marks the Ledger tab) and for the Menu while you are on a page the panel holds (Dashboard, Envelopes and one envelope's
  charges, the Account page and what it leads to, Help). `"true"`, not words added to the name, so the
  Menu button's name stays exactly "Menu" and each tab's name stays the page's label. Forced colours keep the bar and an outline
  in system colours.
- **The model is pure data.** `tab-bar.ts` (`tabBar(routes, path, role)`) says which tabs a person gets (a page that is not
  theirs is left out), their order, names, icons and which one is current; `TabBar.tsx` only draws it. Tested without a browser,
  with mutation checks on the current-tab rules.
- **The one switch for words.** `TAB_BAR_SHOWS_WORDS` in `tab-bar.ts` is `false`. Setting it to `true` draws a short word
  (Spend, Ledger, Savings, Ask Bob, Menu) under each icon (`aria-hidden`; the hidden full name stays the name) and the bar
  grows to fit. A test proves both modes, so the owner can turn the words on in one line if the icons turn out unclear, and
  anyone who needs them can have them.
- **Targets and layout.** Five equal columns (`minmax(0, 1fr)`), each at least 56px tall and a fifth of the width (64px at
  320px, so 44px wide with room to spare), one row. The bar is `position: fixed` at the bottom with
  `padding-bottom: env(safe-area-inset-bottom)` and the side insets. It is the last element in the document (focus order is DOM
  order) and outside `.shell`, whose container query contains layout and would make a fixed box fixed to the shell, not the screen.
- **The page makes room.** The bar measures itself and publishes its height as `--hb-tabbar-h` on the page while it is there;
  `.shell-page` gets that as bottom padding and `html` as `scroll-padding-block-end`, so the last thing on a page scrolls clear
  of the bar and a focused control is never hidden behind it (WCAG 2.4.11). No page has its own fixed or sticky bottom box (a test
  keeps it so); the Ledger's day bar, Ask Bob's dock, status lines and the forms' buttons are in the page's flow and ride above it.
- **The on-screen keyboard.** The bar is never hidden while a field has focus: hiding it would take it away from a hardware
  keyboard, VoiceOver and Switch Control users on a touch device, and on iOS the keyboard lifts the visual viewport, not the fixed
  bar, so the premise is weak. An on-screen keyboard may cover the bar while you type (a known limit); the page's scroll padding
  keeps a focused field clear of the bar itself.
- **Hover.** The tab's hover tint is only painted where a pointer can hover (`@media (hover: hover)`), so iOS's sticky `:hover`
  after a press never makes a tab (the Menu especially) look current.
- No animation, Increase Contrast through the tokens, hidden on paper.

## Consequences

- The four daily pages are one press away, at the thumb, on every phone-sized screen and at large text.
- The bar costs about 56px of tab plus its 1px border plus the home indicator's safe area (`env(safe-area-inset-bottom)`), so
  roughly 91-95px on a phone with a home indicator (a 34px inset or a little more): about 10-11% of an 874px screen (about 57px, 6.5%, where there is no inset), and
  the same at every text size (a little more with the words on). The page's bottom padding follows the measured height, and the
  height changes when Safari's toolbar collapses, so the padding does too. On a landscape phone (402px tall) the bar is about 14%
  (the side insets apply, the bottom one does not).
- A phone has two links to the same page (the bar's, and the panel's list). The panel is only in the page while open and the
  page behind it is inert, so a screen reader meets one at a time; tests that look for a link by name on a phone scope it to
  `Pages` or `Switch page`. The end-to-end `menuButton` helper finds the Menu in the header or the bar.
- Dashboard and Envelopes stay one press deeper (Menu, then the page). The four tabs are `TAB_ORDER` and `TAB_LOOKS` in
  `tab-bar.ts`; changing which pages get a tab is those two lines (a bar of more than five tabs would not fit at 320px).
- Alternatives left out: labelled tabs (kept as `TAB_BAR_SHOWS_WORDS`: five words break mid-word at 200% text); the avatar in
  the header (the header grows to three rows at 200% text, [ADR 0032](./0032-flat-sidebar-and-account-page)); a floating
  action button or a swipe (no keyboard or screen reader path); hiding the bar while scrolling (a control that moves is hard to
  press for a low-vision reader).

## Update

The Ask Bob page was removed: Bob is the box at the top of Can I spend this? and three other pages, so a page of his own did the
same job twice. The bar now has three page tabs (Can I spend this?, the Lynx Ledger, Goals) and the Menu. The old `/bob` address
redirects to Can I spend this?.
