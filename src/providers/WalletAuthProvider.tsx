import { Omniston, OmnistonProvider, useOmniston } from "@ston-fi/omniston-sdk-react";
import { useTonConnectUI, useTonWallet } from "@tonconnect/ui-react";
import {
	EVMWallet,
	SolanaWallet,
	useWallet,
} from "@crossmint/client-sdk-react-ui";
import { useTelegramAuth } from "./TelegramAuthProvider.tsx";
import {
	AuthApiError,
	authApi,
	type EnsureWalletsResult,
	type WalletFunding,
	type WalletInfo,
} from "../lib/authApi.ts";
import {
	deviceKeyAddress,
	devicePublicKeyToBase64,
	getDeviceSignerHandle,
	loadDeviceSignerHint,
	saveDeviceSignerHint,
} from "../lib/deviceSignerStorage.ts";
import { tg } from "../lib/telegram.ts";
import { forceDesktopTonConnectModal } from "../lib/tonConnectViewport.ts";
import { VersionedTransaction } from "@solana/web3.js";
import * as React from "react";
import type { TypedDataPayload } from "../hooks/useEvmWallet.ts";
import { rememberAddress } from "../lib/addressMemory.ts";
import { omnistonApiUrl, TON_USDT, type BridgeTarget } from "../lib/bridge.ts";
import { EMBEDDED_EVM_CHAINS } from "../lib/evm.ts";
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

type DepositTonToEvmParams = {
	quote: OrderQuote;
	target: BridgeTarget;
	onWalletSigned?: () => void;
};

