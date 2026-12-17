/**
 * The household's avatar looks: each person's picked colour and uploaded picture, by person id. The shell reads them once with
 * the session and hands them down through this context, so every `Avatar` anywhere can look its person up without the owner
 * lists in the Ledger, Reconcile and the rest carrying them. Not private: everyone sees everyone's avatar.
 */

import { createContext } from "preact";
import type { AvatarLooks } from "./data/avatar-look-types.ts";

export type { AvatarLook, AvatarLooks } from "./data/avatar-look-types.ts";

/** Empty until the session is read: an avatar then shows the automatic colour and no picture, as it always did. */
export const AvatarLooksContext = createContext<AvatarLooks>({});
