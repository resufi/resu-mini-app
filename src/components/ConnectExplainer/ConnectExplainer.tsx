import { TonConnectButton } from "@tonconnect/ui-react";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import { t } from "../../i18n/index.ts";
import css from "./ConnectExplainer.module.css";

/**
 * Shown in place of the deposit form before the TON wallet is connected:
 * first what Resu is and how the three tiers split losses, then the single
 * connect action. EVM and Solana wallets are created later, on demand through
 * Crossmint, so the first step stays one tap.
 */
export function ConnectExplainer() {
	const auth = useWalletAuthContext();

	return (
		<section className={css.card}>
			<h2 className={css.title}>{t("Start with your TON wallet")}</h2>
			<p className={css.lead}>
				{t("Your TON wallet is your login. No other wallet is needed to start.")}
			</p>

			<ol className={css.tiers}>
				<li className={css.tier}>
					<span className={css.tierName}>Protected</span>
					<span className={css.tierText}>
						{t("Paid first and loses last. Earns the least.")}
					</span>
				</li>
				<li className={css.tier}>
					<span className={css.tierName}>Balanced</span>
					<span className={css.tierText}>
						{t("Middle of the pool: takes losses after Protected, earns more.")}
					</span>
				</li>
				<li className={css.tier}>
					<span className={css.tierName}>Aggressive</span>
					<span className={css.tierText}>
						{t("Takes the first loss and keeps the upside. Earns the most.")}
					</span>
				</li>
			</ol>

			<p className={css.small}>
				{t("EVM and Solana wallets are created through Crossmint when you need them and restored when you open the app in Telegram with the same account. Resu never sees your keys.")}
			</p>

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
