import { SIMPLEFIN_BRIDGE_URL, type BankAccountsView } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Icon } from "../../components/Icon.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";

/** "··1101" on screen, "ending 1101" to a screen reader. */
function Last4({ text }: { text: string }) {
	return (
		<>
			<span aria-hidden="true">{text}</span>
			<span class="visually-hidden">ending {text.slice(2)}</span>
		</>
	);
}

/** The connected accounts: one tile each, with the balance, how it is doing and when the figure is from. */
export function AccountTiles({ bank }: { bank: BankAccountsView }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="bank-accounts" aria-labelledby={labelledBy}>
			<h2 id={titleId}>Accounts</h2>
			{bank.emptyText === undefined ? (
				<>
					<p class={`bank-status bank-status--${bank.summaryTone} bank-summary`}>
						<Icon name={bank.summaryIcon} />
						<span>{bank.summaryText}</span>
					</p>
					<ul class="bank-tiles">
						{bank.tiles.map((tile) => (
							<li key={tile.id} class="card bank-tile">
								<p class="bank-name">
									{tile.title}
									{tile.last4Text !== null && (
										<>
											{" "}
											<Last4 text={tile.last4Text} />
										</>
									)}
								</p>
								<p class="bank-balance">
									{tile.balanceCents === null ? "No balance yet" : <Money cents={tile.balanceCents} />}
								</p>
								<p class={`bank-status bank-status--${tile.tone}`}>
									<Icon name={tile.icon} />
									<span>{tile.statusText}</span>
								</p>
								<p class="bank-updated">{tile.updatedText}</p>
							</li>
						))}
					</ul>
				</>
			) : (
				<p>{bank.emptyText}</p>
			)}
		</section>
	);
}

/** The accounts that need something, each with what happened and what to do. Nothing at all when every one is fine. */
export function AccountTrouble({ bank }: { bank: BankAccountsView }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (bank.trouble.length === 0) return null;
	return (
		<section class="card bank-trouble" aria-labelledby={labelledBy}>
			<h2 id={titleId}>Accounts in trouble</h2>
			<ul class="bank-troubles">
				{bank.trouble.map((item) => (
					<li key={item.id} class={`bank-fix bank-fix--${item.tone}`}>
						<h3>
							{item.title}
							{item.last4Text !== null && (
								<>
									{" "}
									<Last4 text={item.last4Text} />
								</>
							)}
						</h3>
						<p class={`bank-status bank-status--${item.tone}`}>
							<Icon name="alert" />
							<span>{item.statusText}</span>
						</p>
						<p>{item.text}</p>
						{item.steps.length > 0 && (
							<ol>
								{item.steps.map((step) => (
									<li key={step}>{step}</li>
								))}
							</ol>
						)}
						{item.note !== null && <p>{item.note}</p>}
						<a
							class="hb-button hb-button--secondary hb-link-button bank-bridge"
							href={SIMPLEFIN_BRIDGE_URL}
							target="_blank"
							rel="noreferrer"
						>
							Open SimpleFIN Bridge<span class="visually-hidden"> (opens in a new tab)</span>
						</a>
					</li>
				))}
			</ul>
		</section>
	);
}
