# Design research for the page redesigns

What good design looks like for a household budget app, and what that means for Aliases, Money movements, Recurring,
Settings, the menu and the dashboard grid. Read this before restyling a page. It is advice, not a rule: a rule that
comes out of it goes into [Accessibility](./accessibility), an ADR or a money rule.

## How to read it

- **Findings (F1, F2, ...)** say what a source says, in one line, with its address. **Recommendations (R1, R2, ...)**
  say what Budget Bob should do and name the findings they follow.
- **How the sources were checked.** The build box could not open w3.org, nngroup.com, design-system.service.gov.uk,
  carbondesignsystem.com or most vendor sites (the network blocks them). Everything below comes from **search-result
  excerpts of those pages**, not from reading the full page. Each finding is tagged:
  - **[P]** the excerpt came from the primary page (the standard or the design system itself).
  - **[V]** a product's own help or marketing page (how an app behaves, not proof it works well).
  - **[S]** a secondary source (a university guide, a forum, another design system): a hint, not evidence.
  - In sections 8 and 9 only, **[V]** instead means "the vendor's own page, read in full" and **[S]** means "a snippet or a
    restated earlier finding". Each finding there says which.
- Numbers that only a secondary source gave (such as "37% faster") are left out. A list of what could not be
  verified is at the end.
- Data in examples is the fictional Addams household.

## 1. Personal-finance and budgeting UX

- **F1 [V]** YNAB has you review each imported transaction before it counts as settled ("approve"), and offers bulk
  actions for approving and categorizing many at once. Imported items match hand-typed ones when the amount is the
  same and the dates are within ten days; two imported items cannot be matched with each other.
  <https://support.ynab.com/en_us/approving-and-matching-transactions-a-guide-ByYNZaQ1i.md>,
  <https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo.md>
  Takeaway: a "needs a look" state plus a bulk way to clear it is the normal answer to bank noise.
- **F2 [V]** Monarch finds recurring items by scanning synced transactions, lets you add them by hand, and shows a
  month as a list or a calendar. Its calendar uses colour for paid, paid at a different amount and upcoming.
  <https://www.monarchmoney.com/whats-new/track-recurring-bills-and-subscriptions>
  Takeaway: "paid / different amount / upcoming" is the useful state set; colour alone is not enough for ours.
- **F3 [V]** Monarch's help says a recurring merchant can be tracked under only one type, so mixed charges from one
  merchant are hard to separate. <https://help.monarch.com/hc/en-us/articles/4890751141908>
  Takeaway: type the item (bill, income, transfer), not the merchant.
- **F4 [V]** Lunch Money links a transaction to a recurring item by the item's rules, locks the payee and category of
  a linked transaction (edit the item instead), and users asked for more detail when merging with an existing item.
  <https://support.lunchmoney.app/finances/recurring-items/recurring-transactions>
  Takeaway: one place owns the name and category; show what a "merge" will change before it happens.
- **F5 [V]** Copilot's recurring view splits "paid so far" from "still to go" this month, and shows upcoming ones on
  the dashboard. <https://help.copilot.money/en/articles/11780342-copilot-money-for-web>
  Takeaway: a this-month strip (paid, still to come) is what people look for first.
- **F6 [V]** Simplifi lists all recurring bills and subscriptions in one list, lets you flag ones to cancel, and
  starts its plan from income minus bills. <https://www.quicken.com/personal-finance/budget>
  Takeaway: a subscriptions total and a "left after bills" line are standard in this kind of app.
- **F7 [V]** Monarch rules match on merchant name ("is exactly" or "contains") and amount, and rename, recategorize,
  tag or hide; they run on new, non-pending transactions; a Preview tab shows what a rule would change.
  <https://help.monarch.com/hc/en-us/articles/360048393372>
  Takeaway: preview-before-save is the proven rule-editing pattern; our "What this would catch" already does it.
  Monarch's help does not say how conflicting rules are ordered, and users ask to see which rule changed a line.
- **F8 [S]** Actual Budget runs rules in three stages (pre, default, post), which a maintainer mentions in an issue.
  <https://github.com/actualbudget/actual/issues/2379>
  Takeaway: apps with many rules grow ordering stages. Ours avoids that with fixed precedence (see R8).
- **F9 [S]** Mint's closing showed that users lost budgeting and custom categories most; the reporting names no UX
  cause. <https://www.nerdwallet.com/article/finance/mint-app-closing-what-it-means-how-to-pick-a-new-budget-service>
  Takeaway: weak evidence; the one lesson is that data export and plain, stable budgeting beat extras.
- **F10 [S]** Colour-blind users ask apps to show a sign, not only red and green; Copilot users requested exactly
  that, and a Monzo thread proposes "+" and "-" because colour cannot be the only carrier.
  <https://feedback.copilot.money/feature-requests/p/accessibility-for-color-blind>,
  <https://community.monzo.com/t/money-take-from-account-to-show-as-a-negative-value/88915>
  Takeaway: the sign is the carrier, colour is the extra. This is already the app's money rule.
- **F11 [P]** WCAG 1.4.1 (Use of Color) says colour is not the only way to convey information; 1.4.11 requires 3:1
  for UI parts and state indicators. <https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast>

## 2. Dashboards and dense layouts

- **F12 [V]** Atlassian dashboards show widget controls (edit, change width, duplicate, delete) in a widget's top
  right corner **on hover**, let rows be small, medium or large, and reflow widgets when the column count changes.
  <https://support.atlassian.com/platform-experiences/docs/customize-your-dashboard-layout/>,
  <https://support.atlassian.com/platform-experiences/docs/manage-widgets-on-a-dashboard/>
  Takeaway: width and height as a few named sizes works; hover-only controls do not work for touch or keyboard.
