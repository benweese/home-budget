import {
	AVATAR_SOURCE_MAX_BYTES,
	CARD_WORDS,
	NAME_WORDS,
	PHONE_WORDS,
	PICTURE_WORDS,
	type AccountProfile,
} from "@home-budget/core";
import { PICTURE_PNG } from "@home-budget/mocks";
import { describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource, type MockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createAccountController } from "../src/pages/account/account-controller.ts";
import type { shrinkPicture as Shrink } from "../src/pages/account/shrink-picture.ts";
import { ACCOUNT_WORDS as W } from "../src/pages/account/account-words.ts";

// Digit runs are built from parts: nothing here is a real phone or card number.
const PHONE = ["555", "010", "4567"].join("");
const CARD = ["77", "01"].join("");

/** A stand-in for the browser's canvas: a file named "bad" can't be read, "huge" is still too big, any other gives a picture. */
const fakeShrink: typeof Shrink = (file) => {
	const name = file instanceof File ? file.name : "";
	if (name === "bad") return Promise.resolve({ ok: false, error: PICTURE_WORDS.unreadable });
	if (name === "huge") return Promise.resolve({ ok: false, error: PICTURE_WORDS.tooBig });
	return Promise.resolve({ ok: true, url: PICTURE_PNG });
};
const upload = (name: string, type = "image/png", size = 100): File =>
	new File([new Uint8Array(size)], name, { type });

async function ready(
	options: MockOptions = {},
	wrap: (source: MockDataSource) => DataSource = (s) => s,
	onChanged?: (profile: AccountProfile) => void,
) {
	const mock = createMockDataSource({ as: "member", ...options });
	const source = wrap(mock);
	let n = 0;
	const ctrl = createAccountController(source, {
		personId: "morticia",
		shrink: fakeShrink,
		makeRequestId: () => `request-${String((n += 1)).padStart(4, "0")}`,
		...(onChanged === undefined ? {} : { onChanged }),
	});
	await ctrl.start();
	return { ctrl, mock, source };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const profileOf = (ctrl: Ctrl): AccountProfile => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.profile;
};

describe("loading", () => {
	it("starts loading, then ready with the form filled from what is saved; the phone and card fields start empty", async () => {
		const ctrl = createAccountController(createMockDataSource({ as: "member" }), { personId: "morticia" });
		expect(ctrl.load.value.kind).toBe("loading");
		await ctrl.start();
		expect(profileOf(ctrl)).toMatchObject({ name: "Morticia", avatar: "badge-2", phoneEnd: null });
		// Morticia has no colour picked: the form starts on her automatic one, so the picker always shows a colour chosen.
		expect(ctrl.form.value).toEqual({
			name: "Morticia",
			avatar: "badge-2",
			colour: "teal",
			picture: { kind: "keep" },
			phone: "",
			card: "",
		});
	});

	it("Initials is the choice when there is no picture", async () => {
		const { ctrl } = await ready({ noAvatars: true });
		expect(ctrl.form.value.avatar).toBe("initials");
	});

	it("an unreadable source is an error with its words, and a retry can recover", async () => {
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "member" });
		let calls = 0;
		const flaky: DataSource = {
			...good,
			accountProfile: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.accountProfile()),
		};
		const ctrl = createAccountController(flaky);
		await ctrl.start();
		expect(ctrl.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
	});
});

