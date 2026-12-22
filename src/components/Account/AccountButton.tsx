import css from "../TourButton/TourButton.module.css";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";
import { link } from "../../lib/route.ts";

export function AccountButton() {
	return (
		<a className={css.button} href={link("/account")}
			aria-label={t("Your account")}
			onClick={() => trackMetrics({ eventMessage: "Account button clicked" })}>
			<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
				<circle cx="12" cy="8" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
				<path
					d="M3.8 21c.9-4.3 4.2-6.8 8.2-6.8s7.3 2.5 8.2 6.8"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.8"
					strokeLinecap="round"
				/>
			</svg>
		</a>
	);
}
