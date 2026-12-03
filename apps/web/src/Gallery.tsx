import {
	AVATAR_KEYS,
	parseIsoDate,
	type PartnerHelp,
	type RecentRow,
	type RecentlyAdded,
} from "@home-budget/core";
import { useEffect, useState } from "preact/hooks";
import type { AvatarPerson } from "./avatar-model.ts";
import { AnswerCard } from "./components/AnswerCard.tsx";
import { AvatarName } from "./components/Avatar.tsx";
import { Banner } from "./components/Banner.tsx";
import { Button } from "./components/Button.tsx";
import { ChoiceField } from "./components/ChoiceField.tsx";
import { DateField } from "./components/DateField.tsx";
import { DemoLoginButton, type DemoPerson } from "./components/DemoLogin.tsx";
import { AppLink } from "./components/AppLink.tsx";
import { FooterLink } from "./components/FooterLink.tsx";
import { ADMIN_PHONE_LINKS, DesktopOnly } from "./components/DesktopOnly.tsx";
import { LayoutLink } from "./components/LayoutLink.tsx";
import { HelpLinks } from "./components/HelpLinks.tsx";
import { Icon, type IconName } from "./components/Icon.tsx";
import { LinkButton } from "./components/LinkButton.tsx";
import { SignedIn } from "./components/SignedIn.tsx";
import { BreaksCard } from "./pages/help/BreaksCard.tsx";
import { MoveMoneyView, type MoveMoneyViewProps } from "./pages/spend/MoveMoney.tsx";
import { RecentList, type RecentListProps } from "./pages/spend/RecentlyAdded.tsx";
import { SelectField } from "./components/SelectField.tsx";
import { TextField } from "./components/TextField.tsx";

const ICONS: readonly (readonly [IconName, string])[] = [
	["check", "Okay"],
	["alert", "Careful"],
	["cross", "Not okay"],
	["info", "Note"],
	["question", "Unknown"],
	["lock", "Locked"],
];

/** Made-up people for the avatar section: each built-in avatar, initials only, and a name too long for one line. */
const AVATAR_PEOPLE: readonly AvatarPerson[] = AVATAR_KEYS.map((key, i) => ({
	id: `sample-${String(i + 1)}`,
	name: `Sample ${String(i + 1)}`,
	avatar: key,
}));
const INITIALS_PEOPLE: readonly AvatarPerson[] = [
	{ id: "sample-a", name: "Alex", avatar: null },
	{ id: "sample-b", name: "Bo Chen", avatar: null },
	{ id: "sample-c", name: "Cam", avatar: null },
	{ id: "sample-d", name: "Dee Ellis", avatar: null },
];
const LONG_NAME: AvatarPerson = {
	id: "sample-long",
	name: "Maximilian Alexander Bartholomew Montgomery-Featherstonehaugh",
	avatar: null,
};
/** Made-up "Recently added" rows: one Undo-able, and one for each reason a row can't be undone. */
const RECENT_ROWS: readonly RecentRow[] = [
	{
		entryId: "sample-1",
		date: parseIsoDate("2026-12-03"),
		dayText: "Thu, Dec 3",
		label: "Garden gloves",
		amountCents: -1_500,
		amountText: "$15.00",
		envelope: "Shopping",
		addedBy: { id: "sample-1", name: "Sample 1", avatar: "badge-1" },
		addedText: "today, 9:00 AM",
		status: "charged",
		canUndo: true,
	},
	{
		entryId: "sample-2",
		date: parseIsoDate("2026-12-02"),
		dayText: "Wed, Dec 2",
		label: "Tea",
		amountCents: -700,
		amountText: "$7.00",
		addedBy: { id: "sample-b", name: "Bo Chen", avatar: null },
		addedText: "yesterday, 2:00 PM",
		status: "charged",
		canUndo: false,
		undoReason: "not-yours",
		undoWords: "Only the person who added this, or the admin, can undo it.",
	},
	{
		entryId: "sample-3",
		date: parseIsoDate("2026-12-01"),
		dayText: "Tue, Dec 1",
		label: "A lunch with a very long note that has to wrap instead of running off the card",
		amountCents: -1_250,
		amountText: "$12.50",
		envelope: "Eating out",
		addedBy: { id: "sample-long", name: LONG_NAME.name, avatar: null },
		addedText: "Tue, Dec 1, 10:00 AM",
		status: "posted",
		canUndo: false,
		undoReason: "locked",
		undoWords: "The bank has already posted this one and reconcile locked it, so it can't be undone.",
	},
];
const RECENT_MANY: RecentlyAdded = { rows: RECENT_ROWS };
const RECENT_ONE: RecentlyAdded = { rows: RECENT_ROWS.slice(0, 1) };
const RECENT_NONE: RecentlyAdded = { rows: [] };
const RECENT_PROPS: Omit<RecentListProps, "recent"> = {
	loading: false,
	error: undefined,
	undoing: undefined,
	notice: undefined,
	noticeSeq: 0,
	onUndo: () => undefined,
	onRetry: () => undefined,
};