describe("the name", () => {
	it("saves it trimmed, says so on the name section, moves focus to its status and tells the shell", async () => {
		const changed = vi.fn();
		const { ctrl, mock } = await ready({}, (s) => s, changed);
		ctrl.setField("name", "  Morticia Addams ");
		await ctrl.saveName();
		expect(profileOf(ctrl).name).toBe("Morticia Addams");
		expect(ctrl.form.value.name).toBe("Morticia Addams");
		expect(ctrl.notices.value.name).toEqual({
			kind: "saved",
			title: W.nameSaved("Morticia Addams"),
			lines: [],
		});
		expect(ctrl.focusTarget.value.id).toBe("status:name");
		expect(ctrl.busy.value).toBeUndefined();
		expect((await mock.session()).displayNames["morticia"]).toBe("Morticia Addams");
		expect(changed).toHaveBeenCalledOnce();
		expect(changed.mock.calls.at(0)?.at(0)).toMatchObject({ name: "Morticia Addams" });
	});

	it("checks the shape before anything is sent: the mistake is on its field, focus goes to it, nothing is sent", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "saveAccountProfile");
		ctrl.setField("name", "   ");
		await ctrl.saveName();
		expect(ctrl.errors.value).toEqual({ name: NAME_WORDS.blank });
		expect(ctrl.focusTarget.value.id).toBe("field:name");
		expect(send).not.toHaveBeenCalled();
		// Touching the field clears its mistake.
		ctrl.setField("name", "M");
		expect(ctrl.errors.value).toEqual({});
	});

	it("shows the server's refusal on the name field, keeps what was typed, and focuses it", async () => {
		const { ctrl } = await ready();
		ctrl.setField("name", "gomez");
		await ctrl.saveName();
		expect(ctrl.errors.value).toEqual({ name: NAME_WORDS.taken });
		expect(ctrl.form.value.name).toBe("gomez");
		expect(profileOf(ctrl).name).toBe("Morticia");
		expect(ctrl.focusTarget.value.id).toBe("field:name");
		expect(ctrl.notices.value.name).toBeUndefined();
	});

	it("a lost connection says nothing changed in the status box and keeps what was typed", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveAccountProfile: () => Promise.reject(new DataSourceError("Couldn't reach the server.")),
		}));
		ctrl.setField("name", "Morticia Addams");
		await ctrl.saveName();
		expect(ctrl.notices.value.name).toEqual({
			kind: "problem",
			title: W.problemTitle,
			lines: ["Couldn't reach the server."],
		});
		expect(ctrl.form.value.name).toBe("Morticia Addams");
		expect(ctrl.focusTarget.value.id).toBe("status:name");
		expect(ctrl.busy.value).toBeUndefined();
	});

	it("an error with no words falls back to the page's own", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveAccountProfile: () => Promise.reject(new Error("x")),
		}));
		await ctrl.saveName();
		expect(ctrl.notices.value.name?.lines).toEqual([W.unreachable]);
	});

	it("while a save is on its way a second press is ignored, but typing is kept (never snapped back)", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "saveAccountProfile");
		ctrl.setField("name", "Morticia Addams");
		const first = ctrl.saveName();
		expect(ctrl.busy.value).toBe("name");
		expect(ctrl.notices.value.name?.kind).toBe("working");
		const second = ctrl.saveName();
		ctrl.setField("name", "Morticia Addamses");
		expect(ctrl.form.value.name).toBe("Morticia Addamses");
		await Promise.all([first, second]);
		expect(send).toHaveBeenCalledOnce();
		expect(send).toHaveBeenCalledWith({ field: "name", name: "Morticia Addams" });
		// What was typed after the press is still there once the answer comes: the saved name doesn't overwrite it.
		expect(ctrl.form.value.name).toBe("Morticia Addamses");
		expect(profileOf(ctrl).name).toBe("Morticia Addams");
	});

	it("typing in another section during a save is kept too, and a phone typed after the press isn't emptied by the answer", async () => {
		const { ctrl } = await ready();
		ctrl.setField("phone", PHONE);
		const saving = ctrl.savePhone();
		ctrl.setField("phone", `${PHONE}9`);
		ctrl.setField("card", CARD);
		await saving;
		expect(ctrl.form.value.phone).toBe(`${PHONE}9`);
		expect(ctrl.form.value.card).toBe(CARD);
		expect(profileOf(ctrl).phoneEnd).toBe("4567");
	});
});

