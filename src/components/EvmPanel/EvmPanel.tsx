import { useCallback, useEffect, useState } from "react";
import { TRANCHES } from "../../lib/config.ts";
import { fmtAmount, parseAmount } from "../../lib/format.ts";
import { SIG, encode, evmChain, hasEmbeddedEvm } from "../../lib/evm.ts";
import { CHAINS } from "../../lib/chains.ts";
import hint from "../YieldHint/YieldHint.module.css";
import type { EvmWallet } from "../../hooks/useEvmWallet.ts";
import type { ProtocolData } from "../../hooks/useProtocol.ts";
import type { Pool } from "../../lib/pools.ts";
import { isStockAsset, usMarketClosed } from "../../lib/market.ts";
import {
	USDG_DECIMALS,
	ZAP,
	encodeDepositWithPermit,
	encodeZapWithAuthorization,
	quoteUsdgToSpy,
	randomNonce,
	readSpyNonce,
	readUsdgBalance,
	robinhoodZapAvailable,
	spyPermitTypedData,
	splitSignature,
	usdgAuthTypedData,
} from "../../lib/robinhoodZap.ts";
import css from "../DepositPanel/DepositPanel.module.css";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import { useBridgeQuote } from "../../hooks/useBridgeQuote.ts";
import {
	DEPOSIT_TARGETS,
	TON_USDT,
	fetchTonUsdtBalance,
	formatAssetAmount,
} from "../../lib/bridge.ts";

type Props = {
	data: ProtocolData;
	trancheId: number;
	pool: Pool;
	wallet: EvmWallet;
	/** Last wallet-read error, shown instead of an endless "Loading balance…". */
	walletError?: string | null;
	/** Set while stock prices are stale (market closed) and the pool is paused. */
	paused?: string | null;
	onRetry?: () => void;
	onDone: () => void;
};

const MAX_UINT = (1n << 256n) - 1n;

/** Vault minDepositUsd is $10; USDG is a 6-decimal dollar stablecoin. */
const USDG_MIN = 10_000_000n;

