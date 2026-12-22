import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EVM_CHAINS, type EvmChainParams } from "../lib/evm.ts";
import {
	discover,
	legacyProvider,
	SUGGESTED,
	type DiscoveredWallet,
	type Eip1193,
} from "../lib/evmWallets.ts";
import {
	connectEvmWalletConnect,
	projectId,
	restoreEvmWalletConnect,
} from "../lib/evmWalletConnect.ts";
import { rememberAddress } from "../lib/addressMemory.ts";
import { t } from "../i18n/index.ts";
import { isTelegram } from "../lib/telegram.ts";
import { useWalletAuthContext, type WalletAuthContextValue } from "../providers/WalletAuthProvider.tsx";

const REMEMBER_KEY = "resu:evm-wallet";

export type EvmEntry = {
	id: string;
	name: string;
	icon: string;
	installed: boolean;

	url?: string;
};

export type TypedDataPayload = {
	domain: Record<string, unknown>;
	types: Record<string, { name: string; type: string }[]>;
	primaryType: string;
	message: Record<string, unknown>;
};

export type EvmWallet = {
	address: string | null;
	chainId: number | null;

	wrongChain: boolean;
	entries: EvmEntry[];
	connecting: string | null;
	remembered: string | null;
	error: string | null;
	connect: (id: string) => Promise<void>;
	disconnect: () => Promise<void>;
	switchChain: () => Promise<void>;

	chainName: string;
	send: (to: string, data: string) => Promise<string>;
	signTypedData: (typed: TypedDataPayload) => Promise<string>;
};

const WC = "walletconnect";

/** WalletConnect throws "Missing or invalid. request() chainId ..." when the
 * session has no account on the chain. It is not a user action and no retry
 * fixes it: the session has to be re-approved. */
const missingChain = (e: unknown) =>
	(e instanceof Error ? e.message : "").includes("request() chainId");

/** chainChanged arrives in different shapes: hex "0x2105" (injected), a decimal
 * string "8453", or CAIP "eip155:8453" (WalletConnect). Normalise all to a number. */
function parseChainId(raw: unknown): number | null {
	if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
	if (typeof raw !== "string") return null;
	const s = (raw.includes(":") ? raw.split(":").pop()! : raw).trim();
	try {
		const n = s.startsWith("0x") ? Number(BigInt(s)) : Number(s);
		return Number.isFinite(n) ? n : null;
	} catch {
		return null;
	}
}

const TRANSIENT_AUTH_STATUSES = new Set<WalletAuthContextValue["status"]>([
	"initial",
	"waiting-ton-wallet",
	"unlocking",
]);

function chainKeyFor(chainId: number): string {
	const found = Object.entries(EVM_CHAINS).find(([, params]) => params?.chainId === chainId);
	return found?.[0] ?? String(chainId);
}

