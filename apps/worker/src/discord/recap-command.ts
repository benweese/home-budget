/**
 * `/recap`: last month (or the month typed) against the average of the six before it, and who spent it. Read-only, answered at once
 * in the household's shared view (`recap.ts`). A month or a person that can't be read is a private line to the one who asked.
 */

import { loadRecapText } from "./recap.ts";
import { say, type Handler } from "./reply.ts";

/** The `/recap` command; a month or person that can't be read is answered privately. */
export const recap: Handler = async ({ env, now, options }) => {
	const month = options.get("month");
	const who = options.get("who");
	const answer = await loadRecapText(env, now, {
		month: typeof month === "string" ? month : undefined,
		who: typeof who === "string" ? who : undefined,
	});
	return answer.kind === "ok" ? say(answer.text) : say(answer.text, true);
};
