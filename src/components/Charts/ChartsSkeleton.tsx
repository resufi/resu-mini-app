import { TRANCHES } from "../../lib/config.ts";
import css from "./Charts.module.css";
import { t } from "../../i18n/index.ts";

export const POSITIONS_HEIGHT = 240;

export function PositionsSkeleton() {
	return (
		<>
			<div className={css.loading} style={{ height: POSITIONS_HEIGHT }} aria-busy="true" aria-label={t("Loading positions")} />
			<p className={css.foot}>
				<span className={css.ghostText}>{t("Recorded in this browser each time the app reads your positions.")}</span>
			</p>
		</>
	);
}

export function ChartsSkeleton() {
	return (
		<section className={css.row} aria-busy="true" aria-label={t("Loading charts")}>
			<article className={css.card}>
				<header className={css.head}>
					<h3 className={css.title}>{t("Yield over time")}</h3>
					<div className={`${css.ranges} ${css.ghostRanges}`}>
						{["1M", "3M", "1Y", "All"].map((r) => (
							<span key={r} className={css.range}>
								{r}
							</span>
						))}
					</div>
				</header>
				<div className={css.loading} style={{ height: 260 }} />
				<p className={css.foot}>
					<span className={css.ghostText}>{t("Loading the yield history for this pool")}</span>
				</p>
			</article>

			<article className={css.card}>
				<header className={css.head}>
					<h3 className={css.title}>{t("Deposits by tier")}</h3>
				</header>
				<div className={css.ringBox} style={{ height: 260 }}>
					<div className={css.ring} />
				</div>
				<ul className={css.legend}>
					{[2, 1, 0].map((id) => (
						<li key={id}>
							<span className={css.dot} style={{ background: "var(--line)" }} />
							<span className={css.ghostText}>{TRANCHES[id].name}</span>
						</li>
					))}
				</ul>
			</article>
		</section>
	);
}