describe("the avatar: colour and icon", () => {
	it("saves an icon and a colour together, then Initials, and leaves a typed name alone", async () => {
		const { ctrl, mock } = await ready();
		ctrl.setField("name", "half typed");
		ctrl.setField("avatar", "bobcat");
		ctrl.setField("colour", "green");
		expect(ctrl.avatarDirty()).toBe(true);
		await ctrl.saveAvatar();
		expect(profileOf(ctrl)).toMatchObject({ avatar: "bobcat", colour: "green", picture: null });
		expect(ctrl.form.value.name).toBe("half typed");
		expect(ctrl.avatarDirty()).toBe(false);
		expect(ctrl.notices.value.avatar).toEqual({ kind: "saved", title: W.pictureSaved, lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status:avatar");
		ctrl.setField("avatar", "initials");
		await ctrl.saveAvatar();
		expect(profileOf(ctrl).avatar).toBeNull();
		expect(profileOf(ctrl).colour).toBe("green");
		const session = await mock.session();
		expect(session.avatars["morticia"]).toBeNull();
		expect(session.looks["morticia"]).toEqual({ colour: "green", picture: null });
		expect(mock.accountAudit()).toEqual(["changed avatar", "changed avatar"]);
	});

	it("changing only the icon keeps the colour the person was seeing (an automatic one is saved as picked)", async () => {
		const { ctrl } = await ready();
		expect(ctrl.form.value.colour).toBe("teal");
		ctrl.setField("avatar", "owl");
		await ctrl.saveAvatar();
		expect(profileOf(ctrl)).toMatchObject({ avatar: "owl", colour: "teal" });
	});

	it("a value that isn't an icon is shown on the avatar field and sends nothing", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "saveAccountProfile");
		ctrl.setField("avatar", "https://example.com/me.png");
		await ctrl.saveAvatar();
		expect(ctrl.errors.value.avatar).toBe("Pick one of the icons, or Initials.");
		expect(ctrl.focusTarget.value.id).toBe("field:avatar");
		expect(send).not.toHaveBeenCalled();
	});

	it("a colour that isn't in the palette is refused the same way", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "saveAccountProfile");
		ctrl.setField("colour", "#ff0000");
		await ctrl.saveAvatar();
		expect(ctrl.errors.value.avatar).toBe("Pick one of the colours.");
		expect(send).not.toHaveBeenCalled();
	});

	it("a mistake clears what the section said last, and touching the colour or icon clears the mistake", async () => {
		const { ctrl } = await ready();
		ctrl.setField("avatar", "badge-5");
		await ctrl.saveAvatar();
		expect(ctrl.notices.value.avatar?.kind).toBe("saved");
		ctrl.setField("avatar", "https://example.com/me.png");
		await ctrl.saveAvatar();
		expect(ctrl.errors.value.avatar).toBe("Pick one of the icons, or Initials.");
		expect(ctrl.notices.value.avatar).toBeUndefined();
		ctrl.setField("colour", "pink");
		expect(ctrl.errors.value.avatar).toBeUndefined();
	});

	it("says it is saving while the answer is on its way, and a lost connection keeps the choice", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveAccountProfile: () => Promise.reject(new DataSourceError("Couldn't reach the server.")),
		}));
		ctrl.setField("avatar", "fish");
		const saving = ctrl.saveAvatar();
		expect(ctrl.busy.value).toBe("avatar");
		expect(ctrl.notices.value.avatar).toEqual({ kind: "working", title: W.saving, lines: [] });
		await saving;
		expect(ctrl.busy.value).toBeUndefined();
		expect(ctrl.notices.value.avatar?.kind).toBe("problem");
		expect(ctrl.form.value.avatar).toBe("fish");
		expect(ctrl.avatarDirty()).toBe(true);
	});

	it("Cancel puts the icon, the colour and the picture back to what is saved and says nothing", async () => {
		const { ctrl } = await ready();
		ctrl.setField("avatar", "fish");
		ctrl.setField("colour", "silver");
		await ctrl.pickPicture(upload("me.png"));
		expect(ctrl.avatarDirty()).toBe(true);
		ctrl.cancelAvatar();
		expect(ctrl.form.value).toMatchObject({ avatar: "badge-2", colour: "teal", picture: { kind: "keep" } });
		expect(ctrl.avatarDirty()).toBe(false);
		expect(ctrl.notices.value.avatar).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("field:avatar");
	});
});

