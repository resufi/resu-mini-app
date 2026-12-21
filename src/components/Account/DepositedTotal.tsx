import { useCallback, useEffect, useState } from "react";
import { BalanceProbe } from "./BalanceProbe.tsx";
import { POOLS, type Pool } from "../../lib/pools.ts";
import { EVM_CHAINS } from "../../lib/evm.ts";
import { fetchPrices, lastPrices, type Prices } from "../../lib/prices.ts";
import { cachedMine, keepMine } from "../../lib/balanceCache.ts";

type Props = {
	ton: string | null;
	solana: string | null;
	evm: string | null;
	onTotal: (usd: number | null) => void;
};

export function DepositedTotal({ ton, solana, evm, onTotal }: Props) {
	const [prices, setPrices] = useState<Prices>(lastPrices);
	useEffect(() => {
		void fetchPrices().then(setPrices);
	}, []);
	const ownerOf = (p: Pool) =>
		(p.chain === "ton" ? ton : p.chain === "solana" ? solana : p.chain in EVM_CHAINS ? evm : null) ?? "";
	const held = POOLS.filter((p) => p.deployed && ownerOf(p));

	const [fresh, setFresh] = useState<Record<string, number[] | null>>({});
	const onValue = useCallback(
		(id: string, usd: number[] | null) =>
			setFresh((v) => (v[id]?.join() === usd?.join() ? v : { ...v, [id]: usd })),
		[],
	);
	const noop = useCallback(() => {}, []);

	let total: number | null = null;
	for (const p of held) {
		const owner = ownerOf(p);
		const f = fresh[p.id];
		if (f) keepMine(owner, p.id, f);
		const u = f ?? cachedMine(owner, p.id);
		if (u) total = (total ?? 0) + u.reduce((a, b) => a + b, 0);
	}
	useEffect(() => onTotal(total), [total, onTotal]);

	return (
		<>
			{held.map((p) => (
				<BalanceProbe
					key={p.id}
					pool={p}
					solana={p.chain === "solana" ? solana : null}
					evm={p.chain in EVM_CHAINS ? evm : null}
					owner={ownerOf(p)}
					prices={prices}
					onValue={onValue}
					onTvl={noop}
				/>
			))}
		</>
	);
}
