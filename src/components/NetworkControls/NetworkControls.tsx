import { TonConnectButton } from "@tonconnect/ui-react";
import { shortAddress } from "../../lib/format.ts";
import { t } from "../../i18n/index.ts";
import {
	useWalletAuthContext,
	type WalletAuthContextValue,
} from "../../providers/WalletAuthProvider.tsx";
import { TonMark } from "../TonMark/TonMark.tsx";
import css from "./NetworkControls.module.css";

function TelegramAuthButton({ auth }: { auth: WalletAuthContextValue }) {
	if (auth.status === "unavailable") {
		return <TonConnectButton />;
	}

	if (auth.status === "authorized") {
		return (
			<button
				type="button"
				className={`${css.pill} ${css.ton}`}
				title={t("Disconnect wallet")}
				onClick={() => void auth.logout()}
			>
				<TonMark size={16} />
				{shortAddress(auth.tonAddress)}
			</button>
		);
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

export function NetworkControls() {
	const auth = useWalletAuthContext();

	// The mini app is TON-only: TON Connect is the only wallet, in Telegram and
	// in a plain browser alike. EVM / WalletConnect / Solana connects are never
	// rendered.
	return (
		<span className={css.controls}>
			<span className={css.wallet} data-tour="wallet">
				<TelegramAuthButton auth={auth} />
			</span>
		</span>
	);
}
