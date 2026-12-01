import { AVATAR_KEYS } from "@home-budget/core";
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
import { Icon, type IconName } from "./components/Icon.tsx";
import { LinkButton } from "./components/LinkButton.tsx";
import { SignedIn } from "./components/SignedIn.tsx";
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