- **F13 [S]** Dashboard guides agree on few, answer-first tiles (one source says 5 to 9 KPIs, a rule of thumb, not
  research) and on tailoring to the audience. <https://community.qlik.com/t5/Design/Pre-attentive-processing-for-Dashboard-design/ba-p/1468975>
  Takeaway: lead with the one verdict, keep the rest few.
- **F14 [P]** NN/g says an empty container with no explanation lowers confidence; an empty state should say what the
  space is for, report status and point at the next task. This applies to a blank customizable dashboard.
  <https://www.nngroup.com/articles/empty-state-interface-design/>

## 3. Dark mode

- **F15 [P]** Material's dark theme uses dark grey, not black, to show elevation; body text on a dark surface can
  reach at least 15.8:1; primary colours are desaturated so they pass AA at every elevation.
  <https://m2.material.io/design/color/dark-theme>
- **F16 [P]** Material 3 replaced shadow-and-overlay elevation with tone-based surface roles (surface, container,
  container highest), no longer tied to elevation. <https://material.io/blog/tone-based-surface-color-m3>
  Takeaway: a few stepped surfaces plus an outline carry depth; no shadows needed.
- **F17 [S]** A university accessibility guide warns that light-on-dark can be harder for low-vision readers and that
  off-white text reduces glare. <https://www.umflint.edu/accessibility/dark-mode/>
  Takeaway: soft off-white, never pure white, and keep contrast high, not maximal.

## 4. Navigation: grouping a long menu

- **F18 [P]** NN/g: mega menus suit many options because their **grouping** makes them scannable; groups should
  follow users' mental models (card sorting), and a menu cannot fix a confusing hierarchy.
  <https://www.nngroup.com/articles/mega-menus-work-well/> (the card-sorting line is from a secondary summary)
- **F19 [P]** NN/g: hidden navigation (a hamburger) is found less often and later than visible navigation; the effect
  is smaller on mobile than on desktop and varies by site. Keep it visible when you can.
  <https://www.nngroup.com/articles/hamburger-menus/>, <https://www.nngroup.com/articles/find-navigation-mobile-even-hamburger/>
- **F20 [P]** Apple's tab bar: about three to five tabs on iPhone; an overflow "More" tab makes hidden items harder
  to reach and notice; don't hide or disable tabs because their content is empty.
  <https://developer.apple.com/design/human-interface-guidelines/tab-bars> (SAP's iOS guide says at most five in
  compact width, six in regular: <https://www.sap.com/design-system/fiori-design-ios/v25-4/components/navigation-and-search/tab-bar/usage>)
- **F21 [P]** ARIA Authoring Practices: site navigation that opens a list is a **disclosure**, a button with
  `aria-expanded` that shows links, not `role="menu"`, which needs keyboard behaviour site navigation does not have.
  <https://www.w3.org/WAI/ARIA/apg/example-index/disclosure/disclosure-navigation.html>
- **F22 [P]** Material 3: a navigation bar fits two to five core destinations on a compact window; a drawer is for
  five or more; side sheets are modal on a phone and can sit beside the page on a tablet or desktop.
  <https://material.io/components/sheets-side> (excerpts via third parties; Material 3 Expressive is replacing the
  drawer with a rail)
- **F23 [S]** Design systems put the avatar menu at the far end of the header, with who is signed in, Account,
  Settings and Sign out, hide items you cannot use instead of greying them, and avoid using it as site navigation.
  <https://www.sap.com/design-system/fiori-design-web/v1-148/ui-elements/user-menu/usage>
- **F24 [S]** University and agency guides agree on about 5 to 7 top-level items with related pages under a heading.
  <https://carleton.ca/cutheme-docs/intermediate-training/intermediate-training-module-4-site-organization/menu-best-practices/>
  (a rule of thumb, no study behind it in what I could see)

## 5. Admin, settings and list-editing pages

- **F25 [P]** Carbon's data table has a toolbar for search and the primary action; when rows are selected a
  **batch-action bar** appears; search is closed by default under the title. (The selection threshold differs between
  versions.) <https://carbondesignsystem.com/components/data-table/usage/>
- **F26 [P]** Polaris' index table uses checkboxes for bulk selection and only recommends hiding bulk actions below
  490px; a Shopify forum reply admits the newer mobile list has no native selection plus bulk pattern.
  <https://polaris-react.shopify.com/components/tables/index-table>
- **F27 [P]** NN/g's three bulk-action rules: a Select all, a contextual action bar, and clear feedback with undo.
  <https://www.nngroup.com/videos/bulk-actions-design-guidelines/> Elastic EUI: show only the count until something is
  selected. <https://eui.elastic.co/docs/patterns/tables/table-selection/>
- **F28 [P]** GOV.UK Check answers: each answer is a summary-list row (key, value, **Change** link) and the link has
  hidden text naming the field. <https://design-system.service.gov.uk/patterns/check-answers>
  The "add to a list" pattern puts Change and Remove on each item and asks before removing.
  <https://design-patterns.service.justice.gov.uk/patterns/add-to-a-list>
- **F29 [P]** GOV.UK error summary: on any validation error, move focus to a summary headed "There is a problem",
  with a link to each field; each message also sits on its field, linked with `aria-describedby`; show the summary
  even for one error. <https://design-system.service.gov.uk/components/error-summary>
- **F30 [P]** NN/g on empty states in complex apps: say what it is for, show status, give a direct path to the key task.
  <https://www.nngroup.com/videos/empty-states-in-application-design-guidelines/>
- **F31 [S]** GNOME's guidelines prefer undo to a confirmation dialog for reversible actions (people click through
  confirmations) and keep confirmation for what cannot be undone.
  <https://developer.gnome.org/hig/patterns/feedback/dialogs.html>
