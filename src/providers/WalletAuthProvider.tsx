import { Omniston, OmnistonProvider, useOmniston } from "@ston-fi/omniston-sdk-react";
import { useTonConnectUI, useTonWallet } from "@tonconnect/ui-react";
import * as React from "react";
import type { PrivateKeyAccount } from "viem/accounts";
import { EvmKeyModal } from "../components/Bridge/EvmKeyModal.tsx";
import type { TypedDataPayload } from "../hooks/useEvmWallet.ts";
import { omnistonApiUrl, TON_USDT, type BridgeTarget } from "../lib/bridge.ts";
import {
	createBridgeWalletClient,
	executeEvmSourcedSwap,
	executeTonSourcedSwap,
	type OrderQuote,
} from "../lib/bridgeSwap.ts";
import {
	createKeystore,
	hasKeystore,
	importKeystore,
	unlockKeystore,
	type CreatedWallet,
} from "../lib/evmKeystore.ts";
import { isTelegram } from "../lib/telegram.ts";

type WalletAuthState =
	| { status: "initial" }
	| { status: "waiting-ton-wallet" }
	| { status: "unlocking"; tonAddress: string; hasKeystore: boolean }
	| { status: "unauthorized" }
	| { status: "authorized"; evmAddress: string; tonAddress: string }
	| { status: "error"; error: Error };

type WalletAuthAction =
	| { type: "set_waiting_ton_wallet" }
	| { type: "ton_connected"; tonAddress: string; hasKeystore: boolean }
	| { type: "ton_disconnected" }
	| { type: "set_authorized"; evmAddress: string; tonAddress: string }
	| { type: "set_error"; error: Error };

export type DepositTonToEvmParams = {
	quote: OrderQuote;
	target: BridgeTarget;
	onWalletSigned?: () => void;
};

export type WithdrawEvmToTonParams = {
	quote: OrderQuote;
	source: BridgeTarget;
	recipient: string;
	onWalletSigned?: () => void;
};

export type WalletAuthContextValue =
	| { status: "unavailable" }
	| { status: "initial" }
	| { status: "waiting-ton-wallet" }
	| { status: "unlocking" }
	| { status: "unauthorized"; openAuthModal: () => Promise<void> }
	| {
			status: "authorized";
			evmAddress: string;
			tonAddress: string;
			logout: () => Promise<void>;
			evmSend: (chain: string, to: string, data: string) => Promise<string>;
			evmSignTypedData: (chain: string, typed: TypedDataPayload) => Promise<string>;
			evmSwitchChain: (chain: string) => Promise<void>;
			depositTonToEvm: (params: DepositTonToEvmParams) => Promise<void>;
			withdrawEvmToTon: (params: WithdrawEvmToTonParams) => Promise<void>;
	  }
	| { status: "error"; error: Error; retry: () => Promise<void> };

const WalletAuthContext = React.createContext<WalletAuthContextValue>({
	status: "unavailable",
});

function walletAuthReducer(_state: WalletAuthState, action: WalletAuthAction): WalletAuthState {
	switch (action.type) {
		case "set_waiting_ton_wallet":
			return { status: "waiting-ton-wallet" };
		case "ton_connected":
			if (_state.status === "authorized" && _state.tonAddress === action.tonAddress) {
				return _state;
			}
			return {
				status: "unlocking",
				tonAddress: action.tonAddress,
				hasKeystore: action.hasKeystore,
			};
		case "ton_disconnected":
			if (_state.status === "unauthorized") {
				return _state;
			}
			return { status: "unauthorized" };
		case "set_authorized":
			return {
				status: "authorized",
				evmAddress: action.evmAddress,
				tonAddress: action.tonAddress,
			};
		case "set_error":
			return { status: "error", error: action.error };
	}
}

function getError(error: unknown, fallback: string) {
	return error instanceof Error ? error : new Error(fallback);
}

let omnistonSingleton: { apiUrl: string; client: Omniston } | null = null;

export function getOmnistonClient(): Omniston {
	const apiUrl = omnistonApiUrl();

	if (!omnistonSingleton || omnistonSingleton.apiUrl !== apiUrl) {
		omnistonSingleton = { apiUrl, client: new Omniston({ apiUrl }) };
	}

	return omnistonSingleton.client;
}

export function WalletAuthProvider({ children }: { children: React.ReactNode }) {
	if (!isTelegram()) {
		return <>{children}</>;
	}

	return (
		<OmnistonProvider omniston={getOmnistonClient()}>
			<WalletAuthProviderInner>{children}</WalletAuthProviderInner>
		</OmnistonProvider>
	);
}

