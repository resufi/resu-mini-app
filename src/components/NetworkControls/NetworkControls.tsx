import { TonConnectButton } from "@tonconnect/ui-react";
import type { useSolanaWallet } from "../../hooks/useSolanaWallet.ts";
import type { EvmWallet } from "../../hooks/useEvmWallet.ts";
import type { ChainId } from "../../lib/chains.ts";
import { EVM_CHAINS } from "../../lib/evm.ts";
import { shortAddress } from "../../lib/format.ts";
import { isTelegram } from "../../lib/telegram.ts";
import { t } from "../../i18n/index.ts";
import {
	useWalletAuthContext,
	type WalletAuthContextValue,
} from "../../providers/WalletAuthProvider.tsx";
import { SolanaConnect } from "../SolanaConnect/SolanaConnect.tsx";
import { EvmConnect } from "../EvmConnect/EvmConnect.tsx";
import css from "./NetworkControls.module.css";

type Props = {
	chain: ChainId;
	solana: ReturnType<typeof useSolanaWallet>;
	evm: EvmWallet;
};

function TelegramAuthButton({ auth }: { auth: WalletAuthContextValue }) {
	if (auth.status === "unavailable") {
		return <TonConnectButton />;
	}

	if (auth.status === "authorized") {
		return (
			<button
				type="button"
				className={css.pill}
				title={t("Disconnect wallet")}
				onClick={() => void auth.logout()}
			>
				{shortAddress(auth.tonAddress)}
			</button>
		);
	}

	if (auth.status === "unauthorized") {
		return (
			<button
				type="button"
				className={css.pill}
				onClick={() => void auth.openAuthModal()}
			>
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

export function NetworkControls({ chain, solana, evm }: Props) {
	const auth = useWalletAuthContext();

	if (isTelegram()) {
		// In Telegram the only allowed wallet is TON Connect, so injected EVM /
		// WalletConnect / Solana connects are never rendered.
		return (
			<span className={css.controls}>
				<span className={css.wallet} data-tour="wallet">
					<TelegramAuthButton auth={auth} />
				</span>
			</span>
		);
	}

	return (
		<span className={css.controls}>
			<span className={css.wallet} data-tour="wallet">
				{chain === "ton" ? (
					<TonConnectButton />
				) : chain in EVM_CHAINS ? (
					<EvmConnect wallet={evm} chain={chain} />
				) : (
					<SolanaConnect wallet={solana} />
				)}
			</span>
		</span>
	);
}