/** Made-up move form: two weekly envelopes (and a third) with what each has left, this week. */
const MOVE_PROPS: MoveMoneyViewProps = {
	form: {
		options: [
			{ value: "a", label: "Groceries", leftText: "$120.00 left", leftCents: 12_000 },
			{ value: "b", label: "Shopping", leftText: "$45.50 left", leftCents: 4_550 },
			{ value: "c", label: "Eating out", leftText: "$20.00 over", leftCents: 0 },
		],
		week: { start: parseIsoDate("2026-12-01"), end: parseIsoDate("2026-12-07") },
	},
	askAdmin: "Sample 1",
	from: "",
	to: "",
	amount: "",
	errors: {},
	busy: false,
	notice: undefined,
	noticeSeq: 0,
	focus: undefined,
	onFrom: () => undefined,
	onTo: () => undefined,
	onAmount: () => undefined,
	onSubmit: () => undefined,
};

/** Made-up facts for the Help card: a named admin and a ready-made text link (the number stays in the link). */
const HELP_FACTS: PartnerHelp = {
	admin: { id: "sample-1", name: "Sample 1", known: true },
	viewer: { id: "sample-b", name: "Bo Chen", isAdmin: false },
	textAdmin: {
		label: "Text Sample 1",
		message: "Hi Sample 1, I need help with the budget app.",
		smsHref: "sms:?&body=Hi%20Sample%201",
	},
};

const LOGINS: readonly DemoPerson[] = [
	{ as: "admin", id: "sample-1", name: "Sample 1", avatar: "badge-1" },
	{ as: "member", id: "sample-b", name: "Bo Chen", avatar: null },
	{ as: "member", id: "sample-long", name: LONG_NAME.name, avatar: null },
];

/**
 * Every component in every state, on one page, so the app CI job checks them all (axe, 44px targets, CSP,
 * largest text, forced colours). Not linked from the app; noindex. Made-up sample data only.
 */