- **F32 [S]** Morningstar's guide: scroll sideways for comparison data (pin the first column); stacked cards for
  records read one at a time. <https://designsystem.morningstar.com/legacy/v/2.29.0/ux-patterns/responsive-data-tables.html>
- **F33 [V]** YNAB treats a duplicate as two items to **match or reject**, not delete blindly: a cleared item
  replaces a matched pending one. (Nothing found on a "not a duplicate" mark in any app.)
  <https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo.md>

## 6. Accessibility-first: drag, targets, resize

- **F34 [P]** WCAG 2.2 SC 2.5.7 Dragging Movements: anything done by dragging must also work with a single pointer
  without dragging, unless dragging is essential; keyboard support is judged separately, so a key alternative does
  **not** satisfy it. Click-then-click or up and down buttons are accepted alternatives.
  <https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements>
- **F35 [P]** SC 2.5.8 Target Size (Minimum): 24 by 24 CSS px, with exceptions for spacing (a 24px circle on each
  small target must not touch another), inline text, equivalent controls and the browser's own controls.
  <https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html> Apple's HIG default is 44 by 44 points
  (forum quote, [S]): <https://developer.apple.com/forums/thread/687200>
- **F36 [S]** Reorder lists are accepted when a keyboard way exists (up and down buttons, or Alt+Up and Alt+Down on a
  focused row); a pointer-only drag locks people out. <https://webaim.org/discussion/mail_message?id=48471>
- **F37 [P]** ARIA Authoring Practices, window splitter: a focusable `role="separator"` resized with arrow keys,
  Home and End for min and max, Enter to collapse; value is the primary pane's size as a percentage (details from
  third-party copies of the pattern). <https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter>

## 7. Low vision: contrast, zoom and forced colours

Added 2026-12-06 for low-vision support. Tags as above; **[P-snip]** means a primary page seen only as a
search excerpt (the build box still cannot open w3.org, developer.apple.com or most vendor sites; the two MDN pages
were read in full).

- **F38 [P]** MDN `prefers-contrast` has four values: `more`, `less`, `custom` and `no-preference`. `custom` matches
  the palette of a user in `forced-colors: active`. Its example swaps a dashed outline for a solid one under `more`.
  <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-contrast>
  Takeaway: under `more`, make edges and states stronger, not only text.
- **F39 [P]** MDN `forced-colors`: `box-shadow` and `text-shadow` become none, non-URL `background-image` becomes
  none, and colours follow native element semantics (a `div` with `role="button"` does not get `ButtonText`). Authors
  should make small tweaks, not a separate design.
  <https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors>
  Takeaway: depth and state need real borders and words, never shadows or fills alone.
- **F40 [P-snip]** Firefox: `prefers-contrast: more` matches when macOS Increase Contrast is on, or when forced colours
  have a ratio above 7:1; the spec sets no cut-off, so browsers choose. <https://hacks.mozilla.org/2020/07/adding-prefers-contrast-to-firefox/>
- **F41 [P-snip]** Apple HIG, Accessibility: use WCAG AA as a guide (4.5:1 for text up to 17pt), offer a higher
  contrast scheme when Increase Contrast is on, and check both appearances.
  <https://developer.apple.com/design/human-interface-guidelines/accessibility>
  Takeaway: AA is the floor in the default palette; Increase Contrast should go clearly beyond it.
- **F42 [P-snip]** WCAG 1.4.10 Reflow: no two-dimensional scrolling at 320 CSS px wide (1280px at 400% zoom), except
  for content that needs a two-dimensional layout such as data tables. <https://www.w3.org/WAI/WCAG22/Understanding/reflow>
  Takeaway: do not lean on the table exception for simple lists.
- **F43 [P-snip]** WCAG 1.4.12 Text Spacing: nothing may be lost when line height is 1.5, paragraph spacing 2x, letter
  spacing 0.12 and word spacing 0.16 (times the font size). Fixed-height rows and clipped labels are the usual failures.
  <https://www.w3.org/WAI/WCAG22/Understanding/text-spacing>
- **F44 [P-snip]** WCAG 1.4.4 Resize Text: text must reach 200% without assistive technology and without loss; beyond
  that, page zoom does the job. <https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html>
- **F45 [P-snip]** Carbon status indicators use distinct shapes plus colour, and the icon variant adds a label.
  <https://www.carbondesignsystem.com/patterns/status-indicator-pattern>
- **WCAG 1.4.6 (Contrast, Enhanced)** asks for 7:1 for text. It is level AAA, so Budget Bob does not claim it, but the
  Increase Contrast palette now meets it for text (R34). (Cited from memory of the standard; not fetched.)

## 8. Many settings: a list of sections that open

Why Settings is a short list of sections, each opening to its own compact rows, and not one long page of cards. This
subsection has its own tags, because the build box could reach only some sites this time: **[V]** the source page was read
(fetched) in full for this subsection; **[S]** a search-result excerpt only (the page itself was blocked, so re-read it
before quoting it in an ADR). The nngroup.com, w3.org, design-system.service.gov.uk and learn.microsoft.com hosts could not be
opened.

- **F46 [V]** Apple HIG, Lists and tables: "iOS Settings uses a hierarchy of lists to help people choose options"; to let
  people drill into a row's subviews use a **disclosure indicator** (a chevron at the row's end), and an info button "doesn't
  support navigation". <https://developer.apple.com/design/human-interface-guidelines/lists-and-tables>
- **F47 [V]** Same page: "If each item consists of a large amount of text, consider alternatives that help you avoid displaying
  over-large table rows. For example, you could list item titles only, letting people choose an item to reveal its content in a
  detail view." Also "Keep item text succinct" and, for a table that navigates a hierarchy, keep the selected row highlighted
  "to clarify the path people are taking".