function WalletAuthProviderInner({ children }: { children: React.ReactNode }) {
	const tonWallet = useTonWallet();
	const [tonConnectUI] = useTonConnectUI();
	const omnistonClient = useOmniston();

	const [state, dispatch] = React.useReducer(walletAuthReducer, { status: "initial" });

	// The unlocked signing account lives only in memory. It is never put into
	// React state or written to storage in plaintext; the encrypted keystore in
	// localStorage is the only persisted form.
	const accountRef = React.useRef<PrivateKeyAccount | null>(null);
	const createdRef = React.useRef<CreatedWallet | null>(null);
	const authFlowRef = React.useRef<Promise<void> | null>(null);
	const prevTonRef = React.useRef<string | null>(null);

	const tonAddress = tonWallet?.account.address ?? null;

	React.useEffect(() => {
		if (tonAddress) {
			if (prevTonRef.current !== tonAddress) {
				accountRef.current = null;
				createdRef.current = null;
				prevTonRef.current = tonAddress;
			}
			dispatch({
				type: "ton_connected",
				tonAddress,
				hasKeystore: hasKeystore(tonAddress),
			});
			return;
		}

		if (prevTonRef.current !== null) {
			accountRef.current = null;
			createdRef.current = null;
			prevTonRef.current = null;
		}
		dispatch({ type: "ton_disconnected" });
	}, [tonAddress]);

	React.useEffect(
		() => () => {
			accountRef.current = null;
			createdRef.current = null;
		},
		[],
	);

	const openAuthModal = React.useCallback(async () => {
		if (authFlowRef.current) {
			return authFlowRef.current;
		}

		const promise = (async () => {
			try {
				const existing = tonConnectUI.wallet;
				if (existing) {
					const address = existing.account.address;
					dispatch({
						type: "ton_connected",
						tonAddress: address,
						hasKeystore: hasKeystore(address),
					});
					return;
				}

				dispatch({ type: "set_waiting_ton_wallet" });
				const unsubscribe = tonConnectUI.onModalStateChange((modalState) => {
					if (modalState.status !== "closed") {
						return;
					}

					unsubscribe();

					if (modalState.closeReason !== "wallet-selected" && !tonConnectUI.wallet) {
						dispatch({ type: "ton_disconnected" });
					}
				});

				await tonConnectUI.openModal();
			} catch (error) {
				dispatch({
					type: "set_error",
					error: getError(error, "TON wallet connection failed."),
				});
			}
		})();

		authFlowRef.current = promise;

		try {
			await promise;
		} finally {
			authFlowRef.current = null;
		}
	}, [tonConnectUI]);

	const retry = React.useCallback(async () => {
		await openAuthModal();
	}, [openAuthModal]);

	const logout = React.useCallback(async () => {
		accountRef.current = null;
		createdRef.current = null;

		if (tonConnectUI.wallet) {
			try {
				await tonConnectUI.disconnect();
			} catch {
				// The TON session may already be gone; local state is wiped below.
			}
		}

		dispatch({ type: "ton_disconnected" });
	}, [tonConnectUI]);

	const unlockingAddress = state.status === "unlocking" ? state.tonAddress : null;

	const handleUnlock = React.useCallback(
		async (passphrase: string) => {
			if (!unlockingAddress) return;
			const wallet = await unlockKeystore(unlockingAddress, passphrase);
			accountRef.current = wallet.account;
			dispatch({
				type: "set_authorized",
				evmAddress: wallet.address,
				tonAddress: unlockingAddress,
			});
		},
		[unlockingAddress],
	);

	const handleCreate = React.useCallback(
		async (passphrase: string) => {
			if (!unlockingAddress) {
				return { privateKey: "", address: "" };
			}
			const created = await createKeystore(unlockingAddress, passphrase);
			createdRef.current = created;
			return { privateKey: created.privateKey, address: created.address };
		},
		[unlockingAddress],
	);

	const handleConfirmBackup = React.useCallback(() => {
		const created = createdRef.current;
		if (!created || !unlockingAddress) return;
		createdRef.current = null;
		accountRef.current = created.account;
		dispatch({
			type: "set_authorized",
			evmAddress: created.address,
			tonAddress: unlockingAddress,
		});
	}, [unlockingAddress]);

	const handleImport = React.useCallback(
		async (privateKey: string, passphrase: string) => {
			if (!unlockingAddress) return;
			const wallet = await importKeystore(unlockingAddress, privateKey, passphrase);
			accountRef.current = wallet.account;
			dispatch({
				type: "set_authorized",
				evmAddress: wallet.address,
				tonAddress: unlockingAddress,
			});
		},
		[unlockingAddress],
	);

	const handleCancel = React.useCallback(() => {
		createdRef.current = null;
		dispatch({ type: "ton_disconnected" });
	}, []);

	const handleDisconnectTon = React.useCallback(async () => {
		await logout();
	}, [logout]);

	const requireAccount = React.useCallback(() => {
		const account = accountRef.current;
		if (!account) {
			throw new Error("Wallet is locked.");
		}
		return account;
	}, []);

	const evmSend = React.useCallback(
		async (chain: string, to: string, data: string) => {
			const account = requireAccount();
			const walletClient = createBridgeWalletClient(chain, account);
			return walletClient.sendTransaction({
				account,
				to: to as `0x${string}`,
				data: data as `0x${string}`,
			});
		},
		[requireAccount],
	);

	const evmSignTypedData = React.useCallback(
		async (chain: string, typed: TypedDataPayload) => {
			const account = requireAccount();
			const walletClient = createBridgeWalletClient(chain, account);
			return walletClient.signTypedData({
				account,
				domain: typed.domain,
				types: typed.types,
				primaryType: typed.primaryType,
				message: typed.message,
			} as never);
		},
		[requireAccount],
	);

	const evmSwitchChain = React.useCallback(
		async (_chain: string) => {
			// The local account signs for every configured EVM chain; there is
			// no external wallet to switch.
			requireAccount();
		},
		[requireAccount],
	);

	const depositTonToEvm = React.useCallback(
		async ({ quote, target, onWalletSigned }: DepositTonToEvmParams) => {
			if (!tonAddress || state.status !== "authorized") {
				throw new Error("Wallet is not connected.");
			}

			await executeTonSourcedSwap({
				inputAsset: TON_USDT,
				inputWalletAddress: tonAddress,
				outputAsset: target.asset,
				outputWalletAddress: state.evmAddress,
				quote,
				tonConnectUiController: tonConnectUI,
				omnistonClient,
				onWalletSigned: onWalletSigned ?? (() => undefined),
			});
		},
		[omnistonClient, state, tonAddress, tonConnectUI],
	);

	const withdrawEvmToTon = React.useCallback(
		async ({ quote, source, recipient, onWalletSigned }: WithdrawEvmToTonParams) => {
			if (state.status !== "authorized") {
				throw new Error("Wallet is not connected.");
			}
			const account = requireAccount();

			await executeEvmSourcedSwap({
				account,
				inputAsset: source.asset,
				inputWalletAddress: state.evmAddress,
				outputAsset: TON_USDT,
				outputWalletAddress: recipient,
				quote,
				omnistonClient,
				onWalletSigned: onWalletSigned ?? (() => undefined),
			});
		},
		[omnistonClient, requireAccount, state],
	);

	const value = React.useMemo<WalletAuthContextValue>(() => {
		switch (state.status) {
			case "initial":
				return { status: "initial" };
			case "waiting-ton-wallet":
				return { status: "waiting-ton-wallet" };
			case "unlocking":
				return { status: "unlocking" };
			case "unauthorized":
				return { status: "unauthorized", openAuthModal };
			case "authorized":
				return {
					status: "authorized",
					evmAddress: state.evmAddress,
					tonAddress: state.tonAddress,
					logout,
					evmSend,
					evmSignTypedData,
					evmSwitchChain,
					depositTonToEvm,
					withdrawEvmToTon,
				};
			case "error":
				return { status: "error", error: state.error, retry };
		}
	}, [
		depositTonToEvm,
		evmSend,
		evmSignTypedData,
		evmSwitchChain,
		logout,
		openAuthModal,
		retry,
		state,
		withdrawEvmToTon,
	]);

	return (
		<>
			<WalletAuthContext.Provider value={value}>{children}</WalletAuthContext.Provider>
			{state.status === "unlocking" && (
				<EvmKeyModal
					key={`${state.tonAddress}:${state.hasKeystore}`}
					tonAddress={state.tonAddress}
					hasKeystore={state.hasKeystore}
					onUnlock={handleUnlock}
					onCreate={handleCreate}
					onImport={handleImport}
					onConfirmBackup={handleConfirmBackup}
					onCancel={handleCancel}
					onDisconnectTon={handleDisconnectTon}
				/>
			)}
		</>
	);
}

export function useWalletAuthContext(): WalletAuthContextValue {
	return React.useContext(WalletAuthContext);
}