export function Gallery() {
	const [name, setName] = useState("Weekend market");
	const [note, setNote] = useState("");
	const [choice, setChoice] = useState("weekly");
	const [when, setWhen] = useState("today");
	const [day, setDay] = useState("2026-12-03");
	const [presses, setPresses] = useState(0);

	useEffect(() => {
		document.title = "Component gallery";
		const meta = document.createElement("meta");
		meta.name = "robots";
		meta.content = "noindex";
		document.head.append(meta);
		return () => {
			meta.remove();
		};
	}, []);

	return (
		<>
			<h1 class="page-title">Component gallery</h1>

			<section class="card gallery-section" aria-labelledby="g-buttons">
				<h2 id="g-buttons">Buttons</h2>
				<div class="gallery-row">
					<Button
						onPress={() => {
							setPresses((n) => n + 1);
						}}
					>
						Save
					</Button>
					<Button variant="secondary" onPress={() => {}}>
						Cancel
					</Button>
				</div>
				<div class="gallery-row">
					<Button onPress={() => {}} unavailableReason="Fill in a name first.">
						Add it
					</Button>
				</div>
				<div class="gallery-row">
					<LinkButton href="sms:?&body=Hello">Text a friend</LinkButton>
					<LinkButton href="/" variant="primary">
						Go home
					</LinkButton>
				</div>
				<p>Pressed {presses} times.</p>
			</section>

			<section class="card gallery-section" aria-labelledby="g-fields">
				<h2 id="g-fields">Fields</h2>
				<TextField label="List name" value={name} onInput={setName} autoComplete="off" />
				<TextField
					label="Note"
					hint="Optional. Shown under the entry."
					value={note}
					onInput={setNote}
					autoComplete="off"
				/>
				<TextField label="Store" value="" onInput={() => {}} error="Type a store name." autoComplete="off" />
				<ChoiceField
					legend="When?"
					value={when}
					onChange={setWhen}
					options={[
						{ value: "today", label: "Today" },
						{ value: "pick", label: "Pick a day" },
					]}
				/>
				<DateField label="Which day?" value={day} onInput={setDay} min="2026-11-05" max="2027-04-02" />
				<DateField label="Another day" value="" onInput={() => {}} error="Pick a day." />
				<TextField label="Short note" value="" onInput={() => {}} maxLength={20} autoComplete="off" />
				<SelectField
					label="How often"
					hint="Pick the closest."
					value={choice}
					onChange={setChoice}
					options={[
						{ value: "weekly", label: "Every week" },
						{ value: "monthly", label: "Every month" },
						{ value: "once", label: "Just once" },
					]}
				/>
			</section>

			<section class="card gallery-section" aria-labelledby="g-answers">
				<h2 id="g-answers">Answer cards</h2>
				<AnswerCard tone="good" heading="Yes" level={3}>
					<p>There's room for this one.</p>
				</AnswerCard>
				<AnswerCard tone="tight" heading="Check first" level={3}>
					<p>It fits, but it's close.</p>
				</AnswerCard>
				<AnswerCard tone="bad" heading="Not right now" level={3}>
					<p>Try again after the next payday.</p>
				</AnswerCard>
				<AnswerCard tone="neutral" heading="Not sure" level={3}>
					<p>It's too far ahead to say.</p>
				</AnswerCard>
				<AnswerCard tone="tight" icon="question" heading="Ask someone" level={3}>
					<p>Same colour as a warning, with a question mark.</p>
				</AnswerCard>
			</section>

			<section class="card gallery-section" aria-labelledby="g-banners">
				<h2 id="g-banners">Banners</h2>
				<Banner tone="info" title="New: weekly summary">
					<p>It's on the home page.</p>
				</Banner>
				<Banner tone="good" title="Saved">
					<p>It's in the list now.</p>
				</Banner>
				<Banner tone="caution" title="Numbers may be out of date">
					<p>The last update was a while ago.</p>
				</Banner>
				<Banner tone="bad" title="Couldn't save">
					<p>Check the connection and try again.</p>
				</Banner>
			</section>

			<section class="card gallery-section" aria-labelledby="g-links">
				<h2 id="g-links">Footer link</h2>
				<FooterLink href="/">Back to home</FooterLink>
				<div class="gallery-row">
					<AppLink href="/gallery" current class="hb-footer-link">
						Link to this page
					</AppLink>
					<AppLink href="/dashboard" class="hb-footer-link">
						Link inside the app
					</AppLink>
					<LinkButton href="/dashboard" internal>
						Link button inside the app
					</LinkButton>
				</div>
			</section>

			<section class="card gallery-section" aria-labelledby="g-people">
				<h2 id="g-people">People</h2>
				<p>An avatar is decoration: the name is always written beside it.</p>
				<ul class="gallery-row">
					{AVATAR_PEOPLE.map((p) => (
						<li key={p.id}>
							<AvatarName person={p} />
						</li>
					))}
				</ul>
				<p>No avatar picked: initials, in a colour chosen from the person.</p>
				<ul class="gallery-row">
					{INITIALS_PEOPLE.map((p) => (
						<li key={p.id}>
							<AvatarName person={p} />
						</li>
					))}
				</ul>
				<SignedIn person={LONG_NAME} />
				<div class="gallery-row">
					{LOGINS.map((p) => (
						<DemoLoginButton key={p.id} person={p} onChoose={() => {}} />
					))}
				</div>
			</section>

			<section class="gallery-section" aria-labelledby="g-recent">
				<h2 id="g-recent">Recently added states</h2>
				<p>
					Empty, one row, many rows (one Undo, a row that isn't theirs, a locked one), loading, an error, and
					the words after an Undo.
				</p>
				<RecentList headingLevel={3} recent={RECENT_NONE} {...RECENT_PROPS} />
				<RecentList headingLevel={3} recent={RECENT_ONE} {...RECENT_PROPS} />
				<RecentList headingLevel={3} recent={RECENT_MANY} {...RECENT_PROPS} />
				<RecentList headingLevel={3} recent={RECENT_MANY} {...RECENT_PROPS} loading={true} />
				<RecentList
					headingLevel={3}
					recent={RECENT_MANY}
					{...RECENT_PROPS}
					error="Couldn't reload the list. Check the connection and try again."
				/>
				<RecentList
					headingLevel={3}
					recent={RECENT_ONE}
					{...RECENT_PROPS}
					undoing="sample-1"
					notice={{
						kind: "undo-refused",
						text: "This one changed after it was added, so it can't be undone here.",
					}}
				/>
				<RecentList
					headingLevel={3}
					recent={RECENT_NONE}
					{...RECENT_PROPS}
					notice={{ kind: "undone", text: "Undone. The entry is archived, not deleted." }}
				/>
			</section>

			<section class="gallery-section" aria-labelledby="g-move">
				<h2 id="g-move">Move money states</h2>
				<p>
					Empty, filled in, every field wrong at once, a move on its way, the words after a move, a refusal, a
					server that can't be reached, and nothing to move between.
				</p>
				<MoveMoneyView {...MOVE_PROPS} />
				<MoveMoneyView {...MOVE_PROPS} from="a" to="b" amount="12.50" />
				<MoveMoneyView
					{...MOVE_PROPS}
					from="b"
					to="b"
					amount="0"
					errors={{
						from: "Pick the envelope to take it from.",
						to: "Pick a different envelope to put it in.",
						amount: "Enter an amount more than $0.",
					}}
				/>
				<MoveMoneyView {...MOVE_PROPS} from="a" to="b" amount="12.50" busy={true} />
				<MoveMoneyView
					{...MOVE_PROPS}
					notice={{ kind: "moved", text: "Moved $12.50 from Groceries to Shopping." }}
				/>
				<MoveMoneyView
					{...MOVE_PROPS}
					from="b"
					to="a"
					amount="50"
					notice={{
						kind: "refused",
						problems: ["Numbers may be out of date, so nothing was moved."],
					}}
				/>
				<MoveMoneyView
					{...MOVE_PROPS}
					from="a"
					to="b"
					amount="5"
					notice={{ kind: "error", text: "Couldn't reach the server, so nothing was moved. Try again." }}
				/>
				<MoveMoneyView
					{...MOVE_PROPS}
					form={{ ...MOVE_PROPS.form, options: MOVE_PROPS.form.options.slice(0, 1) }}
				/>
			</section>

			<section class="gallery-section" aria-labelledby="g-desktop">
				<h2 id="g-desktop">Desktop-only card and layout links</h2>
				<p>
					The card a phone shows in place of a page that needs a wide screen (here shown at every width), and
					the link between Partner's page and the dashboard.
				</p>
				<DesktopOnly title="Sample page" links={ADMIN_PHONE_LINKS} showCard>
					<p>The page itself.</p>
				</DesktopOnly>
				<LayoutLink href="/dashboard">Open the dashboard</LayoutLink>
				<LayoutLink href="/spend">Open Can I spend this?</LayoutLink>
			</section>

			<section class="gallery-section" aria-labelledby="g-help">
				<h2 id="g-help">Help links and card</h2>
				<p>
					The links at the end of Partner's page and the dashboard, and the card both pages carry. The full
					pages (with the admin's name, without it, as each role, loading and failed) are checked at /help and
					/emergency.
				</p>
				<HelpLinks />
				<BreaksCard help={HELP_FACTS} here="help" />
			</section>

			<section class="card gallery-section" aria-labelledby="g-icons">
				<h2 id="g-icons">Icons</h2>
				<p>Every icon is decorative: the words next to it say the same thing.</p>
				<ul class="gallery-row">
					{ICONS.map(([name, words]) => (
						<li key={name}>
							<Icon name={name} /> {words}
						</li>
					))}
				</ul>
			</section>
		</>
	);
}
