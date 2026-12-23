import { Omniston, OmnistonProvider, useOmniston } from "@ston-fi/omniston-sdk-react";
import { useTonConnectUI, useTonWallet } from "@tonconnect/ui-react";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import * as React from "react";
import type { PrivateKeyAccount } from "viem/accounts";
import { EvmKeyModal, type WalletBackup } from "../components/Bridge/EvmKeyModal.tsx";
import type { TypedDataPayload } from "../hooks/useEvmWallet.ts";
import { rememberAddress } from "../lib/addressMemory.ts";
import { omnistonApiUrl, TON_USDT, type BridgeTarget } from "../lib/bridge.ts";
import {
	createBridgeWalletClient,
	executeEvmSourcedSwap,
	executeTonSourcedSwap,
	type OrderQuote,
} from "../lib/bridgeSwap.ts";
import {
	createKeystore,
	exportEvmKey,
	hasKeystore,
	importKeystore,
	KeystoreError,
	readKeystore,
	unlockKeystore,
} from "../lib/evmKeystore.ts";
import {
	createSolanaKeystore,
	exportSolanaKey,
	hasSolanaKeystore,
	importSolanaKeystore,
	readSolanaKeystore,
	unlockSolanaKeystore,
	validateSolanaSecretKey,
} from "../lib/solanaKeystore.ts";
import { connection, preflight } from "../lib/solanaTx.ts";

type WalletAuthState =
	| { status: "initial" }
	| { status: "waiting-ton-wallet" }
	| { status: "unlocking"; tonAddress: string; hasKeystore: boolean; hasSolanaKeystore: boolean }
	| { status: "unauthorized" }
	| {
			status: "authorized";
			evmAddress: string | null;
			solanaAddress: string | null;
			tonAddress: string;
			hasKeystore: boolean;
			hasSolanaKeystore: boolean;
	  }
	| { status: "error"; error: Error };

type WalletAuthAction =
	| { type: "set_waiting_ton_wallet" }
	| {
			type: "ton_connected";
			tonAddress: string;
			evmAddress: string | null;
			solanaAddress: string | null;
			hasKeystore: boolean;
			hasSolanaKeystore: boolean;
	  }
	| { type: "ton_disconnected" }
	| {
			type: "ensure_keystores";
			tonAddress: string;
			hasKeystore: boolean;
			hasSolanaKeystore: boolean;
	  }
	| {
			type: "set_authorized";
			evmAddress: string | null;
			solanaAddress: string | null;
			tonAddress: string;
			hasKeystore: boolean;
			hasSolanaKeystore: boolean;
	  }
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
			evmAddress: string | null;
			solanaAddress: string | null;
			tonAddress: string;
			hasKeystore: boolean;
			hasSolanaKeystore: boolean;
			/** True while the decrypted signing keys are held in memory. */
			unlocked: boolean;
			ensureKeystores: () => void;
			exportKeys: (passphrase: string) => Promise<WalletBackup>;
			logout: () => Promise<void>;
			evmSend: (chain: string, to: string, data: string) => Promise<string>;
			evmSignTypedData: (chain: string, typed: TypedDataPayload) => Promise<string>;
			evmSwitchChain: (chain: string) => Promise<void>;
			solanaSignAndSend: (transaction: Uint8Array) => Promise<string>;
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
			if (
				_state.status === "authorized" &&
				_state.tonAddress === action.tonAddress &&
				_state.hasKeystore === action.hasKeystore &&
				_state.hasSolanaKeystore === action.hasSolanaKeystore
			) {
				return _state;
			}
			return {
				status: "authorized",
				evmAddress: action.evmAddress,
				solanaAddress: action.solanaAddress,
				tonAddress: action.tonAddress,
				hasKeystore: action.hasKeystore,
				hasSolanaKeystore: action.hasSolanaKeystore,
			};
		case "ensure_keystores":
			return {
				status: "unlocking",
				tonAddress: action.tonAddress,
				hasKeystore: action.hasKeystore,
				hasSolanaKeystore: action.hasSolanaKeystore,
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
				solanaAddress: action.solanaAddress,
				tonAddress: action.tonAddress,
				hasKeystore: action.hasKeystore,
				hasSolanaKeystore: action.hasSolanaKeystore,
			};
		case "set_error":
			return { status: "error", error: action.error };
	}
}

