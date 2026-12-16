import { useEffect, useId, useState } from "preact/hooks";
import {
	borrowFormCheck,
	borrowHeadline,
	borrowRows,
	dateInZone,
	latestBorrowDate,
	parseIsoDate,
	planBorrow,
	type BorrowPlan,
	type IsoDate,
} from "@home-budget/core";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Snapshot } from "../../data/data-source.ts";
import { MOVEMENTS_WORDS as W } from "./money-movements-words.ts";

type Saved = { readonly entryId: string; readonly plan: BorrowPlan };

const newId = (): string =>
	typeof crypto.randomUUID === "function"
		? crypto.randomUUID().slice(0, 36)
		: `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;

/**
 * "Plan a borrow" (MR-285), the admin's form on the Money movements page: an amount and a day, a preview that is core's own
 * `planBorrow` read live from the snapshot (nothing is sent while typing), and one button that writes a planned Mortgage borrow
 * through the server, which plans it again on its own rows. Native fields with visible labels; the verdict and the numbers sit in
 * a polite status region so they are read out as they change.
 */
export function BorrowPlanner({ source }: { source: DataSource }) {
	const headingId = useId();
	const [snapshot, setSnapshot] = useState<Snapshot | undefined>(undefined);
	const [unreadable, setUnreadable] = useState(false);
	const [amount, setAmount] = useState("");
	const [day, setDay] = useState("");
	const [seen, setSeen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [saved, setSaved] = useState<Saved | undefined>(undefined);
	const [notice, setNotice] = useState<string | undefined>(undefined);
	const [typed, setTyped] = useState(false);

	const load = (): void => {
		source.borrowSnapshot().then(
			(next) => {
				setSnapshot(next);
				setUnreadable(false);
			},
			() => {
				setUnreadable(true);
			},
		);
	};
	useEffect(() => {
		load();
	}, [source]);

	if (snapshot === undefined) {
		// No heading yet: the page's own loading state has none either, and the section is named once it is read.
		return (
			<p class="mov-muted" role={unreadable ? "alert" : undefined}>
				{unreadable ? W.borrowUnreadable : W.borrowLoading}
			</p>
		);
	}

	const today: IsoDate = parseIsoDate(dateInZone(source.now(), snapshot.timeZone));
	const latest = latestBorrowDate(today);
	const dayText = day === "" ? today : day;
	const checked = borrowFormCheck(today, { amountText: amount, dateText: dayText });
	const plan = checked.ok
		? planBorrow(snapshot.ledger, today, snapshot.cushionCents, checked.request)
		: undefined;
	const errors = checked.ok || !typed ? {} : checked.errors;

	const commit = (): void => {
		if (!checked.ok || plan === undefined || busy) return;
		setBusy(true);
		setNotice(undefined);
		source
			.commitBorrow({
				requestId: newId(),
				date: checked.request.date,
				cents: checked.request.cents,
				acknowledged: seen,
			})
			.then(
				(result) => {
					setBusy(false);
					if (result.kind === "saved") {
						setSaved({ entryId: result.entryId, plan: result.plan });
						setAmount("");
						setSeen(false);
						setNotice(undefined);
						load();
					} else {
						setNotice(W.borrowRefused);
						load();
					}
				},
				() => {
					setBusy(false);
					setNotice(W.unreachable);
				},
			);
	};
	const undo = (): void => {
		if (saved === undefined) return;
		const { entryId } = saved;
		source.undoBorrow(entryId, newId()).then(
			(result) => {
				if (result.kind === "undone") setSaved(undefined);
				setNotice(result.kind === "undone" ? W.borrowUndone : result.message);
				load();
			},
			() => {
				setNotice(W.unreachable);
			},
		);
	};

	const unavailable =
		plan === undefined
			? W.borrowFixFirst
			: plan.status === "blocked"
				? W.borrowBlocked
				: plan.status === "warn" && !seen
					? W.borrowSeeWarning
					: undefined;

	return (
		<section class="mov-borrow" aria-labelledby={headingId}>
			<h2 id={headingId}>{W.borrowTitle}</h2>
			<p class="mov-muted">{W.borrowIntro}</p>
			<form
				class="mov-borrow-form"
				onSubmit={(event) => {
					event.preventDefault();
					setTyped(true);
					commit();
				}}
				noValidate
			>
				<TextField
					label={W.borrowAmount}
					value={amount}
					onInput={(value) => {
						setTyped(true);
						setAmount(value);
						setSeen(false);
					}}
					inputMode="decimal"
					hint={W.borrowAmountHint}
					error={errors.amount}
					autoComplete="off"
				/>
				<DateField
					label={W.borrowDay}
					value={dayText}
					onInput={(value) => {
						setTyped(true);
						setDay(value);
						setSeen(false);
					}}
					min={today}
					max={latest}
					hint={W.borrowDayHint}
					error={errors.date}
				/>
				<div class="mov-borrow-preview" role="status" aria-live="polite">
					{plan === undefined ? null : (
						<>
							<Banner
								tone={plan.status === "ok" ? "good" : plan.status === "warn" ? "caution" : "bad"}
								title={borrowHeadline(plan)}
							>
								{plan.issues.map((issue) => (
									<p key={issue.code}>{issue.text}</p>
								))}
							</Banner>
							{plan.status === "blocked" ? null : (
								<SummaryList items={borrowRows(plan).map((r) => ({ term: r.term, value: r.text }))} />
							)}
						</>
					)}
				</div>
				{plan?.status === "warn" ? (
					<CheckboxField label={W.borrowSeen} checked={seen} onChange={setSeen} />
				) : null}
				<Button submit busy={busy} {...(unavailable === undefined ? {} : { unavailableReason: unavailable })}>
					{W.borrowCommit}
				</Button>
			</form>
			<div class="mov-borrow-result" role="status" aria-live="polite">
				{saved === undefined ? null : (
					<Banner tone="good" title={W.borrowSaved}>
						<p>{W.borrowSavedBody}</p>
						<Button variant="secondary" onPress={undo}>
							{W.borrowUndo}
						</Button>
					</Banner>
				)}
				{notice === undefined ? null : <p class="mov-muted">{notice}</p>}
			</div>
		</section>
	);
}
