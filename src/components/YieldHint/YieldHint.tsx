import { useState } from "react";
import { POOLS, type PoolKind } from "../../lib/pools.ts";
import { DIVIDEND_YIELD_AS_OF, DIVIDEND_YIELDS } from "../../lib/dividends.ts";
import { Earnings } from "../Earnings/Earnings.tsx";
import { t } from "../../i18n/index.ts";
import s from "./YieldHint.module.css";

/** Stock tokens with a known dividend yield, one row per symbol. */
const STOCK_DIVIDENDS = (() => {
	const seen = new Set<string>();
	const rows: { symbol: string; yield: number }[] = [];
	for (const p of POOLS) {
		if (p.category !== "stocks") continue;
		const y = DIVIDEND_YIELDS[p.asset];
		if (y === undefined || seen.has(p.asset)) continue;
		seen.add(p.asset);
		rows.push({ symbol: p.asset, yield: y });
	}
	return rows;
})();

type Props = {
	kind: PoolKind;
	/** The underlying asset the pool holds, e.g. SPY or cbBTC. */
	asset: string;
	/** True for stock pools - the explanation names dividends explicitly. */
	stock?: boolean;
};

/** Toggle that explains where the displayed rate comes from. */
export function YieldHint({ kind, asset, stock }: Props) {
	const [open, setOpen] = useState(false);

	const body =
		kind === "coupon"
			? stock
				? t(
						"Protected and Balanced earn a fixed yearly rate on the USD value of their position, paid out of the pool's total return on {asset}: its price change plus any dividends or distributions it pays. Aggressive has no fixed rate - it receives what is left after the fixed payouts, so its result is leveraged. The +$ figures split the yearly rate into a day (÷365), a week (÷52) and a month (÷12) and do not include the asset's own price move.",
						{ asset },
					)
				: t(
						"Protected and Balanced earn a fixed yearly rate on the USD value of their position, paid out of the pool's total return on {asset}: its price change plus any yield it generates. Aggressive has no fixed rate - it receives what is left after the fixed payouts, so its result is leveraged. The +$ figures split the yearly rate into a day (÷365), a week (÷52) and a month (÷12) and do not include the asset's own price move.",
						{ asset },
					)
			: t(
					"Each tier's estimated APY is the live base yield of {asset} plus the fee share it takes from the other tiers, or minus the fee it pays, at the current deposit mix. The +$ figures apply that APY to $1,000 and split it into a day (÷365), a week (÷52) and a month (÷12); they are estimates - the mix and the base yield change.",
					{ asset },
				);

	return (
		<div className={s.wrap}>
			<button
				type="button"
				className={s.toggle}
				aria-expanded={open}
				onClick={() => setOpen((v) => !v)}
			>
				<span className={s.mark} aria-hidden="true">
					?
				</span>
				<span className={s.label}>
					{open ? t("Hide the explanation") : t("How is this yield calculated?")}
				</span>
			</button>
			{open && <p className={s.body}>{body}</p>}
			{open && stock && STOCK_DIVIDENDS.length > 0 && (
				<div className={s.dividends}>
					<span className={s.divTitle}>
						{t("Dividend income on $1,000")}
					</span>
					{STOCK_DIVIDENDS.map((row) => (
						<div
							key={row.symbol}
							className={s.divRow}
							data-current={row.symbol === asset || undefined}
						>
							<span className={s.divName}>{row.symbol}</span>
							<span className={`${s.divYield} num`}>
								{(row.yield * 100).toFixed(2)}%
							</span>
							<Earnings usd={1000} yearlyRate={row.yield} className={s.divEarn} />
						</div>
					))}
					<p className={s.divNote}>
						{t(
							"Dividend yield is the underlying's current annual rate (as of {date}); whether the token passes it through depends on the issuer. Dividends are not paid on top of the coupon - they stay in the pool and count toward the total return.",
							{ date: DIVIDEND_YIELD_AS_OF },
						)}
					</p>
				</div>
			)}
		</div>
	);
}