// Connecting the TON wallet needs no passphrase: existing keystores are read
// for their public addresses only, and whatever is missing is created later
// when the user actually needs an EVM or Solana wallet.
function connectedAction(tonAddress: string): WalletAuthAction {
	const evm = readKeystore(tonAddress);
	const solana = readSolanaKeystore(tonAddress);
	return {
		type: "ton_connected",
		tonAddress,
		evmAddress: evm?.evmAddress ?? null,
		solanaAddress: solana?.solanaAddress ?? null,
		hasKeystore: evm !== null,
		hasSolanaKeystore: solana !== null,
	};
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
	const solanaKeypairRef = React.useRef<Keypair | null>(null);
	const authFlowRef = React.useRef<Promise<void> | null>(null);
	const prevTonRef = React.useRef<string | null>(null);

	const tonAddress = tonWallet?.account.address ?? null;

	React.useEffect(() => {
		if (tonAddress) {
			if (prevTonRef.current !== tonAddress) {
				accountRef.current = null;
				solanaKeypairRef.current = null;
				prevTonRef.current = tonAddress;
			}
			dispatch(connectedAction(tonAddress));
			return;
		}

		if (prevTonRef.current !== null) {
			accountRef.current = null;
			solanaKeypairRef.current = null;
			prevTonRef.current = null;
			// The EVM and Solana wallets are derived from the TON session, so they
			// end with it; drop their remembered addresses instead of showing ghosts.
			rememberAddress("ton", null);
			rememberAddress("solana", null);
			rememberAddress("evm", null);
		}
		// No TON session means no derived wallets either: never surface their
		// remembered addresses (e.g. left over from before a reload).
		rememberAddress("solana", null);
		rememberAddress("evm", null);
		dispatch({ type: "ton_disconnected" });
	}, [tonAddress]);

	React.useEffect(
		() => () => {
			accountRef.current = null;
			solanaKeypairRef.current = null;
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
					dispatch(connectedAction(existing.account.address));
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
		solanaKeypairRef.current = null;
		rememberAddress("ton", null);
		rememberAddress("solana", null);
		rememberAddress("evm", null);

		if (tonConnectUI.wallet) {
			try {
				await tonConnectUI.disconnect();
			} catch {
				// The TON session may already be gone; local state is wiped below.
			}
		}

		dispatch({ type: "ton_disconnected" });
	}, [tonConnectUI]);

	const ensureKeystores = React.useCallback(() => {
		if (state.status !== "authorized") return;
		if (accountRef.current && solanaKeypairRef.current) return;
		dispatch({
			type: "ensure_keystores",
			tonAddress: state.tonAddress,
			hasKeystore: state.hasKeystore,
			hasSolanaKeystore: state.hasSolanaKeystore,
		});
	}, [state]);

	const exportKeys = React.useCallback(
		async (passphrase: string): Promise<WalletBackup> => {
			if (state.status !== "authorized") {
				throw new Error("Wallet is not connected.");
			}
			const backup: WalletBackup = {};
			if (hasKeystore(state.tonAddress)) {
				const evm = await exportEvmKey(state.tonAddress, passphrase);
				backup.evm = { address: evm.address, privateKey: evm.privateKey };
			}
			if (hasSolanaKeystore(state.tonAddress)) {
				const solana = await exportSolanaKey(state.tonAddress, passphrase);
				backup.solana = { address: solana.address, secretKey: solana.secretKey };
			}
			if (!backup.evm && !backup.solana) {
				throw new KeystoreError("no-keystore", "No wallet is stored for this TON address.");
			}
			return backup;
		},
		[state],
	);

	const unlockingAddress = state.status === "unlocking" ? state.tonAddress : null;

	// Unlock mode and create mode share one path: whatever keystore already
	// exists for this TON address is unlocked with the passphrase, whatever is
	// missing is created. Only newly created keys need a backup screen; if
	// nothing was created the wallets authorize right away.
	const handleUnlockOrCreate = React.useCallback(
		async (passphrase: string): Promise<WalletBackup | null> => {
			if (!unlockingAddress) return null;
			const backup: WalletBackup = {};

			let evmAccount: PrivateKeyAccount;
			if (hasKeystore(unlockingAddress)) {
				evmAccount = (await unlockKeystore(unlockingAddress, passphrase)).account;
			} else {
				const created = await createKeystore(unlockingAddress, passphrase);
				evmAccount = created.account;
				backup.evm = { address: created.address, privateKey: created.privateKey };
			}

			let keypair: Keypair;
			let solanaAddress: string;
			if (hasSolanaKeystore(unlockingAddress)) {
				const unlocked = await unlockSolanaKeystore(unlockingAddress, passphrase);
				keypair = unlocked.keypair;
				solanaAddress = unlocked.address;
			} else {
				const created = await createSolanaKeystore(unlockingAddress, passphrase);
				keypair = created.keypair;
				solanaAddress = created.address;
				backup.solana = { address: created.address, secretKey: created.secretKey };
			}

			accountRef.current = evmAccount;
			solanaKeypairRef.current = keypair;

			if (backup.evm || backup.solana) {
				return backup;
			}
			dispatch({
				type: "set_authorized",
				evmAddress: evmAccount.address,
				solanaAddress,
				tonAddress: unlockingAddress,
				hasKeystore: hasKeystore(unlockingAddress),
				hasSolanaKeystore: hasSolanaKeystore(unlockingAddress),
			});
			return null;
		},
		[unlockingAddress],
	);

	const handleConfirmBackup = React.useCallback(() => {
		const account = accountRef.current;
		const keypair = solanaKeypairRef.current;
		if (!account || !keypair || !unlockingAddress) return;
		dispatch({
			type: "set_authorized",
			evmAddress: account.address,
			solanaAddress: keypair.publicKey.toBase58(),
			tonAddress: unlockingAddress,
			hasKeystore: hasKeystore(unlockingAddress),
			hasSolanaKeystore: hasSolanaKeystore(unlockingAddress),
		});
	}, [unlockingAddress]);

	// Imported keys are already in the user's hands, so they are not shown again
	// as a backup. Only a Solana wallet auto-created alongside an EVM import
	// gets the backup screen.
	const handleImport = React.useCallback(
		async (
			privateKey: string,
			solanaSecretKey: string,
			passphrase: string,
		): Promise<WalletBackup | null> => {
			if (!unlockingAddress) return null;
			const backup: WalletBackup = {};
			const pastedSolana = solanaSecretKey.trim();
			if (pastedSolana) validateSolanaSecretKey(pastedSolana);

			let evmAccount: PrivateKeyAccount;
			if (hasKeystore(unlockingAddress)) {
				evmAccount = (await unlockKeystore(unlockingAddress, passphrase)).account;
			} else {
				evmAccount = (await importKeystore(unlockingAddress, privateKey, passphrase)).account;
			}

			let keypair: Keypair;
			let solanaAddress: string;
			if (pastedSolana) {
				if (hasSolanaKeystore(unlockingAddress)) {
					throw new Error("A Solana wallet already exists for this TON address.");
				}
				const imported = await importSolanaKeystore(unlockingAddress, pastedSolana, passphrase);
				keypair = imported.keypair;
				solanaAddress = imported.address;
			} else if (hasSolanaKeystore(unlockingAddress)) {
				const unlocked = await unlockSolanaKeystore(unlockingAddress, passphrase);
				keypair = unlocked.keypair;
				solanaAddress = unlocked.address;
			} else {
				const created = await createSolanaKeystore(unlockingAddress, passphrase);
				keypair = created.keypair;
				solanaAddress = created.address;
				backup.solana = { address: created.address, secretKey: created.secretKey };
			}

			accountRef.current = evmAccount;
			solanaKeypairRef.current = keypair;

			if (backup.evm || backup.solana) {
				return backup;
			}
			dispatch({
				type: "set_authorized",
				evmAddress: evmAccount.address,
				solanaAddress,
				tonAddress: unlockingAddress,
				hasKeystore: hasKeystore(unlockingAddress),
				hasSolanaKeystore: hasSolanaKeystore(unlockingAddress),
			});
			return null;
		},
		[unlockingAddress],
	);

	// The wallet modal is only opened on demand (ensureKeystores), so closing it
	// must not drop the TON session: go back to the TON-only state.
	const handleCancel = React.useCallback(() => {
		accountRef.current = null;
		solanaKeypairRef.current = null;
		if (tonAddress) {
			dispatch(connectedAction(tonAddress));
		} else {
			dispatch({ type: "ton_disconnected" });
		}
	}, [tonAddress]);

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

	const requireSolanaKeypair = React.useCallback(() => {
		const keypair = solanaKeypairRef.current;
		if (!keypair) {
			throw new Error("Wallet is locked.");
		}
		return keypair;
	}, []);

	const solanaSignAndSend = React.useCallback(
		async (transaction: Uint8Array): Promise<string> => {
			const keypair = requireSolanaKeypair();
			// Same contract as the external-wallet path: only a real simulation
			// failure blocks the send; a network hiccup falls through to the RPC.
			try {
				await preflight(transaction);
			} catch (e) {
				if (e instanceof Error && e.message.startsWith("Transaction would fail")) {
					throw e;
				}
			}
			const tx = VersionedTransaction.deserialize(transaction);
			tx.sign([keypair]);
			return connection().sendRawTransaction(tx.serialize(), {
				skipPreflight: true,
				maxRetries: 3,
			});
		},
		[requireSolanaKeypair],
	);

	const depositTonToEvm = React.useCallback(
		async ({ quote, target, onWalletSigned }: DepositTonToEvmParams) => {
			if (!tonAddress || state.status !== "authorized" || !state.evmAddress) {
				throw new Error("Create your EVM wallet first.");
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
			if (state.status !== "authorized" || !state.evmAddress) {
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
					solanaAddress: state.solanaAddress,
					tonAddress: state.tonAddress,
					hasKeystore: state.hasKeystore,
					hasSolanaKeystore: state.hasSolanaKeystore,
					unlocked: accountRef.current !== null && solanaKeypairRef.current !== null,
					ensureKeystores,
					exportKeys,
					logout,
					evmSend,
					evmSignTypedData,
					evmSwitchChain,
					solanaSignAndSend,
					depositTonToEvm,
					withdrawEvmToTon,
				};
			case "error":
				return { status: "error", error: state.error, retry };
		}
	}, [
		depositTonToEvm,
		ensureKeystores,
		evmSend,
		exportKeys,
		evmSignTypedData,
		evmSwitchChain,
		logout,
		openAuthModal,
		retry,
		solanaSignAndSend,
		state,
		withdrawEvmToTon,
	]);

	return (
		<>
			<WalletAuthContext.Provider value={value}>{children}</WalletAuthContext.Provider>
			{state.status === "unlocking" && (
				<EvmKeyModal
					key={`${state.tonAddress}:${state.hasKeystore}:${state.hasSolanaKeystore}`}
					tonAddress={state.tonAddress}
					hasKeystore={state.hasKeystore}
					onUnlock={handleUnlockOrCreate}
					onCreate={handleUnlockOrCreate}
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
