import { amountInput } from "../../lib/format.ts";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import type { ChainId } from "../../lib/chains.ts";
import { t } from "../../i18n/index.ts";
import { findPool } from "../../lib/pools.ts";
import { fetchAssetBalance } from "../../lib/solana.ts";
import { AssetIcon, ChainDot } from "../AssetPicker/AssetIcon.tsx";
import sc from "./BridgeShell.module.css";
import css from "./Bridge.module.css";

export type BridgeMode = "deposit" | "withdraw";

type Phase = "idle" | "signing" | "submitting" | "done";

/** The deposit dialog covers both destination chains: EVM through Omniston and
 * Solana by a direct SPL transfer to the embedded wallet. EVM is always first. */
type DepositChain = "evm" | "solana";

type TokenKey = "USDT" | "USDC";

type ChainOption = {
	key: string;
	chain: ChainId;
	name: string;
	/** Token label on this destination chain, e.g. USD₮0 on Arbitrum. */
	token: string;
	tokenKey: TokenKey;
	evm: BridgeTarget | null;
};

const SOLANA_OPTION: ChainOption = {
	key: "solana",
	chain: "solana",
	name: "Solana",
	token: "USDC",
	tokenKey: "USDC",
	evm: null,
};

function TetherIcon({ size }: { size: number }) {
	return (
		<svg className={css.tether} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
			<circle cx="12" cy="12" r="11" fill="#26a17b" />
			<rect x="5.2" y="5.4" width="13.6" height="2.6" rx="0.4" fill="#ffffff" />
			<rect x="10.7" y="7.4" width="2.6" height="11.2" fill="#ffffff" />
			<ellipse cx="12" cy="12.2" rx="5.6" ry="2.9" fill="none" stroke="#ffffff" strokeWidth="1.8" />
		</svg>
	);
}

function TokenMark({ symbol, size = 28 }: { symbol: TokenKey; size?: number }) {
	if (symbol === "USDC") return <AssetIcon asset="USDC" size={size} />;
	return <TetherIcon size={size} />;
}

