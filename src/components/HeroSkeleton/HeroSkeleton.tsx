import type { ReactNode } from "react";
import { TRANCHES } from "../../lib/config.ts";
import type { PoolKind } from "../../lib/pools.ts";
import { rateCaption } from "../Waterfall/Waterfall.tsx";
import wf from "../Waterfall/Waterfall.module.css";
import css from "./HeroSkeleton.module.css";
import { t } from "../../i18n/index.ts";

const Ghost = ({ children }: { children: ReactNode }) => (
	<span className={css.ghost}>{children}</span>
);

const Hidden = ({ children }: { children: ReactNode }) => (
	<span className={css.hidden}>{children}</span>
);

export const HeroSkeleton = ({
	controls,
	kind = "fee",
	empty = false,
	asset = "",
	priceFeed,
}: {
	controls?: ReactNode;
	kind?: PoolKind;
	empty?: boolean;
	asset?: string;
	priceFeed?: "chainlink";
}) => (
	<section className={wf.wf} data-skeleton aria-busy="true" aria-label={t("Loading pool")}>
		<header className={wf.head}>
			{controls}
			<div className={wf.headline}>
				<h2 className={wf.title}>
					<Ghost>{t("Risk tiers")} {t("- protected on top, a loss hits the bottom first")}</Ghost>
				</h2>
				{!empty && (
					<span className="muted small">
						<Ghost>{t("{amount} {asset} pooled", { amount: "0.00", asset })}</Ghost>
					</span>
				)}
			</div>
		</header>

		<div className={wf.stack}>
			{[2, 1, 0].map((id) => (
				<div key={id} className={`${wf.band} ${css.block}`}>
					<span>
						<span className={wf.name}>
							<Hidden>{TRANCHES[id].name}</Hidden>{" "}
							<span className="small">
								<Hidden>· {TRANCHES[id].tech}</Hidden>
							</span>
						</span>
						<span className={wf.order}>
							<Hidden>{t(TRANCHES[id].order)}</Hidden>
						</span>
					</span>
					<span className={wf.figures}>
						<span className={`${wf.rate} num`}>
							<Hidden>+0.00%</Hidden>
						</span>
						<span className={wf.caption}>
							<Hidden>{t(rateCaption(id, kind))}</Hidden>
						</span>
						<span className={`${wf.pool} num`}>
							<Hidden>0 USD</Hidden>
						</span>
					</span>
				</div>
			))}
		</div>

		{empty ? (
			<p className="muted small">
				<Ghost>{t("No deposits yet - be the first. Your deposit sets the starting mix.")}</Ghost>
			</p>
		) : kind === "coupon" ? (
			<p className={wf.capNote}>
				<Ghost>
					{t("Your tier's value tracks the pool live. Aggressive absorbs a drop first, then Balanced, and Protected only if both are used up.")}
				</Ghost>
			</p>
		) : (
			<div className={wf.cap}>
				<div className={wf.bar} />
				<p className={wf.capNote}>
					<Ghost>{t("Loss buffer:")} 0.00{t(". A loss larger than this is rejected outright.")}</Ghost>
				</p>
			</div>
		)}

		{priceFeed === "chainlink" && (
			<p className={wf.feed}>
				<Ghost>{t("Prices provided by")} ⬡ Chainlink</Ghost>
			</p>
		)}
	</section>
);

export const FormSkeleton = () => (
	<div className={css.panel} aria-busy="true">
		<div className={css.line} style={{ width: "55%" }} />
		<div className={css.input} />
		<div className={css.button} />
		<div className={css.line} style={{ width: "70%" }} />
	</div>
);

export const DetailsSkeleton = () => (
	<div className={css.details} aria-hidden="true">
		<div className={css.line} style={{ width: "190px" }} />
	</div>
);
