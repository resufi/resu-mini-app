import { Fragment, useState, type CSSProperties } from "react";

import type { TrancheState } from "../../lib/chain.ts";
import { TRANCHES, type Mandate } from "../../lib/config.ts";
import type { PoolKind } from "../../lib/pools.ts";
import { fmtAmount, fmtBps, toGram } from "../../lib/format.ts";
import { tierRate } from "../../lib/earnings.ts";
import { rateView } from "../Waterfall/Waterfall.tsx";
import { Earnings } from "../Earnings/Earnings.tsx";
import { t } from "../../i18n/index.ts";
import css from "./TrancheSwitch.module.css";

type Props = {
	selected: number;
	onSelect: (id: number) => void;
	/** Live tranche balances; null while the pool is still loading. */
	tranches: TrancheState[] | null;
	mandate: Mandate;
	kind: PoolKind;
	baseApy: number | null;
	headroom: bigint | null;
	/** Pool price in GRAM for coupon pools; null for fee pools. */
	rate: number | null;
	asset: string;
	decimals: number;
};

const EMPTY: TrancheState[] = [
	{ totalAssets: 0n, totalShares: 0n },
	{ totalAssets: 0n, totalShares: 0n },
	{ totalAssets: 0n, totalShares: 0n },
];

/** Protected → Balanced → Aggressive: the order people read when choosing. */
const ORDER = [2, 1, 0];
/** Aggressive → Balanced → Protected: the order losses are taken in. */
const LOSS_ORDER = [0, 1, 2];

const ROLE: Record<number, string> = {
	2: "Loses last",
	1: "Loses second",
	0: "Loses first",
};

const FEE_TEXT: Record<number, string> = {
	2: "Loses last — a loss reaches it only after Aggressive and Balanced are used up. Earns the base yield minus the protection fee.",
	1: "Loses after Aggressive and before Protected. Earns the base yield plus part of Protected's fee, minus its own fee to Aggressive.",
	0: "Loses first. Earns the base yield plus the fees paid by Protected and Balanced.",
};

const COUPON_TEXT: Record<number, string> = {
	2: "Loses last — a loss reaches it only after Aggressive and Balanced are used up. Earns a fixed rate per year, paid from the pool's yield.",
	1: "Loses after Aggressive and before Protected. Earns a fixed rate per year, paid from the pool's yield.",
	0: "Loses first. No fixed rate — it gets what is left after the fixed payouts, so its value moves with the pool price.",
};

const FIT: Record<number, string> = {
	2: "Best for keeping capital safe while it earns.",
	1: "Best for more yield than Protected with less risk than Aggressive.",
	0: "Best for higher yield — you accept the first loss.",
};

/**
 * The three tranches as cards right under the hero: each one shows what it
 * is responsible for (when it loses) and what it earns right now. Tapping the
 * selected card opens the full explanation; tapping another one selects it and
 * opens its explanation.
 */
export function TrancheSwitch({
	selected,
	onSelect,
	tranches,
	mandate,
	kind,
	baseApy,
	headroom,
	rate,
	asset,
	decimals,
}: Props) {
	const [open, setOpen] = useState<number | null>(null);
	const states = tranches ?? EMPTY;
	const loading = tranches === null;
	const total = states.reduce((sum, x) => sum + x.totalAssets, 0n);

	const tap = (id: number) => {
		if (id === selected) {
			setOpen((cur) => (cur === id ? null : id));
			return;
		}
		onSelect(id);
		setOpen(id);
	};

	const detailId = open === selected ? selected : null;

	return (
		<section className={css.wrap} aria-label={t("Risk tier")}>
			<div className={css.cards} data-tour="tiers">
				{ORDER.map((id) => {
					const on = id === selected;
					const view = rateView(id, mandate, kind, states, total, baseApy);
					const cap = t(view.caption).split(" · ")[0];
					return (
						<button
							key={id}
							type="button"
							className={`${css.card} ${on ? css.on : ""}`}
							aria-pressed={on}
							onClick={() => tap(id)}
						>
							<span className={css.name}>{t(TRANCHES[id].name)}</span>
							<span className={css.role}>{t(ROLE[id])}</span>
							<span className={`${css.rate} num`}>{loading ? "…" : view.label}</span>
							<span className={css.cap}>{loading ? " " : cap}</span>
						</button>
					);
				})}
			</div>

			{detailId !== null && (
				<TrancheDetails
					id={detailId}
					states={states}
					total={total}
					loading={loading}
					mandate={mandate}
					kind={kind}
					baseApy={baseApy}
					headroom={headroom}
					rate={rate}
					asset={asset}
					decimals={decimals}
					onClose={() => setOpen(null)}
				/>
			)}
		</section>
	);
}