export function useEvmWallet(target: EvmChainParams): EvmWallet {
	const auth = useWalletAuthContext();
	const telegram = isTelegram();
	const [found, setFound] = useState<DiscoveredWallet[]>([]);
	const [active, setActive] = useState<{ id: string; provider: Eip1193 } | null>(null);
	const [wcDisconnect, setWcDisconnect] = useState<(() => Promise<void>) | null>(null);
	const [address, setAddress] = useState<string | null>(null);
	const [chainId, setChainId] = useState<number | null>(null);
	const [connecting, setConnecting] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const remembered =
		typeof localStorage === "undefined" ? null : localStorage.getItem(REMEMBER_KEY);

	useEffect(() => {
		if (address) rememberAddress("evm", address);
	}, [address]);

	useEffect(() => {
		if (telegram) return;
		return discover((w) =>
			setFound((prev) => (prev.some((p) => p.id === w.id) ? prev : [...prev, w])),
		);
	}, [telegram]);

	// A reload must not cost the connection. Injected wallets answer
	// `eth_accounts` without prompting when the site was approved earlier;
	// WalletConnect rebuilds its session from storage. Restore once per
	// remembered id, silently, and simply stay disconnected on any failure.
	const attempted = useRef<string | null>(null);

	const entries = useMemo<EvmEntry[]>(() => {
		const installed = found.length > 0 ? found : ([legacyProvider()].filter(Boolean) as DiscoveredWallet[]);
		const list: EvmEntry[] = installed.map((w) => ({
			id: w.id,
			name: w.name,
			icon: w.icon,
			installed: true,
		}));

		if (projectId()) {
			list.push({ id: WC, name: "WalletConnect", icon: "", installed: true });
		}

		for (const s of SUGGESTED) {
			if (installed.some((w) => w.id === s.id || w.name === s.name)) continue;
			list.push({ id: s.id, name: s.name, icon: "", installed: false, url: s.url });
		}
		return list;
	}, [found]);

	const readChain = useCallback(async (p: Eip1193) => {
		const id = (await p.request({ method: "eth_chainId" })) as string;
		setChainId(Number(BigInt(id)));
	}, []);

	useEffect(() => {
		if (telegram) return;
		const id =
			typeof localStorage === "undefined" ? null : localStorage.getItem(REMEMBER_KEY);
		if (!id || attempted.current === id) return;

		if (id === WC) {
			attempted.current = id;
			void restoreEvmWalletConnect()
				.then((s) => {
					if (!s) return;
					setActive({ id, provider: s.provider });
					setWcDisconnect(() => s.disconnect);
					setAddress(s.address);
					setChainId(s.chainId);
				})
				.catch(() => undefined);
			return;
		}

		// Wait for discovery: a remembered provider may register after mount.
		const w = found.find((f) => f.id === id) ?? (found.length === 0 ? legacyProvider() : null);
		if (!w) return;
		attempted.current = id;
		void (async () => {
			try {
				const accounts = (await w.provider.request({
					method: "eth_accounts",
				})) as string[];
				if (!accounts[0]) return;
				setActive({ id, provider: w.provider });
				setAddress(accounts[0]);
				await readChain(w.provider);
			} catch {
				/* stay disconnected - a manual connect still works */
			}
		})();
	}, [found, readChain, telegram]);

	useEffect(() => {
		const p = active?.provider;
		if (!p?.on) return;
		const onAccounts = (...a: unknown[]) => setAddress((a[0] as string[])?.[0] ?? null);
		const onChain = (...a: unknown[]) => {
			const id = parseChainId(a[0]);
			if (id !== null) setChainId(id);
		};
		p.on("accountsChanged", onAccounts);
		p.on("chainChanged", onChain);
		return () => {
			p.removeListener?.("accountsChanged", onAccounts);
			p.removeListener?.("chainChanged", onChain);
		};
	}, [active]);

	const connect = useCallback(
		async (id: string) => {
			if (telegram) return;
			const entry = entries.find((e) => e.id === id);

			if (entry && !entry.installed) {
				globalThis.open?.(entry.url, "_blank", "noopener");
				return;
			}

			setConnecting(id);
			setError(null);
			try {
				if (id === WC) {
					const s = await connectEvmWalletConnect(target.chainId);
					setActive({ id, provider: s.provider });
					setWcDisconnect(() => s.disconnect);
					setAddress(s.address);
					// Take the chain from the session, not from eth_chainId: on
					// UniversalProvider that RPC reports an unset default (chain 1)
					// and would wrongly flag wrongChain even when on the target.
					setChainId(s.chainId);
				} else {
					const w = found.find((f) => f.id === id) ?? legacyProvider();
					if (!w) throw new Error("Wallet is no longer available");
					const accounts = (await w.provider.request({
						method: "eth_requestAccounts",
					})) as string[];
					setActive({ id, provider: w.provider });
					setAddress(accounts[0] ?? null);
					await readChain(w.provider);
				}
				localStorage?.setItem(REMEMBER_KEY, id);
			} catch (e) {
				if (!(e instanceof Error && e.message === "Connection cancelled")) setError(e instanceof Error ? e.message : t("Connection rejected"));
			} finally {
				setConnecting(null);
			}
		},
		[entries, found, readChain, telegram],
	);

	const disconnect = useCallback(async () => {
		if (telegram) return;
		if (wcDisconnect) await wcDisconnect().catch(() => undefined);
		setWcDisconnect(null);
		setActive(null);
		setAddress(null);
		setChainId(null);
		rememberAddress("evm", null);
		localStorage?.removeItem(REMEMBER_KEY);
	}, [wcDisconnect, telegram]);

	const switchChain = useCallback(async () => {
		const p = active?.provider;
		if (!p) return;
		try {
			await p.request({
				method: "wallet_switchEthereumChain",
				params: [{ chainId: target.chainIdHex }],
			});
		} catch (e) {
			if (missingChain(e)) {
				throw new Error(
					t("Your wallet session has no {chain} account. Disconnect and reconnect the wallet.", { chain: target.name }),
				);
			}
			if ((e as { code?: number })?.code !== 4902) throw e;
			await p.request({
				method: "wallet_addEthereumChain",
				params: [
					{
						chainId: target.chainIdHex,
						chainName: target.name,
						rpcUrls: [target.rpc],
						nativeCurrency: target.nativeCurrency,
						blockExplorerUrls: [target.explorer],
					},
				],
			});
		}
		await readChain(p);
	}, [active, readChain, target]);

	const send = useCallback(
		async (to: string, data: string): Promise<string> => {
			const p = active?.provider;
			if (!p || !address) throw new Error(t("Wallet is not connected"));
			if (chainId !== target.chainId) {
				throw new Error(t("Switch the wallet to {chain} first", { chain: target.name }));
			}
			const sendOnce = () =>
				p.request({
					method: "eth_sendTransaction",
					params: [{ from: address, to, data }],
				}) as Promise<string>;

			try {
				return await sendOnce();
			} catch (e) {
				if (!missingChain(e)) throw e;
				// WalletConnect session has no account on the target chain. Ask the
				// wallet to switch: WalletKit answers with a session_update that adds
				// the chain's accounts, after which the same request goes through.
				// The switch itself is sent on the same session, so it fails with the
				// same raw "Missing or invalid. request() chainId" - that is not a user
				// action, it means this session can never serve the chain.
				try {
					await p.request({
						method: "wallet_switchEthereumChain",
						params: [{ chainId: target.chainIdHex }],
					});
				} catch (e) {
					if (!missingChain(e)) throw e;
					throw new Error(
						t("Your wallet session has no {chain} account. Disconnect and reconnect the wallet.", { chain: target.name }),
					);
				}
				try {
					return await sendOnce();
				} catch (e2) {
					if (missingChain(e2)) {
						throw new Error(
							t("Your wallet session has no {chain} account. Disconnect and reconnect the wallet.", { chain: target.name }),
						);
					}
					throw e2;
				}
			}
		},
		[active, address, chainId, target],
	);

	const signTypedData = useCallback(
		async (typed: TypedDataPayload): Promise<string> => {
			const p = active?.provider;
			if (!p || !address) throw new Error(t("Wallet is not connected"));
			if (chainId !== target.chainId) {
				throw new Error(t("Switch the wallet to {chain} first", { chain: target.name }));
			}
			const sig = (await p.request({
				method: "eth_signTypedData_v4",
				params: [address, JSON.stringify(typed)],
			})) as string;
			if (typeof sig !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(sig)) {
				throw new Error(t("Signature rejected"));
			}
			return sig;
		},
		[active, address, chainId, target],
	);

	const chainKey = chainKeyFor(target.chainId);

	const dynamicConnect = useCallback(async () => {
		if (auth.status === "unauthorized") {
			await auth.openAuthModal();
		} else if (auth.status === "error") {
			await auth.retry();
		}
	}, [auth]);

	const dynamicDisconnect = useCallback(async () => {
		if (auth.status === "authorized") {
			await auth.logout();
		}
	}, [auth]);

	const dynamicSwitchChain = useCallback(async () => {
		if (auth.status === "authorized") {
			await auth.evmSwitchChain(chainKey);
		}
	}, [auth, chainKey]);

	const dynamicSend = useCallback(
		async (to: string, data: string): Promise<string> => {
			if (auth.status !== "authorized") {
				throw new Error(t("Wallet is not connected"));
			}
			return auth.evmSend(chainKey, to, data);
		},
		[auth, chainKey],
	);

	const dynamicSignTypedData = useCallback(
		async (typed: TypedDataPayload): Promise<string> => {
			if (auth.status !== "authorized") {
				throw new Error(t("Wallet is not connected"));
			}
			return auth.evmSignTypedData(chainKey, typed);
		},
		[auth, chainKey],
	);

	const dynamicWallet = useMemo<EvmWallet>(() => {
		const authorized = auth.status === "authorized";
		return {
			address: authorized ? auth.evmAddress : null,
			chainId: authorized ? target.chainId : null,
			wrongChain: false,
			chainName: target.name,
			entries: [],
			connecting: TRANSIENT_AUTH_STATUSES.has(auth.status) ? "dynamic" : null,
			remembered: authorized ? "dynamic" : null,
			error: auth.status === "error" ? auth.error.message : null,
			connect: dynamicConnect,
			disconnect: dynamicDisconnect,
			switchChain: dynamicSwitchChain,
			send: dynamicSend,
			signTypedData: dynamicSignTypedData,
		};
	}, [
		auth,
		dynamicConnect,
		dynamicDisconnect,
		dynamicSend,
		dynamicSignTypedData,
		dynamicSwitchChain,
		target.chainId,
		target.name,
	]);

	if (telegram) return dynamicWallet;

	return {
		address,
		chainId,
		wrongChain: address !== null && chainId !== null && chainId !== target.chainId,
		chainName: target.name,
		entries,
		connecting,
		remembered,
		error,
		connect,
		disconnect,
		switchChain,
		send,
		signTypedData,
	};
}
