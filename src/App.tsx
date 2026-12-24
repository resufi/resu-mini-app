import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { DepositedTotal } from "./components/Account/DepositedTotal.tsx";

import { BALANCED, TRANCHES } from "./lib/config.ts";
import { fmtAmount, fmtBps, fmtDuration, parseAmount, shortAddress } from "./lib/format.ts";
import { explorerAddressUrl } from "./lib/explorer.ts";
import { useProtocol } from "./hooks/useProtocol.ts";
import { hasApiKey } from "./lib/chain.ts";
import { Waterfall, rateView } from "./components/Waterfall/Waterfall.tsx";
import { DepositPanel } from "./components/DepositPanel/DepositPanel.tsx";
import { PositionsPanel } from "./components/PositionsPanel/PositionsPanel.tsx";
import { Logo } from "./components/Logo/Logo.tsx";
import { ChainNotReady } from "./components/ChainNotReady/ChainNotReady.tsx";
import { NetworkControls } from "./components/NetworkControls/NetworkControls.tsx";
import { TourButton } from "./components/TourButton/TourButton.tsx";
import { LangSwitch } from "./components/LangSwitch/LangSwitch.tsx";
import { ThemeToggle } from "./components/ThemeToggle/ThemeToggle.tsx";
import { recordPositions } from "./lib/positionHistory.ts";
import { SolanaPanel, SolanaPositions } from "./components/SolanaPanel/SolanaPanel.tsx";
import { useTonAccount } from "./hooks/useTonAccount.ts";
import { useSolanaWallet } from "./hooks/useSolanaWallet.ts";
import { useEvmWallet } from "./hooks/useEvmWallet.ts";
import { EvmPanel } from "./components/EvmPanel/EvmPanel.tsx";
import { EvmPositions } from "./components/EvmPositions/EvmPositions.tsx";
import { ConnectExplainer } from "./components/ConnectExplainer/ConnectExplainer.tsx";
import { CHAINS, saveChain } from "./lib/chains.ts";
import { loadCategory, saveCategory } from "./lib/categories.ts";
import { poolsOfCategory } from "./lib/pools.ts";
import { useWalletAuthContext } from "./providers/WalletAuthProvider.tsx";
import { evmChain, EVM_CHAINS, hasEmbeddedEvm, valueDecimals } from "./lib/evm.ts";
import { findPool, loadPool, savePool, shareDecimalsOf, type Pool } from "./lib/pools.ts";
import { navigate, parseRoute, useRoute } from "./lib/route.ts";
import { DetailsSkeleton, FormSkeleton } from "./components/HeroSkeleton/HeroSkeleton.tsx";
import { TierBar } from "./components/TierBar/TierBar.tsx";
import { useTier } from "./hooks/useTier.ts";
import { Footer } from "./components/Footer/Footer.tsx";
import { DepositHero, type PickerInfo } from "./components/DepositHero/DepositHero.tsx";
import {
	sameStatus,
	type PanelHandle,
	type PanelStatus,
} from "./components/DepositHero/types.ts";
import { WithdrawAction } from "./components/WithdrawAction/WithdrawAction.tsx";
import { AssetPicker } from "./components/AssetPicker/AssetPicker.tsx";
import css from "./App.module.css";
import { trackMetrics } from "./hooks/useMetricsTracker.ts";
import { useTrackerOnMount } from "./hooks/useTrackerOnMount.ts";
import { useTrackPageTime } from "./hooks/useTrackPageTime.ts";
import { useAnalyticsUser } from "./hooks/useAnalyticsUser.ts";
import { t } from "./i18n/index.ts";
import type { WalletFunding } from "./lib/authApi.ts";

const APP_OPENED = { event_type: "App page opened" };

const initialLinkPool = () => {
	const r = parseRoute(
		typeof location === "undefined" ? "" : location.pathname,
		typeof location === "undefined" ? "" : location.hash,
	);
	return r.kind === "app" && r.pool ? findPool(r.pool) : undefined;
};

