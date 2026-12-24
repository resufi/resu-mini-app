import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { BalanceProbe } from "./BalanceProbe.tsx";
import type { Holding } from "../Charts/AllocationCharts.tsx";
import { fetchPrices, lastPrices, type Prices } from "../../lib/prices.ts";
import { cachedMine, cachedTvl, keepMine, keepTvl } from "../../lib/balanceCache.ts";
import { useTonAccount } from "../../hooks/useTonAccount.ts";
import { lastAddress } from "../../lib/addressMemory.ts";
import { useSolanaWallet } from "../../hooks/useSolanaWallet.ts";
import { useEvmWallet } from "../../hooks/useEvmWallet.ts";
import { useTier } from "../../hooks/useTier.ts";
import { evmChain, EVM_CHAINS, valueDecimals } from "../../lib/evm.ts";
import { POOLS, loadPool, type Pool } from "../../lib/pools.ts";
import { useProtocol } from "../../hooks/useProtocol.ts";
import tour from "../TourButton/TourButton.module.css";
import chip from "../PoolControls/PoolControls.module.css";
import { Logo } from "../Logo/Logo.tsx";
import { LangSwitch } from "../LangSwitch/LangSwitch.tsx";
import { ThemeToggle } from "../ThemeToggle/ThemeToggle.tsx";
import { TourButton } from "../TourButton/TourButton.tsx";
import { TierCard } from "./TierCard.tsx";
import { WalletsCard } from "./WalletsCard.tsx";
import { BridgeActions } from "../Bridge/BridgeActions.tsx";
import type { EvmBridgeChain } from "../../lib/bridge.ts";
import { PointsPanel } from "../PointsPanel/PointsPanel.tsx";
import { Footer } from "../Footer/Footer.tsx";
import { link, navigate } from "../../lib/route.ts";
import app from "../../App.module.css";
import css from "./Account.module.css";

import { PalettePicker } from "./PalettePicker.tsx";
import { ChartsSkeleton, PositionsSkeleton } from "../Charts/ChartsSkeleton.tsx";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { useTrackerOnMount } from "../../hooks/useTrackerOnMount.ts";
import { useTrackPageTime } from "../../hooks/useTrackPageTime.ts";
import { useAnalyticsUser } from "../../hooks/useAnalyticsUser.ts";
import { t } from "../../i18n/index.ts";

const PoolCharts = lazy(() =>
	import("../Charts/PoolCharts.tsx").then((m) => ({ default: m.PoolCharts })),
);

const AllocationCharts = lazy(() =>
	import("../Charts/AllocationCharts.tsx").then((m) => ({ default: m.AllocationCharts })),
);

const PositionsChart = lazy(() =>
	import("../Charts/PositionsChart.tsx").then((m) => ({ default: m.PositionsChart })),
);

const ACCOUNT_OPENED = { event_type: "Account page opened" };