describe("the avatar: an uploaded picture", () => {
	it("a picked file is shrunk, held as a draft with a note, and sent only on Save", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "saveAccountProfile");
		const picking = ctrl.pickPicture(upload("me.png"));
		expect(ctrl.form.value.picture).toEqual({ kind: "reading" });
		expect(ctrl.notices.value.avatar).toEqual({ kind: "working", title: W.uploadReading, lines: [] });
		await picking;
		expect(ctrl.form.value.picture).toEqual({ kind: "new", url: PICTURE_PNG });
		expect(ctrl.notices.value.avatar).toEqual({ kind: "saved", title: W.uploadReady, lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status:avatar");
		expect(ctrl.avatarDirty()).toBe(true);
		expect(send).not.toHaveBeenCalled();
		await ctrl.saveAvatar();
		expect(send).toHaveBeenCalledWith({
			field: "avatar",
			avatar: "badge-2",
			colour: "teal",
			picture: PICTURE_PNG,
		});
		expect(profileOf(ctrl).picture).toBe(PICTURE_PNG);
		expect(ctrl.form.value.picture).toEqual({ kind: "keep" });
		expect(ctrl.notices.value.avatar?.title).toBe(W.pictureSavedPicture);
		expect((await mock.session()).looks["morticia"]?.picture).toBe(PICTURE_PNG);
		// The audit words hold no picture.
		expect(mock.accountAudit()).toEqual(["changed avatar"]);
	});

	it("Remove picture goes back to the colour and icon once saved, and saving without touching the picture keeps it", async () => {
		const { ctrl, mock } = await ready();
		await ctrl.pickPicture(upload("me.png"));
		await ctrl.saveAvatar();
		// Only the icon changes: the picture is not sent, so it stays.
		const send = vi.spyOn(mock, "saveAccountProfile");
		ctrl.setField("avatar", "owl");
		await ctrl.saveAvatar();
		expect(send).toHaveBeenLastCalledWith({ field: "avatar", avatar: "owl", colour: "teal" });
		expect(profileOf(ctrl)).toMatchObject({ avatar: "owl", picture: PICTURE_PNG });
		ctrl.removePicture();
		expect(ctrl.form.value.picture).toEqual({ kind: "remove" });
		expect(ctrl.notices.value.avatar).toEqual({ kind: "saved", title: W.removePending, lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("field:upload");
		expect(profileOf(ctrl).picture).toBe(PICTURE_PNG);
		await ctrl.saveAvatar();
		expect(send).toHaveBeenLastCalledWith({ field: "avatar", avatar: "owl", colour: "teal", picture: null });
		expect(profileOf(ctrl)).toMatchObject({ avatar: "owl", colour: "teal", picture: null });
		expect(ctrl.notices.value.avatar?.title).toBe(W.pictureSavedRemoved);
	});

	it("Remove picture on a picture that was only just picked simply drops it", async () => {
		const { ctrl } = await ready();
		await ctrl.pickPicture(upload("me.png"));
		ctrl.removePicture();
		expect(ctrl.form.value.picture).toEqual({ kind: "keep" });
		expect(ctrl.notices.value.avatar).toBeUndefined();
		expect(ctrl.avatarDirty()).toBe(false);
	});

	it("a file of the wrong type or over the size limit is refused with words, before anything is read", async () => {
		const { ctrl } = await ready();
		const shrink = vi.fn(fakeShrink);
		const own = createAccountController(createMockDataSource({ as: "member" }), {
			personId: "morticia",
			shrink,
		});
		await own.start();
		await own.pickPicture(upload("a.svg", "image/svg+xml"));
		expect(own.errors.value.avatar).toBe(PICTURE_WORDS.wrongType);
		expect(own.focusTarget.value.id).toBe("field:upload");
		await own.pickPicture(upload("a.png", "image/png", AVATAR_SOURCE_MAX_BYTES + 1));
		expect(own.errors.value.avatar).toBe(PICTURE_WORDS.tooBigFile);
		expect(shrink).not.toHaveBeenCalled();
		expect(own.form.value.picture).toEqual({ kind: "keep" });
		expect(ctrl.errors.value.avatar).toBeUndefined();
	});

	it("a picture that can't be read, or is still too big when shrunk, leaves the form as it was, with the words", async () => {
		const { ctrl } = await ready();
		await ctrl.pickPicture(upload("bad"));
		expect(ctrl.errors.value.avatar).toBe(PICTURE_WORDS.unreadable);
		expect(ctrl.form.value.picture).toEqual({ kind: "keep" });
		expect(ctrl.notices.value.avatar).toBeUndefined();
		await ctrl.pickPicture(upload("huge"));
		expect(ctrl.errors.value.avatar).toBe(PICTURE_WORDS.tooBig);
		// A good file after that clears the mistake.
		await ctrl.pickPicture(upload("me.png"));
		expect(ctrl.errors.value.avatar).toBeUndefined();
		// A failed pick after a good one keeps the good one.
		await ctrl.pickPicture(upload("bad"));
		expect(ctrl.form.value.picture).toEqual({ kind: "new", url: PICTURE_PNG });
	});

	it("does nothing while a save is on its way or a file is being read", async () => {
		const { ctrl } = await ready();
		const first = ctrl.pickPicture(upload("me.png"));
		const others = [ctrl.pickPicture(upload("other.png")), ctrl.saveAvatar()];
		ctrl.removePicture();
		expect(ctrl.form.value.picture).toEqual({ kind: "reading" });
		await Promise.all([first, ...others]);
		expect(ctrl.form.value.picture.kind).toBe("new");
	});

	it("a refusal from the server (the Worker checks again) is shown on the avatar field and the draft stays", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveAccountProfile: () =>
				Promise.resolve({ kind: "refused", field: "avatar", error: PICTURE_WORDS.unreadable }),
		}));
		await ctrl.pickPicture(upload("me.png"));
		await ctrl.saveAvatar();
		expect(ctrl.errors.value.avatar).toBe(PICTURE_WORDS.unreadable);
		expect(ctrl.form.value.picture).toEqual({ kind: "new", url: PICTURE_PNG });
	});
});

