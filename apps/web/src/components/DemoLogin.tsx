import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { Role } from "../data/data-source.ts";
import { demoState } from "../data/demo.ts";
import { demoEpoch, switchDemoTo } from "../demo-switch.ts";
import type { AvatarPerson } from "../avatar-model.ts";
import { AvatarName } from "./Avatar.tsx";
import { Button } from "./Button.tsx";

/** One person the demo can be used as. */
export interface DemoPerson extends AvatarPerson {
	readonly as: Role;
}

/**
 * The demo's login: ONE button that says who the demo is being used as, "Logged in as <name>" with the person's round
 * avatar after the name (decoration, hidden from screen readers: the name is always written first). Pressing it flips
 * to the other person, and back, so both people's views can be seen. A hint for screen readers, linked with
 * `aria-describedby`, says who a press switches to; focus stays on the button; once the other person is in, a status
 * line says so. A short visible note before the button says the data is made up ("Demo data.": the public demo and its deployed-site
 * check depend on those words). It is the stand-in for the real login, which only the demo (mock) build has.
 */
export function DemoLogin({
	people,
	current,
	onChoose = (person) => {
		switchDemoTo(person.as);
	},
}: {
	people: readonly DemoPerson[];
	current: Role;
	onChoose?: (person: DemoPerson) => void;
}) {
	const hintId = useId();
	const me = people.find((p) => p.as === current);
	const other = people.find((p) => p.as !== current);
	// "Now logged in as …" is said when the person has really changed after a press, not before.
	const pressed = useRef(false);
	const [said, setSaid] = useState("");
	useEffect(() => {
		if (pressed.current && me !== undefined) {
			pressed.current = false;
			setSaid(`Now logged in as ${me.name}.`);
		}
	}, [me]);
	if (me === undefined) return null;
	return (
		<div class="demo-login">
			<p class="demo-login-note">Demo data.</p>
			{other === undefined ? (
				<p class="demo-login-single">
					<AvatarName person={me} after>{`Logged in as ${me.name}`}</AvatarName>
				</p>
			) : (
				<>
					<Button
						variant="secondary"
						describedBy={hintId}
						onPress={() => {
							pressed.current = true;
							onChoose(other);
						}}
					>
						<AvatarName person={me} after>{`Logged in as ${me.name}`}</AvatarName>
					</Button>
					<span class="visually-hidden" id={hintId}>
						{`Press to log in as ${other.name} instead.`}
					</span>
				</>
			)}
			<span class="visually-hidden" role="status">
				{said}
			</span>
		</div>
	);
}

/** What the bar needs: the people, and who is using the demo now. */
export interface DemoState {
	readonly people: readonly DemoPerson[];
	readonly current: Role;
}

/**
 * The demo login in the app header: nothing until the people are known (and nothing if they can't be read). After a
 * switch it reads again and keeps showing the last answer meanwhile, so the button (and focus on it) stays put.
 */
export function DemoLoginBar({
	load = demoState,
	reloadKey,
}: {
	load?: () => Promise<DemoState>;
	/** Read again when this changes: the shell's own read of who is using the app has just worked (or changed). */
	reloadKey?: string | undefined;
}) {
	const [state, setState] = useState<DemoState | undefined>(undefined);
	const epoch = demoEpoch.value;
	useEffect(() => {
		let live = true;
		load().then(
			(s) => {
				if (live) setState(s);
			},
			() => undefined,
		);
		return () => {
			live = false;
		};
	}, [load, epoch, reloadKey]);
	return state === undefined ? null : <DemoLogin people={state.people} current={state.current} />;
}
