import { Omniston, OmnistonProvider, useOmniston } from "@ston-fi/omniston-sdk-react";
import { useTonConnectUI, useTonWallet } from "@tonconnect/ui-react";
import {
	EVMWallet,
	SolanaWallet,
	useWallet,
} from "@crossmint/client-sdk-react-ui";
import { useTelegramAuth } from "./TelegramAuthProvider.tsx";
import { authApi } from "../lib/authApi.ts";
import { tg } from "../lib/telegram.ts";
import { forceDesktopTonConnectModal } from "../lib/tonConnectViewport.ts";
import { VersionedTransaction } from "@solana/web3.js";
import * as React from "react";
import type { TypedDataPayload } from "../hooks/useEvmWallet.ts";
import { rememberAddress } from "../lib/addressMemory.ts";
import { omnistonApiUrl, TON_USDT, type BridgeTarget } from "../lib/bridge.ts";
import {
	executeEvmSourcedSwap,
	executeTonSourcedSwap,
	type BridgeEvmSigner,
	type OrderQuote,
} from "../lib/bridgeSwap.ts";
import { preflight } from "../lib/solanaTx.ts";

type WalletAuthState =
	| { status: "initial" }
	| { status: "waiting-ton-wallet" }
	| { status: "unlocking"; tonAddress: string }
	| { status: "unauthorized" }
	| { status: "authorized"; tonAddress: string }
	| { status: "error"; error: Error; tonAddress: string | null };

type WalletAuthAction =
	| { type: "set_waiting_ton_wallet" }
	| { type: "ton_connected"; tonAddress: string }
	| { type: "ton_disconnected" }
	| { type: "ensure_keystores"; tonAddress: string }
	| { type: "set_authorized"; tonAddress: string }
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
			/** True while the Crossmint EVM and Solana wallets are resolved and can sign. */
			unlocked: boolean;
			ensureKeystores: () => void;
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

