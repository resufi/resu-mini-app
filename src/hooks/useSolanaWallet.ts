import { useCallback } from "react";
import { t } from "../i18n/index.ts";
import { useWalletAuthContext } from "../providers/WalletAuthProvider.tsx";

/** The Solana wallet is the embedded Crossmint wallet behind the Telegram login. */
export function useSolanaWallet() {
	const auth = useWalletAuthContext();
	const address = auth.status === "authorized" ? auth.solanaAddress : null;

	const signAndSend = useCallback(
		async (transaction: Uint8Array): Promise<string> => {
			if (auth.status !== "authorized") {
				throw new Error(t("Wallet is not connected"));
			}
			return auth.solanaSignAndSend(transaction);
		},
		[auth],
	);

	return {
		address,
		remembered: address ? "embedded" : null,
		signAndSend,
	};
}
