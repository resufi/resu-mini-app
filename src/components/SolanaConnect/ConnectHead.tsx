import { Logo } from "../Logo/Logo.tsx";
import css from "./SolanaConnect.module.css";
import { t } from "../../i18n/index.ts";
import { link } from "../../lib/route.ts";

export function ConnectHead({ onClose, title }: { onClose: () => void; title?: string }) {
	return (
		<header className={css.head}>
			<a className={css.corner} href={link("/docs/01-overview")} aria-label={t("What is a wallet?")} onClick={onClose}>
				?
			</a>
			<button type="button" className={`${css.corner} ${css.close}`} onClick={onClose} aria-label={t("Close")}>
				<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
					<path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
				</svg>
			</button>
			<span className={css.logo}>
				<Logo />
			</span>
			<h2 className={css.title}>{title ?? t("Connect Wallet")}</h2>
			<p className={css.hint}>{t("Select a wallet from the list below")}</p>
		</header>
	);
}