- **F48 [V]** Android design, Settings pattern: "Group settings in smaller relevant groups"; "For 15 or more settings, group
  related settings under a subscreen"; subscreens are reached through a settings overview; "the label of the setting that opens
  a group must match the subscreen title"; add search for complex hierarchies; "If a setting requires a longer explanation, add
  a description on a second screen". Settings are "a manageable number of options".
  <https://developer.android.com/design/ui/mobile/guides/patterns/settings>
- **F49 [V]** Same page, Adaptive layout: use the list-detail layout, "the settings overview provides the primary list, while
  subsequent subscreens adapt to detail panes", and do not let a single pane stretch to full width.
- **F50 [V]** Android canonical list-detail layout: expanded widths show list and detail side by side and a selection updates the
  detail pane; compact widths show "either the list or the detail", the detail replaces the list and Back returns to it; on a
  resize the open item is kept, and a widened list "indicates that the item corresponding to the content in the detail pane is
  selected". <https://developer.android.com/develop/adaptive-apps/guides/canonical-layouts>
- **F51 [V]** Same Android settings page, Write for settings: labels should not be generic verbs ("Set, Change, Edit ...") or
  repeat the section title. (Budget Bob's per-row button says "Change" but is named for the setting, "Change cushion", F28.)
- **F52 [S]** W3C ARIA Authoring Practices, disclosure: a control (role button, `aria-expanded`, optional `aria-controls`)
  shows or hides a section of content; Enter and Space toggle it. A section list that swaps whole views is navigation, not a
  disclosure, so its buttons carry no `aria-expanded`; `aria-current` marks the open one beside the list.
  <https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/>
- **F53 [S]** WCAG 2.2 SC 1.4.10 Reflow: vertical-scrolling content must work at 320 CSS px wide (a 1280px window at 400%)
  without two-dimensional scrolling. A short list and one section at a time keep each screen's height small when text is
  enlarged. <https://www.w3.org/WAI/WCAG22/Understanding/reflow>
- **F54 [S]** GOV.UK Details component: do not hide information most users need; details fit content only some people need,
  and a series of questions belongs on separate pages. NN/g's progressive-disclosure article (search excerpt only) says the
  approach suits applications with many options when secondary items move to a secondary area.
  <https://design-system.service.gov.uk/components/details/> <https://www.nngroup.com/articles/progressive-disclosure/>

- **R36. Settings is a short list of sections; a section opens to its rows (supersedes the "native fold, open on the first one"
  of R21).** Twenty-three settings are well past the 15 that Android's pattern says to move to subscreens (F48), and Apple
  lists titles and lets a person open one (F46, F47). Each list line is the section's name, a chevron and one line of what is in
  it ("Cushion: $500.00, Escrow: $1,500.00 and 4 more"), and the button's own words are its accessible name. Keep the risky
  section last (R23) and Find a setting on the list (F48).
- **R37. One rendering at a time, by width.** Below 56rem the list and one open section are separate views (the section is a
  page with a Back button that returns to the list with focus on its button); from 56rem the list is a column and the open section
  sits beside it, the first open, the open one marked by an outline and `aria-current` (F49, F50, F46). Never both renderings in
  the page.
- **R38. A section is not a disclosure.** Use native buttons with no `aria-expanded` for a list that swaps views, and keep the
  native `<details>` fold for the one place that is a true disclosure, a row's "What it does, and history" (F52, F54: that
  content is for people who want it).
- **R39. Rows are short: name, value, one Change button.** The paragraph moves into the row's fold (F47) so a row stays one
  line plus a button; a waiting change, its Edit and Remove, and the form stay in the row, so nothing that was on the page is
  lost. Keep "Change" named for its setting (F51, F28).
- **R40. Check it at 320px and at 200% and 300% text** (F53): the list, one section and a section with a form open must not
  scroll sideways; the first screen holds the heading, Find and the first sections (R33).

## 9. List first, with the editor beside it or over it

These four were read in full from the vendors' own pages, which is why they are tagged **[V]** here: this section was
checked with the page text open, not from search excerpts. Apple's pages were read from the JSON that serves
developer.apple.com, the Android page from its HTML, MDN through the MDN documentation tool.

- **F62 [V] (read in full)** Android's list-detail layout: one pane lists items, another shows the item chosen from
  the list. "In large windows, the list and detail panes appear side by side. In small windows, only one pane is
  visible at a time, switching as users navigate."
  <https://developer.android.com/develop/ui/compose/layouts/adaptive/list-detail>
- **F63 [V] (read in full)** Apple, Split views: selecting an item in the primary pane shows its content in the
  secondary pane. Use a split view in a regular, not a compact, environment: on an iPhone in portrait it is
  hard to show several panes without wrapping or truncating the content. Ensure it is possible to navigate between
  the panes in a logical way at every width. <https://developer.apple.com/design/human-interface-guidelines/split-views>
- **F64 [V] (read in full)** Apple, Lists and tables: row-based text is easy to scan; keep item text succinct so
  rows stay comfortable; "if each item consists of a large amount of text, consider ... list item titles only, letting
  people choose an item to reveal its content in a detail view"; highlight the selected row persistently when the
  table helps people navigate. <https://developer.apple.com/design/human-interface-guidelines/lists-and-tables>
- **F65 [V] (read in full)** MDN, `<summary>`: the content of the `<details>` is the summary's accessible
  description; `display: list-item` is the default, which is what draws the disclosure triangle. A heading placed
  inside `<summary>` can lose its role: "Some still assign it a default button role, which removes all roles from its
  children", so test on several platforms. <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/summary>
- **F66 [S] (earlier finding, restated)** F42 (Reflow, WCAG 1.4.10) still sets the limit: at a 320 CSS pixel width
  (400% zoom of a 1280px window) nothing may scroll sideways, so a side panel cannot keep two columns at that width.
  The panel therefore must drop under, or over, the list; it can never be a second column on a phone.

