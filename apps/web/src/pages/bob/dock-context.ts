import { createContext } from "preact";

/**
 * Whether the page being shown has the docked Ask Bob box: its route's `askBobDock` flag in `routes.tsx`, set by the shell
 * around the page. A page draws `<AskBobDock />` right under its heading and the box shows itself only when this is true (a
 * page drawn on its own, as the tests and the gallery do, has no box until its test turns it on). Adding the box to another
 * page is the flag on its route and the one line under its heading.
 */
export const DockContext = createContext(false);
