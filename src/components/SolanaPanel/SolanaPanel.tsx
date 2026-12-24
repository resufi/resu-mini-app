import { useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { TRANCHES, hueStyle } from "../../lib/config.ts";
import { fmtAmount, fmtDuration, parseAmount } from "../../lib/format.ts";
import { buildClaim, buildDeposit, buildRequestWithdrawal } from "../../lib/solanaTx.ts";
import type { SolanaContracts } from "../../lib/solana.ts";
import type { useSolanaWallet } from "../../hooks/useSolanaWallet.ts";
import type { ProtocolData } from "../../hooks/useProtocol.ts";
import css from "../DepositPanel/DepositPanel.module.css";
import pos from "../PositionsPanel/PositionsPanel.module.css";
import hint from "../YieldHint/YieldHint.module.css";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";

type Props = {
	data: ProtocolData;
	trancheId: number;
	asset: string;
	decimals: number;
	/** Tranche share decimals; defaults to `decimals` when the pool omits them. */
	shareDecimals?: number;
	contracts?: SolanaContracts;
	/** Pool minimum deposit, in asset base units. */
	minDeposit: bigint;
	/** Last wallet-read error, shown instead of an endless "Loading balance…". */
	walletError?: string | null;
	onRetry?: () => void;
	wallet: ReturnType<typeof useSolanaWallet>;
	onDone: () => void;
};

export function SolanaPanel({
	data,
	trancheId,
	asset,
	decimals,
	shareDecimals,
	contracts,
	minDeposit,
	walletError,
	onRetry,
	wallet,
	onDone,
}: Props) {
	const [raw, setRaw] = useState("");
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [showInfo, setShowInfo] = useState(false);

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
	// Shares are their own SPL token and may not share the asset's decimals.
	const sd = BigInt(shareDecimals ?? decimals);
	const amount = parseAmount(raw, d);
	const meta = TRANCHES[trancheId];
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

	async function submit(build: (owner: PublicKey) => Promise<Uint8Array>, done: string) {
		if (!wallet.address || !contracts) return;
		setBusy(true);
		setNote(null);
		try {
			const tx = await build(new PublicKey(wallet.address));

			const sig = await wallet.signAndSend(tx);
			trackMetrics({
				eventMessage: done === "Deposited" ? "Deposit sent" : done,
				chain: "solana",
				pool_name: asset,
				eventProperties: done === "Deposited" ? { tranche: trancheId, amount: amount?.toString() } : undefined,
			});
			setNote(`${t(done)} · ${sig.slice(0, 8)}…`);
			setRaw("");

			setTimeout(onDone, 3000);
		} catch (e) {
			const msg = e instanceof Error ? e.message : t("Transaction failed");

			setNote(/reject|denied|cancel/i.test(msg) ? null : msg);
		} finally {
			setBusy(false);
		}
	}

	return (
		<>
			<section className={css.panel}>
				<header className={css.head}>
					<h2 className={css.title}>{t("Deposit into {tier}", { tier: meta.name })}</h2>
					<button
						type="button"
						className={`${css.balance} num`}
						onClick={() => w && setRaw(fmtAmount(w.balance, decimals, d).replace(/[\s,]/g, ""))}
						disabled={!w || w.balance === 0n}
					>
						{w ? fmtAmount(w.balance, 2, d) : "…"}
					</button>
				</header>

				{wallet.address && (
					<div className={hint.wrap}>
						<button
							type="button"
							className={hint.toggle}
							aria-expanded={showInfo}
							onClick={() => setShowInfo((v) => !v)}
						>
							<span className={hint.mark} aria-hidden="true">
								?
							</span>
							<span className={hint.label}>
								{showInfo ? t("Hide deposit details") : t("How do I deposit?")}
							</span>
						</button>
						{showInfo && (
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
					</div>
				)}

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
									fmtAmount((w.balance * BigInt(pct)) / 100n, decimals, d).replace(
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
						onClick={() => w && setRaw(fmtAmount(w.balance, decimals, d).replace(/[\s,]/g, ""))}
					>
						{t("Max")}
					</button>
				</div>

				<button
					className={css.submit}
					disabled={busy || !!problem || amount === null}
					onClick={() =>
						void submit(
							(owner) => buildDeposit(owner, trancheId, amount!, contracts!),
							"Deposited",
						)
					}
				>
					{busy ? t("Sending…") : (problem ?? t("Deposit"))}
				</button>

				{!w && walletError && (
					<p className={css.problem}>
						{walletError}{" "}
						{onRetry && (
							<button type="button" className={css.retry} onClick={onRetry}>
								{t("Retry")}
							</button>
						)}
					</p>
				)}
				{note && <p className={css.note}>{note}</p>}
			</section>

			{w && w.positions.length > 0 && (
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
										<span className="muted small">{TRANCHES[p.trancheId].name}</span>
										<div className={pos.figures}>
											<div className={`${pos.value} num`}>
												{fmtAmount(p.valueNow, 2, d)}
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
														(owner) =>
															buildRequestWithdrawal(owner, p.trancheId, p.shares, contracts!),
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
												onClick={() =>
													void submit((owner) => buildClaim(owner, p.trancheId, contracts!), "Claimed")
												}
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
				</section>
			)}
		</>
	);
}
