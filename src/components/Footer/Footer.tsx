import css from "./Footer.module.css";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";
import { link } from "../../lib/route.ts";

const AUDIT_PDF = `${import.meta.env.BASE_URL}resu-pre-audit.pdf`;

const LINKS = [
	{ to: "/docs", label: "Docs" },
	{ to: "/terms", label: "Terms of Service" },
	{ to: "/privacy", label: "Privacy Policy" },
] as const;

const trackLink = (link: string) =>
	trackMetrics({ eventMessage: "Footer link clicked", eventProperties: { link } });

export function Footer() {
	return (
		<footer className={css.footer}>
			<nav className={css.links} aria-label={t("Legal")}>
				{LINKS.map((item) => (
					<a
						key={item.to}
						className={css.link}
						href={link(item.to)}
						onClick={() => trackLink(item.label)}
					>
						{t(item.label)}
					</a>
				))}
				<a
					className={css.link}
					href={AUDIT_PDF}
					onClick={() => trackLink("Audit")}
					target="_blank"
					rel="noreferrer"
				>
					{t("Audit")}
					<span className={css.ext}>PDF</span>
				</a>
			</nav>
			<span className={css.copy}>&copy; 2026 Resu</span>
		</footer>
	);
}
