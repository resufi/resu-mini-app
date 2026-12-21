import { TRANCHES } from "../../lib/config.ts";
import { TrancheDonut } from "./PoolCharts.tsx";
import css from "./Charts.module.css";
import { t } from "../../i18n/index.ts";

const ORDER = [2, 1, 0];

export type Holding = { id: string; label: string; usd: number[] };

const money = (v: number) =>
	`$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function AllocationCharts({ holdings, loading }: { holdings: Holding[]; loading?: boolean }) {
	const byTier = ORDER.map((id) => holdings.reduce((s, h) => s + (h.usd[id] ?? 0), 0));
	const rows = holdings
		.map((h) => ({ ...h, total: h.usd.reduce((a, b) => a + b, 0) }))
		.filter((h) => h.total > 0)
		.sort((a, b) => b.total - a.total);
	const total = rows.reduce((s, r) => s + r.total, 0);

	return (
		<section className={css.row} aria-label={t("Your allocation")}>
			<article className={css.card}>
				<header className={css.head}>
					<h3 className={css.title}>{t("Protocol TVL by pool")}</h3>
					<span className={`${css.val} num`}>{money(total)}</span>
				</header>
				{rows.length ? (
					<ul className={css.alloc}>
						{rows.map((r) => (
							<li key={r.id}>
								<div className={css.allocHead}>
									<span>{r.label}</span>
									<span className="num">{money(r.total)}</span>
								</div>
								<div className={css.allocBar} aria-hidden="true">
									{ORDER.map((id) =>
										r.usd[id] > 0 ? (
											<i
												key={id}
												style={{
													width: `${(r.usd[id] / total) * 100}%`,
													background: `var(--chart-${TRANCHES[id].key === "mezzanine" ? "mezz" : TRANCHES[id].key})`,
												}}
											/>
										) : null,
									)}
								</div>
							</li>
						))}
					</ul>
				) : (
					<div className={css.emptyBox} style={{ height: 260 }}>
						<p className={css.note}>{loading ? t("Reading every pool…") : t("Nothing is staked in the protocol yet.")}</p>
					</div>
				)}
				<p className={css.foot}>
					Bar length is the pool's share of the protocol; colours are the tiers inside it.
				</p>
			</article>
			<TrancheDonut title={t("Protocol TVL by tier")} values={byTier} unit="USD" caption={t("USD staked")} />
		</section>
	);
}
