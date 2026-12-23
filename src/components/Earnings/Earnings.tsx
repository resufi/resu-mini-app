import { fmtSignedUsd, splitEarnings } from "../../lib/earnings.ts";
import { t } from "../../i18n/index.ts";
import s from "./Earnings.module.css";

type Props = {
	/** USD principal the rate applies to. */
	usd: number;
	yearlyRate: number | null;
	/** Show the "Per $1,000" caption above the figures. */
	per?: boolean;
	/** On narrow screens show only the daily figure. */
	dayOnlyOnMobile?: boolean;
	className?: string;
};

/** Yearly rate split into +$ per day / week / month. */
export function Earnings({ usd, yearlyRate, per = false, dayOnlyOnMobile, className }: Props) {
	const e = splitEarnings(usd, yearlyRate);
	if (!e) return null;
	const items = [
		{ key: "day", label: t("day"), value: e.day },
		{ key: "week", label: t("week"), value: e.week },
		{ key: "month", label: t("month"), value: e.month },
	];
	return (
		<span className={`${s.wrap} ${dayOnlyOnMobile ? s.dayOnly : ""} ${className ?? ""}`}>
			{per && <span className={s.per}>{t("Per $1,000")}</span>}
			<span className={s.items}>
				{items.map((it) => (
					<span key={it.key} className={s.item}>
						<span className={`${s.val} num`}>{fmtSignedUsd(it.value)}</span>
						<span className={s.unit}>/{it.label}</span>
					</span>
				))}
			</span>
		</span>
	);
}
