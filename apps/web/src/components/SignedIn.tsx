import type { AvatarPerson } from "../avatar-model.ts";
import { AvatarName } from "./Avatar.tsx";

/** "Signed in as <avatar> <name>": the header's line about who is using the app. The name is always written. */
export function SignedIn({ person }: { person: AvatarPerson }) {
	return (
		<p class="signed-in">
			<span class="signed-in-label">Signed in as</span> <AvatarName person={person} />
		</p>
	);
}
