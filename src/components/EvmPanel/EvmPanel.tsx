import { useState } from "react";
import { TRANCHES } from "../../lib/config.ts";
import { fmtAmount, parseAmount } from "../../lib/format.ts";
import { SIG, encode, evmChain } from "../../lib/evm.ts";
import type { EvmWallet } from "../../hooks/useEvmWallet.ts";
import type { ProtocolData } from "../../hooks/useProtocol.ts";
import type { Pool } from "../../lib/pools.ts";
import { isStockAsset, usMarketClosed } from "../../lib/market.ts";
import css from "../DepositPanel/DepositPanel.module.css";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";

type Props = {
	data: ProtocolData;
	trancheId: number;
	pool: Pool;
	wallet: EvmWallet;
	onDone: () => void;
};

const MAX_UINT = (1n << 256n) - 1n;

export function EvmPanel({ data, trancheId, pool, wallet, onDone }: Props) {
	const [raw, setRaw] = useState("");
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<string | null>(null);

	const decimals = BigInt(pool.decimals);

	const assetAddr = pool.jettonMaster!;
	const vaultAddr = pool.vault!;
	const wrap = pool.wrap;
	const gasSymbol = evmChain(pool.chain).nativeCurrency.symbol;
	const amount = parseAmount(raw, decimals);
	const meta = TRANCHES[trancheId];
	const w = data.wallet;

	const needsApproval =
		amount !== null && w?.allowance !== undefined && w.allowance < amount;

	const problem = !wallet.address
		? t("Connect a wallet")
		: wallet.wrongChain
			? t("Wrong network")
			: !w
				? t("Loading balance…")
				: raw && amount === null
					? t("Invalid amount")
					: amount !== null && amount < pool.minDeposit
						? t("Minimum is {amount}", { amount: fmtAmount(pool.minDeposit, 6, decimals) })
						: amount !== null && amount > w.balance
							? t("Exceeds your balance")
							: null;

	async function run(to: string, data_: string, done: string) {
		setBusy(true);
		setNote(null);
		try {
			const hash = await wallet.send(to, data_);
			setNote(`${t(done)} ${hash.slice(0, 10)}…`);
			setTimeout(onDone, 4000);
			return true;
		} catch (e) {
			setNote(e instanceof Error ? e.message : t("Transaction rejected"));
		} finally {
			setBusy(false);
		}
	}

	async function approve() {
		if (amount === null) return;
		await run(
			assetAddr,
			encode(SIG.approve, vaultAddr, amount),
			"Approved.",
		);
	}

	const canWrap =
		!!wallet.address &&
		!wallet.wrongChain &&
		!!w &&
		!!wrap &&
		w.underlyingBalance !== undefined &&
		w.underlyingAllowance !== undefined &&
		w.underlyingBalance > 0n;
	const wrapNeedsApproval = canWrap && w!.underlyingAllowance! < w!.underlyingBalance!;

	async function approveUnderlying() {
		if (!wrap) return;
		await run(
			wrap.underlying,
			encode(SIG.approve, assetAddr, MAX_UINT),
			"Approved.",
		);
	}

	async function wrapAll() {
		if (!wrap || !w?.underlyingBalance || !wallet.address) return;
		await run(
			assetAddr,
			encode(SIG.deposit4626, w.underlyingBalance, wallet.address),
			"Wrapped.",
		);
	}

	async function unwrapAll() {
		if (!wrap || !w || w.balance === 0n || !wallet.address) return;
		await run(
			assetAddr,
			encode(SIG.redeem4626, w.balance, wallet.address, wallet.address),
			"Unwrapped.",
		);
	}

	async function deposit() {
		if (amount === null) return;
		const ok = await run(
			vaultAddr,
			encode(SIG.deposit, trancheId, amount),
			"Sent.",
		);
		if (ok)
			trackMetrics({
				eventMessage: "Deposit sent",
				chain: pool.chain,
				pool_id: pool.id,
				pool_name: pool.label,
				eventProperties: { tranche: trancheId, amount: amount.toString() },
			});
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
					{w ? fmtAmount(w.balance, 2, decimals) : "…"}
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

			{wrap && w && (
				<div className={css.wrapRow}>
					<span className="small num">
						{wrap.underlyingSymbol}{" "}
						{w.underlyingBalance !== undefined
							? fmtAmount(w.underlyingBalance, 4, decimals)
							: "…"}
					</span>
					<span className={css.wrapActions}>
						{canWrap && (
							<button
								type="button"
								className={css.balance}
								disabled={busy}
								onClick={() => void (wrapNeedsApproval ? approveUnderlying() : wrapAll())}
							>
								{wrapNeedsApproval
									? t("Approve {asset}", { asset: wrap.underlyingSymbol })
									: t("Wrap to {asset}", { asset: pool.asset })}
							</button>
						)}
						{w.balance > 0n && (
							<button
								type="button"
								className={css.balance}
								disabled={busy || wallet.wrongChain}
								onClick={() => void unwrapAll()}
							>
								{t("Unwrap to {asset}", { asset: wrap.underlyingSymbol })}
							</button>
						)}
					</span>
				</div>
			)}

			<button
				className={css.submit}
				onClick={() => void (needsApproval ? approve() : deposit())}
				disabled={busy || !!problem || amount === null}
			>
				{busy
					? t("Sending…")
					: needsApproval
						? t("Approve {asset}", { asset: pool.asset })
						: t("Deposit")}
			</button>

			{problem && <p className={css.problem}>{problem}</p>}
			{note && <p className={css.note}>{note}</p>}

			{isStockAsset(pool.asset) && usMarketClosed() && (
				<p className={css.note}>
					{t("US stocks trade on weekdays only - the market is closed right now. You can still deposit; prices and values resume when it reopens.")}
				</p>
			)}

			{wrap && (
				<p className={css.note}>
					{t("Deposits are made in {asset}, Aave's wrapped {base}. Wrap {base} here first; claimed withdrawals arrive as {asset} and can be unwrapped back to {base}.", { asset: pool.asset, base: wrap.underlyingSymbol })}
				</p>
			)}

			<p className={css.gas}>{t("Gas is paid in {asset}", { asset: gasSymbol })}</p>
		</section>
	);
}
