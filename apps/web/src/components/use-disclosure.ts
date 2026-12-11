import { useEffect, useRef } from "preact/hooks";

/**
 * The behaviour the avatar menu's pop-up has, for a native `<details>`: Escape closes it and puts focus back on its button
 * (the `<summary>`); focus leaving it, a press anywhere else, or picking an entry (call `close`) closes it. Spread
 * `props` on the `<details>` and give it `ref`.
 */
export function useDisclosure() {
	const ref = useRef<HTMLDetailsElement>(null);
	const close = (): void => {
		if (ref.current !== null) ref.current.open = false;
	};
	useEffect(() => {
		// A press on the page outside the menu closes it (the focus rule below only sees focus move).
		// pointerdown, not click: iOS Safari fires no click for a tap on plain text.
		const onPress = (event: Event): void => {
			const el = ref.current;
			if (el?.open !== true) return;
			if (event.target instanceof Node && el.contains(event.target)) return;
			el.open = false;
		};
		document.addEventListener("pointerdown", onPress);
		return () => {
			document.removeEventListener("pointerdown", onPress);
		};
	}, []);
	const props = {
		onKeyDown: (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || ref.current?.open !== true) return;
			// This Escape is spent on closing the menu: inside the phone's panel (a modal dialog) it must not close that too.
			event.preventDefault();
			close();
			ref.current.querySelector("summary")?.focus();
		},
		onFocusOut: (event: FocusEvent): void => {
			// Only when focus really lands elsewhere: a mouse press on a link in Safari has no related target.
			const to = event.relatedTarget;
			if (to instanceof Node && ref.current?.contains(to) !== true) close();
		},
	};
	return { ref, close, props };
}