export default function App() {
	const route = useRoute();
	const [pool, setPoolState] = useState<Pool>(() => {
		// A link like /base-cbbtc wins over everything else.
		const fromLink = initialLinkPool();
		if (fromLink) return fromLink;
		// A remembered category decides the starting pool: coming back to the app
		// must land where the person left, not on the first pool overall.
		const saved = loadCategory();
		return (saved ? poolsOfCategory(saved)[0] : undefined) ?? loadPool();
	});
	const solana = useSolanaWallet();
	const evm = useEvmWallet(EVM_CHAINS[pool.chain] ?? evmChain("hyperevm"));
	const { data, error, walletError, paused, loading, refresh, network } = useProtocol(
		pool,
		pool.chain === "solana" ? solana.address : null,
		pool.chain in EVM_CHAINS ? evm.address : null,
	);
	const wallet = useTonAccount();
	const auth = useWalletAuthContext();
	const [selected, setSelected] = useState(BALANCED);
	const chain = pool.chain;
	const isEvm = chain in EVM_CHAINS;
	const isSolana = chain === "solana";

	const [tab, setTab] = useState<"deposit" | "withdraw">("deposit");
	const [rawDeposit, setRawDeposit] = useState("");
	const [rawWithdraw, setRawWithdraw] = useState("");
	const [status, setStatusState] = useState<PanelStatus | null>(null);
	const [wStatus, setWStatusState] = useState<PanelStatus | null>(null);
	const [pickerOpen, setPickerOpen] = useState(false);
	const [moreOpen, setMoreOpen] = useState(false);
	const [fundingOpen, setFundingOpen] = useState(false);
	const depositRef = useRef<PanelHandle>(null);
	const withdrawRef = useRef<PanelHandle>(null);

	const onStatus = useCallback(
		(next: PanelStatus) => setStatusState((cur) => sameStatus(cur, next)),
		[],
	);
	const onWStatus = useCallback(
		(next: PanelStatus) => setWStatusState((cur) => sameStatus(cur, next)),
		[],
	);

	function changeTab(next: "deposit" | "withdraw") {
		if (next === tab) return;
		setTab(next);
		setStatusState(null);
		setWStatusState(null);
	}

	function switchPool(p: Pool) {
		if (p.id !== pool.id)
			trackMetrics({ eventMessage: "Pool selected", chain: p.chain, pool_id: p.id, pool_name: p.label });
		setPoolState(p);
		savePool(p.id);
		saveChain(p.chain);
		// Keep the address bar shareable: every asset has its own link.
		navigate(`/${p.id}`, { replace: true });
	}

	// A pasted / edited link, or the browser's Back button returning from docs.
	useEffect(() => {
		if (route.kind !== "app" || !route.pool) return;
		const p = findPool(route.pool);
		if (!p) return;
		setPoolState((cur) => (cur.id === p.id ? cur : p));
		savePool(p.id);
		saveCategory(p.category);
		saveChain(p.chain);
	}, [route]);

	// Plain entry: put the current pool into the URL so it can be copied. Old
	// hash links (#/base-cbbtc) are rewritten to the clean path too.
	useEffect(() => {
		const clean = route.kind === "app" && route.pool && findPool(route.pool);
		if (clean && !location.hash.startsWith("#/")) return;
		navigate(`/${pool.id}`, { replace: true });
		// Only on mount; later pool changes go through switchPool.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// A different pool or tier starts with a clean form.
	useEffect(() => {
		setStatusState(null);
		setWStatusState(null);
		setRawDeposit("");
		setRawWithdraw("");
	}, [pool.id, selected]);

	// Top-up panel belongs to the previous pool once the pool changes.
	useEffect(() => {
		setFundingOpen(false);
	}, [pool.id]);

	// An empty embedded wallet opens the top-up instructions right away.
	const evmBalance = data?.wallet?.balance;
	const evmReady = auth.status === "authorized" && auth.evmReady;
	useEffect(() => {
		if (isEvm && evmReady && evmBalance === 0n) setFundingOpen(true);
	}, [isEvm, evmReady, evmBalance]);

	const activeAddress =
		(isSolana ? solana.address : isEvm ? evm.address : wallet) ||
		solana.address ||
		evm.address ||
		wallet ||
		null;

	const live = data;
	const positionsOwner = isSolana ? solana.address : isEvm ? evm.address : wallet || null;
	useEffect(() => {
		if (!live?.wallet || !positionsOwner) return;
		const d = valueDecimals(pool);
		const values = [0, 0, 0];
		for (const p of live.wallet.positions) {
			values[p.trancheId] += Number(p.valueNow) / 10 ** d;
		}
		recordPositions(positionsOwner, {
			t: Date.now(),
			pool: pool.id,
			unit: pool.kind === "coupon" ? pool.unit : pool.asset,
			values,
		});
	}, [live, positionsOwner, pool]);

	const [deposited, setDeposited] = useState<number | null>(null);
	const tier = useTier(activeAddress, activeAddress ? deposited : undefined);
	useAnalyticsUser({ solana, evm, evmNetwork: evm.chainName });
	useTrackerOnMount(APP_OPENED);
	useTrackPageTime("App page");

	// Withdraw tab: prefill with the whole position in the chosen tier.
	const wDec = BigInt(valueDecimals(pool));
	const wSymbol = isEvm ? (pool.kind === "coupon" ? pool.unit : pool.asset) : pool.asset;
	const wPos = live?.wallet?.positions.find((p) => p.trancheId === selected) ?? null;
	const wValue = wPos?.valueNow ?? 0n;
	const wPending = wPos?.pendingShares ?? 0n;
	const wUnlockAt = wPos?.unlockAt ?? 0;
	const nowSec = Math.floor(Date.now() / 1000);
	const wMatured = wPending > 0n && nowSec >= wUnlockAt;
	const fillKey = useRef<string | null>(null);
	useEffect(() => {
		if (tab !== "withdraw" || wValue === 0n) return;
		const key = `${pool.id}:${selected}`;
		if (fillKey.current === key) return;
		fillKey.current = key;
		setRawWithdraw(fmtAmount(wValue, 2, wDec).replace(/[\s,]/g, ""));
	}, [tab, pool.id, selected, wValue, wDec]);

	// Headline rate for the selected tier.
	const totalAssets = live ? live.tranches.reduce((s, x) => s + x.totalAssets, 0n) : 0n;
	const view = live
		? rateView(selected, pool.mandate, pool.kind, live.tranches, totalAssets, live.baseApy)
		: null;
	const rateHead = view ? t(view.caption).split(" · ")[0] : "";
	const rateStr = view ? (/\d/.test(view.label) ? `${view.label} ${rateHead}` : rateHead) : "";

	// What blocks the form, if anything.
	let gate: ReactNode = null;
	if (!CHAINS[chain].deployed) gate = <ChainNotReady chain={chain} />;
	else if (!pool.deployed) gate = <NotDeployed pool={pool} />;
	else if (!live && error)
		gate = (
			<p className={css.state}>
				{error}{" "}
				<button className={css.linkish} onClick={() => void refresh()}>
					{t("Retry")}
				</button>
			</p>
		);
	else if (isEvm) {
		if (auth.status !== "authorized") gate = <ConnectExplainer />;
		else if (!auth.evmReady) {
			if (auth.evmFunding && auth.evmAddress)
				gate = (
					<FundingCard
						chain="EVM"
						address={auth.evmAddress}
						funding={auth.evmFunding}
						onCheck={auth.ensureKeystores}
					/>
				);
			else if (!auth.evmAddress)
				gate = (
					<KeyCard
						title={t("Create your EVM wallet")}
						text={t("Your EVM wallet is created through Crossmint and restored when you open the app in Telegram with the same account. It is only needed to deposit on EVM networks.")}
						action={t("Create EVM wallet")}
						onClick={auth.ensureKeystores}
					/>
				);
			else
				gate = (
					<KeyCard
						title={t("Finish setting up your wallet")}
						text={t("Open the app in Telegram to finish creating your embedded wallets.")}
						action={t("Continue")}
						onClick={auth.ensureKeystores}
					/>
				);
		} else if (!hasEmbeddedEvm(chain))
			gate = (
				<section className={css.gate}>
					<p className={css.gateText}>
						{t("The embedded wallet does not support {chain} yet, so deposits on this network are unavailable in the mini app. Choose a pool on Arbitrum, Base or Robinhood Chain instead.", {
							chain: CHAINS[chain].name,
						})}
					</p>
				</section>
			);
	} else if (isSolana) {
		if (auth.status !== "authorized") gate = <ConnectExplainer />;
		else if (!auth.solanaReady) {
			if (auth.solanaFunding && auth.solanaAddress)
				gate = (
					<FundingCard
						chain="Solana"
						address={auth.solanaAddress}
						funding={auth.solanaFunding}
						onCheck={auth.ensureKeystores}
					/>
				);
			else if (!auth.solanaAddress)
				gate = (
					<KeyCard
						title={t("Create your Solana wallet")}
						text={t("Your Solana wallet is created through Crossmint and restored when you open the app in Telegram with the same account. It is only needed to deposit on Solana.")}
						action={t("Create Solana wallet")}
						onClick={auth.ensureKeystores}
					/>
				);
			else
				gate = (
					<KeyCard
						title={t("Finish setting up your wallet")}
						text={t("Open the app in Telegram to finish creating your embedded wallets.")}
						action={t("Continue")}
						onClick={auth.ensureKeystores}
					/>
				);
		}
	} else if (!wallet) gate = <ConnectExplainer />;

	const showForm =
		gate === null && live !== null && (!isEvm || !!evm.address) && (!isSolana || !!solana.address);

	const headline =
		tab === "deposit"
			? rateStr
				? t("Earn {rate} on {asset}", { rate: rateStr, asset: pool.asset })
				: t("Deposit {asset}", { asset: pool.asset })
			: wPos && wValue > 0n
				? t("Your {value} {asset} deposit", { value: fmtAmount(wValue, 2, wDec), asset: wSymbol })
				: t("Withdraw {asset}", { asset: wSymbol });

	const curStatus = tab === "deposit" ? status : wStatus;
	const symbol = curStatus?.symbol ?? (tab === "deposit" ? pool.asset : wSymbol);
	const raw = tab === "deposit" ? rawDeposit : rawWithdraw;
	const onRawChange = tab === "deposit" ? setRawDeposit : setRawWithdraw;

	const balanceText =
		tab === "deposit"
			? curStatus
				? `${fmtAmount(curStatus.balance ?? 0n, 2, curStatus.decimals)} ${curStatus.symbol}`
				: "…"
			: wPos
				? `${fmtAmount(wValue, 2, wDec)} ${wSymbol}`
				: t("Nothing to withdraw in this tier");

	const wTyped = tab === "withdraw" && rawWithdraw ? parseAmount(rawWithdraw, wDec) : null;
	const summary =
		tab === "deposit"
			? [
					{ label: t("You earn"), value: rateStr || "…" },
					{ label: t("Paid in"), value: pool.asset },
					{ label: t("Withdraw after"), value: live ? fmtDuration(live.vault.withdrawDelay) : "…" },
				]
			: [
					{
						label: t("You'll receive"),
						value: `${fmtAmount(wTyped ?? wValue, 2, wDec)} ${wSymbol}`,
					},
					{
						label: t("Ready in"),
						value: wMatured
							? t("Ready to claim")
							: live
								? fmtDuration(live.vault.withdrawDelay)
								: "…",
					},
				];

	const note =
		tab === "withdraw" && live && !wMatured
			? t(
					"Withdrawals are queued: funds become claimable {time} after you request them. You can track progress on the Profile tab.",
					{ time: fmtDuration(live.vault.withdrawDelay) },
				)
			: null;

	const picker: PickerInfo = {
		asset: pool.asset,
		chain: pool.chain,
		chainName: CHAINS[chain].name,
		tierId: selected,
		tierName: t(TRANCHES[selected].name),
		rate: rateStr,
		onPick: () => setPickerOpen(true),
	};

	const selectTranche = (id: number) => {
		setSelected(id);
		trackMetrics({
			eventMessage: "Tranche selected",
			chain: pool.chain,
			pool_id: pool.id,
			pool_name: pool.label,
			eventProperties: { tranche: TRANCHES[id].name },
		});
	};

	const form =
		showForm && live
			? tab === "deposit"
				? isEvm
					? (
							<EvmPanel
								ref={depositRef}
								data={live}
								trancheId={selected}
								pool={pool}
								wallet={evm}
								walletError={walletError}
								paused={paused}
								onRetry={() => void refresh()}
								onDone={() => void refresh()}
								raw={rawDeposit}
								onRawChange={setRawDeposit}
								onStatus={onStatus}
								fundingOpen={fundingOpen}
							/>
						)
					: isSolana
						? (
								<SolanaPanel
									ref={depositRef}
									data={live}
									trancheId={selected}
									asset={pool.asset}
									decimals={pool.decimals}
									contracts={pool.solana}
									minDeposit={pool.minDeposit}
									walletError={walletError}
									onRetry={() => void refresh()}
									wallet={solana}
									onDone={() => void refresh()}
									raw={rawDeposit}
									onRawChange={setRawDeposit}
									onStatus={onStatus}
									fundingOpen={fundingOpen}
								/>
							)
						: (
								<DepositPanel
									ref={depositRef}
									data={live}
									trancheId={selected}
									pool={pool}
									walletError={walletError}
									onRetry={() => void refresh()}
									onDone={() => void refresh()}
									raw={rawDeposit}
									onRawChange={setRawDeposit}
									onStatus={onStatus}
								/>
							)
			: (
					<WithdrawAction
						ref={withdrawRef}
						data={live}
						trancheId={selected}
						pool={pool}
						evm={evm}
						solana={solana}
						onDone={() => void refresh()}
						raw={rawWithdraw}
						onRawChange={setRawWithdraw}
						onStatus={onWStatus}
					/>
				)
			: null;

	const extra = gate ?? (!live ? <FormSkeleton /> : null);

	const more = live ? (
		<>
			<Waterfall
				tranches={live.tranches}
				headroom={live.headroom}
				mandate={pool.mandate}
				rate={live.rate}
				baseApy={live.baseApy}
				asset={pool.kind === "coupon" ? pool.unit : pool.asset}
				decimals={valueDecimals(pool)}
				kind={pool.kind}
				priceFeed={pool.priceFeed}
				underlying={pool.asset}
				stock={pool.category === "stocks"}
				selected={selected}
				onSelect={selectTranche}
			/>
			{isEvm ? (
				<EvmPositions data={live} pool={pool} wallet={evm} onDone={() => void refresh()} />
			) : isSolana ? (
				<SolanaPositions
					data={live}
					asset={pool.asset}
					decimals={pool.decimals}
					shareDecimals={shareDecimalsOf(pool)}
					contracts={pool.solana}
					wallet={solana}
					onDone={() => void refresh()}
				/>
			) : (
				<PositionsPanel
					data={live}
					withdrawDelay={live.vault.withdrawDelay}
					asset={pool.asset}
					unit={pool.unit}
					decimals={pool.decimals}
					shareDecimals={shareDecimalsOf(pool)}
					onDone={() => void refresh()}
				/>
			)}
			{live && (error || (chain === "ton" && !hasApiKey)) && (
				<p className={`${css.state} small`}>
					{error
						? t("Couldn't read live data: {error}", { error })
						: t("Public node is rate-limited, so reads are slow. A toncenter API key removes the limit.")}{" "}
					<button className={css.linkish} onClick={() => void refresh()}>
						{t("Refresh")}
					</button>
				</p>
			)}
			<Details vault={live.vault} pool={pool} loading={loading} />
		</>
	) : (
		<DetailsSkeleton />
	);

	return (
		<div className={css.page}>
			<header className={css.topbar}>
				<span className={css.brand}>
					<Logo />
					<span className={css.brandName}>Resu</span>
					{network === "testnet" && <span className={css.chip}>testnet</span>}
				</span>
				<span className={css.actions}>
					<LangSwitch />
					<ThemeToggle />
					<TourButton />
					<NetworkControls />
				</span>
			</header>

			<h1 className={css.headline}>{headline}</h1>

			<div className={css.tier}>
				<DepositedTotal
					ton={wallet || null}
					solana={solana.address ?? null}
					evm={evm.address ?? null}
					onTotal={setDeposited}
				/>
				<TierBar state={tier} />
			</div>

			<DepositHero
				tab={tab}
				onTab={changeTab}
				amountLabel={tab === "deposit" ? t("You deposit") : t("You withdraw")}
				symbol={symbol}
				raw={raw}
				onRawChange={onRawChange}
				status={curStatus}
				showForm={showForm}
				balanceLabel={
					tab === "deposit" ? t("Wallet balance:") : t("Position value:")
				}
				balanceText={balanceText}
				topUpOpen={fundingOpen}
				onTopUp={
					showForm && (isEvm || isSolana) ? () => setFundingOpen((v) => !v) : undefined
				}
				picker={picker}
				onSubmit={() =>
					(tab === "deposit" ? depositRef : withdrawRef).current?.submit()
				}
				summary={summary}
				note={note}
				moreOpen={moreOpen}
				onMore={() => setMoreOpen((v) => !v)}
				extra={extra}
				more={more}
			>
				{form}
			</DepositHero>

			{pickerOpen && (
				<AssetPicker
					pool={pool}
					tierId={selected}
					live={live}
					onClose={() => setPickerOpen(false)}
					onConfirm={(p, id) => {
						setPickerOpen(false);
						if (id !== selected) selectTranche(id);
						if (p.id !== pool.id) {
							switchPool(p);
							saveCategory(p.category);
						}
					}}
					onCompare={() => {
						setPickerOpen(false);
						setMoreOpen(true);
					}}
				/>
			)}

			<Footer />
		</div>
	);
}

const FUNDING_CHECK_INTERVAL_MS = 6000;

function FundingCard({
	chain,
	address,
	funding,
	onCheck,
}: {
	chain: string;
	address: string;
	funding: WalletFunding;
	onCheck: () => void;
}) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		const id = window.setInterval(() => onCheck(), FUNDING_CHECK_INTERVAL_MS);
		return () => window.clearInterval(id);
	}, [onCheck]);

	const copyAddress = async () => {
		try {
			await navigator.clipboard.writeText(address);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1500);
		} catch {
			// Clipboard may be unavailable; the address stays on screen.
		}
	};

	return (
		<section className={css.gate}>
			<h2 className={css.gateTitle}>{t("Top up your wallet to use this transfer")}</h2>
			<p className={css.gateText}>
				{t(
					"Send at least {amount} {asset} to your {chain} wallet to activate it. You can also send your deposit to the same address.",
					{ amount: funding.amount, asset: funding.asset, chain },
				)}
			</p>
			<div className={css.fundAddressRow}>
				<code className={css.fundAddress}>{address}</code>
				<button type="button" className={css.fundCopy} onClick={() => void copyAddress()}>
					{copied ? t("Copied") : t("Copy address")}
				</button>
			</div>
			<p className={css.gateText}>
				{t("We check automatically once the top-up arrives.")}
			</p>
			<button type="button" className={css.gateBtn} onClick={onCheck}>
				{t("I topped up — check")}
			</button>
		</section>
	);
}