export function AccountPage() {
	const liveTon = useTonAccount();
	const solana = useSolanaWallet();
	const [pool, setPool] = useState<Pool>(() => {
		const saved = loadPool();
		return saved.deployed ? saved : (POOLS.find((p) => p.deployed) ?? saved);
	});
	const evm = useEvmWallet(EVM_CHAINS[pool.chain] ?? evmChain("base"));
	// A wallet that is reconnecting (or could not reconnect) in this browser still
	// owns the positions we last saw on it; only an explicit disconnect removes it.
	const ton = liveTon ?? lastAddress("ton");
	const solanaAddress = solana.address ?? lastAddress("solana");
	const evmAddress = evm.address ?? lastAddress("evm");
	const { data } = useProtocol(
		pool,
		pool.chain === "solana" ? solanaAddress : null,
		pool.chain in EVM_CHAINS ? evmAddress : null,
		pool.chain === "ton" ? ton : undefined,
	);

	const wallets = [
		{ id: "ton", name: "TON", address: ton },
		{ id: "solana", name: "Solana", address: solanaAddress },
		{ id: "evm", name: "EVM", address: evmAddress },
	];
	const primary = wallets.find((w) => w.address)?.address ?? null;
	// Count every wallet that can hold points-bearing positions.
	const pointAddresses = [evmAddress, solanaAddress, ton].filter(
		(a): a is string => !!a,
	);

	const [prices, setPrices] = useState<Prices>(lastPrices);
	useEffect(() => {
		void fetchPrices().then(setPrices);
	}, []);
	const live = POOLS.filter((p) => p.deployed);
	const held = live.filter(
		(p) =>
			(p.chain === "ton" ? !!ton : p.chain === "solana" ? !!solanaAddress : p.chain in EVM_CHAINS && !!evmAddress),
	);
	const ownerOf = (p: Pool) =>
		(p.chain === "ton" ? ton : p.chain === "solana" ? solanaAddress : evmAddress) ?? "";
	const [fresh, setValues] = useState<Record<string, number[] | null>>({});
	const onValue = useCallback(
		(id: string, usd: number[] | null) =>
			setValues((v) => (v[id]?.join() === usd?.join() ? v : { ...v, [id]: usd })),
		[],
	);
	const values: Record<string, number[] | null> = {};
	for (const p of held) {
		const owner = ownerOf(p);
		const f = fresh[p.id];
		if (f && owner) keepMine(owner, p.id, f);
		values[p.id] = f ?? (owner ? (cachedMine(owner, p.id) ?? null) : null);
	}
	const sum = (u: number[] | null | undefined) => (u ? u.reduce((a, b) => a + b, 0) : 0);
	const read = held.flatMap((p) => (values[p.id] ? [values[p.id]!] : []));
	const deposited = read.length ? read.reduce((a, u) => a + sum(u), 0) : null;
	const [freshTvl, setTvl] = useState<Record<string, number[] | null>>({});
	const tvl: Record<string, number[] | null> = {};
	for (const p of live) {
		const f = freshTvl[p.id];
		if (f) keepTvl(p.id, f);
		tvl[p.id] = f ?? cachedTvl(p.id) ?? null;
	}
	const onTvl = useCallback(
		(id: string, usd: number[] | null) =>
			setTvl((v) => (v[id]?.join() === usd?.join() ? v : { ...v, [id]: usd })),
		[],
	);
	const protocol: Holding[] = live.flatMap((p) =>
		tvl[p.id] ? [{ id: p.id, label: p.label, usd: tvl[p.id]! }] : [],
	);
	const protocolReady = live.every((p) => Array.isArray(tvl[p.id]));
	const [all, setAll] = useState(true);

	function goToBridgeChain(id: EvmBridgeChain) {
		const next = POOLS.find((p) => p.deployed && p.chain === id);
		if (next) navigate(`/${next.id}`);
	}
	const tier = useTier(primary, deposited);
	useAnalyticsUser({ solana, evm, evmNetwork: evm.chainName });
	useTrackerOnMount(ACCOUNT_OPENED);
	useTrackPageTime("Account page");

	useEffect(() => {
		document.title = t("Account - Resu");
		window.scrollTo(0, 0);
		return () => {
			document.title = t("Resu - choose your risk on any asset");
		};
	}, []);

	return (
		<div className={app.page}>
			<header className={`${app.topbar} ${css.topbar}`}>
				<a className={`${app.brand} ${css.home}`} href={link("/")} aria-label={t("Resu app")}>
					<Logo />
					<span className={app.brandName}>Resu</span>
				</a>
				<span className={app.actions}>
					<LangSwitch />
					<ThemeToggle />
					<TourButton />
					<a className={tour.button} href={link("/")} aria-label={t("Back to app")}>
						<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
							<path
								d="M19 12H5.5M11 6l-6 6 6 6"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.8"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
					</a>
				</span>
			</header>

			{live.map((p) => {
				const mine = held.includes(p);
				return (
					<BalanceProbe
						key={p.id}
						pool={p}
						solana={mine && p.chain === "solana" ? solanaAddress : null}
						evm={mine && p.chain in EVM_CHAINS ? evmAddress : null}
						owner={mine ? ownerOf(p) : ""}
						prices={prices}
						onValue={onValue}
						onTvl={onTvl}
					/>
				);
			})}

			<div className={css.grid}>
				<TierCard state={tier} address={primary} addresses={pointAddresses} />

				<section className={`${css.card} ${css.wide}`} aria-label={t("Deposit and withdraw")} data-tour="bridge">
					<div className={css.bridge}>
						<BridgeActions onGoToChain={goToBridgeChain} />
					</div>
				</section>

				<section className={`${css.wide} ${css.poolBar}`} aria-label={t("Pools")} data-tour="pools">
					<div className={css.poolBarHead}>
						<h2 className={css.cardTitle}>{t("Pools")}</h2>
						<PalettePicker />
					</div>
						<div className={css.pools} role="radiogroup" aria-label={t("Pool")}>
							<button
								type="button"
								role="radio"
								aria-checked={all}
								className={`${chip.block} ${all ? chip.on : ""}`}
								onClick={() => {
									setAll(true);
									trackMetrics({ eventMessage: "Account pool selected", pool_id: "all", pool_name: "All" });
								}}
							>
								{t("All")}
							</button>
							{POOLS.filter((p) => p.deployed).map((p) => (
								<button
									key={p.id}
									type="button"
									role="radio"
									aria-checked={!all && p.id === pool.id}
									className={`${chip.block} ${!all && p.id === pool.id ? chip.on : ""}`}
									onClick={() => {
										setAll(false);
										setPool(p);
										trackMetrics({
											eventMessage: "Account pool selected",
											chain: p.chain,
											pool_id: p.id,
											pool_name: p.label,
										});
									}}
								>
									{p.label}
								</button>
							))}
						</div>
				</section>

				<section className={`${css.card} ${css.wide}`} data-tour="positions">
					<h2 className={css.cardTitle}>{t("Your positions")} · {all ? t("All pools") : pool.label}</h2>
					<Suspense fallback={<PositionsSkeleton />}>
						<PositionsChart
							pool={all ? "all" : pool.id}
							addresses={wallets.flatMap((w) => (w.address ? [w.address] : []))}
						/>
					</Suspense>
				</section>

				<section className={`${css.wide} ${css.poolSection}`}>
					{all ? (
						<Suspense fallback={<ChartsSkeleton />}>
							<AllocationCharts holdings={protocol} loading={!protocolReady} />
						</Suspense>
					) : data ? (
						<Suspense fallback={<ChartsSkeleton />}>
							<PoolCharts
								key={pool.id}
								pool={pool}
								data={data}
								decimals={valueDecimals(pool)}
								asset={pool.kind === "coupon" ? pool.unit : pool.asset}
							/>
						</Suspense>
					) : (
						<ChartsSkeleton />
					)}
				</section>

				<WalletsCard ton={liveTon} solana={solanaAddress} evm={evm} />

				<section className={`${css.card} ${css.wide}`} data-tour="points">
					<PointsPanel addresses={pointAddresses} />
				</section>
			</div>

			<Footer />
		</div>
	);
}