export function EvmPanel({ data, trancheId, pool, wallet, walletError, paused, onRetry, onDone }: Props) {
	const [raw, setRaw] = useState("");
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState<string | null>(null);
	const [payWith, setPayWith] = useState<"spy" | "usdg" | "ton">("spy");
	const [usdgBal, setUsdgBal] = useState<bigint | null>(null);
	const [usdgFailed, setUsdgFailed] = useState(false);
	const [tonBal, setTonBal] = useState<bigint | null>(null);
	const [tonFailed, setTonFailed] = useState(false);
	const [copied, setCopied] = useState(false);
	const [showInfo, setShowInfo] = useState(false);
	const auth = useWalletAuthContext();
	const tonAddress = auth.status === "authorized" ? auth.tonAddress : null;

	const zapReady = robinhoodZapAvailable(pool.chain);
	// Paying directly with TON USDT only makes sense when the bridge delivers
	// the pool's own deposit asset (the vault accepts nothing else).
	const bridgeTarget =
		DEPOSIT_TARGETS.find(
			(tg) =>
				tg.chain === pool.chain &&
				!!pool.jettonMaster &&
				tg.address.toLowerCase() === pool.jettonMaster.toLowerCase(),
		) ?? null;
	const bridgeReady = bridgeTarget !== null;
	const usdgMode = zapReady && payWith === "usdg";
	const tonMode = bridgeReady && payWith === "ton";
	const decimals = tonMode
		? BigInt(bridgeTarget.asset.meta.decimals)
		: usdgMode
			? USDG_DECIMALS
			: BigInt(pool.decimals);

	const assetAddr = pool.jettonMaster!;
	const vaultAddr = pool.vault!;
	const wrap = pool.wrap;
	const gasSymbol = evmChain(pool.chain).nativeCurrency.symbol;
	const amount = parseAmount(raw, decimals);
	const meta = TRANCHES[trancheId];
	const w = data.wallet;
	const supported = hasEmbeddedEvm(pool.chain);
	const chainName = CHAINS[pool.chain].name;

	// Open the funding instructions on their own when the wallet is still empty.
	useEffect(() => {
		if (w?.balance === 0n) setShowInfo(true);
	}, [w?.balance]);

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

	const refreshUsdg = useCallback(() => {
		if (!usdgMode || !wallet.address) return;
		setUsdgFailed(false);
		readUsdgBalance(wallet.address)
			.then(setUsdgBal)
			.catch(() => {
				setUsdgBal(null);
				setUsdgFailed(true);
			});
	}, [usdgMode, wallet.address]);

	useEffect(() => {
		setUsdgBal(null);
		setUsdgFailed(false);
		refreshUsdg();
	}, [refreshUsdg]);

	const refreshTon = useCallback(() => {
		if (!tonMode || !tonAddress) return;
		setTonFailed(false);
		fetchTonUsdtBalance(tonAddress)
			.then((rawBal) => setTonBal(BigInt(rawBal || "0")))
			.catch(() => {
				setTonBal(null);
				setTonFailed(true);
			});
	}, [tonMode, tonAddress]);

	useEffect(() => {
		setTonBal(null);
		setTonFailed(false);
		refreshTon();
	}, [refreshTon]);

	const { quote, loading: quoteLoading, error: quoteError } = useBridgeQuote({
		amount: raw,
		inputAsset: TON_USDT,
		outputAsset: bridgeTarget ? bridgeTarget.asset : TON_USDT,
		enabled: tonMode,
	});

	const needsApproval =
		!zapReady && !tonMode && amount !== null && w?.allowance !== undefined && w.allowance < amount;

	const problem = !wallet.address
		? t("Connect a wallet")
		: wallet.wrongChain
			? t("Wrong network")
			: usdgMode
				? usdgBal === null
					? usdgFailed
						? t("Couldn't load balance")
						: t("Loading balance…")
					: raw && amount === null
						? t("Invalid amount")
						: amount !== null && amount < USDG_MIN
							? t("Minimum is {amount}", { amount: fmtAmount(USDG_MIN, 2, USDG_DECIMALS) })
							: amount !== null && amount > usdgBal!
								? t("Exceeds your balance")
								: null
				: tonMode
					? auth.status !== "authorized"
						? t("Connect a wallet")
						: tonBal === null
							? tonFailed
								? t("Couldn't load balance")
								: t("Loading balance…")
							: raw && amount === null
								? t("Invalid amount")
								: amount !== null && amount < pool.minDeposit
									? t("Minimum is {amount}", { amount: fmtAmount(pool.minDeposit, 6, decimals) })
									: amount !== null && amount > tonBal
										? t("Exceeds your balance")
										: null
					: paused
					? paused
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

	function sent(hash: string, done: string) {
		setNote(`${t(done)} ${hash.slice(0, 10)}…`);
		setTimeout(onDone, 4000);
		setTimeout(refreshUsdg, 4000);
	}

	async function run(to: string, data_: string, done: string) {
		setBusy(true);
		setNote(null);
		try {
			const hash = await wallet.send(to, data_);
			sent(hash, done);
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

	function track(amountIn: bigint) {
		trackMetrics({
			eventMessage: "Deposit sent",
			chain: pool.chain,
			pool_id: pool.id,
			pool_name: pool.label,
			eventProperties: { tranche: trancheId, amount: amountIn.toString() },
		});
	}

	/** SPY the user already holds: EIP-2612 permit + deposit in one tx. */
	async function depositSpyPermit() {
		if (amount === null || !wallet.address) return;
		setBusy(true);
		setNote(null);
		try {
			const now = BigInt(Math.floor(Date.now() / 1000));
			const deadline = now + 3600n;
			const nonce = await readSpyNonce(wallet.address);
			const typed = spyPermitTypedData(wallet.address, amount, nonce, deadline);
			const sig = splitSignature(await wallet.signTypedData(typed));
			const data_ = encodeDepositWithPermit(
				trancheId,
				amount,
				deadline,
				sig.v,
				sig.r,
				sig.s,
			);
			const hash = await wallet.send(ZAP.helper, data_);
			sent(hash, "Sent.");
			track(amount);
		} catch (e) {
			setNote(e instanceof Error ? e.message : t("Transaction rejected"));
		} finally {
			setBusy(false);
		}
	}

	/** USDG: EIP-3009 authorization, swap to SPY and deposit in one tx. */
	async function depositUsdg() {
		if (amount === null || !wallet.address) return;
		setBusy(true);
		setNote(null);
		try {
			const q = await quoteUsdgToSpy(amount, ZAP.helper);
			if (!q.ok) throw new Error(t("No swap route right now"));
			const now = BigInt(Math.floor(Date.now() / 1000));
			const validAfter = 0n;
			const validBefore = now + 3600n;
			const nonce = randomNonce();
			const typed = usdgAuthTypedData(wallet.address, amount, validAfter, validBefore, nonce);
			const sig = splitSignature(await wallet.signTypedData(typed));
			const data_ = encodeZapWithAuthorization(
				trancheId,
				amount,
				q.minBuyAmount,
				q.data,
				validAfter,
				validBefore,
				nonce,
				sig.v,
				sig.r,
				sig.s,
			);
			const hash = await wallet.send(ZAP.helper, data_);
			sent(hash, "Sent.");
			track(amount);
		} catch (e) {
			setNote(e instanceof Error ? e.message : t("Transaction rejected"));
		} finally {
			setBusy(false);
		}
	}

	async function deposit() {
		if (amount === null) return;
		if (zapReady) {
			if (usdgMode) await depositUsdg();
			else await depositSpyPermit();
			return;
		}
		const ok = await run(
			vaultAddr,
			encode(SIG.deposit, trancheId, amount),
			"Sent.",
		);
		if (ok) track(amount);
	}

	/** Pay in TON USDT: Omniston swaps it into the pool asset on the EVM chain. */
	async function payFromTon() {
		if (!bridgeTarget || !quote || amount === null || auth.status !== "authorized") return;
		setBusy(true);
		setNote(null);
		try {
			await auth.depositTonToEvm({ quote, target: bridgeTarget });
			track(amount);
			setRaw("");
			setTonBal((b) => (b !== null && b > amount ? b - amount : 0n));
			setNote(
				t("You will receive about {amount} {token} on {chain}. It usually arrives within a few minutes.", {
					amount: formatAssetAmount(quote.outputUnits, bridgeTarget.asset.meta.decimals, 2),
					token: bridgeTarget.token,
					chain: bridgeTarget.name,
				}),
			);
			// The bridged asset is the pool asset: deposit it right away when the
			// vault is already approved, otherwise hand over to approve + deposit.
			if (w?.allowance !== undefined && w.allowance >= amount) {
				const hash = await wallet.send(vaultAddr, encode(SIG.deposit, trancheId, amount));
				setNote(`${t("Bridged and deposited.")} ${hash.slice(0, 10)}…`);
			} else {
				setPayWith("spy");
				setNote(
					t("Bridged: the asset is now in your EVM wallet. Approve it once, then deposit."),
				);
			}
			setTimeout(onDone, 2500);
			setTimeout(refreshTon, 2500);
		} catch (e) {
			setNote(e instanceof Error ? e.message : t("Transaction rejected"));
		} finally {
			setBusy(false);
		}
	}

	const bal = tonMode ? tonBal : usdgMode ? usdgBal : w?.balance;

	function switchPay(next: "spy" | "usdg" | "ton") {
		setPayWith(next);
		setRaw("");
		setNote(null);
	}

	if (!supported) {
		return (
			<section className={css.panel}>
				<header className={css.head}>
					<h2 className={css.title}>{t("Deposit into {tier}", { tier: meta.name })}</h2>
				</header>
				<p className={css.note}>
					{t("The embedded wallet does not support {chain} yet, so deposits on this network are unavailable in the mini app. Choose a pool on Arbitrum, Base or Robinhood Chain instead.", {
						chain: chainName,
					})}
				</p>
			</section>
		);
	}

	return (
		<section className={css.panel}>
			<header className={css.head}>
				<h2 className={css.title}>{t("Deposit into {tier}", { tier: meta.name })}</h2>
				<button
					type="button"
					className={`${css.balance} num`}
					onClick={() =>
						bal !== null &&
						bal !== undefined &&
						setRaw(fmtAmount(bal, Number(decimals), decimals).replace(/[\s,]/g, ""))
					}
					disabled={!bal || bal === 0n}
				>
					{bal !== null && bal !== undefined ? fmtAmount(bal, 2, decimals) : "…"}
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
							<span className="muted small">
								{t("Your EVM wallet on {chain}", { chain: chainName })}
							</span>
							<div className={css.fundingAddr}>
								<span className={css.fundingText}>{wallet.address}</span>
								<button type="button" className={css.copyBtn} onClick={() => void copyAddress()}>
									{copied ? t("Copied") : t("Copy")}
								</button>
							</div>
							<p className={css.note}>
								{wrap
									? t("Send {base} on {chain} to this address, then wrap it into {asset} above. The balance updates once the transfer confirms.", {
											base: wrap.underlyingSymbol,
											asset: pool.asset,
											chain: chainName,
										})
									: t("Send {asset} on {chain} to this address. The balance updates once the transfer confirms.", {
											asset: pool.asset,
											chain: chainName,
										})}
							</p>
							{bridgeReady && (
								<p className={css.note}>
									{t("No {asset} on {chain}? Switch to the TON USDT tab: USDT is swapped from your TON wallet and delivered to this address.", {
										asset: pool.asset,
										chain: chainName,
									})}
								</p>
							)}
							{usdgMode && (
								<p className={css.note}>
									{t("USDG you already hold on {chain} also works: the swap and the deposit happen in one transaction.", {
										chain: chainName,
									})}
								</p>
							)}
						</div>
					)}
				</div>
			)}

			{(zapReady || bridgeReady) && (
				<div className={css.modes}>
					<button
						type="button"
						className={payWith === "spy" ? css.modeOn : css.mode}
						onClick={() => switchPay("spy")}
						disabled={busy}
					>
						{pool.asset}
					</button>
					{zapReady && (
						<button
							type="button"
							className={payWith === "usdg" ? css.modeOn : css.mode}
							onClick={() => switchPay("usdg")}
							disabled={busy}
						>
							USDG
						</button>
					)}
					{bridgeReady && (
						<button
							type="button"
							className={payWith === "ton" ? css.modeOn : css.mode}
							onClick={() => switchPay("ton")}
							disabled={busy}
						>
							{t("TON USDT")}
						</button>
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
						disabled={busy || bal === null || bal === undefined || bal === 0n}
						onClick={() =>
							bal !== null &&
							bal !== undefined &&
							setRaw(
								fmtAmount((bal * BigInt(pct)) / 100n, Number(decimals), decimals).replace(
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
					disabled={busy || bal === null || bal === undefined || bal === 0n}
					onClick={() =>
						bal !== null &&
						bal !== undefined &&
						setRaw(fmtAmount(bal, Number(decimals), decimals).replace(/[\s,]/g, ""))
					}
				>
					{t("Max")}
				</button>
			</div>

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
				onClick={() => void (tonMode ? payFromTon() : needsApproval ? approve() : deposit())}
				disabled={
					busy ||
					!!problem ||
					amount === null ||
					(tonMode && (!quote || quoteLoading || quoteError !== null))
				}
			>
				{busy
					? t("Sending…")
					: tonMode
						? quoteLoading
							? t("Getting a quote…")
							: t("Bridge & deposit")
						: needsApproval
							? t("Approve {asset}", { asset: pool.asset })
							: usdgMode
								? t("Swap & deposit")
								: t("Deposit")}
			</button>

			{problem && <p className={css.problem}>{problem}</p>}
			{!w && walletError && !paused && (
				<p className={css.note}>
					{walletError}{" "}
					{onRetry && (
						<button type="button" className={css.retry} onClick={onRetry}>
							{t("Retry")}
						</button>
					)}
				</p>
			)}
			{usdgMode && usdgFailed && (
				<p className={css.note}>
					{t("Couldn't load balance")}{" "}
					<button type="button" className={css.retry} onClick={refreshUsdg}>
						{t("Retry")}
					</button>
				</p>
			)}
			{tonMode && tonFailed && (
				<p className={css.note}>
					{t("Couldn't load balance")}{" "}
					<button type="button" className={css.retry} onClick={refreshTon}>
						{t("Retry")}
					</button>
				</p>
			)}
			{note && <p className={css.note}>{note}</p>}

			{tonMode && bridgeTarget && quote && (
				<p className={css.note}>
					{t("You will receive about {amount} {token} on {chain}. It usually arrives within a few minutes.", {
						amount: formatAssetAmount(quote.outputUnits, bridgeTarget.asset.meta.decimals, 2),
						token: bridgeTarget.token,
						chain: bridgeTarget.name,
					})}
				</p>
			)}
			{tonMode && quoteError && <p className={css.problem}>{quoteError}</p>}

			{zapReady && (
				<p className={css.note}>
					{usdgMode
						? t("Paid in USDG: the swap to SPY and the deposit happen in one transaction.")
						: t("Paid in SPY: one signature and one transaction, no separate approval.")}
				</p>
			)}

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
