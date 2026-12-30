import { amountInput } from "../../lib/format.ts";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import { useBridgeQuote } from "../../hooks/useBridgeQuote.ts";
import {
	DEPOSIT_TARGETS,
	MIN_BRIDGE_USD,
	MIN_WITHDRAW_USD,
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
import { findPool } from "../../lib/pools.ts";
import { fetchAssetBalance } from "../../lib/solana.ts";
import sc from "./BridgeShell.module.css";
import css from "./Bridge.module.css";

export type BridgeMode = "deposit" | "withdraw";

type Phase = "idle" | "signing" | "submitting" | "done";

/** The deposit dialog covers both destination chains: EVM through Omniston and
 * Solana by a direct SPL transfer to the embedded wallet. EVM is always first. */
type DepositChain = "evm" | "solana";

function EvmIcon() {
	return (
		<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
			<path d="M12 2.8 18.6 12 12 15.6 5.4 12 12 2.8Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
			<path d="M5.6 13.4 12 17l6.4-3.6L12 21.4 5.6 13.4Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
		</svg>
	);
}

function SolanaIcon() {
	return (
		<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
			<path d="M7.2 6.4h11.2l-2.4 2.4H4.8l2.4-2.4Zm-.6 4.4h11.2l2.4 2.4H6.6l-2.4-2.4Zm2.4 5.4h11.2l-2.4 2.4H6.6l2.4-2.4Z" fill="currentColor" />
		</svg>
	);
}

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
	const [copied, setCopied] = useState<"evm" | "solana" | null>(null);
	const [doneUnits, setDoneUnits] = useState<string | null>(null);
	const [depositChain, setDepositChain] = useState<DepositChain>("evm");
	const [solanaBalance, setSolanaBalance] = useState<string | null>(null);

	const solanaPool = findPool("solana-p0");
	const solanaAddress = authorized?.solanaAddress ?? null;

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

	const minUsd = mode === "deposit" ? MIN_BRIDGE_USD : MIN_WITHDRAW_USD;
	const amountError = useMemo(() => {
		if (!authorized || phase === "done") return null;
		return validateBridgeAmount(amount, decimals, balance, minUsd);
	}, [authorized, amount, balance, decimals, phase, minUsd]);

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
		(mode !== "deposit" || depositChain === "evm") &&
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

	useEffect(() => {
		let cancelled = false;
		setSolanaBalance(null);
		if (mode !== "deposit" || depositChain !== "solana" || !solanaAddress || !solanaPool?.solana) return;
		void fetchAssetBalance(solanaAddress, solanaPool.solana).then(
			(next) => {
				if (!cancelled) setSolanaBalance(next);
			},
			() => {
				if (!cancelled) setSolanaBalance(null);
			},
		);
		return () => {
			cancelled = true;
		};
	}, [mode, depositChain, solanaAddress, solanaPool]);

	async function copyText(text: string | null, key: "evm" | "solana") {
		if (!text) return;
		try {
			await navigator.clipboard.writeText(text);
			setCopied(key);
			window.setTimeout(() => setCopied(null), 1500);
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

	const chainChips = (
		<div className={css.chains} role="group" aria-label={t("Chain")}>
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
	);

	const body = (
		<div
			className={sc.backdrop}
			onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
		>
			<div
				className={`${sc.modal} ${css.modal}`}
				role="dialog"
				aria-modal="true"
				aria-label={mode === "deposit" ? t("Top up wallet") : t("Withdraw to TON")}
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
					<h2 className={sc.title}>{mode === "deposit" ? t("Top up wallet") : t("Withdraw to TON")}</h2>
					<p className={sc.hint}>
						{mode === "deposit"
							? depositChain === "solana"
								? t("Send USDC on Solana to your Solana wallet.")
								: t("Deposit USDT on TON and receive it on your EVM wallet.")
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
						{mode === "deposit" && depositChain === "solana" ? (
							<div className={css.field}>
								<span className={css.label}>{t("Your Solana wallet")}</span>
								{solanaAddress ? (
									<div className={css.address}>
										<span className={css.addressText}>{solanaAddress}</span>
										<button
											type="button"
											className={css.copy}
											onClick={() => void copyText(solanaAddress, "solana")}
										>
											{copied === "solana" ? t("Copied") : t("Copy")}
										</button>
									</div>
								) : (
									<button
										type="button"
										className={css.submit}
										onClick={() => authorized?.ensureKeystores()}
									>
										{t("Create Solana wallet")}
									</button>
								)}
								<p className={css.hint}>
									{t("Send USDC (SPL) and a little SOL for fees to this address, then deposit into a tranche on the Solana pool.")}
								</p>
								<div className={css.balanceRow}>
									<span className="num">
										{t("Balance on Solana")}:{" "}
										{solanaBalance === null
											? "…"
											: `${formatAssetAmount(solanaBalance, solanaPool?.decimals ?? 6, 2)} USDC`}
									</span>
								</div>
							</div>
						) : (
							<>
								{mode === "withdraw" && (
									<>
										<div className={css.field}>
											<span className={css.label}>{t("Payment method")}</span>
											<span className={css.value}>
												{t("{token} on {chain} from your EVM wallet", {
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
									</>
								)}

								{mode === "deposit" ? (
									chainChips
								) : (
									<div className={css.field}>
										<span className={css.label}>{t("Chain")}</span>
										{chainChips}
									</div>
								)}

								{mode === "deposit" ? (
									<div className={css.field}>
										<span className={css.label}>{t("Your EVM wallet")}</span>
										{evmAddress ? (
											<div className={css.address}>
												<span className={css.addressText}>{evmAddress}</span>
												<button
													type="button"
													className={css.copy}
													onClick={() => void copyText(evmAddress, "evm")}
												>
													{copied === "evm" ? t("Copied") : t("Copy")}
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
											{t("Swapped to {token} on {chain} via Omniston. Confirm the transfer in your TON wallet.", {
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
										setAmount(amountInput(e.target.value));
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

						{mode === "deposit" ? (
								<p className={css.hint}>
									{t("Min ${min} · arrives within a few minutes", { min: MIN_BRIDGE_USD })}
								</p>
							) : (
								<ul className={css.warnings}>
									<li>{t("Minimum withdrawal is ${min}", { min: MIN_WITHDRAW_USD })}</li>
									<li>{t("Withdrawals are processed by a third-party provider and may take a few minutes.")}</li>
								</ul>
							)}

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
								</>
						)}

						{mode === "deposit" && (
								<nav className={css.tabs} aria-label={t("Chain")}>
									<button
										type="button"
										className={depositChain === "evm" ? `${css.tab} ${css.tabOn}` : css.tab}
										onClick={() => setDepositChain("evm")}
										aria-pressed={depositChain === "evm"}
									>
										<EvmIcon />
										<span>EVM</span>
									</button>
									<button
										type="button"
										className={depositChain === "solana" ? `${css.tab} ${css.tabOn}` : css.tab}
										onClick={() => setDepositChain("solana")}
										aria-pressed={depositChain === "solana"}
									>
										<SolanaIcon />
										<span>Solana</span>
									</button>
								</nav>
							)}
						</div>
					)}
			</div>
		</div>
	);

	return createPortal(body, document.body);
}
