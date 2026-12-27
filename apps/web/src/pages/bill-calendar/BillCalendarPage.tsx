import { billCalendar, type BillCalendar, type CalendarDay, type CalendarMonth } from "@home-budget/core";
import { useCallback, useId, useMemo, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { useRemWide } from "../../use-match-media.ts";
import { useLoaded } from "../../use-loaded.ts";
import {
	BILL_CALENDAR_WORDS as W,
	LEVEL_WORDS,
	coverageNote,
	dayName,
	lowestWords,
} from "./bill-calendar-words.ts";

/** The page's width, in its own rems, from which the month is a table of seven columns; narrower it is a list of weeks. */
export const TABLE_FROM_REM = 64;

/** How the month is drawn: a seven-column table, or a list of weeks where that won't fit. */
export type CalendarLayout = "table" | "agenda";

/** A day's ending balance and where it stands: a mark and words for under the cushion and below zero, never colour alone. */
function Ending({ day }: { day: CalendarDay }) {
	if (day.endingCents === undefined || day.level === undefined) return null;
	return (
		<p class={`bcal-ends bcal-ends--${day.level}`}>
			<span class="bcal-ends-label">{W.ends}</span> <Money cents={day.endingCents} plain />
			{day.level !== "ok" && (
				<span class="bcal-level">
					<Icon name={day.level === "below-zero" ? "cross" : "alert"} /> {LEVEL_WORDS[day.level]}
				</span>
			)}
		</p>
	);
}

/** What one day holds: its bills and money in, then where the balance ends. The table's cell and the list's row share it. */
function DayBody({ day }: { day: CalendarDay }) {
	if (day.state !== "forecast") {
		return <p class="bcal-none">{day.state === "past" ? W.passed : W.noForecast}</p>;
	}
	const empty = day.bills.length === 0 && day.income.length === 0;
	return (
		<>
			{day.lowest && (
				<p class="bcal-lowest">
					<Icon name="info" /> {W.lowestMark}
				</p>
			)}
			{empty ? (
				<p class="bcal-none">{W.nothingDue}</p>
			) : (
				<ul class="bcal-lines">
					{day.bills.map((bill) => (
						<li key={bill.key}>
							<span class="bcal-name">
								{bill.name ?? W.privateBill}
								{bill.wasDue !== undefined && <span class="bcal-was"> ({W.wasDue(bill.wasDue)})</span>}
							</span>
							<Money cents={bill.amountCents} flow />
						</li>
					))}
					{day.income.map((line) => (
						<li key={line.key}>
							<span class="bcal-name">{line.name ?? W.privateIncome}</span>
							<Money cents={line.amountCents} flow />
						</li>
					))}
				</ul>
			)}
			<Ending day={day} />
		</>
	);
}

function TodayMark() {
	return <span class="bcal-today">{W.today}</span>;
}

function Agenda({ calendar }: { calendar: BillCalendar }) {
	const weeks = calendar.weeks
		.map((week) => week.flatMap((day) => (day?.state === "forecast" ? day : [])))
		.filter((days) => days.length > 0);
	return (
		<ol class="bcal-agenda">
			{weeks.map((days) => {
				const first = days.at(0);
				const last = days.at(-1);
				if (first === undefined || last === undefined) return null;
				return (
					<li key={first.date} class="bcal-week">
						<h3>{W.weekHeading(first.date, last.date)}</h3>
						<ul class="bcal-days">
							{days.map((day) => (
								<li
									key={day.date}
									class={`bcal-day${day.today ? " bcal-day--today" : ""}`}
									aria-current={day.today ? "date" : undefined}
								>
									<h4>
										{dayName(day)} {day.today && <TodayMark />}
									</h4>
									<DayBody day={day} />
								</li>
							))}
						</ul>
					</li>
				);
			})}
		</ol>
	);
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

function Grid({ calendar }: { calendar: BillCalendar }) {
	return (
		<table class="bcal-table">
			<caption class="visually-hidden">{W.tableCaption(calendar.label)}</caption>
			<thead>
				<tr>
					{WEEKDAY_NAMES.map((name) => (
						<th key={name} scope="col">
							{name}
						</th>
					))}
				</tr>
			</thead>
			<tbody>
				{calendar.weeks.map((week, row) => (
					<tr key={String(row)}>
						{week.map((day, column) =>
							day === undefined ? (
								<td key={String(column)} class="bcal-blank" />
							) : (
								<td
									key={day.date}
									class={`bcal-cell${day.today ? " bcal-day--today" : ""}`}
									aria-current={day.today ? "date" : undefined}
								>
									<p class="bcal-num">
										<span aria-hidden="true">{day.dayOfMonth}</span>
										<span class="visually-hidden">{dayName(day)}</span>
										{day.today && <TodayMark />}
									</p>
									<DayBody day={day} />
								</td>
							),
						)}
					</tr>
				))}
			</tbody>
		</table>
	);
}

/** What one drawn month of the Bill calendar needs. */
export interface BillCalendarViewProps {
	readonly calendar: BillCalendar;
	readonly layout: CalendarLayout;
	/** Goes to another month. */
	readonly onMonth: (month: CalendarMonth) => void;
}

/** One month of the calendar, drawn from core's view model. Pure, so `/gallery` and the tests can show every state. */
export function BillCalendarView({ calendar, layout, onMonth }: BillCalendarViewProps) {
	const summaryId = useId();
	const daysId = useId();
	const summaryLabel = useLabelledBy(summaryId);
	const daysLabel = useLabelledBy(daysId);
	const note = coverageNote(calendar, layout);
	const lowest = lowestWords(calendar);
	const { previous, next } = calendar;
	return (
		<>
			<div class="bcal-months" role="group" aria-label={W.monthGroup}>
				<Button
					variant="secondary"
					{...(previous === undefined ? { unavailableReason: W.previousReason } : {})}
					onPress={() => {
						if (previous !== undefined) onMonth(previous);
					}}
				>
					{W.previous}
				</Button>
				<Button
					variant="secondary"
					{...(next === undefined ? { unavailableReason: W.nextReason } : {})}
					onPress={() => {
						if (next !== undefined) onMonth(next);
					}}
				>
					{W.next}
				</Button>
			</div>
			<p class="visually-hidden" role="status">
				{W.shown(calendar.label)}
			</p>
			<section class="card bcal-summary" aria-labelledby={summaryLabel}>
				<h2 id={summaryId}>{calendar.label}</h2>
				{calendar.coverage === "full" || calendar.coverage === "partial" ? (
					<dl class="bcal-figures">
						<div>
							<dt>{W.billsDue}</dt>
							<dd>
								{W.count(calendar.count)}
								{calendar.count > 0 && (
									<>
										{", "}
										<Money cents={calendar.totalCents} />
									</>
								)}
							</dd>
						</div>
						<div>
							<dt>{W.moneyIn}</dt>
							<dd>
								<Money cents={calendar.incomeCents} />
							</dd>
						</div>
						<div>
							<dt>{W.lowestDay}</dt>
							<dd>
								{calendar.lowest === undefined ? (
									W.noLowest
								) : (
									<>
										{lowest} <Money cents={calendar.lowest.cents} plain />
										{calendar.lowest.level !== "ok" && (
											<span class="bcal-level">
												<Icon name={calendar.lowest.level === "below-zero" ? "cross" : "alert"} />{" "}
												{LEVEL_WORDS[calendar.lowest.level]}
											</span>
										)}
									</>
								)}
							</dd>
						</div>
					</dl>
				) : null}
				{calendar.count === 0 && calendar.coverage !== "beyond" && calendar.coverage !== "past" && (
					<p class="bcal-empty">{W.emptyMonth(calendar.label)}</p>
				)}
				{note !== undefined && (
					<Banner tone="info" title={calendar.coverage === "partial" ? W.partTitle : W.noForecastTitle}>
						<p>{note}</p>
					</Banner>
				)}
			</section>
			{calendar.coverage !== "beyond" && calendar.coverage !== "past" && (
				<section class="bcal-days-section" aria-labelledby={daysLabel}>
					<h2 id={daysId} class="visually-hidden">
						{W.agendaTitle}
					</h2>
					{layout === "table" ? <Grid calendar={calendar} /> : <Agenda calendar={calendar} />}
				</section>
			)}
		</>
	);
}

/** The page once the data is in: the month is the page's own state; core builds the view from the snapshot. */
export function BillCalendarBody({
	snapshot,
	now,
	layout,
}: {
	snapshot: Parameters<typeof billCalendar>[0];
	now: Date;
	layout: CalendarLayout;
}) {
	const [month, setMonth] = useState<CalendarMonth | undefined>(undefined);
	const calendar = useMemo(() => billCalendar(snapshot, now, month), [snapshot, now, month]);
	return <BillCalendarView calendar={calendar} layout={layout} onMonth={setMonth} />;
}

/** The Bill calendar: reads Partner's snapshot (both people see what Partner's page may show) and shows a month of it. */
export function BillCalendarPage({ source }: { source: DataSource }) {
	const load = useCallback(
		async () => ({ snapshot: await source.partnerSnapshot(), now: source.now() }),
		[source],
	);
	const [state, retry] = useLoaded(load);
	const wide = useRemWide(TABLE_FROM_REM);
	return (
		<div class="bcal">
			<h1 class="page-title">{W.title}</h1>
			{state.kind === "ready" ? (
				<BillCalendarBody
					snapshot={state.value.snapshot}
					now={state.value.now}
					layout={wide ? "table" : "agenda"}
				/>
			) : (
				<LoadStatus state={state.kind} title={W.loadTitle} message={W.loadMessage} onRetry={retry} />
			)}
		</div>
	);
}