function walletAuthReducer(state: WalletAuthState, action: WalletAuthAction): WalletAuthState {
	switch (action.type) {
		case "set_waiting_ton_wallet":
			return { status: "waiting-ton-wallet" };
		case "ton_connected":
			if (
				(state.status === "authorized" || state.status === "unlocking") &&
				state.tonAddress === action.tonAddress
			) {
				return state;
			}
			return { status: "authorized", tonAddress: action.tonAddress };
		case "ensure_keystores":
			if (state.status !== "authorized") return state;
			return { status: "unlocking", tonAddress: action.tonAddress };
		case "ton_disconnected":
			if (state.status === "unauthorized") {
				return state;
			}
			return { status: "unauthorized" };
		case "set_authorized":
			return { status: "authorized", tonAddress: action.tonAddress };
		case "set_error":
			return {
				status: "error",
				error: action.error,
				tonAddress:
					state.status === "authorized" || state.status === "unlocking"
						? state.tonAddress
						: null,
			};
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

type CmWalletContext = ReturnType<typeof useWallet>;
type CmWallet = NonNullable<CmWalletContext["wallet"]>;
type CmWalletError = CmWalletContext["error"];

type ResolvedWallet = { wallet: CmWallet; address: string; jwt: string };

// Local chain keys mapped onto the Crossmint EVM chain identifiers. HyperEVM
// and Monad are not offered by Crossmint yet and fail with a readable error.
const CROSSMINT_EVM_CHAINS: Record<string, string> = {
	base: "base",
	arbitrum: "arbitrum",
	robinhood: "robinhood-chain",
};

function crossmintChain(chainKey: string): string {
	const cmChain = CROSSMINT_EVM_CHAINS[chainKey];
	if (!cmChain) {
		throw new Error(`Crossmint does not support ${chainKey} yet.`);
	}
	return cmChain;
}

function delay(ms: number) {
	return new Promise<void>((resolve) => {
		window.setTimeout(resolve, ms);
	});
}

function readableMessage(message: string) {
	const trimmed = message.trim();
	if (!trimmed) return "";
	try {
		const parsed = JSON.parse(trimmed) as {
			message?: unknown;
			error?: unknown;
		};
		if (typeof parsed.message === "string" && parsed.message) return parsed.message;
		if (typeof parsed.error === "string" && parsed.error) return parsed.error;
		if (
			parsed.error &&
			typeof parsed.error === "object" &&
			typeof (parsed.error as { message?: unknown }).message === "string"
		) {
			return (parsed.error as { message: string }).message;
		}
	} catch {
		// Not JSON: fall through to the raw text.
	}
	return trimmed;
}

function mapWalletError(error: CmWalletError, fallback: string): Error {
	if (!error) return new Error(fallback);
	if (error.code === "region-blocked") {
		return new Error("Crossmint is not available in your region.");
	}
	if (error.code === "network") {
		return new Error("Crossmint network error. Please try again.");
	}
	const message = readableMessage(error.message);
	return new Error(message || fallback);
}

function normalizeTypedDataDomain(domain: Record<string, unknown>) {
	const rawChainId = domain.chainId;
	let chainId = Number.NaN;
	if (typeof rawChainId === "number") {
		chainId = rawChainId;
	} else if (typeof rawChainId === "bigint") {
		chainId = Number(rawChainId);
	} else if (typeof rawChainId === "string") {
		chainId = rawChainId.startsWith("0x")
			? Number.parseInt(rawChainId, 16)
			: Number(rawChainId);
	}
	const { name, version, verifyingContract, salt } = domain;
	if (
		!name ||
		!version ||
		!verifyingContract ||
		!Number.isFinite(chainId)
	) {
		throw new Error("Typed data domain is missing required fields.");
	}
	return {
		name: String(name),
		version: String(version),
		chainId,
		verifyingContract: verifyingContract as `0x${string}`,
		...(salt ? { salt: salt as `0x${string}` } : {}),
	};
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
	const cmAuth = useTelegramAuth();
	const walletCtx = useWallet();

	const [state, dispatch] = React.useReducer(walletAuthReducer, { status: "initial" });
	const [addresses, setAddresses] = React.useState<{
		evm: string | null;
		solana: string | null;
	}>({ evm: null, solana: null });

	const stateRef = React.useRef(state);
	stateRef.current = state;
	const ctxRef = React.useRef(walletCtx);
	ctxRef.current = walletCtx;
	const authRef = React.useRef(cmAuth);
	authRef.current = cmAuth;
	const jwtRef = React.useRef<string | null>(cmAuth.jwt ?? null);
	jwtRef.current = cmAuth.jwt ?? null;

	// Resolved Crossmint wallet instances plus the JWT they were resolved under.
	// Signing is only valid while the session that created them is still current.
	const evmWalletRef = React.useRef<ResolvedWallet | null>(null);
	const solanaWalletRef = React.useRef<ResolvedWallet | null>(null);
	const evmChainWalletsRef = React.useRef(new Map<string, CmWallet>());
	const resolveRef = React.useRef<{ jwt: string; promise: Promise<void> } | null>(null);
	const queueRef = React.useRef<Promise<unknown>>(Promise.resolve());
	const authFlowRef = React.useRef<Promise<void> | null>(null);
	const prevTonRef = React.useRef<string | null>(null);

	const enqueue = React.useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
		const run = queueRef.current.then(fn, fn);
		queueRef.current = run.catch(() => undefined);
		return run;
	}, []);

	const clearWalletRefs = React.useCallback(() => {
		evmWalletRef.current = null;
		solanaWalletRef.current = null;
		evmChainWalletsRef.current = new Map();
		resolveRef.current = null;
	}, []);

	// The device signer is the key Crossmint generates and keeps for signing on
	// this device. Wallet recovery is the server-side recovery signer held by
	// our auth worker: signing in again from another device restores access.
	type DeviceSignerPayload = { publicKey: { x: string; y: string }; name?: string };

	const createDeviceSignerOrThrow = React.useCallback(
		async (jwt: string): Promise<DeviceSignerPayload> => {
			if (jwtRef.current !== jwt) {
				throw new Error("Wallet is locked.");
			}
			const config = await enqueue(() => Promise.resolve(ctxRef.current.createDeviceSigner?.()));
			if (!config || config.type !== "device") {
				throw new Error("Could not create the device signing key.");
			}
			const publicKey = config.publicKey;
			if (
				!publicKey ||
				typeof publicKey !== "object" ||
				typeof publicKey.x !== "string" ||
				typeof publicKey.y !== "string"
			) {
				throw new Error("This device uses an unsupported signing key.");
			}
			return { publicKey: { x: publicKey.x, y: publicKey.y }, name: config.name };
		},
		[enqueue],
	);

	const getWalletOrThrow = React.useCallback(
		async (jwt: string, chain: "base" | "solana", label: string): Promise<CmWallet> => {
			let lastError: Error | null = null;
			for (let attempt = 0; attempt < 5; attempt++) {
				if (jwtRef.current !== jwt) {
					throw new Error("Wallet is locked.");
				}
				try {
					const wallet = await enqueue(() =>
						ctxRef.current.getWallet({ chain } as never),
					);
					if (wallet) return wallet as unknown as CmWallet;
					const providerError = ctxRef.current.error;
					if (providerError?.code === "region-blocked" || providerError?.code === "network") {
						throw mapWalletError(providerError, `Crossmint ${label} wallet is unavailable.`);
					}
					lastError = mapWalletError(
						providerError,
						`Crossmint ${label} wallet is unavailable.`,
					);
				} catch (error) {
					lastError =
						error instanceof Error
							? error
							: new Error(`Crossmint ${label} wallet is unavailable.`);
					if (/not available in your region/i.test(lastError.message)) throw lastError;
				}
				if (attempt < 4) await delay(600);
			}
			throw lastError ?? new Error(`Crossmint ${label} wallet is unavailable.`);
		},
		[enqueue],
	);

	const resolveWallets = React.useCallback(
		(jwt: string): Promise<void> => {
			if (resolveRef.current && resolveRef.current.jwt === jwt) {
				return resolveRef.current.promise;
			}
			const promise = (async () => {
				try {
					const initData = tg()?.initData?.trim() ?? "";
					if (!initData) {
						throw new Error("Open the app in Telegram to use your wallet.");
					}
					// The worker creates the wallets server-side (with the recovery
					// signer it holds) and enables this device as a signer.
					const device = await createDeviceSignerOrThrow(jwt);
					if (jwtRef.current !== jwt) return;
					await authApi.ensureWallets(initData, device);
					if (jwtRef.current !== jwt) return;

					let evm = evmWalletRef.current;
					if (!evm || evm.jwt !== jwt) {
						const wallet = await getWalletOrThrow(jwt, "base", "EVM");
						if (jwtRef.current !== jwt) return;
						const record: ResolvedWallet = { wallet, address: wallet.address, jwt };
						evm = record;
						evmWalletRef.current = record;
						evmChainWalletsRef.current = new Map([["base", wallet]]);
						setAddresses((prev) =>
							prev.evm === record.address ? prev : { ...prev, evm: record.address },
						);
					} else {
						evmChainWalletsRef.current.set("base", evm.wallet);
					}

					let solana = solanaWalletRef.current;
					if (!solana || solana.jwt !== jwt) {
						const wallet = await getWalletOrThrow(jwt, "solana", "Solana");
						if (jwtRef.current !== jwt) return;
						const record: ResolvedWallet = { wallet, address: wallet.address, jwt };
						solana = record;
						solanaWalletRef.current = record;
						setAddresses((prev) =>
							prev.solana === record.address
								? prev
								: { ...prev, solana: record.address },
						);
					}

					const ton = prevTonRef.current;
					if (ton && stateRef.current.status !== "authorized") {
						dispatch({ type: "set_authorized", tonAddress: ton });
					}
				} catch (error) {
					if (jwtRef.current !== jwt) return;
					const current = stateRef.current;
					if (current.status === "unauthorized" || current.status === "initial") {
						return;
					}
					dispatch({
						type: "set_error",
						error:
							error instanceof Error
								? error
								: mapWalletError(ctxRef.current.error, "Crossmint wallet is unavailable."),
					});
				}
			})();
			resolveRef.current = { jwt, promise };
			void promise.finally(() => {
				if (resolveRef.current?.promise === promise) {
					resolveRef.current = null;
				}
			});
			return promise;
		},
		[createDeviceSignerOrThrow, enqueue, getWalletOrThrow],
	);

	const tonAddress = tonWallet?.account.address ?? null;

	React.useEffect(() => {
		if (tonAddress) {
			prevTonRef.current = tonAddress;
			dispatch({ type: "ton_connected", tonAddress });
			const jwt = jwtRef.current;
			if (jwt) {
				const status = stateRef.current.status;
				if (status === "authorized" || status === "unlocking" || status === "error") {
					void resolveWallets(jwt);
				}
			}
			return;
		}

		if (prevTonRef.current !== null) {
			prevTonRef.current = null;
			clearWalletRefs();
			setAddresses({ evm: null, solana: null });
			// The Crossmint evm and Solana wallets belong to the TON session, so
			// they end with it; drop remembered addresses and the Crossmint login.
			rememberAddress("ton", null);
			rememberAddress("solana", null);
			rememberAddress("evm", null);
			void authRef.current.logout().catch(() => undefined);
		}
		// No TON session means no Crossmint wallets either: never surface their
		// remembered addresses (e.g. left over from before a reload).
		rememberAddress("solana", null);
		rememberAddress("evm", null);
		dispatch({ type: "ton_disconnected" });
	}, [tonAddress, clearWalletRefs, resolveWallets]);

	const jwt = cmAuth.jwt ?? null;
	React.useEffect(() => {
		if (!jwt) {
			clearWalletRefs();
			setAddresses({ evm: null, solana: null });
			return;
		}
		if (!prevTonRef.current) return;
		const status = stateRef.current.status;
		if (status === "authorized" || status === "unlocking" || status === "error") {
			void resolveWallets(jwt);
		}
	}, [jwt, clearWalletRefs, resolveWallets]);

	const openAuthModal = React.useCallback(async () => {
		if (authFlowRef.current) {
			return authFlowRef.current;
		}

		const promise = (async () => {
			try {
				const existing = tonConnectUI.wallet;
				if (existing) {
					prevTonRef.current = existing.account.address;
					dispatch({ type: "ton_connected", tonAddress: existing.account.address });
					if (jwtRef.current) void resolveWallets(jwtRef.current);
					return;
				}

				dispatch({ type: "set_waiting_ton_wallet" });
				// Telegram Desktop's mini-app window is narrow enough for TonConnect
				// to treat it as a phone and auto-redirect to Tonkeeper's web page.
				// Report a desktop width while the modal is open so QR is offered.
				const restoreViewport = forceDesktopTonConnectModal();
				const unsubscribe = tonConnectUI.onModalStateChange((modalState) => {
					if (modalState.status !== "closed") {
						return;
					}

					unsubscribe();
					restoreViewport?.();

					if (modalState.closeReason !== "wallet-selected" && !tonConnectUI.wallet) {
						dispatch({ type: "ton_disconnected" });
					}
				});

				try {
					await tonConnectUI.openModal();
				} catch (error) {
					restoreViewport?.();
					throw error;
				}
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
	}, [tonConnectUI, resolveWallets]);

	const retry = React.useCallback(async () => {
		const current = stateRef.current;
		const ton =
			prevTonRef.current ?? (current.status === "error" ? current.tonAddress : null);
		if (ton) {
			dispatch({ type: "set_authorized", tonAddress: ton });
			if (jwtRef.current) {
				void resolveWallets(jwtRef.current);
				return;
			}
			if (authRef.current.status === "logged-out") {
				try {
					authRef.current.login();
				} catch (error) {
					dispatch({ type: "set_error", error: getError(error, "Crossmint sign-in failed.") });
				}
			}
			return;
		}
		await openAuthModal();
	}, [openAuthModal, resolveWallets]);

	const logout = React.useCallback(async () => {
		prevTonRef.current = null;
		clearWalletRefs();
		setAddresses({ evm: null, solana: null });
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

		try {
			await authRef.current.logout();
		} catch {
			// A missing Crossmint session is fine; the wallet refs are already gone.
		}

		dispatch({ type: "ton_disconnected" });
	}, [tonConnectUI, clearWalletRefs]);

	const ensureKeystores = React.useCallback(() => {
		const current = stateRef.current;
		if (current.status !== "authorized") return;
		const jwtNow = jwtRef.current;
		const evmReady = evmWalletRef.current?.jwt === jwtNow && jwtNow !== null;
		const solanaReady = solanaWalletRef.current?.jwt === jwtNow && jwtNow !== null;
		if (evmReady && solanaReady) return;

		if (jwtNow) {
			dispatch({ type: "ensure_keystores", tonAddress: current.tonAddress });
			void resolveWallets(jwtNow);
			return;
		}
		if (authRef.current.status === "logged-out") {
			try {
				authRef.current.login();
			} catch (error) {
				dispatch({ type: "set_error", error: getError(error, "Crossmint sign-in failed.") });
			}
		}
	}, [resolveWallets]);

	const requireJwt = React.useCallback(() => {
		const jwtNow = jwtRef.current;
		if (!jwtNow) {
			throw new Error("Open the app in Telegram to use your wallet.");
		}
		return jwtNow;
	}, []);

	const getEvmWalletForChain = React.useCallback(
		async (chainKey: string, cmChain: string): Promise<CmWallet> => {
			const jwtNow = requireJwt();
			const cached = evmChainWalletsRef.current.get(cmChain);
			if (cached) return cached;
			const base = evmWalletRef.current;
			if (!base || base.jwt !== jwtNow) {
				throw new Error("Create your EVM wallet first.");
			}
			const wallet = await enqueue(() =>
				ctxRef.current.getWallet({ chain: cmChain } as never),
			);
			if (!wallet) {
				throw mapWalletError(
					ctxRef.current.error,
					`Crossmint wallet is unavailable on ${chainKey}.`,
				);
			}
			const resolved = wallet as unknown as CmWallet;
			evmChainWalletsRef.current.set(cmChain, resolved);
			return resolved;
		},
		[enqueue, requireJwt],
	);

	const evmSend = React.useCallback(
		async (chainKey: string, to: string, data: string) => {
			const cmChain = crossmintChain(chainKey);
			const wallet = await getEvmWalletForChain(chainKey, cmChain);
			const result = await EVMWallet.from(wallet).sendTransaction({
				to: to as `0x${string}`,
				data: data as `0x${string}`,
			});
			return result.hash;
		},
		[getEvmWalletForChain],
	);

	const evmSignTypedData = React.useCallback(
		async (chainKey: string, typed: TypedDataPayload) => {
			const cmChain = crossmintChain(chainKey);
			const wallet = await getEvmWalletForChain(chainKey, cmChain);
			const domain = normalizeTypedDataDomain(typed.domain);
			const result = await EVMWallet.from(wallet).signTypedData({
				domain,
				types: typed.types,
				primaryType: typed.primaryType,
				message: typed.message,
				chain: cmChain,
			} as never);
			if (!result.signature) throw new Error("Crossmint returned no signature.");
			return result.signature;
		},
		[getEvmWalletForChain],
	);

	const evmSwitchChain = React.useCallback(
		async (chainKey: string) => {
			requireJwt();
			const cmChain = crossmintChain(chainKey);
			await getEvmWalletForChain(chainKey, cmChain);
		},
		[getEvmWalletForChain, requireJwt],
	);

	const solanaSignAndSend = React.useCallback(
		async (transaction: Uint8Array): Promise<string> => {
			requireJwt();
			const solana = solanaWalletRef.current;
			if (!solana) {
				throw new Error("Create your Solana wallet first.");
			}
			// Same contract as before: only a real simulation failure blocks the
			// send; a network hiccup falls through to the transaction submit.
			try {
				await preflight(transaction);
			} catch (e) {
				if (e instanceof Error && e.message.startsWith("Transaction would fail")) {
					throw e;
				}
			}
			const tx = VersionedTransaction.deserialize(transaction);
			const result = await SolanaWallet.from(solana.wallet).sendTransaction({
				transaction: tx as never,
			});
			return result.hash;
		},
		[requireJwt],
	);

	const depositTonToEvm = React.useCallback(
		async ({ quote, target, onWalletSigned }: DepositTonToEvmParams) => {
			const evmAddress = evmWalletRef.current?.address ?? addresses.evm;
			if (!tonAddress || stateRef.current.status !== "authorized" || !evmAddress) {
				throw new Error("Create your EVM wallet first.");
			}

			await executeTonSourcedSwap({
				inputAsset: TON_USDT,
				inputWalletAddress: tonAddress,
				outputAsset: target.asset,
				outputWalletAddress: evmAddress,
				quote,
				tonConnectUiController: tonConnectUI,
				omnistonClient,
				onWalletSigned: onWalletSigned ?? (() => undefined),
			});
		},
		[addresses.evm, omnistonClient, tonAddress, tonConnectUI],
	);

	const withdrawEvmToTon = React.useCallback(
		async ({ quote, source, recipient, onWalletSigned }: WithdrawEvmToTonParams) => {
			const evmAddress = evmWalletRef.current?.address ?? addresses.evm;
			if (stateRef.current.status !== "authorized" || !evmAddress) {
				throw new Error("Wallet is not connected.");
			}
			const signer: BridgeEvmSigner = {
				address: evmAddress,
				signTypedData: (typed) =>
					evmSignTypedData(
						source.chain,
						typed as unknown as TypedDataPayload,
					) as Promise<`0x${string}`>,
			};

			await executeEvmSourcedSwap({
				signer,
				inputAsset: source.asset,
				inputWalletAddress: evmAddress,
				outputAsset: TON_USDT,
				outputWalletAddress: recipient,
				quote,
				omnistonClient,
				onWalletSigned: onWalletSigned ?? (() => undefined),
			});
		},
		[addresses.evm, evmSignTypedData, omnistonClient],
	);

	const unlocked =
		jwt !== null &&
		evmWalletRef.current !== null &&
		solanaWalletRef.current !== null &&
		evmWalletRef.current.jwt === jwt &&
		solanaWalletRef.current.jwt === jwt;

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
					evmAddress: addresses.evm,
					solanaAddress: addresses.solana,
					tonAddress: state.tonAddress,
					hasKeystore: addresses.evm !== null,
					hasSolanaKeystore: addresses.solana !== null,
					unlocked,
					ensureKeystores,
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
		addresses.evm,
		addresses.solana,
		depositTonToEvm,
		ensureKeystores,
		evmSend,
		evmSignTypedData,
		evmSwitchChain,
		logout,
		openAuthModal,
		retry,
		solanaSignAndSend,
		state,
		unlocked,
		withdrawEvmToTon,
	]);

	return <WalletAuthContext.Provider value={value}>{children}</WalletAuthContext.Provider>;
}

export function useWalletAuthContext(): WalletAuthContextValue {
	return React.useContext(WalletAuthContext);
}
