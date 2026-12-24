import { useCallback, useMemo } from "react";
import { EVM_CHAINS, type EvmChainParams } from "../lib/evm.ts";
import { t } from "../i18n/index.ts";
import { useWalletAuthContext } from "../providers/WalletAuthProvider.tsx";

export type TypedDataPayload = {
	domain: Record<string, unknown>;
	types: Record<string, { name: string; type: string }[]>;
	primaryType: string;
	message: Record<string, unknown>;
};

export type EvmWallet = {
	address: string | null;
	wrongChain: boolean;
	chainName: string;
	remembered: string | null;
	send: (to: string, data: string) => Promise<string>;
	signTypedData: (typed: TypedDataPayload) => Promise<string>;
};

function chainKeyFor(chainId: number): string {
	const found = Object.entries(EVM_CHAINS).find(([, params]) => params?.chainId === chainId);
	return found?.[0] ?? String(chainId);
}

/** The EVM wallet is the embedded Crossmint wallet behind the Telegram login. */
export function useEvmWallet(target: EvmChainParams): EvmWallet {
	const auth = useWalletAuthContext();
	const chainKey = chainKeyFor(target.chainId);

	const send = useCallback(
		async (to: string, data: string): Promise<string> => {
			if (auth.status !== "authorized") {
				throw new Error(t("Wallet is not connected"));
			}
			return auth.evmSend(chainKey, to, data);
		},
		[auth, chainKey],
	);

	const signTypedData = useCallback(
		async (typed: TypedDataPayload): Promise<string> => {
			if (auth.status !== "authorized") {
				throw new Error(t("Wallet is not connected"));
			}
			return auth.evmSignTypedData(chainKey, typed);
		},
		[auth, chainKey],
	);

	const authorized = auth.status === "authorized";
	const evmAddress = authorized ? auth.evmAddress : null;

	return useMemo<EvmWallet>(
		() => ({
			address: evmAddress,
			wrongChain: false,
			chainName: target.name,
			remembered: authorized ? "dynamic" : null,
			send,
			signTypedData,
		}),
		[authorized, evmAddress, send, signTypedData, target.name],
	);
}