function ChevronIcon({ open }: { open: boolean }) {
	return (
		<svg
			className={open ? `${css.chevron} ${css.chevronOpen}` : css.chevron}
			viewBox="0 0 24 24"
			width="18"
			height="18"
			aria-hidden="true"
		>
			<path d="m6.5 9.5 5.5 5.5 5.5-5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

function CheckIcon() {
	return (
		<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
			<path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

function CopyIcon() {
	return (
		<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
			<rect x="8.5" y="8.5" width="11" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
			<path d="M15.5 8.5V6.6a2 2 0 0 0-2-2H6.6a2 2 0 0 0-2 2v6.9a2 2 0 0 0 2 2h1.9" fill="none" stroke="currentColor" strokeWidth="1.7" />
		</svg>
	);
}

function WarnIcon() {
	return (
		<svg className={css.warnIcon} viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
			<path d="M12 3.2 22 19.6a1 1 0 0 1-.87 1.5H2.87a1 1 0 0 1-.87-1.5L12 3.2Z" fill="currentColor" />
			<path d="M12 9.4v4.4" fill="none" stroke="var(--bg)" strokeWidth="1.9" strokeLinecap="round" />
			<circle cx="12" cy="17" r="1.1" fill="var(--bg)" />
		</svg>
	);
}

function FactIcon({ kind }: { kind: "receive" | "impact" | "fees" | "slippage" | "time" }) {
	let body: ReactNode;
	if (kind === "receive") {
		body = <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19.5h14" />;
	} else if (kind === "impact") {
		body = <path d="m4.5 16 4.8-4.8 3.6 3 6.6-7.2M15 7h4.5v4.5" />;
	} else if (kind === "fees") {
		body = <path d="M12 3.5v17M16 7.5c-.8-1.3-2.2-2-4-2-2 0-3.5 1-3.5 2.7 0 1.8 1.6 2.3 3.7 2.8 2.3.5 3.8 1.1 3.8 2.9 0 1.8-1.6 2.8-3.8 2.8-1.9 0-3.4-.7-4.2-2.2" />;
	} else if (kind === "slippage") {
		body = (
			<>
				<path d="M5.5 18.5 18.5 5.5" />
				<circle cx="8" cy="8" r="2" />
				<circle cx="16" cy="16" r="2" />
			</>
		);
	} else {
		body = (
			<>
				<circle cx="12" cy="12" r="8.5" />
				<path d="M12 7.5V12l3 2" />
			</>
		);
	}
	return (
		<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
			{body}
		</svg>
	);
}

function Fact({
	icon,
	label,
	value,
	numeric,
}: {
	icon: ReactNode;
	label: string;
	value: ReactNode;
	numeric?: boolean;
}) {
	return (
		<div className={css.fact}>
			<span className={css.factIcon}>{icon}</span>
			<span className={css.factLabel}>{label}</span>
			<span className={numeric ? `${css.factValue} num` : css.factValue}>{value}</span>
		</div>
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
	const [tokenKey, setTokenKey] = useState<TokenKey>("USDT");
	const [openMenu, setOpenMenu] = useState<"token" | "chain" | null>(null);
	const tokenMenuRef = useRef<HTMLDivElement>(null);
	const chainMenuRef = useRef<HTMLDivElement>(null);

	const solanaPool = findPool("solana-p0");
	const solanaAddress = authorized?.solanaAddress ?? null;

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			if (openMenu) {
				setOpenMenu(null);
				return;
			}
			onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [openMenu, onClose]);

	useEffect(() => {
		if (!openMenu) return;
		const onDown = (e: PointerEvent) => {
			const el = openMenu === "token" ? tokenMenuRef.current : chainMenuRef.current;
			if (el && !el.contains(e.target as Node)) setOpenMenu(null);
		};
		document.addEventListener("pointerdown", onDown);
		return () => document.removeEventListener("pointerdown", onDown);
	}, [openMenu]);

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

	const allChainOptions: ChainOption[] = [
		...targets.map((tg) => ({
			key: tg.chain as string,
			chain: tg.chain as ChainId,
			name: tg.name,
			token: tg.token,
			tokenKey: (tg.chain === "base" ? "USDC" : "USDT") as TokenKey,
			evm: tg,
		})),
		...(mode === "deposit" ? [SOLANA_OPTION] : []),
	];
	const tokenChoices = Array.from(new Set(allChainOptions.map((o) => o.tokenKey)));
	const activeToken: TokenKey = tokenChoices.includes(tokenKey) ? tokenKey : tokenChoices[0];
	const chainOptions = allChainOptions.filter((o) => o.tokenKey === activeToken);
	const onSolana = mode === "deposit" && depositChain === "solana";
	const selectedOption =
		chainOptions.find((o) => o.key === (onSolana ? "solana" : target.chain)) ?? chainOptions[0];

	function selectToken(next: TokenKey) {
		setOpenMenu(null);
		if (busy) return;
		setError(null);
		setTokenKey(next);
		const first = allChainOptions.find((o) => o.tokenKey === next);
		if (!first) return;
		if (first.key === "solana") {
			setDepositChain("solana");
			return;
		}
		setDepositChain("evm");
		if (first.evm) switchTarget(first.evm.chain);
	}

	function selectOption(opt: ChainOption) {
		setOpenMenu(null);
		if (busy) return;
		setError(null);
		setTokenKey(opt.tokenKey);
		if (opt.key === "solana") {
			setDepositChain("solana");
			return;
		}
		setDepositChain("evm");
		if (opt.evm) switchTarget(opt.evm.chain);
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
		setOpenMenu(null);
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

	const copyButton = (text: string | null, key: "evm" | "solana") => (
		<button
			type="button"
			className={copied === key ? `${css.copyBtn} ${css.copyBtnOn}` : css.copyBtn}
			onClick={() => void copyText(text, key)}
			aria-label={copied === key ? t("Copied") : t("Copy")}
		>
			{copied === key ? <CheckIcon /> : <CopyIcon />}
		</button>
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
						<div className={css.field}>
							<span className={css.label}>{t("Token")}</span>
							<div className={css.selectWrap} ref={tokenMenuRef}>
								<button
									type="button"
									className={css.selectBtn}
									onClick={() => setOpenMenu((v) => (v === "token" ? null : "token"))}
									disabled={busy || tokenChoices.length === 1}
									aria-haspopup="listbox"
									aria-expanded={openMenu === "token"}
								>
									<TokenMark symbol={activeToken} />
									<span className={css.selectMain}>{activeToken}</span>
									{tokenChoices.length > 1 && <ChevronIcon open={openMenu === "token"} />}
								</button>
								{openMenu === "token" && (
									<div className={css.menu} role="listbox" aria-label={t("Token")}>
										{tokenChoices.map((tk) => {
											const on = tk === activeToken;
											const chains = allChainOptions
												.filter((o) => o.tokenKey === tk)
												.map((o) => o.name)
												.join(" · ");
											return (
												<button
													key={tk}
													type="button"
													role="option"
													aria-selected={on}
													className={on ? `${css.menuItem} ${css.menuItemOn}` : css.menuItem}
													onClick={() => selectToken(tk)}
												>
													<TokenMark symbol={tk} size={24} />
													<span className={css.selectMain}>{tk}</span>
													<span className={css.menuToken}>{chains}</span>
													{on && (
														<span className={css.menuCheck}>
															<CheckIcon />
														</span>
													)}
												</button>
											);
										})}
									</div>
								)}
							</div>
						</div>

						<div className={css.field}>
							<div className={css.labelRow}>
								<span className={css.label}>{t("Chain")}</span>
								<span className={css.labelHint}>
									{t("min ${min}", { min: minUsd })}
								</span>
							</div>
							<div className={css.selectWrap} ref={chainMenuRef}>
								<button
									type="button"
									className={css.selectBtn}
									onClick={() => setOpenMenu((v) => (v === "chain" ? null : "chain"))}
									disabled={busy || chainOptions.length === 1}
									aria-haspopup="listbox"
									aria-expanded={openMenu === "chain"}
								>
									<ChainDot chain={selectedOption.chain} size={22} />
									<span className={css.selectMain}>{selectedOption.name}</span>
									<span className={css.selectSub}>{selectedOption.token}</span>
									{chainOptions.length > 1 && <ChevronIcon open={openMenu === "chain"} />}
								</button>
								{openMenu === "chain" && (
									<div className={css.menu} role="listbox" aria-label={t("Chain")}>
										{chainOptions.map((opt) => {
											const on = opt.key === selectedOption.key;
											return (
												<button
													key={opt.key}
													type="button"
													role="option"
													aria-selected={on}
													className={on ? `${css.menuItem} ${css.menuItemOn}` : css.menuItem}
													onClick={() => selectOption(opt)}
												>
													<ChainDot chain={opt.chain} size={20} />
													<span className={css.selectMain}>{opt.name}</span>
													<span className={css.menuToken}>{opt.token}</span>
													{on && (
														<span className={css.menuCheck}>
															<CheckIcon />
														</span>
													)}
												</button>
											);
										})}
									</div>
								)}
							</div>
						</div>

						{onSolana ? (
							<div className={css.warn}>
								<WarnIcon />
								<div className={css.warnBody}>
									<span className={css.warnTitle}>{t("Only USDC on Solana")}</span>
									<span className={css.warnText}>
										{t("Sending other tokens or from another network may lose your funds.")}
									</span>
								</div>
							</div>
						) : (
							<>
								<div className={css.warn}>
									<WarnIcon />
									<div className={css.warnBody}>
										<span className={css.warnTitle}>
											{mode === "deposit"
												? t("Minimum deposit: ${min}", { min: MIN_BRIDGE_USD })
												: t("Minimum withdrawal: ${min}", { min: MIN_WITHDRAW_USD })}
										</span>
										<span className={css.warnText}>
											{mode === "deposit"
												? t("Deposits below the minimum are not sent.")
												: t("Withdrawals below the minimum are not sent.")}
										</span>
									</div>
								</div>
								<div className={css.warn}>
									<WarnIcon />
									<div className={css.warnBody}>
										<span className={css.warnText}>
											{t("Transfers from other networks are processed by a third-party provider Omniston (STON.fi). If you have any issues with a transfer, contact support.")}
										</span>
									</div>
								</div>
							</>
						)}

						{onSolana ? (
							<div className={css.field}>
								<span className={css.label}>{t("Your Solana wallet")}</span>
								{solanaAddress ? (
									<div className={css.address}>
										<span className={css.addressText}>{solanaAddress}</span>
										{copyButton(solanaAddress, "solana")}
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
								{mode === "deposit" ? (
									<div className={css.field}>
										<span className={css.label}>{t("Your EVM wallet")}</span>
										{evmAddress ? (
											<div className={css.address}>
												<span className={css.addressText}>{evmAddress}</span>
												{copyButton(evmAddress, "evm")}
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
									<span className={css.label}>
										{mode === "deposit" ? t("Amount to deposit") : t("Amount")}
									</span>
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
											onClick={() =>
												balance && setAmount(formatAssetInputAmount(balance, decimals))
											}
										>
											{t("Max")}
										</button>
									</div>
								</div>

								{(amountError || quoteError) && (
									<p className={css.error}>{amountError ?? quoteError}</p>
								)}

								<div className={css.facts}>
									<Fact
										icon={<FactIcon kind="receive" />}
										label={t("You receive")}
										value={
											quote && !quoteLoading
												? `${formatAssetAmount(quote.outputUnits, outputDecimals, 2)} ${outputAsset.meta.symbol}`
												: "…"
										}
										numeric
									/>
									<Fact
										icon={<FactIcon kind="impact" />}
										label={t("Price impact")}
										value={quote && !quoteLoading ? `${(impact * 100).toFixed(2)}%` : "…"}
										numeric
									/>
									<Fact
										icon={<FactIcon kind="fees" />}
										label={t("Provider fees")}
										value={
											quote && !quoteLoading
												? `${formatAssetAmount(fee, decimals, 4)} ${inputAsset.meta.symbol}`
												: "…"
										}
										numeric
									/>
									<Fact
										icon={<FactIcon kind="slippage" />}
										label={t("Max slippage")}
										value={t("Locked by quote")}
									/>
									<Fact
										icon={<FactIcon kind="time" />}
										label={t("Processing time")}
										value={t("A few minutes")}
									/>
								</div>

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
					</div>
				)}
			</div>
		</div>
	);

	return createPortal(body, document.body);
}
