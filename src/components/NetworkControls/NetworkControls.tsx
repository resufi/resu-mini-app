import { useState } from "react";
import { TonConnectButton } from "@tonconnect/ui-react";
import { t } from "../../i18n/index.ts";
import {
	useWalletAuthContext,
	type WalletAuthContextValue,
} from "../../providers/WalletAuthProvider.tsx";
import { TonMark } from "../TonMark/TonMark.tsx";
import css from "./NetworkControls.module.css";

/** Shorter than shortAddress: two pills have to fit one mobile header row. */
function tinyAddress(a: string): string {
	return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

function SolanaMark({ size = 16 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
			<defs>
				<linearGradient id="resu-solana-mark" x1="0" y1="24" x2="24" y2="0" gradientUnits="userSpaceOnUse">
					<stop offset="0" stopColor="#9945FF" />
					<stop offset="1" stopColor="#14F195" />
				</linearGradient>
			</defs>
			<path
				fill="url(#resu-solana-mark)"
				d="M6.44 16.79a.62.62 0 0 1 .42-.17h13.75c.27 0 .4.32.21.5l-2.72 2.68a.6.6 0 0 1-.42.17H3.93a.29.29 0 0 1-.21-.5l2.72-2.68z"
			/>
			<path
				fill="url(#resu-solana-mark)"
				d="M6.44 4.18a.62.62 0 0 1 .42-.18h13.75c.27 0 .4.32.21.5l-2.72 2.69a.6.6 0 0 1-.42.17H3.93a.29.29 0 0 1-.21-.5l2.72-2.68z"
			/>
			<path
				fill="url(#resu-solana-mark)"
				d="M18.61 10.44a.62.62 0 0 0-.42-.17H4.44a.29.29 0 0 0-.21.5l2.72 2.68c.11.11.26.17.42.17h13.75c.27 0 .4-.32.21-.5l-2.72-2.68z"
			/>
		</svg>
	);
}

function TelegramAuthButton({ auth }: { auth: WalletAuthContextValue }) {
	if (auth.status === "unavailable") {
		return <TonConnectButton />;
	}

	if (auth.status === "authorized") {
		return null;
	}

	if (auth.status === "unauthorized") {
		return (
			<button
				type="button"
				className={`${css.pill} ${css.ton}`}
				onClick={() => void auth.openAuthModal()}
			>
				<TonMark size={16} />
				{t("Connect wallet")}
			</button>
		);
	}

	if (auth.status === "error") {
		return (
			<button
				type="button"
				className={css.pill}
				title={auth.error.message}
				onClick={() => void auth.retry()}
			>
				{t("Retry")}
			</button>
		);
	}

	return (
		<button type="button" className={css.pill} disabled>
			{t("Connecting…")}
		</button>
	);
}

function AuthorizedPills({
	auth,
}: {
	auth: Extract<WalletAuthContextValue, { status: "authorized" }>;
}) {
	const [copied, setCopied] = useState(false);

	async function copySolana() {
		try {
			await navigator.clipboard.writeText(auth.solanaAddress);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1500);
		} catch {
			// Clipboard can be blocked inside the Telegram webview.
		}
	}

	return (
		<span className={css.pair} data-tour="wallet">
			<button
				type="button"
				className={`${css.pill} ${css.ton}`}
				title={t("Disconnect wallet")}
				onClick={() => void auth.logout()}
			>
				<TonMark size={16} />
				{tinyAddress(auth.tonAddress)}
			</button>
			<button
				type="button"
				className={`${css.pill} ${css.sol}`}
				title={`${t("Copy Solana address")} · ${auth.solanaAddress}`}
				onClick={() => void copySolana()}
			>
				<SolanaMark size={16} />
				{copied ? t("Copied") : tinyAddress(auth.solanaAddress)}
			</button>
		</span>
	);
}

export function NetworkControls() {
	const auth = useWalletAuthContext();

	// The mini app is TON-only: TON Connect is the only external wallet, in
	// Telegram and in a plain browser alike. The EVM and Solana wallets are the
	// embedded keystores unlocked through TON Connect.
	return (
		<span className={css.controls}>
			{auth.status === "authorized" ? (
				<AuthorizedPills auth={auth} />
			) : (
				<span className={css.wallet} data-tour="wallet">
					<TelegramAuthButton auth={auth} />
				</span>
			)}
		</span>
	);
}
