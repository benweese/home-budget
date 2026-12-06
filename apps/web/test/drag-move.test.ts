import { describe, expect, it } from "vitest";
import {
	createDragState,
	handleProps,
	MOVE_TYPE,
	neighbour,
	placeProps,
	pointerHandleProps,
	stepOfKey,
	type PointerLike,
	type DragData,
	type DragLike,
} from "../src/move/drag-move.ts";

// The reusable drag-and-key mover: what it holds, what it accepts, and which keys ask for a move.

const key = (
	k: string,
	mods: Partial<Record<"shiftKey" | "altKey" | "ctrlKey" | "metaKey", boolean>> = {},
) => ({
	key: k,
	shiftKey: false,
	altKey: false,
	ctrlKey: false,
	metaKey: false,
	...mods,
});

/** A drag event that records what was done to it. */
const fakeEvent = () => {
	const data = new Map<string, string>();
	const seen = { prevented: 0, effect: "", dropEffect: "" };
	const dataTransfer: DragData = {
		setData: (type: string, value: string) => {
			data.set(type, value);
		},
		get effectAllowed() {
			return seen.effect;
		},
		set effectAllowed(value: string) {
			seen.effect = value;
		},
		get dropEffect() {
			return seen.dropEffect;
		},
		set dropEffect(value: string) {
			seen.dropEffect = value;
		},
	};
	const event: DragLike = {
		dataTransfer,
		preventDefault: () => {
			seen.prevented += 1;
		},
	};
	return { event, data, seen };
};

describe("the keys", () => {
	it("reads Shift with the left or right arrow as back or forward", () => {
		expect(stepOfKey(key("ArrowLeft", { shiftKey: true }))).toBe(-1);
		expect(stepOfKey(key("ArrowRight", { shiftKey: true }))).toBe(1);
	});

	it("reads Shift with the up or down arrow as back or forward for a column", () => {
		expect(stepOfKey(key("ArrowUp", { shiftKey: true }), "vertical")).toBe(-1);
		expect(stepOfKey(key("ArrowDown", { shiftKey: true }), "vertical")).toBe(1);
		expect(stepOfKey(key("ArrowLeft", { shiftKey: true }), "vertical")).toBeUndefined();
		expect(stepOfKey(key("ArrowDown"), "vertical")).toBeUndefined();
		expect(stepOfKey(key("ArrowDown", { shiftKey: true, altKey: true }), "vertical")).toBeUndefined();
	});

	it("leaves a bare arrow, other keys and other modifiers alone", () => {
		expect(stepOfKey(key("ArrowLeft"))).toBeUndefined();
		expect(stepOfKey(key("ArrowUp", { shiftKey: true }))).toBeUndefined();
		expect(stepOfKey(key("ArrowLeft", { shiftKey: true, altKey: true }))).toBeUndefined();
		expect(stepOfKey(key("ArrowLeft", { shiftKey: true, ctrlKey: true }))).toBeUndefined();
		expect(stepOfKey(key("ArrowRight", { shiftKey: true, metaKey: true }))).toBeUndefined();
	});
});

describe("the neighbour of a place", () => {
	const places = ["a", "b", "c"];
	it("steps along the list", () => {
		expect(neighbour(places, "b", 1)).toBe("c");
		expect(neighbour(places, "b", -1)).toBe("a");
	});
	it("stops at either end and for a place that isn't there", () => {
		expect(neighbour(places, "a", -1)).toBeUndefined();
		expect(neighbour(places, "c", 1)).toBeUndefined();
		expect(neighbour(places, "z", 1)).toBeUndefined();
		expect(neighbour([], "a", 1)).toBeUndefined();
	});
});