type WithdrawEvmToTonParams = {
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
			/** True while the Crossmint EVM wallet is resolved and can sign. */
			evmReady: boolean;
			/** True while the Crossmint Solana wallet is resolved and can sign. */
			solanaReady: boolean;
			/** Set when the EVM wallet exists but must be topped up before it can sign. */
			evmFunding: WalletFunding | null;
			/** Set when the Solana wallet exists but must be topped up before it can sign. */
			solanaFunding: WalletFunding | null;
			/** True while both the Crossmint EVM and Solana wallets are resolved and can sign. */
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

function getOmnistonClient(): Omniston {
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

type ChainFundingState = { evm: WalletFunding | null; solana: WalletFunding | null };

const DEFAULT_FUNDING: Record<"evm" | "solana", WalletFunding> = {
	evm: { asset: "ETH", amount: "0.05" },
	solana: { asset: "USDC", amount: "0.05" },
};

function needsFunding(info: WalletInfo | undefined): boolean {
	return info?.status === "needs_funding";
}

function fundingOf(info: WalletInfo, chainType: "evm" | "solana"): WalletFunding {
	const asset =
		info.funding && typeof info.funding.asset === "string" && info.funding.asset.trim()
			? info.funding.asset.trim()
			: DEFAULT_FUNDING[chainType].asset;
	const amount =
		info.funding && typeof info.funding.amount === "string" && info.funding.amount.trim()
			? info.funding.amount.trim()
			: DEFAULT_FUNDING[chainType].amount;
	return { asset, amount };
}

function sameFunding(a: WalletFunding | null, b: WalletFunding | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return a.asset === b.asset && a.amount === b.amount;
}

function crossmintChain(chainKey: string): string {
	const cmChain = EMBEDDED_EVM_CHAINS[chainKey as keyof typeof EMBEDDED_EVM_CHAINS];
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
	const [funding, setFunding] = React.useState<ChainFundingState>({ evm: null, solana: null });
	const addressesRef = React.useRef(addresses);
	addressesRef.current = addresses;

	const stateRef = React.useRef(state);
	stateRef.current = state;
	const fundingRef = React.useRef(funding);
	fundingRef.current = funding;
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
		setFunding({ evm: null, solana: null });
	}, []);

	// The device signer is the key Crossmint generates and keeps for signing on
	// this device. Wallet recovery is the server-side recovery signer held by
	// our auth worker: signing in again from another device restores access.
	type DeviceSignerPayload = { publicKey: { x: string; y: string }; name?: string };

	const createDeviceSignerOrThrow = React.useCallback(
		async (jwt: string, address?: string): Promise<DeviceSignerPayload> => {
			if (jwtRef.current !== jwt) {
				throw new Error("Wallet is locked.");
			}
			// With a known wallet address the SDK reuses the key already bound to
			// it on this device; without one it mints a brand-new key every call.
			const config = await enqueue(() =>
				Promise.resolve(
					address
						? ctxRef.current.createDeviceSigner?.(address)
						: ctxRef.current.createDeviceSigner?.(),
				),
			);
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
					// signer it holds) and enables this device as a signer. Every
					// distinct device key registered on a wallet counts toward
					// Crossmint's 16-signer cap, so a returning device must reuse the
					// key it already has bound to the wallet instead of creating a new
					// one on each login.
					const storage = getDeviceSignerHandle();
					const userId = authRef.current.user?.id ?? null;
					const hint = userId ? loadDeviceSignerHint(userId) : null;

					const attempt = async (address?: string) => {
						const device = await createDeviceSignerOrThrow(jwt, address);
						if (jwtRef.current !== jwt) return null;
						const ensured = await authApi.ensureWallets(initData, device);
						return { device, ensured };
					};
					// A rejected key (e.g. "at most 16 signers", or an old signer that
					// never became active) is worth retrying with another key this device
					// already has; transient service errors are not. The worker wraps
					// upstream Crossmint 4xx (including the signer cap) as HTTP 502
					// "crossmint_error", so status alone can't tell it apart from a
					// transient outage; other failures keep their own codes.
					const keyRejected = (error: unknown) =>
						error instanceof AuthApiError &&
						(error.code === "crossmint_error" ||
							error.code === "signer_not_ready" ||
							error.code === "wallet_setup_failed");

					let outcome: { device: DeviceSignerPayload; ensured: EnsureWalletsResult } | null = null;
					let failure: unknown = null;

					if (hint) {
						try {
							outcome = await attempt(hint);
							if (jwtRef.current !== jwt) return;
						} catch (error) {
							if (jwtRef.current !== jwt) return;
							if (!keyRejected(error)) throw error;
							failure = error;
						}
					}

					if (!outcome && storage) {
						const triedKeys = new Set<string>();
						const rememberKey = async (address: string) => {
							try {
								const key = await storage.getKey(address);
								if (key) triedKeys.add(key);
							} catch {
								// Ignore: the key is only tracked to avoid a duplicate attempt.
							}
						};
						if (hint) await rememberKey(hint);
						let mapped: string[] = [];
						try {
							mapped = await storage.listMappedAddresses();
						} catch {
							mapped = [];
						}
						for (const address of mapped) {
							if (jwtRef.current !== jwt) return;
							if (hint && address === hint) continue;
							await rememberKey(address);
							try {
								outcome = await attempt(address);
								if (jwtRef.current !== jwt) return;
								if (outcome) break;
							} catch (error) {
								if (jwtRef.current !== jwt) return;
								if (!keyRejected(error)) throw error;
								if (failure == null) failure = error;
							}
						}
						// Keys minted by earlier app versions were not bound to a wallet
						// address, so listMappedAddresses() hides them. Try them by public
						// key: on a wallet that already hit the 16-signer cap, the key
						// approved at wallet creation is usually the oldest local one.
						if (!outcome) {
							let storedKeys: string[] = [];
							try {
								storedKeys = await storage.listStoredPublicKeys();
							} catch {
								storedKeys = [];
							}
							for (const key of storedKeys) {
								if (jwtRef.current !== jwt) return;
								if (triedKeys.has(key)) continue;
								triedKeys.add(key);
								try {
									outcome = await attempt(deviceKeyAddress(key));
									if (jwtRef.current !== jwt) return;
									if (outcome) break;
								} catch (error) {
									if (jwtRef.current !== jwt) return;
									if (!keyRejected(error)) throw error;
									if (failure == null) failure = error;
								}
							}
						}
					}

					if (!outcome) {
						try {
							outcome = await attempt();
							if (jwtRef.current !== jwt) return;
						} catch (error) {
							if (jwtRef.current !== jwt) return;
							if (failure instanceof AuthApiError && failure.code === "signer_not_ready") {
								throw new Error(
									"Could not set up the wallet with the keys on this device. Please try again.",
								);
							}
							throw failure ?? error;
						}
					}
					if (!outcome) return;
					const { device, ensured } = outcome;

					// Bind both wallet addresses to the chosen key on this device so
					// the SDK resolves it for signing and the next login finds it.
					const keyBase64 = devicePublicKeyToBase64(device.publicKey.x, device.publicKey.y);
					let bound = false;
					if (keyBase64 && storage) {
						const addresses = [
							ensured?.wallets?.evm?.address,
							ensured?.wallets?.solana?.address,
						].filter((item): item is string => typeof item === "string" && item.length > 0);
						for (const address of addresses) {
							try {
								await storage.mapAddressToKey(address, keyBase64);
								bound = true;
							} catch {
								// Best-effort: the key still signs for this session.
							}
						}
					}
					if (userId && bound) {
						const remembered =
							ensured?.wallets?.evm?.address ?? ensured?.wallets?.solana?.address ?? null;
						if (remembered) saveDeviceSignerHint(userId, remembered);
					}

					const publishAddress = (chain: "evm" | "solana", address: string) =>
						setAddresses((prev) =>
							prev[chain] === address ? prev : { ...prev, [chain]: address },
						);

					const evmInfo = ensured?.wallets?.evm;
					const solanaInfo = ensured?.wallets?.solana;
					const evmNeedsFunding = needsFunding(evmInfo);
					const solanaNeedsFunding = needsFunding(solanaInfo);

					const updateFunding = (chain: "evm" | "solana", value: WalletFunding | null) =>
						setFunding((prev) =>
							sameFunding(prev[chain], value) ? prev : { ...prev, [chain]: value },
						);

					// Funding requirements are only cleared once the wallet actually
					// resolved, so the top-up card stays put while a re-check runs.
					if (evmNeedsFunding && evmInfo) updateFunding("evm", fundingOf(evmInfo, "evm"));
					if (solanaNeedsFunding && solanaInfo) {
						updateFunding("solana", fundingOf(solanaInfo, "solana"));
					}
					// A wallet awaiting its fee still has an address: show it right away
					// so the user can top it up (and send the deposit to it).
					if (evmNeedsFunding && evmInfo?.address) publishAddress("evm", evmInfo.address);
					if (solanaNeedsFunding && solanaInfo?.address) {
						publishAddress("solana", solanaInfo.address);
					}

					let evm = evmWalletRef.current;
					if (evmNeedsFunding) {
						evmWalletRef.current = null;
						evmChainWalletsRef.current = new Map();
					} else if (!evm || evm.jwt !== jwt) {
						const wallet = await getWalletOrThrow(jwt, "base", "EVM");
						if (jwtRef.current !== jwt) return;
						const record: ResolvedWallet = { wallet, address: wallet.address, jwt };
						evm = record;
						evmWalletRef.current = record;
						evmChainWalletsRef.current = new Map([["base", wallet]]);
						publishAddress("evm", record.address);
						updateFunding("evm", null);
					} else {
						evmChainWalletsRef.current.set("base", evm.wallet);
						updateFunding("evm", null);
					}

					let solana = solanaWalletRef.current;
					if (solanaNeedsFunding) {
						solanaWalletRef.current = null;
					} else if (!solana || solana.jwt !== jwt) {
						const wallet = await getWalletOrThrow(jwt, "solana", "Solana");
						if (jwtRef.current !== jwt) return;
						const record: ResolvedWallet = { wallet, address: wallet.address, jwt };
						solana = record;
						solanaWalletRef.current = record;
						publishAddress("solana", record.address);
						updateFunding("solana", null);
					} else {
						updateFunding("solana", null);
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
					// A background funding check that fails transiently keeps the top-up
					// card up; the next poll retries instead of replacing the screen.
					if (
						current.status === "authorized" &&
						(fundingRef.current.evm !== null || fundingRef.current.solana !== null)
					) {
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
			// Re-checking a wallet that awaits funding happens in place: once any
			// address is known the authorized screen stays up (auto-poll every few
			// seconds), and only the first unlock shows the transient unlocking card.
			const known = addressesRef.current.evm !== null || addressesRef.current.solana !== null;
			if (!known) dispatch({ type: "ensure_keystores", tonAddress: current.tonAddress });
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

	const evmReady =
		jwt !== null && evmWalletRef.current !== null && evmWalletRef.current.jwt === jwt;
	const solanaReady =
		jwt !== null && solanaWalletRef.current !== null && solanaWalletRef.current.jwt === jwt;
	const unlocked = evmReady && solanaReady;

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
					evmReady,
					solanaReady,
					evmFunding: funding.evm,
					solanaFunding: funding.solana,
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
		evmReady,
		evmSend,
		evmSignTypedData,
		evmSwitchChain,
		funding.evm,
		funding.solana,
		logout,
		openAuthModal,
		retry,
		solanaReady,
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
