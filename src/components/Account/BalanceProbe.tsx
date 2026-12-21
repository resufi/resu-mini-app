import { useEffect } from "react";
import { useProtocol } from "../../hooks/useProtocol.ts";
import { valueDecimals } from "../../lib/evm.ts";
import type { Pool } from "../../lib/pools.ts";
import type { Prices } from "../../lib/prices.ts";
import { recordPositions } from "../../lib/positionHistory.ts";

function usdPerUnit(pool: Pool, rate: number | null, prices: Prices): number | null {
	if (pool.unit === "USD") return 1;
	if (pool.asset === "tsUSDe") return prices.tsUSDe ?? null;
	if (pool.asset === "tsTON") return prices.TON ? prices.TON * (rate ?? 1) : null;
	if (pool.asset === "JitoSOL") return prices.JitoSOL ?? null;
	return null;
}

export function BalanceProbe({
	pool,
	solana,
	evm,
	owner,
	prices,
	onValue,
	onTvl,
}: {
	pool: Pool;
	solana: string | null;
	evm: string | null;
	owner: string;
	prices: Prices;
	onValue: (poolId: string, usd: number[] | null) => void;
	onTvl: (poolId: string, usd: number[] | null) => void;
}) {
	const { data } = useProtocol(pool, solana, evm, pool.chain === "ton" ? owner || null : undefined);

	const wallet = data?.wallet;
	const price = data ? usdPerUnit(pool, data.rate, prices) : null;
	const units = wallet ? [0, 0, 0] : null;
	if (wallet && units)
		for (const p of wallet.positions) units[p.trancheId] += Number(p.valueNow) / 10 ** valueDecimals(pool);
	const empty = !!units && units.every((u) => u === 0);
	const usd = !units ? null : empty ? [0, 0, 0] : price === null ? null : units.map((u) => u * price);
	const usdKey = usd?.join(",") ?? "";

	const tvl =
		data && price !== null
			? data.tranches.map((t) => (Number(t.totalAssets) / 10 ** valueDecimals(pool)) * price)
			: null;
	const tvlKey = tvl?.join(",") ?? "";
	useEffect(() => {
		onTvl(pool.id, tvl);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [pool.id, tvlKey, onTvl]);
	useEffect(() => () => onTvl(pool.id, null), [pool.id, onTvl]);

	useEffect(() => {
		onValue(pool.id, usd);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [pool.id, usdKey, onValue]);

	const unitsKey = units?.join(",") ?? "";
	useEffect(() => {
		if (!units || !owner) return;
		recordPositions(owner, {
			t: Date.now(),
			pool: pool.id,
			unit: pool.kind === "coupon" ? pool.unit : pool.asset,
			values: units,
			usd: usd ?? undefined,
		});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [unitsKey, usdKey, owner, pool]);

	useEffect(() => () => onValue(pool.id, null), [pool.id, onValue]);

	return null;
}