describe("picking something up", () => {
	it("holds its id, with data so Firefox drags, and lets go at the end", () => {
		const state = createDragState();
		const props = handleProps(state, "x", true);
		const { event, data, seen } = fakeEvent();
		expect(props.draggable).toBe(true);
		props.onDragStart(event);
		expect(state.dragging.value).toBe("x");
		expect(data.get(MOVE_TYPE)).toBe("x");
		expect(seen.effect).toBe("move");
		state.over.value = "somewhere";
		props.onDragEnd();
		expect(state.dragging.value).toBeUndefined();
		expect(state.over.value).toBeUndefined();
	});

	it("is not draggable, and holds nothing, when it is off", () => {
		const state = createDragState();
		const props = handleProps(state, "x", false);
		expect(props.draggable).toBe(false);
		props.onDragStart(fakeEvent().event);
		expect(state.dragging.value).toBeUndefined();
	});

	it("holds nothing when the browser gives no data store", () => {
		const state = createDragState();
		handleProps(state, "x", true).onDragStart({ dataTransfer: null, preventDefault: () => undefined });
		expect(state.dragging.value).toBeUndefined();
	});
});

describe("a place that takes things", () => {
	const setup = (accepts: (held: string) => boolean = () => true) => {
		const state = createDragState();
		const dropped: [string, string][] = [];
		const place = placeProps(state, "here", accepts, (held, where) => {
			dropped.push([held, where]);
		});
		return { state, place, dropped };
	};

	it("takes the drop sign, and shows it is over, when what is held is accepted", () => {
		const { state, place } = setup();
		state.dragging.value = "x";
		const { event, seen } = fakeEvent();
		place.onDragOver(event);
		expect(seen.prevented).toBe(1);
		expect(seen.dropEffect).toBe("move");
		expect(state.over.value).toBe("here");
	});

	it("refuses the drop sign when nothing is held or the held thing isn't accepted", () => {
		const nothing = setup();
		const a = fakeEvent();
		nothing.place.onDragOver(a.event);
		expect(a.seen.prevented).toBe(0);
		expect(nothing.state.over.value).toBeUndefined();
		const picky = setup((held) => held !== "x");
		picky.state.dragging.value = "x";
		picky.state.over.value = "here";
		const b = fakeEvent();
		picky.place.onDragOver(b.event);
		expect(b.seen.prevented).toBe(0);
		expect(picky.state.over.value).toBeUndefined();
	});

	it("leaves another place's outline alone", () => {
		const { state, place } = setup((held) => held !== "x");
		state.dragging.value = "x";
		state.over.value = "elsewhere";
		place.onDragOver(fakeEvent().event);
		expect(state.over.value).toBe("elsewhere");
		place.onDragLeave();
		expect(state.over.value).toBe("elsewhere");
	});

	it("stops showing it is over when the drag leaves", () => {
		const { state, place } = setup();
		state.over.value = "here";
		place.onDragLeave();
		expect(state.over.value).toBeUndefined();
	});

	it("hands the dropped id and the place over, and lets go", () => {
		const { state, place, dropped } = setup();
		state.dragging.value = "x";
		state.over.value = "here";
		const { event, seen } = fakeEvent();
		place.onDrop(event);
		expect(dropped).toEqual([["x", "here"]]);
		expect(seen.prevented).toBe(1);
		expect(state.dragging.value).toBeUndefined();
		expect(state.over.value).toBeUndefined();
	});

	it("ignores a drop of something that was never held here, or isn't accepted", () => {
		const nothing = setup();
		nothing.place.onDrop(fakeEvent().event);
		expect(nothing.dropped).toEqual([]);
		const picky = setup(() => false);
		picky.state.dragging.value = "x";
		const { event, seen } = fakeEvent();
		picky.place.onDrop(event);
		expect(picky.dropped).toEqual([]);
		expect(seen.prevented).toBe(0);
		expect(picky.state.dragging.value).toBeUndefined();
	});
});

