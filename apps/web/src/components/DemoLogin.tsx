import { useEffect, useState } from "preact/hooks";
import type { Role } from "../data/data-source.ts";
import { demoState } from "../data/demo.ts";
import { Button } from "./Button.tsx";

/** One person the demo can be used as. */
export interface DemoPerson {
	readonly as: Role;
	readonly name: string;
}

/** The address that starts the demo as `person`: the home page (which picks the page), other mock switches kept. */
export function loginUrl(person: DemoPerson, search: string): string {
	const params = new URLSearchParams(search);
	params.set("as", person.as);
	return `/?${params.toString()}`;
}

/** A full page load, so the demo's in-memory data starts again for the new person. */
export function loginAs(person: DemoPerson): void {
	location.assign(loginUrl(person, location.search));
}

/**
 * One "Log in as <name>" button. Its own component so what sits beside the name (a badge, later an avatar) changes
 * in one place; the visible name is always the button's text.
 */
export function DemoLoginButton({
	person,
	onChoose,
}: {
	person: DemoPerson;
	onChoose: (person: DemoPerson) => void;
}) {
	return (
		<Button
			variant="secondary"
			onPress={() => {
				onChoose(person);
			}}
		>
			{`Log in as ${person.name}`}
		</Button>
	);
}

/**
 * "Log in as <name>" for the demo, one native button per person. It only exists on the mock (demo) build: the real
 * app has no login of its own (Cloudflare Access signs people in).
 */
export function DemoLogin({
	people,
	current,
	onChoose = loginAs,
}: {
	people: readonly DemoPerson[];
	current: Role;
	onChoose?: (person: DemoPerson) => void;
}) {
	const who = people.find((p) => p.as === current)?.name;
	return (
		<div class="demo-login" role="group" aria-label="Demo login">
			{who !== undefined && <p class="demo-login-note">{`Demo data. You are ${who}.`}</p>}
			<div class="demo-login-buttons">
				{people.map((p) => (
					<DemoLoginButton key={p.as} person={p} onChoose={onChoose} />
				))}
			</div>
		</div>
	);
}

/** What the bar needs: the people, and who is using the demo now. */
export interface DemoState {
	readonly people: readonly DemoPerson[];
	readonly current: Role;
}

/** The demo login in the app header: nothing until the people are known (and nothing if they can't be read). */
export function DemoLoginBar({ load = demoState }: { load?: () => Promise<DemoState> }) {
	const [state, setState] = useState<DemoState | undefined>(undefined);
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
	}, [load]);
	return state === undefined ? null : <DemoLogin people={state.people} current={state.current} />;
}
