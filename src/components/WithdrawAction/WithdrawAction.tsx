import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { Address } from "@ton/core";
import { useTonAddress, useTonConnectUI } from "@tonconnect/ui-react";
import { PublicKey } from "@solana/web3.js";
import { EVM_CHAINS, SIG, encode, valueDecimals } from "../../lib/evm.ts";
import type { Pool } from "../../lib/pools.ts";
import { parseAmount } from "../../lib/format.ts";
import { BURN_TON, CLAIM_TON, burnMessage, claimMessage } from "../../lib/payloads.ts";
import { buildClaim, buildRequestWithdrawal } from "../../lib/solanaTx.ts";
import type { EvmWallet } from "../../hooks/useEvmWallet.ts";
import type { useSolanaWallet } from "../../hooks/useSolanaWallet.ts";
import type { ProtocolData } from "../../hooks/useProtocol.ts";
import { trackMetrics, trackTxError } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";
import css from "../DepositPanel/DepositPanel.module.css";
import type { PanelHandle, PanelStatus } from "../DepositHero/types.ts";
import { usePanelStatus } from "../DepositHero/usePanelStatus.ts";

type Props = {
	data: ProtocolData;
	trancheId: number;
	pool: Pool;
	evm: EvmWallet;
	solana: ReturnType<typeof useSolanaWallet>;
	onDone: () => void;
	raw: string;
	onRawChange: (value: string) => void;
	onStatus: (s: PanelStatus) => void;
};

/**
 * Single withdraw/claim control behind the hero card's Withdraw tab. Works
 * across every chain: one action per tier - request a withdrawal for the
 * typed (or full) value, or claim once the queue has matured.
 */
export const WithdrawAction = forwardRef<PanelHandle, Props>(function WithdrawAction(
	{ data, trancheId, pool, evm, solana, onDone, raw, onRawChange, onStatus },
	ref,
) {
	const [tonConnectUI] = useTonConnectUI();
	const tonWallet = useTonAddress() || null;
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<string | null>(null);

	const isEvm = pool.chain in EVM_CHAINS;
	const isSolana = pool.chain === "solana";
	const wd = valueDecimals(pool);
	const dec = BigInt(wd);
	const symbol = isEvm ? (pool.kind === "coupon" ? pool.unit : pool.asset) : pool.asset;

	const pos = data.wallet?.positions.find((p) => p.trancheId === trancheId) ?? null;
	const valueNow = pos?.valueNow ?? 0n;
	const shares = pos?.shares ?? 0n;
	const pending = pos?.pendingShares ?? 0n;
	const now = Math.floor(Date.now() / 1000);
	const matured = pending > 0n && now >= (pos?.unlockAt ?? 0);
	const waiting = pending > 0n && !matured;
	const hasPos = shares > 0n || pending > 0n;

	const typed = raw ? parseAmount(raw, dec) : null;
	const sharesToRequest =
		typed === null || !pos || valueNow === 0n
			? null
			: typed >= valueNow
				? shares
				: (typed * shares) / valueNow;

	const action: "claim" | "withdraw" | "none" = matured ? "claim" : shares > 0n ? "withdraw" : "none";
	const walletAddr = isEvm ? evm.address : isSolana ? solana.address : tonWallet;

	const inputProblem = !raw
		? null
		: typed === null
			? t("Invalid amount")
			: typed > valueNow
				? t("Exceeds your balance")
				: sharesToRequest === 0n
					? t("Invalid amount")
					: null;

	const problem =
		isEvm && evm.wrongChain
			? t("Wrong network")
			: !walletAddr
				? t("Connect a wallet")
				: action === "withdraw"
					? inputProblem
					: null;

	const label = busy
		? t("Sending…")
		: action === "claim"
			? t("Claim")
			: shares > 0n
				? t("Withdraw")
				: waiting
					? t("Withdraw queued")
					: t("Nothing to withdraw in this tier");

	const disabled =
		busy ||
		action === "none" ||
		!!problem ||
		(action === "withdraw" && (sharesToRequest === null || sharesToRequest === 0n));

	async function send() {
		if (!walletAddr || action === "none") return;
		setBusy(true);
		setNote(null);
		try {
			const done = action === "claim" ? "Claimed" : "Withdrawal requested";
			if (isEvm) {
				const hash = await evm.send(
					pool.vault!,
					action === "claim"
						? encode(SIG.claim, trancheId)
						: encode(SIG.requestWithdrawal, trancheId, sharesToRequest!),
				);
				trackMetrics({
					eventMessage: done,
					chain: pool.chain,
					pool_id: pool.id,
					pool_name: pool.label,
					eventProperties: { tranche: trancheId },
				});
				setNote(`${t(done)} ${hash.slice(0, 10)}…`);
				onRawChange("");
				setTimeout(onDone, 4000);
			} else if (isSolana) {
				if (!pool.solana) return;
				const owner = new PublicKey(walletAddr);
				const tx =
					action === "claim"
						? await buildClaim(owner, trancheId, pool.solana)
						: await buildRequestWithdrawal(owner, trancheId, sharesToRequest!, pool.solana);
				const sig = await solana.signAndSend(tx);
				trackMetrics({ eventMessage: done, chain: "solana", pool_name: pool.asset });
				setNote(`${t(done)} · ${sig.slice(0, 8)}…`);
				onRawChange("");
				setTimeout(onDone, 3000);
			} else {
				const target = action === "claim" ? pos?.ticket : pos?.shareWallet;
				if (!target) return;
				const payload = (
					action === "claim"
						? claimMessage()
						: burnMessage(sharesToRequest!, Address.parse(walletAddr))
				)
					.toBoc()
					.toString("base64");
				await tonConnectUI.sendTransaction({
					validUntil: Math.floor(Date.now() / 1000) + 300,
					messages: [
						{
							address: target.toString(),
							amount: (action === "claim" ? CLAIM_TON : BURN_TON).toString(),
							payload,
						},
					],
				});
				trackMetrics({
					eventMessage: done,
					chain: pool.chain,
					pool_id: pool.id,
					pool_name: pool.label,
					eventProperties: { tranche: trancheId },
				});
				setNote(t("Sent. Shares appear once the transaction reaches the contract - usually a few seconds."));
				onRawChange("");
				setTimeout(onDone, 6000);
			}
		} catch (e) {
			trackTxError(e, action === "claim" ? "claim" : "withdraw", { chain: pool.chain, pool_id: pool.id, pool_name: pool.label, tranche: trancheId });
			const msg = e instanceof Error ? e.message : t("Transaction failed");
			setNote(/reject|denied|cancel/i.test(msg) ? null : msg);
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
			label,
			disabled,
			busy,
			balance: hasPos ? valueNow : 0n,
			decimals: dec,
			symbol,
			canTopUp: false,
		},
		onStatus,
	);

	return (
		<div className={css.panel}>
			{problem && <p className={css.problem}>{problem}</p>}
			{note && <p className={css.note}>{note}</p>}
		</div>
	);
});