function KeyCard({
	title,
	text,
	action,
	onClick,
}: {
	title: string;
	text: string;
	action: string;
	onClick: () => void;
}) {
	return (
		<section className={css.gate}>
			<h2 className={css.gateTitle}>{title}</h2>
			<p className={css.gateText}>{text}</p>
			<button type="button" className={css.gateBtn} onClick={onClick}>
				{action}
			</button>
		</section>
	);
}

function Details({
	vault,
	pool,
	loading,
}: {
	pool: Pool;
	vault: {
		maxLossBps: number;
		withdrawDelay: number;
		principalDeposited: bigint;
		cumulativeLoss: bigint;
	};
	loading: boolean;
}) {
	const m = pool.mandate;
	return (
		<details
			className={css.details}
			onToggle={(e) =>
				trackMetrics({
					eventMessage: e.currentTarget.open ? "Rules and addresses opened" : "Rules and addresses closed",
					chain: pool.chain,
					pool_id: pool.id,
					pool_name: pool.label,
				})
			}
		>
			<summary>{t("Rules and addresses")}{loading ? ` · ${t("refreshing")}` : ""}</summary>

			<dl className={css.facts}>
				<div>
					<dt>{t("Loss cap")}</dt>
					<dd className="num">{fmtBps(vault.maxLossBps)}</dd>
				</div>
				<div>
					<dt>{t("Withdrawal")}</dt>
					<dd className="num">{fmtDuration(vault.withdrawDelay)}</dd>
				</div>
				<div>
					<dt>{t("Protected fee")}</dt>
					<dd className="num">{fmtBps(m.seniorFeeBps)}</dd>
				</div>
				<div>
					<dt>{t("Total deposited")}</dt>
					<dd className="num">
						{fmtAmount(vault.principalDeposited, 2, BigInt(valueDecimals(pool)))}
					</dd>
				</div>
				<div>
					<dt>{t("Losses applied")}</dt>
					<dd className="num">
						{fmtAmount(vault.cumulativeLoss, 2, BigInt(valueDecimals(pool)))}
					</dd>
				</div>
			</dl>

			<p className="muted small">
				{t("The mandate is immutable: different rules mean a different vault, not an edit.")}
			</p>

			<ul className={css.addrs}>
				<li>
					{t("Vault")} <Addr pool={pool} addr={pool.vault} />
				</li>

				{pool.registry && (
					<li>
						{t("Registry")} <Addr pool={pool} addr={pool.registry} />
					</li>
				)}
				<li>
					{t("Asset")} ({pool.asset}) <Addr pool={pool} addr={pool.jettonMaster} />
				</li>

				{pool.trancheMasters.map((addr, i) => (
					<li key={addr}>
						{t("{tier} shares", { tier: t(TRANCHES[i].tech) })} <Addr pool={pool} addr={addr} />
					</li>
				))}
			</ul>
		</details>
	);
}

function Addr({ pool, addr }: { pool: Pool; addr: string | null }) {
	if (!addr) return <code>-</code>;
	return (
		<a
			className={css.addrLink}
			href={explorerAddressUrl(pool, addr)}
			target="_blank"
			rel="noreferrer"
			title={addr}
		>
			<code>{shortAddress(addr)}</code>
		</a>
	);
}

function NotDeployed({ pool }: { pool: Pool }) {
	return (
		<section className={css.gate}>
			<h2 className={css.gateTitle}>{t("{pool} is not live yet", { pool: pool.label })}</h2>
			<p className={css.gateText}>
				{t("The contracts are ready and this pool is next in line. Pick another pool above to deposit today.")}
			</p>
		</section>
	);
}
