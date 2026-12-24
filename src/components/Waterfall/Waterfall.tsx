import type { ReactNode } from "react";

import { TrancheState } from "../../lib/chain.ts";
import { Mandate, TRANCHES } from "../../lib/config.ts";
import type { Pool, PoolKind } from "../../lib/pools.ts";
import { fmtAmount, fmtApy, fmtBps, toGram } from "../../lib/format.ts";
import { tierRate, trancheApy } from "../../lib/earnings.ts";
import { Earnings } from "../Earnings/Earnings.tsx";
export { trancheApy };
import { YieldHint } from "../YieldHint/YieldHint.tsx";
import s from "./Waterfall.module.css";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";

type Props = {
	tranches: TrancheState[];
	headroom: bigint;
	mandate: Mandate;
	rate: number | null;
	baseApy: number | null;

	asset: string;

	decimals: number;

	kind: PoolKind;
	priceFeed?: Pool["priceFeed"];
	/** Underlying asset the pool holds (SPY, cbBTC, ...), for the explanation. */
	underlying?: string;
	/** True for stock pools - the explanation names dividends. */
	stock?: boolean;

	controls?: ReactNode;
	selected: number;
	onSelect: (id: number) => void;
};

export type RateView = { label: string; caption: string };

export function rateView(
	id: number,
	m: Mandate,
	kind: PoolKind,
	tranches: TrancheState[],
	total: bigint,
	baseApy: number | null,
): RateView {
	if (kind === "coupon") {
		if (id === 2) return { label: `+${fmtBps(m.seniorRateBps ?? 0)}`, caption: "fixed · per year" };
		if (id === 1) return { label: `+${fmtBps(m.mezzRateBps ?? 0)}`, caption: "fixed · per year" };
		const juniorAssets = tranches[0].totalAssets;
		if (juniorAssets > 0n)
			return {
				label: `${(Number(total) / Number(juniorAssets)).toFixed(1)}×`,
				caption: "price leverage",
			};
		if (m.weights && m.weights[0] > 0)
			return { label: `${(100 / m.weights[0]).toFixed(1)}×`, caption: "price leverage" };
		return { label: "-", caption: "price leverage" };
	}

	if (baseApy === null) return { label: "-", caption: "no live APY feed" };

	// Nothing deposited at all: the first depositor keeps the full base yield,
	// whichever tier they pick - no fee is charged without protected assets.
	if (total === 0n) return { label: fmtApy(baseApy), caption: "est. APY · base yield" };

	const apy = trancheApy(id, m, tranches, baseApy);
	if (apy === null) return { label: "-", caption: "waiting for deposits" };

	return { label: fmtApy(apy), caption: "est. APY · current mix" };
}

export function rateCaption(id: number, kind: PoolKind): string {
	if (kind === "coupon") return id === 0 ? "price leverage" : "fixed · per year";
	return "est. APY · current mix";
}

export function Waterfall({
	tranches,
	headroom,
	mandate,
	rate,
	baseApy,
	asset,
	decimals,
	kind,
	priceFeed,
	underlying,
	stock,
	controls,
	selected,
	onSelect,
}: Props) {
	const total = tranches.reduce((sum, t) => sum + t.totalAssets, 0n);
	const empty = total === 0n;

	const order = [2, 1, 0];
	const share = (v: bigint) => Number((v * 10000n) / total) / 100;
	const headroomPct = empty
		? 0
		: Math.min(100, Number((headroom * 10000n) / total) / 100);

	return (
		<section className={s.wf} data-waterfall>
			<header className={s.head}>
				{controls}
				<div className={s.headline}>
					<h2 className={s.title}>
						{t("Risk tiers")}
						<span className={`muted ${s.subtitle}`}>
							{" "}
							{t("- protected on top, a loss hits the bottom first")}
						</span>
					</h2>
					{!empty && (
						<span className="muted small">
							{t("{amount} {asset} pooled", { amount: fmtAmount(total, 2, BigInt(decimals)), asset })}
						</span>
					)}
				</div>
			</header>

			<div className={s.stack} data-tour="tiers">
				{order.map((id) => {
					const meta = TRANCHES[id];
					const state = tranches[id];
					const pct = empty ? 0 : share(state.totalAssets);

					return (
						<button
							key={id}
							type="button"
							className={`${s.band} ${selected === id ? s.on : ""}`}
							onClick={() => onSelect(id)}
							aria-pressed={selected === id}
						>
							<span>
								<span className={s.name}>
									{t(meta.name)} <span className="muted small">· {t(meta.tech)}</span>
								</span>
								<span className={s.order}>{t(meta.order)}</span>
							</span>

							<span className={s.figures}>
								{(() => {
									const view = rateView(
										id,
										mandate,
										kind,
										tranches,
										total,
										baseApy,
									);
									const rateNow = tierRate(
										id,
										mandate,
										kind,
										tranches,
										total,
										baseApy,
									);
									return (
										<>
											<span
												className={`${s.rate} ${/\d/.test(view.label) ? "num" : s.rateWord}`}
											>
												{view.label}
											</span>
											<span className={s.caption}>
												{(() => {
													const [head, ...rest] = t(view.caption).split(" · ");
													return (
														<>
															{head}
															{rest.length > 0 && (
																<span className={s.captionExtra}> · {rest.join(" · ")}</span>
															)}
														</>
													);
												})()}
											</span>
											<Earnings usd={1000} yearlyRate={rateNow} per dayOnlyOnMobile className={s.earn} />
										</>
									);
								})()}
								<span className={`${s.pool} num`}>
									{rate === null
										? `${fmtAmount(state.totalAssets, 2, BigInt(decimals))} ${asset}`
										: `${fmtAmount(toGram(state.totalAssets, rate))} GRAM`}
									{!empty && ` · ${pct.toFixed(1)}%`}
								</span>
							</span>
						</button>
					);
				})}
			</div>

			{empty ? (
				<p className="muted small">
					{t("No deposits yet - be the first. Your deposit sets the starting mix.")}
				</p>
			) : kind === "coupon" ? (
				<p className={s.capNote}>
					{t("Your tier's value tracks the pool live. Aggressive absorbs a drop first, then Balanced, and Protected only if both are used up.")}
				</p>
			) : (
				<div className={s.cap}>
					<div className={s.bar}>
						<div className={s.fill} style={{ width: `${headroomPct}%` }} />
					</div>
					<p className={s.capNote}>
						{t("Loss buffer:")}{" "}
						<span className="num">
							{fmtAmount(headroom, 2, BigInt(decimals))}
						</span>
						<span className={s.capExtra}>
							{t(". A loss larger than this is rejected outright.")}
						</span>
					</p>
				</div>
			)}
			<YieldHint kind={kind} asset={underlying ?? asset} stock={stock} />
			{priceFeed === "chainlink" && (
				<p className={s.feed}>
					{t("Prices provided by")}{" "}
					<svg className={s.feedMark} viewBox="0 0 24 24" aria-hidden="true">
						<path
							fill="currentColor"
							d="M12 0L9.798 1.266l-6 3.468L1.596 6v12l2.202 1.266 6.055 3.468L12.055 24l2.202-1.266 5.945-3.468L22.404 18V6l-2.202-1.266-6-3.468zM6 15.468V8.532l6-3.468 6 3.468v6.936l-6 3.468z"
						/>
					</svg>
					<a
						className={s.feedLink}
						href="https://chain.link/"
						onClick={() => trackMetrics({ eventMessage: "Chainlink link clicked" })}
						target="_blank"
						rel="noopener noreferrer"
					>
						Chainlink
					</a>
				</p>
			)}
		</section>
	);
}
