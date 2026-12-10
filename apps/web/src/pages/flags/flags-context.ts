import { createContext } from "preact";
import type { FlagsController } from "./flags-controller.ts";

/**
 * The page's flags, for the lines that draw one (the Lynx Ledger's entries). A page that shows flags provides its controller; one
 * that doesn't (a gallery part, a test of a single line) leaves it out and no line carries a flag.
 */
export const FlagsContext = createContext<FlagsController | undefined>(undefined);
