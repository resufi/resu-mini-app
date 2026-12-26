import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { TRANCHES, hueStyle } from "../../lib/config.ts";
import { fmtAmount, fmtDuration, parseAmount } from "../../lib/format.ts";
import { buildClaim, buildDeposit, buildRequestWithdrawal } from "../../lib/solanaTx.ts";
import type { SolanaContracts } from "../../lib/solana.ts";
import type { useSolanaWallet } from "../../hooks/useSolanaWallet.ts";
import type { ProtocolData } from "../../hooks/useProtocol.ts";
import css from "../DepositPanel/DepositPanel.module.css";
import pos from "../PositionsPanel/PositionsPanel.module.css";
import { trackMetrics, trackTxError } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";
import type { PanelHandle, PanelStatus } from "../DepositHero/types.ts";
import { usePanelStatus } from "../DepositHero/usePanelStatus.ts";

type Props = {
	data: ProtocolData;
	trancheId: number;
	asset: string;
	decimals: number;
	contracts?: SolanaContracts;
	/** Pool minimum deposit, in asset base units. */
	minDeposit: bigint;
	/** Last wallet-read error, shown instead of an endless "Loading balance…". */
	walletError?: string | null;
	onRetry?: () => void;
	wallet: ReturnType<typeof useSolanaWallet>;
	onDone: () => void;
	raw: string;
	onRawChange: (value: string) => void;
	onStatus: (s: PanelStatus) => void;
	fundingOpen?: boolean;
};

export const SolanaPanel = forwardRef<PanelHandle, Props>(function SolanaPanel(
	{
		data,
		trancheId,
		asset,
		decimals,
		contracts,
		minDeposit,
		walletError,
		onRetry,
		wallet,
		onDone,
		raw,
		onRawChange,
		onStatus,
		fundingOpen,
	},
	ref,
) {
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);

	async function copyAddress() {
		if (!wallet.address) return;
		try {
			await navigator.clipboard.writeText(wallet.address);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1500);
		} catch {
			// Clipboard can be blocked inside the Telegram webview; the address stays visible.
		}
	}

	// Token units are not the same across Solana pools: USDC has 6 decimals,
	// JitoSOL 9. Parsing or formatting with any fixed number turns 1 USDC into
	// 1000 (or shifts a balance by three zeros), so every amount here goes
	// through the pool's own decimals.
	const d = BigInt(decimals);
	const amount = raw ? parseAmount(raw, d) : null;
	const w = data.wallet;

	const problem = !wallet.address
		? t("Connect a wallet")
		: !contracts
			? t("Pool is not deployed")
			: !w
				? walletError
					? t("Couldn't load balance")
					: t("Loading balance…")
				: raw && amount === null
					? t("Invalid amount")
					: amount !== null && amount < minDeposit
						? t("Minimum is {amount}", { amount: fmtAmount(minDeposit, 6, d) })
						: amount !== null && amount > w.balance
							? t("Exceeds your balance")
							: null;

	async function send() {
		if (!wallet.address || !contracts || amount === null) return;
		setBusy(true);
		setNote(null);
		try {
			const tx = await buildDeposit(new PublicKey(wallet.address), trancheId, amount, contracts);
			const sig = await wallet.signAndSend(tx);
			trackMetrics({
				eventMessage: "Deposit sent",
				chain: "solana",
				pool_name: asset,
				eventProperties: { tranche: trancheId, amount: amount.toString() },
			});
			setNote(`${t("Deposited")} · ${sig.slice(0, 8)}…`);
			onRawChange("");
			setTimeout(onDone, 3000);
		} catch (e) {
			trackTxError(e, "deposit", { chain: "solana", pool_name: asset, tranche: trancheId });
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
			label: busy ? t("Sending…") : t("Deposit"),
			disabled: busy || !!problem || amount === null,
			busy,
			balance: w?.balance ?? null,
			decimals: d,
			symbol: asset,
			canTopUp: !!wallet.address,
		},
		onStatus,
	);

	return (
		<div className={css.panel}>
			{fundingOpen && wallet.address && (
				<div className={css.funding}>
					<span className="muted small">{t("Your Solana wallet")}</span>
					<div className={css.fundingAddr}>
						<span className={css.fundingText}>{wallet.address}</span>
						<button type="button" className={css.copyBtn} onClick={() => void copyAddress()}>
							{copied ? t("Copied") : t("Copy")}
						</button>
					</div>
					<p className={css.note}>
						{t("Send {asset} (SPL) and a little SOL for fees to this address. The balance updates once the transfer confirms.", { asset })}
					</p>
					<p className={css.note}>{t("Shares arrive as an SPL token you can transfer")}</p>
				</div>
			)}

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
		</div>
	);
});

