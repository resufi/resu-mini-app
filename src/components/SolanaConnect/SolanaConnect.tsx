import { createPortal } from "react-dom";
import { ConnectHead } from "./ConnectHead.tsx";
import { useEffect, useState } from "react";
import type { useSolanaWallet } from "../../hooks/useSolanaWallet.ts";
import { isMobile } from "../../lib/wallets.ts";
import { WalletMark } from "../WalletMark/WalletMark.tsx";
import css from "./SolanaConnect.module.css";
import { t } from "../../i18n/index.ts";

type Props = { wallet: ReturnType<typeof useSolanaWallet> };

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function SolanaConnect({ wallet }: Props) {
	const [open, setOpen] = useState(false);

	useEffect(() => {
		if (wallet.address) setOpen(false);
	}, [wallet.address]);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open]);

	if (wallet.address) {
		return (
			<button
				type="button"
				className={css.button}
				onClick={() => void wallet.disconnect()}
				title={t("{address} · click to disconnect", { address: wallet.address })}
			>
				<span className={css.mark} aria-hidden="true" />
				{short(wallet.address)}
			</button>
		);
	}

	return (
		<>
			<button type="button" className={css.button} onClick={() => setOpen(true)}>
				<span className={css.mark} aria-hidden="true" />
				{t("wallet.button")}
			</button>

			{open && createPortal(
				<div
					className={css.backdrop}
					onClick={(e) => e.target === e.currentTarget && setOpen(false)}
				>
					<div className={css.modal} role="dialog" aria-modal="true" aria-label={t("Connect wallet")}>
						<ConnectHead onClose={() => setOpen(false)} />

						<div className={css.list}>
							{wallet.entries.map((w) => {
								const busy = wallet.connecting === w.id;

								const state = busy
									? t("connecting…")
									: w.id === "walletconnect"
										? isMobile() ? t("open app") : t("scan QR")
										: w.installed
											? t("ready")
											: isMobile() ? t("open app") : t("install");
								return (
									<button
										key={w.id}
										type="button"
										className={css.item}
										disabled={wallet.connecting !== null}
										onClick={() => {
											if (w.id === "walletconnect" || !w.installed) setOpen(false);
											void wallet.connect(w.id);
										}}
									>
										<WalletMark id={w.id} />
										<span className={css.name}>{w.name}</span>
										<span className={css.state}>
											{wallet.remembered === w.id && !busy && (
												<span className={css.last}>{t("last used")}</span>
											)}
											{state}
										</span>
									</button>
								);
							})}
						</div>

						{wallet.error && <p className={css.error}>{wallet.error}</p>}
					</div>
				</div>,
				document.body,
			)}
		</>
	);
}
