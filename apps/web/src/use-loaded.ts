import { useEffect, useState } from "preact/hooks";

/** Where a one-off read stands, as the route wrappers draw it. */
export type Loaded<T> =
	{ readonly kind: "loading" } | { readonly kind: "error" } | { readonly kind: "ready"; readonly value: T };

/** Runs `load` on mount; says loading, error or the value, with a retry for when it fails. `load` must be stable. */
export function useLoaded<T>(load: () => Promise<T>): [Loaded<T>, () => void] {
	const [state, setState] = useState<Loaded<T>>({ kind: "loading" });
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		setState({ kind: "loading" });
		load().then(
			(value) => {
				setState({ kind: "ready", value });
			},
			() => {
				setState({ kind: "error" });
			},
		);
	}, [attempt, load]);
	return [
		state,
		() => {
			setAttempt((n) => n + 1);
		},
	];
}
