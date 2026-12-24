import { useState } from "react";
import { Address } from "@ton/core";
import { useTonConnectUI, useTonAddress } from "@tonconnect/ui-react";
import { addrOf, TRANCHES } from "../../lib/config.ts";
import type { Pool } from "../../lib/pools.ts";
import { fmtAmount, parseAmount } from "../../lib/format.ts";
import { depositMessage, DEPOSIT_TOTAL_TON } from "../../lib/payloads.ts";
import { ProtocolData } from "../../hooks/useProtocol.ts";
import css from "./DepositPanel.module.css";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";

type Props = {
	data: ProtocolData;
	trancheId: number;
	pool: Pool;
	/** Last wallet-read error, shown instead of an endless "Loading balance…". */
	walletError?: string | null;
	onRetry?: () => void;
	onDone: () => void;
};

export function DepositPanel({ data, trancheId, pool, walletError, onRetry, onDone }: Props) {
	const decimals = BigInt(pool.decimals);
	const [tonConnectUI] = useTonConnectUI();
	const wallet = useTonAddress();
	const [raw, setRaw] = useState("");
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<string | null>(null);

	const amount = parseAmount(raw, decimals);
	const meta = TRANCHES[trancheId];
	const w = data.wallet;

	const problem = !wallet
		? t("Connect a wallet")
		: !w
			? walletError
				? t("Couldn't load balance")
				: t("Loading balance…")
			: raw && amount === null
				? t("Invalid amount")
				: amount !== null && amount < pool.minDeposit
					? t("Minimum is {amount}", { amount: fmtAmount(pool.minDeposit, 6, decimals) })
					: amount !== null && amount > w.balance
						? t("Exceeds your balance")
						: null;

	async function send() {
		const jettonWallet = w?.jettonWallet;
		if (!wallet || amount === null || !jettonWallet) return;
		setBusy(true);
		setNote(null);
		try {
			const body = depositMessage(
				addrOf(pool).vault(),
				Address.parse(wallet),
				trancheId,
				amount,
			);
			await tonConnectUI.sendTransaction({
				validUntil: Math.floor(Date.now() / 1000) + 300,
				messages: [
					{
						address: jettonWallet.toString(),
						amount: DEPOSIT_TOTAL_TON.toString(),
						payload: body.toBoc().toString("base64"),
					},
				],
			});
			trackMetrics({
				eventMessage: "Deposit sent",
				chain: pool.chain,
				pool_id: pool.id,
				pool_name: pool.label,
				eventProperties: { tranche: trancheId, amount: amount.toString() },
			});
			setRaw("");
			setNote(
				t("Sent. Shares appear once the transaction reaches the contract - usually a few seconds."),
			);
			setTimeout(onDone, 6000);
		} catch (e) {
			setNote(e instanceof Error ? e.message : t("Transaction rejected"));
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className={css.panel}>
			<header className={css.head}>
				<h2 className={css.title}>{t("Deposit into {tier}", { tier: meta.name })}</h2>
				<button
					type="button"
					className={`${css.balance} num`}
					onClick={() =>
						w && setRaw(fmtAmount(w.balance, pool.decimals, decimals).replace(/[\s,]/g, ""))
					}
					disabled={!w || w.balance === 0n}
				>
					{w ? fmtAmount(w.balance, 2, decimals) : "\u2026"}
				</button>
			</header>

			<input
				className={`${css.input} num`}
				inputMode="decimal"
				placeholder="0"
				value={raw}
				onChange={(e) => setRaw(e.target.value)}
				aria-label={t("Deposit amount")}
			/>

			<div className={css.quickRow}>
				{[25, 50].map((pct) => (
					<button
						key={pct}
						type="button"
						className={css.quick}
						disabled={busy || !w || w.balance === 0n}
						onClick={() =>
							w &&
							setRaw(
								fmtAmount((w.balance * BigInt(pct)) / 100n, pool.decimals, decimals).replace(
									/[\s,]/g,
									"",
								),
							)
						}
					>
						{pct}%
					</button>
				))}
				<button
					type="button"
					className={css.quick}
					disabled={busy || !w || w.balance === 0n}
					onClick={() =>
						w && setRaw(fmtAmount(w.balance, pool.decimals, decimals).replace(/[\s,]/g, ""))
					}
				>
					{t("Max")}
				</button>
			</div>

			<button
				className={css.submit}
				onClick={send}
				disabled={busy || !!problem || amount === null}
			>
				{busy ? t("Sending…") : t("Deposit")}
			</button>

			{problem && <p className={css.problem}>{problem}</p>}
			{!w && walletError && (
				<p className={css.note}>
					{walletError}{" "}
					{onRetry && (
						<button type="button" className={css.retry} onClick={onRetry}>
							{t("Retry")}
						</button>
					)}
				</p>
			)}
			{note && <p className={css.note}>{note}</p>}
			<p className={css.gas}>
				{t("+{amount} GRAM for gas, excess is refunded", { amount: fmtAmount(DEPOSIT_TOTAL_TON) })}
			</p>
		</section>
	);
}
