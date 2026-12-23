import { useEffect } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n/index.ts";
import { useWalletAuthContext } from "../../providers/WalletAuthProvider.tsx";
import sc from "../SolanaConnect/SolanaConnect.module.css";
import css from "./Bridge.module.css";
import mod from "./EvmKey.module.css";

/**
 * Wallet recovery information. The EVM and Solana wallets are Crossmint
 * embedded wallets: there is no exportable private key to back up, and the
 * recovery method is signing in again with the same email.
 */
export function EvmKeyModal({
	onCancel,
	onDone,
}: {
	onCancel: () => void;
	onDone?: () => void;
}) {
	const auth = useWalletAuthContext();
	const evmAddress = auth.status === "authorized" ? auth.evmAddress : null;
	const solanaAddress = auth.status === "authorized" ? auth.solanaAddress : null;

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onCancel();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onCancel]);

	const title = t("Show backup keys");

	const body = (
		<div
			className={sc.backdrop}
			onClick={(e) => e.target === e.currentTarget && onCancel()}
		>
			<div
				className={`${sc.modal} ${css.modal}`}
				role="dialog"
				aria-modal="true"
				aria-label={title}
			>
				<button
					type="button"
					className={`${sc.corner} ${sc.close}`}
					onClick={onCancel}
					aria-label={t("Close")}
				>
					×
				</button>

				<div className={sc.head}>
					<h2 className={sc.title}>{title}</h2>
					<p className={sc.hint}>
						{t("Your EVM and Solana wallets are embedded wallets managed by Crossmint. There is no private key to save: access is restored by signing in with your email.")}
					</p>
				</div>

				<div className={css.body}>
					{evmAddress && (
						<div className={css.field}>
							<span className={css.label}>{t("EVM address")}</span>
							<div className={css.address}>
								<span className={css.addressText}>{evmAddress}</span>
							</div>
						</div>
					)}
					{solanaAddress && (
						<div className={css.field}>
							<span className={css.label}>{t("Solana address")}</span>
							<div className={css.address}>
								<span className={css.addressText}>{solanaAddress}</span>
							</div>
						</div>
					)}
					<ul className={mod.warn}>
						<li>
							{t("The signing key is created by Crossmint and kept on this device. Your email is the recovery method.")}
						</li>
						<li>
							{t("To recover the wallets on another device, sign in with the same email and enter the code Crossmint sends you.")}
						</li>
						<li>{t("Resu never sees or stores your private keys.")}</li>
					</ul>
					<button type="button" className={css.submit} onClick={() => (onDone ?? onCancel)()}>
						{t("Done")}
					</button>
				</div>
			</div>
		</div>
	);

	return createPortal(body, document.body);
}