type PositionsProps = {
	data: ProtocolData;
	asset: string;
	decimals: number;
	shareDecimals?: number;
	contracts?: SolanaContracts;
	wallet: ReturnType<typeof useSolanaWallet>;
	onDone: () => void;
};

export function SolanaPositions({
	data,
	asset,
	decimals,
	shareDecimals,
	contracts,
	wallet,
	onDone,
}: PositionsProps) {
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<string | null>(null);
	const sd = BigInt(shareDecimals ?? decimals);
	const w = data.wallet;

	if (!w || !contracts || w.positions.length === 0) return null;

	async function submit(build: (owner: PublicKey) => Promise<Uint8Array>, done: string) {
		if (!wallet.address || !contracts) return;
		setBusy(true);
		setNote(null);
		try {
			const tx = await build(new PublicKey(wallet.address));
			const sig = await wallet.signAndSend(tx);
			trackMetrics({ eventMessage: done, chain: "solana", pool_name: asset });
			setNote(`${t(done)} · ${sig.slice(0, 8)}…`);
			setTimeout(onDone, 3000);
		} catch (e) {
			trackTxError(e, done, { chain: "solana", pool_name: asset });
			const msg = e instanceof Error ? e.message : t("Transaction failed");
			setNote(/reject|denied|cancel/i.test(msg) ? null : msg);
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className={pos.panel}>
			<h2 className={pos.title}>{t("Your positions")}</h2>
			<div className={pos.list}>
				{w.positions.map((p) => {
					const now = Math.floor(Date.now() / 1000);
					const matured = p.pendingShares > 0n && now >= p.unlockAt;
					const waiting = p.pendingShares > 0n && !matured;
					return (
						<div key={p.trancheId} className={pos.position} style={hueStyle(p.trancheId)}>
							<div className={pos.main}>
								<span className="muted small">{t(TRANCHES[p.trancheId].name)}</span>
								<div className={pos.figures}>
									<div className={`${pos.value} num`}>
										{fmtAmount(p.valueNow, 2, BigInt(decimals))}
										<span className="muted"> {asset}</span>
									</div>
									<div className="muted small num">
										{t("{amount} shares", { amount: fmtAmount(p.shares + p.pendingShares, 4, sd) })}
									</div>
								</div>
							</div>

							{waiting && (
								<p className={pos.hint}>
									{t("{amount} exiting · available in {time}", { amount: fmtAmount(p.pendingShares, 4, sd), time: fmtDuration(p.unlockAt - now) })}
								</p>
							)}

							<div className={pos.actions}>
								{p.shares > 0n && (
									<button
										className={`${pos.btn} ${pos.ghost}`}
										disabled={busy}
										onClick={() =>
											void submit(
												(owner) => buildRequestWithdrawal(owner, p.trancheId, p.shares, contracts),
												"Withdrawal requested",
											)
										}
									>
										{t("Withdraw")}
									</button>
								)}
								{matured && (
									<button
										className={pos.btn}
										disabled={busy}
										onClick={() => void submit((owner) => buildClaim(owner, p.trancheId, contracts), "Claimed")}
									>
										{t("Claim")}
									</button>
								)}
							</div>

							{p.shares > 0n && p.pendingShares === 0n && (
								<p className={pos.hint}>
									{t("Shares are transferable · withdrawal takes {time}", { time: fmtDuration(data.vault.withdrawDelay) })}
								</p>
							)}
						</div>
					);
				})}
			</div>
			{note && <p className={css.note}>{note}</p>}
		</section>
	);
}
