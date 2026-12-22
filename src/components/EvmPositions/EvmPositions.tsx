import { useState } from "react";
import { TRANCHES, hueStyle } from "../../lib/config.ts";
import { fmtAmount, fmtDuration } from "../../lib/format.ts";
import { SIG, encode } from "../../lib/evm.ts";
import { shareDecimalsOf, type Pool } from "../../lib/pools.ts";
import { tierRate } from "../../lib/earnings.ts";
import { Earnings } from "../Earnings/Earnings.tsx";
import { YieldHint } from "../YieldHint/YieldHint.tsx";
import type { EvmWallet } from "../../hooks/useEvmWallet.ts";
import type { ProtocolData } from "../../hooks/useProtocol.ts";
import pos from "../PositionsPanel/PositionsPanel.module.css";
import { t } from "../../i18n/index.ts";

type Props = {
	data: ProtocolData | null;
	pool: Pool;
	wallet: EvmWallet;
	onDone: () => void;
};

/**
 * Per-tranche holdings for an EVM wallet, mirroring the Solana "Your
 * positions" cards. EVM vaults report tranche values in wad USD (1e18 = $1)
 * and Base mints 18-decimal shares, so the two scales are fixed here and
 * must not be borrowed from the asset's decimals.
 */
export function EvmPositions({ data, pool, wallet, onDone }: Props) {
	const [busy, setBusy] = useState<string | null>(null);
	const [note, setNote] = useState<string | null>(null);

	const w = data?.wallet;
	if (!wallet.address || !data || !w || w.positions.length === 0) {
		return null;
	}

	const vd = 18n;
	const sd = BigInt(shareDecimalsOf(pool));
	const label = pool.kind === "coupon" ? pool.unit : pool.asset;
	const now = Math.floor(Date.now() / 1000);
	const total = data.tranches.reduce((sum, t) => sum + t.totalAssets, 0n);

	async function run(key: string, to: string, payload: string, done: string) {
		setBusy(key);
		setNote(null);
		try {
			const hash = await wallet.send(to, payload);
			setNote(`${t(done)} ${hash.slice(0, 10)}…`);
			setTimeout(onDone, 4000);
		} catch (e) {
			const msg = e instanceof Error ? e.message : t("Transaction rejected");
			setNote(/reject|denied|cancel/i.test(msg) ? null : msg);
		} finally {
			setBusy(null);
		}
	}

	return (
		<section className={pos.panel}>
			<h2 className={pos.title}>{t("Your positions")}</h2>
			<div className={pos.list}>
				{w.positions.map((p) => {
					const matured = p.pendingShares > 0n && now >= p.unlockAt;
					const waiting = p.pendingShares > 0n && !matured;
					// Position values are wad USD (1e18 = $1) on EVM vaults.
					const usd = Number(p.valueNow) / 1e18;
					const yearlyRate = tierRate(
						p.trancheId,
						pool.mandate,
						pool.kind,
						data.tranches,
						total,
						data.baseApy,
					);
					return (
						<div key={p.trancheId} className={pos.position} style={hueStyle(p.trancheId)}>
							<div className={pos.main}>
								<span className="muted small">{TRANCHES[p.trancheId].name}</span>
								<div className={pos.figures}>
									<div className={`${pos.value} num`}>
										{fmtAmount(p.valueNow, 2, vd)}
										<span className="muted"> {label}</span>
									</div>
									<div className="muted small num">
										{t("{amount} shares", { amount: fmtAmount(p.shares + p.pendingShares, 4, sd) })}
									</div>
								</div>
							</div>

							{yearlyRate !== null && (
								<div className={pos.hint}>
									<Earnings usd={usd} yearlyRate={yearlyRate} />
								</div>
							)}

							{waiting && (
								<p className={pos.hint}>
									{t("{amount} exiting · available in {time}", { amount: fmtAmount(p.pendingShares, 4, sd), time: fmtDuration(p.unlockAt - now) })}
								</p>
							)}

							<div className={pos.actions}>
								{/* The EVM vault allows one open ticket per tranche, so a new
								    exit can only be requested once the previous one settled. */}
								{p.shares > 0n && p.pendingShares === 0n && (
									<button
										className={`${pos.btn} ${pos.ghost}`}
										disabled={busy !== null || wallet.wrongChain}
										onClick={() =>
											void run(
												`w${p.trancheId}`,
												pool.vault!,
												encode(SIG.requestWithdrawal, p.trancheId, p.shares),
												"Withdrawal requested.",
											)
										}
									>
										{busy === `w${p.trancheId}` ? t("Sending…") : t("Withdraw")}
									</button>
								)}
								{matured && (
									<button
										className={pos.btn}
										disabled={busy !== null || wallet.wrongChain}
										onClick={() =>
											void run(
												`c${p.trancheId}`,
												pool.vault!,
												encode(SIG.claim, p.trancheId),
												"Claimed.",
											)
										}
									>
										{busy === `c${p.trancheId}` ? t("Sending…") : t("Claim")}
									</button>
								)}
							</div>

							{p.shares > 0n && p.pendingShares === 0n && (
								<p className={pos.hint}>
									Shares are transferable · withdrawal takes{" "}
									{fmtDuration(data.vault.withdrawDelay)}
								</p>
							)}
						</div>
					);
				})}
			</div>
			<YieldHint kind={pool.kind} asset={pool.asset} stock={pool.category === "stocks"} />
			{note && <p className={pos.hint}>{note}</p>}
		</section>
	);
}
