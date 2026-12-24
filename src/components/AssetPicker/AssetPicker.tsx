import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { hueStyle, TRANCHES } from "../../lib/config.ts";
import { CHAINS, type ChainId } from "../../lib/chains.ts";
import { CATEGORIES, findCategory, type CategoryId } from "../../lib/categories.ts";
import { POOLS, findPool, type Pool } from "../../lib/pools.ts";
import { hasEmbeddedEvm } from "../../lib/evm.ts";
import type { TrancheState } from "../../lib/chain.ts";
import type { ProtocolData } from "../../hooks/useProtocol.ts";
import { rateView } from "../Waterfall/Waterfall.tsx";
import { AssetIcon, ChainDot } from "./AssetIcon.tsx";
import { t } from "../../i18n/index.ts";
import css from "./AssetPicker.module.css";

const EMPTY: TrancheState[] = [
	{ totalAssets: 0n, totalShares: 0n },
	{ totalAssets: 0n, totalShares: 0n },
	{ totalAssets: 0n, totalShares: 0n },
];

const CHAIN_ORDER: ChainId[] = [
	"ton",
	"solana",
	"base",
	"arbitrum",
	"robinhood",
	"hyperevm",
	"monad",
];

const CHAIN_LIST = CHAIN_ORDER.filter((c) => POOLS.some((p) => p.chain === c));
const CATEGORY_LIST = CATEGORIES.filter((c) => POOLS.some((p) => p.category === c.id));

/** The mini app has no wallet for these chains. */
const unavailable = (p: Pool): boolean =>
	p.chain !== "ton" && p.chain !== "solana" && !hasEmbeddedEvm(p.chain);

/** No wallet yet, or the vault is not deployed on this network: shown as "soon", not pickable. */
const notReady = (p: Pool): boolean => unavailable(p) || !p.deployed;

type Props = {
	pool: Pool;
	tierId: number;
	live: ProtocolData | null;
	onClose: () => void;
	onConfirm: (pool: Pool, tierId: number) => void;
	onCompare: () => void;
};

export function AssetPicker({ pool, tierId, live, onClose, onConfirm, onCompare }: Props) {
	const [draft, setDraft] = useState({ poolId: pool.id, tier: tierId });
	const [chainFilter, setChainFilter] = useState<ChainId | "all">("all");
	const [catFilter, setCatFilter] = useState<CategoryId | "all">("all");

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const picked = findPool(draft.poolId) ?? pool;
	const samePool = picked.id === pool.id && !!live;
	const tranches = samePool && live ? live.tranches : EMPTY;
	const total = tranches.reduce((s, x) => s + x.totalAssets, 0n);
	const baseApy = samePool && live ? live.baseApy : null;

	const viewOf = (id: number) => rateView(id, picked.mandate, picked.kind, tranches, total, baseApy);

	const shown = POOLS.filter(
		(p) =>
			(chainFilter === "all" || p.chain === chainFilter) &&
			(catFilter === "all" || p.category === catFilter),
	).sort((a, b) => Number(notReady(a)) - Number(notReady(b)));

	return createPortal(
		<div
			className={css.backdrop}
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
		>
			<div
				className={css.modal}
				role="dialog"
				aria-modal="true"
				aria-labelledby="picker-title"
			>
				<button
					type="button"
					className={`${css.corner} ${css.close}`}
					aria-label={t("Close")}
					onClick={onClose}
				>
					×
				</button>
				<h2 id="picker-title" className={css.title}>
					{t("Choose what to earn on")}
				</h2>

				<p className={css.label}>{t("Risk tier")}</p>
				<div className={css.tiers}>
					{[2, 1, 0].map((id) => {
						const view = viewOf(id);
						const head = t(view.caption).split(" · ")[0];
						const on = draft.tier === id;
						return (
							<button
								key={id}
								type="button"
								className={`${css.tier} ${on ? css.tierOn : ""}`}
								style={hueStyle(id)}
								aria-pressed={on}
								onClick={() => setDraft((d) => ({ ...d, tier: id }))}
							>
								<span className={css.tierName}>{t(TRANCHES[id].name)}</span>
								<span className={css.tierRate}>
									{/\d/.test(view.label) ? view.label : "-"}
								</span>
								<span className={css.tierCap}>{head}</span>
							</button>
						);
					})}
				</div>

				<p className={css.label}>{t("Asset")}</p>
				<div className={css.filters}>
					<div className={css.chips} role="radiogroup" aria-label={t("Chain")}>
						<button
							type="button"
							role="radio"
							aria-checked={chainFilter === "all"}
							className={`${css.chip} ${chainFilter === "all" ? css.chipOn : ""}`}
							onClick={() => setChainFilter("all")}
						>
							{t("Chains")}
						</button>
						{CHAIN_LIST.map((c) => (
							<button
								key={c}
								type="button"
								role="radio"
								aria-checked={chainFilter === c}
								className={`${css.chip} ${chainFilter === c ? css.chipOn : ""}`}
								onClick={() => setChainFilter(c)}
							>
								<ChainDot chain={c} size={16} />
								{CHAINS[c].name}
							</button>
						))}
					</div>
					<div className={css.chips} role="radiogroup" aria-label={t("Asset type")}>
						<button
							type="button"
							role="radio"
							aria-checked={catFilter === "all"}
							className={`${css.chip} ${catFilter === "all" ? css.chipOn : ""}`}
							onClick={() => setCatFilter("all")}
						>
							{t("Type")}
						</button>
						{CATEGORY_LIST.map((c) => (
							<button
								key={c.id}
								type="button"
								role="radio"
								aria-checked={catFilter === c.id}
								className={`${css.chip} ${catFilter === c.id ? css.chipOn : ""}`}
								onClick={() => setCatFilter(c.id)}
							>
								{t(c.label)}
							</button>
						))}
					</div>
				</div>

				<div className={css.list} role="radiogroup" aria-label={t("Asset")}>
					{shown.length === 0 && (
						<p className={css.empty}>{t("No assets match these filters")}</p>
					)}
					{shown.map((p) => {
						const on = draft.poolId === p.id;
						const cat = findCategory(p.category)?.label;
						const sub =
							p.asset === "waETH"
								? t("Aave v3 on {chain}", { chain: CHAINS[p.chain].name })
								: p.label !== p.asset
									? p.label
									: cat;
						const off = notReady(p);
						return (
							<button
								key={p.id}
								type="button"
								role="radio"
								aria-checked={on}
								disabled={off}
								className={`${css.item} ${on ? css.itemOn : ""} ${off ? css.itemOff : ""}`}
								onClick={() => setDraft((d) => ({ ...d, poolId: p.id }))}
							>
								<AssetIcon asset={p.asset} chain={p.chain} size={40} />
								<span className={css.itemText}>
									<span className={css.itemName}>{p.asset}</span>
									{sub && <span className={css.itemSub}>{sub}</span>}
								</span>
								<span className={css.itemRight}>
									{off && <span className={css.soon}>{t("soon")}</span>}
									<span className={css.chain}>{CHAINS[p.chain].name}</span>
								</span>
							</button>
						);
					})}
				</div>

				<button
					type="button"
					className={css.confirm}
					onClick={() => onConfirm(picked, draft.tier)}
				>
					{t("Use {asset} · {tier}", {
						asset: picked.asset,
						tier: t(TRANCHES[draft.tier].name),
					})}
				</button>
				<button type="button" className={css.compare} onClick={onCompare}>
					{t("Compare tier risks")}
				</button>
			</div>
		</div>,
		document.body,
	);
}
