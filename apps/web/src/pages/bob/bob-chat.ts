/**
 * The one Ask Bob conversation of this visit, shared by the box at the top of each page that has it, so the suggested
 * questions are read once and a question on its way or one that failed is still there on the next page. It lives in memory
 * only, per data source (a new source, like the demo's switch to the other person, starts a new one), and is never saved.
 */

import type { DataSource } from "../../data/data-source.ts";
import { createBobController, type BobController } from "./bob-controller.ts";

const chats = new WeakMap<DataSource, BobController>();

/** The conversation for this data source: made on first use, the same one after. */
export function bobChatFor(source: DataSource): BobController {
	const known = chats.get(source);
	if (known !== undefined) return known;
	const made = createBobController(source);
	chats.set(source, made);
	return made;
}