## What we already do right

- **One money rule**: out is red with a real minus, in is green with no sign, plus hidden "Money out / in" words
  (F10, F11). Colours are desaturated and checked at 4.5:1 or more.
- **Dark done like the research says**: charcoal `#16181d`, softened off-white text, one raised surface, outlined
  cards at 3:1, no shadows, Increase Contrast and forced colours handled (F15, F16, F17).
- **Preview before save**: "What this would catch", "If you save", "Also apply to N earlier entries?" and "Try a bank
  line" (F7). Few apps have this; keep it.
- **Counts that cover the whole list** and "needs fixing" lines that a filter cannot hide.
- **Errors on the field**, linked with `aria-describedby`, focus on the first one, plus a status box announced
  before it has words (F29, in part).
- **Targets of 44px or more**, native controls, visible labels, no animation (F35).
- **Drag is only a shortcut**: the dashboard's Move up and Move down buttons and the Ledger's keys and form
  ([ADR 0023](./adr/0023-moving-by-drag-and-key)) follow F34 and F36.
- **Disclosure navigation** with a native `<details>` and Escape (F21), and a Manage group (F18) from the avatar-menu work.
- **Words for state**: Ended, Needs fixing, Heads up, Locked, always with an icon; nothing is colour-only.
- **Two-step Remove with focus on the safe answer**, and Undo for entries (F31).
- **Disabled-with-reason**: a button that can't act stays focusable and says why beside it.
- **Reconcile fits a phone** (it said "desktop only" at first; the admin needs it on an iPhone to report a failed pull).

## What this means for Budget Bob

### The menu (answers the question "do we need categories?")

The app's menu differs from R1 to R4 below: see [ADR 0033](./adr/0033-phone-bottom-tab-bar) (the phone tab bar) and
[ADR 0052](./adr/0052-hub-menu) (the hubs).

- **R1. Yes, group, but only one level.** The admin has about eleven destinations (Dashboard, Can I spend this?, the
  Ledger, Envelopes, Reconcile, Aliases, Cards, Recurring, Money movements, Settings, Account). That is past the 5 to 7
  that guides suggest and past the 5 of a tab bar, but far from mega-menu size. A flat list of 11 is too long; a
  second level of categories inside the groups would be too much. One group of the four to five editors is right.
  (F18, F20, F22, F24)
- **R2. The thread's approach (PR 163: avatar menu, a Manage group of Aliases, Cards, Recurring and Money movements, a
  bar from 56rem and a hamburger below) matches the research.** It is a disclosure, not `role="menu"` (F21); the
  avatar holds the person (F23); five visible entries and one group (F24); the group is a written heading on a phone, so
  nothing is two presses deep. Keep it. Three small checks:
  - Name the group for the job, not the verb, if people stall on "Manage". Test with the two real users before changing.
  - **Settings** is household-wide and admin-only, not personal. F23 says an avatar menu is for the person (Account, Log
    out). Prefer Settings **inside Manage** (five items), leaving Account and Log out under the avatar. Say it on the
    PR; do not block on it.
  - Reconcile stays top level for the admin: it is a daily job (F19, hidden items are found later).
- **R3. Members have three pages**, so their menu is already short. Do not give them a group. Hide, never grey, what
  they cannot open (F23).
- **R4. A bottom tab bar for phones is a later option, not now.** F20 and F22 favour three to five visible tabs on a
  phone and F19 says a hamburger hides the pages. A member has exactly three (Can I spend this?, the Ledger,
  Envelopes) and fits a tab bar. But the owner chose one hamburger at every width on 2026-12-01 and the avatar work
  is in flight; revisit after real use shows the menu is not found.

### Shared patterns for the four editor pages

- **R5. One list pattern, two renderings.** From 56rem a real `<table>` (caption, column headers, sort on the key
  column) for comparison across rows; below it a compact list. Today each row is a tall stack of label and value pairs
  (the Aliases row needs most of a phone screen). Use the two-line row: **line 1** the main words, **line 2** the key
  facts (envelope, owner, next date), then chips for "Needs fixing". Details open on Edit. Render only one at a time
  with the existing `useMatchMedia`, as the nav does, so a screen reader never meets both. (F32, F28, F26)
- **R6. Edit beside the list on wide screens, in its own view on a phone.** From 56rem, Add or Edit opens a side panel
  (a standard side sheet that sits beside the list, F22) so the list and "What this would catch" are visible together;
  on a phone it is the page's form, as now. Keep the form a normal in-page region with a heading, not a modal. Focus
  goes to the panel's heading; Close returns focus to the row's Edit. (F22, F28)
- **R7. Search, then filter chips, then Add.** Keep the labelled "Find ..." field first (F25 closed-by-default search
  does not suit a short list; our lists are short, so keep it open). Add a native radio group "Show: All | Needs fixing |
  Ended" (a filter must never hide a problem: keep the whole-list count). One primary button per page.