describe("the phone", () => {
	it("is write-only: it starts empty, is cleared after saving, and the page only holds its last four digits", async () => {
		const { ctrl, mock } = await ready();
		expect(ctrl.form.value.phone).toBe("");
		ctrl.setField("phone", `(555) 010-4567`);
		await ctrl.savePhone();
		expect(profileOf(ctrl).phoneEnd).toBe("4567");
		expect(ctrl.form.value.phone).toBe("");
		expect(JSON.stringify(profileOf(ctrl))).not.toContain(PHONE);
		expect(JSON.stringify(ctrl.notices.value)).not.toContain("555");
		expect(ctrl.notices.value.phone).toEqual({ kind: "saved", title: W.phoneSaved("4567"), lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status:phone");
		expect(mock.storedPhone()).toBe(PHONE);
	});

	it("a number that isn't one is shown on its field, not sent, and not repeated in the words", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "saveAccountProfile");
		ctrl.setField("phone", "12");
		await ctrl.savePhone();
		expect(ctrl.errors.value).toEqual({ phone: PHONE_WORDS.shape });
		expect(ctrl.focusTarget.value.id).toBe("field:phone");
		expect(send).not.toHaveBeenCalled();
	});

	it("a lost connection keeps the typed number so the person can press again", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveAccountProfile: () => Promise.reject(new DataSourceError("Couldn't reach the server.")),
		}));
		ctrl.setField("phone", PHONE);
		await ctrl.savePhone();
		expect(ctrl.form.value.phone).toBe(PHONE);
		expect(ctrl.notices.value.phone?.kind).toBe("problem");
	});

	it("Remove my phone is two steps: the first press only asks, focus goes to the safe choice, and No keeps it", async () => {
		const { ctrl, mock } = await ready();
		ctrl.setField("phone", PHONE);
		await ctrl.savePhone();
		ctrl.askRemovePhone();
		expect(ctrl.confirming.value).toEqual({ kind: "phone" });
		expect(ctrl.focusTarget.value.id).toBe("keep:phone");
		expect(mock.storedPhone()).toBe(PHONE);
		ctrl.cancelRemovePhone();
		expect(ctrl.confirming.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("remove:phone");
		expect(profileOf(ctrl).phoneEnd).toBe("4567");
		ctrl.askRemovePhone();
		await ctrl.removePhone();
		expect(profileOf(ctrl).phoneEnd).toBeNull();
		expect(mock.storedPhone()).toBeNull();
		expect(ctrl.notices.value.phone).toEqual({ kind: "saved", title: W.phoneRemoved, lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status:phone");
		expect(ctrl.confirming.value).toBeUndefined();
	});

	it("there is nothing to ask when no phone is saved", async () => {
		const { ctrl } = await ready();
		ctrl.askRemovePhone();
		expect(ctrl.confirming.value).toBeUndefined();
	});

	it("a failed removal says nothing changed and puts focus back on Remove", async () => {
		const good = await ready();
		good.ctrl.setField("phone", PHONE);
		await good.ctrl.savePhone();
		let down = false;
		const wrapped = createAccountController({
			...good.mock,
			saveAccountProfile: (change) =>
				down
					? Promise.reject(new DataSourceError("Couldn't reach the server."))
					: good.mock.saveAccountProfile(change),
		});
		await wrapped.start();
		down = true;
		wrapped.askRemovePhone();
		await wrapped.removePhone();
		expect(wrapped.notices.value.phone?.kind).toBe("problem");
		expect(wrapped.focusTarget.value.id).toBe("remove:phone");
		expect(profileOf(wrapped).phoneEnd).toBe("4567");
	});
});

describe("the cards", () => {
	it("adds a card by its last four digits, clears the field and says so", async () => {
		const { ctrl, mock } = await ready();
		ctrl.setField("card", ` ${CARD} `);
		await ctrl.addCard();
		expect(profileOf(ctrl).cards.map((c) => c.last4)).toContain(CARD);
		expect(ctrl.form.value.card).toBe("");
		expect(ctrl.notices.value.card).toEqual({ kind: "saved", title: W.cardAdded(CARD), lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status:card");
		expect(mock.accountCards().filter((c) => c.owner === "morticia" && c.last4 === CARD)).toHaveLength(1);
	});

	it("checks four digits and your own cards before sending; the Worker refuses anyone's", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "addAccountCard");
		ctrl.setField("card", "12");
		await ctrl.addCard();
		expect(ctrl.errors.value).toEqual({ card: CARD_WORDS.shape });
		expect(ctrl.focusTarget.value.id).toBe("field:card");
		expect(send).not.toHaveBeenCalled();
		// Somebody else's card: sent, and refused in the same words, on the same field.
		ctrl.setField("card", "1313");
		await ctrl.addCard();
		expect(send).toHaveBeenCalledOnce();
		expect(ctrl.errors.value).toEqual({ card: CARD_WORDS.taken });
		expect(ctrl.form.value.card).toBe("1313");
		expect(ctrl.focusTarget.value.id).toBe("field:card");
	});

	it("a retry of the same press after a lost answer reuses its request id, so it writes once; other digits are a new press", async () => {
		const { mock } = await ready();
		let lose = true;
		const ids: string[] = [];
		const ctrl = createAccountController(
			{
				...mock,
				addAccountCard: async (last4, requestId) => {
					ids.push(requestId);
					const result = await mock.addAccountCard(last4, requestId);
					if (lose) {
						lose = false;
						throw new DataSourceError("Couldn't reach the server.");
					}
					return result;
				},
			},
			{ makeRequestId: () => `request-${String(ids.length + 1)}-${String(Math.random()).slice(2, 6)}` },
		);
		await ctrl.start();
		ctrl.setField("card", CARD);
		await ctrl.addCard();
		expect(ctrl.notices.value.card?.kind).toBe("problem");
		await ctrl.addCard();
		expect(ids).toHaveLength(2);
		expect(ids.at(0)).toBe(ids.at(1));
		expect(mock.accountCards().filter((c) => c.last4 === CARD)).toHaveLength(1);
		ctrl.setField("card", ["77", "02"].join(""));
		await ctrl.addCard();
		expect(ids.at(2)).not.toBe(ids.at(0));
	});

	it("Remove is two steps, with focus on the safe choice; Yes removes it and says which", async () => {
		const { ctrl, mock } = await ready();
		const card = profileOf(ctrl).cards.at(0);
		expect(card).toBeDefined();
		const id = card?.id ?? "";
		ctrl.askRemoveCard(id);
		expect(ctrl.confirming.value).toEqual({ kind: "card", id });
		expect(ctrl.focusTarget.value.id).toBe(`keep:card:${id}`);
		ctrl.cancelRemoveCard(id);
		expect(ctrl.confirming.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe(`remove:card:${id}`);
		expect(profileOf(ctrl).cards).toHaveLength(1);
		ctrl.askRemoveCard(id);
		await ctrl.removeCard(id);
		expect(profileOf(ctrl).cards).toEqual([]);
		expect(ctrl.notices.value.card).toEqual({
			kind: "saved",
			title: W.cardRemoved(card?.last4 ?? ""),
			lines: [],
		});
		expect(ctrl.focusTarget.value.id).toBe("status:card");
		// The row is archived, not deleted.
		expect(mock.accountCards().find((c) => c.id === id)?.archived).toBe(true);
	});

	it("asking about a card that isn't listed does nothing", async () => {
		const { ctrl } = await ready();
		ctrl.askRemoveCard("no-such-card");
		expect(ctrl.confirming.value).toBeUndefined();
	});

	it("a card that is gone says so in the card status, and the list is the server's", async () => {
		const { ctrl, mock } = await ready();
		const id = profileOf(ctrl).cards.at(0)?.id ?? "";
		// Removed somewhere else in the meantime.
		await mock.removeAccountCard(id);
		await mock.removeAccountCard(id);
		ctrl.askRemoveCard(id);
		await ctrl.removeCard(id);
		// Removing again is fine on the server: it says saved, and the list no longer has it.
		expect(profileOf(ctrl).cards).toEqual([]);
		const gone = await ready({}, (s) => ({
			...s,
			removeAccountCard: async () => ({
				kind: "gone",
				message: "That card is already gone. Your cards have been read again.",
				profile: await s.accountProfile(),
			}),
		}));
		const first = profileOf(gone.ctrl).cards.at(0)?.id ?? "";
		gone.ctrl.askRemoveCard(first);
		await gone.ctrl.removeCard(first);
		expect(gone.ctrl.notices.value.card).toEqual({
			kind: "gone",
			title: W.goneTitle,
			lines: ["That card is already gone. Your cards have been read again."],
		});
		expect(gone.ctrl.focusTarget.value.id).toBe("status:card");
	});

	it("a failed removal says nothing changed and puts focus back on Remove", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			removeAccountCard: () => Promise.reject(new DataSourceError("Couldn't reach the server.")),
		}));
		const id = profileOf(ctrl).cards.at(0)?.id ?? "";
		ctrl.askRemoveCard(id);
		await ctrl.removeCard(id);
		expect(ctrl.notices.value.card?.kind).toBe("problem");
		expect(ctrl.focusTarget.value.id).toBe(`remove:card:${id}`);
		expect(ctrl.removingCard.value).toBeUndefined();
		expect(profileOf(ctrl).cards).toHaveLength(1);
	});
});
