import { CHAINS, type ChainId } from "../../lib/chains.ts";
import css from "./ChainNotReady.module.css";
import { t } from "../../i18n/index.ts";

export function ChainNotReady({ chain }: { chain: ChainId }) {
	const c = CHAINS[chain];
	return (
		<section className={css.box}>
			<h2 className={css.title}>{t("{pool} is not live yet", { pool: c.name })}</h2>
			<p className="muted">
				{t("The contracts are written and the economics are covered by tests, but nothing is deployed on {chain} yet - so there is nothing to show.", { chain: c.name })}
			</p>
			<dl className={css.facts}>
				<div>
					<dt>{t("Base asset")}</dt>
					<dd>{c.asset}</dd>
				</div>
				<div>
					<dt>{t("Loss cap")}</dt>
					<dd className="num">{c.mandate.maxLossBps / 100}%</dd>
				</div>
				<div>
					<dt>{t("Withdrawal")}</dt>
					<dd className="num">{t("{count} days", { count: Math.round(c.mandate.withdrawDelay / 86400) })}</dd>
				</div>
				<div>
					<dt>{t("Protected fee")}</dt>
					<dd className="num">{c.mandate.seniorFeeBps / 100}%</dd>
				</div>
			</dl>
		</section>
	);
}
