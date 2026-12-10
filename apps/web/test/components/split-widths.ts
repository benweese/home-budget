/**
 * Whether the list kit puts an editor BESIDE its table at a viewport this many CSS pixels wide (16px to the rem): from 70rem
 * up to just under the sidebar's 74rem, where the page has the whole width, and again from 85rem, where the sidebar's 15rem
 * has come off the page. In between (74rem to 85rem) the page beside the sidebar is narrower than 70rem, so the editor sits
 * under the table. The page tests mount a page without the shell, so they ask for the viewport the rule is written in.
 */
export const besideAt = (px: number): boolean => (px >= 1120 && px < 1184) || px >= 1360;
