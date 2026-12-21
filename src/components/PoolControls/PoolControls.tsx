import { CHAINS, type ChainId } from "../../lib/chains.ts";
import type { Pool } from "../../lib/pools.ts";
import css from "./PoolControls.module.css";
import { t } from "../../i18n/index.ts";

type Props = {
	/** Every chain that has a pool in this category. */
	chains: ChainId[];
	chain: ChainId;
	onChainChange: (id: ChainId) => void;
	pools: Pool[];
	pool: Pool;
	onPoolChange: (p: Pool) => void;
};

/**
 * Inside a category: pick the asset first, the chain second.
 *
 * The chain row only lists networks that actually have this asset class, so the
 * chain never becomes a dead end.
 */
export function PoolControls({
	chains,
	chain,
	onChainChange,
	pools,
	pool,
	onPoolChange,
}: Props) {
	return (
		<div className={css.rows}>
			<div
				className={css.row}
				role="radiogroup"
				aria-label={t("Network")}
				data-tour="chains"
			>
				<span className={css.rowLabel}>{t("Network")}</span>
				{chains.map((id) => (
					<button
						key={id}
						type="button"
						role="radio"
						aria-checked={chain === id}
						className={`${css.chain} ${chain === id ? css.chainOn : ""}`}
						onClick={() => onChainChange(id)}
					>
						{CHAINS[id].name}
						{!CHAINS[id].deployed && <span className={css.soon}>{t("soon")}</span>}
					</button>
				))}
			</div>

			<div className={css.row} role="radiogroup" aria-label={t("Pool")} data-tour="pools">
				{pools.map((p) => (
					<button
						key={p.id}
						type="button"
						role="radio"
						aria-checked={pool.id === p.id}
						className={`${css.block} ${pool.id === p.id ? css.on : ""}`}
						onClick={() => onPoolChange(p)}
					>
						<span>{p.label}</span>
						{p.partner && <span className={css.partner}>{t("by {partner}", { partner: p.partner })}</span>}
						{!p.deployed && <span className={css.soon}>{t("soon")}</span>}
					</button>
				))}
			</div>
		</div>
	);
}
