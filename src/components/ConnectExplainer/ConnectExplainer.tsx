import { TonConnectButton } from "@tonconnect/ui-react";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import { t } from "../../i18n/index.ts";
import css from "./ConnectExplainer.module.css";

const CROSSMINT_DOCS = "https://docs.crossmint.com/wallets/overview";

/**
 * Shown in place of the deposit form before the TON wallet is connected:
 * a compact summary of the three tiers and the single connect action. EVM and
 * Solana wallets are created later, on demand through Crossmint, so the first
 * step stays one tap.
 */
export function ConnectExplainer() {
	const auth = useWalletAuthContext();

	return (
		<section className={css.card}>
			<div className={css.head}>
				<h2 className={css.title}>{t("Start with your TON wallet")}</h2>
				<p className={css.lead}>{t("Your TON wallet is your login.")}</p>
			</div>

			<ol className={css.tiers}>
				<li className={css.tier}>
					<span className={css.tierName}>Protected</span>
					<span className={css.tierText}>{t("Loses last")}</span>
				</li>
				<li className={css.tier}>
					<span className={css.tierName}>Balanced</span>
					<span className={css.tierText}>{t("In the middle")}</span>
				</li>
				<li className={css.tier}>
					<span className={css.tierName}>Aggressive</span>
					<span className={css.tierText}>{t("Loses first")}</span>
				</li>
			</ol>

			<a
				className={css.crossmint}
				href={CROSSMINT_DOCS}
				target="_blank"
				rel="noopener noreferrer"
			>
				<span>{t("EVM & Solana wallets")}</span>
				<span className={css.sep} aria-hidden="true">·</span>
				<span className={css.crossmintBrand}>{t("Powered by Crossmint")}</span>
				<span className={css.arrow} aria-hidden="true">↗</span>
			</a>

			{auth.status === "unavailable" ? (
				<div className={css.buttonSlot}>
					<TonConnectButton />
				</div>
			) : auth.status === "unauthorized" ? (
				<button type="button" className={css.connect} onClick={() => void auth.openAuthModal()}>
					{t("Connect TON wallet")}
				</button>
			) : auth.status === "error" ? (
				<>
					<p className={css.error}>{auth.error.message}</p>
					<button type="button" className={css.connect} onClick={() => void auth.retry()}>
						{t("Retry")}
					</button>
				</>
			) : (
				<button type="button" className={css.connect} disabled>
					{t("Connecting…")}
				</button>
			)}
		</section>
	);
}
