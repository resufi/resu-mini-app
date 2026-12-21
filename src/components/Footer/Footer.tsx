import css from "./Footer.module.css";
import { trackMetrics } from "../../hooks/useMetricsTracker.ts";
import { t } from "../../i18n/index.ts";

const AUDIT_PDF = `${import.meta.env.BASE_URL}resu-pre-audit.pdf`;

const LINKS = [
	{ href: "#/docs", label: "Docs" },
	{ href: "#/terms", label: "Terms of Service" },
	{ href: "#/privacy", label: "Privacy Policy" },
] as const;

const trackLink = (link: string) =>
	trackMetrics({ eventMessage: "Footer link clicked", eventProperties: { link } });

export function Footer() {
	return (
		<footer className={css.footer}>
			<nav className={css.links} aria-label={t("Legal")}>
				{LINKS.map((link) => (
					<a
						key={link.href}
						className={css.link}
						href={link.href}
						onClick={() => trackLink(link.label)}
					>
						{t(link.label)}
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
