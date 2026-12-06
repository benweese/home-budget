/** The count of form mistakes at which a form shows its "There is a problem" summary (with fewer, focus goes to the one field). */
export const ERROR_SUMMARY_FROM = 2;

/** Extra attributes a page puts on one of the kit's wrappers, so its own focus lookup can find it (`{ "data-x-focus": "add" }`). */
export type FocusAttrs = Readonly<Record<string, string>>;
