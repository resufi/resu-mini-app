import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { Address } from "@ton/core";
import { useTonConnectUI, useTonAddress } from "@tonconnect/ui-react";
import { addrOf } from "../../lib/config.ts";
import type { Pool } from "../../lib/pools.ts";
import { fmtAmount, parseAmount } from "../../lib/format.ts";
import { depositMessage, DEPOSIT_TOTAL_TON } from "../../lib/payloads.ts";
import { ProtocolData } from "../../hooks/useProtocol.ts";
import css from "./DepositPanel.module.css";
import { trackMetrics, trackTxError } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";
import type { PanelHandle, PanelStatus } from "../DepositHero/types.ts";
import { usePanelStatus } from "../DepositHero/usePanelStatus.ts";

type Props = {
	data: ProtocolData;
	trancheId: number;
	pool: Pool;
	walletError?: string | null;
	onRetry?: () => void;
	onDone: () => void;
	raw: string;
	onRawChange: (value: string) => void;
	onStatus: (s: PanelStatus) => void;
};

export const DepositPanel = forwardRef<PanelHandle, Props>(function DepositPanel(
	{ data, trancheId, pool, walletError, onRetry, onDone, raw, onRawChange, onStatus },
	ref,
) {
	const decimals = BigInt(pool.decimals);
	const [tonConnectUI] = useTonConnectUI();
	const wallet = useTonAddress();
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<string | null>(null);
	const amount = raw ? parseAmount(raw, decimals) : null;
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
			const body = depositMessage(addrOf(pool).vault(), Address.parse(wallet), trancheId, amount);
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
			onRawChange("");
			setNote(t("Sent. Shares appear once the transaction reaches the contract - usually a few seconds."));
			setTimeout(onDone, 6000);
		} catch (e) {
			trackTxError(e, "deposit", { chain: pool.chain, pool_id: pool.id, pool_name: pool.label, tranche: trancheId });
			setNote(e instanceof Error ? e.message : t("Transaction rejected"));
		} finally {
			setBusy(false);
		}
	}

	const actionRef = useRef<() => void>(() => {});
	actionRef.current = () => {
		void send();
	};
	useImperativeHandle(ref, () => ({ submit: () => actionRef.current() }), []);

	usePanelStatus(
		{
			label: busy ? t("Sending…") : t("Deposit"),
			disabled: busy || !!problem || amount === null,
			busy,
			balance: w?.balance ?? null,
			decimals,
			symbol: pool.asset,
			canTopUp: false,
		},
		onStatus,
	);

	return (
		<div className={css.panel}>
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
		</div>
	);
});
