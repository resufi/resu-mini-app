import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import { useBridgeQuote } from "../../hooks/useBridgeQuote.ts";
import {
	DEPOSIT_TARGETS,
	MIN_BRIDGE_USD,
	TON_USDT,
	WITHDRAW_SOURCES,
	fetchEvmTokenBalance,
	fetchTonUsdtBalance,
	formatAssetAmount,
	formatAssetInputAmount,
	quoteFeeUnits,
	quotePriceImpact,
	validateBridgeAmount,
	type BridgeTarget,
	type EvmBridgeChain,
} from "../../lib/bridge.ts";
import { t } from "../../i18n/index.ts";
import sc from "../SolanaConnect/SolanaConnect.module.css";
import css from "./Bridge.module.css";

export type BridgeMode = "deposit" | "withdraw";

type Phase = "idle" | "signing" | "submitting" | "done";

const TON_ADDRESS_RE = /^(?:[A-Za-z0-9+/_-]{48}|-?\d+:[0-9a-fA-F]{64})$/;

export function BridgeModal({
	mode,
	onClose,
	onGoToChain,
}: {
	mode: BridgeMode;
	onClose: () => void;
	onGoToChain: (chain: EvmBridgeChain) => void;
}) {
	const auth = useWalletAuthContext();
	const authorized = auth.status === "authorized" ? auth : null;

	const targets = mode === "deposit" ? DEPOSIT_TARGETS : WITHDRAW_SOURCES;
	const [chainKey, setChainKey] = useState<EvmBridgeChain>(targets[0].chain);
	const target: BridgeTarget = targets.find((x) => x.chain === chainKey) ?? targets[0];

	const inputAsset = mode === "deposit" ? TON_USDT : target.asset;
	const outputAsset = mode === "deposit" ? target.asset : TON_USDT;
	const decimals = inputAsset.meta.decimals;
	const outputDecimals = outputAsset.meta.decimals;

	const [amount, setAmount] = useState("");
	const [recipient, setRecipient] = useState<string | null>(null);
	const recipientValue = recipient ?? authorized?.tonAddress ?? "";
	const [balance, setBalance] = useState<string | null>(null);
	const [balanceTick, setBalanceTick] = useState(0);
	const [phase, setPhase] = useState<Phase>("idle");
	const [error, setError] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [doneUnits, setDoneUnits] = useState<string | null>(null);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const tonAddress = authorized?.tonAddress ?? null;
	const evmAddress = authorized?.evmAddress ?? null;

	useEffect(() => {
		let cancelled = false;
		setBalance(null);
		if (!authorized || !tonAddress) return;
		let load: Promise<string>;
		if (mode === "deposit") {
			load = fetchTonUsdtBalance(tonAddress);
		} else if (evmAddress) {
			load = fetchEvmTokenBalance(target, evmAddress);
		} else {
			return;
		}
		void load.then(
			(next) => {
				if (!cancelled) setBalance(next);
			},
			() => {
				if (!cancelled) setBalance(null);
			},
		);
		return () => {
			cancelled = true;
		};
		// authorized identity changes on every provider render; depend on the addresses instead.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [mode, target, tonAddress, evmAddress, balanceTick]);

	const amountError = useMemo(() => {
		if (!authorized || phase === "done") return null;
		return validateBridgeAmount(amount, decimals, balance);
	}, [authorized, amount, balance, decimals, phase]);

	const recipientError = useMemo(() => {
		if (mode !== "withdraw" || !authorized || phase === "done") return null;
		const value = recipientValue.trim();
		if (!value) return t("Enter recipient address");
		if (!TON_ADDRESS_RE.test(value)) return t("Invalid TON address");
		return null;
	}, [mode, authorized, phase, recipientValue]);

	const quoteEnabled =
		authorized !== null &&
		phase !== "done" &&
		amount.trim() !== "" &&
		amountError === null &&
		(mode === "deposit" || recipientError === null);

	const { quote, loading: quoteLoading, error: quoteError } = useBridgeQuote({
		amount,
		inputAsset,
		outputAsset,
		enabled: quoteEnabled,
	});

	const busy = phase === "signing" || phase === "submitting";
	const canSubmit =
		authorized !== null &&
		!busy &&
		phase !== "done" &&
		amountError === null &&
		recipientError === null &&
		quote !== null &&
		!quoteLoading;

	function switchTarget(next: EvmBridgeChain) {
		if (busy) return;
		setChainKey(next);
		setError(null);
	}

	async function copyAddress() {
		if (!evmAddress) return;
		try {
			await navigator.clipboard.writeText(evmAddress);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1500);
		} catch {
			// Clipboard can be blocked inside the Telegram webview: the address stays visible.
		}
	}

	async function submit() {
		if (!authorized || !quote || !canSubmit) return;
		if (mode === "deposit" && !evmAddress) {
			authorized.ensureKeystores();
			return;
		}
		if (mode === "withdraw" && !authorized.evmReady) {
			authorized.ensureKeystores();
			return;
		}
		setError(null);
		setPhase("signing");
		try {
			if (mode === "deposit") {
				await authorized.depositTonToEvm({
					quote,
					target,
					onWalletSigned: () => setPhase("submitting"),
				});
			} else {
				await authorized.withdrawEvmToTon({
					quote,
					source: target,
					recipient: recipientValue.trim(),
					onWalletSigned: () => setPhase("submitting"),
				});
			}
			setDoneUnits(quote.outputUnits);
			setPhase("done");
			setAmount("");
			setBalanceTick((n) => n + 1);
		} catch (e) {
			setError(e instanceof Error && e.message ? e.message : t("Transaction rejected"));
			setPhase("idle");
		}
	}

	const impact = quote ? quotePriceImpact(quote) : 0;
	const fee = quote ? quoteFeeUnits(quote) : 0n;
	const balanceText =
		balance === null ? "…" : `${formatAssetAmount(balance, decimals, 2)} ${inputAsset.meta.symbol}`;

	const body = (
		<div
			className={sc.backdrop}
			onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
		>
			<div
				className={`${sc.modal} ${css.modal}`}
				role="dialog"
				aria-modal="true"
				aria-label={mode === "deposit" ? t("Deposit") : t("Withdraw")}
			>
				<button
					type="button"
					className={`${sc.corner} ${sc.close}`}
					onClick={onClose}
					disabled={busy}
					aria-label={t("Close")}
				>
					×
				</button>

				<div className={sc.head}>
					<h2 className={sc.title}>{mode === "deposit" ? t("Deposit") : t("Withdraw")}</h2>
					<p className={sc.hint}>
						{mode === "deposit"
							? t("Deposit USDT on TON and receive it on your EVM wallet.")
							: t("Move funds from your EVM wallet back to TON.")}
					</p>
				</div>

				{auth.status === "unavailable" ? (
					<p className={css.error}>{t("Wallet connection is not configured.")}</p>
				) : !authorized ? (
					<div className={css.body}>
						{auth.status === "error" && <p className={css.error}>{auth.error.message}</p>}
						{auth.status === "unauthorized" ? (
							<button
								type="button"
								className={css.submit}
								onClick={() => void auth.openAuthModal()}
							>
								{t("Connect TON wallet")}
							</button>
						) : auth.status === "error" ? (
							<button type="button" className={css.submit} onClick={() => void auth.retry()}>
								{t("Retry")}
							</button>
						) : (
							<button type="button" className={css.submit} disabled>
								{t("Connecting…")}
							</button>
						)}
					</div>
				) : phase === "done" ? (
					<div className={css.done}>
						<h3 className={css.doneTitle}>
							{mode === "deposit" ? t("Deposit submitted") : t("Withdrawal submitted")}
						</h3>
						<p className={sc.hint}>
							{doneUnits
								? t("You will receive about {amount} {token} on {chain}. It usually arrives within a few minutes.", {
										amount: formatAssetAmount(doneUnits, outputDecimals, 2),
										token: outputAsset.meta.symbol,
										chain: target.name,
									})
								: t("The cross-chain transfer is in progress.")}
						</p>
						<div className={css.doneActions}>
							{mode === "deposit" && (
								<button
									type="button"
									className={css.submit}
									onClick={() => {
										onGoToChain(target.chain);
										onClose();
									}}
								>
									{t("Go to tranches")}
								</button>
							)}
							<button
								type="button"
								className={`${css.submit} ${css.submitGhost}`}
								onClick={onClose}
							>
								{t("Close")}
							</button>
						</div>
					</div>
				) : (
					<div className={css.body}>
						<div className={css.field}>
							<span className={css.label}>{t("Payment method")}</span>
							<span className={css.value}>
								{mode === "deposit"
									? t("USDT on TON from your TON wallet")
									: t("{token} on {chain} from your EVM wallet", {
											token: inputAsset.meta.symbol,
											chain: target.name,
										})}
							</span>
						</div>

						<div className={css.field}>
							<span className={css.label}>{t("Token")}</span>
							<span className={css.value}>
								{inputAsset.meta.symbol} ({inputAsset.meta.display_name})
							</span>
						</div>

						<div className={css.field}>
							<span className={css.label}>{t("Chain")}</span>
							<div className={css.chains}>
								{targets.map((x) => (
									<button
										key={x.chain}
										type="button"
										className={x.chain === target.chain ? `${css.chain} ${css.chainOn}` : css.chain}
										onClick={() => switchTarget(x.chain)}
										disabled={busy || targets.length === 1}
									>
										{x.name} · {x.token}
									</button>
								))}
							</div>
						</div>

						{mode === "deposit" ? (
							<div className={css.field}>
								<span className={css.label}>{t("Your EVM wallet")}</span>
								{evmAddress ? (
									<div className={css.address}>
										<span className={css.addressText}>{evmAddress}</span>
										<button type="button" className={css.copy} onClick={() => void copyAddress()}>
											{copied ? t("Copied") : t("Copy")}
										</button>
									</div>
								) : (
									<button
										type="button"
										className={css.submit}
										onClick={() => authorized?.ensureKeystores()}
									>
										{t("Create EVM wallet")}
									</button>
								)}
								<p className={css.hint}>
									{t("USDT is swapped into {token} on {chain} through Omniston and arrives at this wallet, which you use for staking. Confirm the transfer in your TON wallet — nothing needs to be sent to this address manually.", {
										token: target.token,
										chain: target.name,
									})}
								</p>
							</div>
						) : (
							<div className={css.field}>
								<span className={css.label}>{t("Recipient address")}</span>
								<input
									className={css.textInput}
									value={recipientValue}
									onChange={(e) => setRecipient(e.target.value)}
									placeholder={t("TON wallet address")}
									spellCheck={false}
									autoComplete="off"
									disabled={busy}
								/>
								{recipientValue.trim() && recipientError && (
									<p className={css.error}>{recipientError}</p>
								)}
							</div>
						)}

						<div className={css.field}>
							<span className={css.label}>{mode === "deposit" ? t("Amount to deposit") : t("Amount")}</span>
							<div className={css.amountWrap}>
								<input
									className={`${css.input} num`}
									inputMode="decimal"
									placeholder="0"
									value={amount}
									onChange={(e) => {
										setAmount(e.target.value);
										setError(null);
									}}
									aria-label={t("Amount")}
									disabled={busy}
								/>
								<span className={css.symbol}>{inputAsset.meta.symbol}</span>
							</div>
							<div className={css.balanceRow}>
								<span className="num">
									{mode === "deposit" ? t("Balance on TON") : t("Balance")}: {balanceText}
								</span>
								<button
									type="button"
									className={css.max}
									disabled={busy || !balance || balance === "0"}
									onClick={() => balance && setAmount(formatAssetInputAmount(balance, decimals))}
								>
									{t("Max")}
								</button>
							</div>
						</div>

						{(amountError || quoteError) && (
							<p className={css.error}>{amountError ?? quoteError}</p>
						)}

						{(quoteLoading || quote) && (
							<div className={css.facts}>
								<div className={css.fact}>
									<span className={css.factLabel}>{t("You receive")}</span>
									<span className={`${css.factValue} num`}>
										{quote
											? `${formatAssetAmount(quote.outputUnits, outputDecimals, 2)} ${outputAsset.meta.symbol}`
											: "…"}
									</span>
								</div>
								<div className={css.fact}>
									<span className={css.factLabel}>{t("Price impact")}</span>
									<span className={`${css.factValue} num`}>
										{quote && !quoteLoading ? `${(impact * 100).toFixed(2)}%` : "…"}
									</span>
								</div>
								<div className={css.fact}>
									<span className={css.factLabel}>{t("Provider fees")}</span>
									<span className={`${css.factValue} num`}>
										{quote && !quoteLoading
											? `${formatAssetAmount(fee, decimals, 4)} ${inputAsset.meta.symbol}`
											: "…"}
									</span>
								</div>
								<div className={css.fact}>
									<span className={css.factLabel}>{t("Max slippage")}</span>
									<span className={css.factValue}>{t("Locked by quote")}</span>
								</div>
							</div>
						)}

						<ul className={css.warnings}>
							{mode === "deposit" ? (
								<>
									<li>{t("Minimum deposit is ${min}", { min: MIN_BRIDGE_USD })}</li>
									<li>{t("The quote is requested live from Omniston for this amount.")}</li>
									<li>{t("Deposits are processed by a third-party provider and usually arrive within a few minutes.")}</li>
								</>
							) : (
								<>
									<li>{t("Minimum withdrawal is ${min}", { min: MIN_BRIDGE_USD })}</li>
									<li>{t("Withdrawals are processed by a third-party provider and may take a few minutes.")}</li>
								</>
							)}
						</ul>

						{error && <p className={css.error}>{error}</p>}

						<button
							type="button"
							className={css.submit}
							disabled={!canSubmit}
							onClick={() => void submit()}
						>
							{phase === "signing"
								? t("Confirm in wallet…")
								: phase === "submitting"
									? mode === "deposit"
										? t("Depositing…")
										: t("Withdrawing…")
									: mode === "deposit"
										? t("Deposit")
										: t("Withdraw")}
						</button>
					</div>
				)}
			</div>
		</div>
	);

	return createPortal(body, document.body);
}