- **R8. Do not add manual ordering to the rules.** Aliases and money movements are not an ordered list: the longest
  alias wins, a money movement always beats an alias, a tie guesses nothing (docs). That is easier to reason about than
  stages (F8) or unexplained order (F7). Show the precedence in words in the row ("Wins 2 of 12 recent lines", "A money
  movement wins"), and so no drag reorder is needed here. The drag and keyboard duties of F34 then do not arise.
- **R9. Bulk actions only where a job needs them, and only in a Select mode.** Candidates: remove or end several rows,
  fix every "same words" row. A button "Select" shows checkboxes (44px) and a bar with the count, the action and Cancel;
  when nothing is selected show only the count (F25, F27). Say the result in the status box and offer Undo (F27).
  On a phone the bar sits above the list, not floating (F26: no native mobile pattern, so keep it simple).
- **R10. Undo for what can be reversed, two steps for what cannot.** Removing an alias, movement or recurring item only
  archives it. Make that an immediate Remove with Undo and a "Show removed" fold with **Restore**; keep "Yes, remove
  it / No, keep it" (focus on the safe answer) for anything that deletes for good. Needs a restore path in the API
  first, so it is a later PR. (F31, F27)
- **R11. Empty states do three jobs.** Say what the page is for, say why it is empty, give one button. Example: "No
  aliases yet. An alias tells Budget Bob that 'Graveside' on a bank line means Graveside Grocer. [Add an alias]". A
  filtered-to-nothing state is different and says so ("No match. Clear the search."). A problem state ("2 need
  fixing") links to the rows. Bob (`bob-hello`, `bob-oops`) may be the picture, never the only message. (F30, F14)
- **R12. When two or more fields are wrong, add a GOV.UK-style error summary.** "There is a problem" at the top of the
  form, one link per field, focus on the summary; with one error keep today's focus on the field. The field messages
  stay. (F29)
- **R13. Name every Change and Remove for its row, as now**, and show a row's facts as a summary list (key, value) in
  the open details, so Voice Control and screen readers get the same words. (F28)

### Aliases and Money movements

- **R14. Merge them into one page, "Bank words", with a filter "Merchants | Money movements | Cards".** They share
  everything: a Match, a result, a preview, a precedence story, and a "Try a bank line" box that each page repeats.
  The docs already say a money movement beats an alias and the pages warn about overlap, which is a sign that
  they are one list seen from two sides. One page shrinks the Manage group to Bank words, Recurring and Settings and
  gives one "Try a bank line" that says which of card, movement or alias won, in order. Keep the two forms (their
  fields differ). This is a judgement from the app's own docs and F7 and F8, not a finding from a source: check that the
  admin thinks of them as one thing before merging. If not, keep two pages with the shared list pattern (R5 to R13).
- **R15. Lead the page with "Try a bank line"** (F7's preview idea), collapsed to one field and a button on a phone;
  the result is a short sentence: "Bank line wins as Alias: Graveside Grocer, Groceries". Today it sits at the bottom.
- **R16. Row content.** Aliases: Match, then "Graveside Grocer · Groceries · household"; chips for Card payment and
  Needs fixing. Money movements: Match, then "In: Savings out Out: Mortgage payback"; allowance shows the person.
  Amounts and signs go through the shared money formatter.

### Aliases: list first, edit panel second

This replaces R15 for Aliases. R15 led the page with "Try a bank line"; the page now leads with the list (R46),
because the list is the page's job and Try a bank line is a check on it.

- **R46. List first, one compact row per alias, with a plain Edit button on the row.** Row: the match words, then one
  line of envelope, owner and short status words ("Needs fixing", "Card payment"). Long text stays in the editor and
  the rows stay short. A phone shows about a dozen rows before scrolling instead of three. (F64, F62, R5)
- **R47. Edit opens a panel, never a new page.** From 56rem it sits under the list (56 to 70rem) or beside it (from
  70rem), so the list stays visible and the selected row stays marked; on a phone it covers the list, with a **Back
  to the list** button at the top and Cancel at the bottom, and the list is hidden, not removed, so a search the admin
  typed is still there on Back. This follows how Android and Apple switch from two panes to one and keeps R6. (F62,
  F63, F66)
- **R48. Never two columns at a narrow width.** The cover applies below 56rem, which includes 200% and 300% zoom on a
  phone, where the viewport is 201 and 134 CSS pixels wide. Both are checked for sideways scroll, also with
  `prefers-contrast: more`. (F66, F42)
- **R49. "Try a bank line" moves below the list into a labelled fold.** It is a check, not the main task. The fold's
  heading stays outside the `<summary>` (the summary holds its own short words), so no browser can drop the heading
  role; the fold opens by itself once the admin has typed a line or a result is showing, so a result is never hidden.
  The summary keeps the browser's own triangle and a 44px height. (F65, R15)
- **R50. One Remove, inside the editor.** Remove leaves the rows (they are Edit-only) and sits at the foot of the
  open form with the same two-step "Yes, remove it / No, keep it", focus on the safe answer. It cannot be tapped by
  mistake while scanning a list. (F64, R10)
- **R51. Heading levels follow the cover.** When the form covers the list its heading is the page's second level and
  the form's sections sit under it; beside the list it keeps today's levels. Both pass the axe heading-order check.

### Recurring

- **R17. Type the items and group the list by type**: **Money out** (fixed, variable bill, flex), **Money in**
  (income, paychecks) and **Transfers**. Each group has its own heading, count and monthly total, worked out in core from
  the schedule (a weekly item counts 52 weeks over 12 months, and so on), as integer cents. At the top, a **this month**
  strip: paid so far, still to come, left after bills (F2, F5, F6). A "subscription" is a **tag on a bill**, not a new
  kind, until the admin asks for it (F3: type the item, not the merchant); the group total is then "Subscriptions
  per month". If a new kind is wanted it needs a core change and an MR number first.
- **R18. Sort by next date inside a group**, with the next date in words ("Dec 20, in 2 weeks") and a status in words
  (running, starts later, ended), never colour-only (F2: colour alone is not enough for us). Ended items stay behind the
  "Show ended items" fold.
- **R19. Say what a merge or a change will do before it happens**: the existing "If you save" sentence stays, and a
  new "Same name as another item" problem offers **Edit** and **End this one**, not a silent merge (F4).
- **R20. "Not a duplicate" belongs to entries, not to rules.** Nothing in the app marks two entries as intentionally
  alike, and no source describes such a mark (F33 is the closest). Put it on **Reconcile**: a "Might be the same
  charge" group shows the two entries side by side (day, amount, words, where each came from) with **Same charge,
  merge** and **Not a duplicate**; the second remembers the pair so it is never asked again, with Undo. YNAB's own
  rule (same amount, within ten days, two imported items never match) is a sensible starting test (F1). It needs core
  and a table first, so it is a proposal for a later PR.

### Recurring: Upcoming first, then All items (F55 to F61, R41 to R45)

How these were read: **[V]** means the page was read in full in this build session; **[S]** means only a search-result excerpt
was seen (the network blocked w3.org, nngroup.com and the vendors' help sites, so the tags above (P, V, S) do not apply here;
re-read each [S] page before quoting it in an ADR).

- **F55 [V]** Apple HIG, segmented controls: use one for "closely related choices that affect an object, state, or view"; it
  shows the chosen choice at a glance. On iOS, use it "to switch between closely related subviews", and a tab bar for
  completely separate sections. Aim for no more than about five segments on iPhone, with nouns or noun phrases as labels
  ("Upcoming", "All items"). <https://developer.apple.com/design/human-interface-guidelines/segmented-controls>
- **F56 [S]** W3C ARIA Authoring Practices, tabs: `tablist`, `tab` and `tabpanel` roles; Left and Right move between tabs,
  Tab leaves the tab list for the panel; activating on focus is optional. A tab needs script to keep `aria-selected` and
  the roving tabindex right. A native radio group already gives the arrow keys, one stop in the Tab order and "1 of 2,
  selected" to a screen reader, so it is the lower-risk switch for two views of one list.
  <https://www.w3.org/WAI/ARIA/apg/patterns/tabs/>
- **F57 [S]** NN/g, "Tabs, Used Right" (the summary only; the 12 guidelines were not seen), and secondary write-ups of it: tabs
  suit parallel, related views with a short, stable set of short labels; they should look like tabs and show which one
  is current. Not for unrelated destinations. <https://www.nngroup.com/videos/tabs-used-right/>
- **F58 [S]** WCAG 2.2 SC 1.4.10 Reflow: content must work at 320 CSS px wide (vertical scrolling) without two-dimensional
  scrolling, except where two-dimensional layout is essential (a data table, a map); 320px is 1280px at 400% zoom.
  A list of rows reflows; seven narrow calendar columns would not. <https://www.w3.org/WAI/WCAG22/Understanding/reflow>
- **F59 [S]** Copilot's Recurrings tab splits the month into paid and left to pay, with later and archived items
  apart, and the web app has an "Expected this month" section; the dashboard has an "Upcoming" section. Dates first, then
  the full list. <https://help.copilot.money/en/articles/9778259-recurrings-tab-overview>
- **F60 [S]** Simplifi's Bills & Income has an Overview (a calendar and a Reminders list of what is upcoming, with Past Due
  apart) and a separate All Series tab where each recurring series is viewed and edited, paused or deleted.
  <https://support.simplifi.quicken.com/en/articles/4109588-using-the-bills-income-section>
- **F61 [S]** YNAB shows scheduled transactions in a collapsible Scheduled section at the top of the register, "to see what
  expenses are coming up", and lets a person view, edit, delete or "Enter Now" a single one or all future repeating ones.
  <https://support.ynab.com/en_us/scheduled-transactions-a-guide-BygrAIFA9>

- **R41. Open on what is due, keep the whole list one choice away** (F59, F60, F61). The page opens on **Upcoming**: every time
  an item falls in the next 30 days, filed under "Within a week", "In 1 to 2 weeks" and "In 2 to 4 weeks", with the day
  and how far off it is in words. **All items** is the list for managing (grouped by type, with Find and Show). Upcoming
  answers "what is due soon"; All items answers "what do I have". The 30 days and the three headings are core's
  (MR-172), not the page's.
- **R42. Edit is a button with the word on it, on every item in both views** (F60, F61, F35). A mockup that hid Edit behind a
  tap on the row gave no sign that a row could be changed, so each row and each upcoming line has a visible **Edit**
  button of 44px or more, named for its item ("Edit Crypt insurance, Fri, Dec 4"); it opens the same form. End and
  Remove stay in that form, under it, with the existing questions first (R19, F31). **Add an item** is one button near the
  top, beside the view choice, in both views.
- **R43. Switch views with a native radio group named "View", not ARIA tabs** (F55, F56, F57). Two views of one list are
  segments, not separate sections; the radio group has the keys and the announcement for free, and no `aria-selected`
  to get wrong. Labels are nouns. If a third view is ever added (a calendar), choose again by F57's rule for tabs.
- **R44. On a phone the open form covers the list, with a Back button at its top** (F58). One column in reading order, nothing
  beside anything, so it reflows at 320px and at 200% and 300% zoom; from 56rem the form is the panel beside a table, as
  on the other editor pages. Cancel and Back do the same thing and focus returns to the Edit button that opened it.
- **R45. Do not add a "left after bills" strip** (F59 shows apps that do). The snapshot holds no ledger, so it cannot say what
  was paid; MR-171 already says why. Upcoming adds no totals of its own.

### Settings

- **R21. Lay it out like a summary list, with a section index.** Each setting is a row: label, the value now and since
  when, a "Starts Dec 20: 600" badge when a change is waiting, and a **Change** link named "Change cushion" (F28).
  Sections in the order people look for them: **Money** (cushion, escrow), **Bank** (the connection, reconcile mode,
  pull hours), **Jobs** (health hour, backup hour), **People**, **Words the app looks for**, **Household**. From 56rem a
  left index of the sections; on a phone a "Jump to" list of in-page links at the top. Each section is a native fold, open on the first
  one. (The index and the folds were replaced by a list of sections that open: R34 to R37.)
- **R22. One form open at a time, in place.** A Change opens the form under its row (phone) or in the side panel
  (wide, R6). "If you save" stays. A required setting with no value is a banner at the top that links to its row (F29).
- **R23. Put danger on its own.** "Turn on live bank writes", "Disconnect" and any turn-off go in a plainly named last
  section with the two-step choice, not beside everyday values. Add a "Find a setting" field once there are more than
  about ten (F25).

### The dashboard grid

- **R24. A three-column snap grid, sized by name.** Three columns from 60rem, two from 40rem, one below. A widget takes
  one, two or three columns by a named size (**Small / Wide / Full**) and, if needed, a height (**Short / Tall**),
  as Atlassian does (F12). Choose the size with a native select or radio group inside the widget's own bar in
  Rearrange mode, **not** by dragging an edge. If a drag-resize is ever added it is a shortcut only (F34), and a
  keyboard-resizable edge follows the splitter pattern (arrows to step, Home and End for min and max, F37).
- **R25. Keep the visual order and the tab order the same**, so a wide card does not make Tab jump around. Reflow by
  source order, never by CSS `order`. (A general WCAG rule; not re-read here.)
- **R26. Controls are always visible in Rearrange mode** (F12 warns against hover-only). Each card's bar already has
  Move up and Move down (F34, F36); add the size choice there and keep "Back to the usual order" as the reset. The
  status line says each change in words.
- **R27. A widget catalog is a list, not a gallery.** "Add or hide cards" opens a native list of every widget with a
  checkbox, a one-line description and a Size select; checked ones show. An empty dashboard (every card hidden) uses
  R11: it says what the page is for and offers "Show the usual cards" (F14, F30). Remember the layout per person.
- **R28. Lead with the verdict and keep the rest few** (F13). New widgets go below the verdict and the balance chart.

### Dark mode and money display

- **R29. Keep the palette; add depth by surface step plus outline, never shadow.** Page `#16181d`, raised `#1e2128`,
  and at most one more step for a panel or the open row. A side panel gets the raised surface and a visible border
  (3:1 for edges). Never pure black or white (F15, F16, F17).
- **R30. Semantic colours stay soft and always come with words.** Red and green only in the money formatter; good,
  tight and bad each with an icon and words (F10, F11). Charts keep their table.

### Accessibility checks every new view must pass

- **R31.** Every drag has a single-pointer alternative that is not a key (F34): buttons or select-then-place. Keys are
  an extra.
- **R32.** 44px targets stay the rule (stricter than 24px in F35); inline links in a sentence are the only exception.
- **R33.** The side panel, summary list and selection mode each get component tests for every state, and a pass
  through `npm run app:a11y` at phone and desktop widths and at the largest text.

### Low vision: contrast and zoom

- **R34. Increase Contrast goes to 7:1, not just 4.5:1.** Under `prefers-contrast: more` the muted text is already full
  text colour and the borders are stronger; the links, focus ring, red and green are now paler too, so every text colour
  is 7:1 or better on the page, the card and the inner tile, and dark button text on the periwinkle fill is 9:1. Same
  hues; the minus sign still carries money out. The palette arithmetic is in `packages/ui-tokens/test/contrast.test.ts`; an axe pass at 402px with `prefers-contrast: more` (one-off, not in CI) found only these colours under 7:1. (F38, F40, F41, F11, F10)
- **R35. Test at 320px, 200% and 300% zoom, and with the text-spacing values**, on every page; no page may scroll
  sideways. A one-off Playwright pass over every page at 402, 320, 201 (200%) and 134 (300%) CSS px (not in CI) found no sideways scrolling.
  (F42, F43, F44)

## Suggested order

1. R5, R7, R11, R12, R13 as one shared list kit used by Aliases and Money movements (smallest risk, most visible).
2. R17 to R19 on Recurring (needs a core view model for monthly totals).
3. R21 to R23 on Settings.
4. R24 to R27 on the dashboard (after the widget work lands).
5. R14 (merge) after the admin has used steps 1 to 3; R9, R10 and R20 each need core or API work first.

## What could not be verified

- Full text of the NN/g, W3C, GOV.UK, Carbon, Apple and Material pages (the network blocked them): findings rest on
  search excerpts. Re-read the pages before quoting them in an ADR.
- NN/g's hamburger numbers (a 2016 study with 179 people; "20%" and "39% slower" came from a secondary write-up and
  are **not** used here). NN/g's "5 to 7 items" and card-sorting advice: only secondary sources said it.
- Actual Budget's rules documentation and Monarch's rule order: not found; F8 is one GitHub issue.
- How Copilot, Monarch and Simplifi look in use: only their help and marketing pages, no hands-on teardown, and no
  independent teardown of YNAB, Lunch Money or Mint's UX was found.
- Any app's "not a duplicate" mark: none found (R20 is the app's own proposal).
- Recurring, F56 to F61: only Apple's page (F55) was read in full; the rest are search excerpts. NN/g's 12 tab guidelines were not seen.
- WCAG 2.4.3 and 1.3.2 (order) in R25 and 2.4.11 (focus not obscured) are cited from memory.
- Apple's 44 point figure came from a forum post quoting the HIG (the HIG's Lists and tables page itself was read for section 7).
- Section 7: F44 to F46 are search excerpts (w3.org, nngroup.com and design-system.service.gov.uk could not be opened); the NN/g article, the APG disclosure page and the WCAG Reflow page should be read in full before they are quoted in an ADR.
- Section 9 (F62 to F65) is the first part of this document read in full from a vendor's page. Material 3's own
  "list-detail" page, GOV.UK, Carbon and W3C's pages were still blocked, so F66 repeats F42 rather than adding a page.
  The R46 to R51 choices (the 56rem and 70rem breakpoints, the Back button, hide-not-remove) are this app's own
  judgement from F62 to F66, not something a source says.