function TrancheDetails({
	id,
	states,
	total,
	loading,
	mandate,
	kind,
	baseApy,
	headroom,
	rate,
	asset,
	decimals,
	onClose,
}: {
	id: number;
	states: TrancheState[];
	total: bigint;
	loading: boolean;
	mandate: Mandate;
	kind: PoolKind;
	baseApy: number | null;
	headroom: bigint | null;
	rate: number | null;
	asset: string;
	decimals: number;
	onClose: () => void;
}) {
	const meta = TRANCHES[id];
	const view = rateView(id, mandate, kind, states, total, baseApy);
	const rateNow = tierRate(id, mandate, kind, states, total, baseApy);
	const state = states[id];
	const empty = total === 0n;
	const share = empty ? 0 : Number((state.totalAssets * 10000n) / total) / 100;
	const dec = BigInt(decimals);
	const pooled =
		rate === null
			? `${fmtAmount(state.totalAssets, 2, dec)} ${asset}`
			: `${fmtAmount(toGram(state.totalAssets, rate))} GRAM`;

	return (
		<div className={css.detail}>
			<div className={css.dHead}>
				<span className={css.dTitle}>
					{t(meta.name)} <small>· {t(meta.tech)}</small>
				</span>
				<button
					type="button"
					className={css.dClose}
					aria-label={t("Hide details")}
					onClick={onClose}
				>
					<span aria-hidden="true">×</span>
				</button>
				<span className={css.dFigures}>
					<span className={`${css.dRate} num`}>{loading ? "…" : view.label}</span>
					<span className={css.dCap}>{loading ? "" : t(view.caption)}</span>
				</span>
			</div>

			<p className={css.dText}>{t(kind === "coupon" ? COUPON_TEXT[id] : FEE_TEXT[id])}</p>
			<p className={css.fit}>{t(FIT[id])}</p>

			<div className={css.order}>
				{LOSS_ORDER.map((i, idx) => (
					<Fragment key={i}>
						{idx > 0 && (
							<span className={css.arrow} aria-hidden="true">
								→
							</span>
						)}
						<span
							className={`${css.step} ${i === id ? css.stepOn : ""}`}
							style={{ "--m": [24, 12, 5][idx] } as CSSProperties}
						>
							{t(TRANCHES[i].name)}
						</span>
					</Fragment>
				))}
			</div>
			<p className={css.orderNote}>
				{t("Losses are covered from left to right: the first tier loses first.")}
			</p>

			<dl className={css.rows}>
				<div className={css.row}>
					<dt>{t("In this tier")}</dt>
					<dd className="num">
						{loading ? "…" : empty ? t("No deposits yet") : `${pooled} · ${share}%`}
					</dd>
				</div>
				{kind === "fee" && headroom !== null && (
					<div className={css.row}>
						<dt>{t("Loss buffer")}</dt>
						<dd className="num">
							{loading ? "…" : `${fmtAmount(headroom, 2, dec)} ${asset}`}
						</dd>
					</div>
				)}
				{kind === "fee" && id === 2 && (
					<div className={css.row}>
						<dt>{t("Protection fee")}</dt>
						<dd className="num">{fmtBps(mandate.seniorFeeBps)}</dd>
					</div>
				)}
				{rateNow !== null && (
					<div className={css.row}>
						<dt>{t("Per $1,000")}</dt>
						<dd>
							<Earnings usd={1000} yearlyRate={rateNow} />
						</dd>
					</div>
				)}
			</dl>
		</div>
	);
}