describe("pointerHandleProps (a finger, a pen or a mouse)", () => {
	/** A pointer event that remembers what was captured and released on its target. */
	const pointer = (
		over: Partial<Pick<PointerLike, "pointerType" | "button" | "clientX" | "clientY">> = {},
		captured = new Set<number>(),
	): PointerLike => ({
		pointerId: 7,
		pointerType: "touch",
		button: 0,
		clientX: 10,
		clientY: 20,
		...over,
		currentTarget: {
			setPointerCapture: (id) => captured.add(id),
			hasPointerCapture: (id) => captured.has(id),
			releasePointerCapture: (id) => captured.delete(id),
		},
	});
	const setup = (enabled = true, accepted = true) => {
		const state = createDragState();
		const drops: [string, string][] = [];
		const handle = pointerHandleProps(
			state,
			"a",
			enabled,
			(x, y) => (y > 100 ? undefined : x < 50 ? "b" : "a"),
			() => accepted,
			(held, place) => drops.push([held, place]),
		);
		return { state, drops, handle };
	};

	it("holds the thing on a press, follows the pointer over places, and drops where it is let go", () => {
		const { state, drops, handle } = setup();
		const captured = new Set<number>();
		handle.onPointerDown(pointer({}, captured));
		expect(state.dragging.value).toBe("a");
		expect(captured.has(7)).toBe(true);
		handle.onPointerMove(pointer({ clientX: 10 }, captured));
		expect(state.over.value).toBe("b");
		handle.onPointerMove(pointer({ clientX: 80 }, captured));
		// Over itself it is over nothing.
		expect(state.over.value).toBeUndefined();
		handle.onPointerMove(pointer({ clientX: 10 }, captured));
		handle.onPointerUp(pointer({ clientX: 10 }, captured));
		expect(drops).toEqual([["a", "b"]]);
		expect(state.dragging.value).toBeUndefined();
		expect(state.over.value).toBeUndefined();
		expect(captured.size).toBe(0);
	});

	it("drops nothing when let go over no place, or over one that doesn't accept it", () => {
		const none = setup();
		none.handle.onPointerDown(pointer());
		none.handle.onPointerMove(pointer({ clientY: 500 }));
		none.handle.onPointerUp(pointer({ clientY: 500 }));
		expect(none.drops).toEqual([]);
		const refusing = setup(true, false);
		refusing.handle.onPointerDown(pointer());
		refusing.handle.onPointerMove(pointer({ clientX: 10 }));
		expect(refusing.state.over.value).toBeUndefined();
		refusing.handle.onPointerUp(pointer({ clientX: 10 }));
		expect(refusing.drops).toEqual([]);
	});

	it("lets go on a cancelled pointer without dropping", () => {
		const { state, drops, handle } = setup();
		handle.onPointerDown(pointer());
		handle.onPointerMove(pointer({ clientX: 10 }));
		handle.onPointerCancel(pointer());
		expect(drops).toEqual([]);
		expect(state.dragging.value).toBeUndefined();
		expect(state.over.value).toBeUndefined();
	});

	it("does nothing while it is off, for a mouse's other buttons, or for a pointer that never pressed", () => {
		const off = setup(false);
		off.handle.onPointerDown(pointer());
		expect(off.state.dragging.value).toBeUndefined();
		const right = setup();
		right.handle.onPointerDown(pointer({ pointerType: "mouse", button: 2 }));
		expect(right.state.dragging.value).toBeUndefined();
		const left = setup();
		left.handle.onPointerDown(pointer({ pointerType: "mouse", button: 0 }));
		expect(left.state.dragging.value).toBe("a");
		const loose = setup();
		loose.handle.onPointerMove(pointer({ clientX: 10 }));
		loose.handle.onPointerUp(pointer({ clientX: 10 }));
		loose.handle.onPointerCancel(pointer());
		expect(loose.state.over.value).toBeUndefined();
		expect(loose.drops).toEqual([]);
	});

	it("a pen counts as a finger, a held other thing is not ours to move", () => {
		const { state, handle } = setup();
		state.dragging.value = "z";
		handle.onPointerMove(pointer({ clientX: 10 }));
		expect(state.over.value).toBeUndefined();
		handle.onPointerUp(pointer());
		expect(state.dragging.value).toBe("z");
		handle.onPointerCancel(pointer());
		expect(state.dragging.value).toBe("z");
		state.dragging.value = undefined;
		handle.onPointerDown(pointer({ pointerType: "pen" }));
		expect(state.dragging.value).toBe("a");
	});
});
